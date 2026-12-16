// Geometry: resize, rotate, flip, crop, border, rounded corners, circle crop,
// plus format conversion and compression (which are a decode and a re-encode).
import type { Graphics, Surface } from '../../platform.ts';
import { ToolError, type Args, type Engine, type FileData } from '../../registry.ts';
import { checkSize, FORMAT_LABEL, FORMATS, imageEngine, inRange, rasterOf, resample, rgba, surfaceOf, wholeNumber, type ImageEngineSpec, type Step } from './io.ts';
import { circleCoverage, cropRaster, newRaster, reorient } from './pixels.ts';

const both = (spec: ImageEngineSpec, batchId: string): { single: Engine; batch: Engine } => ({
  single: imageEngine(spec),
  batch: imageEngine({ ...spec, id: batchId, multiple: true }),
});

// --------------------------------------------------------------------- resize

export interface ResizePlan { width: number; height: number; crop?: { x: number; y: number; width: number; height: number }; limited: boolean }

/** Work out the output size (and, for "cover", the source rectangle) of a resize. */
export function planResize(sourceWidth: number, sourceHeight: number, args: { width?: number; height?: number; percent?: number; fit: string; upscale: boolean }): ResizePlan {
  const { width, height, percent, fit, upscale } = args;
  const size = (value: number) => Math.max(1, Math.round(value));
  if (percent !== undefined) {
    if (width !== undefined || height !== undefined) throw new ToolError('Give either "percent" or "width"/"height", not both');
    if (!(percent > 0)) throw new ToolError('"percent" must be greater than 0');
    if (percent > 100 && !upscale) throw new ToolError('"percent" above 100 enlarges the image; set "upscale" to true to allow that');
    return { width: size((sourceWidth * percent) / 100), height: size((sourceHeight * percent) / 100), limited: false };
  }
  if (width === undefined && height === undefined) throw new ToolError('Give a target "width", "height", both, or "percent"');
  for (const [name, value] of [['width', width], ['height', height]] as const) {
    if (value !== undefined && !(Number.isInteger(value) && value >= 1)) throw new ToolError(`"${name}" must be a whole number of pixels, 1 or more`);
  }
  if (width === undefined || height === undefined) {
    let scale = width !== undefined ? width / sourceWidth : height! / sourceHeight;
    const limited = scale > 1 && !upscale;
    if (limited) scale = 1;
    return { width: size(sourceWidth * scale), height: size(sourceHeight * scale), limited };
  }
  if (fit === 'contain') {
    let scale = Math.min(width / sourceWidth, height / sourceHeight);
    const limited = scale > 1 && !upscale;
    if (limited) scale = 1;
    return { width: size(sourceWidth * scale), height: size(sourceHeight * scale), limited };
  }
  // cover and stretch give exactly width x height, shrunk in proportion when that would enlarge.
  const scale = Math.max(width / sourceWidth, height / sourceHeight);
  const limited = scale > 1 && !upscale;
  const [outWidth, outHeight] = limited ? [size(width / scale), size(height / scale)] : [width, height];
  if (fit === 'stretch') return { width: outWidth, height: outHeight, limited };
  const used = limited ? 1 : scale;
  const crop = { width: Math.min(sourceWidth, outWidth / used), height: Math.min(sourceHeight, outHeight / used), x: 0, y: 0 };
  crop.x = (sourceWidth - crop.width) / 2;
  crop.y = (sourceHeight - crop.height) / 2;
  return { width: outWidth, height: outHeight, crop, limited };
}

const resizeEngines = both({
  id: 'image-resize',
  suffix: 'resized',
  params: {
    width: { type: 'number', description: 'Target width in pixels; with no height, the height follows the aspect ratio' },
    height: { type: 'number', description: 'Target height in pixels; with no width, the width follows the aspect ratio' },
    percent: { type: 'number', description: 'Scale by this percentage instead of giving width or height (50 halves both sides)' },
    fit: { type: 'enum', values: ['contain', 'cover', 'stretch'], default: 'contain', description: 'When both width and height are given: contain fits inside the box keeping the aspect ratio, cover fills the box and crops the overflow from the centre, stretch ignores the aspect ratio', valueLabels: { contain: 'Contain (fit inside, keep the shape)', cover: 'Cover (fill, crop the edges)', stretch: 'Stretch (ignore the shape)' } },
    upscale: { type: 'boolean', default: false, description: 'Allow enlarging; when false an image is never made larger than its source' },
  },
  run(image, args, graphics) {
    const plan = planResize(image.surface.width, image.surface.height, args as Parameters<typeof planResize>[2]);
    const same = plan.width === image.surface.width && plan.height === image.surface.height && !plan.crop;
    return {
      surface: same ? image.surface : resample(graphics, image.surface, plan.width, plan.height, plan.crop),
      notes: plan.limited ? ['Not enlarged beyond the source size (set upscale to allow it)'] : [],
      data: { limitedBySource: plan.limited },
    };
  },
}, 'batch-resize');
export const imageResize = resizeEngines.single;
export const batchResize = resizeEngines.batch;

// -------------------------------------------------------- convert / compress

const convertEngines = both({
  id: 'image-convert',
  suffix: '',
  format: { type: 'enum', values: FORMATS, required: true, description: 'Output format: png (lossless), jpeg (no transparency), webp or avif' },
  params: {},
  opaquePng: true,
  // A PNG asked for as PNG is handed back as it was: re-encoding lossless pixels gains nothing and often grows the file.
  run: (image, args) => ({ surface: image.surface, unchanged: image.kind === 'png' && args.format === 'png' }),
  after(image, produced) {
    if (produced.keptOriginal) return { notes: ['The file is already a PNG, so it is returned as it was'] };
    const change = Math.round((produced.bytes / image.file.bytes.length - 1) * 100);
    return { notes: [change === 0 ? 'About the same size as the original' : `${Math.abs(change)}% ${change < 0 ? 'smaller' : 'larger'} than the original`] };
  },
}, 'batch-convert');
export const imageConvert = convertEngines.single;
export const batchConvert = convertEngines.batch;

const compressEngines = both({
  id: 'image-compress',
  suffix: 'compressed',
  defaultQuality: 80,
  keepSmallerOriginal: true,
  params: {
    maxSide: { type: 'number', default: 0, description: 'Shrink so the longer side is at most this many pixels, keeping the aspect ratio; 0 keeps the size. Never enlarges' },
    keepOriginal: { type: 'boolean', default: false, description: 'When the result in the chosen format comes out no smaller than the input (and was not resized), return the input file unchanged in its own format. A file in the chosen format is always returned unchanged when re-encoding cannot shrink it' },
  },
  run(image, args, graphics) {
    const maxSide = wholeNumber(args.maxSide, 'maxSide', 0, 100000);
    const { width, height } = image.surface;
    const longer = Math.max(width, height);
    if (maxSide === 0 || longer <= maxSide) return { surface: image.surface };
    const scale = maxSide / longer;
    return { surface: resample(graphics, image.surface, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))) };
  },
  after(image, produced) {
    const before = image.file.bytes.length;
    const savedBytes = before - produced.bytes;
    const savedPercent = Number(((savedBytes / before) * 100).toFixed(1));
    if (produced.keptOriginal) {
      const notes = produced.requested
        ? [`As ${FORMAT_LABEL[produced.requested]} it came out no smaller than the original, so the original ${FORMAT_LABEL[produced.format]} is returned unchanged (already optimised); try a lower quality or maxSide to shrink it`]
        : ['Already as small as this re-encode can make it, so the original file is returned unchanged; try WebP, a lower quality or maxSide to shrink it'];
      return { notes, data: { savedBytes: 0, savedPercent: 0, smaller: false, keptOriginal: true } };
    }
    const notes = [savedBytes > 0 ? `${savedPercent}% smaller` : savedBytes === 0 ? 'Same size as the original' : `${-savedPercent}% LARGER than the original; keep the original instead`];
    if (produced.format === 'png') notes.push('PNG output is a lossless re-encode: quality has no effect and the file may not shrink unless it was also resized');
    return { notes, data: { savedBytes, savedPercent, smaller: savedBytes > 0 } };
  },
}, 'batch-compress');
export const imageCompress = compressEngines.single;
export const batchCompress = compressEngines.batch;

// -------------------------------------------------------------- rotate / flip

const FLIP_OP: Record<string, number> = { none: 1, horizontal: 2, vertical: 4, both: 3 };

function flipSurface(graphics: Graphics, surface: Surface, flip: string): Surface {
  return flip === 'none' ? surface : surfaceOf(graphics, reorient(rasterOf(surface), FLIP_OP[flip]!));
}

function rotateSurface(graphics: Graphics, surface: Surface, angle: number): Surface {
  const turn = ((angle % 360) + 360) % 360;
  if (turn === 0) return surface;
  if (turn === 90 || turn === 180 || turn === 270) return surfaceOf(graphics, reorient(rasterOf(surface), turn === 90 ? 6 : turn === 180 ? 3 : 8));
  const radians = (turn * Math.PI) / 180;
  const [cos, sin] = [Math.abs(Math.cos(radians)), Math.abs(Math.sin(radians))];
  const width = Math.ceil(surface.width * cos + surface.height * sin - 1e-9);
  const height = Math.ceil(surface.width * sin + surface.height * cos - 1e-9);
  checkSize(width, height);
  const out = graphics.create(width, height);
  const context = out.context;
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.translate(width / 2, height / 2);
  context.rotate(radians);
  context.drawImage(surface.source, -surface.width / 2, -surface.height / 2);
  return out;
}

const rotateEngines = both({
  id: 'image-rotate',
  suffix: 'rotated',
  params: {
    angle: { type: 'number', default: 90, description: 'Degrees clockwise (negative turns anticlockwise). Multiples of 90 move pixels exactly; other angles are resampled onto a canvas enlarged to hold the whole picture, with transparent corners' },
    flip: { type: 'enum', values: ['none', 'horizontal', 'vertical', 'both'], default: 'none', description: 'Mirror after rotating: horizontal swaps left and right, vertical swaps top and bottom' },
  },
  run(image, args, graphics) {
    if (!Number.isFinite(args.angle)) throw new ToolError('"angle" must be a number of degrees');
    return { surface: flipSurface(graphics, rotateSurface(graphics, image.surface, args.angle), args.flip) };
  },
}, 'batch-rotate');
export const imageRotate = rotateEngines.single;
export const batchRotate = rotateEngines.batch;

export const imageFlip = imageEngine({
  id: 'image-flip',
  suffix: 'flipped',
  params: {
    direction: { type: 'enum', values: ['horizontal', 'vertical', 'both'], default: 'horizontal', description: 'horizontal mirrors left to right, vertical mirrors top to bottom, both is a 180 degree turn' },
  },
  run: (image, args, graphics) => ({ surface: flipSurface(graphics, image.surface, args.direction) }),
});

// ----------------------------------------------------------------------- crop

const GRAVITY = ['center', 'top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;

export function parseRatio(text: string): number {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(?:[:/x]\s*(\d+(?:\.\d+)?))?\s*$/.exec(text);
  const ratio = match ? Number(match[1]) / (match[2] === undefined ? 1 : Number(match[2])) : NaN;
  if (!(ratio > 0) || !Number.isFinite(ratio)) throw new ToolError(`Cannot read ratio "${text}"; use a form like 16:9, 4:3, 1:1 or 1.5 (width divided by height)`);
  return ratio;
}

/** The crop rectangle for a request, in source pixels. */
export function planCrop(sourceWidth: number, sourceHeight: number, args: Args): { x: number; y: number; width: number; height: number } {
  const given = (['x', 'y', 'width', 'height'] as const).filter((key) => args[key] !== undefined);
  if (args.ratio) {
    if (given.length > 0) throw new ToolError('Give either "ratio" (with "gravity") or a rectangle ("x", "y", "width", "height"), not both');
    const ratio = parseRatio(args.ratio);
    // The largest rectangle of that ratio that fits inside the image.
    const wide = sourceWidth / sourceHeight > ratio;
    const width = wide ? Math.max(1, Math.min(sourceWidth, Math.round(sourceHeight * ratio))) : sourceWidth;
    const height = wide ? sourceHeight : Math.max(1, Math.min(sourceHeight, Math.round(sourceWidth / ratio)));
    const gravity: string = args.gravity;
    const x = gravity.includes('left') ? 0 : gravity.includes('right') ? sourceWidth - width : Math.floor((sourceWidth - width) / 2);
    const y = gravity.includes('top') ? 0 : gravity.includes('bottom') ? sourceHeight - height : Math.floor((sourceHeight - height) / 2);
    return { x, y, width, height };
  }
  if (args.width === undefined || args.height === undefined) throw new ToolError('Give a "ratio" such as 16:9, or a rectangle with "width" and "height" (and optionally "x" and "y")');
  const x = args.x ?? 0;
  const y = args.y ?? 0;
  for (const [name, value, min] of [['x', x, 0], ['y', y, 0], ['width', args.width, 1], ['height', args.height, 1]] as const) {
    if (!Number.isInteger(value) || value < min) throw new ToolError(`"${name}" must be a whole number of pixels, ${min} or more`);
  }
  if (x + args.width > sourceWidth || y + args.height > sourceHeight) {
    throw new ToolError(`The crop rectangle (${x}, ${y}, ${args.width} x ${args.height}) does not fit inside the ${sourceWidth} x ${sourceHeight} image`);
  }
  return { x, y, width: args.width, height: args.height };
}

const cropEngines = both({
  id: 'image-crop',
  suffix: 'cropped',
  params: {
    ratio: { type: 'string', default: '', description: 'Crop to this aspect ratio (width:height, for example 16:9, 1:1, 4:5): the largest such rectangle that fits is kept' },
    gravity: { type: 'enum', values: GRAVITY, default: 'center', description: 'Which part of the image a ratio crop keeps' },
    x: { type: 'number', description: 'Left edge of an exact crop rectangle, in pixels (default 0)' },
    y: { type: 'number', description: 'Top edge of an exact crop rectangle, in pixels (default 0)' },
    width: { type: 'number', description: 'Width of an exact crop rectangle, in pixels' },
    height: { type: 'number', description: 'Height of an exact crop rectangle, in pixels' },
  },
  run(image, args, graphics) {
    const rect = planCrop(image.surface.width, image.surface.height, args);
    const whole = rect.width === image.surface.width && rect.height === image.surface.height;
    return {
      surface: whole ? image.surface : surfaceOf(graphics, cropRaster(rasterOf(image.surface), rect.x, rect.y, rect.width, rect.height)),
      data: { crop: rect },
      notes: [`Kept the rectangle at (${rect.x}, ${rect.y})`],
    };
  },
}, 'batch-crop');
export const imageCrop = cropEngines.single;
export const batchCrop = cropEngines.batch;

// ------------------------------------------------- border / rounded / circle

export const imageBorder = imageEngine({
  id: 'image-border',
  suffix: 'border',
  params: {
    size: { type: 'number', default: 20, description: 'Border thickness in pixels, added on every side (the canvas grows by twice this in each direction)' },
    color: { type: 'string', default: '#000000', description: 'Border colour as hex, rgb() or hsl(); an alpha value is kept in formats that have transparency' },
  },
  run(image, args, graphics): Step {
    const size = wholeNumber(args.size, 'size', 1, 5000);
    const [r, g, b, a] = rgba(args.color, 'color');
    const source = rasterOf(image.surface);
    checkSize(source.width + 2 * size, source.height + 2 * size);
    const out = newRaster(source.width + 2 * size, source.height + 2 * size);
    const fill = new Uint32Array(out.data.buffer);
    fill.fill(new Uint32Array(Uint8Array.from([r, g, b, a]).buffer)[0]!);
    for (let y = 0; y < source.height; y++) {
      out.data.set(source.data.subarray(y * source.width * 4, (y + 1) * source.width * 4), ((y + size) * out.width + size) * 4);
    }
    return { surface: surfaceOf(graphics, out), data: { border: size } };
  },
});

/** A transparent PNG of a photo is many times its JPEG: say so and point to WebP, which keeps the transparency. */
const photoSizeNote = (image: { kind: string; file: FileData }, produced: { format: string; bytes: number }) => (
  image.kind === 'jpeg' && produced.format === 'png' && produced.bytes > image.file.bytes.length * 2
    ? { notes: [`The PNG is ${(produced.bytes / image.file.bytes.length).toFixed(1)} times the size of the JPEG; choose WebP for a much smaller file that keeps the transparent corners`] }
    : {});

export const roundedCorners = imageEngine({
  id: 'image-rounded-corners',
  suffix: 'rounded',
  alpha: true,
  after: photoSizeNote,
  params: {
    radius: { type: 'number', default: 40, description: 'Corner radius in pixels; values above half the shorter side are reduced to it' },
  },
  run(image, args, graphics): Step {
    const raster = rasterOf(image.surface);
    const { data, width, height } = raster;
    const radius = Math.min(inRange(args.radius, 'radius', 0, 1e6), width / 2, height / 2);
    const reach = Math.ceil(radius);
    for (let y = 0; y < height; y++) {
      const top = y < reach;
      if (!top && y < height - reach) continue;
      for (let x = 0; x < width; x++) {
        const left = x < reach;
        if (!left && x < width - reach) continue;
        const cx = left ? radius : width - radius;
        const cy = top ? radius : height - radius;
        // Only the quadrant of the pixel grid beyond the corner circle's centre is rounded.
        const coverage = cornerCoverage(x, y, cx, cy, radius, left, top);
        const at = (y * width + x) * 4 + 3;
        data[at] = Math.round(data[at]! * coverage);
      }
    }
    return { surface: surfaceOf(graphics, raster), data: { radius } };
  },
});

/** Share of a pixel's 4x4 sample points that are kept by a rounded corner. */
function cornerCoverage(x: number, y: number, cx: number, cy: number, radius: number, left: boolean, top: boolean): number {
  const limit = radius * radius;
  let inside = 0;
  for (let j = 0; j < 4; j++) {
    const sy = y + (j + 0.5) / 4;
    for (let i = 0; i < 4; i++) {
      const sx = x + (i + 0.5) / 4;
      // Samples on the inner side of the corner centre belong to the straight edges and are always kept.
      const outsideX = left ? sx < cx : sx > cx;
      const outsideY = top ? sy < cy : sy > cy;
      if (!outsideX || !outsideY || (sx - cx) * (sx - cx) + (sy - cy) * (sy - cy) <= limit) inside++;
    }
  }
  return inside / 16;
}

export const circleCrop = imageEngine({
  id: 'image-circle-crop',
  suffix: 'circle',
  alpha: true,
  after: photoSizeNote,
  params: {},
  run(image, _args, graphics): Step {
    const source = rasterOf(image.surface);
    const side = Math.min(source.width, source.height);
    const raster = cropRaster(source, Math.floor((source.width - side) / 2), Math.floor((source.height - side) / 2), side, side);
    const { data } = raster;
    const centre = side / 2;
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        const at = (y * side + x) * 4 + 3;
        data[at] = Math.round(data[at]! * circleCoverage(x, y, centre, centre, centre));
      }
    }
    return { surface: surfaceOf(graphics, raster), data: { diameter: side } };
  },
});
