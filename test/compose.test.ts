import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool, ToolError, type FileData, type Surface } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { encodeQr, byteCapacity, ECC_LEVELS, type QrSymbol } from '../src/engines/design/qr.ts';
import { decodeModules, parseSegments, rsCorrect } from '../src/engines/compose/qr-scan.ts';
import { lzwEncode } from '../src/engines/compose/gif.ts';
import { buildIco } from '../src/engines/compose/icon.ts';
import { medianCut } from '../src/engines/compose/quantize.ts';
import { composeTools } from '../src/tools/compose.ts';

const platform = await nodePlatform();
const graphics = platform.graphics!;

type Ctx = Surface['context'];
const call = (id: string, args: Record<string, unknown> = {}) => runTool(getTool(id)!, args, platform);
const data = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).data as Record<string, any>;

/** Build a PNG in memory. */
async function png(name: string, width: number, height: number, paint: (context: Ctx) => void): Promise<FileData> {
  const surface = graphics.create(width, height);
  paint(surface.context);
  return { name, type: 'image/png', bytes: await graphics.encode(surface, 'png') };
}
const flat = (name: string, width: number, height: number, fill: string) => png(name, width, height, (c) => { c.fillStyle = fill; c.fillRect(0, 0, width, height); });
/** Build a PNG from explicit pixels: rows of [r, g, b] or [r, g, b, a]. */
async function fromRows(name: string, rows: number[][][]): Promise<FileData> {
  const height = rows.length;
  const width = rows[0]!.length;
  const surface = graphics.create(width, height);
  const image = surface.context.createImageData(width, height);
  rows.forEach((row, y) => row.forEach((p, x) => image.data.set([p[0]!, p[1]!, p[2]!, p[3] ?? 255], (y * width + x) * 4)));
  surface.context.putImageData(image, 0, 0);
  return { name, type: 'image/png', bytes: await graphics.encode(surface, 'png') };
}
const open = (file: FileData) => graphics.decode(file.bytes);
const pixel = (surface: Surface, x: number, y: number) => [...surface.context.getImageData(x, y, 1, 1).data];
const only = async (id: string, args: Record<string, unknown>) => {
  const result = await call(id, args);
  assert.equal(result.files?.length, 1);
  return { file: result.files![0]!, image: await open(result.files![0]!), result };
};

const RED = [255, 0, 0, 255];
const GREEN = [0, 255, 0, 255];
const BLUE = [0, 0, 255, 255];
const WHITE = [255, 255, 255, 255];
const BLACK = [0, 0, 0, 255];
const CLEAR = [0, 0, 0, 0];

test('registry: every compose tool is registered once with a known category', () => {
  assert.equal(new Set(composeTools.map((tool) => tool.id)).size, composeTools.length);
  for (const tool of composeTools) assert.equal(getTool(tool.id), tool);
});

test('image-filters: looks and adjustments follow the stated formulas', async () => {
  const input = await fromRows('p.png', [[[200, 100, 50], [0, 0, 0]]]);
  assert.deepEqual(pixel((await only('image-filters', { input, filter: 'invert' })).image, 0, 0), [55, 155, 205, 255]);
  // 0.2126*200 + 0.7152*100 + 0.0722*50 = 117.65
  assert.deepEqual(pixel((await only('image-filters', { input, filter: 'grayscale' })).image, 0, 0), [118, 118, 118, 255]);
  assert.deepEqual(pixel((await only('image-filters', { input, brightness: 50 })).image, 0, 0), [100, 50, 25, 255]);
  // (200 - 127.5) * 2 + 127.5 = 272.5 -> 255; (100 - 127.5) * 2 + 127.5 = 72.5 -> 73; 50 -> -27.5 -> 0
  assert.deepEqual(pixel((await only('image-filters', { input, contrast: 200 })).image, 0, 0), [255, 73, 0, 255]);
  assert.deepEqual(pixel((await only('image-filters', { input, saturation: 0 })).image, 0, 0), [118, 118, 118, 255]);
  // sepia of (200,100,50): r = 78.6+76.9+9.45 = 164.95, g = 69.8+68.6+8.4 = 146.8, b = 54.4+53.4+6.55 = 114.35
  const sepia = await only('image-filters', { input, filter: 'sepia' });
  assert.deepEqual(pixel(sepia.image, 0, 0), [165, 147, 114, 255]);
  assert.equal(sepia.file.name, 'p-filtered.png');
  const blurred = await only('image-filters', { input: await flat('f.png', 8, 8, '#336699'), blur: 3 });
  assert.deepEqual(pixel(blurred.image, 4, 4), [0x33, 0x66, 0x99, 255]);
  await assert.rejects(call('image-filters', { input }), ToolError);
  await assert.rejects(call('image-filters', { input, brightness: 500 }), ToolError);
  await assert.rejects(call('image-filters', { input: { name: 'x.png', type: 'image/png', bytes: new Uint8Array([1, 2, 3]) }, filter: 'invert' }), ToolError);
});

test('image-redact and image-pixelate: regions, block averages and solid fill', async () => {
  const half = await png('half.png', 8, 4, (c) => { c.fillStyle = '#000'; c.fillRect(0, 0, 8, 4); c.fillStyle = '#fff'; c.fillRect(1, 0, 1, 4); c.fillRect(3, 0, 1, 4); });
  // Region 0,0 4x4 holds two black and two white columns: every 2x2 block averages to 127.5 -> 128.
  const pix = await only('image-pixelate', { input: half, regions: '0,0,4,4', strength: 2 });
  assert.deepEqual(pixel(pix.image, 0, 0), [128, 128, 128, 255]);
  assert.deepEqual(pixel(pix.image, 3, 3), [128, 128, 128, 255]);
  assert.deepEqual(pixel(pix.image, 4, 0), BLACK);
  assert.equal(pix.file.name, 'half-pixelated.png');
  // Whole image, one block: 8 of 32 pixels are white -> 63.75 -> 64.
  assert.deepEqual(pixel((await only('image-pixelate', { input: half, strength: 8 })).image, 7, 3), [64, 64, 64, 255]);

  const solid = await only('image-redact', { input: half, regions: '50%,0,50%,50%', method: 'solid', color: '#ff0000' });
  assert.deepEqual(pixel(solid.image, 4, 0), RED);
  assert.deepEqual(pixel(solid.image, 7, 1), RED);
  assert.deepEqual(pixel(solid.image, 7, 2), BLACK);
  assert.deepEqual(pixel(solid.image, 3, 0), WHITE);
  assert.deepEqual((solid.result.data as any).regions, [{ x: 4, y: 0, width: 4, height: 2 }]);

  // Blur stays inside its region and mixes the columns there.
  const blur = await only('image-redact', { input: half, regions: '0,0,4,4', strength: 2 });
  assert.deepEqual(pixel(blur.image, 5, 1), BLACK);
  const mixed = pixel(blur.image, 1, 1)[0]!;
  assert.ok(mixed > 60 && mixed < 200, `blurred value ${mixed}`);
  const two = await only('image-redact', { input: half, regions: '0,0,1,1; 7,3,1,1', method: 'solid', color: '#00ff00' });
  assert.deepEqual(pixel(two.image, 0, 0), GREEN);
  assert.deepEqual(pixel(two.image, 7, 3), GREEN);
  // A box past the edge is cut to the picture; one wholly outside is refused.
  const edge = await call('image-redact', { input: half, regions: '6,0,4,4', method: 'solid' });
  assert.deepEqual((edge.data as any).regions, [{ x: 6, y: 0, width: 2, height: 4 }]);
  await assert.rejects(call('image-redact', { input: half, regions: '9,0,4,4' }), /wholly outside/);
  await assert.rejects(call('image-redact', { input: half, regions: '1,2,3' }), /four values/);
  await assert.rejects(call('image-redact', { input: half, regions: 'a,b,c,d' }), ToolError);
});

test('image-split: tiles cover the image exactly', async () => {
  const input = await png('strip.png', 5, 3, (c) => { c.fillStyle = '#f00'; c.fillRect(0, 0, 3, 3); c.fillStyle = '#00f'; c.fillRect(3, 0, 2, 3); });
  const result = await call('image-split', { input, rows: 1, columns: 2 });
  assert.deepEqual(result.files!.map((f) => f.name), ['strip-r1-c1.png', 'strip-r1-c2.png']);
  const [left, right] = [await open(result.files![0]!), await open(result.files![1]!)];
  assert.deepEqual([left.width, left.height, right.width, right.height], [3, 3, 2, 3]);
  assert.deepEqual(pixel(left, 2, 2), RED);
  assert.deepEqual(pixel(right, 0, 0), BLUE);
  const grid = await call('image-split', { input, rows: 3, columns: 5 });
  assert.equal(grid.files!.length, 15);
  assert.equal((grid.data as any).tiles[14].name, 'strip-r3-c5.png');
  await assert.rejects(call('image-split', { input, rows: 1, columns: 1 }), ToolError);
  await assert.rejects(call('image-split', { input, rows: 4, columns: 1 }), ToolError);
  await assert.rejects(call('image-split', { input, rows: 1.5 }), ToolError);
});

test('image-combine and stitch presets: placement, gap, alignment and matching', async () => {
  const red = await flat('red.png', 2, 2, '#f00');
  const blue = await flat('blue.png', 4, 1, '#00f');
  const v = await only('screenshot-stitch-vertical', { inputs: [red, blue], align: 'start', match: 'none', background: 'transparent' });
  assert.deepEqual([v.image.width, v.image.height], [4, 3]);
  assert.deepEqual(pixel(v.image, 1, 1), RED);
  assert.deepEqual(pixel(v.image, 3, 0), CLEAR);
  assert.deepEqual(pixel(v.image, 3, 2), BLUE);
  assert.equal(v.file.name, 'red-combined.png');
  const centred = await only('image-combine', { inputs: [red, blue], background: '#ffffff', gap: 1 });
  assert.deepEqual([centred.image.width, centred.image.height], [4, 4]);
  assert.deepEqual(pixel(centred.image, 0, 0), WHITE);
  assert.deepEqual(pixel(centred.image, 1, 0), RED);
  assert.deepEqual(pixel(centred.image, 1, 2), WHITE);
  assert.deepEqual(pixel(centred.image, 0, 3), BLUE);
  const h = await only('screenshot-stitch-horizontal', { inputs: [red, blue], align: 'end', match: 'none', background: 'transparent' });
  assert.deepEqual([h.image.width, h.image.height], [6, 2]);
  assert.deepEqual(pixel(h.image, 2, 0), CLEAR);
  assert.deepEqual(pixel(h.image, 2, 1), BLUE);
  // match first: the 4x1 strip is scaled to the first image's height of 2 -> 8x2.
  const matched = await only('screenshot-stitch-horizontal', { inputs: [red, blue], match: 'first' });
  assert.deepEqual([matched.image.width, matched.image.height], [10, 2]);
  assert.deepEqual(pixel(matched.image, 9, 1), BLUE);
  const grid = await only('image-combine', { inputs: [red, blue, red], direction: 'grid', columns: 2, gap: 2 });
  assert.deepEqual([grid.image.width, grid.image.height], [10, 6]);
  assert.deepEqual((grid.result.data as any).placed[2], { name: 'red.png', x: 1, y: 4, width: 2, height: 2 });
  assert.deepEqual(pixel(grid.image, 1, 0), RED);
  assert.deepEqual(pixel(grid.image, 6, 0), BLUE);
  assert.deepEqual(pixel(grid.image, 2, 5), RED);
  await assert.rejects(call('image-combine', { inputs: [red] }), /at least two/);
  await assert.rejects(call('image-combine', { inputs: [red, blue], background: 'nope' }), ToolError);
});

test('contact-sheet: sheet size and cell contents', async () => {
  const files = [await flat('a.png', 40, 40, '#f00'), await flat('b.png', 80, 20, '#00f'), await flat('c.png', 10, 10, '#0f0')];
  const sheet = await only('contact-sheet', { inputs: files, columns: 2, cellWidth: 40, cellHeight: 40, gap: 10, margin: 5, labels: false, background: '#000000' });
  assert.deepEqual([sheet.image.width, sheet.image.height], [5 + 40 + 10 + 40 + 5, 5 + 40 + 10 + 40 + 5]);
  assert.deepEqual(pixel(sheet.image, 25, 25), RED);
  assert.deepEqual(pixel(sheet.image, 2, 2), BLACK);
  assert.deepEqual(pixel(sheet.image, 75, 25), BLUE); // 80x20 scaled to 40x10, centred vertically
  assert.deepEqual(pixel(sheet.image, 75, 8), BLACK);
  assert.deepEqual(pixel(sheet.image, 25, 75), GREEN); // 10x10 is not enlarged: centred in its cell
  assert.deepEqual(pixel(sheet.image, 12, 62), BLACK);
  const labelled = await only('contact-sheet', { inputs: files, columns: 3, title: 'Shots' });
  assert.ok(labelled.image.height > 180 + 48);
  assert.equal(labelled.file.name, 'contact-sheet.png');
  await assert.rejects(call('contact-sheet', { inputs: files, columns: 0 }), ToolError);
});

test('sprite-sheet-generator: cells, frame map and CSS', async () => {
  const files = [await flat('Hero Idle.png', 4, 4, '#f00'), await flat('coin.png', 2, 2, '#00f'), await flat('coin.png', 4, 2, '#0f0')];
  const sheet = await only('sprite-sheet-generator', { inputs: files, padding: 1 });
  assert.deepEqual([sheet.image.width, sheet.image.height], [9, 9]);
  const d = sheet.result.data as any;
  assert.deepEqual(d.frames, [
    { name: 'hero-idle', file: 'Hero Idle.png', x: 0, y: 0, width: 4, height: 4 },
    { name: 'coin', file: 'coin.png', x: 5, y: 0, width: 2, height: 2 },
    { name: 'coin-2', file: 'coin.png', x: 0, y: 5, width: 4, height: 2 },
  ]);
  assert.deepEqual(pixel(sheet.image, 5, 0), BLUE);
  assert.deepEqual(pixel(sheet.image, 7, 0), CLEAR);
  assert.deepEqual(pixel(sheet.image, 3, 6), GREEN);
  assert.match(sheet.result.text, /\.sprite-coin \{ width: 2px; height: 2px; background-position: -5px 0; \}/);
  assert.match(sheet.result.text, /\.sprite-coin-2 \{ width: 4px; height: 2px; background-position: 0 -5px; \}/);
  const row = await only('sprite-sheet-generator', { inputs: files, layout: 'horizontal' });
  assert.deepEqual([row.image.width, row.image.height], [12, 4]);
  await assert.rejects(call('sprite-sheet-generator', { inputs: files, prefix: '9x' }), ToolError);
});

test('color-extractor and image-palette: exact shares and deterministic median cut', async () => {
  const input = await png('flag.png', 10, 10, (c) => {
    c.fillStyle = '#ff0000'; c.fillRect(0, 0, 10, 7);
    c.fillStyle = '#00ff00'; c.fillRect(0, 7, 10, 2);
    c.fillStyle = '#0000ff'; c.fillRect(0, 9, 10, 1);
  });
  const result = await call('color-extractor', { input });
  assert.equal(result.text, '#ff0000  70.00%  rgb(255, 0, 0)\n#00ff00  20.00%  rgb(0, 255, 0)\n#0000ff  10.00%  rgb(0, 0, 255)');
  assert.equal((result.data as any).exact, true);
  assert.equal(result.files, undefined);
  // Two colours: the first cut separates red from the rest. That group's mean, (20 x #00ff00 + 10 x #0000ff) / 30 =
  // (0, 170, 85), is in no pixel, so the swatch is the picture's colour nearest it: #00ff00.
  const two = (await data('color-extractor', { input, count: 2 })).colors;
  assert.equal(two.length, 2);
  assert.equal(two[0].hex, '#ff0000');
  assert.equal(two[0].share, 70);
  assert.equal(two[1].share, 30);
  assert.equal(two[1].hex, '#00ff00');

  const gradient = await png('g.png', 64, 64, (c) => {
    const image = c.createImageData(64, 64);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) image.data.set([x * 4, y * 4, (x ^ y) * 4, 255], (y * 64 + x) * 4);
    c.putImageData(image, 0, 0);
  });
  const first = await data('color-extractor', { input: gradient, count: 5 });
  assert.equal(first.colors.length, 5);
  assert.deepEqual(first, await data('color-extractor', { input: gradient, count: 5 }));
  assert.ok(Math.abs(first.colors.reduce((sum: number, c: any) => sum + c.share, 0) - 100) < 0.05);

  const palette = await only('image-palette', { input, swatchSize: 10 });
  assert.deepEqual([palette.image.width, palette.image.height], [30, 10]);
  assert.deepEqual(pixel(palette.image, 5, 5), RED);
  assert.deepEqual(pixel(palette.image, 15, 5), GREEN);
  assert.deepEqual(pixel(palette.image, 25, 5), BLUE);
  assert.equal(palette.file.name, 'flag-palette.png');
  assert.equal(getTool('image-palette')!.params.count!.default, 6);

  assert.deepEqual(medianCut([{ r: 0, g: 0, b: 0, count: 3 }, { r: 10, g: 0, b: 0, count: 1 }, { r: 255, g: 255, b: 255, count: 4 }], 2),
    [{ r: 3, g: 0, b: 0, count: 4 }, { r: 255, g: 255, b: 255, count: 4 }]);
  await assert.rejects(call('color-extractor', { input, count: 0 }), ToolError);
  await assert.rejects(call('color-extractor', { input: await png('empty.png', 4, 4, () => {}) }), /transparent/);
});

test('color-blindness-simulator: Machado matrices in linear RGB', async () => {
  const input = await fromRows('c.png', [[[255, 0, 0], [128, 128, 128], [255, 255, 255], [0, 0, 0]]]);
  const encode = (linear: number) => {
    const c = Math.min(1, Math.max(0, linear));
    return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255);
  };
  const protan = await only('color-blindness-simulator', { input, type: 'protanopia' });
  // Linear red (1, 0, 0) times the first column of the protanopia matrix.
  assert.deepEqual(pixel(protan.image, 0, 0), [encode(0.152286), encode(0.114503), 0, 255]);
  assert.deepEqual(pixel(protan.image, 1, 0), [128, 128, 128, 255]);
  assert.deepEqual(pixel(protan.image, 2, 0), WHITE);
  assert.deepEqual(pixel(protan.image, 3, 0), BLACK);
  assert.equal(protan.file.name, 'c-protanopia.png');
  const deutan = await only('color-blindness-simulator', { input });
  assert.deepEqual(pixel(deutan.image, 0, 0), [encode(0.367322), encode(0.280085), 0, 255]);
  const tritan = await only('color-blindness-simulator', { input, type: 'tritanopia' });
  assert.deepEqual(pixel(tritan.image, 0, 0), [255, 0, encode(0.004733), 255]);
  const achroma = await only('color-blindness-simulator', { input, type: 'achromatopsia' });
  assert.deepEqual(pixel(achroma.image, 0, 0), [encode(0.2126), encode(0.2126), encode(0.2126), 255]);
  assert.equal(encode(0.2126), 127);
  const all = await call('image-color-blindness', { input });
  assert.deepEqual(all.files!.map((f) => f.name), ['c-protanopia.png', 'c-deuteranopia.png', 'c-tritanopia.png', 'c-achromatopsia.png']);
  assert.equal('type' in getTool('image-color-blindness')!.params, false);
  await assert.rejects(call('color-blindness-simulator', { input, type: 'tetrachromacy' }), ToolError);
});

test('image-compare: identical, differing, tolerance and size mismatch', async () => {
  const a = await flat('a.png', 4, 4, '#808080');
  const b = await png('b.png', 4, 4, (c) => { c.fillStyle = '#808080'; c.fillRect(0, 0, 4, 4); c.fillStyle = '#8a8080'; c.fillRect(1, 2, 2, 1); });
  const same = await call('image-compare', { inputs: [a, a] });
  assert.equal((same.data as any).identical, true);
  assert.equal(same.files, undefined);
  const diff = await only('image-compare', { inputs: [a, b] });
  const d = diff.result.data as any;
  assert.equal(d.identical, false);
  assert.equal(d.differingPixels, 2);
  assert.equal(d.differingPercent, 12.5);
  assert.equal(d.maxChannelDifference, 10);
  assert.deepEqual(d.boundingBox, { x: 1, y: 2, width: 2, height: 1 });
  assert.equal(d.meanAbsoluteError, 0.3125); // 2 pixels x 10 / (16 pixels x 4 channels)
  assert.equal(d.rmse, 1.7678); // sqrt(200 / 64)
  assert.deepEqual(pixel(diff.image, 1, 2), [255, 0, 255, 255]);
  assert.deepEqual(pixel(diff.image, 0, 0), [223, 223, 223, 255]); // 255 - (255 - 128) * 0.25 = 223.25
  assert.equal(diff.file.name, 'a-diff.png');
  const tolerant = await call('image-compare', { inputs: [a, b], tolerance: 10 });
  assert.equal((tolerant.data as any).differingPixels, 0);
  assert.equal((tolerant.data as any).identical, false);
  assert.equal(tolerant.files, undefined);
  const sizes = await call('image-compare', { inputs: [a, await flat('c.png', 5, 4, '#808080')] });
  assert.equal((sizes.data as any).sameSize, false);
  assert.match(sizes.text, /4x4.*5x4/);
  await assert.rejects(call('image-compare', { inputs: [a] }), /exactly two/);
  await assert.rejects(call('image-compare', { inputs: [a, b, a] }), /exactly two/);
});

test('image-watermark: image and text marks, position and tiling', async () => {
  const input = await flat('photo.png', 100, 60, '#ffffff');
  const logo = await flat('logo.png', 10, 10, '#ff0000');
  const corner = await only('image-watermark', { input, watermark: logo, size: 10, opacity: 100, margin: 0 });
  assert.deepEqual(pixel(corner.image, 95, 55), RED);
  assert.deepEqual(pixel(corner.image, 89, 49), WHITE);
  assert.deepEqual(pixel(corner.image, 5, 5), WHITE);
  assert.equal(corner.file.name, 'photo-watermarked.png');
  const topLeft = await only('image-watermark', { input, watermark: logo, size: 10, opacity: 50, margin: 10, position: 'top-left' });
  const blended = pixel(topLeft.image, 15, 15);
  assert.equal(blended[0], 255);
  assert.ok(Math.abs(blended[1]! - 128) <= 3 && Math.abs(blended[2]! - 128) <= 3, `blended ${blended}`); // half red over white; the platform rounds the blend
  assert.deepEqual(pixel(topLeft.image, 5, 5), WHITE);
  const tiled = await only('image-watermark', { input, watermark: logo, size: 10, opacity: 100, position: 'tile' });
  assert.ok((tiled.result.data as any).copies > 4);
  const text = await only('image-watermark', { input, text: 'DRAFT', color: '#000000', opacity: 100, size: 80, position: 'center' });
  const pixels = text.image.context.getImageData(0, 0, 100, 60).data;
  let darkened = 0;
  for (let i = 0; i < pixels.length; i += 4) if (pixels[i]! < 128) darkened++;
  assert.ok(darkened > 50, `text drew ${darkened} dark pixels`);
  assert.equal((text.result.data as any).watermarkWidth, 80);
  await assert.rejects(call('image-watermark', { input }), /text.*or a watermark image/);
  await assert.rejects(call('image-watermark', { input, text: 'x', watermark: logo }), /not both/);
  await assert.rejects(call('image-watermark', { input, text: 'x', opacity: 0 }), ToolError);
});

const darkPixels = (surface: Surface, x: number, y: number, w: number, h: number) => {
  const d = surface.context.getImageData(x, y, w, h).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i]! + d[i + 1]! + d[i + 2]! < 200) n++;
  return n;
};

test('meme-generator, add-caption and add-text-to-image', async () => {
  const input = await flat('cat.png', 200, 120, '#ffffff');
  const meme = await only('meme-generator', { input, topText: 'hello', bottomText: 'world' });
  assert.deepEqual([meme.image.width, meme.image.height], [200, 120]);
  assert.ok(darkPixels(meme.image, 0, 0, 200, 40) > 20); // black outline at the top
  assert.ok(darkPixels(meme.image, 0, 80, 200, 40) > 20); // and at the bottom
  assert.equal(darkPixels(meme.image, 0, 50, 200, 20), 0);
  assert.equal((meme.result.data as any).topText, 'HELLO');
  assert.equal(meme.file.name, 'cat-meme.png');
  await assert.rejects(call('meme-generator', { input }), /topText/);

  const below = await only('add-caption', { input, text: 'A caption', background: '#ff0000', color: '#000000' });
  const band = (below.result.data as any).band;
  assert.deepEqual([band.x, band.y, band.width], [0, 120, 200]);
  assert.equal(below.image.height, 120 + band.height);
  assert.deepEqual(pixel(below.image, 100, 60), WHITE);
  assert.deepEqual(pixel(below.image, 1, 121), RED);
  assert.ok(darkPixels(below.image, 0, 120, 200, band.height) > 10);
  const above = await only('add-caption', { input, text: 'Line one\nLine two', position: 'above', background: '#0000ff' });
  const bandAbove = (above.result.data as any).band;
  assert.equal(bandAbove.y, 0);
  assert.equal((above.result.data as any).lines.length, 2);
  assert.deepEqual(pixel(above.image, 1, 1), BLUE);
  assert.deepEqual(pixel(above.image, 100, bandAbove.height + 60), WHITE);
  await assert.rejects(call('add-caption', { input, text: '   ' }), /empty/);

  const placed = await only('add-text-to-image', { input, text: 'Hi', x: '10', y: '50%', color: '#000000', box: '#ff0000', fontSize: 20 });
  const block = (placed.result.data as any).block;
  assert.deepEqual([block.x, block.y], [10, 60]);
  assert.deepEqual(pixel(placed.image, block.x + block.width - 3, block.y + Math.floor(block.height / 2)), RED);
  assert.deepEqual(pixel(placed.image, 5, 5), WHITE);
  assert.ok(darkPixels(placed.image, block.x, block.y, block.width, block.height) > 5);
  const corner = await data('add-text-to-image', { input, text: 'Hi', position: 'bottom-right', margin: 0, fontSize: 20 });
  assert.equal(corner.block.x + corner.block.width, 200);
  assert.equal(corner.block.y + corner.block.height, 120);
  await assert.rejects(call('add-text-to-image', { input, text: 'Hi', x: '10' }), /both x and y/);
  await assert.rejects(call('add-text-to-image', { input, text: 'Hi', color: 'reddish' }), ToolError);
  // A block wholly off the picture would draw nothing: refused rather than reported as drawn.
  await assert.rejects(call('add-text-to-image', { input, text: 'Hi', x: '3000', y: '10' }), /wholly outside the 200x120 image/);
  await assert.rejects(call('add-text-to-image', { input, text: 'Hi', x: '150%', y: '10' }), /wholly outside/);
  assert.match((await call('add-text-to-image', { input, text: 'Hi', x: '190', y: '10', fontSize: 20 })).text, /cut off/);

  // Automatic meme size shrinks until the longest word fits on a line instead of splitting it.
  const words = await call('meme-generator', { input, topText: 'supercalifragilisticexpialidocious antidisestablishmentarianism' });
  const size = (words.data as any).fontSizes[0];
  const probe = graphics.create(1, 1).context;
  probe.font = `bold ${size}px sans-serif`;
  assert.ok(probe.measureText('SUPERCALIFRAGILISTICEXPIALIDOCIOUS').width <= 200 * 0.92 || size === 12, `size ${size}`);
});

test('text on images: a 100,000-character word is split quickly, and text taller than the image is refused', async () => {
  const input = await flat('cat.png', 200, 120, '#ffffff');
  const word = 'abcdefghij'.repeat(10_000);
  const started = Date.now();
  await assert.rejects(call('meme-generator', { input, topText: word }), /taller than the 200x120 image/);
  await assert.rejects(call('add-text-to-image', { input, text: word }), /taller than the 200x120 image/);
  assert.ok(Date.now() - started < 5_000, `took ${Date.now() - started} ms`);
  // A word too wide for one line is still split into full-width pieces.
  const split = await data('add-text-to-image', { input, text: 'W'.repeat(20), fontSize: 20 });
  assert.ok(split.lines.length >= 2);
  assert.equal(split.lines.join(''), 'W'.repeat(20));
});

test('code-to-image: panel on a backdrop, scaled', async () => {
  const code = 'function add(a, b) {\n\treturn a + b;\n}';
  const one = await only('code-to-image', { input: code, scale: 1, background: '#ff0000' });
  const two = await only('code-to-image', { input: code, scale: 2, background: '#ff0000' });
  assert.deepEqual([two.image.width, two.image.height], [one.image.width * 2, one.image.height * 2]);
  assert.deepEqual(pixel(one.image, 1, 1), RED);
  // The panel is the dark theme colour somewhere left of the text on the last line.
  assert.deepEqual(pixel(one.image, 48 + 6, one.image.height - 48 - 6), [0x1e, 0x21, 0x30, 255]);
  assert.equal((one.result.data as any).lines, 3);
  assert.equal(one.file.name, 'code.png');
  const light = await only('code-to-image', { input: code, scale: 1, theme: 'light', padding: 0, header: false, lineNumbers: true });
  assert.deepEqual(pixel(light.image, 1, 1), WHITE);
  assert.ok(darkPixels(light.image, 0, 0, light.image.width, light.image.height) > 30);
  await assert.rejects(call('code-to-image', { input: '  \n ' }), /no text/);
  await assert.rejects(call('code-to-image', { input: 'x', scale: 9 }), ToolError);
});

test('image-to-ascii: brightness mapped onto the ramp', async () => {
  const input = await fromRows('a.png', [[[0, 0, 0], [255, 255, 255], [128, 128, 128]], [[255, 255, 255], [0, 0, 0], [0, 0, 0, 0]]]);
  // ink = 1 - luma/255: black -> last character, white -> first (space), 128 -> floor(0.498 * 10) = 4 -> "=".
  assert.equal((await call('image-to-ascii', { input, width: 3, charAspect: 1 })).text, '@ =\n @');
  assert.equal((await call('image-to-ascii', { input, width: 3, charAspect: 1, invert: true })).text, ' @+\n@ @');
  assert.equal((await call('image-to-ascii', { input, width: 3, charAspect: 1, ramp: '.#' })).text, '#..\n.#.');
  const big = await flat('b.png', 40, 40, '#000000');
  const lines = (await call('image-to-ascii', { input: big, width: 20 })).text.split('\n');
  assert.equal(lines.length, 10); // 20 columns x 0.5 aspect
  assert.ok(lines.every((line) => line === '@'.repeat(20)));
  assert.equal((await data('image-to-ascii', { input, width: 80 })).columns, 3);
  await assert.rejects(call('image-to-ascii', { input, ramp: 'x' }), ToolError);
});

test('screenshot frames: the screenshot lands where the data says', async () => {
  const input = await flat('shot.png', 300, 200, '#ff0000');
  const plain = await only('screenshot-studio', { input, padding: 20, background: '#0000ff', radius: 0, shadow: false });
  assert.deepEqual([plain.image.width, plain.image.height], [340, 240]);
  assert.deepEqual(pixel(plain.image, 5, 5), BLUE);
  assert.deepEqual(pixel(plain.image, 20, 20), RED);
  assert.deepEqual(pixel(plain.image, 319, 219), RED);
  assert.deepEqual((plain.result.data as any).screen, { x: 20, y: 20, width: 300, height: 200 });
  assert.equal(plain.file.name, 'shot-framed.png');

  const gradient = await only('screenshot-studio', { input, padding: 40, background: '#000000, #ffffff' });
  assert.ok(pixel(gradient.image, 2, 2)[0]! < 40);
  assert.ok(pixel(gradient.image, gradient.image.width - 3, gradient.image.height - 3)[0]! > 215);
  const rounded = await only('screenshot-studio', { input, padding: 10, radius: 40, shadow: false, background: 'transparent' });
  assert.deepEqual(pixel(rounded.image, 11, 11), CLEAR); // inside the rounded-off corner
  assert.deepEqual(pixel(rounded.image, 160, 110), RED);

  for (const id of ['browser-mockup', 'macos-window-frame', 'windows-window-frame', 'phone-mockup', 'laptop-mockup']) {
    const framed = await only(id, { input, padding: 30, background: '#0000ff' });
    const screen = (framed.result.data as any).screen;
    assert.equal(screen.width, 300);
    assert.equal(screen.height, 200);
    assert.deepEqual(pixel(framed.image, screen.x + 150, screen.y + 100), RED, id);
    assert.deepEqual(pixel(framed.image, 0, 0), BLUE, id);
    assert.ok(framed.image.width >= 360 && framed.image.height > 260, id);
    // Something that is neither backdrop nor screenshot was drawn just above the screen.
    const above = pixel(framed.image, screen.x + 150, screen.y - 3);
    assert.notDeepEqual(above, RED, id);
    assert.notDeepEqual(above, BLUE, id);
    assert.equal('frame' in getTool(id)!.params, false);
    assert.match(framed.file.name, /^shot-(browser|macos|windows|phone|laptop)-frame\.png$/);
  }
  const titled = await data('browser-mockup', { input, title: 'example.com', theme: 'dark' });
  assert.equal(titled.frame, 'browser');
  await assert.rejects(call('screenshot-studio', { input, background: '#000, #fff, #f00' }), /one colour, or two/);
  await assert.rejects(call('screenshot-studio', { input, padding: -1 }), ToolError);
});

/** Read an ICO directory back. */
function readIco(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(4, true);
  return {
    reserved: view.getUint16(0, true), type: view.getUint16(2, true), count,
    entries: Array.from({ length: count }, (_, i) => {
      const at = 6 + i * 16;
      return { width: bytes[at]!, height: bytes[at + 1]!, colors: bytes[at + 2]!, reserved: bytes[at + 3]!, planes: view.getUint16(at + 4, true), bits: view.getUint16(at + 6, true), size: view.getUint32(at + 8, true), offset: view.getUint32(at + 12, true) };
    }),
  };
}

test('ICO container: header, directory and embedded PNGs', async () => {
  const ico = buildIco([{ size: 16, png: new Uint8Array([1, 2, 3]) }, { size: 256, png: new Uint8Array([4, 5]) }]);
  assert.deepEqual([...ico], [
    0, 0, 1, 0, 2, 0,
    16, 16, 0, 0, 1, 0, 32, 0, 3, 0, 0, 0, 38, 0, 0, 0,
    0, 0, 0, 0, 1, 0, 32, 0, 2, 0, 0, 0, 41, 0, 0, 0,
    1, 2, 3, 4, 5,
  ]);

  const input = await png('logo.png', 64, 64, (c) => { c.fillStyle = '#ff0000'; c.fillRect(0, 0, 64, 64); });
  const result = await call('image-to-ico', { input });
  assert.equal(result.files!.length, 1);
  assert.equal(result.files![0]!.name, 'logo.ico');
  assert.equal(result.files![0]!.type, 'image/x-icon');
  const bytes = result.files![0]!.bytes;
  const dir = readIco(bytes);
  assert.deepEqual([dir.reserved, dir.type, dir.count], [0, 1, 3]);
  assert.deepEqual(dir.entries.map((e) => e.width), [16, 32, 48]);
  let expected = 6 + 3 * 16;
  for (const entry of dir.entries) {
    assert.deepEqual([entry.height, entry.colors, entry.reserved, entry.planes, entry.bits], [entry.width, 0, 0, 1, 32]);
    assert.equal(entry.offset, expected);
    expected += entry.size;
    const embedded = bytes.subarray(entry.offset, entry.offset + entry.size);
    assert.deepEqual([...embedded.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const image = await graphics.decode(embedded);
    assert.deepEqual([image.width, image.height], [entry.width, entry.width]);
    assert.deepEqual(pixel(image, entry.width >> 1, entry.width >> 1), RED);
  }
  assert.equal(expected, bytes.length);
  const big = readIco((await call('image-to-ico', { input, sizes: '256, 64' })).files![0]!.bytes);
  assert.deepEqual(big.entries.map((e) => e.width), [64, 0]); // 0 stands for 256
  // The platform decoder reads the finished .ico too.
  const decoded = await graphics.decode(bytes).catch(() => undefined);
  if (decoded) assert.ok([16, 32, 48].includes(decoded.width));
  await assert.rejects(call('image-to-ico', { input, sizes: '16,512' }), /1 to 256/);
  await assert.rejects(call('image-to-ico', { input, sizes: 'big' }), ToolError);
});

test('favicon-generator, text-favicon and app-icon-generator: file sets', async () => {
  const input = await png('logo.png', 200, 100, (c) => { c.fillStyle = '#00ff00'; c.fillRect(0, 0, 200, 100); });
  const set = await call('favicon-generator', { input });
  const names = set.files!.map((f) => f.name);
  assert.deepEqual(names, ['favicon.ico', 'favicon-16x16.png', 'favicon-32x32.png', 'favicon-48x48.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'site.webmanifest']);
  const byName = (name: string) => set.files!.find((f) => f.name === name)!;
  const small = await open(byName('favicon-32x32.png'));
  assert.deepEqual([small.width, small.height], [32, 32]);
  assert.deepEqual(pixel(small, 16, 16), GREEN);
  assert.deepEqual(pixel(small, 16, 2), CLEAR); // 2:1 image padded to a square
  const touch = await open(byName('apple-touch-icon.png'));
  assert.deepEqual([touch.width, touch.height], [180, 180]);
  assert.deepEqual(pixel(touch, 90, 5), WHITE);
  assert.deepEqual(pixel(touch, 90, 90), GREEN);
  assert.equal((await open(byName('icon-512.png'))).width, 512);
  assert.equal(readIco(byName('favicon.ico').bytes).count, 3);
  const manifest = JSON.parse(new TextDecoder().decode(byName('site.webmanifest').bytes));
  assert.deepEqual(manifest.icons.map((icon: any) => icon.sizes), ['192x192', '512x512']);
  assert.match(set.text, /<link rel="icon" href="\/favicon\.ico" sizes="16x16 32x32 48x48">/);
  assert.match(set.text, /smaller than the largest icon/);
  const covered = await call('favicon-generator', { input, fit: 'cover' });
  assert.deepEqual(pixel(await open(covered.files![1]!), 8, 1), GREEN);

  const letter = await call('text-favicon', { input: 'G', background: '#ff0000', color: '#ffffff', shape: 'square' });
  assert.deepEqual(letter.files!.map((f) => f.name), names);
  const icon = await open(letter.files!.find((f) => f.name === 'icon-512.png')!);
  assert.deepEqual(pixel(icon, 4, 4), RED);
  const d = icon.context.getImageData(0, 0, 512, 512).data;
  let white = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 1]! > 200) white++;
  assert.ok(white > 2000, `letter drew ${white} light pixels`);
  const circle = await call('text-favicon', { input: 'ab', shape: 'circle' });
  assert.deepEqual(pixel(await open(circle.files!.find((f) => f.name === 'icon-192.png')!), 2, 2), CLEAR);
  await assert.rejects(call('text-favicon', { input: 'abcd' }), /one to three/);
  await assert.rejects(call('text-favicon', { input: '  ' }), ToolError);

  const app = await call('app-icon-generator', { input: await flat('app.png', 128, 128, '#0000ff'), sizes: '20, 40,60' });
  assert.deepEqual(app.files!.map((f) => f.name), ['app-20.png', 'app-40.png', 'app-60.png']);
  for (const [i, size] of [20, 40, 60].entries()) {
    const image = await open(app.files![i]!);
    assert.deepEqual([image.width, image.height], [size, size]);
    assert.deepEqual(pixel(image, size >> 1, size >> 1), BLUE);
  }
  const defaults = await call('app-icon-generator', { input: await flat('app.png', 1024, 1024, '#0000ff') });
  assert.deepEqual((defaults.data as any).files.map((f: any) => f.width), [48, 72, 96, 120, 144, 152, 167, 180, 192, 512, 1024]);
});

/** Split a GIF into its blocks and decode every frame's LZW data to palette indices. */
function readGif(bytes: Uint8Array) {
  const word = (at: number) => bytes[at]! | (bytes[at + 1]! << 8);
  const header = String.fromCharCode(...bytes.subarray(0, 6));
  const screen = { width: word(6), height: word(8), packed: bytes[10]! };
  let at = 13;
  const frames: { delay: number; packed: number; transparent: number; width: number; height: number; palette: number[][]; indices: number[] }[] = [];
  let loop: number | undefined;
  let control = { delay: 0, packed: 0, transparent: 0 };
  const subBlocks = (): number[] => {
    const out: number[] = [];
    for (;;) {
      const size = bytes[at++]!;
      if (size === 0) return out;
      for (let i = 0; i < size; i++) out.push(bytes[at++]!);
    }
  };
  for (;;) {
    const block = bytes[at++]!;
    if (block === 0x3b) break;
    if (block === 0x21) {
      const label = bytes[at++]!;
      if (label === 0xf9) {
        assert.equal(bytes[at], 4);
        control = { packed: bytes[at + 1]!, delay: word(at + 2), transparent: bytes[at + 4]! };
        at += 5;
        assert.equal(bytes[at++], 0);
      } else if (label === 0xff) {
        assert.equal(bytes[at], 11);
        assert.equal(String.fromCharCode(...bytes.subarray(at + 1, at + 12)), 'NETSCAPE2.0');
        at += 12;
        const body = subBlocks();
        assert.equal(body[0], 1);
        loop = body[1]! | (body[2]! << 8);
      } else throw new Error(`unexpected extension ${label}`);
      continue;
    }
    assert.equal(block, 0x2c);
    assert.deepEqual([word(at), word(at + 2)], [0, 0]);
    const [width, height, packed] = [word(at + 4), word(at + 6), bytes[at + 8]!];
    at += 9;
    assert.equal(packed & 0x80, 0x80);
    const entries = 2 << (packed & 7);
    const palette = Array.from({ length: entries }, (_, i) => [...bytes.subarray(at + i * 3, at + i * 3 + 3)]);
    at += entries * 3;
    const minCode = bytes[at++]!;
    frames.push({ ...control, width, height, palette, indices: lzwDecode(subBlocks(), minCode) });
  }
  assert.equal(at, bytes.length);
  return { header, screen, loop, frames };
}

function lzwDecode(input: number[], minCode: number): number[] {
  const clear = 1 << minCode;
  const end = clear + 1;
  let codeSize = minCode + 1;
  let table: number[][] = [];
  const reset = () => { table = Array.from({ length: clear + 2 }, (_, i) => (i < clear ? [i] : [])); codeSize = minCode + 1; };
  reset();
  const out: number[] = [];
  let bit = 0;
  let previous: number[] | undefined;
  for (;;) {
    let code = 0;
    for (let i = 0; i < codeSize; i++, bit++) code |= ((input[bit >> 3]! >> (bit & 7)) & 1) << i;
    if (code === clear) { reset(); previous = undefined; continue; }
    if (code === end) break;
    let entry: number[];
    if (code < table.length) entry = table[code]!;
    else { assert.equal(code, table.length); entry = [...previous!, previous![0]!]; }
    out.push(...entry);
    if (previous && table.length < 4096) {
      table.push([...previous, entry[0]!]);
      if (table.length === 1 << codeSize && codeSize < 12) codeSize++;
    }
    previous = entry;
  }
  return out;
}

test('GIF LZW: round-trips through an independent decoder', () => {
  const cases: [Uint8Array, number][] = [
    [Uint8Array.from([0, 1, 0, 1, 0, 1, 0, 1, 1, 1, 1, 0]), 2],
    [new Uint8Array(5000).fill(3), 2], // long runs
    [Uint8Array.from({ length: 70000 }, (_, i) => (i * 7919 + (i >> 3) * 31) % 256), 8], // fills the 4096-code table and resets
    [Uint8Array.from({ length: 300 }, (_, i) => i % 2), 2],
    [new Uint8Array(0), 2],
    [Uint8Array.from([5]), 3],
  ];
  for (const [indices, minCode] of cases) assert.deepEqual(lzwDecode([...lzwEncode(indices, minCode)], minCode), [...indices]);
  // Known answer, worked by hand at a 2-bit minimum code size: the codes are clear(4) 1 6 6 as 3 bits each,
  // then 2 9 9 end(5) as 4 bits each, packed low bit first.
  assert.deepEqual([...lzwEncode(Uint8Array.from([1, 1, 1, 1, 1, 2, 2, 2, 2, 2]), 2)], [0x8c, 0x2d, 0x99, 0x05]);
});

test('gif-maker: block structure, palettes, timing and decoded pixels', async () => {
  const one = await png('f1.png', 6, 4, (c) => { c.fillStyle = '#ff0000'; c.fillRect(0, 0, 6, 4); c.fillStyle = '#0000ff'; c.fillRect(0, 0, 2, 2); });
  const two = await flat('f2.png', 6, 4, '#00ff00');
  const three = await png('f3.png', 6, 4, (c) => { c.fillStyle = '#ffffff'; c.fillRect(3, 0, 3, 4); });
  const result = await call('gif-maker', { inputs: [one, two, three], delay: 250 });
  const file = result.files![0]!;
  assert.equal(file.name, 'f1-animated.gif');
  assert.equal(file.type, 'image/gif');
  const gif = readGif(file.bytes);
  assert.equal(gif.header, 'GIF89a');
  assert.deepEqual([gif.screen.width, gif.screen.height], [6, 4]);
  assert.equal(gif.screen.packed & 0x80, 0); // no global palette
  assert.equal(gif.loop, 0);
  assert.equal(gif.frames.length, 3);
  assert.deepEqual(gif.frames.map((f) => f.delay), [25, 25, 25]);
  const colors = (frame: (typeof gif.frames)[number]) => frame.indices.map((i) => (frame.packed & 1 && i === frame.transparent ? 'clear' : frame.palette[i]!.join(',')));
  const first = colors(gif.frames[0]!);
  assert.equal(first.length, 24);
  assert.equal(first[0], '0,0,255');
  assert.equal(first[2], '255,0,0');
  assert.equal(first[6 + 1], '0,0,255');
  assert.equal(first[12], '255,0,0');
  assert.ok(colors(gif.frames[1]!).every((c) => c === '0,255,0'));
  const third = colors(gif.frames[2]!);
  assert.equal(third[0], 'clear');
  assert.equal(third[5], '255,255,255');
  assert.equal(gif.frames[2]!.packed, 0x09); // transparent flag, disposal 2
  // Frame 3 has clear pixels, so the frames before it are cleared too: the green frame must not show through it.
  assert.equal(gif.frames[0]!.packed, 0x08);
  assert.equal(gif.frames[1]!.packed, 0x08);
  const opaque = readGif((await call('gif-maker', { inputs: [one, two] })).files![0]!.bytes);
  assert.deepEqual(opaque.frames.map((f) => f.packed), [0x04, 0x04]); // nothing clear: frames are left in place
  assert.match(result.text, /3 frames, 250 ms each, loops forever/);
  assert.match(result.text, /kept exactly/);
  // The platform decoder shows the first frame.
  const decoded = await graphics.decode(file.bytes);
  assert.deepEqual([decoded.width, decoded.height], [6, 4]);
  assert.deepEqual(pixel(decoded, 0, 0), BLUE);
  assert.deepEqual(pixel(decoded, 5, 3), RED);

  // More than 256 colours: reduced by median cut, still decodable, close to the source.
  const rich = await png('rich.png', 64, 64, (c) => {
    const image = c.createImageData(64, 64);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) image.data.set([x * 4, y * 4, 128, 255], (y * 64 + x) * 4);
    c.putImageData(image, 0, 0);
  });
  const still = await call('gif-maker', { inputs: [rich], loop: false });
  assert.equal(still.files![0]!.name, 'rich.gif');
  assert.match(still.text, /reduced to 256 colours/);
  const parsed = readGif(still.files![0]!.bytes);
  assert.equal(parsed.loop, undefined);
  assert.equal(parsed.frames[0]!.palette.length, 256);
  assert.equal(parsed.frames[0]!.indices.length, 64 * 64);
  const richDecoded = await graphics.decode(still.files![0]!.bytes);
  for (const [x, y] of [[0, 0], [63, 63], [10, 50], [40, 7]] as const) {
    const [r, g, b] = pixel(richDecoded, x, y);
    assert.ok(Math.abs(r! - x * 4) <= 16 && Math.abs(g! - y * 4) <= 16 && Math.abs(b! - 128) <= 16, `pixel ${x},${y} = ${r},${g},${b}`);
    const entry = parsed.frames[0]!.palette[parsed.frames[0]!.indices[y * 64 + x]!]!;
    assert.deepEqual([r, g, b], entry);
  }
  const resized = readGif((await call('gif-maker', { inputs: [one, await flat('wide.png', 12, 4, '#000000')], width: 3, background: '#ffffff' })).files![0]!.bytes);
  assert.deepEqual([resized.screen.width, resized.screen.height, resized.frames.length], [3, 2, 2]);
  await assert.rejects(call('gif-maker', { inputs: [one], delay: 5 }), ToolError);
  await assert.rejects(call('gif-maker', { inputs: [one], background: 'x' }), ToolError);
});

test('background removal: flat colour, white, ink and chroma key', async () => {
  // White canvas, red ring, white hole in the middle.
  const ring = await png('ring.png', 20, 20, (c) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, 20, 20);
    c.fillStyle = '#ff0000'; c.fillRect(5, 5, 10, 10);
    c.fillStyle = '#ffffff'; c.fillRect(8, 8, 4, 4);
  });
  const flood = await only('remove-background', { input: ring });
  assert.deepEqual(pixel(flood.image, 0, 0), CLEAR);
  assert.deepEqual(pixel(flood.image, 6, 6), RED);
  assert.deepEqual(pixel(flood.image, 9, 9), WHITE); // enclosed white is kept
  assert.equal((flood.result.data as any).clearedPixels, 300);
  assert.equal((flood.result.data as any).color, '#ffffff');
  assert.equal(flood.file.name, 'ring-transparent.png');
  // Remove White Background keeps enclosed white by default too; scope everywhere clears it.
  assert.deepEqual(pixel((await only('remove-white-background', { input: ring })).image, 9, 9), WHITE);
  const everywhere = await only('remove-white-background', { input: ring, scope: 'everywhere' });
  assert.deepEqual(pixel(everywhere.image, 9, 9), CLEAR);
  assert.deepEqual(pixel(everywhere.image, 6, 6), RED);
  assert.equal((everywhere.result.data as any).clearedPixels, 316);
  assert.equal('color' in getTool('remove-white-background')!.params, false);
  const connected = await only('remove-white-background', { input: ring, scope: 'connected', trim: true });
  assert.deepEqual([connected.image.width, connected.image.height], [10, 10]);
  assert.deepEqual(pixel(connected.image, 4, 4), WHITE);
  const keyed = await only('remove-background', { input: ring, color: '#ff0000', scope: 'everywhere' });
  assert.deepEqual(pixel(keyed.image, 6, 6), CLEAR);
  assert.deepEqual(pixel(keyed.image, 0, 0), WHITE);

  // Tolerance and soft edge: 245 is 10 away from white, 225 is 30 away.
  const greys = await fromRows('greys.png', [[[255, 255, 255], [245, 245, 245], [225, 225, 225], [0, 0, 0]]]);
  const hard = await only('remove-white-background', { input: greys, tolerance: 10 });
  assert.deepEqual([pixel(hard.image, 1, 0)[3], pixel(hard.image, 2, 0)[3], pixel(hard.image, 3, 0)[3]], [0, 255, 255]);
  const soft = await only('remove-white-background', { input: greys, tolerance: 10, softness: 40 });
  assert.deepEqual([pixel(soft.image, 1, 0)[3], pixel(soft.image, 2, 0)[3], pixel(soft.image, 3, 0)[3]], [0, 128, 255]); // (30 - 10) / 40 = 0.5
  await assert.rejects(call('remove-background', { input: await png('e.png', 4, 4, () => {}) }), /cannot be detected/);
  await assert.rejects(call('remove-background', { input: ring, tolerance: 300 }), ToolError);
  // Nothing to remove: refused with advice instead of an unchanged copy.
  await assert.rejects(call('remove-white-background', { input: await flat('dark.png', 4, 4, '#202020') }), /No background of #ffffff/);

  // Signature: dark strokes on light paper, trimmed to the ink.
  const paper = await png('sig.png', 30, 20, (c) => {
    c.fillStyle = '#f4f1e8'; c.fillRect(0, 0, 30, 20);
    c.fillStyle = '#1a1a40'; c.fillRect(10, 6, 12, 3);
  });
  const ink = await only('signature-extractor', { input: paper });
  assert.deepEqual([ink.image.width, ink.image.height], [12, 3]);
  assert.deepEqual(pixel(ink.image, 0, 0), [0x1a, 0x1a, 0x40, 255]);
  assert.deepEqual((ink.result.data as any).trimmedTo, { x: 10, y: 6, width: 12, height: 3 });
  const recoloured = await only('signature-extractor', { input: paper, ink: '#0000ff', trim: false });
  assert.deepEqual([recoloured.image.width, recoloured.image.height], [30, 20]);
  assert.deepEqual(pixel(recoloured.image, 11, 7), BLUE);
  assert.deepEqual(pixel(recoloured.image, 0, 0), CLEAR);
  await assert.rejects(call('signature-extractor', { input: await flat('blank.png', 5, 5, '#ffffff') }), /no ink/);

  // Chroma key: G - max(R, B). Pure green 255, olive (120,150,60) 30, fringe (100,170,90) 70.
  const screen = await fromRows('gs.png', [[[0, 255, 0], [255, 0, 0], [120, 150, 60], [100, 170, 90], [30, 30, 200]]]);
  const key = await only('green-screen-remover', { input: screen });
  assert.deepEqual(pixel(key.image, 0, 0), CLEAR);
  assert.deepEqual(pixel(key.image, 1, 0), RED);
  assert.deepEqual(pixel(key.image, 2, 0), [120, 120, 60, 255]); // kept, green lowered to max(R, B)
  assert.equal(pixel(key.image, 3, 0)[3], 64); // 1 - (70 - 40) / 40 = 0.25
  assert.deepEqual(pixel(key.image, 4, 0), [30, 30, 200, 255]);
  const raw = await only('green-screen-remover', { input: screen, despill: false, softness: 0 });
  assert.deepEqual(pixel(raw.image, 2, 0), [120, 150, 60, 255]);
  assert.deepEqual(pixel(raw.image, 3, 0), CLEAR);
  const blue = await only('green-screen-remover', { input: screen, screen: 'blue' });
  assert.deepEqual(pixel(blue.image, 4, 0), CLEAR);
  assert.deepEqual(pixel(blue.image, 0, 0), GREEN);
});

test('social image presets: every tool makes the size its description states', async () => {
  const input = await png('wide.png', 400, 200, (c) => { c.fillStyle = '#ff0000'; c.fillRect(0, 0, 200, 200); c.fillStyle = '#0000ff'; c.fillRect(200, 0, 200, 200); });
  const expected: Record<string, [number, number]> = {
    'instagram-post-image': [1080, 1080], 'instagram-story-image': [1080, 1920], 'linkedin-banner-image': [1584, 396], 'linkedin-post-image': [1200, 627],
    'og-image-maker': [1200, 630], 'profile-picture-maker': [400, 400], 'x-header-image': [1500, 500], 'x-post-image': [1600, 900],
    'youtube-banner-image': [2560, 1440], 'youtube-thumbnail-image': [3840, 2160],
  };
  for (const [id, [width, height]] of Object.entries(expected)) {
    const tool = getTool(id)!;
    assert.equal(tool.category, 'social');
    assert.ok(tool.description.includes(`${width}x${height} pixels`), id);
    assert.equal('platform' in tool.params, false);
    const made = await only(id, { input });
    assert.deepEqual([made.image.width, made.image.height], [width, height], id);
    assert.deepEqual(pixel(made.image, 5, height >> 1)[3], 255, id);
  }
  // cover crops around the centre: left red, right blue; gravity left keeps only red on a square.
  const square = await only('instagram-post-image', { input, width: 100, height: 100 });
  assert.deepEqual(pixel(square.image, 10, 50), RED);
  assert.deepEqual(pixel(square.image, 90, 50), BLUE);
  assert.equal(square.file.name, 'wide-100x100.png');
  assert.deepEqual(pixel((await only('instagram-post-image', { input, width: 100, height: 100, gravity: 'left' })).image, 90, 50), RED);
  const contained = await only('instagram-post-image', { input, width: 100, height: 100, fit: 'contain', background: '#00ff00' });
  assert.deepEqual(pixel(contained.image, 50, 5), GREEN);
  assert.deepEqual(pixel(contained.image, 10, 50), RED);
  const avatar = await only('profile-picture-maker', { input, shape: 'circle' });
  assert.deepEqual(pixel(avatar.image, 2, 2), CLEAR);
  assert.deepEqual(pixel(avatar.image, 100, 200), RED);
  const jpeg = await call('og-image-maker', { input, format: 'jpeg' });
  assert.equal(jpeg.files![0]!.name, 'wide-og-image.jpg');
  assert.deepEqual([...jpeg.files![0]!.bytes.subarray(0, 2)], [0xff, 0xd8]);
  const any = await only('social-image-resizer', { input, platform: 'pinterest-pin' });
  assert.deepEqual([any.image.width, any.image.height], [1000, 1500]);
  await assert.rejects(call('social-image-resizer', { input, platform: 'myspace' }), ToolError);
  await assert.rejects(call('og-image-maker', { input, width: 9000 }), ToolError);
});

test('youtube banner: JPEG by default, and a warning when the file is over YouTube\'s 6 MB', async () => {
  // Noise does not compress: as PNG at 2560x1440 it is about 11 MB, over the cap of YouTube Help's "Manage your channel branding".
  const noise = await png('noise.png', 2560, 1440, (c) => {
    const image = c.createImageData(2560, 1440);
    let seed = 1;
    for (let i = 0; i < image.data.length; i++) { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; image.data[i] = i % 4 === 3 ? 255 : seed >>> 24; }
    c.putImageData(image, 0, 0);
  });
  const jpeg = await only('youtube-banner-image', { input: noise });
  assert.equal(jpeg.file.type, 'image/jpeg');
  const big = await only('youtube-banner-image', { input: noise, format: 'png' });
  assert.ok(big.file.bytes.length > 6e6, `${big.file.bytes.length}`);
  assert.match(big.result.text, /over YouTube's 6 MB limit for banners/);
  assert.equal((big.result.data as { overLimit: boolean }).overLimit, true);
  // A round banner keeps its transparent corners, so auto stays PNG.
  assert.equal((await only('youtube-banner-image', { input: noise, shape: 'circle' })).file.type, 'image/png');
});

/** Draw a QR symbol the way a generator would: square modules with a quiet zone. */
async function qrImage(symbol: QrSymbol, scale: number, margin: number, dark = '#000000', light = '#ffffff'): Promise<FileData> {
  const side = (symbol.size + margin * 2) * scale;
  return png('qr.png', side, side, (c) => {
    c.fillStyle = light; c.fillRect(0, 0, side, side);
    c.fillStyle = dark;
    symbol.modules.forEach((row, y) => row.forEach((on, x) => { if (on) c.fillRect((x + margin) * scale, (y + margin) * scale, scale, scale); }));
  });
}
const utf8 = (text: string) => new TextEncoder().encode(text);
/** A payload that fills a given version at a level. */
const payloadFor = (version: number, level: (typeof ECC_LEVELS)[number]) => {
  const size = byteCapacity(version, level);
  return Array.from({ length: size }, (_, i) => String.fromCharCode(33 + ((i * 7 + version) % 90))).join('');
};

test('QR decoding: Reed-Solomon correction and segment parsing (known answers)', () => {
  // "HELLO WORLD" at version 1-Q: the widely published codewords, with their 10 error-correction codewords.
  const hello = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236];
  assert.equal(new TextDecoder().decode(parseSegments(hello, 1)), 'HELLO WORLD');
  // ISO/IEC 18004 numeric example: "01234567" -> 0001 0000001000 0000001100 0101011001 1000011, then terminator.
  assert.equal(new TextDecoder().decode(parseSegments([0b00010000, 0b00100000, 0b00001100, 0b01010110, 0b01100001, 0b10000000], 1)), '01234567');
  assert.equal(new TextDecoder().decode(parseSegments([0x40, 0x26, 0x86, 0x90], 1)), 'hi'); // byte mode, count 2
  assert.throws(() => parseSegments([0x80, 0x10], 1), /Kanji/);

  const block = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17, 196, 35, 39, 119, 235, 215, 231, 226, 93, 23];
  assert.equal(rsCorrect([...block], 10), 0);
  const damaged = [...block];
  for (const at of [0, 7, 15, 20, 25]) damaged[at]! ^= 0x5a + at;
  assert.equal(rsCorrect(damaged, 10), 5);
  assert.deepEqual(damaged, block);
  const ruined = [...block];
  for (const at of [0, 3, 7, 11, 15, 20]) ruined[at]! ^= 0x11 + at;
  assert.equal(rsCorrect(ruined, 10), -1);
});

test('QR decoding: every version and level of the encoder reads back', () => {
  for (const level of ECC_LEVELS) {
    for (let version = 1; version <= 40; version++) {
      const payload = payloadFor(version, level);
      const symbol = encodeQr(utf8(payload), level);
      assert.equal(symbol.version, version);
      const reading = decodeModules(symbol.modules);
      assert.ok(reading, `version ${version}-${level}`);
      assert.equal(new TextDecoder().decode(reading.bytes), payload, `version ${version}-${level}`);
      assert.deepEqual([reading.version, reading.level, reading.mask, reading.corrected], [version, level, symbol.mask, 0]);
    }
  }
  for (let mask = 0; mask < 8; mask++) {
    const reading = decodeModules(encodeQr(utf8('mask check'), 'M', { mask }).modules);
    assert.equal(reading?.mask, mask);
    assert.equal(new TextDecoder().decode(reading!.bytes), 'mask check');
  }
  assert.equal(decodeModules(Array.from({ length: 20 }, () => new Array<boolean>(20).fill(false))), undefined);
});

test('qr-scanner: reads images across versions, levels, scales and quiet zones', async () => {
  const cases: [number, (typeof ECC_LEVELS)[number], number, number][] = [
    [1, 'L', 1, 4], [1, 'H', 8, 4], [2, 'M', 3, 0], [3, 'Q', 5, 2], [5, 'H', 4, 4], [7, 'L', 2, 4], [10, 'M', 3, 1],
    [14, 'Q', 2, 4], [20, 'H', 2, 4], [25, 'L', 1, 4], [32, 'M', 2, 2], [40, 'L', 1, 4], [40, 'H', 3, 4],
  ];
  for (const [version, level, scale, margin] of cases) {
    const payload = payloadFor(version, level);
    const symbol = encodeQr(utf8(payload), level);
    const result = await call('qr-scanner', { input: await qrImage(symbol, scale, margin) });
    assert.equal(result.text, payload, `version ${version}-${level} scale ${scale} margin ${margin}`);
    const d = result.data as any;
    assert.deepEqual([d.version, d.errorCorrection, d.mask, d.modules, d.correctedCodewords], [version, level, symbol.mask, symbol.size, 0]);
  }
  const text = 'https://example.com/päth?q=1&r=✓';
  const symbol = encodeQr(utf8(text), 'M');
  const base = await qrImage(symbol, 6, 4);
  assert.equal((await call('qr-scanner', { input: base })).text, text);
  assert.equal((await data('qr-scanner', { input: base })).encoding, 'utf-8');

  // Smooth non-integer upscaling, as a resized screenshot would have.
  const source = await open(base);
  for (const side of [Math.round(source.width * 1.37), Math.round(source.width * 2.5), Math.round(source.width * 0.61)]) {
    const resized = await png('r.png', side, side, (c) => { c.imageSmoothingEnabled = true; c.drawImage(source.source, 0, 0, side, side); });
    assert.equal((await call('qr-scanner', { input: resized })).text, text, `resized to ${side}`);
  }
  // Inside a larger picture, in other colours, turned, mirrored and inverted.
  const embedded = await png('page.png', 600, 400, (c) => {
    c.fillStyle = '#f5f0e6'; c.fillRect(0, 0, 600, 400);
    c.fillStyle = '#334455'; c.fillRect(20, 20, 200, 30); c.fillRect(20, 70, 120, 12);
    c.drawImage(source.source, 330, 120);
  });
  assert.equal((await call('qr-scanner', { input: embedded })).text, text);
  assert.equal((await call('qr-scanner', { input: await qrImage(symbol, 4, 4, '#1d3557', '#f1faee') })).text, text);
  for (const turns of [1, 2, 3]) {
    const turned = await png('t.png', source.width, source.height, (c) => {
      c.translate(source.width / 2, source.height / 2); c.rotate((turns * Math.PI) / 2); c.drawImage(source.source, -source.width / 2, -source.height / 2);
    });
    assert.equal((await call('qr-scanner', { input: turned })).text, text, `turned ${turns * 90}`);
  }
  const mirrored = await png('m.png', source.width, source.height, (c) => { c.translate(source.width, 0); c.scale(-1, 1); c.drawImage(source.source, 0, 0); });
  assert.equal((await call('qr-scanner', { input: mirrored })).text, text);
  const inverted = await data('qr-scanner', { input: await qrImage(symbol, 4, 4, '#ffffff', '#000000') });
  assert.deepEqual([inverted.text, inverted.inverted], [text, true]);

  // Damage: a blot over part of the data area is repaired by error correction.
  const sturdy = encodeQr(utf8('error correction at work'), 'H');
  const clean = await open(await qrImage(sturdy, 6, 4));
  const damagedFile = await png('d.png', clean.width, clean.height, (c) => {
    c.drawImage(clean.source, 0, 0);
    c.fillStyle = '#ffffff';
    c.fillRect((4 + sturdy.size - 6) * 6, (4 + sturdy.size - 9) * 6, 5 * 6, 5 * 6);
  });
  const repaired = await data('qr-scanner', { input: damagedFile });
  assert.equal(repaired.text, 'error correction at work');
  assert.ok(repaired.correctedCodewords > 0);

  await assert.rejects(call('qr-scanner', { input: await flat('none.png', 80, 80, '#ffffff') }), /No readable QR code/);
  const stripes = await png('stripes.png', 64, 64, (c) => { c.fillStyle = '#fff'; c.fillRect(0, 0, 64, 64); c.fillStyle = '#000'; for (let i = 0; i < 64; i += 4) c.fillRect(i, 0, 2, 64); });
  await assert.rejects(call('qr-scanner', { input: stripes }), /No readable QR code/);
});

test('examples fixtures: exact pixels of the outputs the worked examples only size-check', async () => {
  // Values worked out by hand from the 64x48 fixture (red left half, blue right half, white 8x8 at 4,4).
  const { fixtures } = await import('../src/examples/fixtures.ts');
  await import('../src/examples/compose.ts');
  const fixture = (name: string) => fixtures[name]!(platform);
  const input = await fixture('png');

  const covered = (await only('image-redact', { input, regions: '4,4,8,8', method: 'solid', color: '#000000' })).image;
  assert.deepEqual([pixel(covered, 4, 4), pixel(covered, 11, 11), pixel(covered, 12, 12)], [BLACK, BLACK, RED]);
  // The 8x8 block at (0,0) holds 16 white pixels of 64: G and B average 63.75.
  const blocks = (await only('image-pixelate', { input, strength: 8 })).image;
  assert.deepEqual([pixel(blocks, 0, 0), pixel(blocks, 8, 8), pixel(blocks, 16, 16)], [[255, 64, 64, 255], [255, 64, 64, 255], RED]);
  const grey = (await only('image-filters', { input, filter: 'grayscale' })).image;
  assert.deepEqual([pixel(grey, 0, 0), pixel(grey, 40, 0)], [[54, 54, 54, 255], [18, 18, 18, 255]]);
  // Machado 2009 deuteranopia in linear RGB, computed separately in Python: red -> (163,144,0), blue -> (0,61,251).
  const deutan = (await only('color-blindness-simulator', { input, type: 'deuteranopia' })).image;
  assert.deepEqual([pixel(deutan, 0, 0), pixel(deutan, 40, 0), pixel(deutan, 5, 5)], [[163, 144, 0, 255], [0, 61, 251, 255], WHITE]);
  const palette = (await only('image-palette', { input, count: 3, swatchSize: 20 })).image;
  assert.deepEqual([pixel(palette, 0, 0), pixel(palette, 25, 5), pixel(palette, 45, 5)], [BLUE, RED, WHITE]);

  // Diff: the 4 changed pixels in the highlight colour, a matching red pixel as pale grey round(255 - (255 - 54.213) / 4) = 205.
  const diff = (await only('image-compare', { inputs: [input, await fixture('compose-changed')] })).image;
  assert.deepEqual([pixel(diff, 40, 10), pixel(diff, 41, 11), pixel(diff, 0, 0)], [[255, 0, 255, 255], [255, 0, 255, 255], [205, 205, 205, 255]]);

  const logo = await fixture('compose-logo');
  const connected = (await only('remove-background', { input: logo })).image;
  assert.deepEqual([pixel(connected, 0, 0), pixel(connected, 10, 10), pixel(connected, 18, 13)], [CLEAR, [29, 78, 216, 255], WHITE]);
  const everywhere = (await only('remove-white-background', { input: logo, scope: 'everywhere' })).image;
  assert.deepEqual([pixel(everywhere, 0, 0), pixel(everywhere, 18, 13)], [CLEAR, CLEAR]);
  const ink = (await only('signature-extractor', { input: await fixture('compose-signature'), ink: '#1d4ed8', trim: false })).image;
  assert.deepEqual([pixel(ink, 5, 8), pixel(ink, 0, 0)], [[29, 78, 216, 255], CLEAR]);
  const keyed = (await only('green-screen-remover', { input: await fixture('compose-green'), trim: true })).image;
  assert.deepEqual([keyed.width, keyed.height, pixel(keyed, 0, 0), pixel(keyed, 9, 9)], [10, 10, RED, RED]);

  const framed = (await only('screenshot-studio', { input, padding: 32 })).image;
  assert.deepEqual(pixel(framed, 32, 52), RED);
});
