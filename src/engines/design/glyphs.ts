import { unzlibSync } from 'fflate';
import { ToolError, type Engine, type FileData, parseDecimal } from '../../registry.ts';
import { fontReadError, openFont, readNames, type OpenedFont } from '../files/font.ts';
import { isWoff2, sfntToWoff2, unwrapWoff2, woff2ToSfnt } from '../files/woff2.ts';
import { readColor } from './colorkit.ts';
import { escapeXml, inRange, num, toHex } from './util.ts';

// Text turned into outlines read straight from a TrueType font's glyf table (OpenType
// specification: cmap formats 4 and 12, loca, glyf simple and composite glyphs, hmtx, and
// pair kerning from a version 0 kern table). Fonts with CFF outlines are refused.
// WOFF 1.0 is read in place; WOFF2 is unpacked to TrueType first (files/woff2.ts).

const FONT_ACCEPT = ['.ttf', '.otf', '.woff', '.woff2', 'font/*'];

interface Glyph { advance: number; contours: { x: number; y: number; on: boolean }[][] }

export interface LoadedFont {
  name: string;
  unitsPerEm: number;
  ascender: number;
  descender: number;
  lineGap: number;
  glyphCount: number;
  glyphIndex(code: number): number;
  glyph(index: number): Glyph;
  kerning(left: number, right: number): number;
}

export function cmapLookup(cmap: DataView): (code: number) => number {
  const count = cmap.getUint16(2);
  let best: { offset: number; rank: number } | undefined;
  for (let i = 0; i < count; i++) {
    const at = 4 + i * 8;
    const [platform, encoding, offset] = [cmap.getUint16(at), cmap.getUint16(at + 2), cmap.getUint32(at + 4)];
    const format = cmap.getUint16(offset);
    const rank = format === 12 && (platform === 3 && encoding === 10 || platform === 0) ? 3 : format === 4 && (platform === 3 && encoding === 1 || platform === 0) ? 2 : 0;
    if (rank && (!best || rank > best.rank)) best = { offset, rank };
  }
  if (!best) throw new ToolError('This font has no Unicode character map that this tool reads (cmap format 4 or 12)');
  const at = best.offset;
  if (cmap.getUint16(at) === 12) {
    const groups = cmap.getUint32(at + 12);
    return (code) => {
      let [low, high] = [0, groups - 1];
      while (low <= high) {
        const mid = (low + high) >> 1;
        const g = at + 16 + mid * 12;
        const [first, last] = [cmap.getUint32(g), cmap.getUint32(g + 4)];
        if (code < first) high = mid - 1;
        else if (code > last) low = mid + 1;
        else return cmap.getUint32(g + 8) + (code - first);
      }
      return 0;
    };
  }
  const segments = cmap.getUint16(at + 6) / 2;
  const ends = at + 14;
  const starts = ends + segments * 2 + 2;
  const deltas = starts + segments * 2;
  const ranges = deltas + segments * 2;
  return (code) => {
    if (code > 0xffff) return 0;
    for (let s = 0; s < segments; s++) {
      if (code > cmap.getUint16(ends + s * 2)) continue;
      const first = cmap.getUint16(starts + s * 2);
      if (code < first) return 0;
      const delta = cmap.getUint16(deltas + s * 2);
      const range = cmap.getUint16(ranges + s * 2);
      if (range === 0) return (code + delta) & 0xffff;
      const glyph = cmap.getUint16(ranges + s * 2 + range + (code - first) * 2);
      return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
    }
    return 0;
  };
}

function kernTable(kern: DataView | undefined): Map<number, number> {
  const pairs = new Map<number, number>();
  if (!kern || kern.byteLength < 4 || kern.getUint16(0) !== 0) return pairs;
  let at = 4;
  for (let t = 0; t < kern.getUint16(2) && at + 6 <= kern.byteLength; t++) {
    const [length, coverage] = [kern.getUint16(at + 2), kern.getUint16(at + 4)];
    // Format 0, horizontal, not cross-stream or minimum values.
    if ((coverage >> 8) === 0 && (coverage & 0x07) === 1) {
      const n = kern.getUint16(at + 6);
      for (let i = 0; i < n; i++) {
        const p = at + 14 + i * 6;
        pairs.set(kern.getUint16(p) * 65536 + kern.getUint16(p + 2), kern.getInt16(p + 4));
      }
    }
    at += length;
  }
  return pairs;
}

export async function loadFont(input: FileData): Promise<LoadedFont> {
  const { file } = await unwrapWoff2(input);
  let font: OpenedFont;
  try {
    font = openFont(file.bytes, 0);
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError(`${file.name} is not a font this tool can read`);
  }
  // The tables are read here and the glyphs as they are drawn; a read past the end of the file
  // (or of a table) means the font is truncated or corrupt.
  return guarded(file.name, readLoadedFont)(font, file);
}

/** `read`, with a failed read of the font's data turned into a ToolError naming the file. */
const guarded = <A extends unknown[], R>(name: string, read: (...args: A) => R) => (...args: A): R => {
  try {
    return read(...args);
  } catch (error) {
    throw fontReadError(error, name);
  }
};

function readLoadedFont(font: OpenedFont, file: FileData): LoadedFont {
  const need = (tag: string) => {
    const table = font.table(tag);
    if (!table) throw new ToolError(tag === 'glyf' || tag === 'loca'
      ? (font.table('CFF ') || font.table('CFF2') ? `${file.name} keeps its outlines in CFF (PostScript) form, as most .otf fonts do; this tool reads TrueType (glyf) outlines, so convert it first with the OTF to TTF Converter on this site (otf-to-ttf), or use a .ttf version of the font` : `${file.name} has no glyph outlines`)
      : `${file.name} has no ${tag.trim()} table`);
    return table;
  };
  const [head, maxp, hhea, hmtx, loca, glyf, cmap] = ['head', 'maxp', 'hhea', 'hmtx', 'loca', 'glyf', 'cmap'].map(need) as DataView[];
  const unitsPerEm = head!.getUint16(18);
  const longLoca = head!.getInt16(50) === 1;
  const glyphCount = maxp!.getUint16(4);
  const metrics = hhea!.getUint16(34);
  const lookup = cmapLookup(cmap!);
  const kerns = kernTable(font.table('kern'));
  const names = font.table('name') ? readNames(font.table('name')!) : new Map<number, string>();
  const offset = (i: number) => (longLoca ? loca!.getUint32(i * 4) : loca!.getUint16(i * 2) * 2);
  const advanceOf = (i: number) => hmtx!.getUint16(Math.min(i, metrics - 1) * 4);
  const cache = new Map<number, Glyph>();

  const readGlyph = (index: number, depth: number): Glyph => {
    if (index >= glyphCount) return { advance: 0, contours: [] };
    const cached = cache.get(index);
    if (cached) return cached;
    const advance = advanceOf(index);
    const start = offset(index);
    const end = offset(index + 1);
    const glyph: Glyph = { advance, contours: [] };
    if (end > start) {
      const g = new DataView(glyf!.buffer, glyf!.byteOffset + start, end - start);
      const contourCount = g.getInt16(0);
      if (contourCount >= 0) {
        const endPoints = Array.from({ length: contourCount }, (_, i) => g.getUint16(10 + i * 2));
        const total = contourCount ? endPoints[contourCount - 1]! + 1 : 0;
        let at = 10 + contourCount * 2;
        at += 2 + g.getUint16(at);
        const flags: number[] = [];
        while (flags.length < total) {
          const flag = g.getUint8(at++);
          flags.push(flag);
          if (flag & 8) for (let r = g.getUint8(at++); r > 0; r--) flags.push(flag);
        }
        const coords = (short: number, same: number) => {
          const out: number[] = [];
          let value = 0;
          for (const flag of flags.slice(0, total)) {
            if (flag & short) { const d = g.getUint8(at++); value += flag & same ? d : -d; }
            else if (!(flag & same)) { value += g.getInt16(at); at += 2; }
            out.push(value);
          }
          return out;
        };
        const xs = coords(2, 16);
        const ys = coords(4, 32);
        let first = 0;
        for (const last of endPoints) {
          const contour = [];
          for (let p = first; p <= last; p++) contour.push({ x: xs[p]!, y: ys[p]!, on: (flags[p]! & 1) === 1 });
          if (contour.length) glyph.contours.push(contour);
          first = last + 1;
        }
      } else if (depth < 8) {
        let at = 10;
        for (;;) {
          const flags = g.getUint16(at);
          const component = g.getUint16(at + 2);
          at += 4;
          let dx = 0;
          let dy = 0;
          if (flags & 1) { dx = g.getInt16(at); dy = g.getInt16(at + 2); at += 4; } else { dx = g.getInt8(at); dy = g.getInt8(at + 1); at += 2; }
          if (!(flags & 2)) { dx = 0; dy = 0; } // Point-matched placement is not supported; the part is placed at its origin.
          let [a, b, c, d] = [1, 0, 0, 1];
          const f2 = (o: number) => g.getInt16(o) / 16384;
          if (flags & 8) { a = d = f2(at); at += 2; }
          else if (flags & 64) { a = f2(at); d = f2(at + 2); at += 4; }
          else if (flags & 128) { a = f2(at); b = f2(at + 2); c = f2(at + 4); d = f2(at + 6); at += 8; }
          const part = readGlyph(component, depth + 1);
          for (const contour of part.contours) glyph.contours.push(contour.map((p) => ({ x: a * p.x + c * p.y + dx, y: b * p.x + d * p.y + dy, on: p.on })));
          if (!(flags & 32)) break;
        }
      }
    }
    cache.set(index, glyph);
    return glyph;
  };

  return {
    name: names.get(4) ?? names.get(1) ?? file.name,
    unitsPerEm,
    ascender: hhea!.getInt16(4),
    descender: hhea!.getInt16(6),
    lineGap: hhea!.getInt16(8),
    glyphCount,
    glyphIndex: guarded(file.name, lookup),
    glyph: guarded(file.name, (index: number) => readGlyph(index, 0)),
    kerning: (left, right) => kerns.get(left * 65536 + right) ?? 0,
  };
}

const r2 = (value: number) => num(value, 2);

/** One contour as SVG path data, with TrueType's implied on-curve points between off-curve pairs. */
function contourPath(points: { x: number; y: number; on: boolean }[], map: (x: number, y: number) => [number, number]): string {
  const n = points.length;
  if (n < 2) return '';
  const mid = (p: { x: number; y: number }, q: { x: number; y: number }) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, on: true });
  const at = (x: number, y: number) => map(x, y).map(r2).join(' ');
  // Start on an on-curve point; if there is none, at the implied point between the last and the first.
  const k = points.findIndex((p) => p.on);
  const start = k >= 0 ? points[k]! : mid(points[n - 1]!, points[0]!);
  const rest = k >= 0 ? [...points.slice(k + 1), ...points.slice(0, k)] : points;
  let d = `M${at(start.x, start.y)}`;
  let control: { x: number; y: number } | undefined;
  for (const p of rest) {
    if (p.on) {
      d += control ? `Q${at(control.x, control.y)} ${at(p.x, p.y)}` : `L${at(p.x, p.y)}`;
      control = undefined;
    } else {
      if (control) { const m = mid(control, p); d += `Q${at(control.x, control.y)} ${at(m.x, m.y)}`; }
      control = p;
    }
  }
  if (control) d += `Q${at(control.x, control.y)} ${at(start.x, start.y)}`;
  return `${d}Z`;
}

export interface Layout { d: string; width: number; height: number; missing: string[] }

/** Lay out lines of text with the font and return one path in SVG coordinates (y down). */
export function layoutText(font: LoadedFont, text: string, options: { size: number; letterSpacing: number; lineHeight: number; align: string; top?: number; left?: number }): Layout {
  const scale = options.size / font.unitsPerEm;
  const lineAdvance = (font.ascender - font.descender + font.lineGap) * scale * options.lineHeight;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const missing = new Set<string>();
  const shaped = lines.map((line) => {
    let pen = 0;
    let previous = -1;
    const placed: { glyph: Glyph; x: number }[] = [];
    for (const ch of line) {
      const index = font.glyphIndex(ch.codePointAt(0)!);
      if (index === 0 && !/\s/.test(ch)) missing.add(ch);
      if (previous >= 0) pen += font.kerning(previous, index) * scale;
      const glyph = font.glyph(index);
      placed.push({ glyph, x: pen });
      pen += glyph.advance * scale + options.letterSpacing;
      previous = index;
    }
    return { placed, width: Math.max(0, pen - (line.length ? options.letterSpacing : 0)) };
  });
  const width = Math.max(1, ...shaped.map((l) => l.width));
  const top = options.top ?? 0;
  let d = '';
  shaped.forEach((line, row) => {
    const baseline = top + font.ascender * scale + row * lineAdvance;
    const offset = (options.left ?? 0) + (options.align === 'center' ? (width - line.width) / 2 : options.align === 'right' ? width - line.width : 0);
    for (const { glyph, x } of line.placed) {
      for (const contour of glyph.contours) d += contourPath(contour, (gx, gy) => [offset + x + gx * scale, baseline - gy * scale]);
    }
  });
  const height = (font.ascender - font.descender) * scale + (lines.length - 1) * lineAdvance;
  return { d, width, height, missing: [...missing] };
}

const fontParam = { type: 'file', required: true, accept: FONT_ACCEPT, description: 'A TrueType font (.ttf, or a .woff or .woff2 holding one). Use only fonts whose licence allows it.' } as const;

export const textToSvg: Engine = {
  id: 'text-to-svg',
  params: {
    input: { type: 'text', description: 'The text; new lines start new lines.', required: true },
    font: fontParam,
    size: { type: 'number', description: 'Font size in pixels (4-1000).', default: 72 },
    color: { type: 'string', description: 'Fill colour.', default: '#000000' },
    letterSpacing: { type: 'number', description: 'Extra space between letters in pixels, from -1000 to 1000 (negative pulls letters together).', default: 0 },
    lineHeight: { type: 'number', description: 'Line spacing as a multiple of the font\'s own (0.5-3).', default: 1 },
    align: { type: 'enum', values: ['left', 'center', 'right'], description: 'Alignment of lines of different widths.', default: 'left' },
    padding: { type: 'number', description: 'Space around the text in pixels.', default: 0 },
  },
  async run(args) {
    const size = inRange('size', args.size, 4, 1000);
    const lineHeight = inRange('lineHeight', args.lineHeight, 0.5, 3);
    const padding = inRange('padding', args.padding, 0, 1000);
    // Bounded so the widest line (5,000 letters) stays a finite, printable number of pixels.
    const letterSpacing = inRange('letterSpacing', args.letterSpacing, -1000, 1000);
    const text = String(args.input);
    if (!text.trim()) throw new ToolError('Give some text');
    if ([...text].length > 5000) throw new ToolError('The text is too long: keep it under 5,000 characters');
    const font = await loadFont(args.font);
    const fill = toHex({ ...readColor(args.color, 'color'), a: 1 });
    const layout = layoutText(font, text, { size, letterSpacing, lineHeight, align: args.align, top: padding, left: padding });
    const width = Math.ceil(layout.width + 2 * padding);
    const height = Math.ceil(layout.height + 2 * padding);
    const d = layout.d;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><title>${escapeXml(text.split('\n')[0]!.slice(0, 60))}</title><path d="${d}" fill="${fill}"/></svg>`;
    const note = layout.missing.length ? `\n\nNot in the font, drawn as its missing-glyph box: ${layout.missing.join(' ')}` : '';
    return { text: svg + note, data: { font: font.name, width, height, missing: layout.missing, path: d, svg } };
  },
};

const SETS: [string, string][] = [
  ['Basic Latin letters and digits', 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'],
  ['Punctuation', '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~'],
  ['Western European accents', 'ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÑÒÓÔÕÖØÙÚÛÜÝßàáâãäåæçèéêëìíîïñòóôõöøùúûüýÿ'],
  ['Typographic marks', '‘’“”–—…•€£¥©®™°'],
  ['Central European', 'ĄąĆćČčĎďĘęĚěŁłŃńŇňŐőŘřŚśŠšŤťŮůŰűŹźŻżŽž'],
  ['Greek', 'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩαβγδεζηθικλμνξοπρστυφχψω'],
  ['Cyrillic', 'АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдежзийклмнопрстуфхцчшщъыьэюя'],
];

const WATERFALL_LINE = 420;

export const fontTester: Engine = {
  id: 'font-tester',
  params: {
    font: fontParam,
    input: { type: 'text', description: 'Sample text to set.', default: 'The quick brown fox jumps over the lazy dog' },
    sizes: { type: 'string', description: 'Sizes in pixels for the waterfall, separated by commas (4-200 each, up to 10).', default: '12, 16, 24, 36, 48, 72' },
    color: { type: 'string', description: 'Text colour.', default: '#111827' },
  },
  async run(args) {
    const sizes = String(args.sizes).split(/[\s,]+/).filter(Boolean).map((t) => parseDecimal(t) ?? NaN);
    if (!sizes.length || sizes.length > 10 || sizes.some((s) => !(s >= 4 && s <= 200))) throw new ToolError('sizes must be 1 to 10 numbers from 4 to 200, separated by commas');
    const sample = String(args.input).replace(/\s*\n\s*/g, ' ').trim() || 'The quick brown fox jumps over the lazy dog';
    const font = await loadFont(args.font);
    const fill = toHex({ ...readColor(args.color, 'color'), a: 1 });
    // Each size is drawn at its true size: lines wrap at WATERFALL_LINE px so the picture fits the
    // result column without being scaled down (only a single word wider than that makes it wider).
    const text = sample.slice(0, 200);
    const measure = (line: string, size: number) => layoutText(font, line, { size, letterSpacing: 0, lineHeight: 1, align: 'left' }).width;
    const wrap = (size: number) => {
      const lines: string[] = [];
      let line = '';
      for (const word of text.split(' ')) {
        const longer = line ? `${line} ${word}` : word;
        if (line && measure(longer, size) > WATERFALL_LINE) { lines.push(line); line = word; } else line = longer;
      }
      return [...lines, line].join('\n');
    };
    let y = 16;
    const rows: string[] = [];
    let widest = 0;
    let missing: string[] = [];
    for (const size of sizes) {
      const layout = layoutText(font, wrap(size), { size, letterSpacing: 0, lineHeight: 1.15, align: 'left', top: y, left: 64 });
      missing = layout.missing;
      const baseline = y + (font.ascender * size) / font.unitsPerEm;
      rows.push(`<text x="0" y="${r2(baseline)}" font-family="sans-serif" font-size="13" fill="#6b7280">${size}px</text><path d="${layout.d}" fill="${fill}"/>`);
      widest = Math.max(widest, layout.width);
      y += layout.height + 20;
    }
    const width = Math.ceil(widest + 72);
    const height = Math.ceil(y);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><title>${escapeXml(font.name)} at ${sizes.join(', ')} px</title><rect width="${width}" height="${height}" fill="#ffffff"/>${rows.join('')}</svg>`;
    const coverage = SETS.map(([label, chars]) => {
      const list = [...chars];
      const absent = list.filter((ch) => font.glyphIndex(ch.codePointAt(0)!) === 0);
      return { set: label, covered: list.length - absent.length, total: list.length, missing: absent.join('') };
    });
    const lines = [
      `${font.name}: ${font.glyphCount} glyphs, ${font.unitsPerEm} units per em.`,
      missing.length ? `The sample uses characters the font lacks: ${missing.join(' ')}` : 'Every character of the sample is in the font.',
      '',
      'Character coverage:',
      ...coverage.map((c) => `  ${c.set}: ${c.covered}/${c.total}${c.missing && c.covered ? ` (missing ${c.missing.length > 40 ? `${[...c.missing].slice(0, 40).join('')}…` : c.missing})` : ''}`),
    ];
    return { text: lines.join('\n'), data: { font: font.name, glyphs: font.glyphCount, unitsPerEm: font.unitsPerEm, sampleMissing: missing, coverage, svg } };
  },
};

// ------------------------------------------------------------------ WOFF and WOFF2 to TTF, and back

export interface Unpacked { bytes: Uint8Array; tables: number; cff: boolean }

/** The sfnt a WOFF 1.0 file wraps: each table inflated (when stored compressed) and laid out again in tag order. */
export function unpackWoff(file: FileData): Unpacked {
  const bytes = file.bytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 44) throw new ToolError(`${file.name} is too short to be a WOFF font`);
  const flavor = view.getUint32(4);
  const count = view.getUint16(12);
  const tables: { tag: string; checksum: number; data: Uint8Array }[] = [];
  for (let i = 0; i < count; i++) {
    const at = 44 + i * 20;
    if (at + 20 > bytes.length) throw new ToolError(`${file.name} is cut short: its table directory runs past the end`);
    const tag = String.fromCharCode(...bytes.subarray(at, at + 4));
    const [offset, packed, length, checksum] = [view.getUint32(at + 4), view.getUint32(at + 8), view.getUint32(at + 12), view.getUint32(at + 16)];
    if (offset + packed > bytes.length) throw new ToolError(`${file.name} is cut short: table ${tag.trim()} runs past the end`);
    const stored = bytes.subarray(offset, offset + packed);
    let data: Uint8Array;
    try {
      data = packed < length ? unzlibSync(stored, { out: new Uint8Array(length) }) : stored.slice();
    } catch {
      throw new ToolError(`Table ${tag.trim()} of ${file.name} could not be decompressed`);
    }
    if (data.length !== length) throw new ToolError(`Table ${tag.trim()} of ${file.name} decompressed to the wrong length`);
    tables.push({ tag, checksum, data });
  }
  tables.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  const pad = (n: number) => (n + 3) & ~3;
  const headerSize = 12 + 16 * count;
  const total = headerSize + tables.reduce((sum, t) => sum + pad(t.data.length), 0);
  const out = new Uint8Array(total);
  const w = new DataView(out.buffer);
  const entrySelector = Math.floor(Math.log2(count));
  const searchRange = 2 ** entrySelector * 16;
  w.setUint32(0, flavor);
  w.setUint16(4, count);
  w.setUint16(6, searchRange);
  w.setUint16(8, entrySelector);
  w.setUint16(10, count * 16 - searchRange);
  let offset = headerSize;
  tables.forEach((t, i) => {
    const at = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[at + k] = t.tag.charCodeAt(k);
    w.setUint32(at + 4, t.checksum);
    w.setUint32(at + 8, offset);
    w.setUint32(at + 12, t.data.length);
    out.set(t.data, offset);
    offset += pad(t.data.length);
  });
  return { bytes: out, tables: count, cff: flavor === 0x4f54544f };
}

const sfntTables = (bytes: Uint8Array): number => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(4);
const isCff = (bytes: Uint8Array): boolean => bytes[0] === 0x4f && bytes[1] === 0x54 && bytes[2] === 0x54 && bytes[3] === 0x4f;

export const woffToSfnt: Engine = {
  id: 'woff-to-sfnt',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.woff', '.woff2', 'font/woff', 'font/woff2'], description: 'A WOFF or WOFF2 font file. Convert only fonts whose licence allows it.' },
  },
  async run({ input }) {
    const file = input as FileData;
    const bytes = file.bytes;
    const signature = String.fromCharCode(...bytes.subarray(0, 4));
    let unpacked: Unpacked;
    if (signature === 'wOF2') {
      const out = await woff2ToSfnt(bytes, file.name);
      unpacked = { bytes: out, tables: sfntTables(out), cff: isCff(out) };
    } else if (signature === 'wOFF') {
      unpacked = unpackWoff(file);
    } else {
      const version = bytes.length >= 4 ? new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0) : 0;
      if (version === 0x00010000 || version === 0x74727565) throw new ToolError(`${file.name} is already a TrueType font, so there is nothing to unpack; this tool turns .woff and .woff2 files into TTF or OTF`);
      if (version === 0x4f54544f) throw new ToolError(`${file.name} is already an OpenType font, so there is nothing to unpack; this tool turns .woff and .woff2 files into TTF or OTF`);
      if (signature === 'ttcf') throw new ToolError(`${file.name} is a font collection (TTC), not a web font; this tool turns .woff and .woff2 files into TTF or OTF`);
      throw new ToolError(`${file.name} is not a WOFF or WOFF2 web font, or any font file this tool recognises; it unpacks .woff and .woff2 files`);
    }
    const { bytes: out, tables: count, cff } = unpacked;
    const kind = signature === 'wOF2' ? 'WOFF2' : 'WOFF';
    const name = `${file.name.replace(/\.woff2?$/i, '')}.${cff ? 'otf' : 'ttf'}`;
    return {
      text: `${name}: ${count} tables, ${out.length} bytes (${cff ? 'OpenType with CFF outlines' : 'TrueType outlines'}), from ${bytes.length} bytes of ${kind}.`,
      data: { name, from: kind, tables: count, bytes: out.length, outlines: cff ? 'CFF' : 'TrueType' },
      files: [{ name, type: cff ? 'font/otf' : 'font/ttf', bytes: out }],
    };
  },
};

const SFNT_VERSIONS = new Set([0x00010000, 0x4f54544f, 0x74727565]);

export const sfntToWoff2Engine: Engine = {
  id: 'sfnt-to-woff2',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.ttf', '.otf', '.woff', 'font/ttf', 'font/otf', 'font/woff'], description: 'A TTF or OTF font (a WOFF 1.0 file is unpacked first). Convert only fonts whose licence allows it.' },
  },
  async run({ input }) {
    const file = input as FileData;
    if (isWoff2(file.bytes)) throw new ToolError(`${file.name} is already a WOFF2 font`);
    const signature = String.fromCharCode(...file.bytes.subarray(0, 4));
    let source = file.bytes;
    if (signature === 'wOFF') source = unpackWoff(file).bytes;
    else if (signature === 'ttcf') throw new ToolError(`${file.name} is a font collection (.ttc); give one TTF or OTF font`);
    else if (file.bytes.length < 12 || !SFNT_VERSIONS.has(new DataView(file.bytes.buffer, file.bytes.byteOffset, 4).getUint32(0))) {
      throw new ToolError(`${file.name} is not a TrueType or OpenType font (unrecognised signature)`);
    }
    const out = await sfntToWoff2(source, file.name);
    const name = `${file.name.replace(/\.(ttf|otf|woff)$/i, '')}.woff2`;
    const saved = file.bytes.length - out.length;
    const percent = Math.round((saved / file.bytes.length) * 1000) / 10;
    return {
      text: `${name}: ${out.length} bytes, from ${file.bytes.length} bytes of ${signature === 'wOFF' ? 'WOFF' : isCff(source) ? 'OTF' : 'TTF'} (${saved >= 0 ? `${percent}% smaller` : `${-percent}% larger`}).`,
      data: { name, bytes: out.length, from: file.bytes.length, saved, outlines: isCff(source) ? 'CFF' : 'TrueType' },
      files: [{ name, type: 'font/woff2', bytes: out }],
    };
  },
};
