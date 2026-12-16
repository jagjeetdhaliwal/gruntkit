import { rgb } from 'pdf-lib';
import { ToolError, type Engine } from '../../registry.ts';
import { PAPER, assertWinAnsi, embedFamily, newPdf, pdfResult, round2 } from './util.ts';

// Labels laid out on standard sticky-label sheets. Each template is the sheet maker's published
// geometry: label size, columns and rows, top and left margin, and the step from one label to the next.

interface Template {
  name: string;
  paper: 'a4' | 'letter';
  /** Millimetres or inches, as published. */
  unit: 'mm' | 'in';
  width: number; height: number;
  columns: number; rows: number;
  top: number; left: number;
  /** Distance from the left (top) edge of one label to the next. */
  stepX: number; stepY: number;
}

const mm = (name: string, columns: number, rows: number, width: number, height: number, top: number, left: number, stepX: number, stepY: number): Template =>
  ({ name, paper: 'a4', unit: 'mm', width, height, columns, rows, top, left, stepX, stepY });
const inch = (name: string, columns: number, rows: number, width: number, height: number, top: number, left: number, stepX: number, stepY: number): Template =>
  ({ name, paper: 'letter', unit: 'in', width, height, columns, rows, top, left, stepX, stepY });

// Sources, checked December 2026. Names keep the rounded size printed on the packet; the numbers are
// the exact template geometry.
// A4 (L-codes): the exact label size is the one in the title of Avery UK's template page,
// avery.co.uk/template-<code> (e.g. "L7651 - 38.1 x 21.17 mm"). Avery UK does not publish margins
// there, so margins and pitch are from LibreOffice's label database (extras/source/labels/labels.xml,
// https://github.com/LibreOffice/core/blob/master/extras/source/labels/labels.xml), checked against
// gLabels (templates/avery-iso-templates.xml, https://github.com/jimevins/glabels-qt) and against the
// sheet itself: every L-sheet here has a 2.54 mm gap between columns, none between rows, and is centred
// on the page, so top = (297 - rows x height) / 2 and left = (210 - (columns - 1) x pitch - width) / 2.
// Avery UK's own Word templates (avery.co.uk/template-<code>, "Download Word Template", read in
// December 2026 for every L-code here) agree: the same label sizes, a 2.54 mm spacer column, no row
// gap, and top margins within 0.07 mm (L7160 15.13, L7159 13.05, L7161 8.82, L7162 13.02, L7163 15.13,
// L7165 12.97, L7173 6.00, L7651 10.88). Their grids sit about 0.17 mm right of centre (left 7.39 and
// 4.83 mm, right 7.06 and 4.50 mm), which is Word margin rounding rather than the sheet, so the centred
// values are kept; the difference is well inside any printer's feed tolerance.
// US Letter: Avery's own blank PDF and Word templates from avery.com/templates/<code> (label outlines
// read from the PDF), cross-checked with Microsoft KB Q146892 (Avery label pitch table,
// https://techshelps.github.io/MSDN/KB/Source/word/q146892.htm) and gLabels templates/avery-us-templates.xml.
export const LABEL_TEMPLATES: Record<string, Template> = {
  // https://www.avery.co.uk/template-l7160 (63.5 x 38.1); LibreOffice: left 7.20, top 15.15, pitch 66.04 x 38.1.
  'avery-l7160': mm('Avery L7160 (A4, 21 per sheet, 63.5 x 38.1 mm)', 3, 7, 63.5, 38.1, 15.15, 7.21, 66.04, 38.1),
  // https://www.avery.co.uk/template-l7159 (63.5 x 33.86); LibreOffice: top 13.06, pitch down 33.86
  // (it gives the width as 64.0 with left 6.46; Avery's 63.5 wins, so left 7.21 like L7160).
  'avery-l7159': mm('Avery L7159 (A4, 24 per sheet, 63.5 x 33.9 mm)', 3, 8, 63.5, 33.86, 13.06, 7.21, 66.04, 33.86),
  // https://www.avery.co.uk/template-l7161 (63.5 x 46.56); LibreOffice: left 7.21, top 8.82, pitch 66.04 x 46.56.
  'avery-l7161': mm('Avery L7161 (A4, 18 per sheet, 63.5 x 46.6 mm)', 3, 6, 63.5, 46.56, 8.82, 7.21, 66.04, 46.56),
  // https://www.avery.co.uk/template-l7162 (99.06 x 33.87); LibreOffice: left 4.67, top 13.02, pitch 101.6 x 33.87.
  'avery-l7162': mm('Avery L7162 (A4, 16 per sheet, 99.1 x 33.9 mm)', 2, 8, 99.06, 33.87, 13.02, 4.67, 101.6, 33.87),
  // https://www.avery.co.uk/template-l7163 (99.06 x 38.1); LibreOffice: left 4.67, top 15.15, pitch 101.6 x 38.1.
  'avery-l7163': mm('Avery L7163 (A4, 14 per sheet, 99.1 x 38.1 mm)', 2, 7, 99.06, 38.1, 15.15, 4.67, 101.6, 38.1),
  // https://www.avery.co.uk/template-l7165 (99.06 x 67.73); LibreOffice: left 4.67, top 13.04, pitch 101.6 x 67.73.
  'avery-l7165': mm('Avery L7165 (A4, 8 per sheet, 99.1 x 67.7 mm)', 2, 4, 99.06, 67.73, 13.04, 4.67, 101.6, 67.73),
  // https://www.avery.co.uk/template-l7173 (99.06 x 57); LibreOffice: left 4.67, top 6.00, pitch 101.6 x 57.
  'avery-l7173': mm('Avery L7173 (A4, 10 per sheet, 99.1 x 57 mm)', 2, 5, 99.06, 57, 6, 4.67, 101.6, 57),
  // https://www.avery.co.uk/template-l7651 (38.1 x 21.17); LibreOffice: left 4.67, top 10.90, pitch 40.64 x 21.17.
  'avery-l7651': mm('Avery L7651 (A4, 65 per sheet, 38.1 x 21.2 mm)', 5, 13, 38.1, 21.17, 10.9, 4.67, 40.64, 21.17),
  // https://www.avery.com/templates/5160 PDF: first label at 13.5 pt, 36 pt; pitch 198 x 72 pt (0.1875, 0.5, 2.75 x 1 in).
  'avery-5160': inch('Avery 5160 (Letter, 30 per sheet, 2.625 x 1 in)', 3, 10, 2.625, 1, 0.5, 0.1875, 2.75, 1),
  // https://www.avery.com/templates/5161 PDF: first label at 12 pt (1/6 in, not centred), 36 pt; pitch 301.55 x 72 pt.
  'avery-5161': inch('Avery 5161 (Letter, 20 per sheet, 4 x 1 in)', 2, 10, 4, 1, 0.5, 1 / 6, 4.1875, 1),
  // https://www.avery.com/templates/5162 PDF: first label at 11.2 pt, 59.95 pt; pitch 301.5 x 96 pt; Word template top 5/6 in.
  'avery-5162': inch('Avery 5162 (Letter, 14 per sheet, 4 x 1.33 in)', 2, 7, 4, 4 / 3, 5 / 6, 0.15625, 4.1875, 4 / 3),
  // https://www.avery.com/templates/5163 PDF: first label at 11.2 pt, 36 pt; pitch 301.55 x 144 pt.
  'avery-5163': inch('Avery 5163 (Letter, 10 per sheet, 4 x 2 in)', 2, 5, 4, 2, 0.5, 0.15625, 4.1875, 2),
  // https://www.avery.com/templates/5164 PDF: first label at 11.2 pt, 36 pt; pitch 301.55 x 239.95 pt.
  'avery-5164': inch('Avery 5164 (Letter, 6 per sheet, 4 x 3.33 in)', 2, 3, 4, 10 / 3, 0.5, 0.15625, 4.1875, 10 / 3),
  // https://www.avery.com/templates/5167 PDF: first label at 21.6 pt, 36 pt; pitch 147.6 x 36 pt (0.3, 0.5, 2.05 x 0.5 in).
  'avery-5167': inch('Avery 5167 (Letter, 80 per sheet, 1.75 x 0.5 in)', 4, 20, 1.75, 0.5, 0.5, 0.3, 2.05, 0.5),
};

const toPt = (value: number, unit: 'mm' | 'in') => (unit === 'mm' ? (value * 72) / 25.4 : value * 72);

export const labelMaker: Engine = {
  id: 'label-maker',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'The labels, one block of lines each, with a blank line between labels.', required: true },
    template: { type: 'enum', values: Object.keys(LABEL_TEMPLATES), description: 'Label sheet. L-numbers are A4 sheets sold in the UK and Europe; 4-digit numbers are US Letter sheets (the same layouts are sold under other brands).', default: 'avery-l7160', valueLabels: Object.fromEntries(Object.entries(LABEL_TEMPLATES).map(([key, template]) => [key, template.name])) },
    copies: { type: 'number', description: 'How many of each label (1-1000), side by side; with one label and copies set to the number per sheet you get a full sheet.', default: 1 },
    skip: { type: 'number', description: 'Labels to leave blank at the start of the first sheet, to reuse a sheet that is partly used.', default: 0 },
    fontSize: { type: 'number', description: 'Largest font size in points (4-36); text that does not fit is set smaller.', default: 11 },
    align: { type: 'enum', values: ['left', 'center'], description: 'Line alignment inside each label.', default: 'left' },
    boldFirstLine: { type: 'boolean', description: 'Print the first line of each label in bold, such as the name on an address label.', default: false },
    outline: { type: 'boolean', description: 'Draw each label\'s edge in light grey, to check the alignment on plain paper before printing on labels.', default: false },
  },
  async run(args) {
    const template = LABEL_TEMPLATES[args.template as string]!;
    const copies = Number(args.copies);
    const skip = Number(args.skip);
    const maxSize = Number(args.fontSize);
    if (!Number.isInteger(copies) || copies < 1 || copies > 1000) throw new ToolError('copies must be a whole number from 1 to 1000');
    const perSheet = template.columns * template.rows;
    if (!Number.isInteger(skip) || skip < 0 || skip >= perSheet) throw new ToolError(`skip must be a whole number from 0 to ${perSheet - 1} for this sheet`);
    if (!(maxSize >= 4 && maxSize <= 36)) throw new ToolError('fontSize must be between 4 and 36');

    const blocks = String(args.input).replace(/\r\n?/g, '\n').replace(/\t/g, ' ').split(/\n[ \t]*\n/)
      .map((block) => block.split('\n').map((line) => line.trim()).filter(Boolean))
      .filter((lines) => lines.length > 0);
    if (blocks.length === 0) throw new ToolError('There are no labels: write each label as lines of text, with a blank line between labels');
    const labels = blocks.flatMap((lines) => Array.from({ length: copies }, () => lines));
    if (labels.length > 20000) throw new ToolError('That makes more than 20,000 labels');

    const doc = await newPdf();
    const fonts = embedFamily(doc, 'helvetica');
    assertWinAnsi(fonts.regular, blocks.map((lines) => lines.join('\n')).join('\n'), 'label text');
    doc.setTitle(`Labels, ${template.name}`);

    const [pageWidth, pageHeight] = PAPER[template.paper]!;
    const u = (value: number) => toPt(value, template.unit);
    const width = u(template.width);
    const height = u(template.height);
    // Keep text clear of the edges: printers shift by a millimetre or so.
    const padX = Math.min(width * 0.06, 9);
    const padY = Math.min(height * 0.08, 7);
    const leading = 1.2;
    let smallest = maxSize;
    let page = doc.addPage([pageWidth, pageHeight]);
    const slots = skip + labels.length;
    const sheets = Math.ceil(slots / perSheet);

    for (let slot = 0; slot < sheets * perSheet; slot++) {
      const onSheet = slot % perSheet;
      if (slot > 0 && onSheet === 0) page = doc.addPage([pageWidth, pageHeight]);
      const column = onSheet % template.columns;
      const row = Math.floor(onSheet / template.columns);
      const x = u(template.left + column * template.stepX);
      const top = pageHeight - u(template.top + row * template.stepY);
      if (args.outline) page.drawRectangle({ x, y: top - height, width, height, borderColor: rgb(0.75, 0.75, 0.75), borderWidth: 0.5 });
      const lines = slot >= skip ? labels[slot - skip] : undefined;
      if (!lines) continue;

      const fontOf = (index: number) => (args.boldFirstLine && index === 0 ? fonts.bold : fonts.regular);
      const widest = Math.max(...lines.map((line, index) => fontOf(index).widthOfTextAtSize(line, 1)));
      const size = Math.min(maxSize, (width - 2 * padX) / widest, (height - 2 * padY) / (lines.length * leading));
      if (size < 4) throw new ToolError(`Label ${Math.floor((slot - skip) / copies) + 1} has too much text for a ${template.name.replace(/ \(.*/, '')} label even at 4 pt; shorten it or pick a larger label`);
      smallest = Math.min(smallest, size);
      const blockHeight = lines.length * size * leading;
      // Centre the block vertically; the first baseline sits one ascent below the block's top.
      let baseline = top - (height - blockHeight) / 2 - size * 0.95;
      lines.forEach((line, index) => {
        const font = fontOf(index);
        const lineWidth = font.widthOfTextAtSize(line, size);
        const lineX = args.align === 'center' ? x + (width - lineWidth) / 2 : x + padX;
        page.drawText(line, { x: lineX, y: baseline, size, font });
        baseline -= size * leading;
      });
    }

    const summary = `${labels.length} label${labels.length === 1 ? '' : 's'} on ${sheets} sheet${sheets === 1 ? '' : 's'} of ${template.name}${smallest < maxSize ? `; text set as small as ${round2(smallest)} pt to fit` : ''}`;
    return pdfResult(doc, `labels-${args.template}.pdf`, { template: args.template, perSheet, labels: labels.length, sheets, smallestFontSize: round2(smallest) }, summary);
  },
};
