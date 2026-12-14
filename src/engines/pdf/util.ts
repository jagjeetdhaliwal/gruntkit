import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFStream, PDFString, StandardFonts, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState, rgb } from 'pdf-lib';
import type { PDFFont, PDFImage, PDFObject, PDFPage, RGB } from 'pdf-lib';
import { MAX_SURFACE_PIXELS, need, type Platform } from '../../platform.ts';
import { ToolError, type FileData, type Param } from '../../registry.ts';
import { checkImageBytes } from '../image-safety.ts';
import { jpegOrientation, jpegSegments, pngChunks } from '../images/formats.ts';

// Shared helpers for the PDF engines: loading with clear errors, page
// selections, output naming, page geometry and the WinAnsi text check.

export const PDF_MIME = 'application/pdf';

export const inputPdf: Param = { type: 'file', description: 'The PDF file.', required: true, accept: ['.pdf'] };

export const hasPdfHeader = (bytes: Uint8Array): boolean => {
  const limit = Math.min(bytes.length - 5, 1024);
  for (let i = 0; i <= limit; i++) {
    if (bytes[i] === 0x25 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x44 && bytes[i + 3] === 0x46 && bytes[i + 4] === 0x2d) return true;
  }
  return false;
};

/** Refuse an empty file before anything tries to parse it. */
export function refuseEmpty(file: FileData): void {
  if (file.bytes.length === 0) throw new ToolError(`${file.name} is empty (0 bytes); choose the PDF again`);
}

/** Refuse an empty file, or one that does not start like a PDF, in plain words. */
export function checkPdfBytes(file: FileData): void {
  refuseEmpty(file);
  if (!hasPdfHeader(file.bytes)) throw new ToolError(`${file.name} is not a PDF file; choose a PDF`);
}

/** The refusal for an encrypted PDF, pointing to the site's tool that removes the password. */
export const lockedPdf = (name: string): ToolError =>
  new ToolError(`${name} is password-protected: remove the password with the Remove PDF Password tool (pdf-unlock) first, then use the unlocked file here`);

/** The refusal for a PDF whose page tree is empty. */
export const noPages = (name: string): ToolError => new ToolError(`${name} has no pages (its page tree is empty)`);

/**
 * Parse a PDF, turning every failure into a ToolError that names the file. A PDF with no pages is
 * refused unless `allowNoPages` is set (for tools that only report on the file).
 */
export async function loadPdf(file: FileData, { allowNoPages = false } = {}): Promise<PDFDocument> {
  checkPdfBytes(file);
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(file.bytes, { updateMetadata: false });
  } catch (error) {
    if (/encrypted/i.test((error as Error).message ?? '')) throw lockedPdf(file.name);
    throw new ToolError(`${file.name} could not be parsed as a PDF; the file is damaged or incomplete`);
  }
  let count: number;
  try {
    count = doc.getPageCount();
  } catch {
    throw new ToolError(`${file.name} could not be parsed as a PDF; its page tree is damaged`);
  }
  if (count === 0 && !allowNoPages) throw noPages(file.name);
  return doc;
}

/** A new, empty document with no creation or modification date, so output is reproducible. */
export const newPdf = (): Promise<PDFDocument> => PDFDocument.create({ updateMetadata: false });

/** Copy the plain entries of the document information dictionary (title, author, dates and so on). */
export function copyInfo(source: PDFDocument, target: PDFDocument): void {
  const infoRef = source.context.trailerInfo.Info;
  const info = infoRef ? source.context.lookup(infoRef) : undefined;
  if (!(info instanceof PDFDict)) return;
  const copy = target.context.obj({});
  let count = 0;
  for (const [key, value] of info.entries()) {
    if (value instanceof PDFString || value instanceof PDFHexString || value instanceof PDFName) {
      copy.set(key, value instanceof PDFName ? value : value.clone());
      count++;
    }
  }
  if (count === 0) return;
  const existing = target.context.trailerInfo.Info;
  if (existing instanceof PDFRef) target.context.delete(existing);
  target.context.trailerInfo.Info = target.context.register(copy);
}

// pdf-lib would otherwise add a blank page to a document that has none.
export const savePdf = (doc: PDFDocument): Promise<Uint8Array> => doc.save({ useObjectStreams: true, updateFieldAppearances: false, addDefaultPage: false });

export const stem = (name: string): string => {
  const base = name.replace(/^.*[\\/]/, '');
  const dot = base.lastIndexOf('.');
  return (dot > 0 ? base.slice(0, dot) : base) || 'document';
};

export const pdfFile = (name: string, bytes: Uint8Array): FileData => ({ name, type: PDF_MIME, bytes });

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

export const describeFile = (file: FileData, pages: number): string => `${file.name} (${plural(pages, 'page')}, ${file.bytes.length} bytes)`;

/** The usual result of a tool that writes one PDF. */
export async function pdfResult(doc: PDFDocument, name: string, extra: Record<string, unknown> = {}, note = '') {
  const file = pdfFile(name, await savePdf(doc));
  const pages = doc.getPageCount();
  return {
    text: `${describeFile(file, pages)}${note ? `\n${note}` : ''}`,
    data: { file: file.name, pages, bytes: file.bytes.length, ...extra },
    files: [file],
  };
}

/**
 * The parts of a page selection: commas and spaces both separate parts ("1 3" is "1,3"), while spaces
 * around a dash belong to the range ("1 - 3" is "1-3").
 */
export const selectionParts = (spec: string): string[] => spec.trim().replace(/\s*-\s*/g, '-').split(/\s*,\s*|\s+/);

/**
 * Parse a page selection such as "1-3,5,8-" (1-based, inclusive). "8-" runs to the last page, "-3" from the
 * first, "5-3" counts down. Returns zero-based indices in the order written, repeats included.
 */
export function parsePages(spec: string, pageCount: number, label = 'pages'): number[] {
  const text = spec.trim();
  if (text === '') throw new ToolError(`"${label}" is empty; give a selection such as "1-3,5,8-"`);
  const result: number[] = [];
  const inRange = (n: number, part: string): number => {
    if (n < 1 || n > pageCount) throw new ToolError(`"${label}": page ${n} in "${part}" is outside this document, which has ${plural(pageCount, 'page')}`);
    return n;
  };
  for (const part of selectionParts(text)) {
    const match = /^(\d+)?(-)?(\d+)?$/.exec(part);
    if (!match || part === '' || part === '-') {
      throw new ToolError(part === ''
        ? `"${label}": cannot read "${text}", which has an empty part between commas; use page numbers and ranges such as "1-3,5,8-"`
        : `"${label}": cannot read "${part}"; use page numbers and ranges separated by commas or spaces, such as "1-3,5,8-"`);
    }
    const [, a, dash, b] = match;
    if (!dash) {
      result.push(inRange(Number(a), part) - 1);
      continue;
    }
    const from = inRange(a === undefined ? 1 : Number(a), part);
    const to = inRange(b === undefined ? pageCount : Number(b), part);
    if (from <= to) for (let n = from; n <= to; n++) result.push(n - 1);
    else for (let n = from; n >= to; n--) result.push(n - 1);
    if (result.length > 100_000) throw new ToolError(`"${label}" selects more than 100,000 pages`);
  }
  return result;
}

/** A selection as a sorted set of zero-based indices; an empty or missing spec means every page. */
export function pageSet(spec: string | undefined, pageCount: number, label = 'pages'): number[] {
  if (spec === undefined || spec.trim() === '') return Array.from({ length: pageCount }, (_, i) => i);
  return [...new Set(parsePages(spec, pageCount, label))].sort((x, y) => x - y);
}

/** Compress sorted zero-based indices back into "1-3,5" form. */
export function formatPages(indices: readonly number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < indices.length; i++) {
    const start = indices[i]!;
    let end = start;
    while (i + 1 < indices.length && indices[i + 1] === end + 1) end = indices[++i]!;
    parts.push(start === end ? `${start + 1}` : `${start + 1}-${end + 1}`);
  }
  return parts.join(',');
}

/**
 * Zero-based indices in their written order as a file-name label: runs that count up or down by one
 * become "3-1" or "1-3", and parts are joined with "_" ("1-3_5"), so "1 3" never reads as page 13.
 */
export function pagesLabel(indices: readonly number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < indices.length; i++) {
    const start = indices[i]!;
    const step = (indices[i + 1] ?? start) - start;
    let end = start;
    if (step === 1 || step === -1) while (i + 1 < indices.length && indices[i + 1] === end + step) end = indices[++i]!;
    parts.push(start === end ? `${start + 1}` : `${start + 1}-${end + 1}`);
  }
  return parts.join('_');
}

/**
 * Copy pages from `source` into `target` in the order given. A page listed more than once is copied in
 * separate passes, because one pass returns the same object for a repeated index.
 */
export async function appendPages(target: PDFDocument, source: PDFDocument, indices: readonly number[]): Promise<void> {
  const seen = new Map<number, number>();
  const passOf = indices.map((index) => {
    const pass = seen.get(index) ?? 0;
    seen.set(index, pass + 1);
    return pass;
  });
  const passes = Math.max(0, ...passOf) + (indices.length ? 1 : 0);
  const copies = new Map<string, PDFPage>();
  for (let pass = 0; pass < passes; pass++) {
    const wanted = indices.filter((_, i) => passOf[i] === pass);
    const pages = await target.copyPages(source, wanted);
    wanted.forEach((index, i) => copies.set(`${pass}:${index}`, pages[i]!));
  }
  indices.forEach((index, i) => target.addPage(copies.get(`${passOf[i]}:${index}`)!));
}

// ---------------------------------------------------------------------------
// Geometry

export interface Box { x: number; y: number; width: number; height: number }

export const normalRotation = (page: PDFPage): 0 | 90 | 180 | 270 => {
  const angle = ((Math.round(page.getRotation().angle / 90) * 90) % 360 + 360) % 360;
  return angle as 0 | 90 | 180 | 270;
};

/** The visible area of a page: its CropBox, clipped to the MediaBox as viewers do, with positive size. */
export function visibleBox(page: PDFPage): Box {
  const norm = (box: Box): Box => ({
    x: Math.min(box.x, box.x + box.width), y: Math.min(box.y, box.y + box.height),
    width: Math.abs(box.width), height: Math.abs(box.height),
  });
  const media = norm(page.getMediaBox());
  const crop = norm(page.getCropBox());
  const x = Math.max(media.x, crop.x);
  const y = Math.max(media.y, crop.y);
  const right = Math.min(media.x + media.width, crop.x + crop.width);
  const top = Math.min(media.y + media.height, crop.y + crop.height);
  return right > x && top > y ? { x, y, width: right - x, height: top - y } : media;
}

export interface PageView {
  /** Size as displayed, after /Rotate. */
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  /** Map a point measured from the bottom-left of the displayed page to page coordinates. */
  toPage(x: number, y: number): { x: number; y: number };
}

export function pageView(page: PDFPage): PageView {
  const box = visibleBox(page);
  const rotation = normalRotation(page);
  const turned = rotation === 90 || rotation === 270;
  return {
    width: turned ? box.height : box.width,
    height: turned ? box.width : box.height,
    rotation,
    toPage(x, y) {
      switch (rotation) {
        case 90: return { x: box.x + box.width - y, y: box.y + x };
        case 180: return { x: box.x + box.width - x, y: box.y + box.height - y };
        case 270: return { x: box.x + y, y: box.y + box.height - x };
        default: return { x: box.x + x, y: box.y + y };
      }
    },
  };
}

/** Sides given for the displayed page, mapped to the sides of the unrotated page boxes. */
export function unrotateSides(page: PDFPage, shown: { top: number; right: number; bottom: number; left: number }) {
  const { top, right, bottom, left } = shown;
  switch (normalRotation(page)) {
    case 90: return { left: top, top: right, right: bottom, bottom: left };
    case 180: return { bottom: top, left: right, top: bottom, right: left };
    case 270: return { right: top, bottom: right, left: bottom, top: left };
    default: return { top, right, bottom, left };
  }
}

/** Paper sizes in points (1/72 inch), portrait. ISO sizes are the millimetre sizes converted and rounded to 0.01 pt. */
export const PAPER: Record<string, readonly [number, number]> = {
  a3: [841.89, 1190.55],
  a4: [595.28, 841.89],
  a5: [419.53, 595.28],
  letter: [612, 792],
  legal: [612, 1008],
  tabloid: [792, 1224],
};
export const PAPER_NAMES = ['a4', 'letter', 'legal', 'a3', 'a5', 'tabloid'] as const;

export const round2 = (n: number): number => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// Text with the standard fonts

export const FONT_FAMILIES = ['helvetica', 'times', 'courier'] as const;
export type FontFamily = (typeof FONT_FAMILIES)[number];

const FONT_NAMES: Record<FontFamily, readonly [StandardFonts, StandardFonts, StandardFonts, StandardFonts]> = {
  helvetica: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
  times: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
  courier: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
};

export interface FontSet { regular: PDFFont; bold: PDFFont; italic: PDFFont; boldItalic: PDFFont }

export function embedFamily(doc: PDFDocument, family: FontFamily): FontSet {
  const [regular, bold, italic, boldItalic] = FONT_NAMES[family];
  return {
    regular: doc.embedStandardFont(regular), bold: doc.embedStandardFont(bold),
    italic: doc.embedStandardFont(italic), boldItalic: doc.embedStandardFont(boldItalic),
  };
}

const charsets = new WeakMap<PDFFont, Set<number>>();

/**
 * Throw a ToolError naming the first character the standard fonts (Windows-1252 letters) cannot draw,
 * in plain words. The line is named only when the text has more than one.
 */
export function assertWinAnsi(font: PDFFont, text: string, what = 'text', showLine = true, fontsName = "the PDF's built-in fonts"): void {
  let set = charsets.get(font);
  if (!set) charsets.set(font, (set = new Set(font.getCharacterSet())));
  const several = text.includes('\n');
  let line = 1;
  for (const ch of text) {
    if (ch === '\n') { line++; continue; }
    const code = ch.codePointAt(0)!;
    if (!set.has(code)) {
      // An invisible character is named by its code, since quoting it would show nothing.
      const hex = `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
      const shown = /\p{Cc}/u.test(ch) ? `a control character (${hex})` : /[\p{Cf}\p{Z}]/u.test(ch) ? `an invisible character (${hex})` : `"${ch}"`;
      throw new ToolError(`The ${what} contains ${shown}${showLine && several ? ` on line ${line}` : ''}, which ${fontsName} cannot draw: they have English and Western European letters only (no Cyrillic, Greek, Chinese and so on), so remove or replace it`);
    }
  }
}

/** Characters WinAnsi lacks that have a look-alike it has: typographic spaces and hyphens. */
const LOOKALIKES: Record<string, string> = {
  '\u2000': ' ', '\u2001': ' ', '\u2002': ' ', '\u2003': ' ', '\u2004': ' ', '\u2005': ' ', '\u2006': ' ',
  '\u2008': ' ', '\u2009': ' ', '\u200A': ' ', '\u205F': ' ', '\u3000': ' ',
  '\u2007': '\u00A0', '\u202F': '\u00A0',
  '\u2010': '-', '\u2011': '-', '\u2212': '-',
  '\u200B': '', '\uFEFF': '',
};

/**
 * User text made drawable with the standard fonts. Tabs become a space; line breaks (CR, LF,
 * CRLF, vertical tab, form feed, NEL, U+2028/2029) become "\n" in a multi-line field, or a space
 * in a one-line field (which is also trimmed); typographic spaces and hyphens become their
 * WinAnsi look-alikes. Any character still left that the font cannot draw is refused with a
 * ToolError naming `what` (for example `"number" field`).
 */
export function fontText(font: PDFFont, value: unknown, what: string, multiLine = false): string {
  let text = String(value ?? '')
    .replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[\u2000-\u200B\u2010\u2011\u2212\u202F\u205F\u3000\uFEFF]/g, (ch) => LOOKALIKES[ch] ?? ch);
  if (!multiLine) text = text.replace(/\n/g, ' ').trim();
  assertWinAnsi(font, text, what, multiLine);
  return text;
}

export function parseColor(value: string, label = 'color'): RGB {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!match) throw new ToolError(`"${label}" must be a hex colour such as #000000 or #c00`);
  let hex = match[1]!;
  if (hex.length === 3) hex = hex.replace(/./g, '$&$&');
  const n = parseInt(hex, 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

export function checkNumber(value: number, label: string, min: number, max: number): number {
  if (!(value >= min && value <= max)) throw new ToolError(`"${label}" must be between ${min} and ${max}`);
  return value;
}

// ---------------------------------------------------------------------------
// Walking the object graph

export const dictOf = (object: PDFObject | undefined): PDFDict | undefined =>
  object instanceof PDFDict ? object : object instanceof PDFStream ? object.dict : undefined;

/** Visit every dictionary in the file, including direct ones nested in other objects. References are not followed. */
export function walkDicts(doc: PDFDocument, visit: (dict: PDFDict, owner: PDFObject, ref: PDFRef | undefined) => void): void {
  const descend = (object: PDFObject, ref: PDFRef | undefined, depth: number): void => {
    if (depth > 64) return;
    const dict = dictOf(object);
    if (dict) {
      visit(dict, object, ref);
      for (const value of dict.values()) descend(value, undefined, depth + 1);
    } else if (object instanceof PDFArray) {
      for (let i = 0; i < object.size(); i++) descend(object.get(i), undefined, depth + 1);
    }
  };
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) descend(object, ref, 0);
}

export const resolve = (doc: PDFDocument, object: PDFObject | undefined): PDFObject | undefined =>
  object instanceof PDFRef ? doc.context.lookup(object) : object;

export const nameOf = (doc: PDFDocument, object: PDFObject | undefined): string | undefined => {
  const value = resolve(doc, object);
  return value instanceof PDFName ? value.decodeText() : undefined;
};

export const numberOf = (doc: PDFDocument, object: PDFObject | undefined): number | undefined => {
  const value = resolve(doc, object);
  return value instanceof PDFNumber ? value.asNumber() : undefined;
};

export const stringOf = (doc: PDFDocument, object: PDFObject | undefined): string | undefined => {
  const value = resolve(doc, object);
  return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : undefined;
};

export const key = (name: string): PDFName => PDFName.of(name);

// ---------------------------------------------------------------------------
// Drawing onto existing pages and embedding images

/**
 * Wrap a page's existing content in q ... Q so that whatever transform or state it leaves behind
 * cannot move or restyle what is drawn afterwards. Call once per page, before drawing on it.
 */
export function isolateContent(doc: PDFDocument, page: PDFPage): void {
  page.node.normalize();
  page.node.wrapContentStreams(doc.context.getPushGraphicsStateContentStream(), doc.context.getPopGraphicsStateContentStream());
}

const startsWith = (bytes: Uint8Array, magic: readonly number[]): boolean => magic.every((value, i) => bytes[i] === value);

/** The EXIF orientation (1 to 8) of a JPEG, 1 for anything else: how its stored pixels turn to show it upright. */
export const imageOrientation = (file: FileData): number =>
  (startsWith(file.bytes, [0xff, 0xd8, 0xff]) ? jpegOrientation(file.bytes)?.orientation : undefined) ?? 1;

/**
 * The resolution an image records for itself, in pixels per inch across and down: a JPEG's JFIF density or
 * a PNG's pHYs chunk. Undefined when it records none (or only an aspect ratio).
 */
export function imageDensity(bytes: Uint8Array): [number, number] | undefined {
  const u16 = (at: number) => (bytes[at]! << 8) | bytes[at + 1]!;
  const u32 = (at: number) => u16(at) * 65536 + u16(at + 2);
  let density: [number, number] | undefined;
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    for (const { marker, start, end } of jpegSegments(bytes).segments) {
      const jfif = marker === 0xe0 && end - start >= 16 && String.fromCharCode(...bytes.subarray(start + 4, start + 9)) === 'JFIF\0';
      if (!jfif) continue;
      const perInch = bytes[start + 11] === 1 ? 1 : bytes[start + 11] === 2 ? 2.54 : 0;
      if (perInch) density = [u16(start + 12) * perInch, u16(start + 14) * perInch];
      break;
    }
  } else if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) {
    const phys = pngChunks(bytes).chunks.find((chunk) => chunk.type === 'pHYs' && chunk.dataEnd - chunk.dataStart >= 9);
    if (phys && bytes[phys.dataStart + 8] === 1) density = [u32(phys.dataStart) * 0.0254, u32(phys.dataStart + 4) * 0.0254];
  }
  return density && density.every((d) => d > 0) ? density : undefined;
}

/** Orientations 5 to 8 turn the picture a quarter turn, so its upright width is its stored height. */
export const swapsSides = (orientation: number): boolean => orientation >= 5 && orientation <= 8;

/**
 * Draw an image upright in a box (its upright width and height, in points), applying an EXIF
 * orientation with the image's transformation matrix: the stored pixels, a JPEG's included, are
 * embedded unchanged.
 */
export function drawOriented(page: PDFPage, image: PDFImage, orientation: number, box: Box): void {
  // Where a point of the stored image lands on the upright one, both measured 0-1 from the top left (EXIF 2.32, tag 0x0112).
  const turn: Record<number, (s: number, t: number) => [number, number]> = {
    1: (s, t) => [s, t], 2: (s, t) => [1 - s, t], 3: (s, t) => [1 - s, 1 - t], 4: (s, t) => [s, 1 - t],
    5: (s, t) => [t, s], 6: (s, t) => [1 - t, s], 7: (s, t) => [1 - t, 1 - s], 8: (s, t) => [t, 1 - s],
  };
  const upright = turn[orientation] ?? turn[1]!;
  // PDF draws an image in the unit square, its first row at the top (v = 1).
  const at = (u: number, v: number): [number, number] => {
    const [x, y] = upright(u, 1 - v);
    return [box.x + x * box.width, box.y + (1 - y) * box.height];
  };
  const [e, f] = at(0, 0);
  const [ux, uy] = at(1, 0);
  const [vx, vy] = at(0, 1);
  const name = page.node.newXObject('Image', image.ref);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(ux - e, uy - f, vx - e, vy - f, e, f), drawObject(name), popGraphicsState());
}

/**
 * Embed an image: JPEG and PNG bytes go in as they are; anything else is decoded and re-encoded as PNG.
 * `field` names the input in the refusal for a file that is not an image, such as "Signature".
 */
export async function embedImage(doc: PDFDocument, file: FileData, platform: Platform, field?: string): Promise<PDFImage> {
  const fail = (): never => {
    throw new ToolError(`${file.name}${field ? ` (${field})` : ''} is not an image that can be read; use a PNG or JPEG picture, or another format such as WebP or GIF`);
  };
  checkImageBytes(file.bytes, file.name);
  if (startsWith(file.bytes, [0xff, 0xd8, 0xff])) {
    try { return await doc.embedJpg(file.bytes); } catch { /* fall through to the decoder */ }
  } else if (startsWith(file.bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    try { return await doc.embedPng(file.bytes); } catch { /* fall through to the decoder */ }
  }
  const graphics = need(platform, 'graphics');
  // Decode a JPEG's stored pixels on every platform (some decoders apply its EXIF orientation, some do not);
  // callers that want it upright apply `imageOrientation` themselves, as for an embedded JPEG.
  let surface;
  try {
    surface = await graphics.decode(jpegOrientation(file.bytes)?.neutral ?? file.bytes);
  } catch {
    return fail();
  }
  if (surface.width * surface.height > MAX_SURFACE_PIXELS) throw new ToolError(`${file.name} is too large (${surface.width} x ${surface.height} pixels)`);
  try {
    return await doc.embedPng(await graphics.encode(surface, 'png'));
  } catch {
    return fail();
  }
}
