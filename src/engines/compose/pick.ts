// The colour of one pixel (or a small square around it) as hex, RGB and HSL,
// with the image's dominant colours beside it.
import { ToolError, type Engine } from '../../registry.ts';
import { need } from '../../platform.ts';
import { rgbToHsl } from '../design/util.ts';
import { extract, extractText } from './color.ts';
import { IMAGE_ACCEPT, load, wholeInRange } from './util.ts';

const hexOf = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

export interface Picked { hex: string; r: number; g: number; b: number; alpha: number; h: number; s: number; l: number; pixels: number }

/**
 * The colour at (x, y) in RGBA pixel data, or the mean of the square of side 2 x radius + 1 centred on it
 * (clipped to the image). Colour channels are weighted by alpha, so transparent pixels do not darken the mean.
 */
export function pickColor(data: Uint8ClampedArray, width: number, height: number, x: number, y: number, radius = 0): Picked {
  let r = 0, g = 0, b = 0, a = 0, pixels = 0;
  for (let py = Math.max(0, y - radius); py <= Math.min(height - 1, y + radius); py++) {
    for (let px = Math.max(0, x - radius); px <= Math.min(width - 1, x + radius); px++) {
      const at = (py * width + px) * 4;
      const alpha = data[at + 3]!;
      r += data[at]! * alpha; g += data[at + 1]! * alpha; b += data[at + 2]! * alpha; a += alpha;
      pixels++;
    }
  }
  const channel = (sum: number) => (a === 0 ? 0 : Math.round(sum / a));
  const [cr, cg, cb] = [channel(r), channel(g), channel(b)];
  const hsl = rgbToHsl({ r: cr, g: cg, b: cb });
  return {
    hex: hexOf(cr, cg, cb), r: cr, g: cg, b: cb, alpha: Math.round(a / pixels),
    h: Math.round(hsl.h) % 360, s: Math.round(hsl.s * 100), l: Math.round(hsl.l * 100), pixels,
  };
}

export const describePick = (c: Picked): string[] => [
  `hex: ${c.hex}`,
  `rgb: rgb(${c.r}, ${c.g}, ${c.b})`,
  `hsl: hsl(${c.h}, ${c.s}%, ${c.l}%)`,
  `alpha: ${c.alpha} of 255${c.alpha === 255 ? ' (opaque)' : c.alpha === 0 ? ' (fully transparent)' : ''}`,
];

export const pixelColor: Engine = {
  id: 'compose-pixel-color',
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image to pick a colour from.', required: true },
    x: { type: 'number', description: 'Pixel column, counted from 0 at the left edge.', default: 0 },
    y: { type: 'number', description: 'Pixel row, counted from 0 at the top edge.', default: 0 },
    radius: { type: 'number', description: 'Average a square of (2 x radius + 1) pixels on each side around the point instead of reading one pixel (0-25); smooths out noise in photos.', default: 0 },
    count: { type: 'number', description: 'Also list this many dominant colours of the whole image (0-64; 0 leaves them out).', default: 5 },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const source = await load(graphics, args.input);
    const { width, height } = source;
    if (!Number.isInteger(args.x) || !Number.isInteger(args.y)) throw new ToolError('x and y must be whole numbers of pixels');
    if (args.x < 0 || args.y < 0 || args.x >= width || args.y >= height) {
      throw new ToolError(`(${args.x}, ${args.y}) is outside the ${width}x${height} image; x runs from 0 to ${width - 1} and y from 0 to ${height - 1}`);
    }
    const radius = wholeInRange('radius', args.radius, 0, 25);
    const count = wholeInRange('count', args.count, 0, 64);
    const image = source.context.getImageData(0, 0, width, height);
    const picked = pickColor(image.data, width, height, args.x, args.y, radius);
    const where = radius === 0 ? `Pixel (${args.x}, ${args.y})` : `Mean of ${picked.pixels} pixels around (${args.x}, ${args.y})`;
    const lines = [`${where} of ${width}x${height}:`, ...describePick(picked)];
    const { pixels: _pixels, ...color } = picked;
    const data: Record<string, unknown> = { x: args.x, y: args.y, width, height, sampledPixels: picked.pixels, ...color };
    if (count > 0) {
      const found = extract(source, count);
      lines.push('', 'Dominant colours:', extractText(found.swatches));
      data.dominant = found.swatches;
    }
    return { text: lines.join('\n'), data };
  },
};
