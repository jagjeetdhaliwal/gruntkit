// Font subsetting with HarfBuzz's hb-subset (MIT), the subsetter Chrome and Google Fonts use, from the
// harfbuzzjs package's standalone WebAssembly build. A fresh instance is made for each run, so its
// memory is freed with it. Glyphs that the kept characters reach through layout rules (ligatures,
// alternates, accents) are kept too. WOFF 1.0 and WOFF2 inputs are unpacked first; WOFF2 output is
// packed with Google's encoder (files/woff2.ts).
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { need, type Platform } from '../../platform.ts';
import { openFont } from '../files/font.ts';
import { isWoff2, sfntToWoff2, woff2ToSfnt } from '../files/woff2.ts';
import { cmapLookup, unpackWoff } from './glyphs.ts';

/** Named Unicode blocks the unicodes parameter accepts, as code point ranges. */
export const NAMED_RANGES: Record<string, [number, number][]> = {
  ascii: [[0x20, 0x7e]],
  latin: [[0x20, 0x7e], [0xa0, 0xff], [0x131, 0x131], [0x152, 0x153], [0x2c6, 0x2c6], [0x2da, 0x2da], [0x2dc, 0x2dc], [0x2013, 0x2014], [0x2018, 0x201a], [0x201c, 0x201e], [0x2022, 0x2022], [0x2026, 0x2026], [0x2039, 0x203a], [0x20ac, 0x20ac], [0x2122, 0x2122]],
  'latin-ext': [[0x100, 0x24f], [0x1e00, 0x1eff]],
  greek: [[0x370, 0x3ff]],
  cyrillic: [[0x400, 0x4ff]],
  digits: [[0x30, 0x39]],
  punctuation: [[0x2000, 0x206f]],
  currency: [[0x20a0, 0x20cf]],
};

/** Code points from text like "U+0041-005A, 20AC, latin". Throws ToolError on anything else. */
export function parseUnicodes(spec: string, singles?: Set<number>): Set<number> {
  const out = new Set<number>();
  for (const raw of spec.split(/[\s,;]+/)) {
    const part = raw.trim();
    if (!part) continue;
    const named = NAMED_RANGES[part.toLowerCase()];
    if (named) {
      for (const [from, to] of named) for (let c = from; c <= to; c++) out.add(c);
      continue;
    }
    const wild = /^U\+([0-9a-f]{0,5})(\?+)$/i.exec(part);
    const match = /^(?:U\+|0x)?([0-9a-f]{1,6})(?:-(?:U\+|0x)?([0-9a-f]{1,6}))?$/i.exec(part);
    if (!wild && !match) throw new ToolError(`"${part}" is not a code point or range (write U+0041, U+0041-005A, U+00??, or one of ${Object.keys(NAMED_RANGES).join(', ')})`);
    const from = wild ? parseInt(wild[1] || '0', 16) * 16 ** wild[2]!.length : parseInt(match![1]!, 16);
    const to = wild ? from + 16 ** wild[2]!.length - 1 : match![2] ? parseInt(match![2], 16) : from;
    if (to < from) throw new ToolError(`The range ${part} runs backwards`);
    if (to > 0x10ffff) throw new ToolError(`${part} is beyond the last Unicode code point, U+10FFFF`);
    if (to - from > 0x30000) throw new ToolError(`The range ${part} is too wide; give at most 196,608 code points in one range`);
    for (let c = from; c <= to; c++) out.add(c);
    if (from === to) singles?.add(from);
  }
  return out;
}

/** A character that can be drawn: not a control, surrogate, private-use or unassigned code point. */
const drawable = (c: number) => !/[\p{Cc}\p{Cs}\p{Co}\p{Cn}]/u.test(String.fromCodePoint(c));

const hex = (c: number) => `U+${c.toString(16).toUpperCase().padStart(4, '0')}`;

/** Bit flags of hb_subset_flags_t (hb-subset.h). */
const NO_HINTING = 0x1;
const RETAIN_GIDS = 0x2;
const NOTDEF_OUTLINE = 0x40;

type Exports = Record<string, (...args: number[]) => number> & { memory: WebAssembly.Memory };

/** Runs hb-subset on one sfnt font; returns the subset font's bytes. */
export async function harfbuzzSubset(platform: Platform, font: Uint8Array, codePoints: Iterable<number>, options: { hinting: boolean; name: string; retainGids?: boolean }): Promise<Uint8Array> {
  const module = await need(platform, 'harfbuzzSubset')();
  const instance = await WebAssembly.instantiate(module, {});
  const hb = instance.exports as unknown as Exports;
  hb._initialize?.();
  const heap = () => new Uint8Array(hb.memory.buffer);
  const pointer = hb.malloc!(font.length);
  if (!pointer) throw new ToolError(`${options.name} is too large to subset here`);
  heap().set(font, pointer);
  // HB_MEMORY_MODE_WRITABLE: HarfBuzz may use the copy in place; the blob frees it.
  const blob = hb.hb_blob_create!(pointer, font.length, 2, 0, 0);
  const face = hb.hb_face_create!(blob, 0);
  hb.hb_blob_destroy!(blob);
  const input = hb.hb_subset_input_create_or_fail!();
  if (!input) throw new ToolError('The font subsetter ran out of memory');
  try {
    const unicodes = hb.hb_subset_input_unicode_set!(input);
    for (const c of codePoints) hb.hb_set_add!(unicodes, c);
    hb.hb_subset_input_set_flags!(input, NOTDEF_OUTLINE | (options.hinting ? 0 : NO_HINTING) | (options.retainGids ? RETAIN_GIDS : 0));
    const subset = hb.hb_subset_or_fail!(face, input);
    if (!subset) throw new ToolError(`HarfBuzz could not subset ${options.name}; its tables may be damaged`);
    const result = hb.hb_face_reference_blob!(subset);
    const length = hb.hb_blob_get_length!(result);
    const data = hb.hb_blob_get_data!(result, 0);
    const bytes = heap().slice(data, data + length);
    hb.hb_blob_destroy!(result);
    hb.hb_face_destroy!(subset);
    if (length < 12) throw new ToolError(`HarfBuzz could not subset ${options.name}; its tables may be damaged`);
    return bytes;
  } finally {
    hb.hb_subset_input_destroy!(input);
    hb.hb_face_destroy!(face);
  }
}

const SFNT = new Set([0x00010000, 0x4f54544f, 0x74727565]);

/** The sfnt inside a TTF, OTF, WOFF or WOFF2 file, and what it came as. */
export async function sfntOf(file: FileData): Promise<{ bytes: Uint8Array; from: string }> {
  const signature = String.fromCharCode(...file.bytes.subarray(0, 4));
  if (isWoff2(file.bytes)) return { bytes: await woff2ToSfnt(file.bytes, file.name), from: 'WOFF2' };
  if (signature === 'wOFF') return { bytes: unpackWoff(file).bytes, from: 'WOFF' };
  if (signature === 'ttcf') throw new ToolError(`${file.name} is a font collection (.ttc); give one TTF or OTF font`);
  if (file.bytes.length < 12 || !SFNT.has(new DataView(file.bytes.buffer, file.bytes.byteOffset, 4).getUint32(0))) {
    throw new ToolError(`${file.name} is not a TrueType, OpenType or WOFF font (unrecognised signature)`);
  }
  return { bytes: file.bytes, from: signature === 'OTTO' ? 'OTF' : 'TTF' };
}

function glyphCount(bytes: Uint8Array): number {
  const maxp = openFont(bytes, 0).table('maxp');
  return maxp ? maxp.getUint16(4) : 0;
}

export const fontSubset: Engine = {
  id: 'font-subset',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.ttf', '.otf', '.woff', '.woff2', 'font/*'], description: 'A TTF, OTF, WOFF or WOFF2 font. Subset only fonts whose licence allows it.' },
    text: { type: 'text', description: 'Keep the characters in this text, such as a heading or every letter a page uses.', default: '' },
    unicodes: { type: 'string', description: 'And these code points: U+0041, ranges such as U+0020-007E or U+00??, or named sets: ascii, latin, latin-ext, greek, cyrillic, digits, punctuation, currency.', default: '' },
    format: { type: 'enum', values: ['woff2', 'ttf'], description: 'woff2 for the web; ttf for an uncompressed font (an .otf when the font has CFF outlines).', default: 'woff2' },
    hinting: { type: 'boolean', description: 'Keep the hinting instructions. Turn off for a smaller file; screens today barely need them.', default: true },
  },
  async run({ input, text, unicodes, format, hinting }, platform) {
    const file = input as FileData;
    // Characters named one by one (in text or as single code points) are reported when missing;
    // ranges and named sets count only their drawable characters and report missing ones as a number.
    const singles = new Set<number>();
    const wanted = parseUnicodes(String(unicodes), singles);
    for (const ch of String(text)) if (ch !== '\n' && ch !== '\r') { wanted.add(ch.codePointAt(0)!); singles.add(ch.codePointAt(0)!); }
    if (wanted.size === 0) throw new ToolError('Give the characters to keep, in text or unicodes');
    const { bytes: source, from } = await sfntOf(file);
    let before: number;
    let lookup: (code: number) => number;
    try {
      const font = openFont(source, 0);
      before = glyphCount(source);
      const cmap = font.table('cmap');
      if (!cmap) throw new ToolError(`${file.name} has no cmap table, so no characters can be picked from it`);
      lookup = cmapLookup(cmap);
    } catch (error) {
      if (error instanceof ToolError) throw error;
      throw new ToolError(`${file.name} is truncated or corrupt`);
    }
    const sorted = [...wanted].sort((a, b) => a - b);
    const counted = sorted.filter((c) => singles.has(c) || drawable(c));
    const absent = counted.filter((c) => lookup(c) === 0);
    const missing = absent.filter((c) => singles.has(c));
    const rangeMissing = absent.length - missing.length;
    const kept = counted.length - absent.length;
    if (kept === 0) throw new ToolError(`${file.name} has none of the ${counted.length} characters asked for`);
    const subset = await harfbuzzSubset(platform, source, sorted, { hinting: hinting !== false, name: file.name });
    const cff = subset[0] === 0x4f && subset[1] === 0x54 && subset[2] === 0x54 && subset[3] === 0x4f;
    const out = format === 'woff2' ? await sfntToWoff2(subset, file.name) : subset;
    const extension = format === 'woff2' ? 'woff2' : cff ? 'otf' : 'ttf';
    const name = `${file.name.replace(/\.(ttf|otf|woff2?)$/i, '')}-subset.${extension}`;
    const glyphs = glyphCount(subset);
    const percent = Math.round((1 - out.length / file.bytes.length) * 1000) / 10;
    const lines = [
      `${name}: ${out.length} bytes, from ${file.bytes.length} bytes of ${from} (${percent >= 0 ? `${percent}% smaller` : `${-percent}% larger`}).`,
      `Glyphs: ${glyphs} of ${before}; characters kept: ${kept} of ${counted.length}.`,
    ];
    if (missing.length) lines.push(`Not in the font: ${missing.slice(0, 20).map(hex).join(', ')}${missing.length > 20 ? ` and ${missing.length - 20} more` : ''}`);
    if (rangeMissing) lines.push(`${rangeMissing} character${rangeMissing === 1 ? '' : 's'} of the ranges ${rangeMissing === 1 ? 'is' : 'are'} not in the font, as is usual for a wide range (controls and unassigned code points are not counted).`);
    return {
      text: lines.join('\n'),
      data: { name, bytes: out.length, from: file.bytes.length, glyphs, glyphsBefore: before, characters: kept, missing: missing.map(hex), missingFromRanges: rangeMissing, outlines: cff ? 'CFF' : 'TrueType' },
      files: [{ name, type: extension === 'woff2' ? 'font/woff2' : extension === 'otf' ? 'font/otf' : 'font/ttf', bytes: out }],
    };
  },
};
