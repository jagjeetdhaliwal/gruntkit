// Worked examples for the AI image tools. A model's output is not exact (and differs a little
// between WebGPU, WebAssembly and thread counts), so these check what must hold: the size of the
// result, pixels that must not change, and colours or brightness within a tolerance where the
// model's answer is clear-cut, as measured on the 160 x 160 portrait below.
import { need } from '../platform.ts';
import { addFixture } from './fixtures.ts';
import type { Examples } from './types.ts';
import { PORTRAIT_JPEG } from './vision-ai-samples.ts';

const portrait = Uint8Array.from(atob(PORTRAIT_JPEG), (c) => c.charCodeAt(0));
addFixture('portrait', async () => ({ name: 'astronaut.jpg', type: 'image/jpeg', bytes: portrait }));

// The same portrait in grey, as an old black-and-white print would be.
addFixture('portrait-grey', async (platform) => {
  const graphics = need(platform, 'graphics');
  const surface = await graphics.decode(portrait);
  const image = surface.context.getImageData(0, 0, surface.width, surface.height);
  for (let i = 0; i < image.data.length; i += 4) {
    const y = Math.round(0.299 * image.data[i]! + 0.587 * image.data[i + 1]! + 0.114 * image.data[i + 2]!);
    image.data[i] = y; image.data[i + 1] = y; image.data[i + 2] = y;
  }
  surface.context.putImageData(image, 0, 0);
  return { name: 'old-print.png', type: 'image/png', bytes: await graphics.encode(surface, 'png') };
});

// A mask over the space shuttle at the top right of the portrait: white on black.
addFixture('portrait-mask', async (platform) => {
  const graphics = need(platform, 'graphics');
  const surface = graphics.create(160, 160);
  surface.context.fillStyle = '#000000';
  surface.context.fillRect(0, 0, 160, 160);
  surface.context.fillStyle = '#ffffff';
  surface.context.fillRect(120, 0, 30, 90);
  return { name: 'mask.png', type: 'image/png', bytes: await graphics.encode(surface, 'png') };
});

// Mid-grey with strong noise from a fixed pseudo-random sequence, so it is the same every time.
addFixture('noisy-grey', async (platform) => {
  const graphics = need(platform, 'graphics');
  const surface = graphics.create(64, 64);
  const image = surface.context.createImageData(64, 64);
  let seed = 12345;
  const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < image.data.length; i += 4) {
    for (let c = 0; c < 3; c++) image.data[i + c] = Math.round(128 + (next() - 0.5) * 80);
    image.data[i + 3] = 255;
  }
  surface.context.putImageData(image, 0, 0);
  return { name: 'noisy.png', type: 'image/png', bytes: await graphics.encode(surface, 'png') };
});

const png160 = { type: 'image/png', image: { width: 160, height: 160 } };
const jpg160 = { type: 'image/jpeg', image: { width: 160, height: 160 } };

export const visionAiExamples: Examples = {
  'inpaint-image': [
    { title: 'the space shuttle, marked with a mask', args: { input: { fixture: 'portrait' }, mask: { fixture: 'portrait-mask' }, format: 'png' },
      expect: { data: { filledPixels: 3128, workArea: { x: 0, y: 0, width: 160, height: 160 } }, files: { ...png160, pixels: [{ x: 135, y: 30, rgba: [194, 195, 194, 255], tolerance: 30 }] } },
      source: 'LaMa (opencv/inpainting_lama, 2025jan); the 30 x 90 mark grown by 2 pixels on each side is 34 x 92 = 3128 pixels' },
    { title: 'the same area as a region', args: { input: { fixture: 'portrait' }, regions: '120,0,30,90', format: 'png' }, expect: { data: { filledPixels: 3128 }, files: png160 } },
    { title: 'nothing marked', args: { input: { fixture: 'portrait' } }, expect: { error: 'Mark what to remove' } },
  ],
  'change-background': [
    { title: 'a blue backdrop', args: { input: { fixture: 'portrait' }, background: '#3366ff' },
      expect: { data: { background: '#3366ff' }, files: { ...png160, pixels: [{ x: 4, y: 4, rgba: [51, 102, 255, 255], tolerance: 6 }, { x: 80, y: 45, rgba: [168, 143, 112, 255], tolerance: 12 }] } },
      source: 'MODNet (Xenova/modnet); the corner is background, the face is person (browsers decode the JPEG a few levels apart)' },
    { title: 'cut out on transparency', args: { input: { fixture: 'portrait' }, background: 'transparent' }, expect: { files: { ...png160, pixels: [{ x: 4, y: 4, rgba: [0, 0, 0, 0], tolerance: 10 }, { x: 80, y: 45, rgba: [168, 143, 112, 255], tolerance: 12 }] } } },
  ],
  'blur-background': [
    { args: { input: { fixture: 'portrait' } },
      expect: { data: { blurRadius: 1.9 }, files: { ...jpg160, pixels: [{ x: 80, y: 45, rgba: [166, 142, 114, 255], tolerance: 10 }] } },
      source: 'MODNet (Xenova/modnet); the face stays sharp; 12 pixels per 1000 across is 1.92 at 160 pixels' },
    { title: 'blur strength out of range', args: { input: { fixture: 'portrait' }, blur: 0 }, expect: { error: '"blur" must be a number from 1 to 100' } },
  ],
  'denoise-image': [
    { args: { input: { fixture: 'noisy-grey' } },
      expect: { data: { tiles: 1 }, files: { type: 'image/png', image: { width: 64, height: 64 }, pixels: [{ x: 32, y: 32, rgba: [128, 128, 128, 255], tolerance: 8 }, { x: 10, y: 50, rgba: [128, 128, 128, 255], tolerance: 8 }] } },
      source: 'SCUNet real-world PSNR model; the input varies by up to 40 either side of 128' },
  ],
  'colorize-old-photo': [
    { args: { input: { fixture: 'portrait-grey' } },
      expect: { files: { ...png160, pixels: [{ x: 40, y: 120, rgba: [208, 54, 73, 255], tolerance: 50 }] } },
      source: 'DDColor tiny; the spacesuit comes back orange-red' },
    { title: 'strength out of range', args: { input: { fixture: 'portrait-grey' }, strength: 300 }, expect: { error: '"strength" must be a number from 0 to 200' } },
  ],
  'depth-map': [
    { args: { input: { fixture: 'portrait' } },
      expect: { data: { colors: 'grey', invert: false }, files: { ...png160, pixels: [{ x: 120, y: 140, rgba: [246, 246, 246, 255], tolerance: 50 }, { x: 150, y: 8, rgba: [5, 5, 5, 255], tolerance: 50 }] } },
      source: 'Depth Anything V2 Small; the helmet in front is near, the wall behind is far' },
  ],
  'alt-text-generator': [
    { args: { input: { fixture: 'portrait' } },
      expect: { matches: '^A .*\\b(woman|astronaut)\\b.*\\.$', data: { detail: 'short' } },
      source: 'Florence-2 base (fine-tuned), 4-bit; Node gave "A woman in a space suit sitting next to a space shuttle."' },
  ],
};
