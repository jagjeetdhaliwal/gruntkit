// Pixel effects, each one explicit arithmetic on 8-bit sRGB values (no
// linearisation). Results round half up and clamp to 0-255; alpha is kept
// unless an effect says otherwise.
import { ToolError, type Args, type Engine, type Param } from '../../registry.ts';
import { hslToRgb, rgbToHsl } from '../design/util.ts';
import { imageEngine, inRange, rasterOf, rgba, surfaceOf, wholeNumber } from './io.ts';
import { circleCoverage, convolve3, gaussianBlur, gaussianKernel, blurPlane, luma, luma10k, mapChannels, mapPixels, seededRandom, to8, type Raster } from './pixels.ts';

export interface Effect {
  key: string;
  params: Record<string, Param>;
  /** Change the raster in place. May return a sentence for the output. */
  apply(raster: Raster, args: Args): string | void;
}

const percent = (value: unknown, name: string, min = 0, max = 100) => inRange(value, name, min, max) / 100;
/** A pixel scale for effects whose look depends on picture size: 1 up to 1500 px on the longer side, then 1 more per 1000 px. */
const autoSize = (raster: Raster) => Math.max(1, Math.round((Math.max(raster.width, raster.height) - 500) / 1000));

/** Greyscale plane of Rec. 709 luma (unrounded), with transparent pixels treated as lying on white. */
function lumaOnWhite(raster: Raster): Float32Array {
  const { data } = raster;
  const plane = new Float32Array(raster.width * raster.height);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const y = luma10k(data[i]!, data[i + 1]!, data[i + 2]!) / 10000;
    const a = data[i + 3]! / 255;
    plane[p] = y * a + 255 * (1 - a);
  }
  return plane;
}

const setGrey = (raster: Raster, fn: (index: number) => number, opaque = false): void => {
  const { data } = raster;
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const value = to8(fn(p));
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
    if (opaque) data[i + 3] = 255;
  }
};

/**
 * The radius of a dot centred in a square cell of side `side` whose area inside the cell is `darkness` (0 to 1) of the
 * cell: so a 50% grey cell is half covered. Until the dot reaches the cell's sides its area is pi r^2; beyond that
 * the four parts past the sides are cut off, so the radius is found by bisection on the clipped area.
 */
function dotRadius(side: number, darkness: number): number {
  const half = side / 2;
  const covered = (r: number) => {
    if (r <= half) return Math.PI * r * r;
    if (r >= half * Math.SQRT2) return side * side;
    // Each side cuts off a circular segment at distance `half` from the centre.
    return Math.PI * r * r - 4 * (r * r * Math.acos(half / r) - half * Math.sqrt(r * r - half * half));
  };
  const target = darkness * side * side;
  let low = 0, high = half * Math.SQRT2;
  for (let i = 0; i < 40; i++) {
    const mid = (low + high) / 2;
    if (covered(mid) < target) low = mid; else high = mid;
  }
  return (low + high) / 2;
}

const EFFECTS: Effect[] = [
  {
    key: 'grayscale',
    params: {},
    apply: (raster) => mapPixels(raster, (r, g, b) => { const y = luma(r, g, b); return [y, y, y]; }),
  },
  {
    key: 'sepia',
    params: { amount: { type: 'number', default: 100, description: 'Strength 0-100: how far each pixel moves from its original colour to the sepia colour' } },
    apply(raster, args) {
      const amount = percent(args.amount, 'amount');
      mapPixels(raster, (r, g, b) => [
        r + (Math.min(255, 0.393 * r + 0.769 * g + 0.189 * b) - r) * amount,
        g + (Math.min(255, 0.349 * r + 0.686 * g + 0.168 * b) - g) * amount,
        b + (Math.min(255, 0.272 * r + 0.534 * g + 0.131 * b) - b) * amount,
      ]);
    },
  },
  {
    key: 'invert',
    params: {},
    apply: (raster) => mapChannels(raster, (v) => 255 - v),
  },
  {
    key: 'duotone',
    params: {
      shadow: { type: 'string', default: '#1e1b4b', description: 'Colour that black maps to' },
      highlight: { type: 'string', default: '#fde68a', description: 'Colour that white maps to' },
    },
    apply(raster, args) {
      const low = rgba(args.shadow, 'shadow');
      const high = rgba(args.highlight, 'highlight');
      mapPixels(raster, (r, g, b) => {
        const t = luma10k(r, g, b) / 2550000;
        return [low[0] + (high[0] - low[0]) * t, low[1] + (high[1] - low[1]) * t, low[2] + (high[2] - low[2]) * t];
      });
    },
  },
  {
    key: 'posterize',
    params: { levels: { type: 'number', default: 4, description: 'Number of values kept per channel, 2-256' } },
    apply(raster, args) {
      const levels = wholeNumber(args.levels, 'levels', 2, 256);
      mapChannels(raster, (v) => (Math.floor((v * levels) / 256) * 255) / (levels - 1));
    },
  },
  {
    key: 'threshold',
    params: { threshold: { type: 'number', default: 128, description: 'Luma cut-off 0-255: pixels at or above it become white, the rest black' } },
    apply(raster, args) {
      const cut = inRange(args.threshold, 'threshold', 0, 255) * 10000;
      mapPixels(raster, (r, g, b) => (luma10k(r, g, b) >= cut ? [255, 255, 255] : [0, 0, 0]));
    },
  },
  {
    key: 'emboss',
    params: {
      strength: { type: 'number', default: 100, description: 'Depth of the relief, 0-500, as a percentage of the standard kernel: 0 leaves the picture as it is, 200 doubles the relief' },
      size: { type: 'number', default: 0, description: 'Width of the raised edges in pixels, 1-50; 0 picks one from the picture size (1 px up to 1500 px on the longer side, then 1 px more per 1000 px), so a phone photo shows a relief at screen size' },
    },
    apply(raster, args) {
      const a = percent(args.strength, 'strength', 0, 500);
      const size = wholeNumber(args.size, 'size', 0, 50) || autoSize(raster);
      convolve3(raster, [-2 * a, -a, 0, -a, 1, a, 0, a, 2 * a], size);
      return size > 1 ? `Relief ${size} px wide` : undefined;
    },
  },
  {
    key: 'edges',
    params: {
      invert: { type: 'boolean', default: false, description: 'Draw dark edges on white instead of light edges on black' },
      smooth: { type: 'number', default: 0, description: 'Blur radius in pixels (Gaussian sigma, 0-20) applied first, so sensor noise does not show as a grey haze; 0 picks one from the picture size (none up to 1500 px on the longer side, then 1 px more per 1000 px)' },
    },
    apply(raster, args) {
      const { width, height } = raster;
      const chosen = inRange(args.smooth, 'smooth', 0, 20);
      const sigma = chosen || (autoSize(raster) > 1 ? autoSize(raster) - 1 : 0);
      const flat = lumaOnWhite(raster);
      const grey = sigma > 0 ? blurPlane(flat, width, height, gaussianKernel(sigma)) : flat;
      const at = (x: number, y: number) => grey[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))]!;
      const out = new Float32Array(grey.length);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
          const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
          const magnitude = Math.min(255, Math.sqrt(gx * gx + gy * gy));
          out[y * width + x] = args.invert ? 255 - magnitude : magnitude;
        }
      }
      setGrey(raster, (p) => out[p]!, true);
      return chosen === 0 && sigma > 0 ? `Smoothed by ${sigma} px first, for a picture this size` : undefined;
    },
  },
  {
    key: 'sketch',
    params: {
      radius: { type: 'number', default: 4, description: 'Gaussian sigma in pixels, 0.5-50; larger gives broader, softer strokes' },
      darkness: { type: 'number', default: 0, description: 'Darkens the pencil lines, 0-100: 0 keeps the plain dodge result, 50 suits a soft or low-contrast photo whose sketch comes out almost white' },
    },
    apply(raster, args) {
      const sigma = inRange(args.radius, 'radius', 0.5, 50);
      // A power curve on the result: white stays white and greys darken, by up to the 5th power at 100.
      const power = 1 + inRange(args.darkness, 'darkness', 0, 100) / 25;
      const grey = lumaOnWhite(raster);
      const blurred = blurPlane(grey, raster.width, raster.height, gaussianKernel(sigma));
      // Colour dodge of the grey image by its own blur: bright wherever a pixel is not darker than its surroundings.
      const dodge = (p: number) => (blurred[p]! <= 0 ? 255 : Math.min(255, (grey[p]! * 255) / blurred[p]!));
      setGrey(raster, power === 1 ? dodge : (p) => 255 * (dodge(p) / 255) ** power, true);
    },
  },
  {
    key: 'halftone',
    params: { cell: { type: 'number', default: 8, description: 'Size of each square grid cell in pixels, 2-200; one dot is drawn per cell. Use 20-40 for a phone photo, or the dots are too small to see' } },
    apply(raster, args) {
      const cell = wholeNumber(args.cell, 'cell', 2, 200);
      const { width, height } = raster;
      const grey = lumaOnWhite(raster);
      const out = new Float32Array(grey.length);
      for (let top = 0; top < height; top += cell) {
        for (let left = 0; left < width; left += cell) {
          const right = Math.min(width, left + cell);
          const bottom = Math.min(height, top + cell);
          let sum = 0;
          for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) sum += grey[y * width + x]!;
          const darkness = 1 - sum / ((right - left) * (bottom - top)) / 255;
          const radius = dotRadius(cell, Math.max(0, darkness));
          for (let y = top; y < bottom; y++) {
            for (let x = left; x < right; x++) out[y * width + x] = 255 * (1 - circleCoverage(x, y, left + cell / 2, top + cell / 2, radius));
          }
        }
      }
      setGrey(raster, (p) => out[p]!, true);
    },
  },
  {
    key: 'pixelate',
    params: { block: { type: 'number', default: 10, description: 'Block size in pixels, 2-1000; blocks start at the top-left corner. A phone photo needs 40 or more for the blocks to show' } },
    apply(raster, args) {
      const block = wholeNumber(args.block, 'block', 2, 1000);
      const { data, width, height } = raster;
      for (let top = 0; top < height; top += block) {
        for (let left = 0; left < width; left += block) {
          const right = Math.min(width, left + block);
          const bottom = Math.min(height, top + block);
          let [r, g, b, a] = [0, 0, 0, 0];
          for (let y = top; y < bottom; y++) {
            for (let x = left; x < right; x++) {
              const i = (y * width + x) * 4;
              const alpha = data[i + 3]!;
              r += data[i]! * alpha; g += data[i + 1]! * alpha; b += data[i + 2]! * alpha; a += alpha;
            }
          }
          const mean = [a > 0 ? to8(r / a) : 0, a > 0 ? to8(g / a) : 0, a > 0 ? to8(b / a) : 0, to8(a / ((right - left) * (bottom - top)))];
          for (let y = top; y < bottom; y++) {
            for (let x = left; x < right; x++) data.set(mean, (y * width + x) * 4);
          }
        }
      }
    },
  },
  {
    key: 'colorize',
    params: {
      color: { type: 'string', default: '#3b82f6', description: 'Tint colour; its hue and saturation are used' },
      amount: { type: 'number', default: 100, description: 'Strength 0-100: how far each pixel moves from its original colour to the tinted one' },
    },
    apply(raster, args) {
      const [cr, cg, cb] = rgba(args.color, 'color');
      const amount = percent(args.amount, 'amount');
      const { h, s } = rgbToHsl({ r: cr, g: cg, b: cb });
      mapPixels(raster, (r, g, b) => {
        const tint = hslToRgb(h, s, luma10k(r, g, b) / 2550000);
        return [r + (tint.r - r) * amount, g + (tint.g - g) * amount, b + (tint.b - b) * amount];
      });
    },
  },
  {
    key: 'vignette',
    params: {
      amount: { type: 'number', default: 50, description: 'Darkening at the corners, 0-100 (100 makes the corners black)' },
      start: { type: 'number', default: 30, description: 'Where darkening begins, as a percentage (0-99) of the way from the centre to a corner' },
    },
    apply(raster, args) {
      const amount = percent(args.amount, 'amount');
      const start = percent(args.start, 'start', 0, 99);
      const { width, height } = raster;
      mapPixels(raster, (r, g, b, x, y) => {
        const dx = (x + 0.5 - width / 2) / (width / 2);
        const dy = (y + 0.5 - height / 2) / (height / 2);
        const distance = Math.sqrt((dx * dx + dy * dy) / 2);
        const t = Math.min(1, Math.max(0, (distance - start) / (1 - start)));
        const factor = 1 - amount * t * t;
        return [r * factor, g * factor, b * factor];
      });
    },
  },
  {
    key: 'grain',
    params: {
      amount: { type: 'number', default: 10, description: 'Largest change as a percentage of full scale, 0-100 (10 means up to 25.5 levels either way)' },
      seed: { type: 'number', description: 'Whole number seed; the same seed gives the same grain. Random when omitted, and reported in the output' },
    },
    apply(raster, args) {
      const range = percent(args.amount, 'amount') * 255;
      const seed = args.seed === undefined ? crypto.getRandomValues(new Uint32Array(1))[0]! : wholeNumber(args.seed, 'seed', 0, 0xffffffff);
      const random = seededRandom(seed);
      mapPixels(raster, (r, g, b) => {
        const noise = (random() * 2 - 1) * range;
        return [r + noise, g + noise, b + noise];
      });
      return `Grain seed ${seed}`;
    },
  },
  {
    key: 'blur',
    params: { radius: { type: 'number', default: 2, description: 'Blur radius in pixels (the Gaussian sigma), 0.1-100; larger blurs more. A phone photo needs 10-30 for the blur to show at screen size' } },
    apply: (raster, args) => gaussianBlur(raster, inRange(args.radius, 'radius', 0.1, 100)),
  },
  {
    key: 'sharpen',
    params: { amount: { type: 'number', default: 100, description: 'Strength 0-500, as a percentage of the standard 3x3 sharpening kernel' } },
    apply(raster, args) {
      const a = percent(args.amount, 'amount', 0, 500);
      convolve3(raster, [0, -a, 0, -a, 1 + 4 * a, -a, 0, -a, 0]);
    },
  },
  {
    key: 'gamma',
    params: { gamma: { type: 'number', default: 1.5, description: 'Gamma 0.1-10: above 1 brightens midtones, below 1 darkens them, 1 changes nothing. Try 1.5 to brighten or 0.7 to darken' } },
    apply(raster, args) {
      const gamma = inRange(args.gamma, 'gamma', 0.1, 10);
      mapChannels(raster, (v) => 255 * (v / 255) ** (1 / gamma));
    },
  },
  {
    key: 'hue-saturation',
    params: {
      hue: { type: 'number', default: 0, description: 'Degrees to rotate the HSL hue, -360 to 360' },
      saturation: { type: 'number', default: 0, description: 'Percentage change to HSL saturation, -100 (grey) to 100 (doubled, capped at full)' },
    },
    apply(raster, args) {
      const hue = inRange(args.hue, 'hue', -360, 360);
      const factor = 1 + inRange(args.saturation, 'saturation', -100, 100) / 100;
      mapPixels(raster, (r, g, b) => {
        const hsl = rgbToHsl({ r, g, b });
        const out = hslToRgb(hsl.h + hue, Math.min(1, hsl.s * factor), hsl.l);
        return [out.r, out.g, out.b];
      });
    },
  },
  {
    key: 'solarize',
    params: { threshold: { type: 'number', default: 128, description: 'Channel values at or above this (0-255) are inverted' } },
    apply(raster, args) {
      const cut = inRange(args.threshold, 'threshold', 0, 255);
      mapChannels(raster, (v) => (v >= cut ? 255 - v : v));
    },
  },
  {
    key: 'brightness-contrast',
    params: {
      brightness: { type: 'number', default: 0, description: 'Brightness -100 to 100, added as that percentage of full scale' },
      contrast: { type: 'number', default: 0, description: 'Contrast -100 to 100, scaling values about mid-grey (128)' },
    },
    apply(raster, args) {
      const shift = (inRange(args.brightness, 'brightness', -100, 100) * 255) / 100;
      const c = (inRange(args.contrast, 'contrast', -100, 100) * 255) / 100;
      const factor = (259 * (c + 255)) / (255 * (259 - c));
      mapChannels(raster, (v) => factor * (v - 128) + 128 + shift);
    },
  },
  {
    key: 'glitch',
    params: {
      shift: { type: 'number', default: 6, description: 'RGB split in pixels, 0-200: red is moved left and blue right by this much. Use 20-60 for a phone photo' },
      slices: { type: 'number', default: 10, description: 'Number of horizontal bands, 0-200, that are slid sideways by a random amount (up to 4 x shift, at least 4 pixels)' },
      seed: { type: 'number', description: 'Whole number seed; the same seed gives the same bands. Random when omitted, and reported in the output' },
    },
    apply(raster, args) {
      const shift = wholeNumber(args.shift, 'shift', 0, 200);
      const slices = wholeNumber(args.slices, 'slices', 0, 200);
      const seed = args.seed === undefined ? crypto.getRandomValues(new Uint32Array(1))[0]! : wholeNumber(args.seed, 'seed', 0, 0xffffffff);
      const random = seededRandom(seed);
      const { data, width, height } = raster;
      const src = data.slice();
      // Channel split: each output pixel takes red from `shift` to its right and blue from `shift` to its left (edges repeated).
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          data[i] = src[(y * width + Math.min(width - 1, x + shift)) * 4]!;
          data[i + 2] = src[(y * width + Math.max(0, x - shift)) * 4 + 2]!;
        }
      }
      // Bands: a random top, a height of 1-8% of the image, and an offset that wraps round the row.
      const reach = Math.max(4, 4 * shift);
      const row = new Uint8ClampedArray(width * 4);
      for (let n = 0; n < slices; n++) {
        const top = Math.floor(random() * height);
        const tall = 1 + Math.floor(random() * Math.max(1, height * 0.08));
        const offset = Math.round((random() * 2 - 1) * reach);
        for (let y = top; y < Math.min(height, top + tall); y++) {
          row.set(data.subarray(y * width * 4, (y + 1) * width * 4));
          for (let x = 0; x < width; x++) {
            const from = (((x - offset) % width) + width) % width;
            data.set(row.subarray(from * 4, from * 4 + 4), (y * width + x) * 4);
          }
        }
      }
      return `Glitch seed ${seed}`;
    },
  },
  {
    key: 'oil-paint',
    params: {
      radius: { type: 'number', default: 4, description: 'Brush radius in pixels, 1-40: each pixel looks at the square of side 2 x radius + 1 around it. Use 10-20 for a phone photo, or the strokes are too small to see' },
      levels: { type: 'number', default: 20, description: 'Intensity levels, 2-256: fewer gives flatter, broader strokes' },
    },
    apply(raster, args) {
      const radius = wholeNumber(args.radius, 'radius', 1, 40);
      const levels = wholeNumber(args.levels, 'levels', 2, 256);
      const { data, width, height } = raster;
      const src = data.slice();
      const bin = new Uint8Array(width * height);
      for (let p = 0, i = 0; p < bin.length; p++, i += 4) bin[p] = Math.min(levels - 1, Math.floor((luma10k(src[i]!, src[i + 1]!, src[i + 2]!) / 2550000) * levels));
      const count = new Int32Array(levels);
      const sums = new Float64Array(levels * 3);
      // Add (sign 1) or remove (-1) column x of the window's rows to the level counts.
      const column = (x: number, top: number, bottom: number, sign: number) => {
        for (let sy = top; sy <= bottom; sy++) {
          const p = sy * width + x;
          const level = bin[p]!;
          count[level]! += sign;
          sums[level * 3]! += sign * src[p * 4]!;
          sums[level * 3 + 1]! += sign * src[p * 4 + 1]!;
          sums[level * 3 + 2]! += sign * src[p * 4 + 2]!;
        }
      };
      // Each pixel takes the mean colour of the most common intensity level in its neighbourhood (the lowest level
      // wins a tie). The window slides along each row, so a step costs one column in and one out, not a square.
      for (let y = 0; y < height; y++) {
        const top = Math.max(0, y - radius), bottom = Math.min(height - 1, y + radius);
        count.fill(0);
        sums.fill(0);
        for (let sx = 0; sx <= Math.min(width - 1, radius); sx++) column(sx, top, bottom, 1);
        for (let x = 0; x < width; x++) {
          if (x > 0) {
            if (x + radius < width) column(x + radius, top, bottom, 1);
            if (x - radius - 1 >= 0) column(x - radius - 1, top, bottom, -1);
          }
          let best = 0;
          for (let level = 1; level < levels; level++) if (count[level]! > count[best]!) best = level;
          const i = (y * width + x) * 4;
          data[i] = to8(sums[best * 3]! / count[best]!);
          data[i + 1] = to8(sums[best * 3 + 1]! / count[best]!);
          data[i + 2] = to8(sums[best * 3 + 2]! / count[best]!);
        }
      }
    },
  },
  {
    key: 'tilt-shift',
    params: {
      focus: { type: 'number', default: 55, description: 'Centre of the sharp band, as a percentage of the height from the top (0-100)' },
      band: { type: 'number', default: 20, description: 'Height of the fully sharp band, as a percentage of the image height (0-100)' },
      fade: { type: 'number', default: 25, description: 'Distance over which sharp turns fully blurred, as a percentage of the height (1-100)' },
      blur: { type: 'number', default: 6, description: 'Blur of the out-of-focus areas in pixels (Gaussian sigma, 0.5-50). Use about 30 for a phone photo' },
      saturation: { type: 'number', default: 30, description: 'Extra colour saturation in percent (0-100), which adds to the toy-model look' },
    },
    apply(raster, args) {
      const focus = percent(args.focus, 'focus');
      const band = percent(args.band, 'band');
      const fade = percent(args.fade, 'fade', 1, 100);
      const sigma = inRange(args.blur, 'blur', 0.5, 50);
      const boost = 1 + percent(args.saturation, 'saturation');
      const { data, width, height } = raster;
      const blurred: Raster = { data: data.slice(), width, height };
      gaussianBlur(blurred, sigma);
      for (let y = 0; y < height; y++) {
        // Blend weight: 0 inside the band, rising linearly to 1 over the fade distance.
        const away = Math.abs((y + 0.5) / height - focus) - band / 2;
        const t = Math.min(1, Math.max(0, away / fade));
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          for (let c = 0; c < 4; c++) data[i + c] = to8(data[i + c]! + (blurred.data[i + c]! - data[i + c]!) * t);
          const l = luma10k(data[i]!, data[i + 1]!, data[i + 2]!) / 10000;
          for (let c = 0; c < 3; c++) data[i + c] = to8(l + (data[i + c]! - l) * boost);
        }
      }
    },
  },
  {
    key: 'pixel-sort',
    params: {
      direction: { type: 'enum', values: ['horizontal', 'vertical'], default: 'horizontal', description: 'Sort along rows or along columns' },
      low: { type: 'number', default: 60, description: 'Pixels with Rec. 709 luma from low to high (0-255) are sorted; others stay put and break the runs' },
      high: { type: 'number', default: 220, description: 'Upper luma limit of the pixels that are sorted (0-255)' },
      order: { type: 'enum', values: ['ascending', 'descending'], default: 'ascending', description: 'ascending puts dark pixels first (left or top) in each run' },
    },
    apply(raster, args) {
      const low = inRange(args.low, 'low', 0, 255);
      const high = inRange(args.high, 'high', 0, 255);
      if (low > high) throw new ToolError('"low" must not be above "high"');
      const { data, width, height } = raster;
      const vertical = args.direction === 'vertical';
      const [lines, length] = vertical ? [width, height] : [height, width];
      const sign = args.order === 'descending' ? -1 : 1;
      let runs = 0;
      for (let line = 0; line < lines; line++) {
        const index = (k: number) => (vertical ? k * width + line : line * width + k) * 4;
        let k = 0;
        while (k < length) {
          const inRun = (at: number) => { const i = index(at); const l = luma10k(data[i]!, data[i + 1]!, data[i + 2]!) / 10000; return l >= low && l <= high; };
          if (!inRun(k)) { k++; continue; }
          let end = k;
          while (end < length && inRun(end)) end++;
          if (end - k > 1) {
            runs++;
            const pixels = [];
            for (let at = k; at < end; at++) { const i = index(at); pixels.push({ px: data.slice(i, i + 4), l: luma10k(data[i]!, data[i + 1]!, data[i + 2]!) }); }
            pixels.sort((a, b) => sign * (a.l - b.l));
            pixels.forEach((pixel, n) => data.set(pixel.px, index(k + n)));
          }
          k = end;
        }
      }
      if (runs === 0) return `Sorted 0 runs: no two neighbouring pixels have a brightness between low (${low}) and high (${high}), so the picture is unchanged; widen the limits (for example 0 and 255)`;
      return `Sorted ${runs} run${runs === 1 ? '' : 's'}`;
    },
  },
  {
    key: 'chromatic-aberration',
    params: { amount: { type: 'number', default: 4, description: 'Fringe width at the corners in pixels, 0-100: red is scaled outwards from the centre and blue inwards by this much' } },
    apply(raster, args) {
      const amount = inRange(args.amount, 'amount', 0, 100);
      const { data, width, height } = raster;
      const src = data.slice();
      const cx = width / 2;
      const cy = height / 2;
      const k = amount / Math.max(1, Math.hypot(cx, cy));
      // Bilinear sample of one channel at (x, y) in pixel-centre coordinates, edges repeated.
      const sample = (x: number, y: number, c: number) => {
        const fx = Math.min(width - 1, Math.max(0, x - 0.5));
        const fy = Math.min(height - 1, Math.max(0, y - 0.5));
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const x1 = Math.min(width - 1, x0 + 1);
        const y1 = Math.min(height - 1, y0 + 1);
        const [tx, ty] = [fx - x0, fy - y0];
        const at = (px: number, py: number) => src[(py * width + px) * 4 + c]!;
        return (at(x0, y0) * (1 - tx) + at(x1, y0) * tx) * (1 - ty) + (at(x0, y1) * (1 - tx) + at(x1, y1) * tx) * ty;
      };
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const dx = x + 0.5 - cx;
          const dy = y + 0.5 - cy;
          const i = (y * width + x) * 4;
          data[i] = to8(sample(cx + dx * (1 - k), cy + dy * (1 - k), 0));
          data[i + 2] = to8(sample(cx + dx * (1 + k), cy + dy * (1 + k), 2));
        }
      }
    },
  },
  {
    key: 'dither',
    params: {
      palette: { type: 'string', default: 'bw', description: 'Colours to use: bw (black and white), grey4, grey16, eink7 (black, white, green, blue, red, yellow, orange), or a list of hex colours joined by commas such as #000000,#ffffff,#ff0000' },
      method: { type: 'enum', values: ['floyd-steinberg', 'atkinson', 'ordered', 'none'], default: 'floyd-steinberg', description: 'floyd-steinberg and atkinson spread each pixel\'s error to later neighbours (left to right, top to bottom); ordered adds a 4x4 Bayer threshold; none picks the nearest colour' },
    },
    apply(raster, args) {
      const palette = ditherPalette(String(args.palette));
      const { data, width, height } = raster;
      // Work on the picture as it looks on white, so transparent areas become white and the result is opaque.
      const work = new Float32Array(width * height * 3);
      for (let p = 0; p < width * height; p++) {
        const a = data[p * 4 + 3]! / 255;
        for (let c = 0; c < 3; c++) work[p * 3 + c] = data[p * 4 + c]! * a + 255 * (1 - a);
      }
      const nearest = (r: number, g: number, b: number) => {
        let best = 0;
        let bestDistance = Infinity;
        palette.forEach((colour, n) => {
          const d = (colour[0] - r) ** 2 + (colour[1] - g) ** 2 + (colour[2] - b) ** 2;
          if (d < bestDistance) { bestDistance = d; best = n; }
        });
        return palette[best]!;
      };
      const spread: [number, number, number][] = args.method === 'floyd-steinberg'
        ? [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]]
        : args.method === 'atkinson' ? [[1, 0, 1 / 8], [2, 0, 1 / 8], [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8], [0, 2, 1 / 8]] : [];
      const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
      // Ordered dithering offsets each channel by up to half the typical gap between palette colours:
      // the mean distance from each colour to its nearest other colour, per channel (divided by sqrt 3).
      const gap = palette.reduce((sum, a) => sum + Math.min(...palette.filter((b) => b !== a).map((b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]))), 0) / palette.length / Math.sqrt(3);
      const counts = new Map<string, number>();
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const p = y * width + x;
          let [r, g, b] = [work[p * 3]!, work[p * 3 + 1]!, work[p * 3 + 2]!];
          if (args.method === 'ordered') {
            const offset = ((bayer[(y % 4) * 4 + (x % 4)]! + 0.5) / 16 - 0.5) * gap;
            r += offset; g += offset; b += offset;
          }
          const chosen = nearest(r, g, b);
          data.set([chosen[0], chosen[1], chosen[2], 255], p * 4);
          const key = chosen.join(',');
          counts.set(key, (counts.get(key) ?? 0) + 1);
          if (spread.length === 0) continue;
          const error = [work[p * 3]! - chosen[0], work[p * 3 + 1]! - chosen[1], work[p * 3 + 2]! - chosen[2]];
          for (const [ox, oy, weight] of spread) {
            const nx = x + ox;
            const ny = y + oy;
            if (nx < 0 || nx >= width || ny >= height) continue;
            const q = (ny * width + nx) * 3;
            for (let c = 0; c < 3; c++) work[q + c]! += error[c]! * weight;
          }
        }
      }
      return `Dithered to ${palette.length} colours; ${counts.size} of them used`;
    },
  },
];

const NAMED_PALETTES: Record<string, string[]> = {
  bw: ['#000000', '#ffffff'],
  grey4: ['#000000', '#555555', '#aaaaaa', '#ffffff'],
  grey16: Array.from({ length: 16 }, (_, n) => `#${(n * 17).toString(16).padStart(2, '0').repeat(3)}`),
  eink7: ['#000000', '#ffffff', '#00ff00', '#0000ff', '#ff0000', '#ffff00', '#ff8000'],
};

/** A named palette or a comma-separated list of hex colours. */
export function ditherPalette(text: string): [number, number, number][] {
  const named = NAMED_PALETTES[text.trim().toLowerCase()];
  const list = named ?? text.split(/[,\s]+/).filter(Boolean);
  if (!named && list.length === 1 && /^[a-z]+$/i.test(list[0]!)) throw new ToolError(`"${list[0]}" is not a palette name; use bw, grey4, grey16, eink7, or hex colours joined by commas such as #000000,#ff0000`);
  if (list.length < 2) throw new ToolError(`Palette "${text}" needs at least two colours; use bw, grey4, grey16, eink7, or hex colours joined by commas`);
  if (list.length > 256) throw new ToolError('A palette can have at most 256 colours');
  return list.map((colour) => { const [r, g, b] = rgba(colour, 'palette colour'); return [r, g, b]; });
}

const byKey = new Map(EFFECTS.map((effect) => [effect.key, effect]));
const SHARP = new Set(['dither', 'halftone', 'pixelate']);
/** Previews of few-colour, hard-edged results are drawn without smoothing. */
const withDisplay = (key: string, engine: Engine): Engine => (SHARP.has(key) ? { ...engine, display: { crisp: true } } : engine);

/** One engine per effect, so each tool shows only its own parameters. */
export const effectEngines: Record<string, Engine> = Object.fromEntries(EFFECTS.map((effect) => [effect.key, withDisplay(effect.key, imageEngine({
  id: `image-effect-${effect.key}`,
  suffix: effect.key,
  params: effect.params,
  // Few colours and hard edges: JPEG would smear them into noise and grow the file, so these default to PNG.
  ...(SHARP.has(effect.key) ? { format: { type: 'enum', values: ['png', 'same', 'webp', 'avif', 'jpeg'], default: 'png', description: 'Output format. PNG (the default) keeps the few colours and hard edges exact; "same" keeps the input\'s format, and JPEG blurs them into noise.' } as const } : {}),
  run(image, args, graphics) {
    const raster = rasterOf(image.surface);
    const note = effect.apply(raster, args);
    return { surface: surfaceOf(graphics, raster), notes: note ? [note] : [] };
  },
}))]));

/** Other spellings people use for an effect. */
const ALIASES: Record<string, string> = { greyscale: 'grayscale', grey: 'grayscale', gray: 'grayscale', 'black-and-white': 'grayscale' };
const effectNamed = (name: string) => byKey.get(ALIASES[name.toLowerCase()] ?? name.toLowerCase());

/** Split the list into steps at new lines, semicolons, and commas followed by an effect name ("sepia, vignette"). */
function splitSteps(text: string): string[] {
  const steps: string[] = [];
  for (const line of text.split(/[\n;]/)) {
    let current = '';
    for (const piece of line.split(',')) {
      // A comma starts a new step only when an effect name follows; otherwise it belongs to an option (a palette).
      if (current !== '' && effectNamed(piece.trim().split(/\s+/)[0] ?? '')) { steps.push(current); current = piece; }
      else current = current === '' ? piece : `${current},${piece}`;
    }
    steps.push(current);
  }
  return steps.map((step) => step.trim()).filter(Boolean);
}

function parseStep(line: string): { effect: Effect; args: Args } {
  const [name = '', ...pairs] = line.trim().split(/\s+/);
  const effect = effectNamed(name);
  if (!effect) throw new ToolError(`Unknown effect "${name}"; available: ${EFFECTS.map((item) => item.key).join(', ')}`);
  const args: Args = {};
  for (const pair of pairs) {
    const eq = pair.indexOf('=');
    const key = eq === -1 ? pair : pair.slice(0, eq);
    const param = effect.params[key];
    const known = Object.keys(effect.params).join(', ') || 'none';
    if (eq === -1 || !param) throw new ToolError(`${effect.key}: cannot read "${pair}"; write options as name=value (options: ${known})`);
    const raw = pair.slice(eq + 1);
    if (param.type === 'number') {
      const value = raw === '' ? NaN : Number(raw);
      if (!Number.isFinite(value)) throw new ToolError(`${effect.key}: "${key}" must be a number`);
      args[key] = value;
    } else if (param.type === 'boolean') {
      if (raw !== 'true' && raw !== 'false') throw new ToolError(`${effect.key}: "${key}" must be true or false`);
      args[key] = raw === 'true';
    } else args[key] = raw;
  }
  for (const [key, param] of Object.entries(effect.params)) {
    if (args[key] !== undefined) continue;
    if (param.default !== undefined) args[key] = param.default;
    else if (param.required) throw new ToolError(`${effect.key}: needs ${key}=<value>`);
  }
  return { effect, args };
}

/** Each effect with its options written as they are typed, at their defaults, and the range from the option's description. */
const LIST = EFFECTS.map((effect) => {
  const options = Object.entries(effect.params).map(([name, param]) => {
    const range = param.type === 'number' ? /\b(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\b/.exec(param.description) : null;
    const value = param.type === 'enum' ? param.values!.join('|') : param.default === '' || param.default === undefined ? '…' : String(param.default);
    return `${name}=${value}${range ? ` (${range[1]}-${range[2]})` : ''}`;
  });
  return options.length > 0 ? `${effect.key} ${options.join(' ')}` : effect.key;
}).join('; ');

/** Several effects in one pass, so the image is decoded and encoded only once. */
export const effectChain = imageEngine({
  id: 'image-effects',
  suffix: 'effects',
  params: {
    effects: { type: 'text', required: true, description: `Effects to apply in order, one per line (or separated by semicolons), each as a name followed by name=value options, for example "grayscale; brightness-contrast contrast=20". Write colours as hex. Each effect also has its own tool explaining it (sepia: Sepia, sketch: Pencil Sketch). The effects, each option shown at its default with its range: ${LIST}` },
  },
  run(image, args, graphics) {
    const steps = splitSteps(String(args.effects)).map(parseStep);
    if (steps.length === 0) throw new ToolError('"effects" is empty; give at least one effect name, for example "grayscale"');
    const raster = rasterOf(image.surface);
    const notes: string[] = [];
    for (const step of steps) {
      let note: string | void;
      try {
        note = step.effect.apply(raster, step.args);
      } catch (error) {
        // Several effects share option names (amount), so say which one a range error belongs to.
        if (error instanceof ToolError && !error.message.startsWith(`${step.effect.key}:`)) throw new ToolError(`${step.effect.key}: ${error.message}`);
        throw error;
      }
      if (note) notes.push(note);
    }
    return { surface: surfaceOf(graphics, raster), notes: [`Applied ${steps.map((step) => step.effect.key).join(', ')}`, ...notes], data: { applied: steps.map((step) => ({ effect: step.effect.key, ...step.args })) } };
  },
});
