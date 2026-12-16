import { degrees } from 'pdf-lib';
import type { PDFDocument, PDFFont, PDFPage, RGB } from 'pdf-lib';
import { ToolError, type Engine, type FileData, type Param } from '../../registry.ts';
import { FONT_FAMILIES, assertWinAnsi, checkNumber, embedFamily, embedImage, inputPdf, isolateContent, loadPdf, pageSet, pageView, parseColor, pdfResult, plural, round2, stem } from './util.ts';
import type { FontFamily } from './util.ts';

// Text and image stamps drawn over existing pages. Positions are measured on the page as displayed, so a
// stamp sits upright in the chosen corner whatever the page's /Rotate entry is.

const POSITIONS = ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'] as const;
type Position = (typeof POSITIONS)[number];

const style: Record<string, Param> = {
  pages: { type: 'string', description: 'Pages to stamp, 1-based, such as "2-" or "1-3,5"; empty means every page.', default: '' },
  font: { type: 'enum', values: FONT_FAMILIES, description: 'Built-in font family.', default: 'helvetica' },
  size: { type: 'number', description: 'Font size in points.', default: 10 },
  color: { type: 'string', description: 'Text colour as hex, such as #000000.', default: '#000000' },
  margin: { type: 'number', description: 'Distance from the page edges, in points (1/72 inch).', default: 36 },
};

interface Style { font: PDFFont; size: number; color: RGB; margin: number }

function readStyle(doc: PDFDocument, args: Record<string, any>, bold = false): Style {
  checkNumber(args.size, 'size', 1, 1000);
  checkNumber(args.margin, 'margin', 0, 2000);
  const family = embedFamily(doc, args.font as FontFamily);
  return { font: bold ? family.bold : family.regular, size: args.size, color: parseColor(args.color), margin: args.margin };
}

/** Draw one line of text; `what` names it in the refusal when it is wider than the page between the margins. */
function drawAt(page: PDFPage, text: string, position: Position, s: Style, what: string, pageNumber: number): void {
  if (text === '') return;
  const view = pageView(page);
  const width = s.font.widthOfTextAtSize(text, s.size);
  const room = view.width - 2 * s.margin;
  if (width > room + 0.01) {
    throw new ToolError(`The ${what} is ${round2(width)} pt wide at size ${s.size}, but page ${pageNumber} has ${room > 0 ? `only ${round2(room)} pt` : 'no room'} between its ${s.margin} pt margins, so it would run off the page; shorten the text, lower "size" or "margin"`);
  }
  const x = position.endsWith('left') ? s.margin : position.endsWith('right') ? view.width - s.margin - width : (view.width - width) / 2;
  const y = position.startsWith('bottom') ? s.margin : view.height - s.margin - s.font.heightAtSize(s.size, { descender: false });
  const at = view.toPage(x, y);
  page.drawText(text, { x: at.x, y: at.y, size: s.size, font: s.font, color: s.color, rotate: degrees(view.rotation) });
}

const fill = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole));

function singleLine(text: string, label: string): string {
  if (/[\r\n]/.test(text)) throw new ToolError(`"${label}" must be a single line`);
  return text;
}

async function stampEach(
  input: FileData, args: Record<string, any>, suffix: string,
  draw: (page: PDFPage, sequence: number, selected: number, total: number, s: Style, pageNumber: number) => string[],
  bold = false,
) {
  const doc = await loadPdf(input);
  const s = readStyle(doc, args, bold);
  const indices = pageSet(args.pages, doc.getPageCount());
  const samples: string[] = [];
  indices.forEach((index, sequence) => {
    const page = doc.getPage(index);
    isolateContent(doc, page);
    const drawn = draw(page, sequence, indices.length, doc.getPageCount(), s, index + 1);
    if (sequence === 0 || sequence === indices.length - 1) samples.push(...drawn.filter(Boolean));
  });
  const first = samples[0];
  const last = samples[samples.length - 1];
  const note = first === undefined ? '' : `Stamped ${plural(indices.length, 'page')}: "${first}"${last !== first ? ` ... "${last}"` : ''}`;
  return pdfResult(doc, `${stem(input.name)}-${suffix}.pdf`, { stamped: indices.map((i) => i + 1), first, last }, note);
}

export const pdfPageNumbers: Engine = {
  id: 'pdf-page-numbers',
  outputsFiles: true,
  params: {
    input: inputPdf,
    format: { type: 'string', description: 'Text to draw; {n} is the number and {total} the last number, as in "Page {n} of {total}".', default: '{n}' },
    start: { type: 'number', description: 'Number given to the first stamped page; later stamped pages count up by one.', default: 1 },
    position: { type: 'enum', values: POSITIONS, description: 'Where on the page.', default: 'bottom-center' },
    ...style,
  },
  run(args) {
    const { input, format, start, position } = args;
    if (!Number.isInteger(start)) throw new ToolError('"start" must be a whole number');
    singleLine(format, 'format');
    return stampEach(input, args, 'numbered', (page, sequence, selected, _total, s, pageNumber) => {
      const text = fill(format, { n: start + sequence, total: start + selected - 1 });
      if (sequence === 0) assertWinAnsi(s.font, fill(format, { n: '0123456789', total: '-' }), 'format');
      drawAt(page, text, position, s, 'page number text', pageNumber);
      return [text];
    });
  },
};

const SLOT_NAMES: Record<Position, string> = {
  'top-left': 'header left', 'top-center': 'header centre', 'top-right': 'header right',
  'bottom-left': 'footer left', 'bottom-center': 'footer centre', 'bottom-right': 'footer right',
};

const slot = (where: string): Param => ({ type: 'string', description: `Text for the ${where}; {n} is the page number in the document and {total} the page count.`, default: '' });

export const pdfHeaderFooter: Engine = {
  id: 'pdf-header-footer',
  outputsFiles: true,
  params: {
    input: inputPdf,
    headerLeft: slot('top left'), headerCenter: slot('top centre'), headerRight: slot('top right'),
    footerLeft: slot('bottom left'), footerCenter: slot('bottom centre'), footerRight: slot('bottom right'),
    ...style,
  },
  run(args) {
    const slots: [Position, string][] = [
      ['top-left', args.headerLeft], ['top-center', args.headerCenter], ['top-right', args.headerRight],
      ['bottom-left', args.footerLeft], ['bottom-center', args.footerCenter], ['bottom-right', args.footerRight],
    ];
    if (slots.every(([, text]) => text === '')) throw new ToolError('Give at least one of headerLeft, headerCenter, headerRight, footerLeft, footerCenter, footerRight');
    for (const [position, text] of slots) singleLine(text, SLOT_NAMES[position]);
    return stampEach(args.input, args, 'header-footer', (page, sequence, _selected, total, s, pageNumber) => {
      const drawn: string[] = [];
      for (const [position, template] of slots) {
        const text = fill(template, { n: pageNumber, total });
        // Each box is named, so a refusal says which of the six holds the text.
        if (sequence === 0) assertWinAnsi(s.font, text, `${SLOT_NAMES[position]} text`);
        drawAt(page, text, position, s, `${SLOT_NAMES[position]} text`, pageNumber);
        drawn.push(text);
      }
      return drawn;
    });
  },
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DATE_FORMATS = ['iso', 'long', 'long-us', 'dmy', 'mdy'] as const;

/** Format a YYYY-MM-DD date after checking that the day exists in the proleptic Gregorian calendar. */
export function formatDate(date: string, format: (typeof DATE_FORMATS)[number]): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!match) throw new ToolError('"date" must be written as YYYY-MM-DD, such as 2026-03-09');
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1]!) throw new ToolError(`"date": ${date.trim()} is not a real calendar date`);
  const two = (n: number) => String(n).padStart(2, '0');
  switch (format) {
    case 'long': return `${day} ${MONTHS[month - 1]} ${year}`;
    case 'long-us': return `${MONTHS[month - 1]} ${day}, ${year}`;
    case 'dmy': return `${two(day)}/${two(month)}/${match[1]}`;
    case 'mdy': return `${two(month)}/${two(day)}/${match[1]}`;
    default: return `${match[1]}-${two(month)}-${two(day)}`;
  }
}

export const pdfDateStamp: Engine = {
  id: 'pdf-add-date',
  outputsFiles: true,
  params: {
    input: inputPdf,
    date: { type: 'string', description: 'The date to stamp, as YYYY-MM-DD. The tool never reads the clock.', required: true },
    format: { type: 'enum', values: DATE_FORMATS, description: 'iso 2026-03-09, long "9 March 2026", long-us "March 9, 2026", dmy 09/03/2026, mdy 03/09/2026.', default: 'iso', valueLabels: Object.fromEntries(DATE_FORMATS.map((format) => [format, format === 'iso' ? `ISO (${formatDate('2026-03-09', format)})` : formatDate('2026-03-09', format)])), hint: 'How the date is written.' },
    prefix: { type: 'string', description: 'Text placed before the date, such as "Received: ".', default: '' },
    position: { type: 'enum', values: POSITIONS, description: 'Where on the page.', default: 'top-right' },
    ...style,
  },
  run(args) {
    const text = singleLine(args.prefix, 'prefix') + formatDate(args.date, args.format);
    return stampEach(args.input, args, 'dated', (page, sequence, _selected, _total, s, pageNumber) => {
      if (sequence === 0) assertWinAnsi(s.font, text, 'prefix');
      drawAt(page, text, args.position, s, 'date text', pageNumber);
      return [text];
    });
  },
};

export const pdfBates: Engine = {
  id: 'pdf-bates',
  outputsFiles: true,
  params: {
    input: inputPdf,
    prefix: { type: 'string', description: 'Text before the number, such as "ABC-".', default: '' },
    suffix: { type: 'string', description: 'Text after the number.', default: '' },
    start: { type: 'number', description: 'Number of the first stamped page; each later stamped page adds one.', default: 1 },
    digits: { type: 'number', description: 'Minimum digits; shorter numbers are padded with leading zeros.', default: 6 },
    position: { type: 'enum', values: POSITIONS, description: 'Where on the page.', default: 'bottom-right' },
    ...style,
  },
  run(args) {
    const { prefix, suffix, start, digits } = args;
    if (!Number.isInteger(start) || start < 0 || start > 1e12) throw new ToolError('"start" must be a whole number from 0 to 1,000,000,000,000');
    if (!Number.isInteger(digits) || digits < 1 || digits > 15) throw new ToolError('"digits" must be a whole number from 1 to 15');
    singleLine(prefix, 'prefix');
    singleLine(suffix, 'suffix');
    return stampEach(args.input, args, 'bates', (page, sequence, _selected, _total, s, pageNumber) => {
      const text = `${prefix}${String(start + sequence).padStart(digits, '0')}${suffix}`;
      if (sequence === 0) assertWinAnsi(s.font, text, 'prefix or suffix');
      drawAt(page, text, args.position, s, 'Bates number', pageNumber);
      return [text];
    });
  },
};

export const pdfWatermark: Engine = {
  id: 'pdf-watermark',
  outputsFiles: true,
  params: {
    input: inputPdf,
    text: { type: 'string', description: 'Watermark text, one line, such as "DRAFT".', required: true },
    angle: { type: 'number', description: 'Counter-clockwise angle of the text in degrees; 0 is horizontal.', default: 45 },
    opacity: { type: 'number', description: 'Opacity from 0 (invisible) to 1 (solid).', default: 0.25 },
    ...style,
    size: { type: 'number', description: 'Font size in points; 0 sizes the text to span 70% of the line through the page centre at that angle, smaller if it would not fit within the margin.', default: 0 },
    color: { type: 'string', description: 'Text colour as hex.', default: '#808080' },
    margin: { type: 'number', description: 'Space to keep clear at the page edges, in points (1/72 inch); the watermark must fit inside it. 0 lets it reach the edges.', default: 0 },
  },
  async run(args) {
    const { text, angle, opacity } = args;
    const input = args.input as FileData;
    singleLine(text, 'text');
    if (text.trim() === '') throw new ToolError('"text" is empty; give the watermark text');
    checkNumber(angle, 'angle', -360, 360);
    checkNumber(opacity, 'opacity', 0, 1);
    checkNumber(args.size, 'size', 0, 2000);
    checkNumber(args.margin, 'margin', 0, 2000);
    const margin: number = args.margin;
    const doc = await loadPdf(input);
    const font = embedFamily(doc, args.font as FontFamily).bold;
    assertWinAnsi(font, text, 'watermark text');
    const color = parseColor(args.color);
    const indices = pageSet(args.pages, doc.getPageCount());
    const radians = (angle * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const sizes: number[] = [];
    for (const index of indices) {
      const page = doc.getPage(index);
      isolateContent(doc, page);
      const view = pageView(page);
      // The text's box at size 1 around the page centre (centred on its ascender height, the descender below),
      // turned; it must keep `margin` from every edge, so its farthest corner sets the largest size that fits.
      const unitWidth = font.widthOfTextAtSize(text, 1);
      const ascent = font.heightAtSize(1, { descender: false });
      const descent = font.heightAtSize(1) - ascent;
      const corners = [-unitWidth / 2, unitWidth / 2].flatMap((cx) => [ascent / 2, -ascent / 2 - descent].map((cy) => [cx * cos - cy * sin, cx * sin + cy * cos] as const));
      const halfX = Math.max(...corners.map(([px]) => Math.abs(px)));
      const halfY = Math.max(...corners.map(([, py]) => Math.abs(py)));
      const roomWidth = view.width - 2 * margin;
      const roomHeight = view.height - 2 * margin;
      const fits = roomWidth > 0 && roomHeight > 0 ? Math.min(roomWidth / 2 / halfX, roomHeight / 2 / halfY) : 0;
      if (fits <= 0) throw new ToolError(`Page ${index + 1} (${round2(view.width)} x ${round2(view.height)} pt) has no room inside ${margin} pt margins; lower "margin"`);
      let size: number = args.size;
      if (size === 0) {
        const span = Math.min(Math.abs(cos) < 1e-9 ? Infinity : view.width / Math.abs(cos), Math.abs(sin) < 1e-9 ? Infinity : view.height / Math.abs(sin));
        size = Math.min((0.7 * span) / unitWidth, fits);
      } else if (size > fits + 1e-6) {
        throw new ToolError(`At size ${size} the watermark takes ${round2(2 * halfX * size)} x ${round2(2 * halfY * size)} pt, but page ${index + 1} has only ${round2(roomWidth)} x ${round2(roomHeight)} pt inside its ${margin} pt margins, so it would run off the page; use size ${Math.floor(fits)} or less, size 0 to fit it, or a smaller "margin"`);
      }
      const width = font.widthOfTextAtSize(text, size);
      const rise = font.heightAtSize(size, { descender: false }) / 2;
      const x = view.width / 2 - (width / 2) * cos + rise * sin;
      const y = view.height / 2 - (width / 2) * sin - rise * cos;
      const at = view.toPage(x, y);
      page.drawText(text, { x: at.x, y: at.y, size, font, color, opacity, rotate: degrees(view.rotation + angle) });
      sizes.push(round2(size));
    }
    return pdfResult(doc, `${stem(input.name)}-watermarked.pdf`, { stamped: indices.map((i) => i + 1), fontSizes: sizes }, `Watermarked ${plural(indices.length, 'page')} with "${text}"`);
  },
};

export const pdfSign: Engine = {
  id: 'pdf-sign',
  outputsFiles: true,
  params: {
    input: inputPdf,
    signature: { type: 'file', description: 'Image of the signature (PNG with transparency works best; JPEG and other formats are accepted).', required: true, accept: ['image/*'] },
    page: { type: 'number', description: 'Page to sign, 1-based; 0 means the last page.', default: 0 },
    x: { type: 'number', description: 'Distance of the image\'s left edge from the left of the displayed page, in points (1/72 inch).', default: 72 },
    y: { type: 'number', description: 'Distance of the image\'s bottom edge from the bottom of the displayed page, in points.', default: 72 },
    width: { type: 'number', description: 'Drawn width in points; the height keeps the image\'s proportions.', default: 150 },
  },
  async run({ input, signature, page: pageNumber, x, y, width }, platform) {
    const file = input as FileData;
    const doc = await loadPdf(file);
    const count = doc.getPageCount();
    if (!Number.isInteger(pageNumber) || pageNumber < 0 || pageNumber > count) throw new ToolError(`"page" must be a whole number from 1 to ${count}, or 0 for the last page`);
    const page = doc.getPage(pageNumber === 0 ? count - 1 : pageNumber - 1);
    const view = pageView(page);
    checkNumber(width, 'width', 1, 14400);
    const image = await embedImage(doc, signature as FileData, platform, 'Signature');
    const height = (width * image.height) / image.width;
    if (x < 0 || y < 0 || x + width > view.width + 1e-6 || y + height > view.height + 1e-6) {
      throw new ToolError(`The image (${round2(width)} x ${round2(height)} pt at x=${x}, y=${y}) does not fit on the page, which is ${round2(view.width)} x ${round2(view.height)} pt; change x, y or width`);
    }
    isolateContent(doc, page);
    const at = view.toPage(x, y);
    page.drawImage(image, { x: at.x, y: at.y, width, height, rotate: degrees(view.rotation) });
    const signedPage = pageNumber === 0 ? count : pageNumber;
    return pdfResult(doc, `${stem(file.name)}-signed.pdf`, { page: signedPage, x, y, width: round2(width), height: round2(height) },
      `Signature image placed on page ${signedPage}, ${round2(width)} x ${round2(height)} pt at x=${x}, y=${y}`);
  },
};
