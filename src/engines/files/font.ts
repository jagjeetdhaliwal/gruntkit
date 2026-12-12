import { unzlibSync } from 'fflate';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { wholeNumber } from './util.ts';
import { unwrapWoff2 } from './woff2.ts';

// Reads the sfnt container shared by TrueType and OpenType fonts (and WOFF 1.0,
// which wraps the same tables in zlib). Field offsets follow the OpenType
// specification. WOFF2 is unpacked to sfnt first (see woff2.ts).

const tag = (view: DataView, offset: number): string => String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
const viewOf = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const fixed = (view: DataView, offset: number): number => view.getInt32(offset) / 65536;

export interface OpenedFont {
  container: 'TrueType/OpenType (sfnt)' | 'OpenType collection' | 'WOFF 1.0';
  fontCount: number;
  sfntVersion: string;
  tags: string[];
  table(name: string): DataView | undefined;
}

/**
 * The error to throw when reading a font's tables failed. Out-of-range reads (RangeError, including
 * "table outside file" from OpenedFont.table) and failed zlib streams (fflate errors carry a code)
 * both mean the data is not where the font's directory says: the file is truncated or corrupt.
 */
export function fontReadError(error: unknown, name: string): unknown {
  if (error instanceof RangeError || typeof (error as { code?: unknown } | null)?.code === 'number') {
    return new ToolError(`${name} is truncated or corrupt: a font table could not be read`);
  }
  return error;
}

export function openFont(bytes: Uint8Array, index: number): OpenedFont {
  const view = viewOf(bytes);
  if (bytes.length < 12) throw new ToolError('This file is too short to be a font');
  const signature = tag(view, 0);
  if (signature === 'wOF2') throw new ToolError('WOFF2 fonts must be unpacked first (unwrapWoff2)');

  if (signature === 'wOFF') {
    if (index !== 0) throw new ToolError('A WOFF file holds one font; index must be 0');
    const count = view.getUint16(12);
    const records = new Map<string, { offset: number; packed: number; length: number }>();
    for (let i = 0; i < count; i++) {
      const at = 44 + i * 20;
      records.set(tag(view, at), { offset: view.getUint32(at + 4), packed: view.getUint32(at + 8), length: view.getUint32(at + 12) });
    }
    const cache = new Map<string, DataView>();
    return {
      container: 'WOFF 1.0',
      fontCount: 1,
      sfntVersion: tag(view, 4),
      tags: [...records.keys()],
      table(name) {
        const record = records.get(name);
        if (!record) return undefined;
        if (!cache.has(name)) {
          if (record.offset + record.packed > bytes.length) throw new RangeError('table outside file');
          const stored = bytes.subarray(record.offset, record.offset + record.packed);
          // A table is zlib-compressed only when that made it smaller.
          cache.set(name, viewOf(record.packed < record.length ? unzlibSync(stored, { out: new Uint8Array(record.length) }) : stored));
        }
        return cache.get(name);
      },
    };
  }

  let start = 0;
  let fontCount = 1;
  if (signature === 'ttcf') {
    fontCount = view.getUint32(8);
    if (index >= fontCount) throw new ToolError(`index ${index} is out of range: this collection holds ${fontCount} fonts (0-${fontCount - 1})`);
    start = view.getUint32(12 + index * 4);
  } else if (index !== 0) {
    throw new ToolError('This file holds one font; index must be 0');
  }
  const version = view.getUint32(start);
  if (version !== 0x00010000 && version !== 0x4f54544f && version !== 0x74727565) {
    throw new ToolError('This file is not a TrueType, OpenType or WOFF font (unrecognised signature)');
  }
  const count = view.getUint16(start + 4);
  const records = new Map<string, { offset: number; length: number }>();
  for (let i = 0; i < count; i++) {
    const at = start + 12 + i * 16;
    records.set(tag(view, at), { offset: view.getUint32(at + 8), length: view.getUint32(at + 12) });
  }
  return {
    container: signature === 'ttcf' ? 'OpenType collection' : 'TrueType/OpenType (sfnt)',
    fontCount,
    sfntVersion: tag(view, start),
    tags: [...records.keys()],
    table(name) {
      const record = records.get(name);
      if (!record) return undefined;
      if (record.offset + record.length > bytes.length) throw new RangeError('table outside file');
      return new DataView(bytes.buffer, bytes.byteOffset + record.offset, record.length);
    },
  };
}

const NAME_IDS: Record<number, string> = {
  0: 'copyright', 1: 'family', 2: 'subfamily', 3: 'uniqueId', 4: 'fullName', 5: 'version', 6: 'postScriptName', 7: 'trademark',
  8: 'manufacturer', 9: 'designer', 10: 'description', 11: 'vendorUrl', 12: 'designerUrl', 13: 'license', 14: 'licenseUrl',
  16: 'typographicFamily', 17: 'typographicSubfamily', 19: 'sampleText',
};

function utf16be(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i + 1 < length; i += 2) out += String.fromCharCode(view.getUint16(offset + i));
  return out;
}

/** Name strings by name ID, preferring Windows US English, then Unicode-platform, other Windows and Macintosh Roman records. */
export function readNames(name: DataView): Map<number, string> {
  const count = name.getUint16(2);
  const storage = name.getUint16(4);
  const best = new Map<number, { rank: number; text: string }>();
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 12;
    const [platform, encoding, language, id, length, offset] = [0, 2, 4, 6, 8, 10].map((field) => name.getUint16(at + field)) as [number, number, number, number, number, number];
    let rank: number;
    if (platform === 3 && (encoding === 1 || encoding === 10 || encoding === 0)) rank = language === 0x0409 ? 0 : 2;
    else if (platform === 0) rank = 1;
    else if (platform === 1 && encoding === 0) rank = language === 0 ? 3 : 4;
    else continue;
    if ((best.get(id)?.rank ?? 99) <= rank) continue;
    const text = platform === 1
      ? new TextDecoder('macintosh').decode(new Uint8Array(name.buffer, name.byteOffset + storage + offset, length))
      : utf16be(name, storage + offset, length);
    best.set(id, { rank, text });
  }
  return new Map([...best].map(([id, value]) => [id, value.text]));
}

const CMAP_PREFERENCE: [platform: number, encoding: number][] = [[3, 10], [0, 6], [0, 4], [3, 1], [0, 3], [0, 2], [0, 1], [0, 0], [3, 0]];

/** Number of character codes mapped to a real glyph (not glyph 0) by the best Unicode cmap subtable. */
function countCharacters(cmap: DataView): { characters: number; subtable: string } | null {
  const count = cmap.getUint16(2);
  const offsets = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    const at = 4 + i * 8;
    const key = `${cmap.getUint16(at)},${cmap.getUint16(at + 2)}`;
    if (!offsets.has(key)) offsets.set(key, cmap.getUint32(at + 4));
  }
  for (const [platform, encoding] of CMAP_PREFERENCE) {
    const at = offsets.get(`${platform},${encoding}`);
    if (at === undefined) continue;
    const format = cmap.getUint16(at);
    const subtable = `platform ${platform}, encoding ${encoding}, format ${format}`;
    let characters = 0;
    if (format === 4) {
      const segments = cmap.getUint16(at + 6) / 2;
      const ends = at + 14;
      const starts = ends + segments * 2 + 2;
      const deltas = starts + segments * 2;
      const ranges = deltas + segments * 2;
      let visited = 0;
      for (let s = 0; s < segments; s++) {
        const [end, first, delta, range] = [cmap.getUint16(ends + s * 2), cmap.getUint16(starts + s * 2), cmap.getUint16(deltas + s * 2), cmap.getUint16(ranges + s * 2)];
        // Valid segments do not overlap, so the codes visited can never exceed the 16-bit range.
        if (end >= first && (visited += end - first + 1) > 0x10000) throw new RangeError('overlapping cmap segments');
        for (let code = first; code <= end && code < 0xffff; code++) {
          let glyph: number;
          if (range === 0) glyph = (code + delta) & 0xffff;
          else {
            glyph = cmap.getUint16(ranges + s * 2 + range + (code - first) * 2);
            if (glyph !== 0) glyph = (glyph + delta) & 0xffff;
          }
          if (glyph !== 0) characters++;
        }
      }
    } else if (format === 12 || format === 13) {
      const groups = cmap.getUint32(at + 12);
      for (let g = 0; g < groups; g++) {
        const [first, end, glyph] = [cmap.getUint32(at + 16 + g * 12), cmap.getUint32(at + 20 + g * 12), cmap.getUint32(at + 24 + g * 12)];
        if (end < first) continue;
        // Format 12 maps consecutive codes to consecutive glyphs; format 13 maps the whole range to one glyph.
        characters += format === 12 ? end - first + 1 - (glyph === 0 ? 1 : 0) : glyph === 0 ? 0 : end - first + 1;
      }
    } else if (format === 6) {
      const entries = cmap.getUint16(at + 8);
      for (let i = 0; i < entries; i++) if (cmap.getUint16(at + 10 + i * 2) !== 0) characters++;
    } else if (format === 0) {
      for (let i = 0; i < 256; i++) if (cmap.getUint8(at + 6 + i) !== 0) characters++;
    } else continue;
    return { characters, subtable };
  }
  return null;
}

const WEIGHTS: Record<number, string> = { 100: 'Thin', 200: 'Extra Light', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semi Bold', 700: 'Bold', 800: 'Extra Bold', 900: 'Black' };
const WIDTHS = ['Ultra-condensed', 'Extra-condensed', 'Condensed', 'Semi-condensed', 'Normal', 'Semi-expanded', 'Expanded', 'Extra-expanded', 'Ultra-expanded'];

function embedding(fsType: number): string {
  const level = fsType & 0x000e;
  const base = level === 0 ? 'installable' : level & 0x2 ? 'restricted (licence required)' : level & 0x4 ? 'preview and print' : 'editable';
  return base + (fsType & 0x100 ? ', no subsetting' : '') + (fsType & 0x200 ? ', bitmap embedding only' : '');
}

/** LONGDATETIME: seconds since 1904-01-01T00:00:00Z. */
function fontDate(view: DataView, offset: number): string | null {
  const seconds = Number(view.getBigInt64(offset)) - 2_082_844_800;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) || seconds < -2_082_844_800 || date.getUTCFullYear() > 9999 ? null : date.toISOString().replace('.000Z', 'Z');
}

const round = (value: number, digits = 3): number => Number(value.toFixed(digits));

function inspect(font: OpenedFont, file: FileData, woff2: boolean): { text: string; data: Record<string, unknown> } {
  const head = font.table('head');
  const maxp = font.table('maxp');
  if (!head || head.byteLength < 54 || !maxp) throw new ToolError('The font has no usable head or maxp table; it is incomplete or not a font');
  const outlines = font.tags.includes('glyf') ? 'TrueType (glyf)' : font.tags.includes('CFF2') ? 'CFF2' : font.tags.includes('CFF ') ? 'CFF (PostScript)' : font.tags.includes('SVG ') ? 'SVG' : font.tags.includes('CBDT') || font.tags.includes('sbix') ? 'bitmap' : 'none found';

  const container = woff2 ? 'WOFF 2.0' : font.container;
  const data: Record<string, unknown> = { file: file.name, container, fontsInFile: font.fontCount, outlines };
  const lines: string[] = [`file: ${file.name}`, `container: ${container}${font.fontCount > 1 ? ` (${font.fontCount} fonts)` : ''}`, `outlines: ${outlines}`];
  const add = (key: string, label: string, value: unknown, shown: string = String(value)) => {
    data[key] = value;
    lines.push(`${label}: ${shown}`);
  };

  const nameTable = font.table('name');
  const names: Record<string, string> = {};
  if (nameTable) {
    for (const [id, text] of [...readNames(nameTable)].sort((a, b) => a[0] - b[0])) {
      const key = NAME_IDS[id];
      if (key && text.trim() !== '') names[key] = text.trim();
    }
  }
  data.names = names;
  for (const [key, label] of [['family', 'family'], ['subfamily', 'style'], ['fullName', 'full name'], ['postScriptName', 'PostScript name'], ['version', 'version'], ['typographicFamily', 'typographic family'], ['typographicSubfamily', 'typographic style'], ['manufacturer', 'manufacturer'], ['designer', 'designer'], ['copyright', 'copyright'], ['licenseUrl', 'licence URL']] as const) {
    if (names[key]) lines.push(`${label}: ${names[key].replace(/\s+/g, ' ')}`);
  }

  add('glyphs', 'glyphs', maxp.getUint16(4));
  const cmap = font.table('cmap');
  const mapped = cmap ? countCharacters(cmap) : null;
  add('characters', 'characters mapped', mapped?.characters ?? null, mapped ? `${mapped.characters} (cmap ${mapped.subtable})` : 'n/a (no Unicode cmap subtable in a supported format)');

  add('unitsPerEm', 'units per em', head.getUint16(18));
  add('revision', 'font revision', round(fixed(head, 4)));
  add('created', 'created', fontDate(head, 20), fontDate(head, 20) ?? 'n/a');
  add('modified', 'modified', fontDate(head, 28), fontDate(head, 28) ?? 'n/a');
  const box = { xMin: head.getInt16(36), yMin: head.getInt16(38), xMax: head.getInt16(40), yMax: head.getInt16(42) };
  add('boundingBox', 'bounding box', box, `x ${box.xMin} to ${box.xMax}, y ${box.yMin} to ${box.yMax}`);
  const macStyle = head.getUint16(44);

  const hhea = font.table('hhea');
  if (hhea && hhea.byteLength >= 36) {
    const metrics = { ascender: hhea.getInt16(4), descender: hhea.getInt16(6), lineGap: hhea.getInt16(8) };
    add('hhea', 'hhea metrics', metrics, `ascender ${metrics.ascender}, descender ${metrics.descender}, line gap ${metrics.lineGap}`);
  }

  const os2 = font.table('OS/2');
  let selection: number | null = null;
  if (os2 && os2.byteLength >= 78) {
    const version = os2.getUint16(0);
    const weight = os2.getUint16(4);
    const width = os2.getUint16(6);
    selection = os2.getUint16(62);
    add('weightClass', 'weight class', weight, WEIGHTS[weight] ? `${weight} (${WEIGHTS[weight]})` : String(weight));
    add('widthClass', 'width class', width, WIDTHS[width - 1] ? `${width} (${WIDTHS[width - 1]})` : String(width));
    const typo = { ascender: os2.getInt16(68), descender: os2.getInt16(70), lineGap: os2.getInt16(72) };
    add('typoMetrics', 'typo metrics', typo, `ascender ${typo.ascender}, descender ${typo.descender}, line gap ${typo.lineGap}`);
    const win = { ascent: os2.getUint16(74), descent: os2.getUint16(76) };
    add('winMetrics', 'win metrics', win, `ascent ${win.ascent}, descent ${win.descent}`);
    if (version >= 2 && os2.byteLength >= 90) {
      add('xHeight', 'x-height', os2.getInt16(86));
      add('capHeight', 'cap height', os2.getInt16(88));
    }
    add('vendor', 'vendor ID', tag(os2, 58).replace(/\0/g, ' ').trim());
    const fsType = os2.getUint16(8);
    add('embedding', 'embedding', embedding(fsType), `${embedding(fsType)} (fsType 0x${fsType.toString(16).padStart(4, '0')})`);
  }
  // OS/2 fsSelection is authoritative where present; head.macStyle is the fallback.
  const bold = selection !== null ? (selection & 0x20) !== 0 : (macStyle & 1) !== 0;
  const italic = selection !== null ? (selection & 0x01) !== 0 : (macStyle & 2) !== 0;
  add('bold', 'bold', bold, bold ? 'yes' : 'no');
  add('italic', 'italic', italic, italic ? 'yes' : 'no');

  const post = font.table('post');
  if (post && post.byteLength >= 16) {
    add('italicAngle', 'italic angle', round(fixed(post, 4)));
    add('monospaced', 'monospaced', post.getUint32(12) !== 0, post.getUint32(12) !== 0 ? 'yes' : 'no');
    add('underline', 'underline', { position: post.getInt16(8), thickness: post.getInt16(10) }, `position ${post.getInt16(8)}, thickness ${post.getInt16(10)}`);
  }

  const fvar = font.table('fvar');
  if (fvar && fvar.byteLength >= 16) {
    const [first, axisCount, axisSize] = [fvar.getUint16(4), fvar.getUint16(8), fvar.getUint16(10)];
    const axes = Array.from({ length: axisCount }, (_, i) => {
      const at = first + i * axisSize;
      return { tag: tag(fvar, at), min: round(fixed(fvar, at + 4)), default: round(fixed(fvar, at + 8)), max: round(fixed(fvar, at + 12)) };
    });
    add('variable', 'variable font', true, 'yes');
    add('axes', 'variation axes', axes, axes.map((axis) => `${axis.tag} ${axis.min}..${axis.max} (default ${axis.default})`).join(', '));
  } else {
    add('variable', 'variable font', false, 'no');
  }
  add('tables', 'tables', [...font.tags].sort(), [...font.tags].sort().join(', '));
  return { text: lines.join('\n'), data };
}

export const fontInspect: Engine = {
  id: 'font-inspect',
  params: {
    input: { type: 'file', description: 'A TTF, OTF, TTC, WOFF or WOFF2 font.', required: true, accept: ['.ttf', '.otf', '.ttc', '.otc', '.woff', '.woff2', 'font/*'] },
    index: { type: 'number', description: 'Which font to read from a collection (.ttc), counting from 0.', default: 0 },
  },
  async run({ input, index }) {
    const original = input as FileData;
    wholeNumber(index, 'index', 0, 65535);
    const { file, woff2 } = await unwrapWoff2(original);
    if (woff2 && index !== 0) throw new ToolError('A WOFF2 file holds one font; index must be 0');
    try {
      return inspect(openFont(file.bytes, index), file, woff2);
    } catch (error) {
      throw fontReadError(error, file.name);
    }
  },
};
