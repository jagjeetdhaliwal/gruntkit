// Moving pictures in and out of model tensors: resizing, channel planes, normalising, and
// resizing single-channel maps (masks, depth, colour channels) with bilinear interpolation.
import { ToolError } from '../../registry.ts';
import { need, type Graphics, type Platform, type Surface, type TensorData } from '../../platform.ts';
import { blank, getPixels } from '../compose/util.ts';
import { begin, working as tell } from './client.ts';

/** The most pixels a picture handed to a model may have; larger ones are refused with a clear error. */
export const MAX_MODEL_PIXELS = 24_000_000;

export function checkModelSize(surface: Surface, limit = MAX_MODEL_PIXELS): void {
  if (surface.width * surface.height > limit) {
    throw new ToolError(`The picture is ${surface.width} x ${surface.height} pixels; this tool takes up to ${(limit / 1e6).toLocaleString('en-GB')} million pixels. Make it smaller first with Resize Image.`);
  }
}

/** A copy of a surface (or part of it) drawn at a new size with smoothing. */
export function scaled(graphics: Graphics, surface: Surface, width: number, height: number, from?: { x: number; y: number; width: number; height: number }): Surface {
  const out = blank(graphics, width, height);
  out.context.imageSmoothingEnabled = true;
  out.context.imageSmoothingQuality = 'high';
  const box = from ?? { x: 0, y: 0, width: surface.width, height: surface.height };
  out.context.drawImage(surface.source, box.x, box.y, box.width, box.height, 0, 0, width, height);
  return out;
}

/**
 * The RGB channels of a surface as a 1x3xHxW float tensor: each value v/255, then (v - mean) / std.
 * Transparent pixels count as drawn over white.
 */
export function rgbTensor(surface: Surface, mean: readonly number[] = [0, 0, 0], std: readonly number[] = [1, 1, 1]): TensorData {
  const { data, width, height } = getPixels(surface);
  const size = width * height;
  const out = new Float32Array(3 * size);
  for (let i = 0; i < size; i++) {
    const a = data[i * 4 + 3]! / 255;
    for (let c = 0; c < 3; c++) {
      const v = (data[i * 4 + c]! * a + 255 * (1 - a)) / 255;
      out[c * size + i] = (v - mean[c]!) / std[c]!;
    }
  }
  return { type: 'float32', data: out, dims: [1, 3, height, width] };
}

/** One channel (H x W) resized to `width` x `height`, bilinear, pixel centres aligned. */
export function resizePlane(plane: Float32Array, sw: number, sh: number, width: number, height: number): Float32Array {
  if (sw === width && sh === height) return plane.slice();
  const out = new Float32Array(width * height);
  const fx = sw / width;
  const fy = sh / height;
  for (let y = 0; y < height; y++) {
    const sy = Math.min(Math.max((y + 0.5) * fy - 0.5, 0), sh - 1);
    const y0 = Math.floor(sy);
    const y1 = Math.min(y0 + 1, sh - 1);
    const wy = sy - y0;
    for (let x = 0; x < width; x++) {
      const sx = Math.min(Math.max((x + 0.5) * fx - 0.5, 0), sw - 1);
      const x0 = Math.floor(sx);
      const x1 = Math.min(x0 + 1, sw - 1);
      const wx = sx - x0;
      const top = plane[y0 * sw + x0]! * (1 - wx) + plane[y0 * sw + x1]! * wx;
      const bottom = plane[y1 * sw + x0]! * (1 - wx) + plane[y1 * sw + x1]! * wx;
      out[y * width + x] = top * (1 - wy) + bottom * wy;
    }
  }
  return out;
}

/** The inference capability, with the graphics the AI tools also need. Called as an engine starts. */
export function aiPlatform(platform: Platform) {
  begin();
  return { graphics: need(platform, 'graphics'), inference: need(platform, 'inference') };
}

/** Tells the person what the model is doing ("Estimating depth…"), where someone is watching (the website). */
export const working = (text: string): void => tell(text);

/** Rounds to the nearest multiple of `step`, never below `step`. */
export const multipleOf = (value: number, step: number): number => Math.max(step, Math.round(value / step) * step);

/** "made by a model" wording shared by the tools' results. */
export const modelNote = (title: string): string => `Made by ${title}: the result comes from a neural network, so check it before relying on it.`;
