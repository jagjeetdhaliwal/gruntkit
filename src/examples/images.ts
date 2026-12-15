import { zlibSync } from 'fflate';
import type { Examples } from './types.ts';
import { addFixture, fixtures } from './fixtures.ts';
import { pngChunk } from '../engines/images/formats.ts';

// The "png", "jpeg" and "webp" fixtures are 64 x 48: red left half, blue right
// half, a white 8 x 8 square at (4, 4). Expected sizes below are worked out by
// hand from that; pixel values are checked in test/images.test.ts.

/** A big-endian TIFF block: Make, Model, Orientation 6 and a GPS position of 51 deg 30' N, 0 deg 7' 30" W. */
function cameraTiff(): Uint8Array {
  const out = new Uint8Array(178);
  const view = new DataView(out.buffer);
  const ascii = (at: number, text: string) => { for (let i = 0; i < text.length; i++) out[at + i] = text.charCodeAt(i); };
  let at = 0;
  const entry = (tag: number, type: number, count: number, value: (offset: number) => void) => {
    view.setUint16(at, tag); view.setUint16(at + 2, type); view.setUint32(at + 4, count); value(at + 8); at += 12;
  };
  ascii(0, 'MM'); view.setUint16(2, 42); view.setUint32(4, 8);
  // IFD0 at 8: four entries (8 + 2 + 48 + 4 = 62), then Make at 62 and Model at 71.
  view.setUint16(8, 4); at = 10;
  entry(0x010f, 2, 9, (o) => view.setUint32(o, 62));
  entry(0x0110, 2, 5, (o) => view.setUint32(o, 71));
  entry(0x0112, 3, 1, (o) => view.setUint16(o, 6));
  entry(0x8825, 4, 1, (o) => view.setUint32(o, 76));
  view.setUint32(at, 0);
  ascii(62, 'Gruntcam\0'); ascii(71, 'GK-1\0');
  // GPS IFD at 76: four entries (76 + 54 = 130), latitude rationals at 130, longitude at 154.
  view.setUint16(76, 4); at = 78;
  entry(0x0001, 2, 2, (o) => ascii(o, 'N\0'));
  entry(0x0002, 5, 3, (o) => view.setUint32(o, 130));
  entry(0x0003, 2, 2, (o) => ascii(o, 'W\0'));
  entry(0x0004, 5, 3, (o) => view.setUint32(o, 154));
  view.setUint32(at, 0);
  [51, 1, 30, 1, 0, 1, 0, 1, 7, 1, 30, 1].forEach((value, i) => view.setUint32(130 + i * 4, value));
  return out;
}

// The jpeg fixture with an EXIF APP1 segment inserted after SOI. Stored 64 x 48, displayed 48 x 64.
addFixture('images-exif-jpeg', async (platform) => {
  const base = await fixtures.jpeg!(platform);
  const tiff = cameraTiff();
  const segment = new Uint8Array(4 + 6 + tiff.length);
  segment.set([0xff, 0xe1, (segment.length - 2) >> 8, (segment.length - 2) & 0xff, 0x45, 0x78, 0x69, 0x66, 0, 0]);
  segment.set(tiff, 10);
  const bytes = new Uint8Array(base.bytes.length + segment.length);
  bytes.set(base.bytes.subarray(0, 2));
  bytes.set(segment, 2);
  bytes.set(base.bytes.subarray(2), 2 + segment.length);
  return { name: 'camera.jpg', type: 'image/jpeg', bytes };
});

// 64 x 48, transparent, with an opaque red 20 x 10 rectangle at (10, 12): a cut-out.
addFixture('images-cutout', async (platform) => {
  const graphics = platform.graphics!;
  const surface = graphics.create(64, 48);
  surface.context.fillStyle = '#ff0000';
  surface.context.fillRect(10, 12, 20, 10);
  return { name: 'cutout.png', type: 'image/png', bytes: await graphics.encode(surface, 'png') };
});

// 480 x 320, a photo-like PNG: smooth colour gradients with a little fixed grain, as a camera picture saved
// losslessly. Large as PNG (hundreds of KB), small as WebP or JPEG.
addFixture('images-photo', async (platform) => {
  const graphics = platform.graphics!;
  const [width, height] = [480, 320];
  const surface = graphics.create(width, height);
  const image = surface.context.createImageData(width, height);
  let seed = 7;
  const grain = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed % 9) - 4; };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const sky = y < height * 0.6;
      image.data[i] = (sky ? 90 + y / 3 : 70 + x / 8) + grain();
      image.data[i + 1] = (sky ? 150 + y / 4 : 110 + Math.sin(x / 23) * 20) + grain();
      image.data[i + 2] = (sky ? 230 - y / 5 : 50 + y / 10) + grain();
      image.data[i + 3] = 255;
    }
  }
  surface.context.putImageData(image, 0, 0);
  return { name: 'landscape.png', type: 'image/png', bytes: await graphics.encode(surface, 'png') };
});

// 640 x 480 of one colour, written here byte for byte (one palette entry at 1 bit a pixel, the rows deflated), so it
// is the same 100-odd bytes in every engine: the canvas PNG encoders differ, and a sample one of them wrote is a
// different file in each browser. Lossy WebP cannot be smaller than this file. A VP8 key frame names the two
// prediction modes of every 16 x 16 macroblock from probabilities the format fixes (RFC 6386, sections 8.1 and 8.2):
// at best DC for luma (bits 1, 0, 0 at 145, 156 and 163 in 256) and DC for chroma (bit 0 at 142 in 256), which is
// 3.42 bits a block, so the 1200 blocks here take over 513 bytes before any header or pixel data.
export const FLAT_PNG = { width: 640, height: 480, colour: [0x1f, 0x6f, 0xeb] } as const;
addFixture('images-flat-png', async () => {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, FLAT_PNG.width);
  view.setUint32(4, FLAT_PNG.height);
  header.set([1, 3, 0, 0, 0], 8); // 1 bit a pixel, palette colour, deflate, standard filters, not interlaced
  // Each row: filter type 0, then one bit for each pixel, all naming palette entry 0.
  const rows = new Uint8Array(FLAT_PNG.height * (1 + FLAT_PNG.width / 8));
  const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), pngChunk('IHDR', header), pngChunk('PLTE', Uint8Array.from(FLAT_PNG.colour)), pngChunk('IDAT', zlibSync(rows, { level: 9 })), pngChunk('IEND', new Uint8Array(0))];
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { bytes.set(part, at); at += part.length; }
  return { name: 'banner.png', type: 'image/png', bytes };
});

const png = { fixture: 'png' };
const cutout = { fixture: 'images-cutout' };
const sized = (width: number, height: number, type = 'image/png') => ({ files: { count: 1, type, image: { width, height } } });
const HAND = 'sizes worked out by hand from the 64x48 fixture';

/** A typical call for a single-purpose effect: same size, PNG, named after the effect. */
const effect = (key: string, args: Record<string, unknown> = {}) => ({
  args: { input: png, ...args },
  expect: { ...sized(64, 48), data: { name: `sample-${key}.png`, format: 'png', width: 64, height: 48 } },
});

export const imagesExamples: Examples = {
  'image-convert': [
    { args: { input: png, format: 'jpeg', quality: 85 }, expect: { ...sized(64, 48, 'image/jpeg'), data: { name: 'sample.jpg', format: 'jpeg' }, matches: '^sample\\.jpg: 64 x 48 JPEG, \\d+ bytes \\(from sample\\.png: 64 x 48 PNG, \\d+ bytes\\)\\. \\d+% (larger|smaller) than the original\\.$' } },
    { title: 'JPEG with EXIF orientation 6 is turned upright', args: { input: { fixture: 'images-exif-jpeg' }, format: 'png' }, expect: { ...sized(48, 64), contains: ['EXIF orientation 6 was applied to the pixels'] }, source: 'exiftool reads Orientation "Rotate 90 CW" from the fixture' },
    { title: 'unknown format is an error', args: { input: png, format: 'gif' }, expect: { error: 'format' } },
  ],
  'image-to-png': [{ args: { input: { fixture: 'jpeg' } }, expect: { ...sized(64, 48), data: { name: 'sample.png', format: 'png' } } }],
  'image-to-jpg': [{ args: { input: png, quality: 85 }, expect: { ...sized(64, 48, 'image/jpeg'), data: { name: 'sample.jpg', format: 'jpeg' } } }],
  'image-to-webp': [{ args: { input: { fixture: 'jpeg' } }, expect: { ...sized(64, 48, 'image/webp'), data: { name: 'sample.webp', format: 'webp' } } }],
  'image-to-avif': [{ args: { input: png, quality: 60 }, expect: { ...sized(64, 48, 'image/avif'), data: { name: 'sample.avif', format: 'avif' } } }],

  'image-compress': [
    { args: { input: { fixture: 'jpeg' }, quality: 60, maxSide: 32 }, expect: { ...sized(32, 24, 'image/jpeg'), data: { name: 'sample-compressed.jpg', width: 32, height: 24 } }, source: HAND },
    { title: 'a file the re-encode would only make bigger comes back unchanged', args: { input: png }, expect: { ...sized(64, 48), data: { keptOriginal: true, savedBytes: 0 }, contains: ['the original file is returned unchanged'] } },
  ],
  'image-compress-to-size': [
    { title: 'a JPEG already within the limit is returned as it is, not re-encoded', args: { input: { fixture: 'jpeg' }, maxKb: 5 },
      expect: { ...sized(64, 48, 'image/jpeg'), data: { name: 'sample-compressed.jpg', format: 'jpeg', quality: null, width: 64, height: 48, resized: false, inRange: true, unchanged: true, maxBytes: 5000 } },
      source: 'the 64x48 sample JPEG is under 1 KB, within 5 x 1000 bytes, and already JPEG at full size: re-encoding could only lose quality' },
    { title: 'a PNG made into a JPEG under the limit, at the highest quality searched', args: { input: { fixture: 'png' }, maxKb: 5 },
      expect: { ...sized(64, 48, 'image/jpeg'), data: { name: 'sample-compressed.jpg', format: 'jpeg', quality: 95, width: 64, height: 48, resized: false, inRange: true, maxBytes: 5000 } },
      source: 'a 64x48 picture of three flat colours is 1-3 KB as JPEG at quality 95 in every encoder (headers and Huffman tables are about 600 bytes), so the binary search ends at its top, 95; the limit is 5 x 1000 bytes' },
    { title: 'WebP output', args: { input: { fixture: 'png' }, maxKb: 5, format: 'webp' }, expect: { ...sized(64, 48, 'image/webp'), data: { format: 'webp', quality: 95, inRange: true } }, source: 'as above: flat colours make a WebP far under 5000 bytes' },
    ...[200, 100, 50, 20].map((maxKb) => ({
      title: `a 1024 x 768 photo brought under ${maxKb} KB`, args: { input: { fixture: 'photo' }, maxKb },
      expect: { contains: [`Within the limit of at most ${maxKb} KB (at most ${maxKb * 1000} bytes).`, '(from photo.jpg: '], data: { format: 'jpeg', inRange: true, maxBytes: maxKb * 1000 }, files: { count: 1, type: 'image/jpeg' } },
      source: 'the photo sample is noise over slow waves of colour, over 300 KB as JPEG at quality 92 in every encoder, so each limit needs a lower quality or a smaller picture; which of the two, and by how much, is the encoder\'s',
    })),
    { title: 'a range it cannot reach without enlarging is reported, not padded', args: { input: { fixture: 'jpeg' }, maxKb: 50, minKb: 20 },
      expect: { contains: ['Outside the limit of 20 to 50 KB (20480 to 50000 bytes)', 'below the 20 KB minimum'], data: { quality: 95, width: 64, height: 48, inRange: false, minBytes: 20480 } },
      source: 'the minimum counts 1024 bytes per KB (20 x 1024 = 20480); the picture is a few KB at most at quality 95' },
    { title: 'a limit below what any JPEG can be', args: { input: { fixture: 'jpeg' }, maxKb: 0.2 }, expect: { error: 'cannot be made as small as 0.2 KB' },
      source: 'a baseline JPEG needs its quantisation and Huffman tables, several hundred bytes, before any picture data' },
  ],
  'image-optimizer': [
    { title: 'a photo saved as PNG made into a much smaller WebP at the same size', args: { input: { fixture: 'images-photo' } },
      expect: { ...sized(480, 320, 'image/webp'), data: { name: 'landscape-compressed.webp', format: 'webp', smaller: true }, contains: ['% smaller'] },
      source: 'a 480 x 320 picture of gradients and grain is several hundred KB as PNG and a few tens of KB as WebP at quality 80; under 2560 px it is not resized' },
    { title: 'a flat-colour PNG that WebP cannot beat comes back as it was', args: { input: { fixture: 'images-flat-png' } },
      expect: { ...sized(FLAT_PNG.width, FLAT_PNG.height), data: { name: 'banner-compressed.png', keptOriginal: true, bytes: 132, source: { bytes: 132 } }, contains: ['the original PNG is returned unchanged'] },
      source: 'the PNG is 132 bytes; a lossy WebP of 640 x 480 spends at least 3.42 bits on each of its 1200 macroblocks, over 513 bytes, so it cannot be smaller' },
  ],
  'image-resize': [
    { args: { input: png, width: 32 }, expect: { ...sized(32, 24), data: { width: 32, height: 24, limitedBySource: false } }, source: HAND },
    { title: 'cover fills the box and crops', args: { input: png, width: 30, height: 30, fit: 'cover' }, expect: sized(30, 30) },
    { title: 'contain fits inside the box', args: { input: png, width: 30, height: 30, fit: 'contain' }, expect: sized(30, 23), source: '64x48 scaled by 30/64 is 30 x 22.5, rounded to 23' },
    { title: 'percent', args: { input: png, percent: 25 }, expect: sized(16, 12) },
    { title: 'not enlarged unless upscale is set', args: { input: png, width: 128 }, expect: { ...sized(64, 48), data: { limitedBySource: true }, contains: ['Not enlarged beyond the source size'] } },
    { title: 'percent and width together is an error', args: { input: png, percent: 50, width: 10 }, expect: { error: 'not both' } },
  ],

  'image-rotate': [
    { args: { input: png, angle: 90 }, expect: { ...sized(48, 64), data: { name: 'sample-rotated.png' } } },
    { title: 'other angles enlarge the canvas', args: { input: png, angle: 45 }, expect: sized(80, 80), source: 'ceil((64 + 48) x cos 45) = ceil(79.2) = 80' },
    { title: '180 then mirror', args: { input: png, angle: 180, flip: 'horizontal' }, expect: sized(64, 48) },
  ],
  'image-flip': [{ args: { input: png, direction: 'horizontal' }, expect: { ...sized(64, 48), data: { name: 'sample-flipped.png' } } }],
  'image-crop': [
    { title: 'square from the centre', args: { input: png, ratio: '1:1' }, expect: { ...sized(48, 48), data: { crop: { x: 8, y: 0, width: 48, height: 48 } } }, source: HAND },
    { title: 'exact rectangle (the white square)', args: { input: png, x: 4, y: 4, width: 8, height: 8 }, expect: { ...sized(8, 8), data: { crop: { x: 4, y: 4, width: 8, height: 8 } } } },
    { title: '16:9 kept at the top', args: { input: png, ratio: '16:9', gravity: 'top' }, expect: { ...sized(64, 36), data: { crop: { x: 0, y: 0, width: 64, height: 36 } } }, source: '64 / (16/9) = 36' },
    { title: 'a rectangle outside the image is an error', args: { input: png, x: 60, y: 0, width: 10, height: 10 }, expect: { error: 'does not fit inside the 64 x 48 image' } },
  ],
  'image-border': [{ args: { input: png, size: 10, color: '#000000' }, expect: { ...sized(84, 68), data: { border: 10 } }, source: '64 + 2 x 10, 48 + 2 x 10' }],
  'rounded-corners': [
    { args: { input: { fixture: 'jpeg' }, radius: 12 }, expect: { ...sized(64, 48), data: { name: 'sample-rounded.png', radius: 12 } } },
    { title: 'radius is capped at half the shorter side', args: { input: png, radius: 100 }, expect: { ...sized(64, 48), data: { radius: 24 } } },
  ],
  'circle-crop': [{ args: { input: png }, expect: { ...sized(48, 48), data: { name: 'sample-circle.png', diameter: 48 } }, source: 'shorter side of 64x48' }],

  'batch-resize': [{ args: { inputs: [png, { fixture: 'jpeg' }], width: 32, format: 'png' }, expect: { files: { count: 2, type: 'image/png', image: { width: 32, height: 24 } }, data: { count: 2 }, contains: ['Total: 2 files'] } }],
  'batch-convert': [{ args: { inputs: [png, { fixture: 'jpeg' }], format: 'jpeg' }, expect: { files: { count: 2, type: 'image/jpeg', image: { width: 64, height: 48 } }, data: { count: 2 } } }],
  'batch-compress': [{ args: { inputs: [{ fixture: 'jpeg' }, png], format: 'jpeg', quality: 50, maxSide: 16 }, expect: { files: { count: 2, type: 'image/jpeg', image: { width: 16, height: 12 } }, data: { count: 2 } } }],
  'batch-rotate': [{ args: { inputs: [png, png], angle: 270 }, expect: { files: { count: 2, type: 'image/png', image: { width: 48, height: 64 } } } }],
  'batch-crop': [{ args: { inputs: [png, { fixture: 'jpeg' }], ratio: '1:1', format: 'png' }, expect: { files: { count: 2, type: 'image/png', image: { width: 48, height: 48 } } } }],

  'image-effects': [
    { args: { input: png, effects: 'grayscale; brightness-contrast contrast=20; vignette amount=40' }, expect: { ...sized(64, 48), data: { applied: [{ effect: 'grayscale' }, { effect: 'brightness-contrast', brightness: 0, contrast: 20 }, { effect: 'vignette', amount: 40, start: 30 }] }, contains: ['Applied grayscale, brightness-contrast, vignette'] } },
    { title: 'unknown effect is an error', args: { input: png, effects: 'sparkle' }, expect: { error: 'Unknown effect "sparkle"' } },
    { title: 'a value out of range names its effect', args: { input: png, effects: 'grayscale; vignette amount=150' }, expect: { error: 'vignette: "amount" must be a number from 0 to 100' } },
    { title: 'greyscale is accepted, and commas separate effects', args: { input: png, effects: 'greyscale, sepia' }, expect: { ...sized(64, 48), contains: ['Applied grayscale, sepia'] } },
  ],
  'grayscale-image': [effect('grayscale')],
  'sepia-filter': [effect('sepia', { amount: 80 })],
  'invert-image': [effect('invert')],
  'duotone-generator': [effect('duotone', { shadow: '#1e1b4b', highlight: '#fde68a' })],
  'posterize-image': [effect('posterize', { levels: 4 }), { title: 'levels below 2 is an error', args: { input: png, levels: 1 }, expect: { error: '"levels" must be a whole number from 2 to 256' } }],
  'threshold-image': [effect('threshold', { threshold: 128 })],
  'emboss-image': [effect('emboss')],
  'edge-detection': [effect('edges', { invert: true })],
  'photo-to-sketch': [effect('sketch', { radius: 3 })],
  'halftone-generator': [effect('halftone', { cell: 6 })],
  'pixel-art-maker': [effect('pixelate', { block: 8 })],
  'colorize-image': [effect('colorize', { color: '#3b82f6', amount: 100 })],
  'vignette-effect': [effect('vignette', { amount: 60 })],
  'film-grain': [{ title: 'seeded, so repeatable', args: { input: png, amount: 10, seed: 42 }, expect: { ...sized(64, 48), contains: ['Grain seed 42'] } }],
  'blur-image': [effect('blur', { radius: 2 })],
  'sharpen-image': [effect('sharpen', { amount: 100 })],
  'gamma-correction': [effect('gamma', { gamma: 2.2 }), { title: 'without a value gamma 1.5 is used', args: { input: png }, expect: sized(64, 48) }],
  'hue-shift': [effect('hue-saturation', { hue: 120, saturation: -20 })],
  'solarize-image': [effect('solarize', { threshold: 128 })],
  'brightness-contrast': [effect('brightness-contrast', { brightness: 10, contrast: 20 }), { title: 'out of range', args: { input: png, contrast: 150 }, expect: { error: '"contrast" must be a number from -100 to 100' } }],

  'image-canvas-size': [
    { title: 'padding: 10 px top and bottom, 20 px left and right', args: { input: png, padding: '10 20' }, expect: { ...sized(104, 68), data: { name: 'sample-canvas.png', canvas: { width: 104, height: 68 }, offset: { x: 20, y: 10 }, cropped: false } }, source: '64 + 2 x 20, 48 + 2 x 10' },
    { title: 'grow to a square, centred, on green', args: { input: png, ratio: '1:1', color: '#00ff00' }, expect: { ...sized(64, 64), data: { offset: { x: 0, y: 8 } } }, source: '(64 - 48) / 2 = 8' },
    { title: 'a smaller canvas crops', args: { input: png, width: 32, height: 32, gravity: 'top-left' }, expect: { ...sized(32, 32), data: { cropped: true, offset: { x: 0, y: 0 } }, contains: ['cropped'] } },
    { title: 'nothing to do is an error', args: { input: png }, expect: { error: 'Give a new "width" and/or "height", a "padding", or a "ratio"' } },
  ],
  'trim-transparent': [
    { title: 'the transparent margin round a cut-out', args: { input: cutout }, expect: { ...sized(20, 10), data: { name: 'cutout-trimmed.png', kept: { x: 10, y: 12, width: 20, height: 10 }, trimmed: { top: 12, right: 34, bottom: 26, left: 10 } } }, source: 'the red rectangle is 20 x 10 at (10, 12) on 64 x 48' },
    { title: 'keeping 2 px of padding', args: { input: cutout, padding: 2 }, expect: { ...sized(24, 14), data: { kept: { x: 8, y: 10, width: 24, height: 14 } } } },
    { title: 'no white edges to trim', args: { input: png, mode: 'white' }, expect: { ...sized(64, 48), contains: ['No empty edges were found'] } },
  ],
  'image-opacity': [{ args: { input: png, opacity: 40 }, expect: { ...sized(64, 48), data: { name: 'sample-opacity.png', format: 'png', opacity: 40 } } }],
  'image-drop-shadow': [
    { args: { input: cutout }, expect: { ...sized(124, 108), data: { name: 'cutout-shadow.png', padding: { left: 22, right: 38, top: 22, bottom: 38 } } }, source: 'blur 10 reaches 3 x 10 = 30 px; with an offset of 8 the canvas grows 30 - 8 = 22 on the top and left and 30 + 8 = 38 on the bottom and right' },
    { title: 'a hard shadow up and to the left', args: { input: cutout, offsetX: -5, offsetY: -5, blur: 0 }, expect: { ...sized(69, 53), data: { padding: { left: 5, right: 0, top: 5, bottom: 0 } } } },
  ],
  'sticker-maker': [{ args: { input: cutout, outline: 4 }, expect: { ...sized(84, 68), data: { name: 'cutout-sticker.png', outline: 4, margin: 10 } }, source: 'margin = outline 4 + 1 + shadow reach ceil(3 x 4/3) = 4 + drop round(4/4) = 1, so 10 px a side' }],
  'red-eye-removal': [
    { args: { input: png, regions: '0,0,10,10' }, expect: { ...sized(64, 48), data: { name: 'sample-redeye.png', changed: 64, regions: [{ x: 0, y: 0, width: 10, height: 10 }] }, contains: ['64 red pixels corrected in 1 region'] }, source: 'the 10 x 10 box holds 100 pixels; 6 x 6 of them are the white square, which is not red' },
    { title: 'a region outside the image is an error', args: { input: png, regions: '100,100,10,10' }, expect: { error: 'does not overlap' } },
  ],
  'polaroid-frame': [{ args: { input: png, caption: 'Summer' }, expect: { ...sized(54, 64), data: { name: 'sample-polaroid.png', border: { top: 3, side: 3, bottom: 13 }, photo: { width: 48, height: 48 }, caption: 'Summer' } }, source: 'square crop 48 x 48; sides round(48 x 0.06) = 3, bottom round(48 x 0.28) = 13' }],
  'photo-date-stamp': [
    { args: { input: png, date: '2024-05-17' }, expect: { ...sized(64, 48), data: { name: 'sample-dated.png', text: "'24 5 17", date: '2024-05-17', from: 'given', fontSize: 10 } } },
    { title: 'day-first style', args: { input: png, date: '2024-05-07', style: 'dd.mm.yyyy' }, expect: { data: { text: '07.05.2024' } } },
    { title: 'no date in the file and none given', args: { input: { fixture: 'images-exif-jpeg' } }, expect: { error: 'has no EXIF date; type the date to print in the Date box' } },
  ],
  'image-histogram': [
    { args: { input: png }, expect: {
      files: { count: 1, type: 'image/png', image: { width: 512, height: 200 } },
      data: { pixels: 3072, luma: { mean: 40.19, median: 18, min: 18, max: 255, shadowsClipped: 0, highlightsClipped: 2.08 }, red: { mean: 127.5, median: 0, shadowsClipped: 50, highlightsClipped: 50 } },
      contains: ['3072 pixels counted'] },
      source: 'red 1472 px, blue 1536, white 64; luma 54, 18 and 255, so the mean is (54 x 1472 + 18 x 1536 + 255 x 64) / 3072 = 40.1875' },
    { title: 'statistics only', args: { input: png, chart: false }, expect: { files: { count: 0 }, data: { blue: { mean: 132.81, median: 255 } } }, source: 'blue is 255 in 1600 of 3072 pixels (blue half and white square): 255 x 1600 / 3072 = 132.8125' },
  ],
  'glitch-image': [{ title: 'seeded, so repeatable', args: { input: png, seed: 7 }, expect: { ...sized(64, 48), contains: ['Glitch seed 7'] } }],
  'oil-paint-effect': [effect('oil-paint', { radius: 3, levels: 12 })],
  'tilt-shift-effect': [effect('tilt-shift', { focus: 50, blur: 3 })],
  'pixel-sort-effect': [
    { title: 'every row is one run', args: { input: png, low: 0, high: 255 }, expect: { ...sized(64, 48), contains: ['Sorted 48 runs'] }, source: 'all luma values lie in 0-255, so each of the 48 rows is one run' },
    { title: 'the default limits leave this picture alone', args: { input: png }, expect: { contains: ['Sorted 0 runs'] }, source: 'red (luma 54) and blue (18) are below 60 and white (255) is above 220' },
  ],
  'chromatic-aberration': [effect('chromatic-aberration', { amount: 4 })],
  'image-dither': [
    { args: { input: png }, expect: { ...sized(64, 48), contains: ['Dithered to 2 colours'] } },
    { title: 'e-ink palette, ordered', args: { input: png, palette: 'eink7', method: 'ordered' }, expect: { ...sized(64, 48), contains: ['Dithered to 7 colours'] } },
    { title: 'one colour is not a palette', args: { input: png, palette: '#000000' }, expect: { error: 'needs at least two colours' } },
  ],
  'image-metadata-editor': [
    { title: 'set the date, author and position', args: { input: { fixture: 'jpeg' }, dateTaken: '2024-05-17 10:00', artist: 'Ada', gps: '51.5, -0.125' },
      expect: { files: { count: 1, type: 'image/jpeg', image: { width: 64, height: 48 } }, data: { name: 'sample-edited.jpg', format: 'jpeg', before: {}, after: { dateTimeOriginal: '2024:05:17 10:00:00', dateTimeDigitized: '2024:05:17 10:00:00', artist: 'Ada', gps: '51.5, -0.125' } } },
      source: 'exiftool reads DateTimeOriginal 2024:05:17 10:00:00, Artist Ada, GPSLatitude 51.5 N, GPSLongitude 0.125 W' },
    { title: 'remove only the GPS position', args: { input: { fixture: 'images-exif-jpeg' }, remove: 'gps' }, expect: { data: { before: { make: 'Gruntcam', model: 'GK-1', gps: '51.5, -0.125' }, after: { make: 'Gruntcam', model: 'GK-1' } }, contains: ['Removed gps', 'GPS: 51.5, -0.125 -> (removed)'] } },
    { title: 'PNG keeps EXIF in an eXIf chunk', args: { input: png, copyright: '(c) 2024 Ada' }, expect: { files: { count: 1, type: 'image/png', image: { width: 64, height: 48 } }, data: { format: 'png', after: { copyright: '(c) 2024 Ada' } } } },
    { title: 'shifting needs dates to shift', args: { input: { fixture: 'images-exif-jpeg' }, shift: '+1h' }, expect: { error: 'has no EXIF dates to shift' } },
  ],
  'change-image-dpi': [
    { args: { input: { fixture: 'jpeg' }, dpi: 300 }, expect: { files: { count: 1, image: { width: 64, height: 48 } }, data: { name: 'sample-300dpi.jpg', dpi: 300, width: 64, height: 48, print: { inches: { width: 0.21, height: 0.16 }, cm: { width: 0.54, height: 0.41 } } } }, source: '64 / 300 = 0.213 in; x 2.54 = 0.542 cm' },
    { title: 'PNG stores pixels per metre', args: { input: png, dpi: 300 }, expect: { data: { name: 'sample-300dpi.png' }, contains: ['11811, which reads back as 299.9994 DPI'] }, source: 'round(300 / 0.0254) = 11811' },
    { title: 'WebP has no DPI field', args: { input: { fixture: 'webp' }, dpi: 300 }, expect: { error: 'WebP has no standard field' } },
  ],

  'image-metadata': [
    { args: { input: { fixture: 'images-exif-jpeg' } }, expect: {
      data: { format: 'jpeg', width: 64, height: 48, aspectRatio: '4:3', orientation: 6, displayWidth: 48, displayHeight: 64, hasExif: true, hasGps: true, exif: { make: 'Gruntcam', model: 'GK-1', orientation: 6 }, gps: { latitude: 51.5, longitude: -0.125 } },
      contains: ['Format: JPEG', 'Dimensions: 64 x 48 px (aspect ratio 4:3', 'Camera make: Gruntcam', 'EXIF orientation: 6 (rotate 90 degrees clockwise to display), so it displays as 48 x 64', 'GPS location: 51.5, -0.125'],
    }, source: 'exiftool -n: Make Gruntcam, Model GK-1, Orientation 6, GPSLatitude 51.5, GPSLongitude -0.125' },
    { title: 'PNG without metadata', args: { input: png }, expect: { data: { format: 'png', width: 64, height: 48, aspectRatio: '4:3', hasExif: false, hasGps: false }, contains: ['EXIF: none', 'GPS location: none'] } },
    { title: 'not an image', args: { input: { fixture: 'bin' } }, expect: { error: 'not a recognised image' } },
  ],
  'image-dimensions': [
    { args: { input: png }, expect: { text: 'sample.png: 64 x 48 px (aspect ratio 4:3, 0.0031 megapixels), PNG', data: { width: 64, height: 48, aspectRatio: '4:3', megapixels: 0.0031 } }, source: 'sips -g pixelWidth -g pixelHeight' },
    { title: 'a sideways JPEG reports the display size too', args: { input: { fixture: 'images-exif-jpeg' } }, expect: { text: 'camera.jpg: 64 x 48 px (aspect ratio 4:3, 0.0031 megapixels), JPEG\nEXIF orientation: 6 (rotate 90 degrees clockwise to display), so it displays as 48 x 64', data: { displayWidth: 48, displayHeight: 64 } } },
  ],
  'exif-viewer': [
    { args: { input: { fixture: 'images-exif-jpeg' } }, expect: { data: { exif: { make: 'Gruntcam', model: 'GK-1' }, gps: { latitude: 51.5, longitude: -0.125 } }, matches: '^camera\\.jpg \\(JPEG\\)\\nEXIF:\\n  Camera make: Gruntcam\\n  Camera model: GK-1\\n' }, source: 'exiftool' },
  ],
  'remove-metadata': [
    { args: { input: { fixture: 'images-exif-jpeg' }, keepOrientation: false }, expect: { ...sized(64, 48, 'image/jpeg'), data: { name: 'camera-clean.jpg', method: 'lossless', format: 'jpeg' }, contains: ['Removed EXIF', 'Image data was copied unchanged'] }, source: 'exiftool on the output finds no EXIF, GPS or Orientation tags' },
    { title: 'the orientation tag is kept by default', args: { input: { fixture: 'images-exif-jpeg' } }, expect: { files: { count: 1, type: 'image/jpeg' }, contains: ['Kept'] } },
    { title: 'reencode rebuilds the file from pixels', args: { input: png, method: 'reencode' }, expect: { ...sized(64, 48), data: { method: 'reencode', format: 'png' } } },
    { title: 'lossless removal needs JPEG, PNG or WebP', args: { input: { fixture: 'svg' } }, expect: { error: 'Lossless removal works on JPEG, PNG and WebP' } },
  ],

  'svg-to-png': [
    { args: { input: { fixture: 'svg' }, width: 200 }, expect: { ...sized(200, 100), data: { name: 'sample.png', svgWidth: 40, svgHeight: 20 } }, source: 'the SVG is 40 x 20, so width 200 gives height 100' },
    { title: 'double density', args: { input: { fixture: 'svg' }, scale: 2, background: '#ffffff' }, expect: sized(80, 40) },
    { title: 'as a JPEG, on white', args: { input: { fixture: 'svg' }, width: 200, format: 'jpeg' }, expect: { files: { count: 1, type: 'image/jpeg' }, data: { name: 'sample.jpg', format: 'jpeg', width: 200, height: 100 }, contains: ['on white'] } },
    { title: 'as a WebP', args: { input: { fixture: 'svg' }, format: 'webp' }, expect: { files: { count: 1, type: 'image/webp' }, data: { name: 'sample.webp', width: 40, height: 20 } } },
    { title: 'a file that is not SVG is an error', args: { input: { fixture: 'txt' } }, expect: { error: 'does not start with an <svg> element' } },
  ],
};
