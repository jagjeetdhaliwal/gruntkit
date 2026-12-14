// Removing noise and grain with SCUNet, trained on mixed real-world noise (sensor noise, JPEG
// blocks, blur), so it needs no setting for how noisy the photo is. Large photos are cleaned in
// overlapping tiles that are blended together, which keeps memory use flat.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { IMAGE_ACCEPT, OUTPUT_PARAMS, getPixels, load, pickFormat, produce, result, stem } from '../compose/util.ts';
import { aiPlatform, checkModelSize, modelNote, working } from './pixels.ts';

const TILE = 256;
const OVERLAP = 32;
// Memory grows with the picture (about 36 bytes a pixel here), not with the tiles: 16 million covers 12 MP phone photos.
const LIMIT = 16_000_000;

/** Tile starts along one side: every `size - overlap` pixels, the last flush with the end. */
function starts(total: number, size: number): number[] {
  if (total <= size) return [0];
  const list: number[] = [];
  for (let s = 0; s + size < total; s += size - OVERLAP) list.push(s);
  list.push(total - size);
  return list;
}

/** Weight of a pixel in a tile: 1 inside, falling to near 0 across the overlap at edges shared with another tile. */
const ramp = (i: number, size: number, first: boolean, last: boolean) => {
  const fromStart = first ? Infinity : (i + 1) / (OVERLAP + 1);
  const fromEnd = last ? Infinity : (size - i) / (OVERLAP + 1);
  return Math.min(1, fromStart, fromEnd);
};

/** "Cleaning tile 12 of 250, about 20 minutes left…" */
export function tileNews(done: number, tiles: number, since: number, now = Date.now()): string {
  const step = `Cleaning ${tiles === 1 ? 'the picture' : `tile ${done + 1} of ${tiles}`}`;
  if (done === 0) return tiles > 20 ? `${step} (${tiles} tiles: a large photo can take many minutes without WebGPU)…` : `${step}…`;
  if (done < 2) return `${step}…`;
  const left = ((now - since) / (done - 1)) * (tiles - done) / 1000;
  if (left < 60) return `${step}, less than a minute left…`;
  const minutes = Math.round(left / 60);
  return `${step}, about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} left…`;
}

export const denoiseImage: Engine = {
  id: 'denoise-image',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'A noisy or grainy photo, up to 16 million pixels. It is cleaned in 256-pixel tiles, so a full phone photo (about 250 tiles) takes many minutes without WebGPU.', required: true },
    ...OUTPUT_PARAMS,
  },
  async run(args, platform) {
    const { graphics, inference } = aiPlatform(platform);
    const input = args.input as FileData;
    const source = await load(graphics, input);
    checkModelSize(source, LIMIT);
    const { width, height } = source;
    // The model's attention windows need sides that are multiples of 64: the edges are repeated to make up the difference.
    const pw = Math.ceil(width / 64) * 64;
    const ph = Math.ceil(height / 64) * 64;
    const pixels = getPixels(source);
    const plane = pw * ph;
    const tw = Math.min(TILE, pw);
    const th = Math.min(TILE, ph);
    const xs = starts(pw, tw);
    const ys = starts(ph, th);
    const sum = new Float32Array(3 * plane);
    const weights = new Float32Array(plane);
    const tiles = xs.length * ys.length;
    // The time left is judged from the tiles after the first, which also waits for the model to start.
    let done = 0;
    let since = 0;
    for (const [yi, y0] of ys.entries()) {
      for (const [xi, x0] of xs.entries()) {
        working(tileNews(done, tiles, since));
        if (done === 1) since = Date.now();
        // The tile is read straight from the pixels; past the picture's edge the last row and column repeat.
        const tile = new Float32Array(3 * tw * th);
        for (let y = 0; y < th; y++) {
          const row = Math.min(y0 + y, height - 1) * width;
          for (let x = 0; x < tw; x++) {
            const at = (row + Math.min(x0 + x, width - 1)) * 4;
            for (let c = 0; c < 3; c++) tile[c * tw * th + y * tw + x] = pixels.data[at + c]! / 255;
          }
        }
        const { denoised } = await inference.run('scunet', 'scunet_color_real_psnr.onnx', { image: { type: 'float32', data: tile, dims: [1, 3, th, tw] } });
        if (!denoised) throw new ToolError('SCUNet returned no picture');
        const out = denoised.data as Float32Array;
        for (let y = 0; y < th; y++) {
          const wy = ramp(y, th, yi === 0, yi === ys.length - 1);
          for (let x = 0; x < tw; x++) {
            const w = wy * ramp(x, tw, xi === 0, xi === xs.length - 1);
            const at = (y0 + y) * pw + x0 + x;
            weights[at] = weights[at]! + w;
            for (let c = 0; c < 3; c++) sum[c * plane + at] = sum[c * plane + at]! + out[c * tw * th + y * tw + x]! * w;
          }
        }
        done++;
      }
    }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = y * pw + x;
        for (let c = 0; c < 3; c++) pixels.data[(y * width + x) * 4 + c] = Math.round(Math.min(1, Math.max(0, sum[c * plane + at]! / weights[at]!)) * 255);
      }
    }
    const result_ = graphics.create(width, height);
    result_.context.putImageData(pixels, 0, 0);
    const produced = await produce(graphics, result_, `${stem(input.name)}-denoised`, pickFormat(String(args.format), input), args.quality);
    return result(`Removed noise in ${tiles} ${tiles === 1 ? 'tile' : 'tiles'}. ${modelNote('SCUNet')}`, [produced], { tiles });
  },
};
