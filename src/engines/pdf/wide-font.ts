import type { PDFDocument, PDFFont } from 'pdf-lib';
import type { Platform } from '../../platform.ts';
import { openFont } from '../files/font.ts';
import { cmapLookup } from '../design/glyphs.ts';
import { harfbuzzSubset } from '../design/subset.ts';
import type { FontSet } from './util.ts';

// Liberation Sans (SIL Open Font License), the sans-serif font pdf.js ships for PDFs that name Helvetica or
// Arial, embedded for text the 14 standard fonts cannot draw: Central and Eastern European letters, Greek,
// Cyrillic, arrows and other symbols. It has Helvetica's letter widths, so a page set in Helvetica keeps
// its layout. Each style is cut down to the characters drawn when the PDF is saved (HarfBuzz, glyph ids
// kept, so the text already written stays valid). Emoji, CJK and most other scripts are not in it.

const STYLES = ['Regular', 'Bold', 'Italic', 'BoldItalic'] as const;
type StyleName = (typeof STYLES)[number];

interface Glyph { id: number; advanceWidth: number; codePoints: number[] }

/** One style's tables, read once and shared by every document. */
interface Parsed {
  bytes: Uint8Array;
  name: string;
  unitsPerEm: number;
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
  ascent: number;
  descent: number;
  capHeight: number;
  xHeight: number;
  italicAngle: number;
  italic: boolean;
  familyClass: number;
  fixedPitch: boolean;
  /** Code point to glyph id, for every character the font has. */
  glyphs: Map<number, number>;
  advance: (glyph: number) => number;
}

function parse(bytes: Uint8Array, name: string): Parsed {
  const font = openFont(bytes, 0);
  const table = (tag: string) => {
    const view = font.table(tag);
    if (!view) throw new Error(`${name} has no ${tag} table`);
    return view;
  };
  const [head, hhea, hmtx, post, os2] = [table('head'), table('hhea'), table('hmtx'), table('post'), table('OS/2')];
  const lookup = cmapLookup(table('cmap'));
  const glyphs = new Map<number, number>();
  for (let code = 0x20; code <= 0xffff; code++) {
    const id = code >= 0xd800 && code <= 0xdfff ? 0 : lookup(code);
    if (id) glyphs.set(code, id);
  }
  const metrics = hhea.getUint16(34);
  return {
    bytes, name,
    unitsPerEm: head.getUint16(18),
    bbox: { minX: head.getInt16(36), minY: head.getInt16(38), maxX: head.getInt16(40), maxY: head.getInt16(42) },
    ascent: hhea.getInt16(4),
    descent: hhea.getInt16(6),
    capHeight: os2.getUint16(0) >= 2 ? os2.getInt16(88) : hhea.getInt16(4),
    xHeight: os2.getUint16(0) >= 2 ? os2.getInt16(86) : 0,
    italicAngle: post.getInt32(4) / 65536,
    italic: (head.getUint16(44) & 2) !== 0,
    familyClass: os2.getInt16(30) >> 8,
    fixedPitch: post.getUint32(12) !== 0,
    glyphs,
    advance: (glyph) => hmtx.getUint16(Math.min(glyph, metrics - 1) * 4),
  };
}

/** Reads a file from pdf.js's standard font directory: fetched in browsers, read from disk in Node. */
async function readAsset(directory: string, file: string): Promise<Uint8Array> {
  if (/^[a-z][a-z0-9+.-]*:/i.test(directory) && !/^[a-z]:[\\/]/i.test(directory)) {
    const response = await fetch(new URL(file, directory));
    if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  }
  const fs = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process?.getBuiltinModule?.('node:fs/promises') as typeof import('node:fs/promises') | undefined;
  if (!fs) throw new Error('no file system to read the font from');
  return new Uint8Array(await fs.readFile(directory + file));
}

let loading: Promise<Parsed[] | undefined> | undefined;

/** The four styles of Liberation Sans, or undefined when this platform has no copy of pdf.js's fonts. */
export function wideFonts(platform: Platform): Promise<Parsed[] | undefined> {
  const directory = platform.pdfAssets?.standardFontDataUrl;
  if (!directory) return Promise.resolve(undefined);
  loading ??= Promise.all(STYLES.map(async (style: StyleName) => parse(await readAsset(directory, `LiberationSans-${style}.ttf`), `LiberationSans-${style}`)))
    .catch(() => { loading = undefined; return undefined; });
  return loading;
}

/** What pdf-lib's custom-font embedder reads from a fontkit font, for one style in one document. */
class EmbeddedStyle {
  readonly used = new Set<number>([0x20]);
  readonly cff = false;
  readonly characterSet: number[];
  readonly post: { isFixedPitch: boolean };
  readonly head: { macStyle: { italic: boolean } };
  readonly 'OS/2': { sFamilyClass: number };
  readonly parsed: Parsed;
  private readonly cache = new Map<number, Glyph>();
  constructor(parsed: Parsed) {
    this.parsed = parsed;
    this.characterSet = [...parsed.glyphs.keys()];
    this.post = { isFixedPitch: parsed.fixedPitch };
    this.head = { macStyle: { italic: parsed.italic } };
    this['OS/2'] = { sFamilyClass: parsed.familyClass << 8 };
  }
  get unitsPerEm() { return this.parsed.unitsPerEm; }
  get postscriptName() { return this.parsed.name; }
  get bbox() { return this.parsed.bbox; }
  get ascent() { return this.parsed.ascent; }
  get descent() { return this.parsed.descent; }
  get capHeight() { return this.parsed.capHeight; }
  get xHeight() { return this.parsed.xHeight; }
  get italicAngle() { return this.parsed.italicAngle; }
  glyphForCodePoint(code: number): Glyph {
    let glyph = this.cache.get(code);
    if (!glyph) {
      const id = this.parsed.glyphs.get(code) ?? 0;
      glyph = { id, advanceWidth: this.parsed.advance(id), codePoints: [code] };
      this.cache.set(code, glyph);
    }
    return glyph;
  }
  /** One glyph per character, no kerning or shaping: enough for the alphabetic scripts the font covers. */
  layout(text: string): { glyphs: Glyph[] } {
    const glyphs: Glyph[] = [];
    for (const ch of text) {
      const code = ch.codePointAt(0)!;
      this.used.add(code);
      glyphs.push(this.glyphForCodePoint(code));
    }
    return { glyphs };
  }
}

/**
 * Embeds the four styles in `doc`, or returns undefined when the fonts cannot be had here. The font
 * programs are written when the PDF is saved, cut down to the characters drawn by then.
 */
export async function embedWideFamily(doc: PDFDocument, platform: Platform): Promise<FontSet | undefined> {
  const parsed = await wideFonts(platform);
  if (!parsed) return undefined;
  const styles = new Map<Uint8Array, EmbeddedStyle>(parsed.map((p) => [p.bytes, new EmbeddedStyle(p)]));
  const find = (bytes: Uint8Array) => styles.get(bytes) ?? [...styles.values()].find((style) => style.parsed.bytes.length === bytes.length);
  doc.registerFontkit({ create: (bytes: Uint8Array) => find(bytes) } as unknown as Parameters<PDFDocument['registerFontkit']>[0]);
  const fonts: PDFFont[] = [];
  for (const p of parsed) {
    const font = await doc.embedFont(p.bytes);
    const style = styles.get(p.bytes)!;
    const embedder = (font as unknown as { embedder: { serializeFont: () => Promise<Uint8Array> } }).embedder;
    embedder.serializeFont = async () => {
      try {
        return await harfbuzzSubset(platform, p.bytes, style.used, { hinting: false, name: p.name, retainGids: true });
      } catch {
        return p.bytes; // no subsetter here: the whole font
      }
    };
    fonts.push(font);
  }
  const [regular, bold, italic, boldItalic] = fonts as [PDFFont, PDFFont, PDFFont, PDFFont];
  return { regular, bold, italic, boldItalic };
}
