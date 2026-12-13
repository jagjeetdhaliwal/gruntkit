// Colour filters and adjustments, the batch form of a photo editor's filter panel.
import { ToolError, type Engine } from '../../registry.ts';
import { need } from '../../platform.ts';
import { IMAGE_ACCEPT, OUTPUT_PARAMS, boxBlur, fromPixels, getPixels, load, numberInRange, pickFormat, produce, result, stem } from './util.ts';

const FILTERS = ['none', 'grayscale', 'sepia', 'invert', 'warm', 'cool', 'vintage', 'noir'] as const;
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function applyLook(look: string, r: number, g: number, b: number): [number, number, number] {
  switch (look) {
    case 'grayscale': { const l = luma(r, g, b); return [l, l, l]; }
    case 'sepia': return [0.393 * r + 0.769 * g + 0.189 * b, 0.349 * r + 0.686 * g + 0.168 * b, 0.272 * r + 0.534 * g + 0.131 * b];
    case 'invert': return [255 - r, 255 - g, 255 - b];
    case 'warm': return [r * 1.1, g, b * 0.9];
    case 'cool': return [r * 0.9, g, b * 1.1];
    case 'vintage': {
      const [sr, sg, sb] = applyLook('sepia', r, g, b);
      return [((r + sr) / 2 - 127.5) * 0.9 + 127.5, ((g + sg) / 2 - 127.5) * 0.9 + 127.5, ((b + sb) / 2 - 127.5) * 0.9 + 127.5];
    }
    case 'noir': { const l = (luma(r, g, b) - 127.5) * 1.3 + 127.5; return [l, l, l]; }
    default: return [r, g, b];
  }
}

export const filters: Engine = {
  id: 'compose-filters',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image to filter.', required: true },
    filter: {
      type: 'enum', values: FILTERS, default: 'none',
      description: 'Look applied first, on 0-255 sRGB values. grayscale: 0.2126R + 0.7152G + 0.0722B. sepia: the CSS sepia matrix. invert: 255 - value. warm: red x1.1, blue x0.9. cool: red x0.9, blue x1.1. vintage: half sepia, then contrast 90%. noir: grayscale, then contrast 130%.',
    },
    brightness: { type: 'number', description: 'Brightness in percent (0-400); each channel is multiplied by brightness/100. 100 leaves it unchanged.', default: 100 },
    contrast: { type: 'number', description: 'Contrast in percent (0-400): value = (value - 127.5) x contrast/100 + 127.5. 100 leaves it unchanged.', default: 100 },
    saturation: { type: 'number', description: 'Saturation in percent (0-400): value = luma + (value - luma) x saturation/100. 0 is grey, 100 unchanged.', default: 100 },
    blur: { type: 'number', description: 'Blur radius in pixels (0-200), applied last as three box blurs, which is close to a Gaussian; 1 or more is rounded to whole pixels, below 1 blurs by part of a pixel. 0 is off.', default: 0 },
    ...OUTPUT_PARAMS,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const brightness = numberInRange('brightness', args.brightness, 0, 400) / 100;
    const contrast = numberInRange('contrast', args.contrast, 0, 400) / 100;
    const saturation = numberInRange('saturation', args.saturation, 0, 400) / 100;
    const blur = numberInRange('blur', args.blur, 0, 200);
    if (args.filter === 'none' && brightness === 1 && contrast === 1 && saturation === 1 && blur === 0) {
      throw new ToolError('Nothing to do: choose a filter or change brightness, contrast, saturation or blur');
    }
    const source = await load(graphics, args.input);
    const image = getPixels(source);
    const data = image.data;
    for (let i = 0; i < data.length; i += 4) {
      let [r, g, b] = applyLook(args.filter, data[i]!, data[i + 1]!, data[i + 2]!);
      r *= brightness; g *= brightness; b *= brightness;
      r = (r - 127.5) * contrast + 127.5; g = (g - 127.5) * contrast + 127.5; b = (b - 127.5) * contrast + 127.5;
      if (saturation !== 1) {
        // Clamp first so saturation works from displayable values.
        r = Math.min(255, Math.max(0, r)); g = Math.min(255, Math.max(0, g)); b = Math.min(255, Math.max(0, b));
        const l = luma(r, g, b);
        r = l + (r - l) * saturation; g = l + (g - l) * saturation; b = l + (b - l) * saturation;
      }
      data[i] = Math.round(r); data[i + 1] = Math.round(g); data[i + 2] = Math.round(b);
    }
    if (blur > 0) boxBlur(image, { x: 0, y: 0, width: image.width, height: image.height }, blur);
    const steps = [args.filter !== 'none' ? args.filter : '', brightness !== 1 ? `brightness ${args.brightness}%` : '', contrast !== 1 ? `contrast ${args.contrast}%` : '',
      saturation !== 1 ? `saturation ${args.saturation}%` : '', blur > 0 ? `blur ${blur < 1 ? blur : Math.round(blur)}px` : ''].filter(Boolean);
    const produced = await produce(graphics, fromPixels(graphics, image), `${stem(args.input.name)}-filtered`, pickFormat(args.format, args.input), args.quality);
    return result(`Applied ${steps.join(', ')}`, [produced], { applied: steps });
  },
};
