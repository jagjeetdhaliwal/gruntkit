import type { Examples } from './types.ts';
import { addFixture } from './fixtures.ts';
import { need, type Platform, type Surface } from '../platform.ts';
import type { FileData } from '../registry.ts';
import { encodeQr } from '../engines/design/qr.ts';

// The "png" fixture is 64 x 48: red left half, blue right half, a white 8 x 8
// square at (4, 4): 1472 red, 1536 blue and 64 white pixels. Sizes and counts
// below are worked out by hand from that; pixel values are checked in
// test/compose.test.ts.

async function drawn(platform: Platform, name: string, width: number, height: number, paint: (context: Surface['context']) => void): Promise<FileData> {
  const graphics = need(platform, 'graphics');
  const surface = graphics.create(width, height);
  paint(surface.context);
  return { name, type: 'image/png', bytes: await graphics.encode(surface, 'png') };
}

/** The png fixture with a green 2 x 2 square at (40, 10): differs from it in exactly 4 pixels. */
addFixture('compose-changed', (platform) => drawn(platform, 'changed.png', 64, 48, (c) => {
  c.fillStyle = '#ff0000'; c.fillRect(0, 0, 32, 48);
  c.fillStyle = '#0000ff'; c.fillRect(32, 0, 32, 48);
  c.fillStyle = '#ffffff'; c.fillRect(4, 4, 8, 8);
  c.fillStyle = '#00ff00'; c.fillRect(40, 10, 2, 2);
}));
/** A logo on white: 40 x 30, a blue 20 x 10 bar at (10, 10) with a white 4 x 4 hole at (18, 13). */
addFixture('compose-logo', (platform) => drawn(platform, 'logo.png', 40, 30, (c) => {
  c.fillStyle = '#ffffff'; c.fillRect(0, 0, 40, 30);
  c.fillStyle = '#1d4ed8'; c.fillRect(10, 10, 20, 10);
  c.fillStyle = '#ffffff'; c.fillRect(18, 13, 4, 4);
}));
/** A "signature" scan: 40 x 20 white paper with a black 10 x 4 stroke at (5, 8). */
addFixture('compose-signature', (platform) => drawn(platform, 'signature.png', 40, 20, (c) => {
  c.fillStyle = '#ffffff'; c.fillRect(0, 0, 40, 20);
  c.fillStyle = '#000000'; c.fillRect(5, 8, 10, 4);
}));
/** A scanned signature: dark ink strokes on off-white paper, 320 x 120. */
addFixture('compose-signature-scan', (platform) => drawn(platform, 'signature-scan.png', 320, 120, (c) => {
  c.fillStyle = '#f3efe6'; c.fillRect(0, 0, 320, 120);
  c.strokeStyle = '#1b1f3a'; c.lineWidth = 4; c.lineCap = 'round'; c.lineJoin = 'round';
  c.beginPath();
  c.moveTo(30, 80);
  c.bezierCurveTo(50, 10, 80, 10, 70, 70);
  c.bezierCurveTo(65, 100, 100, 40, 120, 60);
  c.bezierCurveTo(140, 80, 150, 30, 175, 55);
  c.bezierCurveTo(195, 75, 210, 35, 235, 60);
  c.bezierCurveTo(255, 80, 270, 50, 295, 45);
  c.stroke();
  c.beginPath(); c.moveTo(40, 95); c.lineTo(280, 88); c.stroke();
}));
/** A green screen: 40 x 30 of #00ff00 with a red 10 x 10 subject at (15, 10). */
addFixture('compose-green', (platform) => drawn(platform, 'green.png', 40, 30, (c) => {
  c.fillStyle = '#00ff00'; c.fillRect(0, 0, 40, 30);
  c.fillStyle = '#ff0000'; c.fillRect(15, 10, 10, 10);
}));
/** A QR code for "https://example.com/gruntkit", 4 px modules with a 4-module quiet zone. */
export const QR_TEXT = 'https://example.com/gruntkit';
addFixture('compose-qr', (platform) => {
  const symbol = encodeQr(new TextEncoder().encode(QR_TEXT), 'M');
  const side = (symbol.size + 8) * 4;
  return drawn(platform, 'qr.png', side, side, (c) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, side, side);
    c.fillStyle = '#000000';
    symbol.modules.forEach((row, y) => row.forEach((on, x) => { if (on) c.fillRect((x + 4) * 4, (y + 4) * 4, 4, 4); }));
  });
});

const png = { fixture: 'png' };
const sized = (width: number, height: number, type = 'image/png', count = 1) => ({ files: { count, type, image: { width, height } } });
const HAND = 'sizes worked out by hand from the 64x48 fixture';

/** A social preset: the 64x48 fixture fitted (enlarged) to the platform size. */
const social = (platform: string, width: number, height: number) => [{
  args: { input: png },
  expect: { ...sized(width, height), data: { platform, width, height, fit: 'cover' }, contains: [`Fitted 64x48 to ${width}x${height} (${platform}, cover). The source is smaller than the canvas, so it was enlarged.`] },
}];

export const composeExamples: Examples = {
  'image-filters': [
    { args: { input: png, filter: 'grayscale' }, expect: { ...sized(64, 48), data: { applied: ['grayscale'], files: [{ name: 'sample-filtered.png' }] }, contains: ['Applied grayscale'] } },
    { title: 'adjustments only', args: { input: { fixture: 'jpeg' }, brightness: 110, contrast: 120, saturation: 50 }, expect: { ...sized(64, 48, 'image/jpeg'), data: { applied: ['brightness 110%', 'contrast 120%', 'saturation 50%'] } } },
    { title: 'nothing to do is an error', args: { input: png }, expect: { error: 'Nothing to do' } },
  ],
  'image-redact': [
    { title: 'cover the white square', args: { input: png, regions: '4,4,8,8', method: 'solid', color: '#000000' }, expect: { ...sized(64, 48), contains: ['1 region: covered with a solid colour', 'sample-redacted.png (64x48'], data: { regions: [{ x: 4, y: 4, width: 8, height: 8 }] } } },
    { title: 'blur a region given in percent', args: { input: png, regions: '0,0,50%,50%' }, expect: { ...sized(64, 48), data: { method: 'blur', regions: [{ x: 0, y: 0, width: 32, height: 24 }], strength: [6] } }, source: 'automatic radius max(6, round(24 / 5))' },
    { title: 'a region past the edge is cut to the image', args: { input: png, regions: '60,0,10,10' }, expect: { data: { regions: [{ x: 60, y: 0, width: 4, height: 10 }], clippedRegions: 1 }, contains: ['cut to fit'] }, source: '60..69 overlaps the 64 px wide image in 60..63' },
    { title: 'a region wholly outside the image is an error', args: { input: png, regions: '100,0,10,10' }, expect: { error: 'lies wholly outside the 64x48 image' } },
  ],
  'image-pixelate': [
    { args: { input: png, strength: 8 }, expect: { ...sized(64, 48), data: { method: 'pixelate', strength: [8] }, contains: ['The whole image: pixelated (block 8 px)'] } },
    { title: 'one region, automatic block size', args: { input: png, regions: '0,0,30,30' }, expect: { ...sized(64, 48), data: { strength: [6], regions: [{ x: 0, y: 0, width: 30, height: 30 }] } } },
  ],

  'image-split': [
    { args: { input: png, rows: 2, columns: 4 }, expect: { files: { count: 8, type: 'image/png', image: { width: 16, height: 24 } }, contains: ['Split 64x48 into 2 rows x 4 columns (8 tiles, row by row)', 'sample-r2-c4.png (16x24'] }, source: HAND },
    { title: 'an Instagram profile grid: 3:4 tiles, numbered in posting order', args: { input: png, rows: 3, columns: 3, tileShape: '3:4', fit: 'crop', order: 'posting' }, expect: { files: { count: 9, type: 'image/png', image: { width: 12, height: 16 } }, contains: ['Cropped to 36x48 (centred) so every tile is 12x16, 3:4', 'tile 1 (r3-c3, bottom right) first', 'sample-1-r3-c3.png (12x16', 'sample-9-r1-c1.png (12x16'] }, source: 'tile width floor(min(64 / 3, 48 x 3/4 / 3)) = 12, height 16; 3 x 12 by 3 x 16 is 36x48' },
    { title: 'three strips, top to bottom', args: { input: png, rows: 3, columns: 1 }, expect: { files: { count: 3, type: 'image/png', image: { width: 64, height: 16 } }, contains: ['Split 64x48 into 3 rows x 1 column (3 tiles, row by row)'] }, source: '48 / 3 = 16 high, the whole 64 wide' },
    { title: 'four square tiles, the whole image kept with padding', args: { input: png, rows: 2, columns: 2, tileShape: '1:1', fit: 'pad' }, expect: { files: { count: 4, type: 'image/png', image: { width: 32, height: 32 } } }, source: 'padded to 64x64, a square of the longer side, so each of the 2 x 2 tiles is 32x32' },
    { title: 'a 1 x 1 grid is an error', args: { input: png, rows: 1, columns: 1 }, expect: { error: 'nothing to split' } },
  ],
  'image-combine': [
    { args: { inputs: [png, { fixture: 'jpeg' }], direction: 'horizontal', gap: 8, background: '#ffffff' }, expect: { ...sized(136, 48), data: { placed: [{ name: 'sample.png', x: 0, y: 0, width: 64, height: 48 }, { name: 'sample.jpg', x: 72, y: 0, width: 64, height: 48 }] } }, source: '64 + 8 + 64' },
    { title: 'grid of three, two columns', args: { inputs: [png, png, png], direction: 'grid', columns: 2 }, expect: sized(128, 96) },
    { title: 'scaled to the first image\'s width', args: { inputs: [png, { fixture: 'compose-logo' }], match: 'first' }, expect: { ...sized(64, 96), data: { placed: [{ y: 0, height: 48 }, { y: 48, width: 64, height: 48 }] } }, source: 'the 40x30 logo scaled to width 64 is 48 high: 48 + 48' },
    { title: 'one image is an error', args: { inputs: [png] }, expect: { error: 'at least two images' } },
  ],
  'screenshot-stitch-vertical': [{ args: { inputs: [png, { fixture: 'jpeg' }] }, expect: { ...sized(64, 96), data: { direction: 'vertical', placed: [{ y: 0 }, { y: 48 }] } } }],
  'screenshot-stitch-horizontal': [{ args: { inputs: [png, png], gap: 4 }, expect: { ...sized(132, 48), data: { direction: 'horizontal', placed: [{ x: 0 }, { x: 68 }] } } }],
  'image-collage-maker': [
    { title: 'four photos, two by two', args: { inputs: [png, { fixture: 'jpeg' }, png, { fixture: 'jpeg' }], width: 400 }, expect: {
      ...sized(400, 400, 'image/jpeg'),
      data: { layout: 'auto', width: 400, height: 400, cells: [
        { name: 'sample.png', x: 10, y: 10, width: 185, height: 185 }, { name: 'sample.jpg', x: 205, y: 10, width: 185, height: 185 },
        { x: 10, y: 205, width: 185, height: 185 }, { x: 205, y: 205, width: 185, height: 185 }] },
    }, source: '400 less two 10 px borders is 380; less one 10 px gap, 370 shared by two: 185 each' },
    { title: 'one big photo on the left, 16:9', args: { inputs: [png, png, png], layout: 'big-left', aspect: '16:9', width: 320, gap: 4, border: 0, format: 'png' }, expect: {
      ...sized(320, 180),
      data: { cells: [{ x: 0, y: 0, width: 158, height: 180 }, { x: 162, y: 0, width: 158, height: 88 }, { x: 162, y: 92, width: 158, height: 88 }] },
    }, source: '(320 - 4) / 2 = 158 wide; the right column (180 - 4) / 2 = 88 high' },
    { title: 'five photos for a story: two over three', args: { inputs: [png, png, png, png, png], aspect: '9:16', width: 180 }, expect: {
      ...sized(180, 320, 'image/jpeg'),
      data: { cells: [{ x: 10, y: 10, width: 75, height: 145 }, { x: 95, y: 10, width: 75, height: 145 }, { x: 10, y: 165, width: 47, height: 145 }, { x: 67, y: 165, width: 46, height: 145 }, { x: 123, y: 165, width: 47, height: 145 }] },
    }, source: 'height 180 x 16 / 9 = 320; rows (300 - 10) / 2 = 145; the row of three splits 140 px at 0, 47, 93 and 140' },
    { title: 'one photo is not a collage', args: { inputs: [png] }, expect: { error: 'between 2 and 9 photos' } },
  ],
  'contact-sheet': [
    { args: { inputs: [png, { fixture: 'jpeg' }, png], columns: 3, cellWidth: 80, cellHeight: 60, gap: 10, margin: 20 }, expect: { ...sized(300, 118), data: { columns: 3, rows: 1, cells: [{ name: 'sample.png', x: 20, y: 20 }, { x: 110, y: 20 }, { x: 200, y: 20 }] } }, source: 'width 2 x 20 + 3 x 90 - 10; height 2 x 20 + 60 + label 18 (font 10 x 1.8)' },
    { title: 'no labels, with a title', args: { inputs: [png, png], columns: 2, cellWidth: 64, cellHeight: 48, gap: 0, margin: 0, labels: false, title: 'Proofs' }, expect: { ...sized(128, 84), data: { cells: [{ x: 0, y: 36 }, { x: 64, y: 36 }] } }, source: 'title band round(20 x 1.8) = 36 above 48' },
  ],
  'sprite-sheet-generator': [
    { args: { inputs: [png, png, png] }, expect: {
      ...sized(128, 96), data: { columns: 2, rows: 2, cellWidth: 64, cellHeight: 48, frames: [{ name: 'sample', x: 0, y: 0 }, { name: 'sample-2', x: 64, y: 0 }, { name: 'sample-3', x: 0, y: 48 }] },
      contains: ['.sprite { background-image: url("sprites.png");', '.sprite-sample-2 { width: 64px; height: 48px; background-position: -64px 0; }', '.sprite-sample-3 { width: 64px; height: 48px; background-position: 0 -48px; }'],
    }, source: 'columns = ceil(sqrt 3) = 2' },
    { title: 'one row with padding', args: { inputs: [png, png, png], layout: 'horizontal', padding: 2, prefix: 'icon' }, expect: { ...sized(196, 48), contains: ['.icon-sample-3 { width: 64px; height: 48px; background-position: -132px 0; }'] } },
    { title: 'a prefix that is not a CSS name is an error', args: { inputs: [png], prefix: '1x' }, expect: { error: 'prefix must start with a letter' } },
  ],

  'color-extractor': [
    { args: { input: png }, expect: {
      text: '#0000ff  50.00%  rgb(0, 0, 255)\n#ff0000  47.92%  rgb(255, 0, 0)\n#ffffff  2.08%  rgb(255, 255, 255)',
      data: { exact: true, pixelsSampled: 3072, transparentPercent: 0, colors: [{ hex: '#0000ff', share: 50 }, { hex: '#ff0000', share: 47.92 }, { hex: '#ffffff', share: 2.08 }] },
    }, source: 'pixel counts by hand: 1536, 1472 and 64 of 3072' },
  ],
  'image-color-picker': [
    { args: { input: png, x: 4, y: 4, count: 0 }, expect: {
      text: 'Pixel (4, 4) of 64x48:\nhex: #ffffff\nrgb: rgb(255, 255, 255)\nhsl: hsl(0, 0%, 100%)\nalpha: 255 of 255 (opaque)',
      data: { x: 4, y: 4, hex: '#ffffff', r: 255, g: 255, b: 255, h: 0, s: 0, l: 100, alpha: 255, sampledPixels: 1 },
    }, source: 'the white square covers (4, 4) to (11, 11)' },
    { title: 'a red pixel and the dominant colours', args: { input: png, x: 0, y: 47, count: 3 }, expect: {
      contains: ['hex: #ff0000', 'hsl: hsl(0, 100%, 50%)', 'Dominant colours:\n#0000ff  50.00%  rgb(0, 0, 255)\n#ff0000  47.92%'],
      data: { hex: '#ff0000', dominant: [{ hex: '#0000ff', share: 50 }, { hex: '#ff0000', share: 47.92 }, { hex: '#ffffff', share: 2.08 }] },
    } },
    { title: 'the mean of a 3 x 3 square across the red-blue edge', args: { input: png, x: 31, y: 20, radius: 1, count: 0 }, expect: {
      data: { hex: '#aa0055', r: 170, g: 0, b: 85, h: 330, s: 100, l: 33, sampledPixels: 9 }, contains: ['Mean of 9 pixels around (31, 20)'],
    }, source: 'columns 30 and 31 are red, 32 is blue: 6 x 255 / 9 = 170 red, 3 x 255 / 9 = 85 blue; hue 330, lightness 170 / 255 / 2 = 33%' },
    { title: 'a point outside the image', args: { input: png, x: 64, y: 0 }, expect: { error: '(64, 0) is outside the 64x48 image' } },
  ],
  'image-palette': [
    { args: { input: png, count: 3, swatchSize: 20 }, expect: { ...sized(60, 20), data: { exact: true, colors: [{ hex: '#0000ff' }, { hex: '#ff0000' }, { hex: '#ffffff' }] }, contains: ['#0000ff  50.00%', 'Swatches left to right in sample-palette.png (60x20'] } },
  ],
  'image-compare': [
    { args: { inputs: [png, { fixture: 'compose-changed' }] }, expect: {
      ...sized(64, 48),
      data: { identical: false, differingPixels: 4, totalPixels: 3072, differingPercent: 0.1302, maxChannelDifference: 255, meanAbsoluteError: 0.166, rmse: 6.5065, boundingBox: { x: 40, y: 10, width: 2, height: 2 } },
      contains: ['4 of 3072 pixels differ (0.1302%).', 'Differences lie within x 40-41, y 10-11.'],
    }, source: 'blue to green changes G and B by 255 in 4 pixels: MAE 2040 / 12288, RMSE sqrt(520200 / 12288)' },
    { title: 'identical images', args: { inputs: [png, png] }, expect: { text: 'Identical: all 3072 pixels match exactly (64x48).', data: { identical: true, differingPixels: 0 } } },
    { title: 'different sizes are reported, not compared', args: { inputs: [png, { fixture: 'compose-logo' }] }, expect: { data: { identical: false, sameSize: false }, contains: ['Different sizes: sample.png is 64x48, logo.png is 40x30.'] } },
    { title: 'exactly two images', args: { inputs: [png] }, expect: { error: 'exactly two images' } },
  ],
  'color-blindness-simulator': [
    { args: { input: png, type: 'deuteranopia' }, expect: { ...sized(64, 48), data: { types: ['deuteranopia'], files: [{ name: 'sample-deuteranopia.png' }] } } },
    { title: 'achromatopsia', args: { input: { fixture: 'jpeg' }, type: 'achromatopsia' }, expect: { ...sized(64, 48, 'image/jpeg'), data: { types: ['achromatopsia'] } } },
  ],
  'image-color-blindness': [{ args: { input: png }, expect: { files: { count: 4, type: 'image/png', image: { width: 64, height: 48 } }, data: { types: ['protanopia', 'deuteranopia', 'tritanopia', 'achromatopsia'] } } }],

  'image-watermark': [
    { args: { input: png, text: '© Gruntkit', position: 'bottom-right', opacity: 60 }, expect: { ...sized(64, 48), data: { position: 'bottom-right', watermarkWidth: 16, copies: 1 } }, source: '25% of 64 px' },
    { title: 'an image watermark, tiled', args: { input: png, watermark: { fixture: 'compose-logo' }, position: 'tile' }, expect: { ...sized(64, 48), data: { watermarkWidth: 16, watermarkHeight: 12, copies: 9 } }, source: 'stamp 16x12 stepped 24 across and 36 down: rows at y -12 and 24 hold 4 and 5 copies' },
    { title: 'text or an image is needed', args: { input: png }, expect: { error: 'Give watermark text' } },
  ],
  'meme-generator': [
    { args: { input: png, topText: 'when the build', bottomText: 'passes first time' }, expect: { ...sized(64, 48), data: { topText: 'WHEN THE BUILD', bottomText: 'PASSES FIRST TIME', fontSizes: [12, 12] } }, source: 'automatic size starts at max(12, 64 / 10) = 12, the floor' },
    { title: 'no text is an error', args: { input: png }, expect: { error: 'Give topText, bottomText or both' } },
  ],
  'add-caption': [
    { args: { input: png, text: 'Hi' }, expect: { ...sized(64, 84), data: { lines: ['Hi'], band: { x: 0, y: 48, width: 64, height: 36 }, fontSize: 12 } }, source: 'font 12, padding 10, line 16: band 16 + 2 x 10 = 36' },
    { title: 'above the image', args: { input: { fixture: 'jpeg' }, text: 'Hi', position: 'above' }, expect: { ...sized(64, 84, 'image/jpeg'), data: { band: { y: 0, height: 36 } } } },
    { title: 'empty text is an error', args: { input: png, text: '   ' }, expect: { error: 'The caption text is empty' } },
  ],
  'add-text-to-image': [
    { args: { input: png, text: 'Hello', x: '10%', y: '10%', fontSize: 12 }, expect: { ...sized(64, 48), data: { lines: ['Hello'], block: { x: 6, y: 5, height: 15 }, fontSize: 12 } }, source: '10% of 64 and 48, rounded; line height round(12 x 1.25)' },
    { title: 'x without y is an error', args: { input: png, text: 'Hello', x: '10' }, expect: { error: 'Set both x and y, or neither' } },
  ],
  'code-to-image': [
    { args: { input: 'let x = 1;\nx += 2;' }, expect: { ...sized(592, 448), data: { lines: 2, theme: 'dark' } }, source: 'panel 200 x 128 (text width floor 160, header 40, 2 lines of 24, insets 20) plus padding 48, at scale 2' },
    { title: 'light, no header, scale 1', args: { input: 'ok', theme: 'light', header: false, padding: 16, scale: 1 }, expect: { ...sized(232, 96), data: { lines: 1, theme: 'light' } } },
    { title: 'blank input is an error', args: { input: '\n\n' }, expect: { error: 'There is no text to draw' } },
  ],
  'image-to-ascii': [
    { args: { input: png, width: 4, charAspect: 1 }, expect: { text: '+#@@\n##@@\n##@@', data: { columns: 4, rows: 3 } }, source: 'by hand: red ink 1 - 0.2126 gives "#", blue 1 - 0.0722 gives "@", the top-left 16x16 cell is a quarter white (ink 0.5906, "+")' },
    { title: 'inverted for dark terminals', args: { input: png, width: 4, charAspect: 1, invert: true }, expect: { text: '=:\n::\n::' } },
    { title: 'a one-character ramp is an error', args: { input: png, ramp: '#' }, expect: { error: 'ramp needs at least two characters' } },
  ],

  'square-image-no-crop': [
    { args: { input: png, background: 'transparent' }, expect: { ...sized(64, 64), data: { size: 64, background: 'transparent', placed: { x: 0, y: 8, width: 64, height: 48 } } }, source: 'the longer side is 64; (64 - 48) / 2 = 8 above and below' },
    { title: 'blurred background at 128 px', args: { input: png, size: 128 }, expect: { ...sized(128, 128), data: { size: 128, background: 'blur', blur: 6, placed: { x: 0, y: 16, width: 128, height: 96 } } }, source: 'scaled by 2; blur radius round(128 / 20) = 6' },
    { title: 'black bars with padding, as JPEG', args: { input: png, background: 'color', color: '#000000', size: 100, padding: 10, format: 'jpeg' }, expect: { ...sized(100, 100, 'image/jpeg'), data: { placed: { x: 10, y: 20, width: 80, height: 60 } } }, source: '80 px of room: 64 x 48 scaled by 1.25 is 80 x 60, 20 px from the top' },
    { title: 'padding that leaves no room', args: { input: png, size: 40, padding: 20 }, expect: { error: 'leaves no room' } },
  ],
  'screenshot-studio': [
    { args: { input: png, padding: 32 }, expect: { ...sized(128, 112), data: { frame: 'none', screen: { x: 32, y: 32, width: 64, height: 48 } } }, source: HAND },
    { title: 'a laptop on a flat colour', args: { input: png, frame: 'laptop', padding: 32, background: '#ffffff' }, expect: { ...sized(152, 130), data: { screen: { x: 44, y: 38 } } }, source: 'lid 76x60 (bezel 6), overhang 6, base 6' },
    { title: 'three background colours is an error', args: { input: png, background: '#000, #fff, #f00' }, expect: { error: 'background takes one colour, or two' } },
  ],
  'browser-mockup': [{ args: { input: png, title: 'example.com', padding: 32 }, expect: { ...sized(128, 135), data: { frame: 'browser', screen: { x: 32, y: 55 } } }, source: 'bar round(46 x 0.5) = 23 above the 48 px image' }],
  'macos-window-frame': [{ args: { input: png, title: 'Notes', padding: 32 }, expect: { ...sized(128, 129), data: { frame: 'macos', screen: { x: 32, y: 49 } } }, source: 'title bar round(34 x 0.5) = 17' }],
  'windows-window-frame': [{ args: { input: png, title: 'Notes', padding: 32, theme: 'dark' }, expect: { ...sized(128, 129), data: { frame: 'windows', screen: { x: 32, y: 49 } } } }],
  'phone-mockup': [{ args: { input: png, padding: 32 }, expect: { ...sized(140, 124), data: { frame: 'phone', screen: { x: 38, y: 38 } } }, source: 'bezel max(6, round(48 x 0.045)) = 6' }],
  'laptop-mockup': [{ args: { input: png, padding: 32 }, expect: { ...sized(152, 130), data: { frame: 'laptop', screen: { x: 44, y: 38, width: 64, height: 48 } } } }],

  'favicon-generator': [
    { args: { input: png, fit: 'cover' }, expect: {
      files: { count: 8 },
      contains: ['favicon.ico (16, 32, 48 px', 'favicon-32x32.png (32x32', 'apple-touch-icon.png (180x180', 'icon-512.png (512x512', '<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">', 'smaller than the largest icon (512 px)'],
      data: { manifest: { icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }] } },
    } },
  ],
  'text-favicon': [
    { args: { input: 'G', background: '#2563eb' }, expect: { files: { count: 8 }, contains: ['favicon-16x16.png (16x16', 'icon-192.png (192x192'], data: { manifest: { theme_color: '#2563eb', background_color: '#2563eb' } } } },
    { title: 'more than three characters is an error', args: { input: 'ABCD' }, expect: { error: 'one to three characters' } },
  ],
  'image-to-ico': [
    { args: { input: png, sizes: '16,32' }, expect: { files: { count: 1, type: 'image/x-icon' }, data: { files: [{ name: 'sample.ico', sizes: [16, 32] }] }, contains: ['sample.ico (2 images: 16x16, 32x32;'] }, source: 'Python PIL opens the .ico with sizes {(16, 16), (32, 32)}' },
    { title: 'ICO images are at most 256 px', args: { input: png, sizes: '512' }, expect: { error: 'sizes must be whole numbers from 1 to 256' } },
  ],
  'app-icon-generator': [
    { args: { input: png }, expect: { files: { count: 11, type: 'image/png' }, contains: ['sample-48.png (48x48', 'sample-1024.png (1024x1024'] } },
    { title: 'one size', args: { input: png, sizes: '64', fit: 'cover' }, expect: { ...sized(64, 64), data: { files: [{ name: 'sample-64.png', width: 64, height: 64 }] } } },
  ],
  'gif-maker': [
    { args: { inputs: [png, { fixture: 'compose-changed' }], delay: 200 }, expect: {
      files: { count: 1, type: 'image/gif' },
      data: { frames: 2, delayMs: 200, loop: true, framesReducedTo256Colors: 0, files: [{ name: 'sample-animated.gif', width: 64, height: 48 }] },
      matches: '^sample-animated\\.gif \\(64x48, 2 frames, 200 ms each, loops forever, [\\d.]+ (B|kB)\\)\\. All colours are kept exactly\\.$',
    }, source: 'Python PIL reads 2 frames of 64x48 with duration 200 ms and loop 0' },
    { title: 'played once, scaled', args: { inputs: [png, png], delay: 1000, loop: false, width: 32 }, expect: { data: { delayMs: 1000, loop: false, files: [{ width: 32, height: 24 }] }, contains: ['plays once'] } },
    { title: 'too short a delay is an error', args: { inputs: [png], delay: 5 }, expect: { error: 'delay must be a whole number from 20 to 60000' } },
  ],

  'remove-background': [
    { args: { input: { fixture: 'compose-logo' } }, expect: { ...sized(40, 30), data: { color: '#ffffff', clearedPixels: 1000, scope: 'connected' }, contains: ['Removed #ffffff (tolerance 24, connected). 1000 of 1200 pixels (83.33%) made fully transparent.'] }, source: '40x30 minus the 20x10 bar; the enclosed 4x4 hole is kept' },
    { title: 'trimmed to the subject', args: { input: { fixture: 'compose-logo' }, trim: true }, expect: { ...sized(20, 10), data: { trimmedTo: { x: 10, y: 10, width: 20, height: 10 } } } },
    { title: 'auto-detected corner colour', args: { input: png }, expect: { ...sized(64, 48), data: { color: '#ff0000', clearedPixels: 1472 }, contains: ['1472 of 3072 pixels (47.92%)'] }, source: 'corners are 2 red and 2 blue; top-left wins the tie' },
  ],
  'remove-white-background': [
    { args: { input: { fixture: 'compose-logo' } }, expect: { ...sized(40, 30), data: { color: '#ffffff', clearedPixels: 1000, scope: 'connected' }, contains: ['1000 of 1200 pixels (83.33%)'] }, source: 'only the white touching the border; the 16-pixel hole inside the logo is kept' },
    { title: 'also white inside the picture', args: { input: { fixture: 'compose-logo' }, scope: 'everywhere' }, expect: { data: { clearedPixels: 1016 } }, source: 'everywhere also clears the 16-pixel hole: 1000 + 16' },
  ],
  'signature-extractor': [
    { title: 'a scanned signature: the paper becomes transparent and the picture is trimmed to the ink', args: { input: { fixture: 'compose-signature-scan' } },
      expect: { files: { count: 1, type: 'image/png' }, data: { threshold: 120, alreadyTransparent: 0 }, contains: ['made fully transparent. Trimmed to the remaining content'] },
      source: 'the paper (luma about 239) is above the 200 cut-off, so only the ink strokes (about 270 x 75 px from x = 28) remain' },
    { args: { input: { fixture: 'compose-signature' } }, expect: { ...sized(10, 4), data: { clearedPixels: 760, trimmedTo: { x: 5, y: 8, width: 10, height: 4 } }, contains: ['Kept pixels darker than luma 120 (fading out up to 200). 760 of 800 pixels (95%) made fully transparent. Trimmed to the remaining content at 5,8.'] }, source: '800 pixels minus the 40-pixel stroke' },
    { title: 'recoloured, not trimmed', args: { input: { fixture: 'compose-signature' }, ink: '#1d4ed8', trim: false }, expect: sized(40, 20) },
    { title: 'nothing at or below the threshold is an error', args: { input: { fixture: 'compose-logo' }, threshold: 0, softness: 0 }, expect: { error: 'no ink is left' } },
  ],
  'green-screen-remover': [
    { args: { input: { fixture: 'compose-green' }, trim: true }, expect: { ...sized(10, 10), data: { screen: 'green', clearedPixels: 1100, trimmedTo: { x: 15, y: 10, width: 10, height: 10 } }, contains: ['1100 of 1200 pixels (91.67%)'] }, source: '40x30 minus the 10x10 subject' },
    { title: 'blue screen', args: { input: png, screen: 'blue' }, expect: { ...sized(64, 48), data: { clearedPixels: 1536 } }, source: 'the blue half: 32 x 48' },
  ],
  'qr-scanner': [
    { args: { input: { fixture: 'compose-qr' } }, expect: { text: QR_TEXT, data: { text: QR_TEXT, encoding: 'utf-8', byteLength: 28, version: 3, modules: 29, errorCorrection: 'M', inverted: false } }, source: 'macOS CoreImage CIDetector (QR) reads the fixture as https://example.com/gruntkit; ISO 18004 capacity: 28 bytes need version 3 at level M (2-M holds 26)' },
    { title: 'no code in the image', args: { input: png }, expect: { error: 'No readable QR code found' } },
  ],

  'social-image-resizer': [
    { args: { input: png, platform: 'pinterest-pin' }, expect: { ...sized(1000, 1500), data: { platform: 'pinterest-pin', width: 1000, height: 1500 } } },
    { title: 'custom size, letterboxed', args: { input: png, width: 300, height: 100, fit: 'contain', format: 'jpeg' }, expect: { ...sized(300, 100, 'image/jpeg'), data: { platform: 'custom' }, contains: ['Fitted 64x48 to 300x100 (custom 300x100, contain).'] } },
    { title: 'a custom platform without a size is an error', args: { input: png, platform: 'custom' }, expect: { error: 'A custom size needs both width and height' } },
    { title: 'width above 8000 is an error', args: { input: png, width: 9000 }, expect: { error: 'width must be a whole number from 0 to 8000' } },
  ],
  'instagram-post-image': social('instagram-post', 1080, 1080),
  'instagram-story-image': social('instagram-story', 1080, 1920),
  'linkedin-banner-image': social('linkedin-banner', 1584, 396),
  'linkedin-post-image': social('linkedin-post', 1200, 627),
  'og-image-maker': social('og-image', 1200, 630),
  'profile-picture-maker': [
    ...social('profile', 400, 400),
    { title: 'round avatar', args: { input: png, shape: 'circle', width: 96, height: 96 }, expect: { ...sized(96, 96), data: { width: 96, height: 96 } } },
  ],
  'x-header-image': social('x-header', 1500, 500),
  'x-post-image': social('x-post', 1600, 900),
  'youtube-banner-image': [
    { args: { input: png }, expect: { ...sized(2560, 1440, 'image/jpeg'), data: { platform: 'youtube-banner', format: 'jpeg', overLimit: false } }, source: 'JPEG by default: YouTube Help, Manage your channel branding (support.google.com/youtube/answer/10456525), banners 6 MB or smaller' },
    { title: 'PNG when asked', args: { input: png, format: 'png' }, expect: { ...sized(2560, 1440), data: { format: 'png' } } },
  ],
  'youtube-thumbnail-image': [
    { args: { input: png }, expect: { ...sized(3840, 2160), data: { platform: 'youtube-thumbnail', width: 3840, height: 2160 }, contains: ['3840x2160 is the size YouTube Help recommends'] }, source: 'YouTube Help, Add video thumbnails (support.google.com/youtube/answer/72431), read 2026-12-14' },
    { title: 'the long-standing 1280 x 720', args: { input: png, width: 1280, height: 720 }, expect: { ...sized(1280, 720), data: { platform: 'custom' } } },
  ],
};
