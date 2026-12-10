// The photo editor's edit stack: a plain description of the edits and the
// code that applies it to pixels. Nothing here touches the page, so it runs
// in a Worker (photo-worker.ts) or, where that fails, in the page itself.
//
// The pixel work is done by the same engines the batch image tools use
// (image-rotate, image-crop, image-resize, image-effects and the filters
// engine), run unchanged, so an edit made here and the matching tool agree.
// They are handed a Graphics whose "decoded file" is the surface in hand and
// whose "encoder" keeps the surface instead of writing a file.
import type { Graphics, Surface } from '../../../src/platform.ts';
import type { Args, Engine, FileData } from '../../../src/registry.ts';
import { filters } from '../../../src/engines/compose/edit.ts';
import { effectChain } from '../../../src/engines/images/effects.ts';
import { rasterOf, surfaceOf } from '../../../src/engines/images/io.ts';
import { mapPixels } from '../../../src/engines/images/pixels.ts';
import { imageCrop, imageResize, imageRotate } from '../../../src/engines/images/transform.ts';
import { encodeSurface } from '../encode.ts';

export interface Rect { x: number; y: number; width: number; height: number }

export interface EditState {
  /** Quarter turns clockwise, 0-3. */
  turns: number;
  /** Mirror left to right, after turning. */
  mirror: boolean;
  /** Degrees clockwise, applied after turning and mirroring. The canvas grows to hold the whole picture. */
  straighten: number;
  /** Rectangle kept, in pixels of the turned and straightened full-size picture. */
  crop: Rect | null;
  /** Final size in pixels. */
  resize: { width: number; height: number } | null;
  /** Stops: every channel is multiplied by 2^exposure. */
  exposure: number;
  /** -100 (cool) to 100 (warm): red is multiplied by 1 + t/1000 and blue by 1 - t/1000. */
  temperature: number;
  brightness: number;
  contrast: number;
  saturation: number;
  preset: string;
  vignette: number;
  /** Gaussian sigma in pixels of the final picture. */
  blur: number;
  sharpen: number;
}

export const NEUTRAL: EditState = {
  turns: 0, mirror: false, straighten: 0, crop: null, resize: null,
  exposure: 0, temperature: 0, brightness: 0, contrast: 0, saturation: 0, preset: 'none', vignette: 0, blur: 0, sharpen: 0,
};

/** The looks of the filters engine, "none" first. */
export const PRESETS: readonly string[] = filters.params.filter!.values!;

export function createSurface(width: number, height: number): Surface {
  const canvas = new OffscreenCanvas(width, height);
  return { width, height, context: canvas.getContext('2d', { willReadFrequently: true })!, source: canvas };
}

const STAND_IN: FileData = { name: 'photo.png', type: 'image/png', bytes: new Uint8Array(1) };
const NO_BYTES = new Uint8Array(0);

/** Run a batch engine on a surface and get the surface it would have encoded. */
async function through(engine: Engine, surface: Surface, args: Args): Promise<Surface> {
  let out = surface;
  const graphics: Graphics = {
    create: createSurface,
    decode: async () => surface,
    encode: async (result) => { out = result; return NO_BYTES; },
  };
  await engine.run({ input: STAND_IN, format: 'png', quality: 90, background: '#ffffff', ...args }, { graphics });
  return out;
}

/** Size after turning and straightening. The second step is the size image-rotate gives a turned picture. */
export function geometrySize(width: number, height: number, state: Pick<EditState, 'turns' | 'straighten'>): { width: number; height: number } {
  const [w, h] = state.turns % 2 === 1 ? [height, width] : [width, height];
  if (state.straighten === 0) return { width: w, height: h };
  const radians = (((state.straighten % 360) + 360) % 360) * Math.PI / 180;
  const [cos, sin] = [Math.abs(Math.cos(radians)), Math.abs(Math.sin(radians))];
  return { width: Math.ceil(w * cos + h * sin - 1e-9), height: Math.ceil(w * sin + h * cos - 1e-9) };
}

const clampRect = (rect: Rect, width: number, height: number): Rect => {
  const x = Math.min(Math.max(0, Math.round(rect.x)), width - 1);
  const y = Math.min(Math.max(0, Math.round(rect.y)), height - 1);
  return { x, y, width: Math.min(Math.max(1, Math.round(rect.width)), width - x), height: Math.min(Math.max(1, Math.round(rect.height)), height - y) };
};

/** The size the exported picture will have. */
export function outputSize(width: number, height: number, state: EditState): { width: number; height: number } {
  if (state.resize) return state.resize;
  const size = geometrySize(width, height, state);
  if (!state.crop) return size;
  const crop = clampRect(state.crop, size.width, size.height);
  return { width: crop.width, height: crop.height };
}

/** The largest upright rectangle with no empty corner inside a w x h picture turned by `degrees`, placed in the enlarged canvas. */
export function insideRotated(width: number, height: number, degrees: number): Rect {
  const canvas = geometrySize(width, height, { turns: 0, straighten: degrees });
  const radians = Math.abs(degrees) * Math.PI / 180;
  const [sin, cos] = [Math.abs(Math.sin(radians)), Math.abs(Math.cos(radians))];
  const [long, short] = width >= height ? [width, height] : [height, width];
  let w: number;
  let h: number;
  if (short <= 2 * sin * cos * long || Math.abs(sin - cos) < 1e-10) {
    // Two corners touch the long sides.
    const half = short / 2;
    [w, h] = width >= height ? [half / sin, half / cos] : [half / cos, half / sin];
  } else {
    const cos2 = cos * cos - sin * sin;
    [w, h] = [(width * cos - height * sin) / cos2, (height * cos - width * sin) / cos2];
  }
  // One pixel is given up on each side so no blended edge pixel is kept.
  const rect = { width: Math.max(1, Math.floor(w) - 2), height: Math.max(1, Math.floor(h) - 2), x: 0, y: 0 };
  rect.x = Math.max(0, Math.round((canvas.width - rect.width) / 2));
  rect.y = Math.max(0, Math.round((canvas.height - rect.height) / 2));
  return clampRect(rect, canvas.width, canvas.height);
}

export interface RenderOptions {
  /** Size of the full picture, which `crop` and `resize` are measured in. */
  fullWidth: number;
  fullHeight: number;
  /** Show the whole turned picture: leave out the crop and the resize (used while the crop is being drawn). */
  uncropped?: boolean;
  progress?(label: string, step: number, total: number): void;
}

/**
 * Apply an edit stack to `source`, which is the full picture or a smaller copy
 * of it. On a smaller copy, lengths given in pixels (the crop, the blur) are
 * scaled to match; sharpening is a 3 x 3 kernel and is only approximate there.
 * Returns the picture after the geometry steps and after everything.
 */
export async function render(source: Surface, state: EditState, options: RenderOptions): Promise<{ before: Surface; after: Surface }> {
  const steps: [label: string, run: (surface: Surface) => Promise<Surface> | Surface][] = [];
  const full = geometrySize(options.fullWidth, options.fullHeight, state);
  const crop = !options.uncropped && state.crop ? clampRect(state.crop, full.width, full.height) : null;
  const resize = options.uncropped ? null : state.resize;
  /** Pixels of this render per pixel of the final picture; set once the geometry is done. */
  let scale = 1;

  if (state.turns % 4 !== 0 || state.mirror) {
    steps.push(['rotate', (s) => through(imageRotate, s, { angle: (state.turns % 4) * 90, flip: state.mirror ? 'horizontal' : 'none' })]);
  }
  if (state.straighten !== 0) steps.push(['straighten', (s) => through(imageRotate, s, { angle: state.straighten, flip: 'none' })]);
  if (crop) {
    steps.push(['crop', (s) => {
      const rect = clampRect({ x: crop.x * s.width / full.width, y: crop.y * s.height / full.height, width: crop.width * s.width / full.width, height: crop.height * s.height / full.height }, s.width, s.height);
      if (rect.width === s.width && rect.height === s.height) return s;
      return through(imageCrop, s, { ...rect, ratio: '', gravity: 'center' });
    }]);
  }
  steps.push(['size', (s) => {
    // How much smaller than the full picture this render is (1 when exporting).
    const shrink = s.width / (crop?.width ?? full.width);
    if (!resize) { scale = shrink; return s; }
    // A preview never needs more pixels than it already has, nor more than the final picture.
    const factor = shrink >= 1 ? 1 : Math.min(1, s.width / resize.width, s.height / resize.height);
    const width = Math.max(1, Math.round(resize.width * factor));
    const height = Math.max(1, Math.round(resize.height * factor));
    scale = width / resize.width;
    if (width === s.width && height === s.height) return s;
    return through(imageResize, s, { width, height, fit: 'stretch', upscale: true });
  }]);
  const geometrySteps = steps.length;

  if (state.exposure !== 0) {
    steps.push(['exposure', (s) => through(filters, s, { filter: 'none', brightness: Math.min(400, 100 * 2 ** state.exposure), contrast: 100, saturation: 100, blur: 0 })]);
  }
  if (state.temperature !== 0) {
    steps.push(['temperature', (s) => {
      // At +100 and -100 this is exactly the "warm" and "cool" looks of the filters engine.
      const t = state.temperature / 1000;
      const raster = rasterOf(s);
      mapPixels(raster, (r, g, b) => [r * (1 + t), g, b * (1 - t)]);
      return surfaceOf({ create: createSurface } as Graphics, raster);
    }]);
  }
  const tone = [
    state.brightness !== 0 || state.contrast !== 0 ? `brightness-contrast brightness=${state.brightness} contrast=${state.contrast}` : '',
    state.saturation !== 0 ? `hue-saturation saturation=${state.saturation}` : '',
  ].filter(Boolean);
  if (tone.length > 0) steps.push(['brightness, contrast and saturation', (s) => through(effectChain, s, { effects: tone.join('; ') })]);
  if (state.preset !== 'none') {
    steps.push([`${state.preset} preset`, (s) => through(filters, s, { filter: state.preset, brightness: 100, contrast: 100, saturation: 100, blur: 0 })]);
  }
  if (state.vignette !== 0) steps.push(['vignette', (s) => through(effectChain, s, { effects: `vignette amount=${state.vignette}` })]);
  if (state.blur !== 0) {
    steps.push(['blur', (s) => {
      const sigma = Math.min(100, state.blur * scale);
      return sigma < 0.1 ? s : through(effectChain, s, { effects: `blur radius=${sigma}` });
    }]);
  }
  if (state.sharpen !== 0) steps.push(['sharpen', (s) => through(effectChain, s, { effects: `sharpen amount=${state.sharpen}` })]);

  let surface = source;
  let before = source;
  for (const [index, [label, run]] of steps.entries()) {
    options.progress?.(label, index + 1, steps.length);
    surface = await run(surface);
    if (index === geometrySteps - 1) before = surface;
  }
  return { before, after: surface };
}

// ------------------------------------------------------------------ the host

export type Request =
  | { type: 'load'; bitmap: ImageBitmap; previewSide: number }
  | { type: 'render'; id: number; state: EditState; uncropped: boolean }
  | { type: 'export'; id: number; state: EditState; format: 'png' | 'jpeg' | 'webp' | 'avif'; quality: number };

export type Reply =
  | { type: 'loaded'; width: number; height: number }
  | { type: 'rendered'; id: number; before: ImageBitmap; after: ImageBitmap; ms: number }
  | { type: 'progress'; id: number; label: string; step: number; total: number }
  | { type: 'exported'; id: number; blob: Blob; width: number; height: number; ms: number }
  | { type: 'error'; id: number; message: string };

/** Holds the opened picture and answers requests. `send` delivers a reply (and transfers what it lists). */
export function createPhotoHost(send: (reply: Reply, transfer: Transferable[]) => void): (request: Request) => Promise<void> {
  let full: Surface | null = null;
  let small: Surface | null = null;
  // Turning and cropping the preview is repeated for every slider movement, so the last result is kept.
  let kept: { key: string; before: Surface } | null = null;

  return async (request) => {
    const id = request.type === 'load' ? 0 : request.id;
    try {
      if (request.type === 'load') {
        const { bitmap, previewSide } = request;
        full = createSurface(bitmap.width, bitmap.height);
        full.context.drawImage(bitmap, 0, 0);
        bitmap.close();
        const factor = Math.min(1, previewSide / Math.max(full.width, full.height));
        small = full;
        if (factor < 1) {
          small = createSurface(Math.max(1, Math.round(full.width * factor)), Math.max(1, Math.round(full.height * factor)));
          small.context.imageSmoothingEnabled = true;
          small.context.imageSmoothingQuality = 'high';
          small.context.drawImage(full.source, 0, 0, small.width, small.height);
        }
        kept = null;
        send({ type: 'loaded', width: full.width, height: full.height }, []);
        return;
      }
      if (!full || !small) throw new Error('No picture is open');
      const started = performance.now();
      const size = { fullWidth: full.width, fullHeight: full.height };
      if (request.type === 'render') {
        const { state, uncropped } = request;
        const geometry: EditState = { ...NEUTRAL, turns: state.turns, mirror: state.mirror, straighten: state.straighten, crop: state.crop, resize: state.resize };
        const key = JSON.stringify([geometry, uncropped]);
        if (kept?.key !== key) kept = { key, before: (await render(small, geometry, { ...size, uncropped })).after };
        // The colour steps start from the kept geometry: with no crop or resize left in the state they measure against the kept picture's own final size.
        const final = uncropped ? geometrySize(full.width, full.height, state) : outputSize(full.width, full.height, state);
        const colour: EditState = { ...state, turns: 0, mirror: false, straighten: 0, crop: null, resize: null };
        const { after } = await render(kept.before, colour, { fullWidth: final.width, fullHeight: final.height });
        const [beforeBitmap, afterBitmap] = await Promise.all([createImageBitmap(kept.before.source as OffscreenCanvas), createImageBitmap(after.source as OffscreenCanvas)]);
        send({ type: 'rendered', id, before: beforeBitmap, after: afterBitmap, ms: performance.now() - started }, [beforeBitmap, afterBitmap]);
        return;
      }
      const { after } = await render(full, request.state, { ...size, progress: (label, step, total) => send({ type: 'progress', id, label, step, total }, []) });
      let target = after;
      if (request.format === 'jpeg') {
        // JPEG has no transparency: the picture goes over white, as in the batch tools.
        target = createSurface(after.width, after.height);
        target.context.fillStyle = '#ffffff';
        target.context.fillRect(0, 0, after.width, after.height);
        target.context.drawImage(after.source, 0, 0);
      }
      // The site's one image writer: the canvas encoder, or libwebp/libavif in WebAssembly where the canvas cannot write the format.
      const bytes = await encodeSurface(target, request.format, request.quality / 100);
      const blob = new Blob([bytes as BlobPart], { type: `image/${request.format}` });
      send({ type: 'exported', id, blob, width: after.width, height: after.height, ms: performance.now() - started }, []);
    } catch (error) {
      send({ type: 'error', id, message: error instanceof Error ? error.message : String(error) }, []);
    }
  };
}
