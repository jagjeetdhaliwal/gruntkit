// Removing things from a photo: LaMa fills the marked area with what it judges should be behind
// it. The model works on 512 x 512 pixels, so the area around the marks is cut out, filled at that
// size and pasted back; pixels outside the marks are never changed.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import type { Surface } from '../../platform.ts';
import { IMAGE_ACCEPT, OUTPUT_PARAMS, getPixels, load, parseRegions, pickFormat, produce, result, stem, type Rect } from '../compose/util.ts';
import { aiPlatform, checkModelSize, modelNote, resizePlane, rgbTensor, scaled, working } from './pixels.ts';

const SIZE = 512;

/** Which pixels a mask picture marks: light (luma 128 or more) and mostly opaque ones, read at the photo's size. */
function readMask(mask: Surface, width: number, height: number, scale: (s: Surface, w: number, h: number) => Surface): Uint8Array {
  const sized = mask.width === width && mask.height === height ? mask : scale(mask, width, height);
  const { data } = getPixels(sized);
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i++) {
    const luma = 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!;
    out[i] = data[i * 4 + 3]! >= 128 && luma >= 128 ? 1 : 0;
  }
  return out;
}

/** Grows the marks by `r` pixels (a square neighbourhood), so the fill covers their edges too. */
function dilate(mask: Uint8Array, width: number, height: number, r: number): Uint8Array {
  const across = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    let last = -Infinity;
    for (let x = 0; x < width; x++) { if (mask[y * width + x]) last = x; if (x - last <= r) across[y * width + x] = 1; }
    last = Infinity;
    for (let x = width - 1; x >= 0; x--) { if (mask[y * width + x]) last = x; if (last - x <= r) across[y * width + x] = 1; }
  }
  const out = new Uint8Array(mask.length);
  for (let x = 0; x < width; x++) {
    let last = -Infinity;
    for (let y = 0; y < height; y++) { if (across[y * width + x]) last = y; if (y - last <= r) out[y * width + x] = 1; }
    last = Infinity;
    for (let y = height - 1; y >= 0; y--) { if (across[y * width + x]) last = y; if (last - y <= r) out[y * width + x] = 1; }
  }
  return out;
}

/** The area handed to the model: the marks with room around them, as square as the picture allows. */
function workArea(box: Rect, width: number, height: number): Rect {
  const side = Math.max(box.width, box.height);
  const wanted = Math.min(Math.max(width, height), Math.max(Math.round(side * 2.2), Math.min(SIZE, Math.max(width, height))));
  const fit = (start: number, length: number, total: number) => {
    const size = Math.min(total, Math.max(length, wanted));
    const from = Math.min(Math.max(0, Math.round(start + length / 2 - size / 2)), total - size);
    return [from, size] as const;
  };
  const [x, w] = fit(box.x, box.width, width);
  const [y, h] = fit(box.y, box.height, height);
  return { x, y, width: w, height: h };
}

export const removeObject: Engine = {
  id: 'inpaint-image',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'The photo to remove something from.', required: true },
    mask: { type: 'file', accept: IMAGE_ACCEPT, description: 'A picture marking what to remove: white (or any light colour) over it, black or transparent elsewhere. Scaled to the photo if its size differs.' },
    regions: { type: 'text', description: 'Rectangles to remove instead of (or as well as) a mask, as x,y,width,height in pixels or percent, one per line or separated by semicolons: 120,40,60,80.', default: '' },
    ...OUTPUT_PARAMS,
  },
  async run(args, platform) {
    const { graphics, inference } = aiPlatform(platform);
    const input = args.input as FileData;
    const source = await load(graphics, input);
    checkModelSize(source);
    const { width, height } = source;
    let marks: Uint8Array = new Uint8Array(width * height);
    if (args.mask) marks = readMask(await load(graphics, args.mask as FileData), width, height, (s, w, h) => scaled(graphics, s, w, h));
    for (const r of parseRegions(String(args.regions ?? ''), width, height)) {
      for (let y = r.y; y < r.y + r.height; y++) marks.fill(1, y * width + r.x, y * width + r.x + r.width);
    }
    if (!args.mask && String(args.regions ?? '').trim() === '') throw new ToolError('Mark what to remove: give a mask picture or one or more regions');
    const grown = dilate(marks, width, height, Math.max(2, Math.round(Math.max(width, height) / 250)));
    let minX = width, minY = height, maxX = -1, maxY = -1, marked = 0;
    for (let i = 0; i < grown.length; i++) {
      if (!grown[i]) continue;
      marked++;
      const x = i % width, y = (i - x) / width;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    if (maxX < 0) throw new ToolError('The mask marks nothing: paint what to remove in white (or a light colour) on black or transparent');
    if (marked === grown.length) throw new ToolError('The mask marks the whole picture, which leaves nothing to fill it from');
    const area = workArea({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }, width, height);

    const crop = scaled(graphics, source, SIZE, SIZE, area);
    const image = rgbTensor(crop);
    const areaMask = new Float32Array(area.width * area.height);
    for (let y = 0; y < area.height; y++) for (let x = 0; x < area.width; x++) areaMask[y * area.width + x] = grown[(area.y + y) * width + area.x + x]!;
    const small = resizePlane(areaMask, area.width, area.height, SIZE, SIZE).map((v) => (v > 0 ? 1 : 0));
    const pixels = image.data as Float32Array;
    for (let i = 0; i < SIZE * SIZE; i++) if (small[i]) { pixels[i] = 0; pixels[SIZE * SIZE + i] = 0; pixels[2 * SIZE * SIZE + i] = 0; }
    working('Filling in the marked area…');
    const { output } = await inference.run('lama', 'inpainting_lama_2025jan.onnx', { image, mask: { type: 'float32', data: small, dims: [1, 1, SIZE, SIZE] } });
    if (!output) throw new ToolError('LaMa returned no picture');
    const filled = [0, 1, 2].map((c) => resizePlane((output.data as Float32Array).subarray(c * SIZE * SIZE, (c + 1) * SIZE * SIZE), SIZE, SIZE, area.width, area.height));

    const photo = getPixels(source);
    for (let y = 0; y < area.height; y++) {
      for (let x = 0; x < area.width; x++) {
        const at = (area.y + y) * width + area.x + x;
        if (!grown[at]) continue;
        for (let c = 0; c < 3; c++) photo.data[at * 4 + c] = Math.round(Math.min(255, Math.max(0, filled[c]![y * area.width + x]!)));
        photo.data[at * 4 + 3] = 255;
      }
    }
    const out = graphics.create(width, height);
    out.context.putImageData(photo, 0, 0);
    const produced = await produce(graphics, out, `${stem(input.name)}-removed`, pickFormat(String(args.format), input), args.quality);
    return result(`Filled ${marked} pixels (${Math.round((marked / grown.length) * 10000) / 100}% of the picture, the marks grown slightly to cover their edges). ${modelNote('LaMa')}`, [produced], { filledPixels: marked, workArea: area });
  },
};
