import { PDFDocument, rgb } from 'pdf-lib';
import type { Examples } from './types.ts';
import { addFixture, fixtures } from './fixtures.ts';
import { buildIco } from '../engines/compose/icon.ts';
import { buildGif, indexFrame } from '../engines/compose/gif.ts';
import { encodeApng, encodeWebpAnimation, type Frame } from '../engines/images/animation.ts';
import { newRaster, type Raster } from '../engines/images/pixels.ts';

const solid = (width: number, height: number, rgba: number[]): Raster => {
  const raster = newRaster(width, height);
  for (let i = 0; i < raster.data.length; i += 4) raster.data.set(rgba, i);
  return raster;
};

// 8 x 6 TGA, run-length encoded 32-bit, stored bottom row first: the top three rows red, the bottom three blue.
addFixture('tga', async () => {
  const header = [0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 6, 0, 32, 8];
  const run = (bgra: number[]) => [0x80 | 7, ...bgra]; // one packet of 8 equal pixels per row
  const rows = [...Array(3).fill(run([255, 0, 0, 255])), ...Array(3).fill(run([0, 0, 255, 255]))].flat();
  return { name: 'texture.tga', type: 'image/x-tga', bytes: Uint8Array.from([...header, ...rows]) };
});

// 8 x 8 DXT1 (BC1): the top two blocks are colour 0 (red), the bottom two colour 1 (blue).
addFixture('dds', async () => {
  const bytes = new Uint8Array(128 + 4 * 8);
  const view = new DataView(bytes.buffer);
  bytes.set([0x44, 0x44, 0x53, 0x20]);
  view.setUint32(4, 124, true);
  view.setUint32(8, 0x1007, true);
  view.setUint32(12, 8, true);
  view.setUint32(16, 8, true);
  view.setUint32(76, 32, true);
  view.setUint32(80, 0x4, true);
  bytes.set([0x44, 0x58, 0x54, 0x31], 84);
  for (let block = 0; block < 4; block++) {
    const at = 128 + block * 8;
    view.setUint16(at, 0xf800, true); // red
    view.setUint16(at + 2, 0x001f, true); // blue
    view.setUint32(at + 4, block < 2 ? 0 : 0x55555555, true);
  }
  return { name: 'texture.dds', type: 'image/vnd.ms-dds', bytes };
});

// An icon with 16 x 16 and 32 x 32 PNG images.
addFixture('ico', async (platform) => {
  const graphics = platform.graphics!;
  const image = async (size: number) => {
    const surface = graphics.create(size, size);
    surface.context.fillStyle = '#2563eb';
    surface.context.fillRect(0, 0, size, size);
    return { size, png: await graphics.encode(surface, 'png') };
  };
  return { name: 'favicon.ico', type: 'image/x-icon', bytes: buildIco([await image(16), await image(32)]) };
});

// A raw PPM, 3 x 2: red, green, blue over white, grey, black.
addFixture('ppm', async () => {
  const head = new TextEncoder().encode('P6\n# made by hand\n3 2\n255\n');
  const pixels = [255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 128, 128, 128, 0, 0, 0];
  return { name: 'plot.ppm', type: 'image/x-portable-pixmap', bytes: Uint8Array.from([...head, ...pixels]) };
});

/** PackBits with literal packets only, which every reader accepts. */
const packRow = (row: number[]) => [row.length - 1, ...row];

// A 6 x 4 RGB PSD with three layers and a merged image (left half red, right half green), stored run-length encoded.
addFixture('psd', async () => {
  const out: number[] = [];
  const u16 = (v: number) => out.push((v >> 8) & 0xff, v & 0xff);
  const u32 = (v: number) => out.push((v >>> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff);
  const text = (s: string) => out.push(...Array.from(s, (c) => c.charCodeAt(0)));
  text('8BPS'); u16(1); out.push(0, 0, 0, 0, 0, 0); u16(4); u32(4); u32(6); u16(8); u16(3);
  u32(0); // colour mode data
  u32(0); // image resources
  const layers = [
    { name: 'Base', top: 0, left: 0, w: 6, h: 4, rgb: [255, 0, 0], hidden: false },
    { name: 'Dot', top: 1, left: 2, w: 2, h: 2, rgb: [0, 255, 0], hidden: false },
    { name: 'Hidden', top: 0, left: 5, w: 1, h: 1, rgb: [0, 0, 255], hidden: true },
  ];
  const info: number[] = [];
  const iu16 = (v: number) => info.push((v >> 8) & 0xff, v & 0xff);
  const iu32 = (v: number) => info.push((v >>> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff);
  iu16(0x10000 - layers.length); // negative count: the merged image has transparency
  for (const layer of layers) {
    iu32(layer.top); iu32(layer.left); iu32(layer.top + layer.h); iu32(layer.left + layer.w);
    iu16(4);
    for (const id of [0xffff, 0, 1, 2]) { iu16(id); iu32(2 + layer.w * layer.h); }
    info.push(...Array.from('8BIMnorm', (c) => c.charCodeAt(0)), 255, 0, layer.hidden ? 2 : 0, 0);
    const name = [layer.name.length, ...Array.from(layer.name, (c) => c.charCodeAt(0))];
    while (name.length % 4) name.push(0);
    iu32(8 + name.length); iu32(0); iu32(0); info.push(...name);
  }
  for (const layer of layers) {
    for (const value of [255, ...layer.rgb]) { iu16(0); for (let n = 0; n < layer.w * layer.h; n++) info.push(value); }
  }
  if (info.length % 2) info.push(0);
  u32(4 + info.length + 4);
  u32(info.length);
  out.push(...info);
  u32(0); // global layer mask
  u16(1); // merged image: PackBits
  const planes = [[255, 255, 255, 0, 0, 0], [0, 0, 0, 255, 255, 255], [0, 0, 0, 0, 0, 0], [255, 255, 255, 255, 255, 255]];
  for (let c = 0; c < 4; c++) for (let y = 0; y < 4; y++) u16(packRow(planes[c]!).length);
  for (let c = 0; c < 4; c++) for (let y = 0; y < 4; y++) out.push(...packRow(planes[c]!));
  return { name: 'design.psd', type: 'image/vnd.adobe.photoshop', bytes: Uint8Array.from(out) };
});

// An Illustrator-style file: a PDF of one 200 x 100 point artboard, named .ai.
addFixture('ai', async () => {
  const doc = await PDFDocument.create();
  doc.setCreationDate(new Date(Date.UTC(2020, 0, 1)));
  doc.setModificationDate(new Date(Date.UTC(2020, 0, 1)));
  const page = doc.addPage([200, 100]);
  page.drawRectangle({ x: 20, y: 20, width: 160, height: 60, color: rgb(0.9, 0.3, 0.1) });
  return { name: 'logo.ai', type: 'application/illustrator', bytes: await doc.save({ useObjectStreams: false }) };
});

const SVG_ART = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" width="120mm" height="60mm" viewBox="0 0 240 120">
  <style>.accent { fill: tomato; stroke: #333; stroke-width: 2 }</style>
  <rect width="240" height="120" rx="12" fill="#f4f1ea"/>
  <g transform="translate(20 20)">
    <circle class="accent" cx="40" cy="40" r="30"/>
    <path d="M90 70 L130 10 A20 20 0 0 1 170 10 Q190 40 170 70 Z" fill="none" stroke="navy" stroke-width="3" stroke-dasharray="6 3"/>
    <text x="0" y="95" font-family="Helvetica" font-size="12" fill="#222">Gruntkit</text>
  </g>
</svg>`;
addFixture('svg-art', async () => ({ name: 'badge.svg', type: 'image/svg+xml', bytes: new TextEncoder().encode(SVG_ART) }));

/** Three 16 x 12 frames: red, green, blue, shown for 100, 200 and 300 ms. */
const FRAMES = (): Frame[] => [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255]].map((rgba, n) => ({ raster: solid(16, 12, rgba), delay: (n + 1) * 100 }));

addFixture('gif-animated', async () => {
  const frames = FRAMES();
  const bytes = buildGif(16, 12, frames.map((frame) => indexFrame(frame.raster as unknown as ImageData)), frames.map((frame) => frame.delay), true);
  return { name: 'spinner.gif', type: 'image/gif', bytes };
});
addFixture('apng', async () => ({ name: 'spinner.png', type: 'image/png', bytes: encodeApng(16, 12, FRAMES(), 0) }));
addFixture('webp-animated', async (platform) => ({ name: 'spinner.webp', type: 'image/webp', bytes: await encodeWebpAnimation(16, 12, FRAMES().slice(0, 2), 0, 0.9, platform.graphics!) }));

const png = { fixture: 'png' };
const portrait = { fixture: 'portrait' };
void fixtures;

export const imageFormatsExamples: Examples = {
  'tga-to-png': [
    { args: { input: { fixture: 'tga' } }, expect: { files: { count: 1, type: 'image/png', image: { width: 8, height: 6 } }, data: { name: 'texture.png', width: 8, height: 6, source: { type: 'true colour', rle: true, bitsPerPixel: 32, origin: 'bottom-left' } } } },
    { title: 'a file that is not TGA', args: { input: { fixture: 'txt' } }, expect: { error: 'notes.txt is a text file, not a TGA file' } },
  ],
  'png-to-tga': [
    { args: { input: png }, expect: { files: { count: 1, type: 'image/x-tga' }, data: { name: 'sample.tga', width: 64, height: 48, bytes: 12332 } }, source: '18-byte header + 64 x 48 x 4 bytes + 26-byte TGA 2 footer = 12332' },
    { title: 'run-length encoded', args: { input: png, rle: true }, expect: { data: { name: 'sample.tga', detail: '32-bit BGRA, run-length encoded' } } },
  ],
  'dds-to-png': [{ args: { input: { fixture: 'dds' } }, expect: { files: { count: 1, type: 'image/png', image: { width: 8, height: 8 } }, data: { name: 'texture.png', source: { format: 'DXT1 (BC1)', mipmaps: 1, cubemap: false } } } }],
  'ico-to-png': [
    { args: { input: { fixture: 'ico' } }, expect: { files: { count: 1, type: 'image/png', image: { width: 32, height: 32 } }, data: { kind: 'ico', images: 2, files: [{ name: 'favicon.png', width: 32, height: 32, storedAs: 'png' }] }, contains: ['(copied unchanged)'] } },
    { title: 'every image', args: { input: { fixture: 'ico' }, which: 'all' }, expect: { files: { count: 2, type: 'image/png' }, data: { files: [{ name: 'favicon-16x16.png' }, { name: 'favicon-32x32.png' }] } } },
  ],
  'image-to-bmp': [
    { args: { input: png }, expect: { files: { count: 1, type: 'image/bmp', image: { width: 64, height: 48 } }, data: { name: 'sample.bmp', detail: '24-bit', bytes: 9270 } }, source: '54-byte headers + 48 rows of 64 x 3 = 192 bytes (already a multiple of 4) = 9270' },
    { title: '32-bit with alpha on request', args: { input: png, bits: '32' }, expect: { data: { detail: '32-bit with alpha', bytes: 12410 } }, source: '14 + 108-byte headers + 64 x 48 x 4 = 12410' },
  ],
  'netpbm-to-png': [{ args: { input: { fixture: 'ppm' } }, expect: { files: { count: 1, type: 'image/png', image: { width: 3, height: 2 } }, data: { name: 'plot.png', source: { format: 'PPM', maxval: 255, channels: 3 } } } }],
  'psd-to-png': [
    { args: { input: { fixture: 'psd' } }, expect: { files: { count: 1, type: 'image/png', image: { width: 6, height: 4 } }, data: { width: 6, height: 4, mode: 'RGB', depth: 8, composite: true, files: ['design.png'] } } },
    { title: 'with the visible layers', args: { input: { fixture: 'psd' }, layers: 'visible' }, expect: {
      files: { count: 3, type: 'image/png' },
      data: { files: ['design.png', 'design-layer-Dot.png', 'design-layer-Base.png'], layers: [{ name: 'Hidden', hidden: true, width: 1, height: 1 }, { name: 'Dot', left: 2, top: 1, width: 2, height: 2 }, { name: 'Base', width: 6, height: 4 }] } } },
    { title: 'with every layer, the hidden one too', args: { input: { fixture: 'psd' }, layers: 'all' }, expect: { files: { count: 4, type: 'image/png' }, data: { files: ['design.png', 'design-layer-Hidden.png', 'design-layer-Dot.png', 'design-layer-Base.png'] } } },
    { title: 'as WebP', args: { input: { fixture: 'psd' }, format: 'webp' }, expect: { files: { count: 1, type: 'image/webp', image: { width: 6, height: 4 } }, data: { files: ['design.webp'] } } },
  ],
  'ai-to-png': [
    { args: { input: { fixture: 'ai' }, dpi: 72 }, expect: { files: { count: 1, type: 'image/png', image: { width: 200, height: 100 } } }, source: 'a 200 x 100 point artboard at 72 DPI' },
    { title: 'the PDF inside', args: { input: { fixture: 'ai' }, format: 'pdf' }, expect: { files: { count: 1, type: 'application/pdf', pdfPages: 1 }, data: { name: 'logo.pdf', placeholder: false } } },
    { title: 'not an Illustrator file', args: { input: { fixture: 'txt' } }, expect: { error: 'is a text file, not an Illustrator file' } },
  ],
  'svg-to-pdf': [
    { args: { input: { fixture: 'svg-art' } }, expect: { files: { count: 1, type: 'application/pdf', pdfPages: 1, pdfText: ['Gruntkit'] }, data: { file: 'badge.pdf', widthMm: 120, heightMm: 60, shapes: 4 } }, source: '120 mm = 340.16 pt; the rectangle, circle, path and text' },
    { title: 'the simple green rectangle', args: { input: { fixture: 'svg' } }, expect: { data: { widthPt: 30, heightPt: 15, shapes: 1 } }, source: '40 x 20 SVG pixels at 0.75 pt each' },
  ],
  'gif-to-webp': [{ args: { input: { fixture: 'gif-animated' } }, expect: { files: { count: 1, type: 'image/webp', image: { width: 16, height: 12 } }, data: { name: 'spinner.webp', frames: 3, delays: [100, 200, 300], durationMs: 600, loops: 0, source: { format: 'gif' } } } }],
  'webp-to-gif': [{ args: { input: { fixture: 'webp-animated' } }, expect: { files: { count: 1, type: 'image/gif', image: { width: 16, height: 12 } }, data: { name: 'spinner.gif', frames: 2, delays: [100, 200], loops: 0, source: { format: 'webp' } } } }],
  'apng-to-gif': [{ args: { input: { fixture: 'apng' } }, expect: { files: { count: 1, type: 'image/gif', image: { width: 16, height: 12 } }, data: { name: 'spinner.gif', frames: 3, delays: [100, 200, 300], source: { format: 'apng' } } } }],
  'gif-to-apng': [{ args: { input: { fixture: 'gif-animated' }, loop: 'once' }, expect: { files: { count: 1, type: 'image/png', image: { width: 16, height: 12 } }, data: { name: 'spinner.png', frames: 3, loops: 1 } } }],
  'apng-maker': [
    { args: { inputs: [png, { fixture: 'jpeg' }], delay: 200 }, expect: { files: { count: 1, type: 'image/png', image: { width: 64, height: 48 } }, data: { name: 'sample-animated.png', frames: 2, delayMs: 200, loops: 0 } } },
    { title: 'scaled down', args: { inputs: [png, png], width: 32 }, expect: { files: { count: 1, image: { width: 32, height: 24 } } } },
  ],
  'photo-print-layout': [
    { title: '4 x 6 in on A4', args: { inputs: [png] }, expect: { files: { count: 1, type: 'application/pdf', pdfPages: 1 }, data: { copies: 2, perPage: 2, columns: 1, rows: 2, slotMm: { width: 152.4, height: 101.6 } }, contains: ['prints at only 11 DPI'] },
      source: 'A4 inside 6 mm margins is 198 x 285 mm: one 152.4 mm print across and two 101.6 mm prints down, with 2 mm gaps' },
    { title: 'a sheet of passport photos on Letter', args: { inputs: [png], size: 'passport', paper: 'letter' }, expect: { data: { copies: 25, perPage: 25, columns: 5, rows: 5, slotMm: { width: 35, height: 45 } }, contains: ['on 1 Letter sheet', 'passport photos must be upright'] },
      source: 'Letter inside 6 mm margins is 203.9 x 267.4 mm; passport photos stay upright at 35 x 45 mm, and with 2 mm gaps 5 fit across ((203.9 + 2) / 37) and 5 down ((267.4 + 2) / 47). The 64 x 48 sample is landscape, so its centre is cut out' },
    { title: '4x6 without a unit', args: { inputs: [png], size: '4x6' }, expect: { data: { copies: 2, slotMm: { width: 152.4, height: 101.6 } }, contains: ['read as inches'] } },
    { title: 'an unreadable size', args: { inputs: [png], size: 'huge' }, expect: { error: 'Cannot read print size' } },
    { title: 'four wallet prints', args: { inputs: [png], size: 'wallet', copies: 4 }, expect: { data: { copies: 4, perPage: 9, columns: 3, rows: 3, slotMm: { width: 63.5, height: 88.9 } }, contains: ['turned 90 degrees to fit'] },
      source: 'a 63.5 x 88.9 mm wallet print upright fits 3 across ((198 + 2) / 65.5) and 3 down ((285 + 2) / 90.9) on A4 inside 6 mm margins, more than the 8 it fits turned; the 64 x 48 sample is landscape, so it is turned' },
  ],
  'id-photo': [
    { title: 'a 2 x 2 in US passport photo', args: { input: portrait },
      expect: { files: { count: 1, type: 'image/jpeg', image: { width: 600, height: 600 } }, data: { name: 'astronaut-50.8x50.8mm.jpg', widthMm: 50.8, heightMm: 50.8, proportions: '1:1', dpi: 300, enlarged: true }, contains: ['Nothing was cut', 'Not checked: where the face is'] },
      source: '2 in at 300 DPI is 600 pixels; the 160 x 160 portrait is square already, so it is only enlarged' },
    { title: 'a 35 x 45 mm Schengen visa photo', args: { input: portrait, size: 'passport' },
      expect: { files: { count: 1, type: 'image/jpeg', image: { width: 413, height: 531 } }, data: { widthMm: 35, heightMm: 45, proportions: '7:9', dpi: 300, crop: { x: 18, y: 0, width: 124, height: 160 } }, contains: ['18 pixels from the left and 18 from the right'] },
      source: '35 mm at 300 DPI is 413.4 pixels and 45 mm is 531.5, rounded to 413 x 531; a 7:9 cut of the 160 x 160 portrait is 124 x 160, which leaves 36 pixels, 18 each side' },
    { title: 'at 600 DPI, keeping the left of a wide photo', args: { input: portrait, size: '35x45mm', dpi: 600, position: 'top' },
      expect: { files: { count: 1, type: 'image/jpeg', image: { width: 827, height: 1063 } }, data: { dpi: 600, crop: { x: 0, y: 0, width: 124, height: 160 } }, contains: ['0 pixels from the left and 36 from the right'] },
      source: '35 mm at 600 DPI is 826.8 pixels and 45 mm is 1063.0' },
    { title: 'a 50 x 70 mm Canadian passport photo', args: { input: portrait, size: '50x70mm' },
      expect: { files: { count: 1, type: 'image/jpeg', image: { width: 591, height: 827 } }, data: { proportions: '5:7', crop: { x: 23, y: 0, width: 114, height: 160 } } },
      source: '50 mm at 300 DPI is 590.6 pixels and 70 mm is 826.8; the 5:7 cut of the portrait is 114 x 160, which leaves 46 pixels, 23 each side' },
    { title: 'a resolution too low to print', args: { input: portrait, dpi: 72 }, expect: { error: '"dpi" must be a whole number from 150 to 1200' } },
  ],
  'poster-tile-print': [
    { args: { input: png, across: 2 }, expect: { files: { count: 1, type: 'application/pdf', pdfPages: 4 }, data: { across: 2, down: 2, sheets: 4 } },
      source: 'two A4 sheets across inside 8 mm margins with a 5 mm overlap make a 383 mm wide poster; at the picture\'s 4:3 shape it is 287 mm tall, which needs two rows' },
  ],
};
