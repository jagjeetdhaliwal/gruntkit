import { StandardFonts } from 'pdf-lib';
import { ECC_LABELS, ECC_LEVELS, encodeQr, type EccLevel, type QrSymbol } from '../design/qr.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { addContent, cm, displayMatrix, num } from './geometry.ts';
import { assertWinAnsi, checkNumber, inputPdf, loadPdf, pageSet, pageView, parseColor, pdfResult, plural, stem } from './util.ts';

// A QR code drawn on PDF pages as vector squares, so it stays sharp at any zoom and scans from print.

const POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center'] as const;

/** Dark modules as rectangles, one per horizontal run, in module units with y pointing down. */
function runs(symbol: QrSymbol): [number, number, number][] {
  const out: [number, number, number][] = [];
  symbol.modules.forEach((row, y) => {
    let start = -1;
    row.forEach((dark, x) => {
      if (dark && start < 0) start = x;
      if ((!dark || x === row.length - 1) && start >= 0) {
        out.push([start, y, (dark ? x + 1 : x) - start]);
        start = -1;
      }
    });
  });
  return out;
}

export const pdfAddQr: Engine = {
  id: 'pdf-add-qr',
  outputsFiles: true,
  params: {
    input: inputPdf,
    text: { type: 'string', description: 'What the QR code holds, usually a link. {n} is replaced by the page number and {total} by the page count, so each page can get its own code.', required: true },
    position: { type: 'enum', values: POSITIONS, description: 'Where on the page, as displayed.', default: 'bottom-right' },
    size: { type: 'number', description: 'Width of the code in points (1/72 inch), quiet zone included; 72 is one inch.', default: 72 },
    margin: { type: 'number', description: 'Distance from the page edges in points.', default: 24 },
    pages: { type: 'string', description: 'Pages to stamp, 1-based, such as "1" or "2-"; empty means every page.', default: '' },
    level: { type: 'enum', values: ECC_LEVELS, description: 'Error correction: L 7%, M 15%, Q 25%, H 30% of the code can be damaged and still scan.', default: 'M', valueLabels: ECC_LABELS, hint: 'How much of the code can be damaged and still scan.' },
    caption: { type: 'string', description: 'Optional line of text under the code, with {n} and {total} as above.', default: '' },
    color: { type: 'string', description: 'Colour of the dark squares, as hex. Keep it dark on a light background so phones can read it.', default: '#000000' },
  },
  async run({ input, text, position, size, margin, pages, level, caption, color }) {
    const file = input as FileData;
    if (String(text) === '') throw new ToolError('"text" is empty; give the link or text the QR code should hold');
    checkNumber(size, 'size', 18, 1000);
    checkNumber(margin, 'margin', 0, 1000);
    const dark = parseColor(color);
    const doc = await loadPdf(file);
    const total = doc.getPageCount();
    const font = doc.embedStandardFont(StandardFonts.Helvetica);
    const indices = pageSet(pages, total);
    const fill = (template: string, n: number) => template.replace(/\{n\}/g, String(n)).replace(/\{total\}/g, String(total));
    const versions = new Set<number>();
    let first = '';
    for (const index of indices) {
      const page = doc.getPage(index);
      const view = pageView(page);
      const content = fill(text, index + 1);
      if (!first) first = content;
      const symbol = encodeQr(new TextEncoder().encode(content), level as EccLevel);
      versions.add(symbol.version);
      const modules = symbol.size + 8; // Four modules of quiet zone on each side.
      const unit = size / modules;
      const label = caption ? fill(caption, index + 1) : '';
      if (label) assertWinAnsi(font, label, 'caption');
      const fontSize = Math.max(5, Math.min(9, size / 9));
      const labelHeight = label ? fontSize * 1.4 : 0;
      if (size + 2 * margin > Math.min(view.width, view.height)) throw new ToolError(`The code (${size} pt plus ${margin} pt margins) does not fit on page ${index + 1}, which is ${Math.round(view.width)} x ${Math.round(view.height)} pt`);
      const x = position.endsWith('left') ? margin : position.endsWith('right') ? view.width - margin - size : (view.width - size) / 2;
      const y = position.startsWith('bottom') ? margin + labelHeight : position.startsWith('top') ? view.height - margin - size : (view.height - size) / 2;
      const ops = [
        cm(displayMatrix(page)),
        `1 g ${num(x)} ${num(y - labelHeight)} ${num(size)} ${num(size + labelHeight)} re f`,
        `${num(dark.red)} ${num(dark.green)} ${num(dark.blue)} rg`,
        ...runs(symbol).map(([mx, my, length]) => `${num(x + (mx + 4) * unit)} ${num(y + size - (my + 5) * unit)} ${num(length * unit)} ${num(unit)} re`),
        'f',
      ];
      if (label) {
        const width = font.widthOfTextAtSize(label, fontSize);
        const fontName = page.node.newFontDictionary('QrCaption', font.ref).asString();
        const encoded = font.encodeText(label).toString();
        ops.push(`0 g BT /${fontName} ${num(fontSize)} Tf ${num(x + Math.max(0, (size - width) / 2))} ${num(y - labelHeight + fontSize * 0.35)} Td ${encoded} Tj ET`);
      }
      addContent(doc, page, ops.join('\n'), 'over');
    }
    return pdfResult(doc, `${stem(file.name)}-qr.pdf`, { stamped: indices.map((i) => i + 1), first, versions: [...versions].sort((a, b) => a - b) },
      `QR code on ${plural(indices.length, 'page')}${first ? `: "${first}"` : ''}`);
  },
};
