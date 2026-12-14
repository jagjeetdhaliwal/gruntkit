import { ijgTable } from '../engines/images/lab.ts';
import { addFixture } from './fixtures.ts';
import type { Examples } from './types.ts';

// The sample picture (red left half, blue right half, white square near the top left) at half size: 32 x 24.
addFixture('png-half', async (platform) => {
  const graphics = platform.graphics!;
  const surface = graphics.create(32, 24);
  const c = surface.context;
  c.fillStyle = '#ff0000'; c.fillRect(0, 0, 16, 24);
  c.fillStyle = '#0000ff'; c.fillRect(16, 0, 16, 24);
  c.fillStyle = '#ffffff'; c.fillRect(2, 2, 4, 4);
  return { name: 'sample-small.png', type: 'image/png', bytes: await graphics.encode(surface, 'png') };
});

// The headers of a 640 x 480 JPEG saved by libjpeg at quality 75 with 4:2:0 colour (tables only, no image data).
const LUMA = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const CHROMA = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, ...new Array<number>(32).fill(99)];
const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
function jpegHeader(luma: number[], chroma: number[], sof = 0xc0): Uint8Array {
  const zig = (table: number[]) => ZIGZAG.map((pos) => table[pos]!);
  return Uint8Array.from([
    0xff, 0xd8,
    0xff, 0xdb, 0, 132, 0x00, ...zig(luma), 0x01, ...zig(chroma),
    0xff, sof, 0, 17, 8, 480 >> 8, 480 & 255, 640 >> 8, 640 & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
    0xff, 0xd9,
  ]);
}
addFixture('jpeg-q75-header', async () => ({ name: 'q75.jpg', type: 'image/jpeg', bytes: jpegHeader(ijgTable(LUMA, 75), ijgTable(CHROMA, 75)) }));
// The same with every luminance entry raised by 1 and progressive coding: not a libjpeg table any more.
addFixture('jpeg-custom-header', async () => ({ name: 'camera.jpg', type: 'image/jpeg', bytes: jpegHeader(ijgTable(LUMA, 75).map((v) => v + 1), ijgTable(CHROMA, 75), 0xc2) }));

const GIF = { fixture: 'gif-animated' };
const PNG = { fixture: 'png' };

export const imageLabExamples: Examples = {
  'gif-resize': [
    { args: { input: GIF, width: 8 }, expect: { files: { count: 1, type: 'image/gif', image: { width: 8, height: 6 } }, data: { name: 'spinner-8x6.gif', frames: 3, delays: [100, 200, 300], loops: 0 } } },
    { title: 'as a smaller animated WebP', args: { input: GIF, height: 24, format: 'webp' }, expect: { files: { count: 1, type: 'image/webp', image: { width: 32, height: 24 } }, data: { frames: 3 } } },
    { title: 'no size given', args: { input: GIF }, expect: { error: 'Give a width, a height or both' } },
  ],
  'gif-crop': [
    { title: 'the largest centred square', args: { input: GIF, square: true }, expect: { files: { count: 1, image: { width: 12, height: 12 } }, data: { crop: { x: 2, y: 0, width: 12, height: 12 }, frames: 3 } } },
    { title: 'an area in pixels', args: { input: GIF, x: 4, y: 2, width: 8, height: 100 }, expect: { data: { crop: { x: 4, y: 2, width: 8, height: 10 } } } },
  ],
  'gif-speed': [
    { title: 'twice as fast', args: { input: GIF, speed: 2 }, expect: { data: { delays: [50, 100, 150], durationMs: 300, droppedFrames: 0 } } },
    { title: 'so fast a frame is merged', args: { input: GIF, speed: 8 }, expect: { data: { frames: 2, delays: [40, 40], droppedFrames: 1 } }, source: '100, 200 and 300 ms at 8x are 12.5, 25 and 37.5 ms; the 12.5 ms frame is too short to show, so it keeps the next frame\'s time (37.5 ms, rounded to 40)' },
  ],
  'gif-reverse': [
    { args: { input: GIF }, expect: { data: { name: 'spinner-reversed.gif', delays: [300, 200, 100] } } },
    { title: 'boomerang', args: { input: GIF, bounce: true }, expect: { data: { frames: 4, delays: [100, 200, 300, 200] } } },
  ],
  'gif-add-text': [
    { args: { input: GIF, text: 'hi', uppercase: true }, expect: { files: { count: 1, type: 'image/gif', image: { width: 16, height: 12 } }, data: { lines: ['HI'], fontSize: 6, frames: 3 } } },
  ],
  'animated-webp-maker': [
    { args: { inputs: [PNG, { fixture: 'jpeg' }], delay: 250 }, expect: { files: { count: 1, type: 'image/webp', image: { width: 64, height: 48 } }, data: { name: 'sample-animated.webp', frames: 2, delayMs: 250, loops: 0, quality: 80 } } },
  ],
  'jpeg-quality-estimator': [
    { title: 'libjpeg tables', args: { input: { fixture: 'jpeg-q75-header' } }, expect: { text: 'Quality 75: the tables are exactly libjpeg\'s for quality 75 (the tables used by browsers, GIMP, ImageMagick and many apps).\n640 x 480, baseline JPEG, 3 components, colour subsampling 4:2:0.\nAverage luminance quantiser: 29.03 (lower keeps more detail; 1 everywhere would be quality 100).' }, source: 'tables built with the libjpeg quality formula (jcparam.c) from the JPEG standard\'s example tables; the luminance entries add up to 1858, and 1858 / 64 = 29.03' },
    { title: 'tables that are not libjpeg\'s', args: { input: { fixture: 'jpeg-custom-header' } }, expect: { data: { quality: 75, exact: false, averageError: 0.5, process: 'progressive' } } },
    { title: 'a JPEG made here', args: { input: { fixture: 'jpeg' } }, expect: { data: { width: 64, height: 48, process: 'baseline' } } },
    { title: 'not a JPEG', args: { input: PNG }, expect: { error: 'not a JPEG' } },
  ],
  'error-level-analysis': [
    { args: { input: { fixture: 'jpeg' } }, expect: { files: { count: 1, type: 'image/png', image: { width: 64, height: 48 } }, data: { name: 'sample-ela.png', quality: 90, scale: 20 } } },
  ],
  'perceptual-image-hash': [
    { title: 'a photo and a half-size copy', args: { inputs: [PNG, { fixture: 'png-half' }] }, expect: { data: { groups: [['sample.png', 'sample-small.png']], images: [{ phash: 'e4f0f0f007070707', dhash: '5858181818181818' }, { phash: 'e4f0f0f007070707' }] } } },
    { title: 'unrelated pictures', args: { inputs: [PNG, { fixture: 'compose-qr' }], threshold: 4 }, expect: { data: { groups: [], pairs: [] }, contains: ['No near-duplicates within 4 bits.'] } },
  ],
  'image-tile-pattern': [
    { args: { input: PNG }, expect: { files: { count: 2, type: 'image/png' }, data: { name: 'sample-tile.png', width: 64, height: 48, method: 'blend' } } },
    { title: 'mirrored, without a preview', args: { input: PNG, method: 'mirror', preview: false }, expect: { files: { count: 1, image: { width: 128, height: 96 } } } },
  ],
  'emoji-to-image': [
    { args: { emoji: '🎉', size: 64 }, expect: { data: { svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="64" height="64"><text x="50" y="50" text-anchor="middle" dominant-baseline="central" font-size="88" font-family="Apple Color Emoji,Segoe UI Emoji,Noto Color Emoji,Twemoji Mozilla,sans-serif">🎉</text></svg>', codepoints: 'U+1F389' }, files: { count: 1, type: 'image/svg+xml' } } },
    { title: 'on a round background, with a skin tone', args: { emoji: '👍🏽', background: '#ffd54f', shape: 'circle' }, expect: { data: { codepoints: 'U+1F44D U+1F3FD' }, contains: ['<circle cx="50" cy="50" r="50" fill="#ffd54f"/>'] } },
    { title: 'two emoji', args: { emoji: '🎉🎉' }, expect: { error: 'exactly one emoji' } },
  ],
  'letter-avatar': [
    { args: { name: 'Ada Lovelace', size: 128 }, expect: { data: { initials: 'AL', background: '#a16207', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="128" height="128" role="img" aria-label="Ada Lovelace"><circle cx="50" cy="50" r="50" fill="#a16207"/><text x="50" y="50" text-anchor="middle" dominant-baseline="central" fill="#ffffff" font-family="system-ui,-apple-system,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif" font-size="42" font-weight="600">AL</text></svg>' } } },
    { title: 'three initials on your colour', args: { name: 'Mary Jane van Dyke', letters: 3, background: '#1d4ed8', shape: 'square' }, expect: { data: { initials: 'MJD', background: '#1d4ed8' } } },
    { title: 'accented and non-Latin names', args: { name: 'Émile Zola' }, expect: { data: { initials: 'ÉZ' } } },
  ],
  'identicon-generator': [
    { args: { input: 'ada' }, expect: { data: { colour: 'hsl(206, 52%, 53%)', pattern: ['..#..', '#.#.#', '..#..', '.###.', '.....'], filled: 8 }, files: { count: 1, type: 'image/svg+xml' } }, source: 'SHA-256 of "ada" begins fd ee 43 0d ...: hue 0xfdee mod 360 = 206, saturation 45 + (0x43 mod 30) = 52%, lightness 40 + (0x0d mod 20) = 53%' },
  ],
  'image-to-stl-lithophane': [
    { args: { input: PNG, width: 64, columns: 64 }, expect: { files: { count: 1, type: 'model/stl' }, data: { widthMm: 64, heightMm: 48, columns: 64, rows: 48, triangles: 12284 } }, source: '63 x 47 cells x 4 (top and bottom) + 2 x (63 + 47) x 2 wall triangles = 11844 + 440' },
  ],
};
