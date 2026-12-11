import type { Examples } from './types.ts';
import { addFixture, fixtures } from './fixtures.ts';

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

const png = { fixture: 'png' };
const sized = (width: number, height: number, type = 'image/png') => ({ files: { count: 1, type, image: { width, height } } });
const HAND = 'sizes worked out by hand from the 64x48 fixture';

/** A typical call for a single-purpose effect: same size, PNG, named after the effect. */
const effect = (key: string, args: Record<string, unknown> = {}) => ({
  args: { input: png, ...args },
  expect: { ...sized(64, 48), data: { name: `sample-${key}.png`, format: 'png', width: 64, height: 48 } },
});

export const imagesExamples: Examples = {
  'image-convert': [
    { args: { input: png, format: 'jpeg', quality: 85 }, expect: { ...sized(64, 48, 'image/jpeg'), data: { name: 'sample.jpg', format: 'jpeg' }, matches: '^sample\\.jpg: 64 x 48 JPEG, \\d+ bytes \\(from sample\\.png: 64 x 48 PNG, \\d+ bytes\\)$' } },
    { title: 'JPEG with EXIF orientation 6 is turned upright', args: { input: { fixture: 'images-exif-jpeg' }, format: 'png' }, expect: { ...sized(48, 64), contains: ['EXIF orientation 6 was applied to the pixels'] }, source: 'exiftool reads Orientation "Rotate 90 CW" from the fixture' },
    { title: 'unknown format is an error', args: { input: png, format: 'gif' }, expect: { error: 'format' } },
  ],
  'image-to-png': [{ args: { input: { fixture: 'jpeg' } }, expect: { ...sized(64, 48), data: { name: 'sample.png', format: 'png' } } }],
  'image-to-jpg': [{ args: { input: png, quality: 85 }, expect: { ...sized(64, 48, 'image/jpeg'), data: { name: 'sample.jpg', format: 'jpeg' } } }],
  'image-to-webp': [{ args: { input: { fixture: 'jpeg' } }, expect: { ...sized(64, 48, 'image/webp'), data: { name: 'sample.webp', format: 'webp' } } }],
  'image-to-avif': [{ args: { input: png, quality: 60 }, expect: { ...sized(64, 48, 'image/avif'), data: { name: 'sample.avif', format: 'avif' } } }],

  'image-compress': [
    { args: { input: { fixture: 'jpeg' }, quality: 60, maxSide: 32 }, expect: { ...sized(32, 24, 'image/jpeg'), data: { name: 'sample-compressed.jpg', width: 32, height: 24 } }, source: HAND },
    { title: 'PNG is lossless, so quality has no effect', args: { input: png }, expect: { ...sized(64, 48), contains: ['PNG output is a lossless re-encode'] } },
  ],
  'image-compress-to-size': [
    { title: 'a small picture already fits at the highest quality searched, full size', args: { input: { fixture: 'jpeg' }, maxKb: 5 },
      expect: { ...sized(64, 48, 'image/jpeg'), data: { name: 'sample-compressed.jpg', format: 'jpeg', quality: 95, width: 64, height: 48, resized: false, inRange: true, maxBytes: 5000 } },
      source: 'a 64x48 JPEG of three flat colours is 1-3 KB at quality 95 in every encoder (headers and Huffman tables are about 600 bytes), so the binary search ends at its top, 95; the limit is 5 x 1000 bytes' },
    { title: 'WebP output', args: { input: { fixture: 'png' }, maxKb: 5, format: 'webp' }, expect: { ...sized(64, 48, 'image/webp'), data: { format: 'webp', quality: 95, inRange: true } }, source: 'as above: flat colours make a WebP far under 5000 bytes' },
    { title: 'a range it cannot reach without enlarging is reported, not padded', args: { input: { fixture: 'jpeg' }, maxKb: 50, minKb: 20 },
      expect: { contains: ['Outside the limit of 20 to 50 KB (20480 to 50000 bytes)', 'below the 20 KB minimum'], data: { quality: 95, width: 64, height: 48, inRange: false, minBytes: 20480 } },
      source: 'the minimum counts 1024 bytes per KB (20 x 1024 = 20480); the picture is a few KB at most at quality 95' },
    { title: 'a limit below what any JPEG can be', args: { input: { fixture: 'jpeg' }, maxKb: 0.2 }, expect: { error: 'cannot be made as small as 0.2 KB' },
      source: 'a baseline JPEG needs its quantisation and Huffman tables, several hundred bytes, before any picture data' },
  ],
  'image-optimizer': [{ title: 'never enlarged: 64x48 stays 64x48', args: { input: png }, expect: { ...sized(64, 48, 'image/webp'), data: { name: 'sample-compressed.webp', format: 'webp' } } }],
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
    { title: 'a required option is missing', args: { input: png, effects: 'gamma' }, expect: { error: 'gamma: needs gamma=<value>' } },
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
  'gamma-correction': [effect('gamma', { gamma: 2.2 }), { title: 'gamma is required', args: { input: png }, expect: { error: 'missing required parameter "gamma"' } }],
  'hue-shift': [effect('hue-saturation', { hue: 120, saturation: -20 })],
  'solarize-image': [effect('solarize', { threshold: 128 })],
  'brightness-contrast': [effect('brightness-contrast', { brightness: 10, contrast: 20 }), { title: 'out of range', args: { input: png, contrast: 150 }, expect: { error: '"contrast" must be a number from -100 to 100' } }],

  'image-metadata': [
    { args: { input: { fixture: 'images-exif-jpeg' } }, expect: {
      data: { format: 'jpeg', width: 64, height: 48, aspectRatio: '4:3', orientation: 6, displayWidth: 48, displayHeight: 64, hasExif: true, hasGps: true, exif: { make: 'Gruntcam', model: 'GK-1', orientation: 6 }, gps: { latitude: 51.5, longitude: -0.125 } },
      contains: ['Format: JPEG', 'Dimensions: 64 x 48 px (aspect ratio 4:3', 'Camera make: Gruntcam', 'EXIF orientation: 6 (rotate 90 degrees clockwise to display), so it displays as 48 x 64', 'GPS location: 51.5, -0.125'],
    }, source: 'exiftool -n: Make Gruntcam, Model GK-1, Orientation 6, GPSLatitude 51.5, GPSLongitude -0.125' },
    { title: 'PNG without metadata', args: { input: png }, expect: { data: { format: 'png', width: 64, height: 48, aspectRatio: '4:3', hasExif: false, hasGps: false }, contains: ['EXIF: none', 'GPS location: none'] } },
    { title: 'not an image', args: { input: { fixture: 'bin' } }, expect: { error: 'not a recognised image' } },
  ],
  'image-dimensions': [
    { args: { input: png }, expect: { text: 'sample.png: 64 x 48 px (aspect ratio 4:3, 0 megapixels), PNG', data: { width: 64, height: 48, aspectRatio: '4:3', megapixels: 0 } }, source: 'sips -g pixelWidth -g pixelHeight' },
    { title: 'a sideways JPEG reports the display size too', args: { input: { fixture: 'images-exif-jpeg' } }, expect: { text: 'camera.jpg: 64 x 48 px (aspect ratio 4:3, 0 megapixels), JPEG\nEXIF orientation: 6 (rotate 90 degrees clockwise to display), so it displays as 48 x 64', data: { displayWidth: 48, displayHeight: 64 } } },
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
