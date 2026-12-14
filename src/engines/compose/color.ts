// Colour tools on images: dominant colours, colour-blindness simulation and pixel comparison.
import { ToolError, type Engine, type FileData, type Param } from '../../registry.ts';
import { need, type Surface } from '../../platform.ts';
import { IMAGE_ACCEPT, OUTPUT_PARAMS, blank, fromPixels, getPixels, load, numberInRange, pickFormat, produce, result, rgb, stem, wholeInRange, type Produced } from './util.ts';
import { histogram, medianCut, nearest, type ColorCount } from './quantize.ts';

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

export interface Swatch { hex: string; r: number; g: number; b: number; share: number }

export function extract(surface: Surface, count: number): { swatches: Swatch[]; sampled: number; transparentShare: number; exact: boolean } {
  const image = getPixels(surface);
  const step = Math.max(1, Math.ceil(Math.sqrt((image.width * image.height) / 1_000_000)));
  const { colors, counted, skipped, exact } = histogram(image.data, image.width, image.height, step);
  if (counted === 0) throw new ToolError('The image is fully transparent, so it has no colours to report');
  const centres = refine(colors, medianCut(colors, count));
  // Median cut splits boxes at the pixel median, so every box holds about the same number of pixels: its population
  // is not the colour's share. Instead count the sampled pixels nearest each centre, and show for each the picture's
  // own colour closest to the centre (a mean of several colours may appear nowhere in the picture).
  const counts = new Array<number>(centres.length).fill(0);
  const closest = centres.map(() => ({ key: 0, distance: Infinity }));
  const owner = new Map<number, number>();
  const data = image.data;
  for (let y = 0; y < image.height; y += step) {
    for (let x = 0; x < image.width; x += step) {
      const at = (y * image.width + x) * 4;
      if (data[at + 3]! < 128) continue;
      const key = (data[at]! << 16) | (data[at + 1]! << 8) | data[at + 2]!;
      let index = owner.get(key);
      if (index === undefined) {
        index = nearest(centres, data[at]!, data[at + 1]!, data[at + 2]!);
        owner.set(key, index);
        const c = centres[index]!;
        const distance = (c.r - data[at]!) ** 2 + (c.g - data[at + 1]!) ** 2 + (c.b - data[at + 2]!) ** 2;
        const best = closest[index]!;
        if (distance < best.distance || (distance === best.distance && key < best.key)) { best.key = key; best.distance = distance; }
      }
      counts[index]!++;
    }
  }
  const swatches = centres.flatMap((_, i) => {
    if (counts[i] === 0) return [];
    const { key } = closest[i]!;
    const [r, g, b] = [key >> 16, (key >> 8) & 255, key & 255];
    return [{ hex: hex(r, g, b), r, g, b, share: Math.round((counts[i]! / counted) * 10000) / 100, count: counts[i]! }];
  })
    .sort((a, b) => b.count - a.count || (a.hex < b.hex ? -1 : 1))
    .map(({ count: _count, ...swatch }) => swatch);
  return { swatches, sampled: counted + skipped, transparentShare: Math.round((skipped / (counted + skipped)) * 10000) / 100, exact: exact && colors.length <= count && step === 1 };
}

/**
 * A few k-means passes over the counted colours, starting from the median-cut centres: each centre moves to the
 * weighted mean of the colours nearest it, so a vivid area gets its own centre instead of being averaged with a
 * neighbour. Centres left with no colours are dropped.
 */
function refine(colors: ColorCount[], start: ColorCount[]): ColorCount[] {
  let centres = start;
  for (let pass = 0; pass < 6; pass++) {
    const sums = centres.map(() => [0, 0, 0, 0]);
    for (const c of colors) {
      const sum = sums[nearest(centres, c.r, c.g, c.b)]!;
      sum[0]! += c.r * c.count; sum[1]! += c.g * c.count; sum[2]! += c.b * c.count; sum[3]! += c.count;
    }
    const next = sums.filter((s) => s[3]! > 0).map((s) => ({ r: s[0]! / s[3]!, g: s[1]! / s[3]!, b: s[2]! / s[3]!, count: s[3]! }));
    const moved = next.length !== centres.length || next.some((c, i) => Math.abs(c.r - centres[i]!.r) + Math.abs(c.g - centres[i]!.g) + Math.abs(c.b - centres[i]!.b) > 0.5);
    centres = next;
    if (!moved) break;
  }
  return centres;
}

const EXTRACT_PARAMS = {
  input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image to read colours from.', required: true },
  count: { type: 'number', description: 'Number of colours to return (1-64). Fewer come back when the image has fewer distinct colours.', default: 8 },
} as const satisfies Record<string, Param>;

export const extractText = (swatches: Swatch[]) => swatches.map((s) => `${s.hex}  ${s.share.toFixed(2)}%  rgb(${s.r}, ${s.g}, ${s.b})`).join('\n');

export const colorExtract: Engine = {
  id: 'compose-color-extract',
  params: EXTRACT_PARAMS,
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const found = extract(await load(graphics, args.input), wholeInRange('count', args.count, 1, 64));
    return { text: extractText(found.swatches), data: { colors: found.swatches, exact: found.exact, pixelsSampled: found.sampled, transparentPercent: found.transparentShare } };
  },
};

export const paletteImage: Engine = {
  id: 'compose-palette-image',
  outputsFiles: true,
  params: {
    ...EXTRACT_PARAMS,
    count: { ...EXTRACT_PARAMS.count, default: 6 },
    swatchSize: { type: 'number', description: 'Side of each square swatch in the palette image, in pixels (8-512).', default: 120 },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const size = wholeInRange('swatchSize', args.swatchSize, 8, 512);
    const found = extract(await load(graphics, args.input), wholeInRange('count', args.count, 1, 64));
    const strip = blank(graphics, size * found.swatches.length, size);
    found.swatches.forEach((swatch, i) => {
      strip.context.fillStyle = swatch.hex;
      strip.context.fillRect(i * size, 0, size, size);
    });
    const produced = await produce(graphics, strip, `${stem(args.input.name)}-palette`, 'png');
    const made = result(extractText(found.swatches), [produced], { colors: found.swatches, exact: found.exact });
    return { ...made, text: `${extractText(found.swatches)}\n\nSwatches left to right in ${produced.line}` };
  },
};

// Machado, Oliveira & Fernandes (2009), "A Physiologically-based Model for
// Simulation of Color Vision Deficiency", severity 1.0, applied to linear RGB.
const CVD: Record<string, readonly number[]> = {
  protanopia: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  deuteranopia: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.011820, 0.042940, 0.968881],
  tritanopia: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.303900],
  // No cone-based colour vision: every channel becomes the linear luminance (Rec. 709 weights).
  achromatopsia: [0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722],
};
export const CVD_TYPES = ['protanopia', 'deuteranopia', 'tritanopia', 'achromatopsia'] as const;
/** Plain names and how common each is, for the result line. */
/** Each simulated picture's caption on the web page, in plain words first. */
const CVD_CAPTION: Record<string, string> = {
  protanopia: 'Red-blind (protanopia), about 1% of men', deuteranopia: 'Green-blind (deuteranopia), about 1% of men',
  tritanopia: 'Blue-blind (tritanopia), rare', achromatopsia: 'No colour vision (achromatopsia), very rare',
};
const CVD_PLAIN: Record<string, string> = {
  protanopia: 'red-blind, about 1% of men', deuteranopia: 'green-blind, about 1% of men', tritanopia: 'blue-blind, rare', achromatopsia: 'no colour vision, very rare',
};

const TO_LINEAR = Float64Array.from({ length: 256 }, (_, v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const toSrgb = (linear: number) => {
  const c = Math.min(1, Math.max(0, linear));
  return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255);
};

export function simulate(image: ImageData, type: string): void {
  const m = CVD[type]!;
  const data = image.data;
  let lastKey = -1;
  let out: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    const key = (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
    if (key !== lastKey) {
      const r = TO_LINEAR[data[i]!]!, g = TO_LINEAR[data[i + 1]!]!, b = TO_LINEAR[data[i + 2]!]!;
      out = [toSrgb(m[0]! * r + m[1]! * g + m[2]! * b), toSrgb(m[3]! * r + m[4]! * g + m[5]! * b), toSrgb(m[6]! * r + m[7]! * g + m[8]! * b)];
      lastKey = key;
    }
    data[i] = out[0]; data[i + 1] = out[1]; data[i + 2] = out[2];
  }
}

export const colorBlindness: Engine = {
  id: 'compose-color-blindness',
  outputsFiles: true,
  // Checking a picture means comparing it with how it looks to others.
  display: { original: true },
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image to simulate.', required: true },
    type: { type: 'enum', values: [...CVD_TYPES, 'all'], description: 'Deficiency to simulate: protanopia (no L cones, red-blind), deuteranopia (no M cones, green-blind), tritanopia (no S cones, blue-blind), achromatopsia (no colour, luminance only), or all for one file of each.', default: 'deuteranopia' },
    ...OUTPUT_PARAMS,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const source = await load(graphics, args.input);
    const types = args.type === 'all' ? CVD_TYPES : [args.type as string];
    const format = pickFormat(args.format, args.input);
    const produced: Produced[] = [];
    for (const type of types) {
      const image = getPixels(source);
      simulate(image, type);
      const made = await produce(graphics, fromPixels(graphics, image), `${stem(args.input.name)}-${type}`, format, args.quality);
      produced.push({ ...made, file: { ...made.file, caption: CVD_CAPTION[type] } });
    }
    const plain = types.map((type) => `${CVD_PLAIN[type]} (${type})`);
    const text = plain.length === 1 ? `How the image looks to someone ${plain[0]}.` : `How the image looks to people with: ${plain.join(', ')}. Files are listed in that order.`;
    return result(text, produced, { types });
  },
};

export const compare: Engine = {
  id: 'compose-compare',
  outputsFiles: true,
  // A diff of a few pixels must stay sharp when the preview enlarges it.
  display: { crisp: true },
  params: {
    inputs: { type: 'file', multiple: true, accept: IMAGE_ACCEPT, description: 'Exactly two images of the same pixel size: the reference, then the one to check.', required: true },
    tolerance: { type: 'number', description: 'Largest difference in any of the red, green, blue or alpha channels (0-255) that still counts as the same pixel.', default: 0 },
    highlight: { type: 'string', description: 'Colour that marks differing pixels in the diff image, as hex, rgb() or hsl().', default: '#ff00ff' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const files = args.inputs as FileData[];
    if (files.length !== 2) throw new ToolError(`Give exactly two images to compare (got ${files.length})`);
    const tolerance = numberInRange('tolerance', args.tolerance, 0, 255);
    const mark = rgb(args.highlight, 'highlight');
    const [a, b] = [await load(graphics, files[0]!), await load(graphics, files[1]!)];
    const sizes = { first: { width: a.width, height: a.height }, second: { width: b.width, height: b.height } };
    if (a.width !== b.width || a.height !== b.height) {
      return {
        text: `Different sizes: ${files[0]!.name} is ${a.width}x${a.height}, ${files[1]!.name} is ${b.width}x${b.height}. Pixels were not compared; resize or crop one to match first.`,
        data: { identical: false, sameSize: false, ...sizes },
      };
    }
    const first = getPixels(a);
    const second = getPixels(b);
    const diff = getPixels(a);
    const total = a.width * a.height;
    let differing = 0, maxDelta = 0, sumAbs = 0, sumSquares = 0;
    let minX = a.width, minY = a.height, maxX = -1, maxY = -1;
    for (let p = 0; p < total; p++) {
      const at = p * 4;
      let delta = 0;
      for (let c = 0; c < 4; c++) {
        const d = Math.abs(first.data[at + c]! - second.data[at + c]!);
        if (d > delta) delta = d;
        sumAbs += d;
        sumSquares += d * d;
      }
      if (delta > maxDelta) maxDelta = delta;
      if (delta > tolerance) {
        differing++;
        const x = p % a.width, y = (p - x) / a.width;
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
        diff.data[at] = mark[0]; diff.data[at + 1] = mark[1]; diff.data[at + 2] = mark[2]; diff.data[at + 3] = 255;
      } else {
        // Matching pixels: a pale grey version of the reference, so the highlights stand out.
        const alpha = first.data[at + 3]! / 255;
        const grey = (0.2126 * first.data[at]! + 0.7152 * first.data[at + 1]! + 0.0722 * first.data[at + 2]!) * alpha + 255 * (1 - alpha);
        const pale = Math.round(255 - (255 - grey) * 0.25);
        diff.data[at] = pale; diff.data[at + 1] = pale; diff.data[at + 2] = pale; diff.data[at + 3] = 255;
      }
    }
    const percent = Math.round((differing / total) * 1e6) / 1e4;
    const meanAbsoluteError = Math.round((sumAbs / (total * 4)) * 1e4) / 1e4;
    const rmse = Math.round(Math.sqrt(sumSquares / (total * 4)) * 1e4) / 1e4;
    const stats = { identical: maxDelta === 0, sameSize: true, ...sizes, tolerance, differingPixels: differing, totalPixels: total, differingPercent: percent, maxChannelDifference: maxDelta, meanAbsoluteError, rmse,
      boundingBox: differing ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : null };
    if (differing === 0) {
      const text = maxDelta === 0 ? `Identical: all ${total} pixels match exactly (${a.width}x${a.height}).` : `No pixel differs by more than the tolerance of ${tolerance} (largest channel difference ${maxDelta}, ${a.width}x${a.height}).`;
      return { text, data: stats };
    }
    const produced = await produce(graphics, fromPixels(graphics, diff), `${stem(files[0]!.name)}-diff`, 'png');
    // A plain verdict first; the statistics follow for those who want them.
    const area = (maxX - minX + 1) * (maxY - minY + 1);
    const size = percent < 1 ? 'Small differences' : percent < 20 ? 'Noticeable differences' : 'Large differences';
    const spread = area <= total * 0.25 ? `in one area (${maxX - minX + 1}x${maxY - minY + 1} px)` : 'spread across the picture';
    const made = result([
      `${size}, ${spread}: ${differing} of ${total} pixels differ (${percent}%)${tolerance ? ` beyond tolerance ${tolerance}` : ''}.`,
      `Details: largest channel difference ${maxDelta} of 255; mean absolute error ${meanAbsoluteError}; RMSE ${rmse} (0-255 scale, over red, green, blue and alpha).`,
      `Differences lie within x ${minX}-${maxX}, y ${minY}-${maxY}.`,
      'Diff image (differences highlighted on a pale copy of the first image):',
    ].join('\n'), [produced], stats);
    return made;
  },
};
