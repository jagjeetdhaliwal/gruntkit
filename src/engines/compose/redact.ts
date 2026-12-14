// Hide parts of an image: blur, pixelate or cover regions.
import type { Engine } from '../../registry.ts';
import { need } from '../../platform.ts';
import { IMAGE_ACCEPT, OUTPUT_PARAMS, boxBlur, fromPixels, getPixels, load, numberInRange, parseRegions, pickFormat, produce, result, rgb, stem, type Rect } from './util.ts';

/** Replace each `block`-sized square of the region (aligned to its top-left) with its alpha-weighted mean colour. */
export function pixelate(image: ImageData, region: Rect, block: number): void {
  const { data, width: stride } = image;
  for (let by = region.y; by < region.y + region.height; by += block) {
    for (let bx = region.x; bx < region.x + region.width; bx += block) {
      const x1 = Math.min(bx + block, region.x + region.width);
      const y1 = Math.min(by + block, region.y + region.height);
      let r = 0, g = 0, b = 0, a = 0;
      for (let y = by; y < y1; y++) {
        for (let x = bx; x < x1; x++) {
          const at = (y * stride + x) * 4;
          const alpha = data[at + 3]!;
          r += data[at]! * alpha; g += data[at + 1]! * alpha; b += data[at + 2]! * alpha; a += alpha;
        }
      }
      const count = (x1 - bx) * (y1 - by);
      const [mr, mg, mb, ma] = a === 0 ? [0, 0, 0, 0] : [Math.round(r / a), Math.round(g / a), Math.round(b / a), Math.round(a / count)];
      for (let y = by; y < y1; y++) {
        for (let x = bx; x < x1; x++) {
          const at = (y * stride + x) * 4;
          data[at] = mr; data[at + 1] = mg; data[at + 2] = mb; data[at + 3] = ma;
        }
      }
    }
  }
}

export const redact: Engine = {
  id: 'compose-redact',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image to edit.', required: true },
    regions: { type: 'text', description: 'Areas to hide, one per line or separated by semicolons, each as x,y,width,height in pixels (10,20,200,50) or percent of the image (10%,20%,50%,25%); a box running past the edge is cut to the image. Empty means the whole image.', default: '' },
    method: { type: 'enum', values: ['blur', 'pixelate', 'solid'], description: 'blur smooths the area, pixelate replaces it with large blocks of the average colour, solid covers it with one colour. Only solid removes the information completely; blurred or pixelated text can sometimes be recovered.', default: 'blur' },
    strength: { type: 'number', description: 'Blur radius or pixelate block size in pixels (1-2000). 0 picks one: a fifth of a region\'s shorter side (at least 6), or 1/64 of the longer side when the whole image is processed.', default: 0 },
    color: { type: 'string', description: 'Fill colour for the solid method, as hex, rgb() or hsl().', default: '#000000' },
    ...OUTPUT_PARAMS,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const strength = numberInRange('strength', args.strength, 0, 2000);
    const fill = rgb(args.color, 'color');
    const source = await load(graphics, args.input);
    const image = getPixels(source);
    const whole = args.regions.trim() === '';
    // A box running past the edge (covering something in a corner) is cut to the picture rather than refused.
    const regions: (Rect & { clipped?: boolean })[] = whole ? [{ x: 0, y: 0, width: source.width, height: source.height }] : parseRegions(args.regions, source.width, source.height, true);
    const clipped = regions.filter((region) => region.clipped).length;
    const used: number[] = [];
    for (const region of regions) {
      const auto = whole ? Math.max(2, Math.round(Math.max(region.width, region.height) / 64)) : Math.max(6, Math.round(Math.min(region.width, region.height) / 5));
      const amount = strength >= 1 ? Math.round(strength) : auto;
      used.push(amount);
      if (args.method === 'pixelate') pixelate(image, region, amount);
      else if (args.method === 'blur') boxBlur(image, region, amount);
      else {
        for (let y = region.y; y < region.y + region.height; y++) {
          for (let x = region.x; x < region.x + region.width; x++) {
            const at = (y * image.width + x) * 4;
            image.data[at] = fill[0]; image.data[at + 1] = fill[1]; image.data[at + 2] = fill[2]; image.data[at + 3] = 255;
          }
        }
      }
    }
    const suffix = args.method === 'pixelate' ? 'pixelated' : args.method === 'blur' ? 'blurred' : 'redacted';
    const produced = await produce(graphics, fromPixels(graphics, image), `${stem(args.input.name)}-${suffix}`, pickFormat(args.format, args.input), args.quality);
    const where = whole ? 'the whole image' : `${regions.length} region${regions.length === 1 ? '' : 's'}`;
    const how = args.method === 'solid' ? 'covered with a solid colour' : `${suffix} (${args.method === 'blur' ? 'radius' : 'block'} ${[...new Set(used)].join(', ')} px)`;
    const clipNote = clipped ? ` ${clipped} region${clipped === 1 ? ' ran' : 's ran'} past the edge of the ${source.width}x${source.height} image and ${clipped === 1 ? 'was' : 'were'} cut to fit.` : '';
    return result(`${where}: ${how}.${clipNote}`.replace(/^t/, 'T'), [produced], { method: args.method, regions: regions.map(({ clipped: _c, ...rect }) => rect), strength: used, clippedRegions: clipped });
  },
};
