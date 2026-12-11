import { rgb } from 'pdf-lib';
import type { PDFDocument, PDFFont, PDFImage, RGB } from 'pdf-lib';
import type { Platform } from '../../platform.ts';
import { ToolError, type FileData, type Param } from '../../registry.ts';
import { Flow, wrapRuns, type Run } from '../pdf/flow.ts';
import { PAPER, PAPER_NAMES, checkNumber, embedFamily, embedImage, type FontFamily, type FontSet } from '../pdf/util.ts';

// Block layout shared by the document converters: styled paragraphs with list markers, tables that
// split across pages, images, rules and page breaks, drawn with the built-in PDF fonts. Page
// management and line wrapping come from the Flow used by markdown-to-pdf.

export interface Span {
  /** A newline is a forced line break. */
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  script?: 'super' | 'sub';
  /** Text colour, each channel 0-1. */
  color?: Rgb;
  /** Highlight behind the text, each channel 0-1. */
  background?: Rgb;
  /** Font size in points, as the document gives it (kept between 0.3 and 4 times the body size). */
  size?: number;
  /** A family other than the body font: Times for serif, Helvetica for sans-serif, Courier for monospace. */
  family?: 'serif' | 'sans' | 'mono';
  /** Lower-case letters drawn as smaller capitals. */
  smallCaps?: boolean;
  /** Drawn in capitals. */
  caps?: boolean;
}

export type Rgb = readonly [number, number, number];

export type Align = 'left' | 'center' | 'right' | 'justify';

export interface TextBlock {
  kind: 'text';
  spans: Span[];
  /** 0 is a document title, 1-6 are heading levels. */
  heading?: number;
  /** Left indent in points. */
  indent?: number;
  /** A list bullet or number, drawn to the left of the first line. */
  marker?: string;
  /** Vertical bars (for quotations) at these x offsets. */
  bars?: number[];
  align?: Align;
  /** Preformatted: monospaced, spaces kept, on a shaded background. */
  pre?: boolean;
}

/** An image still to be decoded. Sizes are in points; without them 96 pixels make one inch. */
export interface ImageSource { kind: 'imageSource'; file: FileData; width?: number; height?: number; label?: string; indent?: number }

export interface ImageBlock { kind: 'image'; image: PDFImage; width: number; height: number; indent?: number; maxHeightShare?: number }

export interface TableCell {
  /** Paragraphs and images, top to bottom. */
  content: (Span[] | ImageSource | ImageBlock)[];
  /** Number of columns covered. */
  span?: number;
  /** Continues the cell above: drawn empty, with no line between the two. */
  mergeUp?: boolean;
  header?: boolean;
  align?: Align;
  /** Background fill, each channel 0-1. */
  shade?: Rgb;
}

export interface TableBlock {
  kind: 'table';
  rows: TableCell[][];
  /** Leading rows that are repeated at the top of every page the table runs onto. */
  headerRows?: number;
  /** Font size in points; the default is a little under the body size. */
  fontSize?: number;
  /** When the table is too wide at `fontSize`, shrink the text down to this size before wrapping it. */
  minFontSize?: number;
  /** Column widths in points as the document gives them; scaled down together when they are wider than the page. */
  columnWidths?: number[];
  /** Where a table narrower than the page sits. */
  align?: 'left' | 'center' | 'right';
}

export type Block = TextBlock | ImageSource | ImageBlock | TableBlock | { kind: 'rule' } | { kind: 'pageBreak' };

// ---------------------------------------------------------------------------
// Characters the standard fonts can draw

const SPACES = /[\t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;
const INVISIBLE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufe00-\ufe0f\ufeff]/g;
const HYPHENS = /[\u2010\u2011\u2212]/g;

/**
 * The one rule for text the built-in fonts cannot draw. Tabs and the various Unicode spaces become a
 * plain space, invisible formatting characters are removed, and the hyphen, non-breaking hyphen and
 * minus sign become "-". Any other character outside WinAnsi is an error, or "?" when replacing.
 */
export class TextGuard {
  replaced = 0;
  private readonly known: Set<number>;
  private readonly replace: boolean;

  constructor(font: PDFFont, replace: boolean) {
    this.known = new Set(font.getCharacterSet());
    this.replace = replace;
  }

  clean(text: string): string {
    if (/^[\n\x20-\x7e]*$/.test(text)) return text;
    const normal = text.normalize('NFC').replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(SPACES, ' ').replace(INVISIBLE, '').replace(HYPHENS, '-');
    let out = '';
    for (const ch of normal) {
      const code = ch.codePointAt(0)!;
      if (ch === '\n' || this.known.has(code)) { out += ch; continue; }
      if (!this.replace) {
        const at = normal.indexOf(ch);
        const near = normal.slice(Math.max(0, at - 20), at + ch.length + 20).replace(/\n/g, ' ').trim();
        throw new ToolError(`The document contains "${ch}" (U+${code.toString(16).toUpperCase().padStart(4, '0')}), near "${near}", which the built-in PDF fonts cannot draw; `
          + 'only Latin text in the Windows-1252 (WinAnsi) set is supported. Set "replaceUnsupported" to true to print "?" in place of each such character');
      }
      out += '?';
      this.replaced++;
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Parameters shared by the converters

export const fontParam: Param = { type: 'enum', values: ['helvetica', 'times'], description: 'Built-in font family for body text; code and preformatted text use Courier. The fonts of the source document are not used.', default: 'helvetica' };
export const replaceParam: Param = {
  type: 'boolean', default: false,
  description: 'The built-in fonts draw only the Windows-1252 (WinAnsi) character set. By default a document with any other visible character is rejected, naming the first one; set this to print "?" in place of each such character and report how many were replaced.',
};

export const pageParams = (fontSize: number, orientation: readonly string[] = ['portrait', 'landscape']): Record<string, Param> => ({
  pageSize: { type: 'enum', values: PAPER_NAMES, description: 'Paper size.', default: 'a4' },
  orientation: { type: 'enum', values: orientation, description: orientation[0] === 'auto' ? 'Page orientation; "auto" uses landscape for a sheet that is too wide for a portrait page at the chosen font size.' : 'Page orientation.', default: orientation[0]! },
  margin: { type: 'number', description: 'Page margin in points (1/72 inch).', default: 54 },
  fontSize: { type: 'number', description: 'Body font size in points.', default: fontSize },
  lineHeight: { type: 'number', description: 'Line height as a multiple of the font size.', default: 1.3 },
  font: fontParam,
  replaceUnsupported: replaceParam,
});

export function checkPage(args: Record<string, any>): void {
  checkNumber(args.fontSize, 'fontSize', 4, 72);
  checkNumber(args.lineHeight, 'lineHeight', 0.8, 5);
  checkNumber(args.margin, 'margin', 0, 400);
}

export function pageSize(paper: string, landscape: boolean, margin: number): [number, number] {
  const [short, long] = PAPER[paper]!;
  const size: [number, number] = landscape ? [long, short] : [short, long];
  if (size[0] - 2 * margin < 72 || size[1] - 2 * margin < 72) throw new ToolError('"margin" leaves less than one inch of page; make it smaller');
  return size;
}

export interface Style {
  body: FontSet;
  code: FontSet;
  /** Body font size. */
  base: number;
  leading: number;
  guard: TextGuard;
  /** For spans in another family: the document, the body family's name and the sets embedded so far (on first use). */
  doc?: PDFDocument;
  family?: FontFamily;
  others?: Map<FontFamily, FontSet>;
}

export function makeStyle(doc: PDFDocument, args: Record<string, any>): Style {
  const body = embedFamily(doc, args.font);
  return {
    body, code: embedFamily(doc, 'courier'), base: args.fontSize, leading: args.lineHeight, guard: new TextGuard(body.regular, args.replaceUnsupported === true),
    doc, family: args.font, others: new Map(),
  };
}

/**
 * Check and clean every piece of text in the blocks once, in document order, before any measuring.
 * The renderer cleans text again as it draws, which finds nothing more to replace, so the count of
 * replaced characters is that of the document and not of how often its text was measured.
 */
export function cleanBlocks(blocks: Block[], guard: TextGuard): void {
  const spans = (list: Span[]) => { for (const span of list) span.text = guard.clean(span.text); };
  for (const block of blocks) {
    if (block.kind === 'text') {
      if (block.marker !== undefined) block.marker = guard.clean(block.marker);
      spans(block.spans);
    } else if (block.kind === 'imageSource') {
      if (block.label !== undefined) block.label = guard.clean(block.label);
    } else if (block.kind === 'table') {
      for (const row of block.rows) {
        for (const cell of row) {
          for (const item of cell.content) {
            if (Array.isArray(item)) spans(item);
            else if (item.kind === 'imageSource' && item.label !== undefined) item.label = guard.clean(item.label);
          }
        }
      }
    }
  }
}

export const replacedNote = (guard: TextGuard): string =>
  guard.replaced > 0 ? `${guard.replaced} character${guard.replaced === 1 ? '' : 's'} outside the WinAnsi set printed as "?"` : '';

// ---------------------------------------------------------------------------
// List counters

const ROMAN: readonly (readonly [number, string])[] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];

export type CounterKind = 'decimal' | 'lowerLetter' | 'upperLetter' | 'lowerRoman' | 'upperRoman';

/**
 * A list number in the given style. Letters after "z" continue "aa, ab" (as browsers do) or, with
 * `repeatLetters`, "aa, bb" (as Word does). Roman numerals stop at 3999; beyond that, and for
 * numbers below 1, the plain number is used.
 */
export function formatCounter(n: number, kind: CounterKind, repeatLetters = false): string {
  if (kind === 'decimal' || n < 1 || !Number.isInteger(n)) return String(n);
  if (kind === 'lowerLetter' || kind === 'upperLetter') {
    let out = '';
    if (repeatLetters) {
      out = String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.floor((n - 1) / 26) + 1);
    } else {
      for (let rest = n; rest > 0; rest = Math.floor((rest - 1) / 26)) out = String.fromCharCode(97 + ((rest - 1) % 26)) + out;
    }
    return kind === 'upperLetter' ? out.toUpperCase() : out;
  }
  if (n > 3999) return String(n);
  let out = '';
  let rest = n;
  for (const [value, letters] of ROMAN) while (rest >= value) { out += letters; rest -= value; }
  return kind === 'upperRoman' ? out.toUpperCase() : out;
}

// ---------------------------------------------------------------------------
// Images

export interface ImageStats { images: number; imagesNotShown: number }

const placeholder = (source: ImageSource): Span[] => [{ text: `[image not shown: ${source.label || source.file.name}]`, italic: true }];

/**
 * Decode every pending image in place. PNG and JPEG are embedded as they are, other formats go
 * through the platform's decoder; an image that cannot be read becomes a visible placeholder line.
 */
export async function resolveImages(blocks: Block[], doc: PDFDocument, platform: Platform, stats: ImageStats): Promise<void> {
  const cache = new Map<Uint8Array, PDFImage | undefined>();
  const load = async (source: ImageSource): Promise<ImageBlock | undefined> => {
    if (!cache.has(source.file.bytes)) {
      let image: PDFImage | undefined;
      try { image = await embedImage(doc, source.file, platform); } catch { image = undefined; }
      cache.set(source.file.bytes, image);
    }
    const image = cache.get(source.file.bytes);
    if (!image || !(image.width > 0 && image.height > 0)) { stats.imagesNotShown++; return undefined; }
    stats.images++;
    const ratio = image.height / image.width;
    let { width, height } = source;
    if (!(width && width > 0) && !(height && height > 0)) { width = image.width * 0.75; height = image.height * 0.75; }
    else if (!(width && width > 0)) width = height! / ratio;
    else if (!(height && height > 0)) height = width * ratio;
    return { kind: 'image', image, width: width!, height: height!, indent: source.indent };
  };
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    if (block.kind === 'imageSource') {
      blocks[i] = (await load(block)) ?? { kind: 'text', spans: placeholder(block), indent: block.indent };
    } else if (block.kind === 'table') {
      for (const row of block.rows) {
        for (const cell of row) {
          for (let k = 0; k < cell.content.length; k++) {
            const item = cell.content[k]!;
            if (!Array.isArray(item) && item.kind === 'imageSource') cell.content[k] = (await load(item)) ?? placeholder(item);
          }
        }
      }
    }
  }
}

/** Reduce blocks to what a table cell can hold: paragraphs and images. A nested table becomes one line per row, cells separated by " | ". */
export function cellContent(blocks: Block[]): TableCell['content'] {
  const out: TableCell['content'] = [];
  for (const block of blocks) {
    if (block.kind === 'text') out.push(block.marker ? [{ text: `${block.marker} ` }, ...block.spans] : block.spans);
    else if (block.kind === 'imageSource' || block.kind === 'image') out.push(block);
    else if (block.kind === 'table') {
      for (const row of block.rows) {
        const line: Span[] = [];
        row.forEach((cell, index) => {
          if (index > 0) line.push({ text: ' | ' });
          cell.content.forEach((item, k) => {
            if (k > 0) line.push({ text: ' ' });
            if (Array.isArray(item)) line.push(...item.map((span) => ({ ...span, text: span.text.replace(/\n/g, ' ') })));
            else out.push(item);
          });
        });
        out.push(line);
      }
    }
  }
  return out;
}

export const spansText = (spans: readonly Span[]): string => spans.map((span) => span.text).join('');

// ---------------------------------------------------------------------------
// Drawing

interface StyledRun extends Run { underline?: boolean; strike?: boolean; rise?: number; background?: RGB }
type Atom = StyledRun & { width: number; space: boolean };

const HEADING_SCALE = [2.2, 2, 1.6, 1.3, 1.15, 1, 0.9];
const GREY = rgb(0.6, 0.6, 0.6);
const LINE = rgb(0.45, 0.45, 0.45);
const SHADE = rgb(0.95, 0.95, 0.95);
const HEADER_SHADE = rgb(0.91, 0.91, 0.91);
const CELL_PAD = 3.5;
const TABLE_LEADING = 1.25;

interface CellLine { height: number; atoms?: Atom[]; size?: number; image?: ImageBlock; width?: number }
interface CellLayout { cell: TableCell; x: number; width: number; items: CellLine[] }

export interface RenderOptions {
  /** Lay out without drawing, to count pages. */
  dry?: boolean;
  /** Multiplies image sizes (the text size is set through the style). */
  imageScale?: number;
}

export class Renderer {
  readonly flow: Flow;
  private readonly style: Style;
  private readonly dry: boolean;
  private readonly imageScale: number;

  constructor(doc: PDFDocument, size: readonly [number, number], margin: number, style: Style, options: RenderOptions = {}) {
    this.flow = new Flow(doc, size, margin);
    this.style = style;
    this.dry = options.dry === true;
    this.imageScale = options.imageScale ?? 1;
  }

  private get bodyHeight(): number { return this.flow.size[1] - 2 * this.flow.margin; }

  render(blocks: readonly Block[]): void {
    for (const block of blocks) {
      switch (block.kind) {
        case 'text': this.text(block); break;
        case 'image': this.image(block); break;
        case 'table': this.table(block); break;
        case 'rule': this.rule(); break;
        case 'pageBreak': if (!this.flow.atTop) this.flow.newPage(); break;
        case 'imageSource': throw new Error('resolveImages must run before render');
      }
    }
  }

  /** The font set for a span: Courier for code and monospace, else the body family or, for a span in the other family, that one (embedded on first use). */
  private fontSet(span: Span): FontSet {
    const { style } = this;
    if (span.code || span.family === 'mono') return style.code;
    const wanted: FontFamily | undefined = span.family === 'serif' ? 'times' : span.family === 'sans' ? 'helvetica' : undefined;
    if (!wanted || !style.doc || !style.others || wanted === style.family) return style.body;
    let set = style.others.get(wanted);
    if (!set) { set = embedFamily(style.doc, wanted); style.others.set(wanted, set); }
    return set;
  }

  private font(span: Span, forceBold: boolean): PDFFont {
    const set = this.fontSet(span);
    const bold = forceBold || span.bold === true;
    return bold ? (span.italic ? set.boldItalic : set.bold) : span.italic ? set.italic : set.regular;
  }

  /** Styled runs for spans, split into the segments between forced line breaks. */
  private runs(spans: readonly Span[], size: number, forceBold = false): StyledRun[][] {
    const segments: StyledRun[][] = [[]];
    for (const span of spans) {
      const font = this.font(span, forceBold);
      // A span's own size is the size the document asked for (kept between 0.3 and 4 times the body size).
      const at = span.size && span.size > 0 ? Math.min(Math.max(span.size, this.style.base * 0.3), this.style.base * 4) : size;
      const scaled = span.script ? at * 0.68 : span.code ? at * 0.92 : at;
      const rise = span.script === 'super' ? at * 0.36 : span.script === 'sub' ? -at * 0.14 : undefined;
      const color = span.color ? rgb(...span.color) : undefined;
      const background = span.background ? rgb(...span.background) : undefined;
      this.style.guard.clean(span.caps ? span.text.toUpperCase() : span.text).split('\n').forEach((piece, index) => {
        if (index > 0) segments.push([]);
        if (piece === '') return;
        const base = { font, underline: span.underline, strike: span.strike, rise, color, background };
        if (!span.smallCaps) { segments[segments.length - 1]!.push({ ...base, text: piece, size: scaled }); return; }
        // Small capitals: lower-case letters as capitals at 80 %.
        for (const part of piece.split(/(\p{Ll}+)/u)) {
          if (part === '') continue;
          const lower = /^\p{Ll}/u.test(part);
          segments[segments.length - 1]!.push({ ...base, text: lower ? this.style.guard.clean(part.toUpperCase()) : part, size: lower ? scaled * 0.8 : scaled });
        }
      });
    }
    return segments;
  }

  private wrap(segments: StyledRun[][], width: number, preserve = false): Atom[][] {
    return segments.flatMap((segment) => wrapRuns(segment, Math.max(width, 1), preserve) as Atom[][]);
  }

  /** Draw one wrapped line with its left edge at `x` and its baseline at `baseline`; `stretch` widens each space (justified text). */
  private drawLine(line: readonly Atom[], x: number, baseline: number, stretch = 0): void {
    if (this.dry) return;
    const page = this.flow.page;
    let cursor = x;
    const same = (a: Atom, b: Atom) => a.font === b.font && a.size === b.size && a.underline === b.underline && a.strike === b.strike && a.rise === b.rise
      && a.color === b.color && a.background === b.background;
    for (let i = 0; i < line.length;) {
      const first = line[i]!;
      let text = '';
      let width = 0;
      // With stretched spaces every atom is placed on its own.
      while (i < line.length && same(line[i]!, first) && (stretch === 0 || text === '')) {
        text += line[i]!.text;
        width += line[i]!.width + (stretch && line[i]!.space ? stretch : 0);
        i++;
      }
      const y = baseline + (first.rise ?? 0);
      if (first.background) page.drawRectangle({ x: cursor, y: y - first.size * 0.24, width, height: first.size * 1.12, color: first.background });
      if (text.trim() !== '') page.drawText(text, { x: cursor, y, font: first.font, size: first.size, ...(first.color ? { color: first.color } : {}) });
      const thickness = Math.max(first.size * 0.055, 0.4);
      const ink = first.color ? { color: first.color } : {};
      if (first.underline) page.drawLine({ start: { x: cursor, y: y - first.size * 0.13 }, end: { x: cursor + width, y: y - first.size * 0.13 }, thickness, ...ink });
      if (first.strike) page.drawLine({ start: { x: cursor, y: y + first.size * 0.27 }, end: { x: cursor + width, y: y + first.size * 0.27 }, thickness, ...ink });
      cursor += width;
    }
  }

  private static widthOf(line: readonly Atom[]): number { return line.reduce((sum, atom) => sum + atom.width, 0); }

  private text(block: TextBlock): void {
    const { flow, style } = this;
    const heading = block.heading;
    const size = heading !== undefined ? style.base * HEADING_SCALE[Math.min(Math.max(heading, 0), 6)]! : block.pre ? style.base * 0.9 : style.base;
    const leading = heading !== undefined ? 1.25 : style.leading;
    const spans = block.pre ? block.spans.map((span) => ({ ...span, code: true, text: span.text.replace(/\t/g, '    ') })) : block.spans;
    const fallbackFont = block.pre ? style.code.regular : style.body.regular;
    const marker = block.marker ? style.guard.clean(block.marker) : '';
    const markerWidth = marker ? style.body.regular.widthOfTextAtSize(marker, size) : 0;
    let indent = Math.min(block.indent ?? 0, flow.width * 0.6);
    if (marker && markerWidth + 5 > indent) indent = Math.min(markerWidth + 5, flow.width * 0.6);
    if (block.pre) indent += 6;
    const width = flow.width - indent;
    const segments = this.runs(spans, block.pre ? style.base : size, heading !== undefined).map((segment) =>
      // An empty preformatted line still takes its place.
      (block.pre && segment.length === 0 ? [{ text: ' ', font: fallbackFont, size }] : segment));
    // Justified text stretches every line but the last of each paragraph or forced break.
    const lastLines = new Set<Atom[]>();
    const lines = segments.flatMap((segment) => {
      const wrapped = wrapRuns(segment, Math.max(width, 1), block.pre) as Atom[][];
      if (wrapped.length) lastLines.add(wrapped[wrapped.length - 1]!);
      return wrapped;
    });

    const gap = heading !== undefined ? size * 0.8 : block.marker !== undefined ? style.base * 0.25 : style.base * 0.6;
    flow.gap(gap);
    // Keep a heading with at least the first line of what follows.
    if (heading !== undefined) flow.need(size * leading + style.base * style.leading);
    lines.forEach((line, index) => {
      const tallest = line.reduce((best, atom) => Math.max(best, atom.rise === undefined ? atom.size : 0), 0) || size;
      const box = tallest * leading;
      const font = line.find((atom) => atom.size === tallest)?.font ?? fallbackFont;
      flow.need(box);
      const baseline = flow.y - (box - font.heightAtSize(tallest)) / 2 - font.heightAtSize(tallest, { descender: false });
      if (!this.dry) {
        if (block.pre) flow.page.drawRectangle({ x: flow.margin + indent - 6, y: flow.y - box, width: width + 6, height: box, color: SHADE });
        for (const bar of block.bars ?? []) {
          flow.page.drawLine({ start: { x: flow.margin + bar, y: flow.y }, end: { x: flow.margin + bar, y: flow.y - box }, thickness: 2, color: rgb(0.75, 0.75, 0.75) });
        }
        if (index === 0 && marker) {
          flow.page.drawText(marker, { x: flow.margin + Math.max(indent - markerWidth - 5, 0), y: baseline, font: style.body.regular, size });
        }
      }
      const free = width - Renderer.widthOf(line);
      const shift = block.align === 'center' ? free / 2 : block.align === 'right' ? free : 0;
      const spaces = line.filter((atom) => atom.space).length;
      const stretch = block.align === 'justify' && !lastLines.has(line) && spaces > 0 && free > 0 ? free / spaces : 0;
      this.drawLine(line, flow.margin + indent + Math.max(shift, 0), baseline, stretch);
      flow.y -= box;
    });
    flow.gap(heading !== undefined ? size * 0.35 : gap);
  }

  private rule(): void {
    const gap = this.style.base * 0.6;
    this.flow.gap(gap);
    if (this.dry) this.flow.need(1); else this.flow.rule();
    this.flow.gap(gap);
  }

  private image(block: ImageBlock): void {
    const { flow } = this;
    const indent = Math.min(block.indent ?? 0, flow.width * 0.6);
    const roomWidth = flow.width - indent;
    const roomHeight = this.bodyHeight * (block.maxHeightShare ?? 1);
    const scale = Math.min(this.imageScale, roomWidth / block.width, roomHeight / block.height);
    const width = block.width * scale;
    const height = block.height * scale;
    flow.gap(this.style.base * 0.6);
    flow.need(height);
    if (!this.dry) flow.page.drawImage(block.image, { x: flow.margin + indent, y: flow.y - height, width, height });
    flow.y -= height;
    flow.gap(this.style.base * 0.6);
  }

  // -------------------------------------------------------------------------
  // Tables

  /** Width of each paragraph on one line and of its widest word, at font size 1 (text widths scale with the size). */
  private measureCell(cell: TableCell): { natural: number; word: number; fixed: number } {
    let natural = 0;
    let word = 0;
    let fixed = 0;
    for (const item of cell.content) {
      if (!Array.isArray(item)) {
        if (item.kind === 'image') fixed = Math.max(fixed, Math.min(item.width * this.imageScale, 160));
        continue;
      }
      for (const segment of this.runs(item, 1, cell.header === true)) {
        let line = 0;
        let current = 0;
        for (const run of segment) {
          // Words can run across style changes, so measure piece by piece and reset at spaces.
          for (const piece of run.text.split(/( +)/)) {
            if (piece === '') continue;
            const width = run.font.widthOfTextAtSize(piece, run.size);
            line += width;
            if (piece[0] === ' ') current = 0; else { current += width; word = Math.max(word, current); }
          }
        }
        natural = Math.max(natural, line);
      }
    }
    return { natural, word, fixed };
  }

  /** Column count and, per column, the unit widths of its single-column cells. */
  private measureColumns(block: TableBlock) {
    const columns = Math.max(1, ...block.rows.map((row) => row.reduce((sum, cell) => sum + Math.max(cell.span ?? 1, 1), 0)));
    const natural = new Array<number>(columns).fill(0);
    const word = new Array<number>(columns).fill(0);
    const fixed = new Array<number>(columns).fill(0);
    const spanning: { from: number; span: number; natural: number }[] = [];
    for (const row of block.rows) {
      let column = 0;
      for (const cell of row) {
        const span = Math.max(cell.span ?? 1, 1);
        const measured = this.measureCell(cell);
        if (span === 1) {
          natural[column] = Math.max(natural[column]!, measured.natural);
          word[column] = Math.max(word[column]!, measured.word);
          fixed[column] = Math.max(fixed[column]!, measured.fixed);
        } else {
          spanning.push({ from: column, span, natural: measured.natural });
        }
        column += span;
      }
    }
    return { columns, natural, word, fixed, spanning };
  }

  /** The width a table would take with every cell on one line, at the given font size. */
  naturalTableWidth(block: TableBlock, fontSize: number): number {
    const { natural, fixed } = this.measureColumns(block);
    return natural.reduce((sum, width, i) => sum + Math.max(width * fontSize, fixed[i]!) + 2 * CELL_PAD, 0);
  }

  private columnWidths(block: TableBlock): { widths: number[]; fontSize: number } {
    const available = this.flow.width;
    const measured = this.measureColumns(block);
    const { columns, natural, word, fixed, spanning } = measured;
    const pad = 2 * CELL_PAD;
    let fontSize = block.fontSize ?? this.style.base * 0.92;
    // Widths the document states are kept, scaled down together when they do not fit.
    const given = block.columnWidths;
    if (given && given.length === columns && given.every((width) => Number.isFinite(width) && width > 0)) {
      const sum = given.reduce((total, width) => total + width, 0);
      const scale = Math.min(1, available / sum);
      return { widths: given.map((width) => width * scale), fontSize };
    }
    const total = (size: number) => natural.reduce((sum, width, i) => sum + Math.max(width * size, fixed[i]!) + pad, 0);
    if (block.minFontSize !== undefined && total(fontSize) > available) {
      const text = natural.reduce((sum, width) => sum + width, 0);
      const fitting = text > 0 ? (available - columns * pad - fixed.reduce((sum, width) => sum + width, 0)) / text : fontSize;
      fontSize = Math.min(fontSize, Math.max(block.minFontSize, Math.floor(fitting * 20) / 20));
    }
    const wide = natural.map((width, i) => Math.max(width * fontSize, fixed[i]!, 4) + pad);
    // A cell across several columns may need more room than they have on their own.
    for (const cell of spanning) {
      const have = wide.slice(cell.from, cell.from + cell.span).reduce((sum, width) => sum + width, 0);
      const want = cell.natural * fontSize + pad;
      if (want > have) for (let i = cell.from; i < cell.from + cell.span && i < columns; i++) wide[i]! += (want - have) / cell.span;
    }
    const wideTotal = wide.reduce((sum, width) => sum + width, 0);
    if (wideTotal <= available) return { widths: wide, fontSize };
    // Too wide: every column keeps room for its longest word where possible, and the rest is shared
    // in proportion to how much more each column would like.
    const cap = Math.max(available / columns, 30);
    const narrow = word.map((width, i) => Math.min(Math.max(width * fontSize, Math.min(fixed[i]!, 36), 4) + pad, cap, wide[i]!));
    const narrowTotal = narrow.reduce((sum, width) => sum + width, 0);
    if (narrowTotal >= available) return { widths: narrow.map((width) => (width * available) / narrowTotal), fontSize };
    const wanted = wide.map((width, i) => width - narrow[i]!);
    const wantedTotal = wanted.reduce((sum, width) => sum + width, 0);
    return { widths: narrow.map((width, i) => width + ((available - narrowTotal) * wanted[i]!) / wantedTotal), fontSize };
  }

  private layoutRow(row: readonly TableCell[], widths: readonly number[], fontSize: number, maxImageHeight: number): CellLayout[] {
    const cells: CellLayout[] = [];
    let column = 0;
    let x = 0;
    const lineHeight = fontSize * TABLE_LEADING;
    const place = (cell: TableCell) => {
      const span = Math.max(cell.span ?? 1, 1);
      const width = widths.slice(column, column + span).reduce((sum, w) => sum + w, 0);
      const inner = Math.max(width - 2 * CELL_PAD, 1);
      const items: CellLine[] = [];
      if (!cell.mergeUp) {
        for (const item of cell.content) {
          if (Array.isArray(item)) {
            if (spansText(item).trim() === '') continue;
            for (const atoms of this.wrap(this.runs(item, fontSize, cell.header === true), inner)) {
              items.push({ height: lineHeight, atoms, size: fontSize, width: Renderer.widthOf(atoms) });
            }
          } else if (item.kind === 'image') {
            const scale = Math.min(this.imageScale, inner / item.width, maxImageHeight / item.height);
            items.push({ height: item.height * scale + 2, image: item, width: item.width * scale });
          }
        }
      }
      cells.push({ cell, x, width, items });
      column += span;
      x += width;
    };
    for (const cell of row) if (column < widths.length) place(cell);
    while (column < widths.length) place({ content: [] });
    return cells;
  }

  private table(source: TableBlock): void {
    if (source.rows.length === 0) return;
    // Header rows are set in bold.
    const block: TableBlock = { ...source, rows: source.rows.map((row, index) => (index < (source.headerRows ?? 0) ? row.map((cell) => ({ ...cell, header: true })) : row)) };
    const { flow, style } = this;
    const { widths, fontSize } = this.columnWidths(block);
    const tableWidth = widths.reduce((sum, width) => sum + width, 0);
    const spare = Math.max(flow.width - tableWidth, 0);
    const left = flow.margin + (block.align === 'center' ? spare / 2 : block.align === 'right' ? spare : 0);
    const maxImageHeight = this.bodyHeight * 0.6;
    const rows = block.rows.map((row) => this.layoutRow(row, widths, fontSize, maxImageHeight));
    const heightOf = (row: CellLayout[]) => Math.max(fontSize * TABLE_LEADING, ...row.map((cell) => cell.items.reduce((sum, item) => sum + item.height, 0))) + 2 * CELL_PAD;
    let headerCount = Math.min(Math.max(block.headerRows ?? 0, 0), rows.length);
    const headerHeight = rows.slice(0, headerCount).reduce((sum, row) => sum + heightOf(row), 0);
    // A header that would fill much of the page is drawn once and not repeated.
    const repeat = headerCount > 0 && headerCount < rows.length && headerHeight <= this.bodyHeight * 0.35;
    if (!repeat) headerCount = 0;
    const metrics = { ascent: style.body.regular.heightAtSize(fontSize, { descender: false }), height: style.body.regular.heightAtSize(fontSize) };

    const hline = (y: number, from = left, to = left + tableWidth) => {
      if (!this.dry) flow.page.drawLine({ start: { x: from, y }, end: { x: to, y }, thickness: 0.5, color: LINE });
    };
    /** Draw part of a row: for each cell the items from `from[i]` up to `to[i]`. */
    const segment = (row: CellLayout[], from: number[], to: number[], height: number, firstOnPage: boolean, shaded: boolean) => {
      const top = flow.y;
      row.forEach((cell, i) => {
        const x = left + cell.x;
        if (!this.dry) {
          if (cell.cell.shade) flow.page.drawRectangle({ x, y: top - height, width: cell.width, height, color: rgb(...cell.cell.shade) });
          else if (shaded || cell.cell.header) flow.page.drawRectangle({ x, y: top - height, width: cell.width, height, color: HEADER_SHADE });
          flow.page.drawLine({ start: { x, y: top }, end: { x, y: top - height }, thickness: 0.5, color: LINE });
          if (i === row.length - 1) flow.page.drawLine({ start: { x: x + cell.width, y: top }, end: { x: x + cell.width, y: top - height }, thickness: 0.5, color: LINE });
        }
        // A cell that continues the one above has no line over it, except where a page starts.
        if (!cell.cell.mergeUp || firstOnPage || from[i]! > 0) hline(top, x, x + cell.width);
        let y = top - CELL_PAD;
        for (let k = from[i]!; k < to[i]!; k++) {
          const item = cell.items[k]!;
          const free = cell.width - 2 * CELL_PAD - (item.width ?? 0);
          const shift = cell.cell.align === 'right' ? free : cell.cell.align === 'center' ? free / 2 : 0;
          const itemX = x + CELL_PAD + Math.max(shift, 0);
          if (item.atoms) {
            const baseline = y - (item.height - metrics.height) / 2 - metrics.ascent;
            this.drawLine(item.atoms, itemX, baseline);
          } else if (item.image && !this.dry) {
            flow.page.drawImage(item.image.image, { x: itemX, y: y - item.height + 2, width: item.width!, height: item.height - 2 });
          }
          y -= item.height;
        }
      });
      flow.y -= height;
    };
    const whole = (row: CellLayout[], firstOnPage: boolean, shaded: boolean) =>
      segment(row, row.map(() => 0), row.map((cell) => cell.items.length), heightOf(row), firstOnPage, shaded);
    const nextPage = () => {
      hline(flow.y);
      flow.newPage();
      for (let i = 0; i < headerCount; i++) whole(rows[i]!, i === 0, true);
    };

    flow.gap(style.base * 0.6);
    const firstBody = rows[headerCount];
    // Start the table where its header and at least a line of the first row fit.
    flow.need(headerHeight * (repeat ? 1 : 0) + Math.min(firstBody ? heightOf(firstBody) : 0, fontSize * TABLE_LEADING * 2 + 2 * CELL_PAD));
    // Moving to a new page only helps when this one holds more than the repeated header.
    let emptyPage = flow.atTop;
    for (let i = 0; i < headerCount; i++) whole(rows[i]!, i === 0, true);
    let fresh = true; // No body row has been drawn on this page yet.
    const turn = () => { nextPage(); fresh = true; emptyPage = true; };
    const pageRoom = this.bodyHeight - (repeat ? headerHeight : 0);
    const room = () => flow.y - flow.margin;
    for (let index = headerCount; index < rows.length; index++) {
      const row = rows[index]!;
      const height = heightOf(row);
      const shaded = !repeat && index < (block.headerRows ?? 0);
      if (height > room() + 1e-6 && height <= pageRoom + 1e-6 && !emptyPage) turn();
      if (height <= room() + 1e-6) {
        whole(row, fresh, shaded);
        fresh = false;
        emptyPage = false;
        continue;
      }
      // The row is taller than a page: split it between lines.
      const from = row.map(() => 0);
      for (;;) {
        const limit = room() - 2 * CELL_PAD;
        const to = row.map((cell, i) => {
          let used = 0;
          let k = from[i]!;
          while (k < cell.items.length && used + cell.items[k]!.height <= limit + 1e-6) used += cell.items[k++]!.height;
          return k;
        });
        const stuck = row.some((cell, i) => to[i] === from[i] && from[i]! < cell.items.length);
        if (stuck && !emptyPage) { turn(); continue; }
        // On an empty page take at least one item from every unfinished cell, so that the loop always advances.
        if (stuck) row.forEach((cell, i) => { if (to[i] === from[i] && from[i]! < cell.items.length) to[i] = from[i]! + 1; });
        const taken = Math.max(fontSize * TABLE_LEADING, ...row.map((cell, i) => cell.items.slice(from[i]!, to[i]!).reduce((sum, item) => sum + item.height, 0)));
        segment(row, from, to, taken + 2 * CELL_PAD, fresh, shaded);
        fresh = false;
        emptyPage = false;
        row.forEach((_, i) => { from[i] = to[i]!; });
        if (row.every((cell, i) => from[i]! >= cell.items.length)) break;
        turn();
      }
    }
    hline(flow.y);
    flow.gap(style.base * 0.6);
  }
}

/** Draw blocks into a document on pages of one size and return the renderer (for its page count). */
export function renderBlocks(doc: PDFDocument, size: readonly [number, number], margin: number, style: Style, blocks: readonly Block[], options: RenderOptions = {}): Renderer {
  const renderer = new Renderer(doc, size, margin, style, options);
  renderer.render(blocks);
  return renderer;
}
