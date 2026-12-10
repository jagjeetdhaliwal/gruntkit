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
    params: {},
    apply: (raster) => convolve3(raster, [-2, -1, 0, -1, 1, 1, 0, 1, 2]),
  },
  {
    key: 'edges',
    params: { invert: { type: 'boolean', default: false, description: 'Draw dark edges on white instead of light edges on black' } },
    apply(raster, args) {
      const { width, height } = raster;
      const grey = lumaOnWhite(raster);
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
    },
  },
  {
    key: 'sketch',
    params: { radius: { type: 'number', default: 4, description: 'Gaussian sigma in pixels, 0.5-50; larger gives broader, softer strokes' } },
    apply(raster, args) {
      const sigma = inRange(args.radius, 'radius', 0.5, 50);
      const grey = lumaOnWhite(raster);
      const blurred = blurPlane(grey, raster.width, raster.height, gaussianKernel(sigma));
      // Colour dodge of the grey image by its own blur: bright wherever a pixel is not darker than its surroundings.
      setGrey(raster, (p) => (blurred[p]! <= 0 ? 255 : Math.min(255, (grey[p]! * 255) / blurred[p]!)), true);
    },
  },
  {
    key: 'halftone',
    params: { cell: { type: 'number', default: 8, description: 'Size of each square grid cell in pixels, 2-200; one dot is drawn per cell' } },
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
          const radius = (cell / Math.SQRT2) * Math.sqrt(Math.max(0, darkness));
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
    params: { block: { type: 'number', default: 10, description: 'Block size in pixels, 2-1000; blocks start at the top-left corner' } },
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
    params: { radius: { type: 'number', default: 2, description: 'Gaussian sigma in pixels, 0.1-100' } },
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
    params: { gamma: { type: 'number', required: true, description: 'Gamma 0.1-10: above 1 brightens midtones, below 1 darkens them, 1 changes nothing' } },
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
];

const byKey = new Map(EFFECTS.map((effect) => [effect.key, effect]));

/** One engine per effect, so each tool shows only its own parameters. */
export const effectEngines: Record<string, Engine> = Object.fromEntries(EFFECTS.map((effect) => [effect.key, imageEngine({
  id: `image-effect-${effect.key}`,
  suffix: effect.key,
  params: effect.params,
  run(image, args, graphics) {
    const raster = rasterOf(image.surface);
    const note = effect.apply(raster, args);
    return { surface: surfaceOf(graphics, raster), notes: note ? [note] : [] };
  },
})]));

function parseStep(line: string): { effect: Effect; args: Args } {
  const [name = '', ...pairs] = line.trim().split(/\s+/);
  const effect = byKey.get(name.toLowerCase());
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

const LIST = EFFECTS.map((effect) => {
  const options = Object.keys(effect.params);
  return options.length > 0 ? `${effect.key} (${options.join(', ')})` : effect.key;
}).join('; ');

/** Several effects in one pass, so the image is decoded and encoded only once. */
export const effectChain = imageEngine({
  id: 'image-effects',
  suffix: 'effects',
  params: {
    effects: { type: 'text', required: true, description: `Effects to apply in order, one per line (or separated by semicolons), each as a name followed by name=value options, for example "grayscale; brightness-contrast contrast=20". Write colours as hex. Effects and their options: ${LIST}` },
  },
  run(image, args, graphics) {
    const steps = String(args.effects).split(/[\n;]/).map((line) => line.trim()).filter(Boolean).map(parseStep);
    if (steps.length === 0) throw new ToolError('"effects" is empty; give at least one effect name, for example "grayscale"');
    const raster = rasterOf(image.surface);
    const notes: string[] = [];
    for (const step of steps) {
      const note = step.effect.apply(raster, step.args);
      if (note) notes.push(note);
    }
    return { surface: surfaceOf(graphics, raster), notes: [`Applied ${steps.map((step) => step.effect.key).join(', ')}`, ...notes], data: { applied: steps.map((step) => ({ effect: step.effect.key, ...step.args })) } };
  },
});
