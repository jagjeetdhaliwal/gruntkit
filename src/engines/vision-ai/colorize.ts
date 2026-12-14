// Colouring black-and-white photos with DDColor. The model sees a 512 x 512 grey copy and
// predicts the two colour channels (a and b of CIELAB); they are scaled up and joined to the
// photo's own lightness at full size, so no detail moves: only colour is added.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { IMAGE_ACCEPT, OUTPUT_PARAMS, getPixels, load, numberInRange, pickFormat, produce, result, stem } from '../compose/util.ts';
import { aiPlatform, checkModelSize, modelNote, resizePlane, scaled, working } from './pixels.ts';

const SIZE = 512;
const WHITE = [0.95047, 1, 1.08883] as const;

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
const fInverse = (t: number) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27));

/** sRGB (0-1) to CIELAB, D65. */
export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)];
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / WHITE[0];
  const y = (0.2126729 * lr + 0.7151522 * lg + 0.0721750 * lb) / WHITE[1];
  const z = (0.0193339 * lr + 0.1191920 * lg + 0.9503041 * lb) / WHITE[2];
  const [fx, fy, fz] = [f(x), f(y), f(z)];
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** CIELAB (D65) to sRGB, each 0-1 (clipped). */
export function labToRgb(l: number, a: number, b: number): [number, number, number] {
  const fy = (l + 16) / 116;
  const x = fInverse(fy + a / 500) * WHITE[0];
  const y = fInverse(fy) * WHITE[1];
  const z = fInverse(fy - b / 200) * WHITE[2];
  const lr = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const lg = -0.9692660 * x + 1.8760108 * y + 0.0415560 * z;
  const lb = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;
  return [lr, lg, lb].map((v) => Math.min(1, Math.max(0, toGamma(Math.min(1, Math.max(0, v)))))) as [number, number, number];
}

/** The result in words, from the average colourfulness (CIELAB chroma) added: under 5 is hard to see at all. */
function colourNews(meanChroma: number, strength: number): string {
  if (strength === 0) return 'No colour was added: the strength is 0.';
  if (meanChroma < 5) {
    const tip = strength < 2 ? 'try strength 200, or a crop around the face or main subject' : 'try a crop around the face or main subject';
    return `The model found little colour to add to this photo, so the result looks almost the same; ${tip}.`;
  }
  const amount = meanChroma < 12 ? 'faint' : meanChroma < 25 ? 'moderate' : 'strong';
  return `Added colour (${amount}). The colours are the model's guess, not a record of the real ones.`;
}

export const colorizeOldPhoto: Engine = {
  id: 'colorize-old-photo',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'A black-and-white or faded photo. A colour photo works too: its colours are replaced.', required: true },
    strength: { type: 'number', description: 'How strong the added colour is, 0-200 percent of what the model predicts.', default: 100 },
    ...OUTPUT_PARAMS,
  },
  async run(args, platform) {
    const { graphics, inference } = aiPlatform(platform);
    const input = args.input as FileData;
    const source = await load(graphics, input);
    checkModelSize(source);
    const strength = numberInRange('"strength"', args.strength, 0, 200) / 100;
    const small = getPixels(scaled(graphics, source, SIZE, SIZE));
    const plane = SIZE * SIZE;
    const grey = new Float32Array(3 * plane);
    for (let i = 0; i < plane; i++) {
      const [l] = rgbToLab(small.data[i * 4]! / 255, small.data[i * 4 + 1]! / 255, small.data[i * 4 + 2]! / 255);
      const [r, g, b] = labToRgb(l, 0, 0);
      grey[i] = r; grey[plane + i] = g; grey[2 * plane + i] = b;
    }
    working('Colouring the photo…');
    const { ab } = await inference.run('ddcolor', 'model.onnx', { gray_rgb: { type: 'float32', data: grey, dims: [1, 3, SIZE, SIZE] } });
    if (!ab) throw new ToolError('DDColor returned no colours');
    const { width, height } = source;
    const data = ab.data as Float32Array;
    const a = resizePlane(data.subarray(0, plane), SIZE, SIZE, width, height);
    const b = resizePlane(data.subarray(plane, 2 * plane), SIZE, SIZE, width, height);
    const photo = getPixels(source);
    let chroma = 0;
    for (let i = 0; i < width * height; i++) {
      const p = photo.data;
      const [l] = rgbToLab(p[i * 4]! / 255, p[i * 4 + 1]! / 255, p[i * 4 + 2]! / 255);
      const [r, g, bl] = labToRgb(l, a[i]! * strength, b[i]! * strength);
      p[i * 4] = Math.round(r * 255); p[i * 4 + 1] = Math.round(g * 255); p[i * 4 + 2] = Math.round(bl * 255);
      chroma += Math.hypot(a[i]! * strength, b[i]! * strength);
    }
    const out = graphics.create(width, height);
    out.context.putImageData(photo, 0, 0);
    const produced = await produce(graphics, out, `${stem(input.name)}-colour`, pickFormat(String(args.format), input), args.quality);
    const meanChroma = Math.round((chroma / (width * height)) * 10) / 10;
    return result(`${colourNews(meanChroma, strength)} ${modelNote('DDColor')}`, [produced], { meanChroma });
  },
};
