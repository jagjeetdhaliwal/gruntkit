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

export const LABEL_TEMPLATES: Record<string, Template> = {
  'avery-l7160': mm('Avery L7160 (A4, 21 per sheet, 63.5 x 38.1 mm)', 3, 7, 63.5, 38.1, 15.15, 7.21, 66.04, 38.1),
  'avery-l7159': mm('Avery L7159 (A4, 24 per sheet, 63.5 x 33.9 mm)', 3, 8, 63.5, 33.9, 12.9, 7.21, 66.04, 33.9),
  'avery-l7161': mm('Avery L7161 (A4, 18 per sheet, 63.5 x 46.6 mm)', 3, 6, 63.5, 46.6, 8.7, 7.21, 66.04, 46.6),
  'avery-l7162': mm('Avery L7162 (A4, 16 per sheet, 99.1 x 33.9 mm)', 2, 8, 99.1, 33.9, 12.9, 4.65, 101.6, 33.9),
  'avery-l7163': mm('Avery L7163 (A4, 14 per sheet, 99.1 x 38.1 mm)', 2, 7, 99.1, 38.1, 15.15, 4.65, 101.6, 38.1),
  'avery-l7165': mm('Avery L7165 (A4, 8 per sheet, 99.1 x 67.7 mm)', 2, 4, 99.1, 67.7, 13.1, 4.65, 101.6, 67.7),
  'avery-l7173': mm('Avery L7173 (A4, 10 per sheet, 99.1 x 57 mm)', 2, 5, 99.1, 57, 6, 4.65, 101.6, 57),
  'avery-l7651': mm('Avery L7651 (A4, 65 per sheet, 38.1 x 21.2 mm)', 5, 13, 38.1, 21.2, 10.7, 4.75, 40.6, 21.2),
  'avery-5160': inch('Avery 5160 (Letter, 30 per sheet, 2.625 x 1 in)', 3, 10, 2.625, 1, 0.5, 0.1875, 2.75, 1),
  'avery-5161': inch('Avery 5161 (Letter, 20 per sheet, 4 x 1 in)', 2, 10, 4, 1, 0.5, 0.15625, 4.1875, 1),
  'avery-5162': inch('Avery 5162 (Letter, 14 per sheet, 4 x 1.33 in)', 2, 7, 4, 4 / 3, 5 / 6, 0.15625, 4.1875, 4 / 3),
  'avery-5163': inch('Avery 5163 (Letter, 10 per sheet, 4 x 2 in)', 2, 5, 4, 2, 0.5, 0.15625, 4.1875, 2),
  'avery-5164': inch('Avery 5164 (Letter, 6 per sheet, 4 x 3.33 in)', 2, 3, 4, 10 / 3, 0.5, 0.15625, 4.1875, 10 / 3),
  'avery-5167': inch('Avery 5167 (Letter, 80 per sheet, 1.75 x 0.5 in)', 4, 20, 1.75, 0.5, 0.5, 0.3, 2.05, 0.5),
};

const toPt = (value: number, unit: 'mm' | 'in') => (unit === 'mm' ? (value * 72) / 25.4 : value * 72);

export const labelMaker: Engine = {
  id: 'label-maker',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'The labels, one block of lines each, with a blank line between labels.', required: true },
    template: { type: 'enum', values: Object.keys(LABEL_TEMPLATES), description: 'Label sheet. L-numbers are A4 sheets sold in the UK and Europe; 4-digit numbers are US Letter sheets (the same layouts are sold under other brands).', default: 'avery-l7160' },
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
