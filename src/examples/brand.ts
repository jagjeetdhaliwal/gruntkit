import { addFixture } from './fixtures.ts';
import type { Examples } from './types.ts';

// Colour values were checked against CSS itself: Chromium's computed style for the named colours
// and for color-mix() in oklab. APCA values match the published reference pairs (#888 on #fff is
// Lc 63.06, black on white 106.04). Font outlines are worked out by hand from the tiny font below.

/**
 * A three-glyph TrueType font built in memory, 1000 units per em, ascender 800, descender -200:
 * "A" (glyph 1) is a 500 x 700 rectangle of on-curve points, advance 600; "B" (glyph 2) is a
 * triangle whose top point is off-curve (one quadratic curve), advance 600. No name table, so tools
 * call it by its file name.
 */
function tinyFontTables(): [string, Uint8Array][] {
  const table = (length: number, fill: (v: DataView) => void) => { const b = new Uint8Array(length); fill(new DataView(b.buffer)); return b; };
  const head = table(54, (v) => { v.setUint32(0, 0x00010000); v.setUint32(12, 0x5f0f3cf5); v.setUint16(18, 1000); v.setInt16(50, 0); });
  const hhea = table(36, (v) => { v.setUint32(0, 0x00010000); v.setInt16(4, 800); v.setInt16(6, -200); v.setUint16(34, 3); });
  const maxp = table(6, (v) => { v.setUint32(0, 0x00005000); v.setUint16(4, 3); });
  const hmtx = table(12, (v) => { v.setUint16(0, 500); v.setUint16(4, 600); v.setUint16(8, 600); });
  const cmap = table(12 + 32, (v) => {
    v.setUint16(2, 1); v.setUint16(4, 3); v.setUint16(6, 1); v.setUint32(8, 12);
    const at = 12;
    v.setUint16(at, 4); v.setUint16(at + 2, 32); v.setUint16(at + 6, 4); v.setUint16(at + 8, 4); v.setUint16(at + 10, 1); v.setUint16(at + 12, 0);
    v.setUint16(at + 14, 0x42); v.setUint16(at + 16, 0xffff); // end codes
    v.setUint16(at + 20, 0x41); v.setUint16(at + 22, 0xffff); // start codes
    v.setUint16(at + 24, (1 - 0x41) & 0xffff); v.setUint16(at + 26, 1); // deltas
  });
  const glyph = (points: [number, number, boolean][]) => table(10 + 2 + 2 + points.length * 5 + (points.length % 2), (v) => {
    v.setInt16(0, 1); v.setInt16(6, 500); v.setInt16(8, 700); v.setUint16(10, points.length - 1);
    let at = 14;
    for (const [, , on] of points) v.setUint8(at++, on ? 1 : 0);
    let last = 0;
    for (const [x] of points) { v.setInt16(at, x - last); last = x; at += 2; }
    last = 0;
    for (const [, y] of points) { v.setInt16(at, y - last); last = y; at += 2; }
  });
  const a = glyph([[0, 0, true], [0, 700, true], [500, 700, true], [500, 0, true]]);
  const b = glyph([[0, 0, true], [250, 700, false], [500, 0, true]]);
  const glyf = new Uint8Array(a.length + b.length);
  glyf.set(a);
  glyf.set(b, a.length);
  const loca = table(8, (v) => { v.setUint16(4, a.length / 2); v.setUint16(6, (a.length + b.length) / 2); });
  return [['cmap', cmap], ['glyf', glyf], ['head', head], ['hhea', hhea], ['hmtx', hmtx], ['loca', loca], ['maxp', maxp]];
}

const checksum = (data: Uint8Array) => {
  const padded = new Uint8Array((data.length + 3) & ~3);
  padded.set(data);
  const v = new DataView(padded.buffer);
  let sum = 0;
  for (let i = 0; i < padded.length; i += 4) sum = (sum + v.getUint32(i)) >>> 0;
  return sum;
};

function sfnt(tables: [string, Uint8Array][]): Uint8Array {
  const pad = (n: number) => (n + 3) & ~3;
  let offset = 12 + 16 * tables.length;
  const out = new Uint8Array(offset + tables.reduce((n, [, t]) => n + pad(t.length), 0));
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x00010000); v.setUint16(4, tables.length); v.setUint16(6, 64); v.setUint16(8, 2); v.setUint16(10, tables.length * 16 - 64);
  tables.forEach(([tag, data], i) => {
    const at = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[at + k] = tag.charCodeAt(k);
    v.setUint32(at + 4, checksum(data)); v.setUint32(at + 8, offset); v.setUint32(at + 12, data.length);
    out.set(data, offset);
    offset += pad(data.length);
  });
  return out;
}

function woff(tables: [string, Uint8Array][]): Uint8Array {
  const pad = (n: number) => (n + 3) & ~3;
  let offset = 44 + 20 * tables.length;
  const out = new Uint8Array(offset + tables.reduce((n, [, t]) => n + pad(t.length), 0));
  const v = new DataView(out.buffer);
  out.set([0x77, 0x4f, 0x46, 0x46]); v.setUint32(4, 0x00010000); v.setUint32(8, out.length); v.setUint16(12, tables.length);
  tables.forEach(([tag, data], i) => {
    const at = 44 + i * 20;
    for (let k = 0; k < 4; k++) out[at + k] = tag.charCodeAt(k);
    // Stored uncompressed (compressed length equals the original), which WOFF allows.
    v.setUint32(at + 4, offset); v.setUint32(at + 8, data.length); v.setUint32(at + 12, data.length); v.setUint32(at + 16, checksum(data));
    out.set(data, offset);
    offset += pad(data.length);
  });
  return out;
}

addFixture('brand-font', async () => ({ name: 'Tiny.ttf', type: 'font/ttf', bytes: sfnt(tinyFontTables()) }));
addFixture('brand-font-woff', async () => ({ name: 'Tiny.woff', type: 'font/woff', bytes: woff(tinyFontTables()) }));
addFixture('brand-woff2', async () => ({ name: 'Web.woff2', type: 'font/woff2', bytes: new TextEncoder().encode('wOF2\0\x01\0\0 not a real font body') }));
// Tiny.ttf above packed by wawoff2 2.0.1 (Google's woff2 encoder): 180 bytes, Brotli with the glyf
// and loca tables transformed. Kept as bytes so the examples do not depend on the encoder.
const TINY_WOFF2 = 'd09GMgABAAAAAAC0AAcAAAAAAVAAAAB0AAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACwKMEILCAABNgIkAwwEBhvZAMieB3bDxw3DmsCmTnwgEgvx/D83vK//K6iBR7oBDQcbEBX5dMeTYI2Aw+Ok/wHqgecD0BdswAFLEHHAK+gVQDwgogSrtqG14EHcMQFQYMKAGQugAZGujLfO9+M4D6792oEA//eto36CoTbaysnwop4p';
addFixture('brand-font-woff2', async () => ({ name: 'Tiny.woff2', type: 'font/woff2', bytes: Uint8Array.from(atob(TINY_WOFF2), (c) => c.charCodeAt(0)) }));

// A five-glyph OpenType font with CFF outlines, made with fontTools 4.62.1 FontBuilder: .notdef, space,
// "A" (a rectangle), "B" (one cubic curve) and "C" (two cubic curves), 1000 units per em, named Sample.
const SAMPLE_OTF = 'T1RUTwAJAIAAAwAQQ0ZGIJpT/4wAAAIcAAAAlk9TLzJFAEPdAAABAAAAAGBjbWFwAHYAXAAAAcAAAAA8aGVhZC/OCZwAAACcAAAANmhoZWEFFgHGAAAA1AAAACRobXR4BUYAMgAAArQAAAAQbWF4cAAFUAAAAAD4AAAABm5hbWXvpBKAAAABYAAAAF1wb3N0AAMAAAAAAfwAAAAgAAEAAAABAADTmnxuXw889QADA+gAAAAA52HjAAAAAADnYeMAAAAAAAH0ArwAAAADAAIAAAAAAAAAAQAAAyD/OAAAAlgAAAAyAfQAAQAAAAAAAAAAAAAAAAAAAAMAAFAAAAUAAAADAf4BkAAFAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAA/Pz8/AAAAIABDAyD/OAAAAyAAyAAAAAAAAAAAAAAAAAAAACAAAAAAAAQANgABAAAAAAABAAYAAAABAAAAAAACAAcABgADAAEECQABAAwADQADAAEECQACAA4AGVNhbXBsZVJlZ3VsYXIAUwBhAG0AcABsAGUAUgBlAGcAdQBsAGEAcgAAAAAAAAIAAAADAAAAFAADAAEAAAAUAAQAKAAAAAYABAABAAIAIABD//8AAAAgAEH////h/8EAAQAAAAAAAAADAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAEAQABAQEPU2FtcGxlLVJlZ3VsYXIAAQEBE/gbAouL+Ij5UAXOD4v3KhLVEQABAQEPU2FtcGxlIFJlZ3VsYXIAAAEAAQAAIgIABQEBDRAcKUT4iL0W+VD4JP1QBw73jg747IsW+VD4iP1QBw747IsW+VD4iIv9UBoO+Oz4iO8V+1z7KvvAvffyGvfy98C991z7Kh4OAAAB9AAyAPoAAAJYAAAAAAAA';
addFixture('font-otf', async () => ({ name: 'Sample.otf', type: 'font/otf', bytes: Uint8Array.from(atob(SAMPLE_OTF), (c) => c.charCodeAt(0)) }));

const FONT = { fixture: 'brand-font' };
const HAND = 'worked out by hand';

export const brandExamples: Examples = {
  'color-name-finder': [
    { args: { input: '#6495ed' }, expect: { contains: ['#6495ed is cornflowerblue (#6495ed): an exact CSS named colour.'], data: { name: 'cornflowerblue', matches: [{ name: 'cornflowerblue', distance: 0 }, { name: 'dodgerblue' }, { name: 'steelblue' }] } }, source: 'CSS Color 4 named colour table' },
    { title: 'a near miss', args: { input: 'rgb(255, 99, 72)', count: 1 }, expect: { data: { name: 'tomato', matches: [{ name: 'tomato', hex: '#ff6347', distance: 0.1 }] } }, source: 'tomato is #ff6347, one step of blue away' },
    { title: 'count out of range', args: { input: '#000', count: 0 }, expect: { error: 'count must be' } },
  ],
  'css-color-names': [
    { args: { search: 'slateblue' }, expect: { text: 'darkslateblue   #483d8b rgb(72,61,139)\nmediumslateblue #7b68ee rgb(123,104,238)\nslateblue       #6a5acd rgb(106,90,205)' }, source: 'CSS Color 4, section 6.1' },
    { title: 'by hex', args: { search: '#ff00ff' }, expect: { data: { count: 2, colors: [{ name: 'fuchsia' }, { name: 'magenta' }] } }, source: 'CSS Color 4: fuchsia and magenta are both #ff00ff' },
    { title: 'all of them', args: {}, expect: { data: { count: 148 } }, source: 'CSS Color 4 lists 148 named colours' },
  ],
  'color-mixer': [
    { args: { input: '#ff0000', with: '#0000ff', space: 'srgb' }, expect: { contains: ['#800080  (50% #ff0000 + 50% #0000ff in srgb)', 'CSS: color-mix(in srgb, #ff0000, #0000ff 50%)'] }, source: '(255 + 0) / 2 = 127.5, rounded to 128 = 0x80' },
    { title: 'in OKLab, with steps', args: { input: 'red', with: 'blue', steps: 3 }, expect: { data: { mixed: '#8c53a2', steps: ['#ff0000', '#8c53a2', '#0000ff'] } }, source: 'Chromium: color-mix(in oklab, red, blue) computes to rgb(140, 83, 162)' },
    { title: 'amount out of range', args: { input: 'red', with: 'blue', amount: 120 }, expect: { error: 'amount must be' } },
  ],
  'tailwind-palette': [
    {
      args: { input: '#3b82f6' },
      expect: { data: { anchor: 500, colors: [{ step: 50 }, { step: 100 }, { step: 200 }, { step: 300 }, { step: 400 }, { step: 500, hex: '#3b82f6' }, { step: 600 }, { step: 700 }, { step: 800 }, { step: 900 }, { step: 950 }] }, contains: ['500  #3b82f6  (your colour)'] },
    },
    { title: 'as a Tailwind theme, anchored at 600', args: { input: '#16a34a', name: 'leaf', anchor: '600', format: 'tailwind' }, expect: { contains: ['@theme {', '  --color-leaf-600: #16a34a;', '  --color-leaf-950: '] } },
    { title: 'a bad name', args: { input: '#000', name: '1st' }, expect: { error: 'name must start with a letter' } },
  ],
  'accessible-palette': [
    {
      args: { input: '#1e3a8a, #f59e0b, #f8fafc' },
      expect: { text: '7 text-on-background pairs reach 4.5:1 (AA) from 3 colours plus black and white text.\n\n#000000 on #f8fafc  20.07:1\n#ffffff on #1e3a8a  10.36:1\n#f8fafc on #1e3a8a  9.90:1\n#1e3a8a on #f8fafc  9.90:1\n#000000 on #f59e0b  9.78:1\n#f59e0b on #1e3a8a  4.82:1\n#1e3a8a on #f59e0b  4.82:1' },
      source: 'WCAG 2 relative luminance, checked with contrast-checker',
    },
    { title: 'AAA without black and white', args: { input: '#1e3a8a\n#f8fafc', level: 'aaa', blackWhite: false }, expect: { data: { count: 2, pairs: [{ ratio: 9.9 }, { ratio: 9.9 }] } } },
  ],
  'svg-wave-generator': [
    {
      title: 'one regular crest',
      args: { width: 400, height: 100, waves: 1, amplitude: 40 },
      expect: { text: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100" width="400" height="100" preserveAspectRatio="none"><title>Wave</title><path d="M0 30C100 30 100 70 200 70C300 70 300 30 400 30C500 30 500 70 600 70V100H0Z" fill="#3b82f6"/></svg>' },
      source: `${HAND}: middle 50, swing 20; points every 200 px; control points halfway along each step`,
    },
    { title: 'seeded waves repeat', args: { seed: 'sea', layers: 2 }, expect: { matches: '^<svg[^]*fill-opacity="0.7"[^]*</svg>$' } },
    { title: 'too many crests', args: { waves: 50 }, expect: { error: 'waves must be' } },
  ],
  'svg-shape-divider': [
    { args: { shape: 'triangle', position: 'top', color: '#0f172a' }, expect: { contains: ['<path d="M0 0H1200L600 120Z" fill="#0f172a"/>', '.divider--top { top: 0; }', 'height: 80px;'] }, source: HAND },
    { title: 'at the bottom the shape is flipped', args: { shape: 'tilt', height: 60 }, expect: { contains: ['<path transform="translate(0 120) scale(1 -1)" d="M0 0H1200V120Z" fill="#ffffff"/>', 'height: 60px;'] } },
  ],
  'squircle-generator': [
    { args: { size: 100, exponent: 4, points: 32 }, expect: { matches: '^<svg[^>]*viewBox="0 0 100 100"[^]*<path d="M100 50L99\\.52 72\\.08 98\\.06 80\\.93 ', data: { size: 100, exponent: 4 } }, source: 'x = 50 + 50 cos(t)^(1/2) at t = 11.25°: cos = 0.98079, root 0.99036, x = 99.52; y = 50 + 50 sin(t)^(1/2) = 50 + 50 x 0.44168 = 72.08' },
    { title: 'points must divide by 4', args: { points: 34 }, expect: { error: 'multiple of 4' } },
  ],
  'monogram-maker': [
    { args: { input: 'Ada Byron Lovelace', style: 'classic' }, expect: { data: { letters: 'ALB' }, contains: ['>A</text>', '>L</text>', '>B</text>'] }, source: 'first, LAST, middle' },
    { title: 'two letters in a square', args: { input: 'jd', shape: 'square', size: 200 }, expect: { contains: ['<rect x="0" y="0" width="200" height="200" fill="#1e293b"/>', '>JD</text>'] } },
    { title: 'nothing to draw', args: { input: '  ' }, expect: { error: 'Give a name' } },
  ],
  'icon-finder': [
    { args: { input: 'arrow right', count: 2 }, expect: { data: { icons: [{ name: 'arrow-right', svg: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>' }, {}] }, contains: ['Lucide (lucide.dev), ISC licence'] }, source: 'lucide-static 1.90.0 icons/arrow-right.svg' },
    { title: 'by meaning, coloured', args: { input: 'home', count: 1, color: '#2563eb', size: 32 }, expect: { data: { icons: [{ name: 'home' }] }, contains: ['width="32"', 'stroke="#2563eb"'] }, source: 'lucide-static 1.90.0 icons/home.svg' },
    { title: 'no match', args: { input: 'qqqzzz' }, expect: { data: { total: 0 } } },
  ],
  'text-to-svg': [
    {
      args: { input: 'AB', font: FONT, size: 100 },
      expect: { text: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 100" width="120" height="100"><title>AB</title><path d="M0 80L0 10L50 10L50 80ZM60 80Q85 10 110 80Z" fill="#000000"/></svg>' },
      source: `${HAND}: 0.1 px per unit, baseline at 800 x 0.1 = 80; B starts at A's advance, 60`,
    },
    { title: 'the same font as WOFF, centred, with a missing letter', args: { input: 'A\nAC', font: { fixture: 'brand-font-woff' }, size: 10, align: 'center' }, expect: { data: { width: 11, height: 20, missing: ['C'], path: 'M2.5 8L2.5 1L7.5 1L7.5 8ZM0 18L0 11L5 11L5 18Z' }, contains: ['Not in the font'] }, source: `${HAND}: line 2 is A (6 px) and the missing-glyph advance (5 px), so line 1 sits 2.5 px in` },
    { title: 'the same font as WOFF2', args: { input: 'AB', font: { fixture: 'brand-font-woff2' }, size: 100 }, expect: { data: { font: 'Tiny.woff2', width: 120, height: 100, path: 'M0 80L0 10L50 10L50 80ZM60 80Q85 10 110 80Z' } }, source: 'the outlines rebuilt from WOFF2 match those of Tiny.ttf' },
    { title: 'not a font', args: { input: 'A', font: { fixture: 'txt' } }, expect: { error: 'not' } },
  ],
  'font-tester': [
    { args: { font: FONT, input: 'ABBA', sizes: '10, 20' }, expect: { contains: ['Tiny.ttf: 3 glyphs, 1000 units per em.', 'Every character of the sample is in the font.', 'Basic Latin letters and digits: 2/62'], data: { glyphs: 3 } } },
    { title: 'a WOFF2 font', args: { font: { fixture: 'brand-font-woff2' }, input: 'ABC', sizes: '12' }, expect: { contains: ['Tiny.woff2: 3 glyphs, 1000 units per em.', 'The sample uses characters the font lacks: C'], data: { glyphs: 3, sampleMissing: ['C'] } } },
    { title: 'bad sizes', args: { font: FONT, sizes: '2' }, expect: { error: 'sizes must be' } },
  ],
  'woff-to-ttf': [
    { args: { input: { fixture: 'brand-font-woff' } }, expect: { text: 'Tiny.ttf: 7 tables, 352 bytes (TrueType outlines), from 412 bytes of WOFF.', files: { count: 1, type: 'font/ttf' } }, source: '12 + 7 x 16 = 124 bytes of header, then tables padded to 4 bytes: 44 + 64 + 56 + 36 + 12 + 8 + 8 = 228; the WOFF has a 44 + 7 x 20 = 184-byte header' },
    { title: 'a WOFF2 font, unpacked with Google\'s decoder', args: { input: { fixture: 'brand-font-woff2' } }, expect: { text: 'Tiny.ttf: 7 tables, 336 bytes (TrueType outlines), from 180 bytes of WOFF2.', data: { from: 'WOFF2', outlines: 'TrueType' }, files: { count: 1, type: 'font/ttf' } }, source: 'wawoff2 2.0.1; 16 bytes fewer than Tiny.ttf because the decoder rebuilds glyf (48 bytes against 64) with the compact point encoding' },
    { title: 'a broken WOFF2 file', args: { input: { fixture: 'brand-woff2' } }, expect: { error: 'too short to be a WOFF2 font' } },
    { title: 'a TTF is already unpacked', args: { input: FONT }, expect: { error: 'Tiny.ttf is already a TrueType font, so there is nothing to unpack' } },
  ],
  'ttf-to-woff2': [
    { args: { input: FONT }, expect: { text: 'Tiny.woff2: 180 bytes, from 352 bytes of TTF (48.9% smaller).', data: { bytes: 180, saved: 172 }, files: { count: 1, type: 'font/woff2' } }, source: 'wawoff2 2.0.1 (Google woff2 encoder); 172 / 352 = 48.86%' },
    { title: 'a WOFF is unpacked, then packed as WOFF2', args: { input: { fixture: 'brand-font-woff' } }, expect: { text: 'Tiny.woff2: 180 bytes, from 412 bytes of WOFF (56.3% smaller).', files: { count: 1, type: 'font/woff2' } }, source: 'the same tables as Tiny.ttf, so the same 180 bytes; 232 / 412 = 56.31%' },
    { title: 'already WOFF2', args: { input: { fixture: 'brand-font-woff2' } }, expect: { error: 'already a WOFF2 font' } },
    { title: 'not a font', args: { input: { fixture: 'txt' } }, expect: { error: 'not a TrueType or OpenType font' } },
  ],
  'otf-to-ttf': [
    { args: { input: { fixture: 'font-otf' } }, expect: { text: 'Sample.ttf: 756 bytes, 5 glyphs with TrueType (quadratic) outlines, each curve within 1 font unit of the original, from 708 bytes of OTF.', data: { glyphs: 5, outlines: 'TrueType' }, files: { count: 1, type: 'font/ttf' } }, source: 'fontTools 4.62.1 under CPython 3.12 gives the same 756 bytes (SHA-256 fa73f1d9…); B becomes 8 quadratic segments' },
    { title: 'straight to WOFF2', args: { input: { fixture: 'font-otf' }, format: 'woff2' }, expect: { matches: '^Sample\\.woff2: \\d+ bytes, 5 glyphs', files: { count: 1, type: 'font/woff2' } } },
    { title: 'already TrueType', args: { input: FONT }, expect: { error: 'already has TrueType outlines' } },
    { title: 'an error too large', args: { input: { fixture: 'font-otf' }, maxError: 50 }, expect: { error: 'maxError must be between' } },
  ],
  'font-subsetter': [
    { args: { input: FONT, text: 'AAA' }, expect: { text: 'Tiny-subset.woff2: 168 bytes, from 352 bytes of TTF (52.3% smaller).\nGlyphs: 2 of 3; characters kept: 1 of 1.', files: { count: 1, type: 'font/woff2' } }, source: 'harfbuzzjs 1.6.4 (hb-subset); .notdef is always kept, so A brings 2 glyphs' },
    { title: 'a CFF font kept as OTF, with a range', args: { input: { fixture: 'font-otf' }, unicodes: 'U+0041-0042', format: 'ttf' }, expect: { text: 'Sample-subset.otf: 636 bytes, from 708 bytes of OTF (10.2% smaller).\nGlyphs: 3 of 5; characters kept: 2 of 2.', data: { outlines: 'CFF' }, files: { count: 1, type: 'font/otf' } }, source: 'fontTools 4.62.1 reads the subset back: glyphs .notdef, A, B, with B\'s cubic curve unchanged' },
    { title: 'characters the font lacks', args: { input: FONT, text: 'ABC€', format: 'ttf' }, expect: { text: 'Tiny-subset.ttf: 352 bytes, from 352 bytes of TTF (0% smaller).\nGlyphs: 3 of 3; characters kept: 2 of 4.\nNot in the font: U+0043, U+20AC', data: { missing: ['U+0043', 'U+20AC'] }, files: { count: 1, type: 'font/ttf' } } },
    { title: 'a WOFF2 font, keeping ASCII', args: { input: { fixture: 'brand-font-woff2' }, unicodes: 'ascii' }, expect: { contains: ['Tiny-subset.woff2: 176 bytes, from 180 bytes of WOFF2', 'Glyphs: 3 of 3; characters kept: 2 of 95.'], data: { glyphs: 3, characters: 2 } } },
    { title: 'none of the characters', args: { input: FONT, text: 'xyz' }, expect: { error: 'has none of the 3 characters' } },
    { title: 'a bad range', args: { input: FONT, unicodes: 'U+0041-0030' }, expect: { error: 'runs backwards' } },
  ],
  'screen-size-reference': [
    { args: { search: 'iPhone 16 Pro' }, expect: { contains: ['iPhone 16 Pro, 17, 17 Pro: 402x874 CSS px, 3x (1206x2622 pixels), tailwind base (below sm)', 'iPhone 16 Pro Max, 17 Pro Max: 440x956 CSS px, 3x (1320x2868 pixels)'] }, source: 'Apple specifications; Playwright device list' },
    { title: 'tablets against Bootstrap', args: { kind: 'tablet', breakpoints: 'bootstrap', search: 'ipad pro' }, expect: { data: { count: 4, devices: [{ width: 834, height: 1194, breakpoint: 'md' }, { width: 834, height: 1210, breakpoint: 'md' }, { width: 1024, breakpoint: 'lg' }, { width: 1032, height: 1376, breakpoint: 'lg' }] } }, source: 'Apple specifications: 2024 iPad Pro 11" is 1668x2420 and 13" is 2064x2752 pixels at 2x' },
  ],
  'certificate-maker': [
    { args: { recipients: 'Grace Hopper\nAlan Turing', reason: 'for finishing the beginners\' pottery course', issuer: 'Riverside Pottery Club', date: '11 December 2026', signers: 'Sam Lee, Instructor' }, expect: { files: { count: 1, pdfPages: 2, pdfText: ['CERTIFICATE OF COMPLETION', 'Grace Hopper', 'Alan Turing', 'Riverside Pottery Club', 'Instructor'] } } },
    { title: 'a character the PDF fonts lack', args: { recipients: 'Zoë 王' }, expect: { error: 'cannot draw' } },
  ],
  'flyer-maker': [
    { args: { headline: 'Summer Street Party', when: 'Saturday 12 July, 2-8 pm', where: 'Elm Road', action: 'Free entry' }, expect: { contains: ['summer-street-party.pdf: one A4 page'], files: { count: 1, pdfPages: 1, pdfText: ['SUMMER', 'Elm Road', 'Free entry'] } } },
    { title: 'no headline', args: { headline: ' ' }, expect: { error: 'Give a headline' } },
  ],
  't-shirt-mockup': [
    { args: { text: 'HELLO', color: '#1e3a8a' }, expect: { contains: ['tshirt mockup in #1e3a8a'], data: { area: { x: 201, y: 163, width: 198, height: 234 } }, files: { count: 1, type: 'image/svg+xml', contains: ['>HELLO</text>', 'fill="#f9fafb"'] } }, source: `${HAND}: print area 220 x 260 at 90%` },
    { title: 'a design on a tote bag', args: { design: { fixture: 'svg' }, product: 'tote' }, expect: { files: { count: 1, contains: ['<image href="data:image/svg+xml;base64,'] } } },
    { title: 'nothing to print', args: {}, expect: { error: 'Give a design image or some text' } },
  ],
  'business-card-maker': [
    { args: { name: 'Ada Lovelace', title: 'Analyst', company: 'Engine Works', email: 'ada@example.com', back: 'Engine Works' }, expect: { contains: ['10 cards of 85 x 55 mm on A4, fronts on page 1 and backs on page 2'], files: { count: 1, pdfPages: 2, pdfText: ['Ada Lovelace', 'Analyst', 'ada@example.com', 'Engine Works'] } } },
    { title: 'US size on Letter', args: { name: 'Ada Lovelace', size: 'us', paper: 'letter' }, expect: { contains: ['3.5 x 2 in on US Letter'], files: { pdfPages: 1 } } },
  ],
  'aria-reference': [
    { args: { input: 'tab' }, expect: { contains: ['tab (widget)\n  The label of a tab panel; selecting it shows the panel.\n  No native HTML element; use the role.\n  Must sit inside: tablist'], data: { roles: [{ role: 'tab' }, { role: 'tabpanel' }, { role: 'tablist' }] } }, source: 'WAI-ARIA 1.2' },
    { title: 'by HTML element', args: { input: '<nav>' }, expect: { data: { roles: [{ role: 'navigation', html: '<nav>' }] } } },
    { title: 'required states', args: { input: 'checkbox' }, expect: { contains: ['Required: aria-checked', 'Native HTML: <input type="checkbox">'] } },
    { title: 'unknown', args: { input: 'spaceship' }, expect: { error: 'No ARIA role matches' } },
  ],
};
