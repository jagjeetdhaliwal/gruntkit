import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nodePlatform } from '../src/node/platform.ts';
import { newRaster, type Raster } from '../src/engines/images/pixels.ts';
import { decodeNetpbm, decodeTga, encodeBmp, encodeTga } from '../src/engines/images/legacy.ts';
import { decodeGif, decodePngAnimation, encodeApng, encodeGifAnimation, type Frame } from '../src/engines/images/animation.ts';
import { exifDate, parseShift } from '../src/engines/images/exif-edit.ts';
import { parsePrintSize } from '../src/engines/images/print.ts';
import { parsePath, parseTransform, parseXml } from '../src/engines/images/svg-pdf.ts';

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
