import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool, ToolError, type FileData, type Surface } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { crc32, orientationTiff, pngChunk, pngChunks, webpChunk, webpChunks } from '../src/engines/images/formats.ts';

const platform = await nodePlatform();
const graphics = platform.graphics!;

type Px = [number, number, number, number?];
const R: Px = [255, 0, 0];
const G: Px = [0, 255, 0];
const B: Px = [0, 0, 255];
const W: Px = [255, 255, 255];
const K: Px = [0, 0, 0];
const grey = (v: number): Px => [v, v, v];

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} exists`);
  return runTool(tool, args, platform);
};

/** A surface from rows of pixels. */
function surfaceOf(rows: Px[][]): Surface {
  const [height, width] = [rows.length, rows[0]!.length];
  const surface = graphics.create(width, height);
  const image = surface.context.createImageData(width, height);
  rows.forEach((row, y) => row.forEach((px, x) => image.data.set([px[0], px[1], px[2], px[3] ?? 255], (y * width + x) * 4)));
  surface.context.putImageData(image, 0, 0);
  return surface;
}
const file = (name: string, bytes: Uint8Array): FileData => ({ name, type: 'application/octet-stream', bytes });
const png = async (rows: Px[][], name = 'in.png') => file(name, await graphics.encode(surfaceOf(rows), 'png'));
const solid = (width: number, height: number, px: Px): Px[][] => Array.from({ length: height }, () => Array.from({ length: width }, () => px));
/** Blocks of colour: each entry of `cells` becomes a size x size square. */
const blocks = (cells: Px[][], size: number): Px[][] => cells.flatMap((row) => Array.from({ length: size }, () => row.flatMap((px) => Array.from({ length: size }, () => px))));

async function decode(bytes: Uint8Array) {
  const surface = await graphics.decode(bytes);
  const { data } = surface.context.getImageData(0, 0, surface.width, surface.height);
  return {
    width: surface.width,
    height: surface.height,
    at: (x: number, y: number) => Array.from(data.subarray((y * surface.width + x) * 4, (y * surface.width + x) * 4 + 4)),
    rgb: (x: number, y: number) => Array.from(data.subarray((y * surface.width + x) * 4, (y * surface.width + x) * 4 + 3)),
    data,
  };
}
/** Run a tool and decode its single output file. */
async function output(id: string, args: Record<string, unknown>) {
  const result = await call(id, args);
  assert.equal(result.files?.length, 1);
  return { ...(await decode(result.files![0]!.bytes)), result, out: result.files![0]!, info: result.data as Record<string, any> };
}
/** Run an effect on rows of pixels and return the resulting rows of [r, g, b]. */
async function effect(id: string, rows: Px[][], args: Record<string, unknown> = {}) {
  const out = await output(id, { input: await png(rows), ...args });
  return rows.map((row, y) => row.map((_, x) => out.rgb(x, y)));
}
const near = (actual: number[], expected: number[], tolerance: number, label = '') => {
  expected.forEach((value, i) => assert.ok(Math.abs(actual[i]! - value) <= tolerance, `${label} got ${actual} expected about ${expected}`));
};
const magic = (bytes: Uint8Array, n = 4) => Array.from(bytes.subarray(0, n));

// ------------------------------------------------------------------ fixtures

/** Build a big-endian TIFF block from IFD descriptions. Values: string (ASCII), number (SHORT), [n, d][] (RATIONAL), {ifd} (pointer). */
type TiffValue = string | number | [number, number][] | { ifd: string };
function tiff(ifds: Record<string, [number, TiffValue][]>): Uint8Array {
  const names = Object.keys(ifds);
  const sizes = names.map((name) => {
    const entries = ifds[name]!;
    const extra = entries.reduce((sum, [, value]) => sum + (typeof value === 'string' ? (value.length + 1 > 4 ? value.length + 1 : 0) : Array.isArray(value) ? value.length * 8 : 0), 0);
    return 2 + entries.length * 12 + 4 + extra;
  });
  const starts: Record<string, number> = {};
  let offset = 8;
  names.forEach((name, i) => { starts[name] = offset; offset += sizes[i]!; });
  const out = new Uint8Array(offset);
  const view = new DataView(out.buffer);
  out.set([0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8]);
  for (const name of names) {
    const entries = ifds[name]!;
    const start = starts[name]!;
    view.setUint16(start, entries.length);
    let dataAt = start + 2 + entries.length * 12 + 4;
    entries.forEach(([tag, value], i) => {
      const at = start + 2 + i * 12;
      view.setUint16(at, tag);
      if (typeof value === 'string') {
        const bytes = [...value].map((ch) => ch.charCodeAt(0)).concat(0);
        view.setUint16(at + 2, 2);
        view.setUint32(at + 4, bytes.length);
        if (bytes.length <= 4) out.set(bytes, at + 8);
        else { view.setUint32(at + 8, dataAt); out.set(bytes, dataAt); dataAt += bytes.length; }
      } else if (typeof value === 'number') {
        view.setUint16(at + 2, 3);
        view.setUint32(at + 4, 1);
        view.setUint16(at + 8, value);
      } else if (Array.isArray(value)) {
        view.setUint16(at + 2, 5);
        view.setUint32(at + 4, value.length);
        view.setUint32(at + 8, dataAt);
        for (const [n, d] of value) { view.setUint32(dataAt, n); view.setUint32(dataAt + 4, d); dataAt += 8; }
      } else {
        view.setUint16(at + 2, 4);
        view.setUint32(at + 4, 1);
        view.setUint32(at + 8, starts[value.ifd]!);
      }
    });
  }
  return out;
}

const cameraTiff = (orientation: number) => tiff({
  ifd0: [[0x010f, 'Gruntcam'], [0x0110, 'Model X1'], [0x0112, orientation], [0x0131, 'gk'], [0x8769, { ifd: 'exif' }], [0x8825, { ifd: 'gps' }]],
  exif: [[0x829a, [[10, 2500]]], [0x829d, [[28, 10]]], [0x8827, 200], [0x9003, '2024:05:01 12:34:56'], [0x920a, [[50, 1]]]],
  gps: [[0x0001, 'N'], [0x0002, [[37, 1], [46, 1], [2964, 100]]], [0x0003, 'W'], [0x0004, [[122, 1], [25, 1], [984, 100]]], [0x0005, 0], [0x0006, [[25, 2]]]],
});

const segment = (marker: number, payload: Uint8Array | number[]) => Uint8Array.from([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload]);
const text = (value: string) => [...value].map((ch) => ch.charCodeAt(0));
/** Insert segments after a JPEG's JFIF header (or right after SOI when it has none), where cameras and editors put them. */
const headerEnd = (jpeg: Uint8Array) => (jpeg[3] === 0xe0 ? 4 + ((jpeg[4]! << 8) | jpeg[5]!) : 2);
const withSegments = (jpeg: Uint8Array, ...segments: Uint8Array[]) => Uint8Array.from([...jpeg.subarray(0, headerEnd(jpeg)), ...segments.flatMap((part) => [...part]), ...jpeg.subarray(headerEnd(jpeg))]);
const exifSegment = (block: Uint8Array) => segment(0xe1, [...text('Exif\0\0'), ...block]);

/** A 32x32 JPEG of four 16x16 quadrants: red, green / blue, white. */
const quadrantJpeg = async () => graphics.encode(surfaceOf(blocks([[R, G], [B, W]], 16)), 'jpeg', 0.95);

// --------------------------------------------------------------------- tests

test('image-convert and presets: formats, names, JPEG background', async () => {
  const input = await png([[R, [0, 0, 0, 0]], [B, W]].map((row) => row.flatMap((px) => Array.from({ length: 8 }, () => px as Px))).flatMap((row) => Array.from({ length: 8 }, () => row)), 'pic.png');
  const jpg = await output('image-to-jpg', { input });
  assert.equal(jpg.out.name, 'pic.jpg');
  assert.equal(jpg.out.type, 'image/jpeg');
  assert.deepEqual(magic(jpg.out.bytes, 3), [0xff, 0xd8, 0xff]);
  assert.deepEqual([jpg.width, jpg.height], [16, 16]);
  near(jpg.rgb(12, 3), [255, 255, 255], 12, 'transparent on white');
  assert.match(jpg.result.text, /Transparent pixels were filled with #ffffff/);
  near((await output('image-to-jpg', { input, background: '#00ff00' })).rgb(12, 3), [0, 255, 0], 40, 'transparent on green');

  const same = await output('image-to-png', { input });
  assert.equal(same.out.name, 'pic-converted.png');
  assert.deepEqual(same.at(2, 2), [255, 0, 0, 255]);
  assert.deepEqual(same.at(12, 2), [0, 0, 0, 0]);

  const webp = await output('image-to-webp', { input });
  assert.equal(webp.out.name, 'pic.webp');
  assert.equal(new TextDecoder().decode(webp.out.bytes.subarray(8, 12)), 'WEBP');
  assert.equal(webp.at(12, 2)[3], 0);
  const avif = await output('image-convert', { input, format: 'avif' });
  assert.equal(new TextDecoder().decode(avif.out.bytes.subarray(4, 12)), 'ftypavif');
  assert.deepEqual([avif.width, avif.height], [16, 16]);
  assert.deepEqual(avif.info.source, { name: 'pic.png', format: 'png', width: 16, height: 16, bytes: input.bytes.length });

  // BMP in: 2x1, blue then red (stored BGR, bottom-up).
  const bmp = new Uint8Array(62);
  const view = new DataView(bmp.buffer);
  bmp.set([0x42, 0x4d]);
  view.setUint32(2, 62, true); view.setUint32(10, 54, true); view.setUint32(14, 40, true); view.setInt32(18, 2, true); view.setInt32(22, 1, true);
  view.setUint16(26, 1, true); view.setUint16(28, 24, true); view.setUint32(34, 8, true);
  bmp[54] = 255; bmp[59] = 255;
  const fromBmp = await output('image-to-png', { input: file('x.bmp', bmp) });
  assert.deepEqual([fromBmp.at(0, 0), fromBmp.at(1, 0)], [[0, 0, 255, 255], [255, 0, 0, 255]]);

  await assert.rejects(call('image-convert', { input }), ToolError);
  await assert.rejects(call('image-to-png', { input: file('notes.txt', new TextEncoder().encode('hello')) }), /cannot be read as an image/);
  await assert.rejects(call('image-to-jpg', { input, quality: 0 }), /quality/);
  await assert.rejects(call('image-to-jpg', { input, background: 'nope' }), ToolError);
});

test('image-resize: dimensions, fit modes, no upscaling', async () => {
  const input = await png(solid(400, 200, [10, 120, 230]), 'wide.png');
  const size = async (args: Record<string, unknown>) => { const out = await output('image-resize', { input, ...args }); return [out.width, out.height]; };
  assert.deepEqual(await size({ width: 100 }), [100, 50]);
  assert.deepEqual(await size({ height: 50 }), [100, 50]);
  assert.deepEqual(await size({ width: 100, height: 100 }), [100, 50]);
  assert.deepEqual(await size({ width: 100, height: 100, fit: 'cover' }), [100, 100]);
  assert.deepEqual(await size({ width: 100, height: 100, fit: 'stretch' }), [100, 100]);
  assert.deepEqual(await size({ percent: 25 }), [100, 50]);
  assert.deepEqual(await size({ width: 333 }), [333, 167]);
  // Never enlarged unless asked.
  assert.deepEqual(await size({ width: 800 }), [400, 200]);
  assert.deepEqual(await size({ width: 800, upscale: true }), [800, 400]);
  assert.deepEqual(await size({ width: 1000, height: 1000 }), [400, 200]);
  assert.deepEqual(await size({ width: 800, height: 800, fit: 'cover' }), [200, 200]);
  assert.deepEqual(await size({ width: 800, height: 200, fit: 'stretch' }), [400, 100]);
  assert.deepEqual(await size({ width: 800, height: 800, fit: 'cover', upscale: true }), [800, 800]);
  const limited = await output('image-resize', { input, width: 800 });
  assert.match(limited.result.text, /Not enlarged/);
  assert.equal(limited.info.limitedBySource, true);

  const small = await output('image-resize', { input, width: 40 });
  assert.equal(small.out.name, 'wide-resized.png');
  assert.deepEqual(small.at(20, 10), [10, 120, 230, 255]);

  // Cover keeps the centre: red | green | blue bands, squared, leaves green.
  const bands = await png(blocks([[R, G, B]], 90), 'bands.png');
  const cover = await output('image-resize', { input: bands, width: 30, height: 30, fit: 'cover' });
  assert.deepEqual([cover.width, cover.height], [30, 30]);
  assert.deepEqual(cover.rgb(15, 15), [0, 255, 0]);
  assert.deepEqual(cover.rgb(3, 15), [0, 255, 0]);
  // Contain keeps everything: the left is still red and the right still blue.
  const contain = await output('image-resize', { input: bands, width: 30, height: 30 });
  assert.deepEqual([contain.width, contain.height], [30, 10]);
  assert.deepEqual([contain.rgb(2, 5), contain.rgb(27, 5)], [[255, 0, 0], [0, 0, 255]]);

  await assert.rejects(call('image-resize', { input }), /width/);
  await assert.rejects(call('image-resize', { input, percent: 200 }), /upscale/);
  await assert.rejects(call('image-resize', { input, percent: 50, width: 10 }), ToolError);
  await assert.rejects(call('image-resize', { input, width: 10.5 }), ToolError);
  await assert.rejects(call('image-resize', { input, width: 0 }), ToolError);
});

test('image-compress and image-optimizer: sizes are reported and quality matters', async () => {
  // A deterministic busy picture, so that JPEG quality changes the size.
  const rows: Px[][] = Array.from({ length: 96 }, (_, y) => Array.from({ length: 128 }, (_, x) => [(x * 37 + y * 11) % 256, (x * 5 + y * 71) % 256, (x * y) % 256] as Px));
  const source = await graphics.encode(surfaceOf(rows), 'jpeg', 0.98);
  const input = file('busy.jpg', source);
  const low = await output('image-compress', { input, quality: 30 });
  const high = await output('image-compress', { input, quality: 90 });
  assert.equal(low.out.name, 'busy-compressed.jpg');
  assert.deepEqual([low.width, low.height], [128, 96]);
  assert.ok(low.out.bytes.length < high.out.bytes.length);
  assert.ok(low.out.bytes.length < source.length);
  assert.equal(low.info.bytes, low.out.bytes.length);
  assert.equal(low.info.source.bytes, source.length);
  assert.equal(low.info.savedBytes, source.length - low.out.bytes.length);
  assert.equal(low.info.smaller, true);
  assert.match(low.result.text, /[\d.]+ (bytes|kB) \(from busy\.jpg: 128 x 96 JPEG, [\d.]+ (bytes|kB)\)\. [\d.]+% smaller/);

  const limited = await output('image-compress', { input, maxSide: 64 });
  assert.deepEqual([limited.width, limited.height], [64, 48]);
  assert.deepEqual([(await output('image-compress', { input, maxSide: 500 })).width], [128]);

  const pngOut = await output('image-compress', { input: await png(rows, 'busy.png') });
  assert.equal(pngOut.out.type, 'image/png');
  // The PNG re-encode is no smaller, so the original file comes back unchanged rather than a bigger copy.
  assert.match(pngOut.result.text, /original file is returned unchanged/);
  assert.equal((pngOut.result.data as any).keptOriginal, true);
  // Resized, the PNG is a new file and the lossless note applies.
  assert.match((await call('image-compress', { input: await png(rows, 'busy.png'), maxSide: 64 })).text, /lossless re-encode/);
  assert.deepEqual(pngOut.rgb(5, 7), rows[7]![5]!.slice(0, 3));

  const optimised = await output('image-optimizer', { input: await png(solid(3000, 30, R), 'banner.png') });
  assert.equal(optimised.out.name, 'banner-compressed.webp');
  assert.deepEqual([optimised.width, optimised.height], [2560, 26]);
  assert.deepEqual(Object.keys(getTool('image-optimizer')!.params), ['input', 'background']);
  await assert.rejects(call('image-compress', { input, maxSide: -1 }), ToolError);
});

test('image-optimizer: the worked example\'s flat PNG is fixed bytes that no lossy WebP of its size can beat', async () => {
  const { fixtures } = await import('../src/examples/fixtures.ts');
  const { FLAT_PNG } = await import('../src/examples/images.ts');
  const flat = await fixtures['images-flat-png']!(platform);
  // Written byte for byte, not by this platform's PNG encoder, so the same file in Node and every browser.
  assert.equal(Buffer.from(flat.bytes).toString('base64'), 'iVBORw0KGgoAAAANSUhEUgAAAoAAAAHgAQMAAAAPH06nAAAAA1BMVEUfb+tlvZUPAAAAPElEQVR42u3AAQ0AAADCIPunNsc3GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEHZfgAAGZJKovAAAAAElFTkSuQmCC');
  const picture = await decode(flat.bytes);
  assert.deepEqual([picture.width, picture.height], [FLAT_PNG.width, FLAT_PNG.height]);
  for (const [x, y] of [[0, 0], [639, 0], [320, 240], [0, 479], [639, 479]] as const) assert.deepEqual(picture.rgb(x, y), [...FLAT_PNG.colour]);
  // The least a VP8 key frame can spend: DC prediction for luma and for chroma in every macroblock, at the
  // probabilities RFC 6386 fixes for key frames (bits 1, 0, 0 at 145, 156 and 163 in 256, then bit 0 at 142 in 256).
  const bitsPerBlock = -Math.log2(1 - 145 / 256) - Math.log2(156 / 256) - Math.log2(163 / 256) - Math.log2(142 / 256);
  const floor = Math.ceil((FLAT_PNG.width / 16) * (FLAT_PNG.height / 16) * bitsPerBlock / 8);
  assert.equal(floor, 514);
  assert.ok(flat.bytes.length < floor, `${flat.bytes.length} bytes of PNG against at least ${floor} of WebP`);
  // This platform's own WebP of the picture is above that floor, as every lossy WebP must be.
  const webp = await graphics.encode(await graphics.decode(flat.bytes), 'webp', 0.8);
  const frame = webpChunks(webp).find((chunk) => chunk.type === 'VP8 ')!;
  assert.ok(frame.dataEnd - frame.dataStart >= floor, `the VP8 frame is ${frame.dataEnd - frame.dataStart} bytes`);
  // So the optimizer hands the PNG back, byte for byte.
  const optimised = await output('image-optimizer', { input: flat });
  assert.deepEqual(optimised.out.bytes, flat.bytes);
  assert.equal(optimised.out.name, 'banner-compressed.png');
  assert.equal(optimised.info.keptOriginal, true);
  assert.match(optimised.result.text, /^banner-compressed\.png: 640 x 480 PNG, 132 bytes \(from banner\.png: 640 x 480 PNG, 132 bytes\)\. As WebP it came out no smaller than the original, so the original PNG is returned unchanged/);
});

test('image-rotate and image-flip move pixels exactly', async () => {
  const input = await png([[R, G], [B, W]]);
  const grid = async (id: string, args: Record<string, unknown>) => {
    const out = await output(id, { input, ...args });
    return Array.from({ length: out.height }, (_, y) => Array.from({ length: out.width }, (_, x) => out.rgb(x, y)));
  };
  const rgb = (rows: Px[][]) => rows.map((row) => row.map((px) => px.slice(0, 3)));
  assert.deepEqual(await grid('image-rotate', {}), rgb([[B, R], [W, G]]));
  assert.deepEqual(await grid('image-rotate', { angle: 180 }), rgb([[W, B], [G, R]]));
  assert.deepEqual(await grid('image-rotate', { angle: 270 }), rgb([[G, W], [R, B]]));
  assert.deepEqual(await grid('image-rotate', { angle: -90 }), rgb([[G, W], [R, B]]));
  assert.deepEqual(await grid('image-rotate', { angle: 360 }), rgb([[R, G], [B, W]]));
  assert.deepEqual(await grid('image-rotate', { angle: 90, flip: 'horizontal' }), rgb([[R, B], [G, W]]));
  assert.deepEqual(await grid('image-flip', {}), rgb([[G, R], [W, B]]));
  assert.deepEqual(await grid('image-flip', { direction: 'vertical' }), rgb([[B, W], [R, G]]));
  assert.deepEqual(await grid('image-flip', { direction: 'both' }), rgb([[W, B], [G, R]]));

  const tall = await output('image-rotate', { input: await png(solid(3, 1, R)) });
  assert.deepEqual([tall.width, tall.height], [1, 3]);
  // 45 degrees: the canvas grows to the rotated bounding box and the corners are transparent.
  const turned = await output('image-rotate', { input: await png(solid(100, 100, R), 'sq.png'), angle: 45 });
  assert.deepEqual([turned.width, turned.height], [142, 142]);
  assert.equal(turned.at(1, 1)[3], 0);
  assert.deepEqual(turned.at(71, 71), [255, 0, 0, 255]);
  assert.equal(turned.out.name, 'sq-rotated.png');
});

test('image-crop: ratio with gravity, and exact rectangles', async () => {
  const input = await png([[R, G, B, W], [K, grey(100), grey(200), grey(50)]]);
  const centre = await output('image-crop', { input, ratio: '1:1' });
  assert.deepEqual([centre.width, centre.height], [2, 2]);
  assert.deepEqual([centre.rgb(0, 0), centre.rgb(1, 1)], [[0, 255, 0], [200, 200, 200]]);
  assert.deepEqual(centre.info.crop, { x: 1, y: 0, width: 2, height: 2 });
  assert.deepEqual((await output('image-crop', { input, ratio: '1:1', gravity: 'left' })).rgb(0, 0), [255, 0, 0]);
  assert.deepEqual((await output('image-crop', { input, ratio: '1/1', gravity: 'bottom-right' })).rgb(1, 1), [50, 50, 50]);
  const strip = await output('image-crop', { input, ratio: '4:1', gravity: 'bottom' });
  assert.deepEqual([strip.width, strip.height, strip.rgb(1, 0)], [4, 1, [100, 100, 100]]);
  const rect = await output('image-crop', { input, x: 2, y: 1, width: 2, height: 1 });
  assert.deepEqual([rect.width, rect.height, rect.rgb(0, 0), rect.rgb(1, 0)], [2, 1, [200, 200, 200], [50, 50, 50]]);
  // 16:9 from 1600x1000 keeps the full width.
  const wide = await output('image-crop', { input: await png(solid(160, 100, R)), ratio: '16:9' });
  assert.deepEqual([wide.width, wide.height], [160, 90]);
  await assert.rejects(call('image-crop', { input }), /ratio/);
  await assert.rejects(call('image-crop', { input, x: 3, width: 2, height: 1 }), /does not fit/);
  await assert.rejects(call('image-crop', { input, ratio: '1:1', width: 2, height: 2 }), ToolError);
  await assert.rejects(call('image-crop', { input, ratio: 'wide' }), /Cannot read ratio/);
  await assert.rejects(call('image-crop', { input, ratio: '0:1' }), ToolError);
});

test('image-border, rounded-corners and circle-crop: exact pixels and coverage', async () => {
  const bordered = await output('image-border', { input: await png([[R, G]]), size: 2, color: '#0000ff' });
  assert.deepEqual([bordered.width, bordered.height], [6, 5]);
  assert.deepEqual([bordered.at(0, 0), bordered.at(1, 2), bordered.at(2, 2), bordered.at(3, 2), bordered.at(4, 2), bordered.at(5, 4)],
    [[0, 0, 255, 255], [0, 0, 255, 255], [255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [0, 0, 255, 255]]);
  await assert.rejects(call('image-border', { input: await png([[R]]), size: 0 }), ToolError);

  // Radius 2 on 4x4: the corner pixel has 6 of its 16 sample points inside the circle, its neighbour 15.
  const rounded = await output('rounded-corners', { input: await png(solid(4, 4, R)), radius: 2 });
  assert.equal(rounded.out.name, 'in-rounded.png');
  assert.deepEqual(Array.from({ length: 4 }, (_, x) => rounded.at(x, 0)[3]), [96, 239, 239, 96]);
  assert.deepEqual(Array.from({ length: 4 }, (_, y) => rounded.at(3, y)[3]), [96, 239, 239, 96]);
  assert.deepEqual(rounded.at(1, 1), [255, 0, 0, 255]);
  // Away from the corners nothing changes.
  const large = await output('rounded-corners', { input: await png(solid(20, 12, R)), radius: 3 });
  assert.deepEqual([large.at(10, 0), large.at(0, 6), large.at(19, 6), large.at(10, 11)].map((px) => px[3]), [255, 255, 255, 255]);
  assert.ok(large.at(0, 0)[3]! < 128 && large.at(19, 11)[3]! < 128);
  assert.deepEqual((await output('rounded-corners', { input: await png(solid(4, 4, R)), radius: 0 })).at(0, 0), [255, 0, 0, 255]);
  assert.ok(!getTool('rounded-corners')!.params.format!.values!.includes('jpeg'));

  // 2x2 circle of radius 1: 13 of 16 sample points of each pixel are inside.
  const dot = await output('circle-crop', { input: await png(solid(2, 2, B)) });
  assert.deepEqual([dot.at(0, 0), dot.at(1, 1)], [[0, 0, 255, 207], [0, 0, 255, 207]]);
  // A wide image is cut to its centred square first.
  const circle = await output('circle-crop', { input: await png(blocks([[R, G, B]], 20), 'p.png') });
  assert.deepEqual([circle.width, circle.height], [20, 20]);
  assert.deepEqual(circle.at(10, 10), [0, 255, 0, 255]);
  assert.equal(circle.at(0, 0)[3], 0);
  assert.equal(circle.at(10, 0)[3], 255);
  assert.equal(circle.out.name, 'p-circle.png');
});

test('effects: point operations give exact values', async () => {
  // Rec. 709 luma: 0.2126, 0.7152, 0.0722.
  assert.deepEqual(await effect('grayscale-image', [[R, G, B, W, [10, 20, 30]]]), [[grey(54), grey(182), grey(18), grey(255), grey(19)]]);
  assert.deepEqual(await effect('sepia-filter', [[grey(100), W, K]]), [[[135, 120, 94], [255, 255, 239], [0, 0, 0]]]);
  assert.deepEqual(await effect('sepia-filter', [[grey(100)]], { amount: 0 }), [[grey(100)]]);
  assert.deepEqual(await effect('sepia-filter', [[grey(100)]], { amount: 50 }), [[[118, 110, 97]]]);
  assert.deepEqual(await effect('invert-image', [[[10, 100, 255], K]]), [[[245, 155, 0], [255, 255, 255]]]);
  assert.deepEqual(await effect('duotone-generator', [[K, W, grey(51)]], { shadow: '#000000', highlight: '#ffffff' }), [[grey(0), grey(255), grey(51)]]);
  assert.deepEqual(await effect('duotone-generator', [[K, W, grey(51)]], { shadow: '#102030', highlight: '#ff8000' }), [[[16, 32, 48], [255, 128, 0], [64, 51, 38]]]);
  assert.deepEqual(await effect('posterize-image', [[[100, 200, 130]]], { levels: 4 }), [[[85, 255, 170]]]);
  assert.deepEqual(await effect('posterize-image', [[[100, 200, 127], [128, 0, 255]]], { levels: 2 }), [[[0, 255, 0], [255, 0, 255]]]);
  assert.deepEqual(await effect('threshold-image', [[grey(127), grey(128), R, G]]), [[grey(0), grey(255), grey(0), grey(255)]]);
  assert.deepEqual(await effect('threshold-image', [[grey(100), grey(99)]], { threshold: 100 }), [[grey(255), grey(0)]]);
  assert.deepEqual(await effect('solarize-image', [[[100, 128, 200]]]), [[[100, 127, 55]]]);
  assert.deepEqual(await effect('solarize-image', [[[100, 128, 200]]], { threshold: 64 }), [[[155, 127, 55]]]);
  // 255 x sqrt(64 / 255) = 127.75.
  assert.deepEqual(await effect('gamma-correction', [[[64, 0, 255]]], { gamma: 2 }), [[[128, 0, 255]]]);
  assert.deepEqual(await effect('gamma-correction', [[[64, 99, 201]]], { gamma: 1 }), [[[64, 99, 201]]]);
  // 255 x (128 / 255)^2 = 64.25.
  assert.deepEqual(await effect('gamma-correction', [[grey(128)]], { gamma: 0.5 }), [[grey(64)]]);
  assert.deepEqual(await effect('brightness-contrast', [[grey(100)]], { brightness: 10 }), [[grey(126)]]);
  assert.deepEqual(await effect('brightness-contrast', [[grey(100)]], { brightness: -100 }), [[grey(0)]]);
  // Contrast 50: F = 259 x 382.5 / (255 x 131.5) = 2.9544.
  assert.deepEqual(await effect('brightness-contrast', [[grey(140), grey(100), grey(128)]], { contrast: 50 }), [[grey(163), grey(45), grey(128)]]);
  assert.deepEqual(await effect('brightness-contrast', [[[1, 77, 250]]]), [[[1, 77, 250]]]);
  assert.deepEqual(await effect('hue-shift', [[R, G]], { hue: 120 }), [[[0, 255, 0], [0, 0, 255]]]);
  assert.deepEqual(await effect('hue-shift', [[R, grey(90)]], { saturation: -100 }), [[grey(128), grey(90)]]);
  assert.deepEqual(await effect('hue-shift', [[[200, 100, 50]]]), [[[200, 100, 50]]]);
  // Lightness 128/255 at full saturation in red.
  assert.deepEqual(await effect('colorize-image', [[grey(128), K, W]], { color: '#ff0000' }), [[[255, 1, 1], [0, 0, 0], [255, 255, 255]]]);
  assert.deepEqual(await effect('colorize-image', [[grey(128)]], { color: '#ff0000', amount: 0 }), [[grey(128)]]);

  await assert.rejects(call('posterize-image', { input: await png([[R]]), levels: 1 }), /levels/);
  // Gamma left out: 1.5, so 255 x (v/255)^(1/1.5) per channel.
  assert.ok((await call('gamma-correction', { input: await png([[R]]) })).files?.length === 1);
  await assert.rejects(call('gamma-correction', { input: await png([[R]]), gamma: 0 }), ToolError);
  await assert.rejects(call('duotone-generator', { input: await png([[R]]), shadow: 'dark' }), ToolError);
  // Alpha is untouched by point operations.
  const translucent = await output('invert-image', { input: await png([[[255, 255, 255, 0], [0, 0, 0, 255]]]) });
  assert.deepEqual([translucent.at(0, 0)[3], translucent.at(1, 0)], [0, [255, 255, 255, 255]]);
});

test('effects: neighbourhood operations', async () => {
  const flat = solid(5, 5, [90, 140, 200]);
  for (const id of ['emboss-image', 'sharpen-image', 'blur-image', 'pixel-art-maker']) assert.deepEqual(await effect(id, flat), flat.map((row) => row.map((px) => px.slice(0, 3))), id);

  // Emboss kernel [-2 -1 0; -1 1 1; 0 1 2]: only the bottom-right neighbour differs (+10), weight 2.
  const embossed = await effect('emboss-image', [[grey(100), grey(100), grey(100)], [grey(100), grey(100), grey(100)], [grey(100), grey(100), grey(110)]]);
  assert.deepEqual(embossed[1]![1], grey(120));
  // Sharpen: centre 60 among 50s -> 60 + (240 - 200) = 100; a neighbour -> 50 + (200 - 210) = 40.
  const spot = solid(5, 5, grey(50));
  spot[2]![2] = grey(60);
  const sharp = await effect('sharpen-image', spot);
  assert.deepEqual([sharp[2]![2], sharp[2]![1], sharp[1]![2], sharp[1]![1], sharp[0]![0]], [grey(100), grey(40), grey(40), grey(50), grey(50)]);
  assert.deepEqual((await effect('sharpen-image', spot, { amount: 50 }))[2]![2], grey(80));
  assert.deepEqual((await effect('sharpen-image', spot, { amount: 0 }))[2]![2], grey(60));

  // Sobel: a ramp of 10, 20, 30 across gives Gx = 80 in the middle; a hard 0 -> 255 edge saturates.
  const ramp = await effect('edge-detection', [[grey(10), grey(20), grey(30)], [grey(10), grey(20), grey(30)], [grey(10), grey(20), grey(30)]]);
  assert.deepEqual(ramp[1]![1], grey(80));
  const edge = await effect('edge-detection', [[K, K, W, W], [K, K, W, W], [K, K, W, W]]);
  assert.deepEqual(edge[1], [grey(0), grey(255), grey(255), grey(0)]);
  assert.deepEqual((await effect('edge-detection', solid(3, 3, grey(77))))[1]![1], grey(0));
  assert.deepEqual((await effect('edge-detection', solid(3, 3, grey(77)), { invert: true }))[1]![1], grey(255));

  // Gaussian, sigma 1: weights e^(-x^2/2) for x = -3..3 sum to 2.50595, so an impulse of 255
  // leaves 255 / 2.50595^2 = 40.6 at the centre and 40.6 x 0.60653 = 24.6 beside it.
  const impulse = solid(7, 7, K);
  impulse[3]![3] = W;
  const blurred = await effect('blur-image', impulse, { radius: 1 });
  assert.deepEqual([blurred[3]![3], blurred[3]![2], blurred[2]![3], blurred[4]![3], blurred[3]![4]], [grey(41), grey(25), grey(25), grey(25), grey(25)]);
  assert.deepEqual(blurred[2]![2], grey(15)); // 40.6 x 0.60653^2 = 14.9
  await assert.rejects(call('blur-image', { input: await png([[R]]), radius: 0 }), /radius/);

  // Pixelate: block means, rounding half up (0, 0, 255, 255 -> 127.5 -> 128).
  const mosaic = await effect('pixel-art-maker', [[K, K, R, R, G], [W, W, R, R, G]], { block: 2 });
  assert.deepEqual(mosaic, [[grey(128), grey(128), [255, 0, 0], [255, 0, 0], [0, 255, 0]], [grey(128), grey(128), [255, 0, 0], [255, 0, 0], [0, 255, 0]]]);

  // Sketch: a flat picture has no lines; a dark pixel on white stays darker than its surroundings.
  assert.deepEqual((await effect('photo-to-sketch', solid(4, 4, grey(120))))[2]![2], grey(255));
  const mark = solid(9, 9, W);
  mark[4]![4] = K;
  const sketch = await effect('photo-to-sketch', mark, { radius: 1 });
  assert.deepEqual([sketch[4]![4], sketch[0]![0]], [grey(0), grey(255)]);

  // Halftone: black fills its cell, white leaves it empty, and a 128 grey 2x2 cell keeps 3 of 16 samples white per pixel.
  assert.deepEqual(await effect('halftone-generator', solid(4, 4, K), { cell: 4 }), solid(4, 4, grey(0)).map((row) => row.map((px) => px.slice(0, 3))));
  assert.deepEqual((await effect('halftone-generator', solid(4, 4, W), { cell: 4 }))[1]![1], grey(255));
  // A dot covers the share of its cell that the cell is dark, so a mid grey stays mid grey on average.
  assert.deepEqual(await effect('halftone-generator', solid(2, 2, grey(128)), { cell: 2 }), [[grey(128), grey(128)], [grey(128), grey(128)]]);

  // Vignette on 2x2: every pixel is half way to the corner, so factor = 1 - 1 x 0.5^2 = 0.75.
  assert.deepEqual(await effect('vignette-effect', solid(2, 2, grey(200)), { amount: 100, start: 0 }), [[grey(150), grey(150)], [grey(150), grey(150)]]);
  const vignette = await effect('vignette-effect', solid(9, 9, grey(200)));
  assert.deepEqual(vignette[4]![4], grey(200));
  assert.ok(vignette[0]![0]![0]! < vignette[2]![2]![0]! && vignette[2]![2]![0]! <= 200);
  assert.deepEqual((await effect('vignette-effect', solid(3, 3, grey(200)), { amount: 0 }))[0]![0], grey(200));
});

test('film-grain: seeded, bounded and monochrome', async () => {
  const flat = solid(16, 16, grey(128));
  const a = await effect('film-grain', flat, { seed: 7 });
  assert.deepEqual(a, await effect('film-grain', flat, { seed: 7 }));
  assert.notDeepEqual(a, await effect('film-grain', flat, { seed: 8 }));
  const values = a.flat();
  assert.ok(values.every(([r, g, b]) => r === g && g === b && Math.abs(r! - 128) <= 26));
  assert.ok(new Set(values.map((px) => px[0])).size > 10);
  assert.deepEqual(await effect('film-grain', flat, { amount: 0 }), flat.map((row) => row.map((px) => px.slice(0, 3))));
  const unseeded = await call('film-grain', { input: await png(flat) });
  const seed = /Grain seed (\d+)/.exec(unseeded.text)?.[1];
  assert.ok(seed);
  assert.deepEqual((await output('film-grain', { input: await png(flat), seed: Number(seed) })).data, (await decode(unseeded.files![0]!.bytes)).data);
});

test('image-effects: a chain equals the single tools applied in order', async () => {
  const input = await png([[[200, 100, 50], [20, 220, 120]]], 'c.png');
  const chained = await output('image-effects', { input, effects: 'grayscale\ninvert\nposterize levels=2' });
  // Luma 120 and 165 -> inverted 135 and 90 -> two levels.
  assert.deepEqual([chained.rgb(0, 0), chained.rgb(1, 0)], [grey(255), grey(0)]);
  assert.equal(chained.out.name, 'c-effects.png');
  assert.deepEqual(chained.info.applied, [{ effect: 'grayscale' }, { effect: 'invert' }, { effect: 'posterize', levels: 2 }]);
  const semicolons = await output('image-effects', { input, effects: 'brightness-contrast brightness=10; solarize threshold=200' });
  assert.deepEqual(semicolons.rgb(0, 0), [29, 126, 76]);
  await assert.rejects(call('image-effects', { input, effects: 'sparkle' }), /Unknown effect "sparkle"; available: grayscale/);
  await assert.rejects(call('image-effects', { input, effects: 'posterize levels' }), /name=value/);
  await assert.rejects(call('image-effects', { input, effects: 'posterize size=3' }), /options: levels/);
  // An option out of range names its effect; greyscale and commas between effects are accepted.
  await assert.rejects(call('image-effects', { input, effects: 'grayscale; vignette amount=150' }), /^.*vignette: "amount" must be/);
  assert.match((await call('image-effects', { input, effects: 'greyscale, sepia' })).text, /Applied grayscale, sepia/);
  await assert.rejects(call('image-effects', { input, effects: ' \n ' }), ToolError);
});

test('EXIF orientation is applied explicitly, for all eight values', async () => {
  const jpeg = await quadrantJpeg();
  // Stored quadrants are R G / B W; this is what each orientation should display as (top-left, top-right, bottom-left, bottom-right).
  const expected: Record<number, Px[]> = {
    1: [R, G, B, W], 2: [G, R, W, B], 3: [W, B, G, R], 4: [B, W, R, G],
    5: [R, B, G, W], 6: [B, R, W, G], 7: [W, G, B, R], 8: [G, W, R, B],
  };
  for (let orientation = 1; orientation <= 8; orientation++) {
    const input = file(`o${orientation}.jpg`, withSegments(jpeg, exifSegment(orientationTiff(orientation))));
    const out = await output('image-to-png', { input });
    [[8, 8], [24, 8], [8, 24], [24, 24]].forEach(([x, y], i) => near(out.rgb(x!, y!), expected[orientation]![i]!.slice(0, 3) as number[], 12, `orientation ${orientation} quadrant ${i}`));
    assert.equal(/EXIF orientation \d was applied/.test(out.result.text), orientation !== 1);
    // The platform's own decoder honours the tag for JPEG: both routes must agree.
    const native = await decode(input.bytes);
    [[8, 8], [24, 8], [8, 24], [24, 24]].forEach(([x, y]) => near(out.rgb(x!, y!), native.rgb(x!, y!), 2, `native ${orientation}`));
  }
  // A sideways photo comes out with its sides swapped, and resizing follows the upright shape.
  const wide = await graphics.encode(surfaceOf(solid(64, 32, R)), 'jpeg', 0.9);
  const sideways = file('s.jpg', withSegments(wide, exifSegment(orientationTiff(6))));
  const upright = await output('image-resize', { input: sideways, height: 32 });
  assert.deepEqual([upright.width, upright.height], [16, 32]);
  assert.deepEqual([upright.info.source.width, upright.info.source.height], [32, 64]);
  // The re-encoded result carries no orientation tag, so it is not rotated twice.
  assert.equal(((await call('image-metadata', { input: upright.out })).data as any).hasExif, false);
});

test('image-metadata, image-dimensions, exif-viewer: headers and EXIF tags', async () => {
  const jpeg = withSegments(await graphics.encode(surfaceOf(solid(48, 32, G)), 'jpeg', 0.9), exifSegment(cameraTiff(6)), segment(0xfe, text('shot on a test bench')));
  const input = file('photo.jpg', jpeg);
  const meta = await call('image-metadata', { input });
  const data = meta.data as Record<string, any>;
  assert.equal(data.format, 'jpeg');
  assert.equal(data.bytes, jpeg.length);
  assert.deepEqual([data.width, data.height, data.aspectRatio, data.megapixels], [48, 32, '3:2', 0.0015]);
  assert.deepEqual([data.orientation, data.displayWidth, data.displayHeight], [6, 32, 48]);
  assert.deepEqual(data.exif, {
    make: 'Gruntcam', model: 'Model X1', orientation: 6, software: 'gk',
    dateTimeOriginal: '2024:05:01 12:34:56', exposureTime: '1/250 s', fNumber: 2.8, iso: 200, focalLength: 50,
  });
  // 37 deg 46' 29.64" N, 122 deg 25' 9.84" W, 12.5 m above sea level.
  assert.deepEqual(data.gps, { latitude: 37.7749, longitude: -122.4194, altitude: 12.5 });
  // (The Node encoder embeds an sRGB ICC profile in the JPEGs it writes.)
  assert.deepEqual([data.hasExif, data.hasGps, data.hasXmp], [true, true, false]);
  assert.deepEqual(data.texts, [{ key: 'comment', value: 'shot on a test bench' }]);
  assert.equal(data.details.encoding, 'baseline');
  assert.equal(data.details.components, 3);
  assert.match(meta.text, /^File: photo\.jpg\nFormat: JPEG\nSize: \d+ bytes\nDimensions: 48 x 32 px \(aspect ratio 3:2, 0\.0015 megapixels\)/);
  assert.match(meta.text, /Camera make: Gruntcam/);
  assert.match(meta.text, /EXIF orientation: 6 \(rotate 90 degrees clockwise to display\), so it displays as 32 x 48/);
  assert.match(meta.text, /GPS location: 37\.7749, -122\.4194, altitude 12\.5 m/);
  assert.equal(meta.files, undefined);

  const exif = await call('exif-viewer', { input });
  assert.match(exif.text, /^photo\.jpg \(JPEG\)\nEXIF:\n {2}Camera make: Gruntcam\n {2}Camera model: Model X1/);
  assert.match(exif.text, /Exposure time: 1\/250 s/);

  const dims = await call('image-dimensions', { input });
  assert.equal(dims.text, 'photo.jpg: 48 x 32 px (aspect ratio 3:2, 0.0015 megapixels), JPEG\nEXIF orientation: 6 (rotate 90 degrees clockwise to display), so it displays as 32 x 48');
  assert.deepEqual(dims.data, { name: 'photo.jpg', format: 'jpeg', width: 48, height: 32, aspectRatio: '3:2', megapixels: 0.0015, displayWidth: 32, displayHeight: 48, orientation: 6 });

  // Little-endian TIFF with a southern, eastern position.
  const le = Uint8Array.from([
    0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 2, 0,
    0x12, 0x01, 3, 0, 1, 0, 0, 0, 3, 0, 0, 0,
    0x25, 0x88, 4, 0, 1, 0, 0, 0, 38, 0, 0, 0,
    0, 0, 0, 0,
    4, 0,
    1, 0, 2, 0, 2, 0, 0, 0, 0x53, 0, 0, 0,
    2, 0, 5, 0, 3, 0, 0, 0, 92, 0, 0, 0,
    3, 0, 2, 0, 2, 0, 0, 0, 0x45, 0, 0, 0,
    4, 0, 5, 0, 3, 0, 0, 0, 116, 0, 0, 0,
    0, 0, 0, 0,
    33, 0, 0, 0, 1, 0, 0, 0, 30, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0,
    151, 0, 0, 0, 1, 0, 0, 0, 15, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0,
  ]);
  const south = (await call('image-metadata', { input: file('s.jpg', withSegments(await quadrantJpeg(), exifSegment(le))) })).data as Record<string, any>;
  assert.deepEqual([south.orientation, south.gps], [3, { latitude: -33.5, longitude: 151.25 }]);
  assert.equal(south.displayWidth, undefined);

  // PNG: IHDR fields, text and density chunks.
  const plain = await graphics.encode(surfaceOf(solid(20, 10, [1, 2, 3, 128])), 'png');
  const density = new Uint8Array(9);
  new DataView(density.buffer).setUint32(0, 11811); new DataView(density.buffer).setUint32(4, 11811); density[8] = 1;
  const idat = pngChunks(plain).chunks.find((chunk) => chunk.type === 'IDAT')!.start;
  const tagged = file('t.png', Uint8Array.from([...plain.subarray(0, idat), ...pngChunk('pHYs', density), ...pngChunk('tEXt', Uint8Array.from(text('Author\0Ada'))), ...plain.subarray(idat)]));
  const pngMeta = (await call('image-metadata', { input: tagged })).data as Record<string, any>;
  assert.deepEqual([pngMeta.format, pngMeta.width, pngMeta.height, pngMeta.aspectRatio], ['png', 20, 10, '2:1']);
  assert.deepEqual([pngMeta.details.bitDepth, pngMeta.details.colorType, pngMeta.details.interlaced], [8, 'RGB with alpha', false]);
  assert.equal(pngMeta.details.density, '300 x 300 per inch');
  assert.deepEqual(pngMeta.texts, [{ key: 'Author', value: 'Ada' }]);
  assert.equal(pngMeta.hasExif, false);
  assert.match((await call('exif-viewer', { input: tagged })).text, /EXIF: none\nGPS location: none\nXMP packet: none\nICC colour profile: none\nText "Author": Ada/);

  // Other containers, from their own headers.
  const webp = (await call('image-dimensions', { input: file('w.webp', await graphics.encode(surfaceOf(solid(30, 12, R)), 'webp', 0.8)) })).data as Record<string, any>;
  assert.deepEqual([webp.format, webp.width, webp.height, webp.aspectRatio], ['webp', 30, 12, '5:2']);
  const gif = Uint8Array.from(atob('R0lGODlhAQABAIAAAP8AAAAAACwAAAAAAQABAAACAkQBADs='), (ch) => ch.charCodeAt(0));
  const gifMeta = (await call('image-metadata', { input: file('g.gif', gif) })).data as Record<string, any>;
  assert.deepEqual([gifMeta.format, gifMeta.width, gifMeta.height, gifMeta.details.frames, gifMeta.details.animated], ['gif', 1, 1, 1, false]);
  // AVIF and HEIC sizes come from the primary item's ispe property, without decoding.
  const avif = await call('image-dimensions', { input: file('a.avif', await graphics.encode(surfaceOf(solid(24, 16, R)), 'avif', 0.8)) });
  assert.equal(avif.text, 'a.avif: 24 x 16 px (aspect ratio 3:2, 0.00038 megapixels), AVIF');
  assert.equal(((await call('image-dimensions', { input: await png(solid(4000, 3000, K)) })).data as any).megapixels, 12);

  await assert.rejects(call('image-metadata', { input: file('x.bin', Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8])) }), /not a recognised image/);
  await assert.rejects(call('image-metadata', { input: file('x.svg', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')) }), /svg-inspector/);
  await assert.rejects(call('image-metadata', { input: file('e.jpg', new Uint8Array(0)) }), /empty/);
});

test('remove-metadata: lossless JPEG strip leaves image data byte-identical', async () => {
  const base = await quadrantJpeg();
  const xmp = segment(0xe1, text('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>'));
  const icc = segment(0xe2, [...text('ICC_PROFILE\0'), 1, 1, 9, 9, 9, 9]);
  const jpeg = Uint8Array.from([...withSegments(base, exifSegment(cameraTiff(6)), xmp, icc, segment(0xed, text('Photoshop 3.0\0abc')), segment(0xfe, text('secret note'))), 1, 2, 3]);
  const input = file('trip.jpg', jpeg);
  const result = await call('remove-metadata', { input });
  const out = result.files![0]!;
  const data = result.data as Record<string, any>;
  assert.equal(out.name, 'trip-clean.jpg');
  assert.equal(out.type, 'image/jpeg');
  assert.equal(data.method, 'lossless');
  assert.deepEqual(data.removed.map((item: any) => item.what), ['EXIF', 'XMP', 'Photoshop/IPTC', 'comment', 'data after the end of the image']);
  assert.equal(data.removedBytes, data.removed.reduce((sum: number, item: any) => sum + item.bytes, 0));
  assert.deepEqual(data.kept, ['orientation tag (6) in a new minimal EXIF block', 'ICC colour profile']);
  assert.match(result.text, /Image data was copied unchanged \(not re-encoded\)\.$/);

  // Everything except metadata is the original bytes: output = SOI + JFIF + minimal EXIF + ICC + the rest of the encoder's file.
  const minimal = exifSegment(orientationTiff(6));
  const jfifEnd = 2 + 18;
  assert.deepEqual(magic(base, 4), [0xff, 0xd8, 0xff, 0xe0]);
  assert.deepEqual(Array.from(out.bytes), [...base.subarray(0, jfifEnd), ...minimal, ...icc, ...base.subarray(jfifEnd)]);

  const after = (await call('image-metadata', { input: out })).data as Record<string, any>;
  assert.deepEqual(after.exif, { orientation: 6 });
  assert.deepEqual([after.hasGps, after.hasXmp, after.hasIccProfile, after.texts], [false, false, true, []]);
  // It still decodes, to the same pixels as the original.
  assert.deepEqual((await decode(out.bytes)).data, (await decode(jpeg)).data);

  // Dropping the orientation tag too gives back exactly the encoder's own file.
  const bare = await call('remove-metadata', { input: file('trip.jpg', withSegments(base, exifSegment(cameraTiff(6)), xmp)), keepOrientation: false });
  assert.deepEqual(Array.from(bare.files![0]!.bytes), Array.from(base));
  // Without the colour profile, the encoder's ICC segment (right after its JFIF header) goes as well.
  assert.deepEqual(Array.from(base.subarray(20, 35)), [0xff, 0xe2, base[22], base[23], ...text('ICC_PROFILE')]);
  const iccEnd = 22 + ((base[22]! << 8) | base[23]!);
  const noProfile = await call('remove-metadata', { input, keepOrientation: false, keepColorProfile: false });
  assert.deepEqual(Array.from(noProfile.files![0]!.bytes), [...base.subarray(0, 20), ...base.subarray(iccEnd)]);
  assert.deepEqual((noProfile.data as any).kept, []);
  assert.equal(((await call('image-metadata', { input: noProfile.files![0]! })).data as any).hasIccProfile, false);
  assert.equal((await decode(noProfile.files![0]!.bytes)).width, 32);

  const clean = await call('remove-metadata', { input: file('c.jpg', base) });
  assert.match(clean.text, /No metadata blocks were found/);
  assert.deepEqual(Array.from(clean.files![0]!.bytes), Array.from(base));
});

test('remove-metadata: PNG and WebP containers, re-encoding, unsupported formats', async () => {
  // PNG: text, time and EXIF chunks go; the pixel chunks and pHYs stay, byte for byte.
  const plain = await graphics.encode(surfaceOf([[R, G], [B, [9, 8, 7, 100]]]), 'png');
  const idat = pngChunks(plain).chunks.find((chunk) => chunk.type === 'IDAT')!.start;
  const phys = pngChunk('pHYs', Uint8Array.from([0, 0, 0x2e, 0x23, 0, 0, 0x2e, 0x23, 1]));
  const extras = [pngChunk('tEXt', Uint8Array.from(text('Comment\0private'))), pngChunk('eXIf', cameraTiff(1)), pngChunk('tIME', Uint8Array.from([7, 232, 5, 1, 12, 0, 0])),
    pngChunk('caBX', Uint8Array.from(text('c2pa: Jane Doe'))), pngChunk('prVt', Uint8Array.from(text('editor data')))];
  const tagged = Uint8Array.from([...plain.subarray(0, idat), ...phys, ...extras.flatMap((chunk) => [...chunk]), ...plain.subarray(idat)]);
  const before = (await call('image-metadata', { input: file('p.png', tagged) })).data as Record<string, any>;
  assert.deepEqual([before.hasGps, before.exif.make, before.details.modified], [true, 'Gruntcam', '2024-05-01T12:00:00Z']);
  const stripped = await call('remove-metadata', { input: file('p.png', tagged) });
  assert.equal(stripped.files![0]!.name, 'p-clean.png');
  assert.deepEqual(Array.from(stripped.files![0]!.bytes), [...plain.subarray(0, idat), ...phys, ...plain.subarray(idat)]);
  assert.deepEqual((stripped.data as any).removed.map((item: any) => item.what), ['tEXt (text)', 'eXIf (EXIF)', 'tIME (modification time)', 'caBX (C2PA content credentials)', 'prVt (unknown or private chunk)']);
  assert.deepEqual((await decode(stripped.files![0]!.bytes)).at(1, 1), (await decode(plain)).at(1, 1));
  // A chunk CRC is the standard CRC-32 (check value for "123456789").
  assert.equal(crc32(Uint8Array.from(text('123456789'))), 0xcbf43926);

  // WebP: add EXIF and XMP chunks to what the encoder wrote, then strip them again.
  const webp = await graphics.encode(surfaceOf(solid(16, 16, R)), 'webp', 0.9);
  const original = webpChunks(webp);
  assert.equal(original[0]!.type, 'VP8X');
  const withMeta = Uint8Array.from([...webp, ...webpChunk('EXIF', cameraTiff(1)), ...webpChunk('XMP ', Uint8Array.from(text('<x/>'))), ...webpChunk('C2PA', Uint8Array.from(text('Jane')))]);
  new DataView(withMeta.buffer).setUint32(4, withMeta.length - 8, true);
  withMeta[20] = withMeta[20]! | 0x08 | 0x04;
  const webpBefore = (await call('image-metadata', { input: file('w.webp', withMeta) })).data as Record<string, any>;
  assert.deepEqual([webpBefore.hasExif, webpBefore.hasGps, webpBefore.hasXmp, webpBefore.exif.model], [true, true, true, 'Model X1']);
  const webpOut = await call('remove-metadata', { input: file('w.webp', withMeta) });
  assert.deepEqual(Array.from(webpOut.files![0]!.bytes), Array.from(webp));
  assert.deepEqual((webpOut.data as any).removed.map((item: any) => item.what), ['EXIF', 'XMP', 'C2PA (unknown or private chunk)']);
  // With an orientation to preserve, a minimal EXIF chunk and its flag remain.
  const turned = Uint8Array.from([...webp, ...webpChunk('EXIF', cameraTiff(8))]);
  new DataView(turned.buffer).setUint32(4, turned.length - 8, true);
  turned[20] = turned[20]! | 0x08;
  const kept = (await call('remove-metadata', { input: file('t.webp', turned) })).files![0]!;
  const keptMeta = (await call('image-metadata', { input: kept })).data as Record<string, any>;
  assert.deepEqual([keptMeta.exif, keptMeta.hasGps, kept.bytes[20]! & 0x08], [{ orientation: 8 }, false, 0x08]);
  assert.equal(new DataView(kept.bytes.buffer, kept.bytes.byteOffset).getUint32(4, true), kept.bytes.length - 8);
  assert.equal((await decode(kept.bytes)).width, 16);

  // Re-encoding: works from pixels, bakes the orientation in, and says it recompressed.
  const sideways = file('s.jpg', withSegments(await graphics.encode(surfaceOf(solid(64, 32, R)), 'jpeg', 0.9), exifSegment(cameraTiff(6))));
  const redone = await call('remove-metadata', { input: sideways, method: 'reencode' });
  const redoneMeta = (await call('image-metadata', { input: redone.files![0]! })).data as Record<string, any>;
  assert.deepEqual([redoneMeta.width, redoneMeta.height, redoneMeta.hasExif], [32, 64, false]);
  assert.match(redone.text, /JPEG was recompressed at quality 92, so the pixels are not identical\. EXIF orientation 6 was applied to the pixels\.$/);
  // A PNG's eXIf orientation is applied too, the same on every platform.
  const tall = await graphics.encode(surfaceOf(solid(16, 12, R)), 'png');
  const at = pngChunks(tall).chunks.find((chunk) => chunk.type === 'IDAT')!.start;
  const turnedPng = file('t.png', Uint8Array.from([...tall.subarray(0, at), ...pngChunk('eXIf', cameraTiff(6)), ...tall.subarray(at)]));
  const upright = await call('remove-metadata', { input: turnedPng, method: 'reencode' });
  assert.deepEqual([(upright.data as any).width, (upright.data as any).height, (upright.data as any).orientationApplied], [12, 16, 6]);

  const gif = file('g.gif', Uint8Array.from(atob('R0lGODlhAQABAIAAAP8AAAAAACwAAAAAAQABAAACAkQBADs='), (ch) => ch.charCodeAt(0)));
  await assert.rejects(call('remove-metadata', { input: gif }), /Lossless removal works on JPEG, PNG and WebP; g\.gif is GIF\. Set method to "reencode"/);
  const fromGif = await call('remove-metadata', { input: gif, method: 'reencode' });
  assert.equal(fromGif.files![0]!.name, 'g-clean.png');
  assert.deepEqual((await decode(fromGif.files![0]!.bytes)).at(0, 0), [255, 0, 0, 255]);
});

test('batch tools: one output per input, same engines', async () => {
  const inputs = [await png(solid(40, 20, R), 'a.png'), await png(solid(10, 30, G), 'b.png')];
  const resized = await call('batch-resize', { inputs, width: 20 });
  assert.deepEqual(resized.files!.map((item) => item.name), ['a-resized.png', 'b-resized.png']);
  const sizes = await Promise.all(resized.files!.map(async (item) => { const d = await decode(item.bytes); return [d.width, d.height]; }));
  assert.deepEqual(sizes, [[20, 10], [10, 30]]);
  const data = resized.data as Record<string, any>;
  assert.equal(data.count, 2);
  assert.equal(data.inputBytes, inputs[0]!.bytes.length + inputs[1]!.bytes.length);
  assert.equal(data.outputBytes, resized.files![0]!.bytes.length + resized.files![1]!.bytes.length);
  assert.deepEqual(data.files.map((item: any) => [item.width, item.height, item.limitedBySource]), [[20, 10, false], [10, 30, true]]);
  assert.equal(resized.text.split('\n').length, 3);
  assert.match(resized.text, /^Total: 2 files, \d+(\.\d)? (bytes|kB) -> \d+(\.\d)? (bytes|kB)\n/);

  const converted = await call('batch-convert', { inputs, format: 'jpeg' });
  assert.deepEqual(converted.files!.map((item) => [item.name, item.type]), [['a.jpg', 'image/jpeg'], ['b.jpg', 'image/jpeg']]);
  const compressed = await call('batch-compress', { inputs, format: 'webp', maxSide: 20 });
  assert.deepEqual(compressed.files!.map((item) => item.name), ['a-compressed.webp', 'b-compressed.webp']);
  assert.deepEqual((compressed.data as any).files.map((item: any) => [item.width, item.height]), [[20, 10], [7, 20]]);
  const rotated = await call('batch-rotate', { inputs });
  assert.deepEqual((rotated.data as any).files.map((item: any) => [item.width, item.height]), [[20, 40], [30, 10]]);
  const cropped = await call('batch-crop', { inputs, ratio: '1:1' });
  assert.deepEqual((cropped.data as any).files.map((item: any) => [item.width, item.height]), [[20, 20], [10, 10]]);
  assert.deepEqual((await call('batch-resize', { inputs: inputs[0], percent: 50 })).files!.length, 1);

  await assert.rejects(call('batch-resize', { inputs: [], width: 10 }), ToolError);
  // An unreadable file is skipped and named; the batch fails only when no file can be read.
  const partial = await call('batch-convert', { inputs: [inputs[0], file('bad.png', Uint8Array.from([1, 2, 3]))], format: 'png' });
  assert.equal(partial.files!.length, 1);
  assert.match(partial.text, /Skipped bad\.png/);
  assert.equal((partial.data as any).skipped[0].name, 'bad.png');
  await assert.rejects(call('batch-convert', { inputs: [file('bad.png', Uint8Array.from([1, 2, 3]))], format: 'png' }), /bad\.png/);
});

test('svg-to-png: rendered at the requested size', async () => {
  const svg = (root: string) => file('logo.svg', new TextEncoder().encode(`<?xml version="1.0"?>\n<!-- <svg width="1"> decoy -->\n<svg xmlns="http://www.w3.org/2000/svg" ${root}><rect width="5" height="10" fill="#ff0000"/></svg>`));
  const own = await output('svg-to-png', { input: svg('width="10" height="10"') });
  assert.equal(own.out.name, 'logo.png');
  assert.deepEqual([own.width, own.height], [10, 10]);
  assert.deepEqual([own.at(2, 5), own.at(7, 5)], [[255, 0, 0, 255], [0, 0, 0, 0]]);

  // Scaled up, the edge between the halves stays sharp because the vector is redrawn.
  const big = await output('svg-to-png', { input: svg('width="10" height="10"'), scale: 20 });
  assert.deepEqual([big.width, big.height], [200, 200]);
  assert.deepEqual([big.at(99, 100), big.at(100, 100)], [[255, 0, 0, 255], [0, 0, 0, 0]]);
  const byWidth = await output('svg-to-png', { input: svg('viewBox="0 0 10 20"'), width: 50 });
  assert.deepEqual([byWidth.width, byWidth.height], [50, 100]);
  assert.deepEqual([byWidth.at(24, 20), byWidth.at(25, 20), byWidth.at(24, 60)], [[255, 0, 0, 255], [0, 0, 0, 0], [0, 0, 0, 0]]);
  const byHeight = await output('svg-to-png', { input: svg('width="100%" viewBox="0 0 10 20"'), height: 40 });
  assert.deepEqual([byHeight.width, byHeight.height], [20, 40]);
  const filled = await output('svg-to-png', { input: svg('width="10px" height="10px"'), background: '#0000ff' });
  assert.deepEqual([filled.at(2, 5), filled.at(7, 5)], [[255, 0, 0, 255], [0, 0, 255, 255]]);

  await assert.rejects(call('svg-to-png', { input: svg('width="100%"') }), /no usable size/);
  await assert.rejects(call('svg-to-png', { input: file('x.svg', new TextEncoder().encode('<html></html>')) }), /does not start with an <svg> element/);
  await assert.rejects(call('svg-to-png', { input: svg('width="10" height="10"'), scale: 0 }), /scale/);
  await assert.rejects(call('svg-to-png', { input: svg('width="10" height="10"'), width: 2.5 }), ToolError);
  await assert.rejects(call('svg-to-png', { input: svg('width="10" height="10"'), scale: 10000 }), /megapixel/);
});

test('every images tool is registered with a category and a file input', () => {
  const ids = ['image-convert', 'image-to-png', 'image-to-jpg', 'image-to-webp', 'image-to-avif', 'image-compress', 'image-optimizer', 'image-resize',
    'image-rotate', 'image-flip', 'image-crop', 'image-border', 'rounded-corners', 'circle-crop', 'batch-resize', 'batch-convert', 'batch-compress',
    'batch-rotate', 'batch-crop', 'image-effects', 'grayscale-image', 'sepia-filter', 'invert-image', 'duotone-generator', 'posterize-image',
    'threshold-image', 'emboss-image', 'edge-detection', 'photo-to-sketch', 'halftone-generator', 'pixel-art-maker', 'colorize-image', 'vignette-effect',
    'film-grain', 'blur-image', 'sharpen-image', 'gamma-correction', 'hue-shift', 'solarize-image', 'brightness-contrast', 'image-metadata',
    'image-dimensions', 'exif-viewer', 'remove-metadata', 'svg-to-png'];
  for (const id of ids) {
    const tool = getTool(id);
    assert.ok(tool, id);
    const fileParams = Object.values(tool.params).filter((param) => param.type === 'file');
    assert.equal(fileParams.length, 1, id);
    assert.equal(fileParams[0]!.required, true, id);
    assert.equal('outputDir' in tool.params, false);
    const reads = ['image-metadata', 'image-dimensions', 'exif-viewer'].includes(id);
    assert.equal(tool.engine.outputsFiles === true, !reads, id);
  }
});

test('examples fixture: exact pixels of the 64x48 red/blue/white picture after each geometry and point tool', async () => {
  // Values worked out by hand: red (255,0,0) left half, blue (0,0,255) right half, white 8x8 at (4,4).
  const { fixtures } = await import('../src/examples/fixtures.ts');
  await import('../src/examples/images.ts');
  const input = await fixtures.png!(platform);
  const run = (id: string, args: Record<string, unknown> = {}) => output(id, { input, ...args });
  const gray = await run('grayscale-image');
  assert.deepEqual([gray.rgb(0, 0), gray.rgb(40, 0), gray.rgb(5, 5)], [grey(54), grey(18), grey(255)].map((p) => p.slice(0, 3)));
  const inverted = await run('invert-image');
  assert.deepEqual([inverted.rgb(0, 0), inverted.rgb(40, 0), inverted.rgb(5, 5)], [[0, 255, 255], [255, 255, 0], [0, 0, 0]]);
  // Sepia of red is (100.215, 88.995, 69.36); 80% of the way from (255, 0, 0).
  assert.deepEqual((await run('sepia-filter', { amount: 80 })).rgb(0, 0), [131, 71, 55]);
  // Duotone t = 0.2126 for red, between #1e1b4b and #fde68a.
  assert.deepEqual((await run('duotone-generator', { shadow: '#1e1b4b', highlight: '#fde68a' })).rgb(0, 0), [77, 70, 88]);
  // The 8x8 block at (0,0) holds 16 white pixels of 64: G and B average 255 x 16 / 64 = 63.75.
  const blocks = await run('pixel-art-maker', { block: 8 });
  assert.deepEqual([blocks.rgb(0, 0), blocks.rgb(8, 8), blocks.rgb(16, 16)], [[255, 64, 64], [255, 64, 64], [255, 0, 0]]);
  const threshold = await run('threshold-image', { threshold: 128 });
  assert.deepEqual([threshold.rgb(0, 0), threshold.rgb(40, 0), threshold.rgb(5, 5)], [[0, 0, 0], [0, 0, 0], [255, 255, 255]]);

  const flipped = await run('image-flip', { direction: 'horizontal' });
  assert.deepEqual([flipped.rgb(52, 4), flipped.rgb(59, 11), flipped.rgb(51, 4), flipped.rgb(0, 0)], [[255, 255, 255], [255, 255, 255], [255, 0, 0], [0, 0, 255]]);
  // 90 degrees clockwise: (x, y) moves to (47 - y, x), so the square covers x 36-43, y 4-11 and red is the top half.
  const turned = await run('image-rotate', { angle: 90 });
  assert.deepEqual([turned.width, turned.height], [48, 64]);
  assert.deepEqual([turned.rgb(36, 4), turned.rgb(43, 11), turned.rgb(35, 4), turned.rgb(0, 31), turned.rgb(0, 32)], [[255, 255, 255], [255, 255, 255], [255, 0, 0], [255, 0, 0], [0, 0, 255]]);
  const square = await run('image-crop', { x: 4, y: 4, width: 8, height: 8 });
  assert.deepEqual([square.rgb(0, 0), square.rgb(7, 7)], [[255, 255, 255], [255, 255, 255]]);
  const bordered = await run('image-border', { size: 10, color: '#000000' });
  assert.deepEqual([bordered.rgb(0, 0), bordered.rgb(10, 10), bordered.rgb(14, 14), bordered.rgb(83, 67)], [[0, 0, 0], [255, 0, 0], [255, 255, 255], [0, 0, 0]]);
  // The centred 48x48 square starts at x = 8, so its column 24 is source column 32 (blue).
  const circle = await run('circle-crop');
  assert.deepEqual([circle.at(0, 0)[3], circle.at(24, 24), circle.at(23, 24)], [0, [0, 0, 255, 255], [255, 0, 0, 255]]);

  // The EXIF fixture (orientation 6) decodes upright: 48 x 64 with red on top.
  const upright = await output('image-to-png', { input: await fixtures['images-exif-jpeg']!(platform) });
  assert.deepEqual([upright.width, upright.height], [48, 64]);
  assert.ok(upright.rgb(0, 0)[0]! > 200 && upright.rgb(0, 0)[2]! < 50, 'top-left is red');
  assert.ok(upright.rgb(0, 63)[2]! > 200 && upright.rgb(0, 63)[0]! < 50, 'bottom-left is blue');
});

test('image-compress-to-size steps the picture down 10% at a time when quality 30 is not enough', async () => {
  // Noise does not compress, so a 400 x 300 JPEG of it is far over 8 KB even at quality 30.
  const surface = graphics.create(400, 300);
  const image = surface.context.createImageData(400, 300);
  let seed = 7;
  for (let i = 0; i < image.data.length; i++) image.data[i] = i % 4 === 3 ? 255 : (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >>> 23;
  surface.context.putImageData(image, 0, 0);
  const noisy = file('noise.jpg', await graphics.encode(surface, 'jpeg', 0.9));
  const result = await call('image-compress-to-size', { input: noisy, maxKb: 8 });
  const data = result.data as { bytes: number; width: number; height: number; quality: number; resized: boolean; inRange: boolean };
  assert.ok(data.bytes <= 8000, `${data.bytes} bytes`);
  assert.equal(data.resized, true);
  assert.equal(data.inRange, true);
  // Every step keeps 90% of each side, rounded: 400 x 0.9^n.
  const steps = Math.round(Math.log(data.width / 400) / Math.log(0.9));
  assert.equal(data.width, Math.round(400 * 0.9 ** steps));
  assert.equal(data.height, Math.round(300 * 0.9 ** steps));
  // One step bigger would not have fitted at quality 30.
  const bigger = graphics.create(Math.round(400 * 0.9 ** (steps - 1)), Math.round(300 * 0.9 ** (steps - 1)));
  bigger.context.imageSmoothingEnabled = true;
  bigger.context.imageSmoothingQuality = 'high';
  bigger.context.drawImage((await graphics.decode(noisy.bytes)).source, 0, 0, bigger.width, bigger.height);
  assert.ok((await graphics.encode(bigger, 'jpeg', 0.3)).length > 8000);
  assert.match(result.text, new RegExp(`Resized from 400 x 300 \\(${steps} steps? down\\) to fit`));
  // maxKb counts 1000 bytes, minKb 1024: a range of 1 to 1 KB is empty and rejected.
  await assert.rejects(call('image-compress-to-size', { input: noisy, maxKb: 1, minKb: 1 }), ToolError);
});

test('image safety: header bombs and cut-short PNGs are refused before decoding', async () => {
  const { checkImageBytes } = await import('../src/engines/image-safety.ts');
  const surface = graphics.create(4, 3);
  surface.context.fillStyle = '#ff0000';
  surface.context.fillRect(0, 0, 4, 3);
  const png = await graphics.encode(surface, 'png');
  checkImageBytes(png);
  assert.throws(() => checkImageBytes(png.subarray(0, Math.floor(png.length / 2)), 'half.png'), /half\.png is a damaged PNG: it is cut short/);
  // The same PNG with its header changed to claim 60000 x 60000 pixels.
  const bomb = Uint8Array.from(png);
  new DataView(bomb.buffer).setUint32(16, 60000);
  new DataView(bomb.buffer).setUint32(20, 60000);
  assert.throws(() => checkImageBytes(bomb, 'bomb.png'), /bomb\.png is 60000 x 60000 pixels by its header/);
  await assert.rejects(graphics.decode(bomb), /60000 x 60000/);
  const half: FileData = { name: 'half.png', type: 'image/png', bytes: png.subarray(0, 40) };
  await assert.rejects(runTool(getTool('images-to-pdf')!, { inputs: [half] }, platform), /damaged PNG/);
});
