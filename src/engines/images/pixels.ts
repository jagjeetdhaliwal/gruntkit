// Pixel maths on straight-alpha RGBA rasters. Everything works on the 8-bit
// sRGB-encoded values as stored (no linearisation) and rounds half up.

import { MAX_SURFACE_PIXELS } from '../../platform.ts';
import { ToolError } from '../../registry.ts';

/** RGBA pixels, four bytes each, rows top to bottom. */
export interface Raster { data: Uint8ClampedArray; width: number; height: number }

/**
 * A blank raster. A file's header can claim any size (65535 x 65535 is 17 GB of pixels): over the shared limit it is
 * refused here, before the memory is asked for, so every decoder answers the same way in Node and in a browser.
 */
export function newRaster(width: number, height: number): Raster {
  if (width * height > MAX_SURFACE_PIXELS) throw new ToolError(`The image would be ${width} x ${height} pixels, over the ${MAX_SURFACE_PIXELS / 1e6} megapixel limit`);
  return { data: new Uint8ClampedArray(width * height * 4), width, height };
}

/** Round half up and clamp to 0-255. */
export const to8 = (value: number): number => (value <= 0 ? 0 : value >= 255 ? 255 : Math.round(value));

/** Rec. 709 luma times 10000, in exact integer arithmetic. */
export const luma10k = (r: number, g: number, b: number): number => 2126 * r + 7152 * g + 722 * b;
/** Rec. 709 luma, 0-255, rounded: Y = 0.2126 R + 0.7152 G + 0.0722 B. */
export const luma = (r: number, g: number, b: number): number => Math.round(luma10k(r, g, b) / 10000);

/** Apply `fn` to every pixel's colour channels; alpha is left alone. */
export function mapPixels(raster: Raster, fn: (r: number, g: number, b: number, x: number, y: number) => [number, number, number]): void {
  const { data, width, height } = raster;
  let i = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const out = fn(data[i]!, data[i + 1]!, data[i + 2]!, x, y);
      data[i] = to8(out[0]);
      data[i + 1] = to8(out[1]);
      data[i + 2] = to8(out[2]);
    }
  }
}

/** Apply the same lookup to R, G and B. */
export function mapChannels(raster: Raster, fn: (value: number) => number): void {
  const table = new Uint8Array(256);
  for (let v = 0; v < 256; v++) table[v] = to8(fn(v));
  const { data } = raster;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = table[data[i]!]!;
    data[i + 1] = table[data[i + 1]!]!;
    data[i + 2] = table[data[i + 2]!]!;
  }
}

/**
 * Move pixels as an EXIF orientation value describes, so the result is the
 * upright picture: 2 mirror horizontally, 3 rotate 180, 4 mirror vertically,
 * 5 transpose, 6 rotate 90 clockwise, 7 transverse, 8 rotate 270 clockwise.
 */
export function reorient(source: Raster, orientation: number): Raster {
  const { width: w, height: h } = source;
  if (orientation < 2 || orientation > 8) return source;
  const swap = orientation >= 5;
  const out = newRaster(swap ? h : w, swap ? w : h);
  const aligned = source.data.byteOffset % 4 === 0 ? source.data : source.data.slice();
  const from = new Uint32Array(aligned.buffer, aligned.byteOffset, w * h);
  const to = new Uint32Array(out.data.buffer);
  const ow = out.width;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let dx: number;
      let dy: number;
      switch (orientation) {
        case 2: dx = w - 1 - x; dy = y; break;
        case 3: dx = w - 1 - x; dy = h - 1 - y; break;
        case 4: dx = x; dy = h - 1 - y; break;
        case 5: dx = y; dy = x; break;
        case 6: dx = h - 1 - y; dy = x; break;
        case 7: dx = h - 1 - y; dy = w - 1 - x; break;
        default: dx = y; dy = w - 1 - x; break;
      }
      to[dy * ow + dx] = from[y * w + x]!;
    }
  }
  return out;
}

/** Copy a rectangle. The caller guarantees it lies inside the source. */
export function cropRaster(source: Raster, x: number, y: number, width: number, height: number): Raster {
  const out = newRaster(width, height);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * source.width + x) * 4;
    out.data.set(source.data.subarray(start, start + width * 4), row * width * 4);
  }
  return out;
}

/** 3x3 correlation on R, G and B with edge pixels repeated; alpha is left alone. `kernel` is row-major; `step` spaces its taps that many pixels apart. */
export function convolve3(raster: Raster, kernel: readonly number[], step = 1): void {
  const { data, width, height } = raster;
  const src = data.slice();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let ky = -1; ky <= 1; ky++) {
        const sy = Math.min(height - 1, Math.max(0, y + ky * step));
        for (let kx = -1; kx <= 1; kx++) {
          const sx = Math.min(width - 1, Math.max(0, x + kx * step));
          const weight = kernel[(ky + 1) * 3 + kx + 1]!;
          if (weight === 0) continue;
          const at = (sy * width + sx) * 4;
          r += weight * src[at]!;
          g += weight * src[at + 1]!;
          b += weight * src[at + 2]!;
        }
      }
      const at = (y * width + x) * 4;
      data[at] = to8(r);
      data[at + 1] = to8(g);
      data[at + 2] = to8(b);
    }
  }
}

/** Normalised Gaussian weights for offsets -radius..radius, radius = ceil(3 sigma). */
export function gaussianKernel(sigma: number): Float64Array {
  const radius = Math.ceil(3 * sigma);
  const kernel = new Float64Array(2 * radius + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const weight = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + radius] = weight;
    sum += weight;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] = kernel[i]! / sum;
  return kernel;
}

/** Separable Gaussian blur of one plane, edge values repeated. */
export function blurPlane(plane: Float32Array, width: number, height: number, kernel: Float64Array): Float32Array {
  const radius = (kernel.length - 1) / 2;
  const pass = new Float32Array(plane.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += kernel[k + radius]! * plane[row + Math.min(width - 1, Math.max(0, x + k))]!;
      pass[row + x] = sum;
    }
  }
  const out = new Float32Array(plane.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += kernel[k + radius]! * pass[Math.min(height - 1, Math.max(0, y + k)) * width + x]!;
      out[y * width + x] = sum;
    }
  }
  return out;
}

/**
 * A blur of one plane close to a Gaussian of `sigma`, as three box blurs (W. M. Wells, 1986; box widths after
 * I. Kutskir). Each box is a running sum, so the time does not grow with sigma. Edge values repeated.
 */
export function boxBlurPlane(plane: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const passes = 3;
  let small = Math.floor(Math.sqrt((12 * sigma * sigma) / passes + 1));
  if (small % 2 === 0) small--;
  const smallCount = Math.round((12 * sigma * sigma - passes * small * small - 4 * passes * small - 3 * passes) / (-4 * small - 4));
  let out = plane;
  for (let pass = 0; pass < passes; pass++) {
    const radius = ((pass < smallCount ? small : small + 2) - 1) / 2;
    out = boxPass(boxPass(out, width, height, radius, true), width, height, radius, false);
  }
  return out;
}

/** One box blur of the given radius along rows (or columns), edge values repeated. */
function boxPass(plane: Float32Array, width: number, height: number, radius: number, rows: boolean): Float32Array {
  const out = new Float32Array(plane.length);
  const [length, lines] = rows ? [width, height] : [height, width];
  const step = rows ? 1 : width;
  const scale = 1 / (2 * radius + 1);
  for (let line = 0; line < lines; line++) {
    const start = rows ? line * width : line;
    const at = (i: number) => plane[start + Math.min(length - 1, Math.max(0, i)) * step]!;
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += at(k);
    for (let i = 0; i < length; i++) {
      out[start + i * step] = sum * scale;
      sum += at(i + radius + 1) - at(i - radius);
    }
  }
  return out;
}

/** Sigma above which the box approximation is used: a true Gaussian kernel then has over 50 taps a pixel. */
const BOX_FROM = 8;

/** Gaussian blur of all four channels. Colour is weighted by alpha so transparent pixels do not darken edges. */
export function gaussianBlur(raster: Raster, sigma: number): void {
  const { data, width, height } = raster;
  const kernel = sigma > BOX_FROM ? undefined : gaussianKernel(sigma);
  const blur = (plane: Float32Array) => (kernel ? blurPlane(plane, width, height, kernel) : boxBlurPlane(plane, width, height, sigma));
  const count = width * height;
  const alpha = new Float32Array(count);
  for (let i = 0; i < count; i++) alpha[i] = data[i * 4 + 3]!;
  const blurredAlpha = blur(alpha);
  for (let channel = 0; channel < 3; channel++) {
    const plane = new Float32Array(count);
    for (let i = 0; i < count; i++) plane[i] = data[i * 4 + channel]! * alpha[i]!;
    const blurred = blur(plane);
    for (let i = 0; i < count; i++) data[i * 4 + channel] = blurredAlpha[i]! > 0 ? to8(blurred[i]! / blurredAlpha[i]!) : 0;
  }
  for (let i = 0; i < count; i++) data[i * 4 + 3] = to8(blurredAlpha[i]!);
}

/** The share (0-1, in sixteenths) of pixel (x, y) inside a circle, from a 4x4 grid of sample points. */
export function circleCoverage(x: number, y: number, cx: number, cy: number, radius: number): number {
  const limit = radius * radius;
  let inside = 0;
  for (let j = 0; j < 4; j++) {
    const dy = y + (j + 0.5) / 4 - cy;
    for (let i = 0; i < 4; i++) {
      const dx = x + (i + 0.5) / 4 - cx;
      if (dx * dx + dy * dy <= limit) inside++;
    }
  }
  return inside / 16;
}

/** A small seeded generator (mulberry32): the same seed always gives the same sequence of values in [0, 1). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
