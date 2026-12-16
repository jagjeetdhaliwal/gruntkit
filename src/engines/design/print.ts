import { rgb, type PDFDocument, type PDFFont, type PDFPage } from 'pdf-lib';
import { ToolError, type Engine } from '../../registry.ts';
import { PAPER, assertWinAnsi, embedFamily, newPdf, pdfFile, savePdf, type FontFamily, type FontSet } from '../pdf/util.ts';
import { nameSlug } from '../pdf/documents.ts';
import { readColor } from './colorkit.ts';
import type { Surface } from '../../platform.ts';
import { escapeXml, num, toHex } from './util.ts';

// Printable pieces (business cards, certificates, flyers) laid out once as a list of drawing
// operations in points from the top-left, then written both to a PDF with the standard fonts and
// to an SVG preview. Text is measured with the PDF font, so the two agree.

export type Style = 'regular' | 'bold' | 'italic' | 'boldItalic';
type Op =
  | { t: 'rect'; x: number; y: number; w: number; h: number; fill?: string; stroke?: string; width?: number }
  | { t: 'line'; x1: number; y1: number; x2: number; y2: number; color: string; width: number }
  | { t: 'text'; x: number; y: number; text: string; size: number; style: Style; color: string; anchor: 'start' | 'middle' | 'end' };

export const SVG_FAMILY: Record<FontFamily, string> = {
  helvetica: 'Helvetica, Arial, sans-serif',
  times: "'Times New Roman', Times, serif",
  courier: "'Courier New', Courier, monospace",
};

export const hex = (text: string, label: string) => toHex({ ...readColor(text, label), a: 1 });
const pdfRgb = (value: string) => {
  const n = parseInt(value.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

export class Sheet {
  ops: Op[] = [];
  readonly fonts: FontSet;
  readonly family: FontFamily;
  constructor(fonts: FontSet, family: FontFamily) { this.fonts = fonts; this.family = family; }
  width(text: string, size: number, style: Style = 'regular'): number { return this.fonts[style].widthOfTextAtSize(text, size); }
  rect(x: number, y: number, w: number, h: number, fill?: string, stroke?: string, width = 1) { this.ops.push({ t: 'rect', x, y, w, h, fill, stroke, width }); }
  line(x1: number, y1: number, x2: number, y2: number, color: string, width = 0.5) { this.ops.push({ t: 'line', x1, y1, x2, y2, color, width }); }
  text(text: string, x: number, y: number, size: number, color: string, style: Style = 'regular', anchor: 'start' | 'middle' | 'end' = 'start') {
    if (text) this.ops.push({ t: 'text', x, y, text, size, style, color, anchor });
  }
  /** The largest size up to `max` at which `text` fits `room` points wide. */
  fit(text: string, max: number, room: number, style: Style = 'regular', min = 4): number {
    const w = this.width(text, 1, style);
    return Math.max(min, Math.min(max, w > 0 ? room / w : max));
  }
  /** Break text into lines no wider than `room` at `size`. */
  wrap(text: string, size: number, room: number, style: Style = 'regular'): string[] {
    const lines: string[] = [];
    for (const paragraph of text.split('\n')) {
      let line = '';
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (line && this.width(next, size, style) > room) { lines.push(line); line = word; } else line = next;
      }
      lines.push(line);
    }
    return lines;
  }
}

export function drawPdf(page: PDFPage, sheet: Sheet, ops: Op[], dx = 0, dy = 0) {
  const height = page.getHeight();
  for (const op of ops) {
    if (op.t === 'rect') {
      page.drawRectangle({ x: op.x + dx, y: height - (op.y + dy) - op.h, width: op.w, height: op.h, ...(op.fill ? { color: pdfRgb(op.fill) } : {}), ...(op.stroke ? { borderColor: pdfRgb(op.stroke), borderWidth: op.width } : {}) });
    } else if (op.t === 'line') {
      page.drawLine({ start: { x: op.x1 + dx, y: height - (op.y1 + dy) }, end: { x: op.x2 + dx, y: height - (op.y2 + dy) }, color: pdfRgb(op.color), thickness: op.width });
    } else {
      const font: PDFFont = sheet.fonts[op.style];
      const w = font.widthOfTextAtSize(op.text, op.size);
      const x = op.anchor === 'middle' ? op.x - w / 2 : op.anchor === 'end' ? op.x - w : op.x;
      page.drawText(op.text, { x: x + dx, y: height - (op.y + dy), size: op.size, font, color: pdfRgb(op.color) });
    }
  }
}

export function toSvg(sheet: Sheet, width: number, height: number, title: string): string {
  const n = (v: number) => num(v, 2);
  const body = sheet.ops.map((op) => {
    if (op.t === 'rect') return `<rect x="${n(op.x)}" y="${n(op.y)}" width="${n(op.w)}" height="${n(op.h)}" fill="${op.fill ?? 'none'}"${op.stroke ? ` stroke="${op.stroke}" stroke-width="${n(op.width ?? 1)}"` : ''}/>`;
    if (op.t === 'line') return `<line x1="${n(op.x1)}" y1="${n(op.y1)}" x2="${n(op.x2)}" y2="${n(op.y2)}" stroke="${op.color}" stroke-width="${n(op.width)}"/>`;
    const weight = op.style === 'bold' || op.style === 'boldItalic' ? ' font-weight="bold"' : '';
    const italic = op.style === 'italic' || op.style === 'boldItalic' ? ' font-style="italic"' : '';
    return `<text x="${n(op.x)}" y="${n(op.y)}" font-size="${n(op.size)}"${weight}${italic} fill="${op.color}"${op.anchor === 'start' ? '' : ` text-anchor="${op.anchor}"`}>${escapeXml(op.text)}</text>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(width)} ${n(height)}" width="${Math.round(width)}" height="${Math.round(height)}"><title>${escapeXml(title)}</title><g font-family="${escapeXml(SVG_FAMILY[sheet.family])}">${body}</g></svg>`;
}

/** Draw the operations on a canvas surface at `scale` pixels per point. */
export function drawCanvas(surface: Surface, sheet: Sheet, scale = 1): void {
  const c = surface.context;
  c.save();
  c.scale(scale, scale);
  for (const op of sheet.ops) {
    if (op.t === 'rect') {
      if (op.fill) { c.fillStyle = op.fill; c.fillRect(op.x, op.y, op.w, op.h); }
      if (op.stroke) { c.strokeStyle = op.stroke; c.lineWidth = op.width ?? 1; c.strokeRect(op.x, op.y, op.w, op.h); }
    } else if (op.t === 'line') {
      c.strokeStyle = op.color; c.lineWidth = op.width;
      c.beginPath(); c.moveTo(op.x1, op.y1); c.lineTo(op.x2, op.y2); c.stroke();
    } else {
      const weight = op.style === 'bold' || op.style === 'boldItalic' ? 'bold ' : '';
      const italic = op.style === 'italic' || op.style === 'boldItalic' ? 'italic ' : '';
      c.font = `${italic}${weight}${op.size}px ${SVG_FAMILY[sheet.family]}`;
      c.fillStyle = op.color;
      c.textAlign = op.anchor === 'middle' ? 'center' : op.anchor === 'end' ? 'right' : 'left';
      c.textBaseline = 'alphabetic';
      c.fillText(op.text, op.x, op.y);
    }
  }
  c.restore();
}

export const MM = 72 / 25.4;
export const trimmed = (value: unknown) => String(value ?? '').replace(/\r\n?/g, '\n').trim();
/** A one-line field: line breaks become spaces, since a PDF text line cannot hold one. */
export const oneLine = (value: unknown) => trimmed(value).replace(/\s*\n\s*/g, ' ');

export async function start(family: FontFamily, texts: string[], fontsName?: string): Promise<{ doc: PDFDocument; fonts: FontSet }> {
  const doc = await newPdf();
  const fonts = embedFamily(doc, family);
  assertWinAnsi(fonts.regular, texts.join('\n'), 'text', true, fontsName);
  return { doc, fonts };
}

// ------------------------------------------------------------------ business cards

const CARD_SIZES: Record<string, [number, number, string]> = {
  eu: [85 * MM, 55 * MM, '85 x 55 mm'],
  us: [3.5 * 72, 2 * 72, '3.5 x 2 in'],
};

export const businessCards: Engine = {
  id: 'business-cards',
  outputsFiles: true,
  params: {
    name: { type: 'string', description: 'Your name.', required: true },
    title: { type: 'string', description: 'Job title.', default: '' },
    company: { type: 'string', description: 'Company or trading name.', default: '' },
    phone: { type: 'string', description: 'Phone number.', default: '' },
    email: { type: 'string', description: 'Email address.', default: '' },
    website: { type: 'string', description: 'Website.', default: '' },
    address: { type: 'text', description: 'Address, on up to three lines.', default: '' },
    layout: { type: 'enum', values: ['left', 'centred', 'band'], description: 'left: name top left, details below; centred: everything centred; band: a coloured strip down the left edge.', default: 'left' },
    accent: { type: 'string', description: 'Accent colour for the name rule or band.', default: '#1e3a8a' },
    font: { type: 'enum', values: ['helvetica', 'times', 'courier'], description: 'Typeface (the PDF standard fonts, so nothing is embedded).', default: 'helvetica' },
    size: { type: 'enum', values: Object.keys(CARD_SIZES), description: 'eu is 85 x 55 mm (Europe, UK); us is 3.5 x 2 in (US, Canada).', default: 'eu', valueLabels: Object.fromEntries(Object.entries(CARD_SIZES).map(([key, [, , size]]) => [key, `${key.toUpperCase()} (${size})`])), hint: 'Card size.' },
    paper: { type: 'enum', values: ['a4', 'letter'], description: 'Sheet to print on; 10 cards fit either.', default: 'a4' },
    back: { type: 'string', description: 'Text for the back (such as the company name); empty prints fronts only. Backs are on page 2, mirrored for double-sided printing on the long edge.', default: '' },
  },
  async run(args) {
    const name = oneLine(args.name);
    if (!name) throw new ToolError('Give the name for the card');
    const fields = { title: oneLine(args.title), company: oneLine(args.company), phone: oneLine(args.phone), email: oneLine(args.email), website: oneLine(args.website) };
    // Up to three address lines fit (street, town, country); more are refused rather than dropped.
    const address = trimmed(args.address).split('\n').map((l) => l.trim()).filter(Boolean);
    if (address.length > 3) throw new ToolError(`The address has ${address.length} lines, but a card fits three; join some with a comma, such as "70173 Stuttgart, Deutschland"`);
    const back = oneLine(args.back);
    const accent = hex(args.accent, 'accent');
    const family = args.font as FontFamily;
    const { doc, fonts } = await start(family, [name, ...Object.values(fields), ...address, back]);
    const [cw, ch, sizeName] = CARD_SIZES[args.size]!;
    const ink = '#111827';
    const soft = '#4b5563';

    const front = new Sheet(fonts, family);
    const pad = 0.09 * cw;
    const contact = [fields.phone, fields.email, fields.website, ...address].filter(Boolean);
    const centred = args.layout === 'centred';
    const left = args.layout === 'band' ? pad + 0.06 * cw : pad;
    const room = cw - left - pad;
    if (args.layout === 'band') front.rect(0, 0, 0.06 * cw, ch, accent);
    const x = centred ? cw / 2 : left;
    const anchor = centred ? 'middle' : 'start';
    const nameSize = front.fit(name, 12, room, 'bold');
    let y = pad + nameSize;
    front.text(name, x, y, nameSize, ink, 'bold', anchor);
    if (fields.title) { y += 9.5; front.text(fields.title, x, y, front.fit(fields.title, 7.5, room), soft, 'regular', anchor); }
    if (args.layout !== 'band') {
      y += 6;
      front.line(centred ? cw / 2 - 14 : x, y, centred ? cw / 2 + 14 : x + 28, y, accent, 1.2);
    }
    if (fields.company) { y += 11; front.text(fields.company, x, y, front.fit(fields.company, 8, room, 'bold'), accent, 'bold', anchor); }
    // Contact lines sit at the foot of the card.
    const lineSize = Math.min(...contact.map((line) => front.fit(line, 6.8, room)), 6.8);
    let foot = ch - pad - (contact.length - 1) * lineSize * 1.35;
    if (foot < y + 8) throw new ToolError('There is too much text for one card; shorten the address or leave out a line');
    for (const line of contact) { front.text(line, x, foot, lineSize, ink, 'regular', anchor); foot += lineSize * 1.35; }

    const backSheet = new Sheet(fonts, family);
    if (back) {
      backSheet.rect(0, 0, cw, ch, accent);
      const size = backSheet.fit(back, 16, cw - 2 * pad, 'bold');
      backSheet.text(back, cw / 2, ch / 2 + size * 0.35, size, '#ffffff', 'bold', 'middle');
    }

    // Ten cards, two across and five down, centred, with crop marks outside the grid at every cut.
    const [pw, ph] = PAPER[args.paper]!;
    const [cols, rows] = [2, 5];
    const gx = (pw - cols * cw) / 2;
    const gy = (ph - rows * ch) / 2;
    const marks = (page: PDFPage) => {
      const mark = 9;
      const gap = 3;
      const color = rgb(0, 0, 0);
      for (let c = 0; c <= cols; c++) {
        const mx = gx + c * cw;
        page.drawLine({ start: { x: mx, y: ph - gy + gap }, end: { x: mx, y: ph - gy + gap + mark }, thickness: 0.3, color });
        page.drawLine({ start: { x: mx, y: gy - gap }, end: { x: mx, y: gy - gap - mark }, thickness: 0.3, color });
      }
      for (let r = 0; r <= rows; r++) {
        const my = ph - gy - r * ch;
        page.drawLine({ start: { x: gx - gap, y: my }, end: { x: gx - gap - mark, y: my }, thickness: 0.3, color });
        page.drawLine({ start: { x: pw - gx + gap, y: my }, end: { x: pw - gx + gap + mark, y: my }, thickness: 0.3, color });
      }
    };
    const fill = (sheet: Sheet, mirror: boolean) => {
      const page = doc.addPage([pw, ph]);
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) drawPdf(page, sheet, sheet.ops, gx + (mirror ? cols - 1 - c : c) * cw, gy + r * ch);
      marks(page);
    };
    fill(front, false);
    if (back) fill(backSheet, true);
    doc.setTitle(`Business cards, ${name}`);
    const file = pdfFile(`business-cards-${nameSlug(name) || 'card'}.pdf`, await savePdf(doc));
    const svg = toSvg(front, cw, ch, `Business card for ${name}`).replace('<g ', `<rect width="100%" height="100%" fill="#ffffff" stroke="#d1d5db"/><g `);
    return {
      text: `${file.name}: 10 cards of ${sizeName} on ${args.paper === 'a4' ? 'A4' : 'US Letter'}${back ? ', fronts on page 1 and backs on page 2' : ''}, with crop marks. Print at 100% (actual size), not "fit to page".`,
      data: { file: file.name, pages: back ? 2 : 1, cards: 10, size: sizeName, svg },
      files: [file],
    };
  },
};

// ------------------------------------------------------------------ certificates

export const certificate: Engine = {
  id: 'certificate',
  outputsFiles: true,
  params: {
    recipients: { type: 'text', description: 'Names of the people receiving it, one per line; each gets a page.', required: true },
    title: { type: 'string', description: 'Heading.', default: 'Certificate of Completion' },
    reason: { type: 'text', description: 'What it is for, such as "for completing the Introduction to Pottery course".', default: '' },
    issuer: { type: 'string', description: 'Who gives it: a club, class, team or company.', default: '' },
    date: { type: 'string', description: 'Date to show, written as you want it to appear.', default: '' },
    signers: { type: 'text', description: 'Up to 3 signature lines, one per line as "Name, Role".', default: '' },
    style: { type: 'enum', values: ['classic', 'modern'], description: 'classic: double border and serif type; modern: a colour band and sans-serif type.', default: 'classic' },
    accent: { type: 'string', description: 'Accent colour.', default: '#7c5c1e' },
    paper: { type: 'enum', values: ['a4', 'letter'], description: 'Paper, used in landscape.', default: 'a4' },
  },
  async run(args) {
    const names = trimmed(args.recipients).split('\n').map((l) => l.trim()).filter(Boolean);
    if (!names.length) throw new ToolError('Give at least one name');
    if (names.length > 500) throw new ToolError('Give at most 500 names');
    const signers = trimmed(args.signers).split('\n').map((l) => l.trim()).filter(Boolean).map((line) => { const at = line.indexOf(','); return at < 0 ? [line, ''] : [line.slice(0, at).trim(), line.slice(at + 1).trim()]; });
    if (signers.length > 3) throw new ToolError('Give at most 3 signers');
    const [title, reason, issuer, date] = [trimmed(args.title), trimmed(args.reason), trimmed(args.issuer), trimmed(args.date)];
    const family: FontFamily = args.style === 'classic' ? 'times' : 'helvetica';
    const { doc, fonts } = await start(family, [title, reason, issuer, date, ...signers.flat()]);
    // A name the built-in fonts cannot draw is left out with a note, so one name does not stop the rest.
    const charset = new Set(fonts.regular.getCharacterSet());
    const lacking = (name: string) => [...new Set([...name].filter((ch) => !charset.has(ch.codePointAt(0)!)))];
    const skipped = names.map((name) => ({ name, chars: lacking(name) })).filter((n) => n.chars.length);
    const why = (n: { name: string; chars: string[] }) => `${n.name} (${n.chars.join(' ')})`;
    if (skipped.length === names.length) {
      throw new ToolError(`The certificate fonts cannot draw ${skipped.length === 1 ? `the name ${why(skipped[0]!)}` : `any of the names, for example ${why(skipped[0]!)}`}; only Western European letters can be printed for now`);
    }
    if (skipped.length) names.splice(0, names.length, ...names.filter((name) => !lacking(name).length));
    const accent = hex(args.accent, 'accent');
    const [ph, pw] = PAPER[args.paper]!;
    const ink = '#1f2937';
    let preview = '';
    for (const person of names) {
      const s = new Sheet(fonts, family);
      if (args.style === 'classic') {
        s.rect(18, 18, pw - 36, ph - 36, undefined, accent, 3);
        s.rect(28, 28, pw - 56, ph - 56, undefined, accent, 0.8);
      } else {
        s.rect(0, 0, pw, 70, accent);
        s.rect(0, ph - 14, pw, 14, accent);
      }
      const room = pw - 140;
      const head = s.fit(title.toUpperCase(), 34, room, 'bold');
      s.text(title.toUpperCase(), pw / 2, args.style === 'classic' ? 110 : 48, head, args.style === 'classic' ? accent : '#ffffff', 'bold', 'middle');
      s.text('This is presented to', pw / 2, 170, 13, '#6b7280', 'italic', 'middle');
      const nameSize = s.fit(person, 40, room, args.style === 'classic' ? 'boldItalic' : 'bold');
      s.text(person, pw / 2, 225, nameSize, ink, args.style === 'classic' ? 'boldItalic' : 'bold', 'middle');
      s.line(pw / 2 - 170, 240, pw / 2 + 170, 240, accent, 0.8);
      let y = 272;
      for (const line of s.wrap(reason, 14, room).slice(0, 4)) { s.text(line, pw / 2, y, 14, ink, 'regular', 'middle'); y += 19; }
      if (issuer || date) s.text([issuer, date].filter(Boolean).join('  ·  '), pw / 2, Math.max(y + 8, 330), 12, '#4b5563', 'regular', 'middle');
      if (signers.length) {
        const slot = (pw - 160) / signers.length;
        signers.forEach(([who, role], i) => {
          const cx = 80 + slot * (i + 0.5);
          s.line(cx - Math.min(90, slot / 2 - 12), ph - 92, cx + Math.min(90, slot / 2 - 12), ph - 92, ink, 0.6);
          s.text(who!, cx, ph - 76, s.fit(who!, 11, slot - 24, 'bold'), ink, 'bold', 'middle');
          if (role) s.text(role, cx, ph - 62, s.fit(role, 9.5, slot - 24), '#6b7280', 'regular', 'middle');
        });
      }
      drawPdf(doc.addPage([pw, ph]), s, s.ops);
      if (!preview) preview = toSvg(s, pw, ph, `${title} for ${person}`).replace('<g ', '<rect width="100%" height="100%" fill="#ffffff"/><g ');
    }
    doc.setTitle(title);
    const file = pdfFile(`${nameSlug(title) || 'certificate'}.pdf`, await savePdf(doc));
    const note = skipped.length
      ? `Left out ${skipped.length} name${skipped.length === 1 ? '' : 's'} with letters the certificate fonts cannot draw (only Western European letters for now): ${skipped.slice(0, 10).map(why).join(', ')}${skipped.length > 10 ? ` and ${skipped.length - 10} more` : ''}.`
      : '';
    return {
      text: `${file.name}: ${names.length} certificate${names.length === 1 ? '' : 's'}, one per page, ${args.paper === 'a4' ? 'A4' : 'US Letter'} landscape.${note ? `\n${note}` : ''}`,
      data: { file: file.name, pages: names.length, skipped: skipped.map((n) => n.name), svg: preview },
      files: [file],
    };
  },
};

// ------------------------------------------------------------------ flyers

export const flyer: Engine = {
  id: 'flyer',
  outputsFiles: true,
  params: {
    headline: { type: 'string', description: 'The big line, such as the event name.', required: true },
    subheading: { type: 'string', description: 'A line under the headline.', default: '' },
    when: { type: 'string', description: 'Date and time, as you want them shown.', default: '' },
    where: { type: 'string', description: 'Place.', default: '' },
    details: { type: 'text', description: 'More text: a few short lines or a paragraph.', default: '' },
    action: { type: 'string', description: 'What to do next, at the foot: a website, phone number or "Free entry".', default: '' },
    layout: { type: 'enum', values: ['bold', 'classic', 'minimal'], description: 'bold: colour background with white type; classic: white page with a colour header; minimal: white page, coloured headline.', default: 'bold' },
    accent: { type: 'string', description: 'Main colour.', default: '#db2777' },
    font: { type: 'enum', values: ['helvetica', 'times', 'courier'], description: 'Typeface.', default: 'helvetica' },
    paper: { type: 'enum', values: ['a4', 'letter', 'a3', 'a5', 'tabloid'], description: 'Paper size, portrait.', default: 'a4' },
  },
  async run(args) {
    const [headline, subheading, when, where, details, action] = ['headline', 'subheading', 'when', 'where', 'details', 'action'].map((k) => trimmed(args[k]));
    if (!headline) throw new ToolError('Give a headline');
    const family = args.font as FontFamily;
    const { doc, fonts } = await start(family, [headline, subheading!, when!, where!, details!, action!]);
    const accent = hex(args.accent, 'accent');
    const [pw, ph] = PAPER[args.paper]!;
    const k = pw / 595.28;
    const s = new Sheet(fonts, family);
    const bold = args.layout === 'bold';
    const fg = bold ? '#ffffff' : '#111827';
    const margin = 48 * k;
    const room = pw - 2 * margin;
    const classic = args.layout === 'classic';
    if (bold) s.rect(0, 0, pw, ph, accent);
    let y = margin;
    // The subheading is set on one line, as large as fits up to 28 pt.
    const sub = subheading ? Math.min(28 * k, s.fit(subheading, 28 * k, room)) : 0;
    const subLines = subheading ? s.wrap(subheading, sub, room) : [];
    // In the classic layout the white headline and subheading sit on the colour header, so they
    // must end above its foot: where the lowest letters reach, with the descent of the last line.
    const headerFoot = ph * 0.36 - 16 * k;
    const textFoot = (size: number, count: number) => subLines.length
      ? margin + size * 0.85 + count * size * 0.98 + sub * 0.3 + (subLines.length - 1) * sub * 1.25 + sub * 0.25
      : margin + size * 0.85 + (count - 1) * size * 0.98 + size * 0.2;
    // Headline: as large as fits, wrapped onto at most three lines (and, in classic, inside the header).
    let size = 96 * k;
    let lines = s.wrap(headline!.toUpperCase(), size, room, 'bold');
    const tooBig = () => lines.length > 3 || lines.some((l) => s.width(l, size, 'bold') > room) || (classic && textFoot(size, lines.length) > headerFoot);
    while (tooBig() && size > 18 * k) { size -= 2 * k; lines = s.wrap(headline!.toUpperCase(), size, room, 'bold'); }
    const wide = lines.find((l) => s.width(l, size, 'bold') > room);
    if (wide) throw new ToolError(`The headline word "${wide.split(' ').find((word) => s.width(word, size, 'bold') > room) ?? wide}" is too long to fit across the page even at ${num(size, 1)} pt; shorten it, break it with a space or choose a bigger paper size`);
    // When even the smallest headline does not fit, the header grows to hold it.
    const headerHeight = classic ? Math.max(ph * 0.36, textFoot(size, lines.length) + 16 * k) : 0;
    if (classic) s.rect(0, 0, pw, headerHeight, accent);
    const headColor = args.layout === 'minimal' ? accent : classic ? '#ffffff' : fg;
    y += size * 0.85;
    for (const line of lines) { s.text(line, margin, y, size, headColor, 'bold'); y += size * 0.98; }
    if (subheading) {
      y += sub * 0.3;
      for (const line of subLines) { s.text(line, margin, y, sub, classic ? '#ffffff' : fg); y += sub * 1.25; }
    }
    y = Math.max(y + 30 * k, classic ? headerHeight + 50 * k : y);
    const facts = [when, where].filter(Boolean) as string[];
    for (const fact of facts) {
      const fs = Math.min(24 * k, s.fit(fact, 24 * k, room - 18 * k, 'bold'));
      s.rect(margin, y - fs * 0.8, 6 * k, fs, bold ? '#ffffff' : accent);
      s.text(fact, margin + 18 * k, y, fs, fg, 'bold');
      y += fs * 1.7;
    }
    if (details) {
      y += 10 * k;
      const ds = 15 * k;
      for (const line of s.wrap(details, ds, room)) {
        if (y > ph - margin - 70 * k) throw new ToolError('The details do not fit on the page; shorten them or choose a bigger paper size');
        if (s.width(line, ds, 'regular') > room) throw new ToolError(`The word "${line}" in the details is too long to fit across the page; shorten it, break it with a space or choose a bigger paper size`);
        s.text(line, margin, y, ds, fg); y += ds * 1.45;
      }
    }
    if (action) {
      const as = Math.min(22 * k, s.fit(action, 22 * k, room - 40 * k, 'bold'));
      const h = as * 2.2;
      const top = ph - margin - h;
      s.rect(margin, top, pw - 2 * margin, h, bold ? '#ffffff' : accent);
      s.text(action, pw / 2, top + h / 2 + as * 0.35, as, bold ? accent : '#ffffff', 'bold', 'middle');
    }
    drawPdf(doc.addPage([pw, ph]), s, s.ops);
    doc.setTitle(headline);
    const file = pdfFile(`${nameSlug(headline!) || 'flyer'}.pdf`, await savePdf(doc));
    const svg = toSvg(s, pw, ph, headline!).replace('<g ', '<rect width="100%" height="100%" fill="#ffffff"/><g ');
    return { text: `${file.name}: one ${args.paper === 'letter' ? 'US Letter' : args.paper === 'tabloid' ? 'Tabloid' : args.paper.toUpperCase()} page, headline set at ${num(size, 1)} pt.`, data: { file: file.name, pages: 1, headlineSize: num(size, 1), svg }, files: [file] };
  },
};

