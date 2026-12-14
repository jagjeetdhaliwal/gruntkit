// Changing or blurring the background behind people, from a MODNet alpha matte. MODNet is
// trained on portraits: it finds people (and what they hold or wear), not arbitrary objects.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import type { Graphics, Inference, Surface } from '../../platform.ts';
import { IMAGE_ACCEPT, OUTPUT_PARAMS, PNG_OUTPUT_PARAMS, blank, color, drawFit, getPixels, load, numberInRange, pickFormat, produce, result, stem } from '../compose/util.ts';
import { aiPlatform, checkModelSize, modelNote, multipleOf, resizePlane, rgbTensor, scaled } from './pixels.ts';

/**
 * The alpha matte of the people in a picture, 0 (background) to 1 (person), one value per pixel
 * at the picture's own size. The model sees it with its shorter side near `side` pixels.
 */
export async function personMatte(graphics: Graphics, inference: Inference, surface: Surface, side = 512): Promise<Float32Array> {
  const scale = side / Math.min(surface.width, surface.height);
  const width = multipleOf(surface.width * scale, 32);
  const height = multipleOf(surface.height * scale, 32);
  const input = rgbTensor(scaled(graphics, surface, width, height), [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]);
  const { output } = await inference.run('modnet', 'model.onnx', { input });
  if (!output) throw new ToolError('MODNet returned no matte');
  return resizePlane(output.data as Float32Array, output.dims[3]!, output.dims[2]!, surface.width, surface.height);
}

/** Share of the picture that is person (alpha above one half), and the box around it. */
function coverage(matte: Float32Array, width: number) {
  let count = 0, minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let i = 0; i < matte.length; i++) {
    if (matte[i]! < 0.5) continue;
    count++;
    const x = i % width, y = (i - x) / width;
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const percent = Math.round((count / matte.length) * 10000) / 100;
  return { personPercent: percent, personBox: maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } };
}

const noPerson = 'No person was found in this picture. These tools separate people from their background; for a flat-coloured background, try remove-background.';

/** Separable box blur of premultiplied planes, run three times (close to a Gaussian). */
function boxBlur(planes: Float32Array[], width: number, height: number, radius: number): void {
  const r = Math.max(1, Math.round(radius));
  const line = new Float32Array(Math.max(width, height));
  const pass = (plane: Float32Array, length: number, count: number, stride: number, step: number) => {
    for (let k = 0; k < count; k++) {
      const start = k * stride;
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += plane[start + Math.min(Math.max(i, 0), length - 1) * step]!;
      for (let i = 0; i < length; i++) {
        line[i] = sum / (2 * r + 1);
        sum += plane[start + Math.min(i + r + 1, length - 1) * step]! - plane[start + Math.max(i - r, 0) * step]!;
      }
      for (let i = 0; i < length; i++) plane[start + i * step] = line[i]!;
    }
  };
  for (const plane of planes) for (let n = 0; n < 3; n++) { pass(plane, width, height, width, 1); pass(plane, height, width, 1, width); }
}

const matteParam = { type: 'number', description: 'How soft the edge of the person is, 0-10: 0 keeps the model\'s matte as it is; higher values blur the edge by that many pixels (at 1000 pixels across, scaled with the picture).', default: 0 } as const;

function soften(matte: Float32Array, width: number, height: number, feather: number): void {
  if (feather <= 0) return;
  boxBlur([matte], width, height, (feather * Math.max(width, height)) / 1000 / 2);
}

export const changeBackground: Engine = {
  id: 'change-background',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'A photo with one or more people in it.', required: true },
    background: { type: 'string', description: 'The new background colour: a colour name such as navy, hex, rgb() or hsl(), or "transparent" to cut the people out.', default: '#ffffff' },
    backgroundImage: { type: 'file', accept: IMAGE_ACCEPT, description: 'A picture to put behind the people instead of a colour: scaled to cover the photo and centred.' },
    feather: matteParam,
    ...PNG_OUTPUT_PARAMS,
  },
  async run(args, platform) {
    const { graphics, inference } = aiPlatform(platform);
    const source = await load(graphics, args.input as FileData);
    checkModelSize(source);
    const fill = color(String(args.background), 'background');
    const feather = numberInRange('"feather"', args.feather, 0, 10);
    const matte = await personMatte(graphics, inference, source);
    const { width, height } = source;
    soften(matte, width, height, feather);
    const found = coverage(matte, width);
    if (!found.personBox) throw new ToolError(noPerson);
    const person = getPixels(source);
    for (let i = 0; i < matte.length; i++) person.data[i * 4 + 3] = Math.round(person.data[i * 4 + 3]! * Math.min(1, Math.max(0, matte[i]!)));
    const cut = blank(graphics, width, height);
    cut.context.putImageData(person, 0, 0);
    const out = blank(graphics, width, height, args.backgroundImage ? undefined : fill);
    let behind = fill === 'transparent' ? 'transparent' : String(args.background).trim();
    if (args.backgroundImage) {
      const picture = await load(graphics, args.backgroundImage as FileData);
      drawFit(out.context, picture, { x: 0, y: 0, width, height }, 'cover');
      behind = (args.backgroundImage as FileData).name;
    }
    out.context.drawImage(cut.source, 0, 0);
    const format = pickFormat(String(args.format));
    const produced = await produce(graphics, out, `${stem((args.input as FileData).name)}-background`, format, args.quality);
    return result(`Put ${behind} behind the people (${found.personPercent}% of the picture). ${modelNote('MODNet')}`, [produced], { background: behind, ...found });
  },
};

export const blurBackground: Engine = {
  id: 'blur-background',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'A photo with one or more people in it.', required: true },
    blur: { type: 'number', description: 'How strong the blur is, 1-100: the blur radius in pixels for a picture 1000 pixels across, scaled with the picture.', default: 12 },
    feather: matteParam,
    ...OUTPUT_PARAMS,
  },
  async run(args, platform) {
    const { graphics, inference } = aiPlatform(platform);
    const input = args.input as FileData;
    const source = await load(graphics, input);
    checkModelSize(source);
    const strength = numberInRange('"blur"', args.blur, 1, 100);
    const feather = numberInRange('"feather"', args.feather, 0, 10);
    const matte = await personMatte(graphics, inference, source);
    const { width, height } = source;
    soften(matte, width, height, feather);
    const found = coverage(matte, width);
    if (!found.personBox) throw new ToolError(noPerson);
    const image = getPixels(source);
    const { data } = image;
    const size = width * height;
    // Blur the background alone (each pixel weighted by how much background it is), so the
    // people do not bleed a halo into it, then lay the sharp people over it.
    const weight = new Float32Array(size);
    const planes = [new Float32Array(size), new Float32Array(size), new Float32Array(size)];
    for (let i = 0; i < size; i++) {
      const w = 1 - Math.min(1, Math.max(0, matte[i]!));
      weight[i] = w;
      for (let c = 0; c < 3; c++) planes[c]![i] = data[i * 4 + c]! * w;
    }
    const radius = (strength * Math.max(width, height)) / 1000;
    boxBlur([...planes, weight], width, height, radius / 1.7);
    for (let i = 0; i < size; i++) {
      const a = Math.min(1, Math.max(0, matte[i]!));
      for (let c = 0; c < 3; c++) {
        const back = weight[i]! > 1e-4 ? planes[c]![i]! / weight[i]! : data[i * 4 + c]!;
        data[i * 4 + c] = Math.round(data[i * 4 + c]! * a + back * (1 - a));
      }
    }
    const out = blank(graphics, width, height);
    out.context.putImageData(image, 0, 0);
    const produced = await produce(graphics, out, `${stem(input.name)}-blurred`, pickFormat(String(args.format), input), args.quality);
    return result(`Blurred the background behind the people (${found.personPercent}% of the picture) with a ${Math.round(radius * 10) / 10}-pixel radius. ${modelNote('MODNet')}`, [produced], { blurRadius: Math.round(radius * 10) / 10, ...found });
  },
};
