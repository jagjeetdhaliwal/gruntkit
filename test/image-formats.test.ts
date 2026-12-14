import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nodePlatform } from '../src/node/platform.ts';
import { newRaster, type Raster } from '../src/engines/images/pixels.ts';
import { decodeNetpbm, decodeTga, encodeBmp, encodeTga } from '../src/engines/images/legacy.ts';
import { decodeGif, decodePngAnimation, encodeApng, encodeGifAnimation, setGifDelays, type Frame } from '../src/engines/images/animation.ts';
import { carryRound, imageExport } from '../src/engines/images/convert-formats.ts';
import { exifDate, parseShift } from '../src/engines/images/exif-edit.ts';
import { parsePrintSize } from '../src/engines/images/print.ts';
import { parsePath, parseTransform, parseXml } from '../src/engines/images/svg-pdf.ts';
import { decodeExr } from '../src/engines/images/exr.ts';
import { describeKind, inspect } from '../src/engines/images/formats.ts';
import { readPsd } from '../src/engines/images/psd.ts';

const graphics = (await nodePlatform()).graphics!;

/** 3 x 2: opaque red, half-transparent green, clear; then blue, white, black. */
function sample(): Raster {
  const raster = newRaster(3, 2);
  raster.data.set([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 0, 0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
  return raster;
}

test('TGA round-trips raw and run-length encoded, alpha included', () => {
  for (const rle of [false, true]) {
    const back = decodeTga(encodeTga(sample(), rle)).raster;
    assert.deepEqual([back.width, back.height], [3, 2]);
    assert.deepEqual(Array.from(back.data), Array.from(sample().data));
  }
});

test('BMP is 24-bit when opaque and 32-bit with alpha', () => {
  const opaque = newRaster(2, 2);
  opaque.data.fill(255);
  const plain = encodeBmp(opaque, 'auto');
  assert.equal(plain.bits, 24);
  assert.equal(plain.bytes.length, 54 + 2 * 8); // rows of 6 bytes padded to 8
  assert.equal(encodeBmp(sample(), 'auto').bits, 32);
});

test('Netpbm reads plain PBM and 16-bit PGM', () => {
  const pbm = decodeNetpbm(new TextEncoder().encode('P1\n# comment\n2 1\n1 0\n')).raster;
  assert.deepEqual(Array.from(pbm.data), [0, 0, 0, 255, 255, 255, 255, 255]);
  const pgm = decodeNetpbm(Uint8Array.from([...new TextEncoder().encode('P5 1 1 65535\n'), 0x80, 0x00])).raster;
  assert.equal(pgm.data[0], 128); // round(32768 x 255 / 65535)
});

const frames = (): Frame[] => [[255, 0, 0, 255], [0, 0, 255, 255]].map((rgba, n) => {
  const raster = newRaster(4, 4);
  for (let i = 0; i < raster.data.length; i += 4) raster.data.set(rgba, i);
  return { raster, delay: (n + 1) * 100 };
});

test('GIF animations keep their frames, delays and loop count', () => {
  const gif = decodeGif(encodeGifAnimation(4, 4, frames(), 3).bytes);
  assert.equal(gif.frames.length, 2);
  assert.deepEqual(gif.frames.map((f) => f.delay), [100, 200]);
  assert.equal(gif.loops, 3);
  assert.deepEqual(Array.from(gif.frames[1]!.raster.data.slice(0, 4)), [0, 0, 255, 255]);
});

test('APNG round-trips through the platform decoder', async () => {
  const apng = await decodePngAnimation(encodeApng(4, 4, frames(), 0), graphics);
  assert.equal(apng.format, 'apng');
  assert.deepEqual(apng.frames.map((f) => f.delay), [100, 200]);
  assert.deepEqual(Array.from(apng.frames[1]!.raster.data.slice(0, 4)), [0, 0, 255, 255]);
});

test('EXIF dates and shifts', () => {
  assert.equal(exifDate('2024-05-17 10:00', 'date'), '2024:05:17 10:00:00');
  assert.equal(parseShift('+1h'), 3600);
  assert.equal(parseShift('-2d 3h'), -(2 * 86400 + 3 * 3600));
});

test('print sizes', () => {
  // In points: 4 x 6 in, and 35 x 45 mm.
  assert.deepEqual(parsePrintSize('4x6in'), [288, 432]);
  assert.deepEqual(parsePrintSize('passport').map((v) => Math.round(v * 100) / 100), [99.21, 127.56]);
  // Without a unit, photo sizes are inches; larger bare numbers need a unit.
  assert.deepEqual(parsePrintSize('4x6'), [288, 432]);
  assert.deepEqual(parsePrintSize('8 x 10'), [576, 720]);
  assert.throws(() => parsePrintSize('20x30'), /Say which unit/);
});

test('delays are rounded with the error carried, so the total stays right', () => {
  assert.deepEqual(carryRound(Array(6).fill(1000 / 15), 10), [70, 60, 70, 70, 60, 70]);
  assert.deepEqual(carryRound(Array(6).fill(100 / 3), 10, 20), [30, 40, 30, 30, 40, 30]);
  // A frame under the minimum is lengthened and the next ones make up for it.
  assert.deepEqual(carryRound([5, 30, 30], 10, 20), [20, 20, 30]);
});

test('GIF delays are rewritten in place, every other byte kept', () => {
  const bytes = encodeGifAnimation(4, 4, frames(), 0).bytes;
  const patched = setGifDelays(bytes, [3, 7])!;
  assert.deepEqual(decodeGif(patched).frames.map((f) => f.delay), [30, 70]);
  assert.equal(patched.length, bytes.length);
  assert.equal(patched.filter((b, i) => b !== bytes[i]).length, 2);
  assert.equal(setGifDelays(bytes, [3]), undefined);
});

test('wrong files are named by what they are', () => {
  assert.equal(describeKind(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), 'a JPEG image');
  assert.equal(describeKind(new TextEncoder().encode('%PDF-1.7')), 'a PDF document');
  assert.equal(describeKind(new TextEncoder().encode('just some notes\n')), 'a text file');
  assert.equal(describeKind(Uint8Array.from([0, 1, 2, 3, 0xfe])), undefined);
});

test('a TGA result says browsers cannot preview it', async () => {
  const png = await graphics.encode(graphics.create(2, 2), 'png');
  const result = await imageExport.run({ input: { name: 'a.png', type: 'image/png', bytes: png }, format: 'tga', bits: 'auto', rle: false }, { graphics });
  assert.match(result.note ?? '', /cannot display TGA/);
});

test('SVG paths, arcs and transforms', () => {
  const path = parsePath('M10 10 h20 v20 z');
  assert.deepEqual(path, [['M', 10, 10], ['L', 30, 10], ['L', 30, 30], ['Z']]);
  // A half circle becomes two quarter-circle cubics ending on the end point.
  const arc = parsePath('M0 0 A10 10 0 0 1 20 0');
  assert.equal(arc.length, 3);
  assert.deepEqual(arc[2]!.slice(5), [20, 0]);
  // Arc flags written without separators.
  assert.equal(parsePath('M0 0a10 10 0 0120 0').length, 3);
  assert.deepEqual(parseTransform('translate(5 6) scale(2)'), [2, 0, 0, 2, 5, 6]);
  const root = parseXml('<?xml version="1.0"?><svg a="1 &amp; 2"><g><rect/></g></svg>');
  assert.equal(root.children[0]!.attrs.a, '1 & 2');
  assert.equal(root.children[0]!.children[0]!.children[0]!.name, 'rect');
});

/** A scan-line OpenEXR file, uncompressed, with float R, G and B channels, one row of the given grey values. */
function exrRow(values: number[]): Uint8Array {
  const parts: number[] = [];
  const str = (s: string) => { for (const ch of s) parts.push(ch.charCodeAt(0)); parts.push(0); };
  const i32 = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, n, true); parts.push(...b); };
  const attr = (name: string, type: string, body: number[]) => { str(name); str(type); i32(body.length); parts.push(...body); };
  i32(20000630); i32(2);
  const chlist: number[] = [];
  for (const c of ['B', 'G', 'R']) { for (const ch of c) chlist.push(ch.charCodeAt(0)); chlist.push(0, 2, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0); }
  chlist.push(0);
  attr('channels', 'chlist', chlist);
  attr('compression', 'compression', [0]);
  const box = [0, 0, values.length - 1, 0].flatMap((n) => [...new Uint8Array(new Int32Array([n]).buffer)]);
  attr('dataWindow', 'box2i', box);
  attr('displayWindow', 'box2i', box);
  parts.push(0);
  const offset = parts.length + 8;
  parts.push(...new Uint8Array(new BigUint64Array([BigInt(offset)]).buffer));
  const row = new Float32Array([...values, ...values, ...values]);
  i32(0); i32(row.byteLength); parts.push(...new Uint8Array(row.buffer));
  return Uint8Array.from(parts);
}

test('OpenEXR: one scan line, and dark linear values converted to sRGB before 8-bit rounding', () => {
  const image = decodeExr(exrRow([0, 0.001, 0.002, 0.18, 1, 4]))!;
  assert.deepEqual([image.width, image.height], [6, 1]);
  // IEC 61966-2-1: 0.001 -> 3.3, 0.002 -> 6.6, 0.18 -> 117.4; over 1.0 is white.
  assert.deepEqual(Array.from({ length: 6 }, (_, x) => image.data[x * 4]), [0, 3, 7, 118, 255, 255]);
  assert.equal(image.data[3], 255);
  assert.equal(decodeExr(new Uint8Array([1, 2, 3])), undefined);
});

test('HEIC and AVIF sizes come from the primary item\'s ispe property; a cut-off PSD is refused', () => {
  const box = (type: string, body: number[]) => { const n = body.length + 8; return [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255, ...[...type].map((c) => c.charCodeAt(0)), ...body]; };
  const u32 = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  const thumb = box('ispe', [0, 0, 0, 0, ...u32(24), ...u32(16)]);
  const main = box('ispe', [0, 0, 0, 0, ...u32(96), ...u32(64)]);
  // Item 2 (a thumbnail) has property 1; the primary item 1 has property 2.
  const ipma = box('ipma', [0, 0, 0, 0, ...u32(2), 0, 2, 1, 0x81, 0, 1, 1, 0x82]);
  const meta = box('meta', [0, 0, 0, 0, ...box('pitm', [0, 0, 0, 0, 0, 1]), ...box('iprp', [...box('ipco', [...thumb, ...main]), ...ipma])]);
  const heic = Uint8Array.from([...box('ftyp', [...'heic'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'mif1heic'].map((c) => c.charCodeAt(0)))), ...meta]);
  const info = inspect(heic);
  assert.deepEqual([info.format, info.width, info.height], ['heic', 96, 64]);
  const header = Uint8Array.from([...'8BPS'].map((c) => c.charCodeAt(0)).concat([0, 1, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 6, 0, 0, 0, 8, 0, 8, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 155]));
  assert.throws(() => readPsd(header, { layers: false }), /ends early/);
});

test('letter-avatar: one initial is the first name\'s', async () => {
  const { initialsOf } = await import('../src/engines/images/lab.ts');
  assert.equal(initialsOf('Grace Hopper', 1), 'G');
  assert.equal(initialsOf('Grace Brewster Hopper', 2), 'GH');
  assert.equal(initialsOf('Grace Brewster Hopper', 3), 'GBH');
});

test('letter-avatar: an email address gives initials from the part before @', async () => {
  const { initialsOf } = await import('../src/engines/images/lab.ts');
  assert.equal(initialsOf('j.smith@example.com', 2), 'JS');
  assert.equal(initialsOf('ada_lovelace@example.org', 2), 'AL');
  assert.equal(initialsOf('madonna@example.com', 2), 'M');
});
