import { rgb } from 'pdf-lib';
import type { PDFDocument, PDFFont, PDFImage, PDFPage, RGB } from 'pdf-lib';
import type { Platform } from '../../platform.ts';
import { ToolError, type FileData, type Param } from '../../registry.ts';
import { Flow, wrapRuns, type Run } from '../pdf/flow.ts';
import { PAPER, PAPER_NAMES, checkNumber, embedFamily, embedImage, type FontFamily, type FontSet } from '../pdf/util.ts';
import { embedWideFamily } from '../pdf/wide-font.ts';
import { NO_REACH, reach, resolveBorder, runsThrough, sameBorder, strokeEdge, visible, type BorderSide, type Borders, type Joint, type Reach, type Side } from './borders.ts';
import { pushAll } from '../extremes.ts';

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
  /** The target of a hyperlink this text belongs to (writers that can make links use it). */
  link?: string;
  /** The " (address)" added after a link's text for formats without links; left out where the link is made. */
  linkAddress?: boolean;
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
  /** For a numbered list item, its number and numbering style (the marker shows them). */
  counter?: { value: number; kind: CounterKind };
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
  /** Paragraphs, images and tables, top to bottom. */
  content: (Span[] | ImageSource | ImageBlock | TableBlock)[];
  /** Number of columns covered. */
  span?: number;
  /** Continues the cell above: drawn empty, with no line between the two. */
  mergeUp?: boolean;
  header?: boolean;
  align?: Align;
  /** Background fill, each channel 0-1. */
  shade?: Rgb;
  /** The cell's own borders, used when its table has a frame (the CSS border model). A cell that continues one above carries that cell's borders. */
  borders?: Borders;
  /** Room between the cell's box (inside its borders) and its content in points, top, right, bottom and left; 3.5 on every side when left out. */
  padding?: readonly [number, number, number, number];
  /** Where the content sits in a cell taller than it; top when left out. */
  valign?: VAlign;
  /** Rows the cell covers, counting its own; the cells it covers below are given as `mergeUp`. Its content is laid out across them all. */
  rowSpan?: number;
  /** The width the document states for the cell's content, or for its column as a percentage of the table. */
  width?: Length;
}

export type VAlign = 'top' | 'middle' | 'bottom';
/** A stated width: in points, or as a percentage of the width there is. */
export type Length = { pt: number } | { pct: number };

/** Borders as CSS draws them. A table without one is drawn as a light grid of thin grey lines. */
export interface TableFrame {
  /** The table's own border. */
  borders: Borders;
  /** The collapsing border model: neighbouring borders share one line and the stronger is drawn. Otherwise each cell draws its own box, `spacing` apart. */
  collapse: boolean;
  /** Horizontal and vertical space between cells, and between them and the frame, in points (separated model only). */
  spacing: readonly [number, number];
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
  frame?: TableFrame;
  /** The width the document states for the table: in points, or a percentage of the width there is. */
  width?: Length;
  /** Widths stated for some columns (in points, or percentages of the table's width), used with `width` and the cells' own widths when `columnWidths` does not apply. */
  columnSpecs?: (Length | undefined)[];
  /** Background behind the whole table, under the rows and cells. */
  background?: Rgb;
}

export type Block = TextBlock | ImageSource | ImageBlock | TableBlock | { kind: 'rule' } | { kind: 'pageBreak' };

// ---------------------------------------------------------------------------
// Characters the standard fonts can draw

const SPACES = /[\t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;
const INVISIBLE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufe00-\ufe0f\ufeff]/g;
const HYPHENS = /[\u2010\u2011\u2212]/g;

/** Thrown on the first character the standard fonts cannot draw, so the conversion starts again with the wide fonts embedded. */
export class NeedsWideFonts extends Error {}

/**
 * The one rule for text the fonts cannot draw. Tabs and the various Unicode spaces become a plain space,
 * invisible formatting characters are removed, and the hyphen, non-breaking hyphen and minus sign become "-".
 * Any other character none of the fonts has is an error, or "?" when replacing. With `retry`, a character
 * outside the standard fonts throws NeedsWideFonts instead.
 */
export class TextGuard {
  replaced = 0;
  private readonly known: Set<number>;
  private readonly replace: boolean;
  private readonly retry: boolean;
  private readonly wide: boolean;

  constructor(fonts: PDFFont[], replace: boolean, options: { retry?: boolean; wide?: boolean } = {}) {
    this.known = new Set(fonts.flatMap((font) => font.getCharacterSet()));
    this.replace = replace;
    this.retry = options.retry === true;
    this.wide = options.wide === true;
  }

  clean(text: string): string {
    if (/^[\n\x20-\x7e]*$/.test(text)) return text;
    const normal = text.normalize('NFC').replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(SPACES, ' ').replace(INVISIBLE, '').replace(HYPHENS, '-');
    let out = '';
    for (const ch of normal) {
      const code = ch.codePointAt(0)!;
      if (ch === '\n' || this.known.has(code)) { out += ch; continue; }
      if (this.retry) throw new NeedsWideFonts();
      if (!this.replace) {
        const at = normal.indexOf(ch);
        const near = normal.slice(Math.max(0, at - 20), at + ch.length + 20).replace(/\n/g, ' ').trim();
        throw new ToolError(`The document contains "${ch}" (U+${code.toString(16).toUpperCase().padStart(4, '0')}), near "${near}", which this tool's fonts cannot draw; `
          + (this.wide ? 'they cover Latin, Greek and Cyrillic letters and common symbols, but not emoji or other scripts. ' : 'here they cover only Western European letters. ')
          + 'Set "replaceUnsupported" to true (tick "Replace unsupported") to print "?" in place of each such character');
      }
      out += '?';
      this.replaced++;
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Parameters shared by the converters

export const fontParam: Param = { type: 'enum', values: ['helvetica', 'times'], description: 'Font family for body text; code and preformatted text use Courier. The fonts of the source document are not used. Letters these PDF standard fonts lack (Polish, Czech, Turkish, Greek, Cyrillic, arrows and other symbols) are drawn with Liberation Sans, embedded with just the characters used.', default: 'helvetica' };
export const replaceParam: Param = {
  type: 'boolean', default: false,
  description: 'The fonts cover Latin, Greek and Cyrillic letters and common symbols, but not emoji, Chinese, Japanese, Korean, Arabic, Hebrew, Indic or other scripts. By default a document with such a character is refused, naming the first one; set this to print "?" in place of each and report how many were replaced.',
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
  /** Liberation Sans, for characters the standard fonts lack; present only when the document has some. */
  wide?: FontSet;
  /** For spans in another family: the document, the body family's name and the sets embedded so far (on first use). */
  doc?: PDFDocument;
  family?: FontFamily;
  others?: Map<FontFamily, FontSet>;
}

/**
 * The fonts for a conversion. The first attempt uses only the standard fonts and, when the platform can supply
 * the wide fonts, stops at the first character they lack (NeedsWideFonts); withWideFonts then runs the conversion
 * again with `attempt` "wide", which embeds Liberation Sans as well.
 */
export async function makeStyle(doc: PDFDocument, args: Record<string, any>, platform?: Platform, attempt: 'first' | 'wide' = 'first'): Promise<Style> {
  const body = embedFamily(doc, args.font);
  const wide = attempt === 'wide' && platform ? await embedWideFamily(doc, platform) : undefined;
  const replace = args.replaceUnsupported === true;
  const guard = new TextGuard(wide ? [body.regular, wide.regular] : [body.regular], replace, { retry: attempt === 'first' && platform?.pdfAssets !== undefined, wide: wide !== undefined });
  return { body, code: embedFamily(doc, 'courier'), base: args.fontSize, leading: args.lineHeight, guard, ...(wide ? { wide } : {}), doc, family: args.font, others: new Map() };
}

/** Runs a conversion with the standard fonts, and once more with the wide fonts when its text needs them. */
export async function withWideFonts<T>(convert: (attempt: 'first' | 'wide') => Promise<T>): Promise<T> {
  try {
    return await convert('first');
  } catch (error) {
    if (!(error instanceof NeedsWideFonts)) throw error;
  }
  return convert('wide');
}

const charsets = new WeakMap<PDFFont, Set<number>>();
const charsetOf = (font: PDFFont): Set<number> => {
  let set = charsets.get(font);
  if (!set) charsets.set(font, (set = new Set(font.getCharacterSet())));
  return set;
};

/**
 * `text` cut into pieces, each drawn with `font` or, for words with a character it lacks, with `wide`. Whole words
 * change font, so a word is not split between two fonts (text extraction would then see two words).
 */
export function byFont(text: string, font: PDFFont, wide: PDFFont | undefined): { text: string; font: PDFFont }[] {
  if (!wide || /^[\n\x20-\x7e]*$/.test(text)) return [{ text, font }];
  const known = charsetOf(font);
  const out: { text: string; font: PDFFont }[] = [];
  for (const word of text.split(/(\s+)/)) {
    if (word === '') continue;
    const last = out.at(-1);
    const use = /^\s+$/.test(word) ? last?.font ?? font : [...word].every((ch) => known.has(ch.codePointAt(0)!)) ? font : wide;
    if (last?.font === use) last.text += word;
    else out.push({ text: word, font: use });
  }
  return out;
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
      cleanTable(block);
    }
  }
  function cleanTable(block: TableBlock): void {
    for (const row of block.rows) {
      for (const cell of row) {
        for (const item of cell.content) {
          if (Array.isArray(item)) spans(item);
          else if (item.kind === 'imageSource' && item.label !== undefined) item.label = guard.clean(item.label);
          else if (item.kind === 'table') cleanTable(item);
        }
      }
    }
  }
}

export const replacedNote = (guard: TextGuard): string =>
  guard.replaced > 0 ? `${guard.replaced} character${guard.replaced === 1 ? '' : 's'} the PDF fonts cannot draw (such as emoji) printed as "?"` : '';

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
  const table = async (block: TableBlock): Promise<void> => {
    for (const row of block.rows) {
      for (const cell of row) {
        for (let k = 0; k < cell.content.length; k++) {
          const item = cell.content[k]!;
          if (Array.isArray(item)) continue;
          if (item.kind === 'imageSource') cell.content[k] = (await load(item)) ?? placeholder(item);
          else if (item.kind === 'table') await table(item);
        }
      }
    }
  };
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    if (block.kind === 'imageSource') {
      blocks[i] = (await load(block)) ?? { kind: 'text', spans: placeholder(block), indent: block.indent };
    } else if (block.kind === 'table') {
      await table(block);
    }
  }
}

/**
 * Reduce blocks to what a table cell can hold: paragraphs, images and, with `keepTables`, tables. A
 * table that is not kept becomes one line per row, cells separated by " | ".
 */
export function cellContent(blocks: Block[], keepTables = false): TableCell['content'] {
  const out: TableCell['content'] = [];
  for (const block of blocks) {
    if (block.kind === 'text') out.push(block.marker ? [{ text: `${block.marker} ` }, ...block.spans] : block.spans);
    else if (block.kind === 'imageSource' || block.kind === 'image') out.push(block);
    else if (block.kind === 'table' && keepTables) out.push(block);
    else if (block.kind === 'table') {
      for (const row of block.rows) {
        const line: Span[] = [];
        row.forEach((cell, index) => {
          if (index > 0) line.push({ text: ' | ' });
          cell.content.forEach((item, k) => {
            if (k > 0) line.push({ text: ' ' });
            if (Array.isArray(item)) pushAll(line, item.map((span) => ({ ...span, text: span.text.replace(/\n/g, ' ') })));
            else if (item.kind === 'table') pushAll(line, flatText(item));
            else out.push(item);
          });
        });
        out.push(line);
      }
    }
  }
  return out;
}

/** The text of a table on one line: rows separated by " / ", cells by " | ". */
function flatText(block: TableBlock): Span[] {
  const out: Span[] = [];
  block.rows.forEach((row, r) => {
    if (r > 0) out.push({ text: ' / ' });
    row.forEach((cell, c) => {
      if (c > 0) out.push({ text: ' | ' });
      cell.content.forEach((item, k) => {
        if (k > 0) out.push({ text: ' ' });
        if (Array.isArray(item)) pushAll(out, item.map((span) => ({ ...span, text: span.text.replace(/\n/g, ' ') })));
        else if (item.kind === 'table') pushAll(out, flatText(item));
      });
    });
  });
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
/** A nested table whose narrowest sensible width is this many times the room in its cell is shown as text. */
const SQUEEZE = 2;

/** One line, image or nested table row in a cell. */
interface CellLine { height: number; atoms?: Atom[]; size?: number; image?: ImageBlock; width?: number; table?: TableLayout; row?: number }
interface CellLayout {
  cell: TableCell;
  /** Left edge from the table's left edge, and width, of the cell's box. */
  x: number;
  width: number;
  items: CellLine[];
  col: number;
  span: number;
  /** Room between the box and the content: the padding plus what borders take. */
  padLeft: number;
  padRight: number;
  insetTop: number;
  insetBottom: number;
  /** The padding above and below the content. */
  padTop: number;
  padBottom: number;
  /** For a cell across rows whose content is laid out across them all: the last of those rows, and what the border under it takes. */
  spread?: number;
  spreadInsetBottom?: number;
}

const DEFAULT_PADDING = [CELL_PAD, CELL_PAD, CELL_PAD, CELL_PAD] as const;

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

  private font(span: Span, forceBold: boolean, set: FontSet | undefined = this.fontSet(span)): PDFFont | undefined {
    if (!set) return undefined;
    const bold = forceBold || span.bold === true;
    return bold ? (span.italic ? set.boldItalic : set.bold) : span.italic ? set.italic : set.regular;
  }

  /** Styled runs for spans, split into the segments between forced line breaks. */
  private runs(spans: readonly Span[], size: number, forceBold = false): StyledRun[][] {
    const segments: StyledRun[][] = [[]];
    for (const span of spans) {
      const font = this.font(span, forceBold)!;
      const wide = this.font(span, forceBold, this.style.wide);
      // A span's own size is the size the document asked for (kept between 0.3 and 4 times the body size).
      const at = span.size && span.size > 0 ? Math.min(Math.max(span.size, this.style.base * 0.3), this.style.base * 4) : size;
      const scaled = span.script ? at * 0.68 : span.code ? at * 0.92 : at;
      const rise = span.script === 'super' ? at * 0.36 : span.script === 'sub' ? -at * 0.14 : undefined;
      const color = span.color ? rgb(...span.color) : undefined;
      const background = span.background ? rgb(...span.background) : undefined;
      this.style.guard.clean(span.caps ? span.text.toUpperCase() : span.text).split('\n').forEach((piece, index) => {
        if (index > 0) segments.push([]);
        if (piece === '') return;
        const base = { underline: span.underline, strike: span.strike, rise, color, background };
        // Characters the span's font lacks are drawn with the wide font of the same style.
        const push = (text: string, at: number) => {
          for (const part of byFont(text, font, wide)) segments[segments.length - 1]!.push({ ...base, font: part.font, text: part.text, size: at });
        };
        if (!span.smallCaps) { push(piece, scaled); return; }
        // Small capitals: lower-case letters as capitals at 80 %.
        for (const part of piece.split(/(\p{Ll}+)/u)) {
          if (part === '') continue;
          const lower = /^\p{Ll}/u.test(part);
          push(lower ? this.style.guard.clean(part.toUpperCase()) : part, lower ? scaled * 0.8 : scaled);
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
    const markerFont = marker && style.wide && byFont(marker, style.body.regular, style.wide.regular).some((part) => part.font !== style.body.regular) ? style.wide.regular : style.body.regular;
    const markerWidth = marker ? markerFont.widthOfTextAtSize(marker, size) : 0;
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
          flow.page.drawText(marker, { x: flow.margin + Math.max(indent - markerWidth - 5, 0), y: baseline, font: markerFont, size });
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
  //
  // A table is laid out first (column widths, then each row's cells wrapped into lines, images and
  // the rows of tables nested in them) and then drawn row by row down the pages. A row that fits on
  // a page is kept together; a row taller than a page is split between lines, and a nested table in
  // it between its own rows (and, for a nested row taller than a page, inside that row in turn).
  //
  // A table with a frame uses the CSS border model: the borders of the cells and of the table, per
  // side, either collapsed onto shared lines or drawn as separate boxes. A table without one gets
  // the light grey grid this renderer has always drawn; a nested table without one gets the same
  // grid through the border model.

  /** Width of each paragraph on one line and of its widest word, at font size 1 (text widths scale with the size); nested tables at `fontSize`. */
  private measureCell(cell: TableCell, fontSize: number): { natural: number; word: number; fixed: number; nested: number; nestedMin: number } {
    let natural = 0;
    let word = 0;
    let fixed = 0;
    let nested = 0;
    let nestedMin = 0;
    for (const item of cell.content) {
      if (!Array.isArray(item)) {
        if (item.kind === 'image') fixed = Math.max(fixed, Math.min(item.width * this.imageScale, 160));
        else if (item.kind === 'table') {
          const size = this.measureTable(item, fontSize);
          nested = Math.max(nested, size.natural);
          nestedMin = Math.max(nestedMin, size.min);
        }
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
    return { natural, word, fixed, nested, nestedMin };
  }

  /** Column count and, per column, the unit widths of its single-column cells. */
  private measureColumns(block: TableBlock, fontSize: number) {
    const columns = columnCount(block);
    const natural = new Array<number>(columns).fill(0);
    const word = new Array<number>(columns).fill(0);
    const fixed = new Array<number>(columns).fill(0);
    const nested = new Array<number>(columns).fill(0);
    const nestedMin = new Array<number>(columns).fill(0);
    /** Horizontal padding beyond the usual, per column. */
    const padMax = new Array<number>(columns).fill(-Infinity);
    /** Widths the cells state, per column: the largest in points (content) and in percent. */
    const cellPt = new Array<number>(columns).fill(0);
    const cellPct = new Array<number>(columns).fill(0);
    const spanning: { from: number; span: number; natural: number; nested: number; word: number; nestedMin: number; padExtra: number }[] = [];
    for (const row of block.rows) {
      let column = 0;
      for (const cell of row) {
        const span = Math.max(cell.span ?? 1, 1);
        const measured = this.measureCell(cell, fontSize);
        const extra = cell.padding ? Math.max(cell.padding[1] + cell.padding[3] - 2 * CELL_PAD, -2 * CELL_PAD) : 0;
        if (span === 1) {
          natural[column] = Math.max(natural[column]!, measured.natural);
          word[column] = Math.max(word[column]!, measured.word);
          fixed[column] = Math.max(fixed[column]!, measured.fixed);
          nested[column] = Math.max(nested[column]!, measured.nested);
          nestedMin[column] = Math.max(nestedMin[column]!, measured.nestedMin);
          if (!cell.mergeUp) padMax[column] = Math.max(padMax[column]!, extra);
          if (cell.width && 'pt' in cell.width) cellPt[column] = Math.max(cellPt[column]!, cell.width.pt);
          if (cell.width && 'pct' in cell.width) cellPct[column] = Math.max(cellPct[column]!, cell.width.pct);
        } else if (!cell.mergeUp) {
          spanning.push({ from: column, span, natural: measured.natural, nested: measured.nested, word: measured.word, nestedMin: measured.nestedMin, padExtra: extra });
        }
        column += span;
      }
    }
    const padExtra = padMax.map((value) => (Number.isFinite(value) ? value : 0));
    return { columns, natural, word, fixed, nested, nestedMin, spanning, padExtra, cellPt, cellPct };
  }

  /** The width a table would take with every cell on one line, at the given font size. */
  naturalTableWidth(block: TableBlock, fontSize: number): number {
    const { natural, fixed } = this.measureColumns(block, fontSize);
    return natural.reduce((sum, width, i) => sum + Math.max(width * fontSize, fixed[i]!) + 2 * CELL_PAD, 0);
  }

  private readonly measured = new WeakMap<TableBlock, Map<number, { natural: number; min: number }>>();

  /** The natural and the narrowest sensible width of a nested table. */
  private measureTable(source: TableBlock, fontSize: number): { natural: number; min: number } {
    let sizes = this.measured.get(source);
    const known = sizes?.get(fontSize);
    if (known) return known;
    const { block, extraPad, extraWidth } = this.prepare(source, true);
    const { columns, natural, word, fixed, nested, nestedMin, padExtra } = this.measureColumns(block, fontSize);
    const pad = (i: number) => 2 * CELL_PAD + (extraPad?.[i] ?? 0) + padExtra[i]!;
    let wide = 0;
    let narrow = 0;
    for (let i = 0; i < columns; i++) {
      wide += Math.max(natural[i]! * fontSize, fixed[i]!, nested[i]!, 4) + pad(i);
      narrow += Math.max(word[i]! * fontSize, Math.min(fixed[i]!, 36), nestedMin[i]!, 4) + pad(i);
    }
    const given = block.columnWidths;
    if (given && given.length === columns && given.every((width) => Number.isFinite(width) && width > 0)) wide = given.reduce((sum, width) => sum + width, 0);
    const result = { natural: wide + extraWidth, min: Math.min(narrow, wide) + extraWidth };
    if (!sizes) { sizes = new Map(); this.measured.set(source, sizes); }
    sizes.set(fontSize, result);
    return result;
  }

  private columnWidths(block: TableBlock, available: number, extraPad?: readonly number[], inherited?: number): { widths: number[]; fontSize: number } {
    let fontSize = block.fontSize ?? inherited ?? this.style.base * 0.92;
    const measured = this.measureColumns(block, fontSize);
    const { columns, natural, word, fixed, nested, nestedMin, spanning, padExtra } = measured;
    const pad = 2 * CELL_PAD;
    // Extra room per column for the borders of the border model, and for padding beyond the usual.
    const padOf = (i: number) => {
      const base = extraPad ? pad + extraPad[i]! : pad;
      return padExtra[i] ? base + padExtra[i]! : base;
    };
    const specs = this.columnSpecs(block, measured, padOf);
    // Widths stated beyond a full set of column widths: the table's own, some columns', or the cells'.
    const stated = block.width !== undefined || specs.some((spec, i) => spec && spec !== fromGiven(block, i));
    // Widths the document states for every column are kept, scaled down together when they do not fit.
    const given = block.columnWidths;
    if (!stated && given && given.length === columns && given.every((width) => Number.isFinite(width) && width > 0)) {
      const sum = given.reduce((total, width) => total + width, 0);
      const scale = Math.min(1, available / sum);
      return { widths: given.map((width) => width * scale), fontSize };
    }
    const total = (size: number) => natural.reduce((sum, width, i) => sum + Math.max(width * size, fixed[i]!) + padOf(i), 0);
    if (block.minFontSize !== undefined && total(fontSize) > available) {
      const text = natural.reduce((sum, width) => sum + width, 0);
      const pads = natural.reduce((sum, _, i) => sum + padOf(i), 0);
      const fitting = text > 0 ? (available - pads - fixed.reduce((sum, width) => sum + width, 0)) / text : fontSize;
      fontSize = Math.min(fontSize, Math.max(block.minFontSize, Math.floor(fitting * 20) / 20));
    }
    // The max-content width of each column (every paragraph on one line) and its min-content width
    // (its longest word, the narrowest an image may shrink to, the narrowest of its nested tables).
    const wide = natural.map((width, i) => Math.max(width * fontSize, fixed[i]!, nested[i]!, 4) + padOf(i));
    const least = word.map((width, i) => Math.max(width * fontSize, Math.min(fixed[i]!, 36), nestedMin[i]!, 4) + padOf(i));
    // A cell across several columns may need more room than they have on their own: the shortfall is
    // shared out evenly.
    const share = (list: number[], from: number, span: number, want: number) => {
      const have = list.slice(from, from + span).reduce((sum, width) => sum + width, 0);
      if (want > have) for (let i = from; i < from + span && i < columns; i++) list[i]! += (want - have) / span;
    };
    for (const cell of spanning) share(wide, cell.from, cell.span, Math.max(cell.natural * fontSize, cell.nested) + padOf(Math.min(cell.from, columns - 1)));
    if (!stated && wide.reduce((sum, width) => sum + width, 0) <= available) return { widths: wide, fontSize };
    const narrow = least.map((width, i) => Math.min(width, wide[i]!));
    for (const cell of spanning) share(narrow, cell.from, cell.span, Math.max(cell.word * fontSize, cell.nestedMin, 4) + padOf(Math.min(cell.from, columns - 1)) + cell.padExtra);
    for (let i = 0; i < columns; i++) wide[i] = Math.max(wide[i]!, narrow[i]!);
    if (stated) return { widths: statedWidths(block, available, specs, narrow, wide), fontSize };
    return { widths: fitWidths(available, narrow, wide, Math.max(available / columns, 30)), fontSize };
  }

  /** The width stated for each column, in points (its whole width) or percent: from <col> where given, else the largest its cells state. */
  private columnSpecs(block: TableBlock, measured: { columns: number; cellPt: number[]; cellPct: number[] }, padOf: (i: number) => number): (Length | undefined)[] {
    const out: (Length | undefined)[] = [];
    for (let i = 0; i < measured.columns; i++) {
      const own = block.columnSpecs?.[i] ?? fromGiven(block, i);
      if (own) out.push(own);
      else if (measured.cellPct[i]! > 0) out.push({ pct: measured.cellPct[i]! });
      else if (measured.cellPt[i]! > 0) out.push({ pt: measured.cellPt[i]! + padOf(i) });
      else out.push(undefined);
    }
    return out;
  }

  private readonly prepared = new WeakMap<TableBlock, Prepared>();

  /**
   * Header rows marked, and for the border model the cells placed on the column grid with every
   * line resolved: what each column needs beyond its text for the borders, and the room the frame
   * and the spacing take.
   */
  private prepare(source: TableBlock, nested: boolean): Prepared {
    const known = this.prepared.get(source);
    if (known) return known;
    // Header rows are set in bold.
    let block: TableBlock = { ...source, rows: source.rows.map((row, index) => (index < (source.headerRows ?? 0) ? row.map((cell) => ({ ...cell, header: true })) : row)) };
    if (nested && !block.frame) block = withGrid(block);
    const columns = columnCount(block);
    const placed = block.rows.map((row) => placeCells(row, columns));
    const result: Prepared = { block, columns, placed, extraWidth: 0, gapX: 0, gapY: 0, topExtra: 0, bottomExtra: 0 };
    const frame = block.frame;
    if (frame) {
      const owner = placed.map((cells) => {
        const map = new Array<number>(columns).fill(-1);
        cells.forEach((cell, i) => { for (let k = cell.col; k < Math.min(cell.col + cell.span, columns); k++) map[k] = i; });
        return map;
      });
      const at = (r: number, j: number) => placed[r]![owner[r]![j]!];
      const side = (r: number, j: number, which: 'top' | 'right' | 'bottom' | 'left') => at(r, j)?.cell.borders?.[which];
      const width = (border: BorderSide | undefined) => (visible(border) ? border.width : 0);
      const rows = placed.length;
      if (frame.collapse) {
        const h: (BorderSide | undefined)[][] = [];
        for (let r = 0; r <= rows; r++) {
          h.push(Array.from({ length: columns }, (_, j) => {
            if (r === 0) return resolveBorder(side(0, j, 'top'), frame.borders.top);
            if (r === rows) return resolveBorder(side(rows - 1, j, 'bottom'), frame.borders.bottom);
            return at(r, j)?.cell.mergeUp ? undefined : resolveBorder(side(r - 1, j, 'bottom'), side(r, j, 'top'));
          }));
        }
        const v = placed.map((_, r) => Array.from({ length: columns + 1 }, (_, k) => {
          if (k === 0) return resolveBorder(side(r, 0, 'left'), frame.borders.left);
          if (k === columns) return resolveBorder(side(r, columns - 1, 'right'), frame.borders.right);
          return owner[r]![k - 1] === owner[r]![k] ? undefined : resolveBorder(side(r, k - 1, 'right'), side(r, k, 'left'));
        }));
        const vHalf = Array.from({ length: columns + 1 }, (_, k) => Math.max(0, ...v.map((row) => width(row[k]) / 2)));
        result.grid = { h, v, owner, vHalf, hHalf: h.map((line) => Math.max(0, ...line.map((border) => width(border) / 2))) };
        result.extraPad = Array.from({ length: columns }, (_, j) => vHalf[j]! + vHalf[j + 1]!);
      } else {
        result.owner = owner;
        [result.gapX, result.gapY] = frame.spacing;
        result.extraWidth = width(frame.borders.left) + width(frame.borders.right) + result.gapX * (columns + 1);
        result.topExtra = width(frame.borders.top);
        result.bottomExtra = result.gapY + width(frame.borders.bottom);
        const extra = new Array<number>(columns).fill(0);
        for (const cells of placed) for (const cell of cells) if (cell.span === 1) extra[cell.col] = Math.max(extra[cell.col]!, width(cell.cell.borders?.left) + width(cell.cell.borders?.right));
        result.extraPad = extra;
      }
    }
    this.prepared.set(source, result);
    return result;
  }

  /** Lay out a table in the given width: the page's for a table in the document, the cell's for a nested one. */
  private layoutTable(source: TableBlock, available: number, nested: boolean, inheritedSize?: number): TableLayout {
    const prepared = this.prepare(source, nested);
    const { block, grid, gapX, gapY } = prepared;
    const { widths, fontSize } = this.columnWidths(block, available - prepared.extraWidth, prepared.extraPad, inheritedSize);
    const separated = block.frame !== undefined && !grid;
    const columns = widths.length;
    const frameLeft = separated && visible(block.frame!.borders.left) ? block.frame!.borders.left.width : 0;
    const colX = [separated ? frameLeft + gapX : 0];
    for (let i = 0; i < columns; i++) colX.push(colX[i]! + widths[i]! + (separated ? gapX : 0));
    const sum = widths.reduce((total, w) => total + w, 0);
    const width = separated ? sum + prepared.extraWidth : sum;
    const maxImageHeight = this.bodyHeight * 0.6;
    const layout: TableLayout = {
      block, prepared, widths, fontSize, width, colX, rows: [], boxes: [], slots: [], grid, gapY, topExtra: prepared.topExtra, bottomExtra: prepared.bottomExtra, linked: [],
      metrics: { ascent: this.style.body.regular.heightAtSize(fontSize, { descender: false }), height: this.style.body.regular.heightAtSize(fontSize) },
    };
    layout.rows = prepared.placed.map((cells, r) => this.layoutRow(layout, r, cells, maxImageHeight));
    this.spreadRows(layout, nested);
    layout.slots = layout.boxes.map((box) => (gapY ? gapY + box : box));
    if (nested) {
      // A nested table's header rows are repeated above the rest of it on each page it runs onto, as they are for a table in the document.
      const count = Math.min(Math.max(block.headerRows ?? 0, 0), layout.rows.length);
      const items = layout.slots.slice(0, count).map((slot, row): CellLine => ({ height: slot + (row === 0 ? layout.topExtra : 0), table: layout, row, width: layout.width }));
      if (count > 0 && count < layout.rows.length && items.reduce((sum, item) => sum + item.height, 0) <= this.bodyHeight * 0.35) layout.headItems = items;
    }
    return layout;
  }

  /**
   * Row heights, with the content of a cell across several rows laid out across them all: the rows
   * are sized without it, and grown (in proportion to their heights) when it needs more. Those rows
   * are then kept on one page. A group of rows taller than a good part of a page is left as before:
   * the cell's content in its first row, which grows to hold it, so that the rows can still split.
   */
  private spreadRows(t: TableLayout, nested: boolean): void {
    const { placed } = t.prepared;
    const rows = t.rows.length;
    const head = t.block.headerRows ?? 0;
    const spans: { r: number; i: number; end: number }[] = [];
    placed.forEach((cells, r) => cells.forEach((p, i) => {
      const n = p.cell.rowSpan ?? 1;
      if (n < 2 || p.cell.mergeUp) return;
      const end = Math.min(r + n - 1, rows - 1);
      if (end <= r || (r < head && end >= head)) return;
      for (let k = r + 1; k <= end; k++) if (!placed[k]?.find((q) => q.col === p.col)?.cell.mergeUp) return;
      spans.push({ r, i, end });
    }));
    const limit = this.bodyHeight * (nested ? 0.4 : 0.6);
    const group = (r: number, end: number) => {
      let sum = t.boxes[r]!;
      for (let k = r + 1; k <= end; k++) sum += t.gapY + t.boxes[k]!;
      return sum;
    };
    let active = spans;
    for (;;) {
      for (const span of spans) {
        const cell = t.rows[span.r]![span.i]!;
        cell.spread = active.includes(span) ? span.end : undefined;
        cell.spreadInsetBottom = t.grid ? t.grid.hHalf[span.end + 1]! : cell.insetBottom;
      }
      t.boxes = t.rows.map((row) => this.boxHeight(t, row, undefined, undefined));
      // Shorter spans first, as browsers do, so that a longer one sees the rows the shorter ones grew.
      for (const span of [...active].sort((a, b) => a.end - a.r - (b.end - b.r))) {
        const need = this.spreadNeed(t, t.rows[span.r]![span.i]!);
        const have = group(span.r, span.end);
        if (need <= have + 1e-9) continue;
        const heights = t.boxes.slice(span.r, span.end + 1);
        const sum = heights.reduce((total, box) => total + box, 0);
        for (let k = span.r; k <= span.end; k++) t.boxes[k]! += ((need - have) * t.boxes[k]!) / sum;
      }
      const over = active.filter((span) => group(span.r, span.end) > limit);
      if (over.length === 0) break;
      active = active.filter((span) => !over.includes(span));
    }
    t.linked = new Array<boolean>(rows).fill(false);
    for (const span of active) for (let k = span.r; k < span.end; k++) t.linked[k] = true;
  }

  /** The height a cell laid out across rows needs: its content, padding and what its borders take. */
  private spreadNeed(t: TableLayout, cell: CellLayout): number {
    const content = Math.max(t.fontSize * TABLE_LEADING, this.takenOf(cell, START, { k: cell.items.length }));
    return content + (t.block.frame ? cell.insetTop + cell.spreadInsetBottom! : 0) + (cell.padTop + cell.padBottom);
  }

  /** The height of rows `r` to `end` of a table, the spacing between them included. */
  private static groupHeight(t: TableLayout, r: number, end: number): number {
    let sum = t.boxes[r]!;
    for (let k = r + 1; k <= end; k++) sum += t.slots[k]!;
    return sum;
  }

  private layoutRow(t: TableLayout, r: number, placed: readonly Placed[], maxImageHeight: number): CellLayout[] {
    const { widths, fontSize, grid, prepared } = t;
    const separated = t.block.frame !== undefined && !grid;
    const cells: CellLayout[] = [];
    let x = separated ? t.colX[0]! : 0;
    const lineHeight = fontSize * TABLE_LEADING;
    for (const { cell, col, span } of placed) {
      let width = widths.slice(col, col + span).reduce((sum, w) => sum + w, 0);
      if (separated) width += prepared.gapX * (Math.min(col + span, widths.length) - col - 1);
      const own = (side: 'top' | 'right' | 'bottom' | 'left') => { const b = cell.borders?.[side]; return visible(b) ? b.width : 0; };
      const [padTop, padR, padBottom, padL] = cell.padding ?? DEFAULT_PADDING;
      const padLeft = padL + (grid ? grid.vHalf[col]! : separated ? own('left') : 0);
      const padRight = padR + (grid ? grid.vHalf[Math.min(col + span, widths.length)]! : separated ? own('right') : 0);
      const insetTop = grid ? grid.hHalf[r]! : separated ? own('top') : 0;
      const insetBottom = grid ? grid.hHalf[r + 1]! : separated ? own('bottom') : 0;
      const inner = t.block.frame ? Math.max(width - padLeft - padRight, 1) : Math.max(width - (padL + padR), 1);
      const items: CellLine[] = [];
      // A little space separates a nested table from what comes before and after it in the cell.
      let afterTable = false;
      const space = () => { if (items.length > 0) items.push({ height: fontSize * 0.3 }); afterTable = false; };
      if (!cell.mergeUp) {
        // A nested table squeezed far below its narrowest sensible width would run to a word, or a
        // letter, per line; it is shown as text instead, one line per row.
        const content = cell.content.flatMap((item) => (!Array.isArray(item) && item.kind === 'table' && this.measureTable(item, fontSize).min > inner * SQUEEZE ? cellContent([item]) : [item]));
        for (const item of content) {
          if (afterTable && (!Array.isArray(item) || spansText(item).trim() !== '')) space();
          if (Array.isArray(item)) {
            if (spansText(item).trim() === '') continue;
            for (const atoms of this.wrap(this.runs(item, fontSize, cell.header === true), inner)) {
              items.push({ height: lineHeight, atoms, size: fontSize, width: Renderer.widthOf(atoms) });
            }
          } else if (item.kind === 'image') {
            const scale = Math.min(this.imageScale, inner / item.width, maxImageHeight / item.height);
            items.push({ height: item.height * scale + 2, image: item, width: item.width * scale });
          } else if (item.kind === 'table' && item.rows.length > 0) {
            space();
            afterTable = true;
            const table = this.layoutTable(item, inner, true, fontSize);
            const last = table.rows.length - 1;
            table.slots.forEach((slot, row) => {
              items.push({ height: slot + (row === 0 ? table.topExtra : 0) + (row === last ? table.bottomExtra : 0), table, row, width: table.width });
            });
          }
        }
      }
      cells.push({ cell, x, width, items, col, span, padLeft, padRight, insetTop, insetBottom, padTop, padBottom });
      x += width + (separated ? prepared.gapX : 0);
    }
    return cells;
  }

  /** Height of a row's box from the given positions in its cells to the given ones (the whole row when they are left out). */
  private boxHeight(t: TableLayout, row: readonly CellLayout[], from: readonly Pos[] | undefined, to: readonly Pos[] | undefined): number {
    const line = t.fontSize * TABLE_LEADING;
    // A cell laid out across rows takes no height of its own in its first row.
    const taken = row.map((cell, i) => (cell.spread !== undefined ? 0 : this.takenOf(cell, from?.[i] ?? START, to?.[i] ?? { k: cell.items.length })));
    if (!t.block.frame) return Math.max(...row.map((cell, i) => Math.max(line, taken[i]!) + (cell.padTop + cell.padBottom)));
    return Math.max(...row.map((cell, i) => Math.max(line, taken[i]!) + cell.insetTop + cell.insetBottom + (cell.padTop + cell.padBottom)));
  }

  /**
   * The nested table whose header rows are repeated above a cell's content from `from` on: when that
   * position continues one of its rows past the header onto a new page.
   */
  private repeatedHead(cell: CellLayout, from: Pos, to: Pos): TableLayout | undefined {
    const item = cell.items[from.k];
    const t = item?.table;
    if (!t?.headItems || item!.row! < t.headItems.length || samePos(from, to)) return undefined;
    return from.sub !== undefined || (from.k > 0 && cell.items[from.k - 1]?.table === t) ? t : undefined;
  }

  private static headHeight(t: TableLayout): number { return t.headItems!.reduce((sum, item) => sum + item.height, 0); }

  /** Height of a cell's items between two positions. */
  private takenOf(cell: CellLayout, from: Pos, to: Pos): number {
    const head = this.repeatedHead(cell, from, to);
    let sum = head ? Renderer.headHeight(head) : 0;
    for (let k = from.k; k < to.k || (k === to.k && to.sub); k++) {
      const item = cell.items[k];
      if (!item) break;
      const start = k === from.k ? from.sub : undefined;
      const end = k === to.k ? to.sub : undefined;
      sum += start || end ? this.pieceHeight(item, start, end) : item.height;
    }
    return sum;
  }

  /** Height of part of a nested row, from `start` (its beginning when left out) to `end` (its end). */
  private pieceHeight(item: CellLine, start: readonly Pos[] | undefined, end: readonly Pos[] | undefined): number {
    if (!start && !end) return item.height;
    const t = item.table!;
    const r = item.row!;
    const row = t.rows[r]!;
    const last = r === t.rows.length - 1;
    return (start ? 0 : (r === 0 ? t.topExtra : 0) + t.gapY) + this.boxHeight(t, row, start, end) + (!end && last ? t.bottomExtra : 0);
  }

  /**
   * How far a cell gets in `limit` points from `from`. A nested row that does not fit waits for the
   * next segment, unless it is taller than the cell can ever be (`full`): then it is split.
   */
  private fitCell(cell: CellLayout, from: Pos, limit: number, full: number): Pos {
    let k = from.k;
    let used = 0;
    const item = cell.items[k];
    if (item?.table?.headItems && item.row! >= item.table.headItems.length && (from.sub !== undefined || (k > 0 && cell.items[k - 1]?.table === item.table))) {
      const head = Renderer.headHeight(item.table);
      limit -= head;
      full -= head;
    }
    if (from.sub) {
      const item = cell.items[k]!;
      const piece = this.fitPiece(item, from.sub, limit, full);
      if (!piece.progress) return from;
      if (!piece.done) return { k, sub: piece.to };
      used += this.pieceHeight(item, from.sub, undefined);
      k++;
    }
    while (k < cell.items.length) {
      const item = cell.items[k]!;
      // Rows of a nested table that a cell across them ties together are taken together.
      let last = k;
      while (item.table?.linked[cell.items[last]!.row!] && cell.items[last + 1]?.table === item.table) last++;
      if (last > k) {
        const height = cell.items.slice(k, last + 1).reduce((sum, one) => sum + one.height, 0);
        if (used + height <= limit + 1e-6) { used += height; k = last + 1; continue; }
        if (height <= full + 1e-6) break;
      }
      if (used + item.height <= limit + 1e-6) { used += item.height; k++; continue; }
      if (item.table && item.height > full + 1e-6) {
        const piece = this.fitPiece(item, undefined, limit - used, full);
        if (piece.progress && !piece.done) return { k, sub: piece.to };
      }
      break;
    }
    return { k };
  }

  private fitPiece(item: CellLine, start: readonly Pos[] | undefined, limit: number, full: number): { to: Pos[]; progress: boolean; done: boolean } {
    const t = item.table!;
    const r = item.row!;
    const row = t.rows[r]!;
    const over = (start ? 0 : (r === 0 ? t.topExtra : 0) + t.gapY) + (r === t.rows.length - 1 ? t.bottomExtra : 0);
    const from = start ?? row.map(() => START);
    const room = (cell: CellLayout) => over + cell.insetTop + cell.insetBottom + cell.padTop + cell.padBottom;
    const to = row.map((cell, i) => this.fitCell(cell, from[i]!, limit - room(cell), full - room(cell)));
    return { to, progress: to.some((pos, i) => !samePos(pos, from[i]!)), done: row.every((cell, i) => to[i]!.k >= cell.items.length && !to[i]!.sub) };
  }

  /** Draw a cell's items from one position to another, the first with its top at `top`. */
  private drawItems(t: TableLayout, cell: CellLayout, from: Pos, to: Pos, x: number, top: number): void {
    const { metrics } = t;
    let y = top;
    const xOf = (item: CellLine) => {
      const free = (t.block.frame ? cell.width - cell.padLeft - cell.padRight : cell.width - (cell.padLeft + cell.padRight)) - (item.width ?? 0);
      const align = item.table ? item.table.block.align ?? cell.cell.align : cell.cell.align;
      const shift = align === 'right' ? free : align === 'center' ? free / 2 : 0;
      return x + cell.padLeft + Math.max(shift, 0);
    };
    // A nested table continued from the page before shows its header rows again first.
    const head = this.repeatedHead(cell, from, to);
    if (head) {
      const items = head.headItems!;
      items.forEach((item, i) => {
        this.drawNestedRow(item, xOf(item), y, undefined, undefined, i - 1, i + 1 < items.length ? i + 1 : cell.items[from.k]!.row!);
        y -= item.height;
      });
    }
    for (let k = from.k; k < to.k || (k === to.k && to.sub); k++) {
      const item = cell.items[k];
      if (!item) break;
      const start = k === from.k ? from.sub : undefined;
      const end = k === to.k ? to.sub : undefined;
      const itemX = xOf(item);
      if (item.atoms) {
        const baseline = y - (item.height - metrics.height) / 2 - metrics.ascent;
        this.drawLine(item.atoms, itemX, baseline);
      } else if (item.image && !this.dry) {
        this.flow.page.drawImage(item.image.image, { x: itemX, y: y - item.height + 2, width: item.width!, height: item.height - 2 });
      } else if (item.table) {
        // Neighbouring rows of the same nested table drawn in this segment are joined to this one.
        const before = cell.items[k - 1];
        const after = cell.items[k + 1];
        const prev = k > from.k && before?.table === item.table ? before.row! : k === from.k && head === item.table ? head.headItems!.length - 1 : -1;
        const next = !end && (k + 1 < to.k || (k + 1 === to.k && to.sub !== undefined)) && after?.table === item.table ? after.row! : -1;
        this.drawNestedRow(item, itemX, y, start, end, prev, next);
      }
      y -= start || end ? this.pieceHeight(item, start, end) : item.height;
    }
  }

  /** Draw a row (or part of one) of a nested table whose slot starts at `top`. */
  private drawNestedRow(item: CellLine, left: number, top: number, start: readonly Pos[] | undefined, end: readonly Pos[] | undefined, prev: number, next: number): void {
    const t = item.table!;
    const r = item.row!;
    const row = t.rows[r]!;
    const last = r === t.rows.length - 1;
    const from = start ?? row.map(() => START);
    const to = end ?? row.map((cell) => ({ k: cell.items.length }));
    const box = !start && !end ? t.boxes[r]! : this.boxHeight(t, row, start, end);
    const slotTop = top - (!start && r === 0 ? t.topExtra : 0);
    const job = this.drawRow(t, r, left, slotTop, from, to, box, { prev, shaded: false, firstOnPage: prev < 0 });
    if (!job || this.dry) return;
    this.finishBorders(job, next);
    // The frame of a separated table: from the first of its rows drawn here to the last.
    if (t.block.frame && !t.grid) {
      if (prev < 0) this.frames.set(t, { top, withTop: !start && r === 0 });
      if (next < 0) {
        const open = this.frames.get(t);
        const bottom = job.boxBottom - (!end && last ? t.bottomExtra : 0);
        if (t.block.background && bottom < job.boxBottom) this.flow.page.drawRectangle({ x: left, y: bottom, width: t.width, height: job.boxBottom - bottom, color: rgb(...t.block.background) });
        if (open) this.drawBox(t.block.frame.borders, left, left + t.width, bottom, open.top, open.withTop, !end && last);
        this.frames.delete(t);
      }
    }
  }

  private readonly frames = new Map<TableLayout, { top: number; withTop: boolean }>();

  /**
   * Draw the cells of a row (or of a segment of one) with the top of its slot at `top`: shading,
   * then content, and for a table without a frame its grid lines as they have always been drawn.
   * For the border model, returns what is needed to draw the borders once it is known what follows.
   */
  private drawRow(t: TableLayout, r: number, left: number, top: number, from: readonly Pos[], to: readonly Pos[], box: number, ctx: { prev: number; shaded: boolean; firstOnPage: boolean }): BorderJob | undefined {
    const { flow } = this;
    const row = t.rows[r]!;
    const continued = from.some((pos) => pos.k > 0 || pos.sub !== undefined);
    const split = row.some((cell, i) => to[i]!.k < cell.items.length || to[i]!.sub !== undefined);
    const background = t.block.background;
    if (background && !this.dry) {
      // The table's background, under its rows and cells (and the spacing between them).
      const slotBottom = t.block.frame ? top - (continued ? 0 : t.gapY) - box : top - box;
      const extra = r === 0 && !continued && t.block.frame && !t.grid ? t.topExtra : 0;
      flow.page.drawRectangle({ x: left, y: slotBottom, width: t.width, height: top + extra - slotBottom, color: rgb(...background) });
    }
    /** How far down the content starts: room left over in a cell aligned to the middle or bottom of an unbroken row. */
    const drop = (cell: CellLayout, i: number, height: number, inset: number) => {
      const valign = cell.cell.valign;
      if (!valign || valign === 'top') return 0;
      const free = height - inset - (cell.padTop + cell.padBottom) - this.takenOf(cell, from[i]!, to[i]!);
      return free > 0 ? (valign === 'middle' ? free / 2 : free) : 0;
    };
    /** Content of a cell laid out across rows: drawn once the last of them is, over their shading. */
    const spread = (cell: CellLayout, x: number, cellTop: number, inset: number) => {
      if (this.dry) return;
      const height = Renderer.groupHeight(t, r, cell.spread!);
      const valign = cell.cell.valign;
      const free = height - inset - (cell.padTop + cell.padBottom) - this.takenOf(cell, START, { k: cell.items.length });
      const down = free > 0 && valign === 'middle' ? free / 2 : free > 0 && valign === 'bottom' ? free : 0;
      const page = flow.page;
      const list = this.deferred.get(t) ?? [];
      list.push({ end: cell.spread!, page, draw: () => this.drawItems(t, cell, START, { k: cell.items.length }, x, cellTop - down) });
      this.deferred.set(t, list);
    };
    const whole = !continued && !split;
    if (!t.block.frame) {
      const hline = (y: number, a: number, b: number) => {
        if (!this.dry) flow.page.drawLine({ start: { x: a, y }, end: { x: b, y }, thickness: 0.5, color: LINE });
      };
      row.forEach((cell, i) => {
        const x = left + cell.x;
        if (!this.dry) {
          if (cell.cell.shade) flow.page.drawRectangle({ x, y: top - box, width: cell.width, height: box, color: rgb(...cell.cell.shade) });
          else if ((ctx.shaded || cell.cell.header) && !background) flow.page.drawRectangle({ x, y: top - box, width: cell.width, height: box, color: HEADER_SHADE });
          flow.page.drawLine({ start: { x, y: top }, end: { x, y: top - box }, thickness: 0.5, color: LINE });
          if (i === row.length - 1) flow.page.drawLine({ start: { x: x + cell.width, y: top }, end: { x: x + cell.width, y: top - box }, thickness: 0.5, color: LINE });
        }
        // A cell that continues the one above has no line over it, except where a page starts.
        if (!cell.cell.mergeUp || ctx.firstOnPage || from[i]!.k > 0 || from[i]!.sub) hline(top, x, x + cell.width);
        if (cell.spread !== undefined && whole) spread(cell, x, top - cell.padTop, 0);
        else this.drawItems(t, cell, from[i]!, to[i]!, x, top - cell.padTop - (whole ? drop(cell, i, box, 0) : 0));
      });
      this.drawDeferred(t, r);
      return undefined;
    }
    const boxTop = top - (continued ? 0 : t.gapY);
    const boxBottom = boxTop - box;
    const separated = !t.grid;
    row.forEach((cell, i) => {
      const x = left + cell.x;
      const joined = separated && cell.cell.mergeUp && ctx.prev === r - 1 && !continued;
      const fill = cell.cell.shade ? rgb(...cell.cell.shade) : (ctx.shaded || cell.cell.header) && !background ? HEADER_SHADE : undefined;
      if (fill && !this.dry) {
        // In a collapsed table the shading stops at the inner edge of a double line, so that the gap between its strokes stays clear.
        const grid = t.grid;
        const inset = (border: BorderSide | undefined) => (visible(border) && border.style === 'double' ? border.width / 2 : 0);
        const span = Array.from({ length: cell.span }, (_, k) => cell.col + k);
        const l = grid ? inset(grid.v[r]![cell.col]) : 0;
        const rr = grid ? inset(grid.v[r]![cell.col + cell.span]) : 0;
        const tt = grid && !continued ? Math.max(0, ...span.map((j) => inset(grid.h[r]![j]))) : 0;
        const b = grid && !split ? Math.max(0, ...span.map((j) => inset(grid.h[r + 1]![j]))) : 0;
        flow.page.drawRectangle({ x: x + l, y: boxBottom + b, width: cell.width - l - rr, height: boxTop - boxBottom + (joined ? t.gapY : 0) - tt - b, color: fill });
      }
      if (cell.spread !== undefined && whole) spread(cell, x, boxTop - cell.insetTop - cell.padTop, cell.insetTop + cell.spreadInsetBottom!);
      else this.drawItems(t, cell, from[i]!, to[i]!, x, boxTop - cell.insetTop - cell.padTop - (whole ? drop(cell, i, box, cell.insetTop + cell.insetBottom) : 0));
    });
    this.drawDeferred(t, r);
    return { t, r, left, boxTop, boxBottom, prev: ctx.prev, continued, split };
  }

  /** Content of cells across rows, waiting for the last of their rows to be drawn. */
  private readonly deferred = new Map<TableLayout, { end: number; page: PDFPage; draw: () => void }[]>();

  /** Draw the content of cells across rows whose last row is `r` (or before), on the page their first row is on. */
  private drawDeferred(t: TableLayout, r: number): void {
    const list = this.deferred.get(t);
    if (!list) return;
    const ready = list.filter((job) => job.end <= r);
    const rest = list.filter((job) => job.end > r);
    if (rest.length) this.deferred.set(t, rest); else this.deferred.delete(t);
    const current = this.flow.page;
    for (const job of ready) {
      this.flow.page = job.page;
      job.draw();
    }
    this.flow.page = current;
  }

  /** The line over row `r` when the row drawn above it on the page is `prev`. */
  private topLine(t: TableLayout, r: number, prev: number, j: number): BorderSide | undefined {
    const grid = t.grid!;
    if (prev === r - 1) return grid.h[r]![j];
    // At the top of a page, or under a repeated header: a cell that continues one above shows that cell's top border.
    const placed = t.prepared.placed[r]![grid.owner[r]![j]!];
    return placed?.cell.mergeUp ? resolveBorder(placed.cell.borders?.top, undefined) : grid.h[r]![j];
  }

  /**
   * The line under row `r` where nothing follows it on the page: the line it shares with the row
   * below, or, where a cell continues into that row, that cell's own bottom border, so that a table
   * broken between pages is closed at the break.
   */
  private closeLine(t: TableLayout, r: number, j: number): BorderSide | undefined {
    const grid = t.grid!;
    const below = t.prepared.placed[r + 1]?.[grid.owner[r + 1]![j]!];
    if (!below?.cell.mergeUp) return grid.h[r + 1]![j];
    const placed = t.prepared.placed[r]![grid.owner[r]![j]!];
    return resolveBorder(placed?.cell.borders?.bottom, undefined);
  }

  /** Draw the borders of a row once it is known which row (if any) follows it on the page. */
  private finishBorders(job: BorderJob, next: number): void {
    if (this.dry) return;
    const { t, r, left, boxTop, boxBottom, prev, continued, split } = job;
    const page = this.flow.page;
    const row = t.rows[r]!;
    if (!t.grid) {
      // Separated: every cell is its own box; one that continues into the row below is open at the bottom.
      // A row broken between pages is closed at the bottom of one part and opened at the top of the next.
      for (const cell of row) {
        const joined = cell.cell.mergeUp && prev === r - 1 && !continued;
        const below = next === r + 1 && !split ? t.prepared.placed[r + 1]?.find((other) => other.col === cell.col) : undefined;
        this.drawBox(cell.cell.borders ?? {}, left + cell.x, left + cell.x + cell.width, boxBottom, boxTop + (joined ? t.gapY : 0), !joined, !below?.cell.mergeUp);
      }
      return;
    }
    const { v } = t.grid;
    const columns = t.widths.length;
    const x = (k: number) => left + t.colX[k]!;
    // A row broken between pages gets its top line again where it continues, and a closing line where it breaks.
    const top = (j: number) => this.topLine(t, r, prev, j);
    const bottom = !split && next >= 0 ? (j: number) => this.topLine(t, next, r, j) : (j: number) => this.closeLine(t, r, j);
    const up = prev >= 0 ? v[prev] : undefined;
    const down = !split && next >= 0 ? v[next] : undefined;
    const jointTop = (k: number): Joint => ({ left: k > 0 ? top(k - 1) : undefined, right: k < columns ? top(k) : undefined, up: up?.[k], down: v[r]![k] });
    const jointBottom = (k: number): Joint => ({ left: k > 0 ? bottom(k - 1) : undefined, right: k < columns ? bottom(k) : undefined, up: v[r]![k], down: down?.[k] });
    // A horizontal line: neighbouring columns with the same border are one stroke.
    const across = (line: (j: number) => BorderSide | undefined, y: number, joint: (k: number) => Joint, side: Side) => {
      for (let j = 0; j < columns;) {
        const border = line(j);
        if (!visible(border)) { j++; continue; }
        let end = j + 1;
        while (end < columns && sameBorder(line(end), border) && runsThrough(joint(end), 'right')) end++;
        strokeEdge(page, collapsed3d(border), true, y, x(j), x(end), reach(joint(j), 'right'), reach(joint(end), 'left'), side);
        j = end;
      }
    };
    across(top, boxTop, jointTop, 'top');
    // Vertical lines: one that runs on unchanged into the next row is left open and finished there.
    let open = this.openLines.get(t);
    if (!open) { open = new Map(); this.openLines.set(t, open); }
    for (let k = 0; k <= columns; k++) {
      const border = v[r]![k];
      const above = open.get(k);
      open.delete(k);
      if (!visible(border)) continue;
      const topY = above ? above.top : boxTop;
      const topReach = above ? above.reach : reach(jointTop(k), 'down');
      const joint = jointBottom(k);
      if (down && sameBorder(down[k], border) && runsThrough(joint, 'up')) { open.set(k, { top: topY, reach: topReach }); continue; }
      strokeEdge(page, collapsed3d(border), false, x(k), boxBottom, topY, reach(joint, 'up'), topReach, k === columns ? 'right' : 'left');
    }
    if (next < 0 || split) this.openLines.delete(t);
    // The line under the row is drawn here only when no row follows on this page.
    if (next < 0 || split) across(bottom, boxBottom, jointBottom, 'bottom');
  }

  /** Vertical lines of a collapsed table still running into the row below, by column edge. */
  private readonly openLines = new Map<TableLayout, Map<number, { top: number; reach: Reach }>>();

  /** Draw a box's borders inside its edges, with joined corners. */
  private drawBox(borders: Borders, x0: number, x1: number, y0: number, y1: number, withTop: boolean, withBottom: boolean): void {
    if (this.dry) return;
    const page = this.flow.page;
    const b = { top: withTop ? borders.top : undefined, bottom: withBottom ? borders.bottom : undefined, left: borders.left, right: borders.right };
    const half = (side: keyof typeof b) => { const border = b[side]; return visible(border) ? border.width / 2 : 0; };
    // Each line is centred half its width inside the box.
    const top = y1 - half('top');
    const bottom = y0 + half('bottom');
    const leftX = x0 + half('left');
    const rightX = x1 - half('right');
    const corner = (h: 'top' | 'bottom', v: 'left' | 'right'): Joint => {
      const joint: Joint = {};
      joint[v === 'left' ? 'right' : 'left'] = b[h];
      joint[h === 'top' ? 'down' : 'up'] = b[v];
      return joint;
    };
    if (visible(b.top)) strokeEdge(page, b.top, true, top, leftX, rightX, reach(corner('top', 'left'), 'right'), reach(corner('top', 'right'), 'left'), 'top');
    if (visible(b.bottom)) strokeEdge(page, b.bottom, true, bottom, leftX, rightX, reach(corner('bottom', 'left'), 'right'), reach(corner('bottom', 'right'), 'left'), 'bottom');
    if (visible(b.left)) strokeEdge(page, b.left, false, leftX, bottom, top, reach(corner('bottom', 'left'), 'up'), reach(corner('top', 'left'), 'down'), 'left');
    if (visible(b.right)) strokeEdge(page, b.right, false, rightX, bottom, top, reach(corner('bottom', 'right'), 'up'), reach(corner('top', 'right'), 'down'), 'right');
  }

  private table(source: TableBlock): void {
    if (source.rows.length === 0) return;
    const { flow, style } = this;
    const t = this.layoutTable(source, flow.width, false);
    const { block, fontSize, rows } = t;
    const explicit = block.frame !== undefined;
    const tableWidth = t.width;
    const spare = Math.max(flow.width - tableWidth, 0);
    const left = flow.margin + (block.align === 'center' ? spare / 2 : block.align === 'right' ? spare : 0);
    const heightOf = (index: number) => t.slots[index]!;
    let headerCount = Math.min(Math.max(block.headerRows ?? 0, 0), rows.length);
    const headerHeight = rows.slice(0, headerCount).reduce((sum, _, i) => sum + heightOf(i), 0);
    // A header that would fill much of the page is drawn once and not repeated.
    const repeat = headerCount > 0 && headerCount < rows.length && headerHeight <= this.bodyHeight * 0.35;
    if (!repeat) headerCount = 0;

    // For the border model: the borders of the last row drawn wait until it is known what follows it,
    // and a separated table's frame is drawn round each page's part of the table.
    let pending: BorderJob | undefined;
    let prevRow = -1;
    let fragmentTop = 0;
    const settle = (next: number) => { if (pending) this.finishBorders(pending, next); pending = undefined; };
    const openFragment = () => { fragmentTop = flow.y; flow.y -= t.topExtra; prevRow = -1; };
    const closeFragment = () => {
      settle(-1);
      if (block.background && t.bottomExtra > 0 && !this.dry) flow.page.drawRectangle({ x: left, y: flow.y - t.bottomExtra, width: tableWidth, height: t.bottomExtra, color: rgb(...block.background) });
      if (explicit && !t.grid) this.drawBox(block.frame!.borders, left, left + tableWidth, flow.y - t.bottomExtra, fragmentTop, true, true);
      flow.y -= t.bottomExtra;
    };

    const hline = (y: number, from = left, to = left + tableWidth) => {
      if (!this.dry) flow.page.drawLine({ start: { x: from, y }, end: { x: to, y }, thickness: 0.5, color: LINE });
    };
    /** Draw part of a row: for each cell the items from `from[i]` up to `to[i]`. */
    const segment = (r: number, from: Pos[], to: Pos[], box: number, firstOnPage: boolean, shaded: boolean) => {
      if (explicit) settle(r);
      const top = flow.y;
      const job = this.drawRow(t, r, left, top, from, to, box, { prev: prevRow, shaded, firstOnPage });
      const complete = !job?.split && rows[r]!.every((cell, i) => to[i]!.k >= cell.items.length && !to[i]!.sub);
      flow.y -= job && !job.continued && t.gapY ? t.gapY + box : box;
      pending = job;
      prevRow = complete ? r : -1;
    };
    const whole = (r: number, firstOnPage: boolean, shaded: boolean) =>
      segment(r, rows[r]!.map(() => START), rows[r]!.map((cell) => ({ k: cell.items.length })), t.boxes[r]!, firstOnPage, shaded);
    const nextPage = () => {
      if (explicit) closeFragment(); else hline(flow.y);
      flow.newPage();
      if (explicit) openFragment();
      for (let i = 0; i < headerCount; i++) whole(i, i === 0, true);
    };

    flow.gap(style.base * 0.6);
    const firstBody = rows[headerCount];
    // Start the table where its header and at least a line of the first row fit.
    const ends = explicit ? t.topExtra + t.bottomExtra : 0;
    flow.need(headerHeight * (repeat ? 1 : 0) + Math.min(firstBody ? heightOf(headerCount) : 0, fontSize * TABLE_LEADING * 2 + 2 * CELL_PAD) + ends);
    // Moving to a new page only helps when this one holds more than the repeated header.
    let emptyPage = flow.atTop;
    if (explicit) openFragment();
    for (let i = 0; i < headerCount; i++) whole(i, i === 0, true);
    let fresh = true; // No body row has been drawn on this page yet.
    const turn = () => { nextPage(); fresh = true; emptyPage = true; };
    const pageRoom = this.bodyHeight - (repeat ? headerHeight : 0) - ends;
    const room = () => (explicit ? flow.y - flow.margin - t.bottomExtra : flow.y - flow.margin);
    for (let index = headerCount; index < rows.length; index++) {
      const row = rows[index]!;
      const height = heightOf(index);
      const shaded = !repeat && index < (block.headerRows ?? 0);
      // Rows tied together by a cell across them start on a page they fit on together.
      let keep = height;
      if (!(index > headerCount && t.linked[index - 1])) for (let k = index; t.linked[k]; k++) keep += heightOf(k + 1);
      if (keep > room() + 1e-6 && keep <= pageRoom + 1e-6 && !emptyPage) turn();
      if (height <= room() + 1e-6) {
        whole(index, fresh, shaded);
        fresh = false;
        emptyPage = false;
        continue;
      }
      // The row is taller than a page: split it between lines (and nested tables between their rows).
      const from: Pos[] = row.map(() => START);
      for (;;) {
        const gap = from.every((pos) => pos.k === 0 && !pos.sub) ? t.gapY : 0;
        const limit = explicit ? room() - gap : room();
        const full = pageRoom - t.gapY;
        const pads = (cell: CellLayout) => cell.insetTop + cell.insetBottom + (cell.padTop + cell.padBottom);
        const to = row.map((cell, i) => this.fitCell(cell, from[i]!, limit - pads(cell), full - pads(cell)));
        const stuck = row.some((cell, i) => samePos(to[i]!, from[i]!) && (from[i]!.k < cell.items.length || from[i]!.sub !== undefined));
        if (stuck && !emptyPage) { turn(); continue; }
        // On an empty page take at least one item from every unfinished cell, so that the loop always advances.
        if (stuck) row.forEach((cell, i) => { if (samePos(to[i]!, from[i]!) && (from[i]!.k < cell.items.length || from[i]!.sub)) to[i] = { k: from[i]!.k + 1 }; });
        segment(index, from, to, this.boxHeight(t, row, from, to), fresh, shaded);
        fresh = false;
        emptyPage = false;
        row.forEach((_, i) => { from[i] = to[i]!; });
        if (row.every((cell, i) => from[i]!.k >= cell.items.length && !from[i]!.sub)) break;
        turn();
      }
    }
    if (explicit) closeFragment(); else hline(flow.y);
    flow.gap(style.base * 0.6);
  }
}

/** Where drawing has got to in a cell: the next item, and inside a nested row split across pages, where each of its cells has got to. */
interface Pos { k: number; sub?: Pos[] }
const START: Pos = { k: 0 };
const samePos = (a: Pos, b: Pos): boolean =>
  a.k === b.k && (a.sub === undefined ? b.sub === undefined : b.sub !== undefined && a.sub.length === b.sub.length && a.sub.every((pos, i) => samePos(pos, b.sub![i]!)));

interface Placed { cell: TableCell; col: number; span: number }

const givenWidths = new WeakMap<TableBlock, (Length | undefined)[]>();

/** Column i's width from a full set of column widths, as a stated width (the same object each time). */
function fromGiven(block: TableBlock, i: number): Length | undefined {
  const given = block.columnWidths;
  if (!given || given.length !== columnCount(block) || !given.every((width) => Number.isFinite(width) && width > 0)) return undefined;
  let list = givenWidths.get(block);
  if (!list) { list = given.map((pt) => ({ pt })); givenWidths.set(block, list); }
  return list[i];
}

const total = (list: readonly number[]): number => list.reduce((sum, width) => sum + width, 0);

/**
 * Column widths between each column's narrowest and widest for a table wider than `available`: every
 * column keeps its narrowest where they all fit, and the rest is shared in proportion to how much more
 * each would like (as browsers size an automatic table). When even the narrowest widths do not fit,
 * each is first held to `cap` and then, if need be, all are scaled down together.
 */
function fitWidths(available: number, narrow: readonly number[], wide: readonly number[], cap: number): number[] {
  let least = [...narrow];
  if (total(least) > available) least = least.map((width) => Math.min(width, cap));
  const leastTotal = total(least);
  if (leastTotal >= available) return least.map((width) => (width * available) / leastTotal);
  const wanted = wide.map((width, i) => width - least[i]!);
  const wantedTotal = total(wanted);
  return least.map((width, i) => width + ((available - leastTotal) * wanted[i]!) / wantedTotal);
}

/**
 * Column widths for a table that states its width or some of its columns'. Stated columns ask for
 * their width (a percentage is of the table's width), never below their narrowest; the others range
 * from their narrowest to their widest. A table without a width of its own is as wide as its columns
 * want; one with a width gets it, and what the columns leave over goes to the columns without a stated
 * width (or, when every column has one, to all of them). Nothing is wider than `available`; when even
 * the narrowest widths do not fit, they are scaled down together.
 */
function statedWidths(block: TableBlock, available: number, specs: readonly (Length | undefined)[], narrow: readonly number[], wide: readonly number[]): number[] {
  const resolve = (length: Length, of: number) => ('pt' in length ? length.pt : (length.pct / 100) * of);
  const tableWidth = block.width ? Math.min(resolve(block.width, available), available) : undefined;
  const basis = tableWidth ?? available;
  const target = specs.map((spec, i) => (spec ? Math.max(resolve(spec, basis), narrow[i]!) : undefined));
  const auto = target.map((width) => width === undefined);
  const statedTotal = total(target.map((width) => width ?? 0));
  const statedNarrow = total(narrow.map((width, i) => (auto[i] ? 0 : width)));
  const autoNarrow = total(narrow.map((width, i) => (auto[i] ? width : 0)));
  const autoWide = total(wide.map((width, i) => (auto[i] ? width : 0)));
  const narrowTotal = total(narrow);
  const room = Math.min(tableWidth !== undefined ? Math.max(tableWidth, narrowTotal) : statedTotal + autoWide, available);
  if (narrowTotal >= room) return narrow.map((width) => (width * room) / narrowTotal);
  if (statedTotal + autoNarrow > room) {
    // The stated columns give up room, down to their narrowest, so that the others keep theirs.
    const t = (room - autoNarrow - statedNarrow) / (statedTotal - statedNarrow);
    return narrow.map((width, i) => (auto[i] ? width : width + (target[i]! - width) * t));
  }
  const left = room - statedTotal;
  if (left <= autoWide && auto.some(Boolean)) {
    // The others share what is left between their narrowest and widest.
    const t = autoWide > autoNarrow ? (left - autoNarrow) / (autoWide - autoNarrow) : 0;
    return narrow.map((width, i) => (auto[i] ? width + (wide[i]! - width) * t : target[i]!));
  }
  // Room to spare: the columns without a stated width take it in proportion to their widest, or all of them when every one has a width.
  const base = narrow.map((width, i) => (auto[i] ? wide[i]! : target[i]!));
  const takers = auto.some(Boolean) ? auto : auto.map(() => true);
  const weight = total(base.map((width, i) => (takers[i] ? width : 0)));
  const extra = room - total(base);
  return base.map((width, i) => (takers[i] && weight > 0 ? width + (extra * width) / weight : width));
}

/** The columns a table has: the most any row covers. */
const columnCount = (block: TableBlock): number => Math.max(1, ...block.rows.map((row) => row.reduce((sum, cell) => sum + Math.max(cell.span ?? 1, 1), 0)));

/** The cells of a row on the column grid; cells past the last column are dropped and missing ones added empty. */
function placeCells(row: readonly TableCell[], columns: number): Placed[] {
  const out: Placed[] = [];
  let col = 0;
  for (const cell of row) {
    if (col >= columns) break;
    const span = Math.max(cell.span ?? 1, 1);
    out.push({ cell, col, span: Math.min(span, columns - col) });
    col += span;
  }
  while (col < columns) out.push({ cell: { content: [] }, col: col++, span: 1 });
  return out;
}

const GRID_LINE: BorderSide = { width: 0.5, style: 'solid', color: [0.45, 0.45, 0.45] };
const ALL_GRID: Borders = { top: GRID_LINE, right: GRID_LINE, bottom: GRID_LINE, left: GRID_LINE };

/** A table without borders of its own drawn with the usual grid, through the border model (for tables nested in a cell). */
function withGrid(block: TableBlock): TableBlock {
  return { ...block, frame: { borders: ALL_GRID, collapse: true, spacing: [0, 0] }, rows: block.rows.map((row) => row.map((cell) => ({ ...cell, borders: ALL_GRID }))) };
}

interface Grid {
  /** Resolved lines: `h[r][j]` over row r (h[rows] under the last) in column j, `v[r][k]` left of column k in row r. */
  h: (BorderSide | undefined)[][];
  v: (BorderSide | undefined)[][];
  /** Index in the row's placed cells of the cell covering each column. */
  owner: number[][];
  /** Half the widest line at each column edge and at each row edge: the room a cell gives up to them. */
  vHalf: number[];
  hHalf: number[];
}

interface Prepared {
  block: TableBlock;
  columns: number;
  placed: Placed[][];
  grid?: Grid;
  owner?: number[][];
  extraPad?: number[];
  /** Width outside the columns: the frame and spacing of a separated table. */
  extraWidth: number;
  gapX: number;
  gapY: number;
  topExtra: number;
  bottomExtra: number;
}

interface TableLayout {
  block: TableBlock;
  prepared: Prepared;
  widths: number[];
  fontSize: number;
  /** Total width, frame included. */
  width: number;
  /** Left edge of each column box from the table's left edge, and the right edge of the last. */
  colX: number[];
  rows: CellLayout[][];
  /** Height of each row's box, and of its slot (the box with the spacing above it). */
  boxes: number[];
  slots: number[];
  grid?: Grid;
  gapY: number;
  topExtra: number;
  bottomExtra: number;
  metrics: { ascent: number; height: number };
  /** Rows kept on one page with the row after them, because a cell across them lays out its content over both. */
  linked: boolean[];
  /** For a nested table: its header rows as cell items, repeated above the rest of it on each later page. */
  headItems?: CellLine[];
}

/** In the collapsing border model inset is drawn as ridge and outset as groove (CSS 2.1, 17.6.2). */
const collapsed3d = (border: BorderSide): BorderSide =>
  (border.style === 'inset' ? { ...border, style: 'ridge' } : border.style === 'outset' ? { ...border, style: 'groove' } : border);

interface BorderJob { t: TableLayout; r: number; left: number; boxTop: number; boxBottom: number; prev: number; continued: boolean; split: boolean }

/** Draw blocks into a document on pages of one size and return the renderer (for its page count). */
export function renderBlocks(doc: PDFDocument, size: readonly [number, number], margin: number, style: Style, blocks: readonly Block[], options: RenderOptions = {}): Renderer {
  const renderer = new Renderer(doc, size, margin, style, options);
  renderer.render(blocks);
  return renderer;
}
