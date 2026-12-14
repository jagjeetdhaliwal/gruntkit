// Shared plumbing for the image tools: decode with EXIF orientation applied
// explicitly, encode with a background for formats without alpha, and build
// engines that turn one input file (or a batch) into one output file each.
import { MAX_SURFACE_PIXELS, need, type Graphics, type ImageFormat, type Surface } from '../../platform.ts';
import { ToolError, type Args, type Engine, type FileData, type Param } from '../../registry.ts';
import { namedColor } from '../design/named.ts';
import { parseColor } from '../design/util.ts';
import { inspect, jpegOrientation, KIND_LABEL, pngOrientation, sniff, type Kind } from './formats.ts';
import { reorient, type Raster } from './pixels.ts';
import { decodeExactPng } from './exact-png.ts';
import { carriedExif, withExif } from './exif-edit.ts';
import { checkImageBytes } from '../image-safety.ts';

export const FORMATS = ['png', 'jpeg', 'webp', 'avif'] as const;
const EXTENSION: Record<ImageFormat, string> = { png: 'png', jpeg: 'jpg', webp: 'webp', avif: 'avif' };
const MIME: Record<ImageFormat, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' };
export const FORMAT_LABEL: Record<ImageFormat, string> = { png: 'PNG', jpeg: 'JPEG', webp: 'WebP', avif: 'AVIF' };

export interface Loaded {
  file: FileData;
  kind: Kind;
  /** Upright pixels: EXIF orientation has been applied. */
  surface: Surface;
  /** The EXIF orientation that was applied (1 when none). */
  orientation: number;
}

export function checkSize(width: number, height: number, what = 'The result'): void {
  if (!(width >= 1 && height >= 1)) throw new ToolError(`${what} would be empty (${width} x ${height})`);
  if (width * height > MAX_SURFACE_PIXELS) throw new ToolError(`${what} would be ${width} x ${height}, over the ${MAX_SURFACE_PIXELS / 1e6} megapixel limit`);
}

/**
 * The exact pixels behind a surface. A canvas keeps colour premultiplied by alpha in 8 bits, so a
 * semi-transparent pixel put on it reads back slightly changed, and a transparent one loses its
 * colour. For surfaces made from a raster (surfaceOf, and PNGs decoded by loadImage) the raster
 * is kept with what the canvas showed for it; a pixel the canvas still shows unchanged is read
 * from the raster, and one drawn over since is read from the canvas. Fully transparent pixels
 * read as 0, 0, 0, 0, as before.
 */
const exactPixels = new WeakMap<Surface, { exact: Uint8ClampedArray; seen: Uint8ClampedArray }>();

function remember(surface: Surface, exact: Uint8ClampedArray): void {
  const seen = surface.context.getImageData(0, 0, surface.width, surface.height).data;
  if (seen.length !== exact.length) return;
  let same = true;
  for (let i = 0; i < seen.length; i++) if (seen[i] !== exact[i]) { same = false; break; }
  if (!same) exactPixels.set(surface, { exact: exact.slice(), seen });
}

/** The surface's pixels, and whether any came from its exact raster rather than the canvas. */
function pixelsOf(surface: Surface): { raster: Raster; exact: boolean; image: ImageData } {
  const image = surface.context.getImageData(0, 0, surface.width, surface.height);
  const raster = { data: image.data, width: image.width, height: image.height };
  const kept = exactPixels.get(surface);
  let exact = false;
  if (kept && kept.exact.length === image.data.length) {
    const d = image.data, { seen, exact: e } = kept;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] !== seen[i] || d[i + 1] !== seen[i + 1] || d[i + 2] !== seen[i + 2] || d[i + 3] !== seen[i + 3]) continue;
      // A fully transparent pixel has no colour: it stays 0, 0, 0, 0 as the canvas gives it.
      if (e[i + 3] === 0) continue;
      if (d[i] !== e[i] || d[i + 1] !== e[i + 1] || d[i + 2] !== e[i + 2] || d[i + 3] !== e[i + 3]) {
        d[i] = e[i]!; d[i + 1] = e[i + 1]!; d[i + 2] = e[i + 2]!; d[i + 3] = e[i + 3]!;
        exact = true;
      }
    }
  }
  return { raster, exact, image };
}

export const rasterOf = (surface: Surface): Raster => pixelsOf(surface).raster;
/** The surface's pixels as ImageData, exact where the canvas would have rounded them (see rasterOf). */
export const imageDataOf = (surface: Surface): ImageData => pixelsOf(surface).image;

export function surfaceOf(graphics: Graphics, raster: Raster): Surface {
  checkSize(raster.width, raster.height);
  const surface = graphics.create(raster.width, raster.height);
  const image = surface.context.createImageData(raster.width, raster.height);
  image.data.set(raster.data);
  surface.context.putImageData(image, 0, 0);
  remember(surface, raster.data);
  return surface;
}

/**
 * Decode an image file. For JPEG and PNG (eXIf) the EXIF orientation tag is read
 * here, hidden from the decoder and applied by moving pixels, so the result is
 * upright and identical on every platform, whether or not its decoder honours the tag.
 */
export async function loadImage(file: FileData, graphics: Graphics): Promise<Loaded> {
  if (file.bytes.length === 0) throw new ToolError(`${file.name} is empty`);
  // A header that claims too many pixels is refused here, by name, before the decoder's general "cannot be read" below.
  checkImageBytes(file.bytes, file.name);
  const kind = sniff(file.bytes);
  const oriented = kind === 'jpeg' ? jpegOrientation(file.bytes) : kind === 'png' ? pngOrientation(file.bytes) : undefined;
  let surface: Surface;
  // PNGs with partial transparency are read here, exactly; a canvas would round their colours.
  const exact = kind === 'png' ? decodeExactPng(oriented?.neutral ?? file.bytes) : undefined;
  try {
    surface = exact ? surfaceOf(graphics, exact) : await graphics.decode(oriented?.neutral ?? file.bytes);
  } catch (error) {
    if (!(error instanceof ToolError)) throw error;
    // iPhone photos: say which tool reads them, rather than leave the person stuck.
    if (kind === 'heic') throw new ToolError(`${file.name}: HEIC photos cannot be read by this tool here; turn it into a JPEG or PNG first with HEIC to PNG (heic-to-png), then use that file`);
    throw new ToolError(`${file.name}: cannot be read as an image here (${kind === 'unknown' ? 'the format was not recognised' : `${KIND_LABEL[kind]} is not decodable on this platform, or the file is damaged`})`);
  }
  checkSize(surface.width, surface.height, file.name);
  if (oriented) surface = surfaceOf(graphics, reorient(rasterOf(surface), oriented.orientation));
  return { file, kind, surface, orientation: oriented?.orientation ?? 1 };
}

/** An opaque CSS colour string from a colour parameter. */
export function opaqueColor(text: string, label = 'background'): string {
  const { r, g, b } = parseColor(withName(text), label);
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}

/** A colour parameter as 0-255 integers. */
export function rgba(text: string, label = 'colour'): [number, number, number, number] {
  const { r, g, b, a } = parseColor(withName(text), label);
  return [Math.round(r), Math.round(g), Math.round(b), Math.round(a * 255)];
}

/** A CSS colour name ("navy", "white") as its hex value, so colour parameters accept names; other text unchanged. */
export const withName = (text: string): string => namedColor(text)?.hex ?? text;

/** Encode a surface. JPEG has no alpha, so the image is first drawn over `background`. */
export async function encode(graphics: Graphics, surface: Surface, format: ImageFormat, quality: number, background: string): Promise<Uint8Array> {
  if (!(quality >= 1 && quality <= 100)) throw new ToolError('"quality" must be between 1 and 100');
  let target = surface;
  if (format === 'png') {
    // Write the exact pixels when the canvas would have changed some (see rasterOf).
    const { raster, exact } = pixelsOf(surface);
    // Loaded here, not at the top: animation.ts imports the compose helpers, which import this module.
    if (exact) return (await import('./animation.ts')).encodePng(raster);
  }
  if (format === 'jpeg') {
    target = graphics.create(surface.width, surface.height);
    target.context.fillStyle = opaqueColor(background);
    target.context.fillRect(0, 0, surface.width, surface.height);
    target.context.drawImage(surface.source, 0, 0);
  }
  return graphics.encode(target, format, quality / 100);
}

/** Draw `source` scaled into a new surface of the given size, optionally taking only a source rectangle. */
export function resample(graphics: Graphics, source: Surface, width: number, height: number, crop?: { x: number; y: number; width: number; height: number }): Surface {
  checkSize(width, height);
  const out = graphics.create(width, height);
  out.context.imageSmoothingEnabled = true;
  out.context.imageSmoothingQuality = 'high';
  const from = crop ?? { x: 0, y: 0, width: source.width, height: source.height };
  out.context.drawImage(source.source, from.x, from.y, from.width, from.height, 0, 0, width, height);
  return out;
}

function hasTransparency(surface: Surface): boolean {
  const { data } = surface.context.getImageData(0, 0, surface.width, surface.height);
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return true;
  return false;
}

/** A file size as people read it: bytes below 1 kB, then kB or MB (1 kB = 1000 bytes, as the page's download row). */
export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} byte${bytes === 1 ? '' : 's'}`;
  return bytes < 1e6 ? `${(bytes / 1000).toFixed(1)} kB` : `${(bytes / 1e6).toFixed(1)} MB`;
}

/** The output format for a "same" request: the input's own format when it can be written, else PNG. */
export const sameFormat = (kind: Kind): ImageFormat => (kind === 'png' || kind === 'jpeg' || kind === 'webp' || kind === 'avif' ? kind : 'png');

export function outputName(input: string, suffix: string, format: ImageFormat): string {
  const base = input.replace(/^.*[\\/]/, '');
  const dot = base.lastIndexOf('.');
  const stem = (dot > 0 ? base.slice(0, dot) : base) || 'image';
  const name = `${stem}${suffix ? `-${suffix}` : ''}.${EXTENSION[format]}`;
  return name === base ? `${stem}-converted.${EXTENSION[format]}` : name;
}

export function wholeNumber(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new ToolError(`"${name}" must be a whole number from ${min} to ${max}`);
  return value;
}

export function inRange(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== 'number' || !(value >= min && value <= max)) throw new ToolError(`"${name}" must be a number from ${min} to ${max}`);
  return value;
}

export interface Step {
  surface: Surface;
  /** Sentences added to the output line. */
  notes?: string[];
  /** Extra fields for `data`. */
  data?: Record<string, unknown>;
  /** The pixels were left as they were: in the input's own format the input file is handed back, not re-encoded. */
  unchanged?: boolean;
}

export interface Produced {
  format: ImageFormat; bytes: number; width: number; height: number; keptOriginal?: boolean;
  /** The format asked for, when the original was kept in its own format instead. */
  requested?: ImageFormat;
}

export interface ImageEngineSpec {
  id: string;
  params: Record<string, Param>;
  /** Added to the output file name: photo.jpg -> photo-<suffix>.jpg. */
  suffix: string;
  /** Take several files in `inputs` instead of one in `input`. */
  multiple?: boolean;
  /** The result needs an alpha channel: JPEG is not offered and PNG is the default. */
  alpha?: boolean;
  /** Replaces the standard `format` parameter. */
  format?: Param;
  defaultQuality?: number;
  /**
   * When the re-encoded file is no smaller than the input and nothing else changed (same format and pixel size,
   * no EXIF turn), hand back the input file unchanged: a compressor should never return a bigger copy.
   */
  keepSmallerOriginal?: boolean;
  /** Write a PNG with no transparency as RGB, without the alpha channel nobody needs (a format converter). */
  opaquePng?: boolean;
  /** Copy the input's EXIF (date taken, camera, GPS) into a JPEG or PNG result, with Orientation reset to 1. */
  keepExif?: boolean;
  run(image: Loaded, args: Args, graphics: Graphics): Step | Promise<Step>;
  /** Notes that depend on the encoded result. */
  after?(image: Loaded, produced: Produced, args: Args): { notes?: string[]; data?: Record<string, unknown> };
}

const fileParam = (multiple: boolean): Record<string, Param> => (multiple
  ? { inputs: { type: 'file', multiple: true, required: true, accept: ['image/*'], description: 'Image files to process; each one produces one output file' } }
  : { input: { type: 'file', required: true, accept: ['image/*'], description: 'Image file (PNG, JPEG, WebP, AVIF, GIF first frame, BMP)' } });

/** Build an engine that decodes each input, runs `spec.run` on it and encodes the result. */
export function imageEngine(spec: ImageEngineSpec): Engine {
  const format: Param = spec.format ?? (spec.alpha
    ? { type: 'enum', values: ['png', 'webp', 'avif'], default: 'png', description: 'Output format; JPEG is not offered because it cannot hold transparency' }
    : { type: 'enum', values: ['same', ...FORMATS], default: 'same', description: 'Output format; "same" keeps PNG, JPEG, WebP or AVIF and writes any other input as PNG' });
  const params: Record<string, Param> = {
    ...fileParam(spec.multiple === true),
    ...spec.params,
    format,
    quality: { type: 'number', default: spec.defaultQuality ?? 90, description: `Encoder quality 1-100 for ${spec.alpha ? '' : 'JPEG, '}WebP and AVIF; ignored for PNG, which is lossless` },
    ...(spec.alpha ? {} : { background: { type: 'string', default: '#ffffff', description: 'Colour placed behind transparent pixels when the output is JPEG, which has no alpha channel' } }),
  };

  const one = async (file: FileData, args: Args, graphics: Graphics) => {
    const image = await loadImage(file, graphics);
    const source = { name: file.name, format: image.kind, width: image.surface.width, height: image.surface.height, bytes: file.bytes.length };
    const step = await spec.run(image, args, graphics);
    let outFormat: ImageFormat = args.format === 'same' ? sameFormat(image.kind) : args.format;
    const requested = outFormat;
    let bytes = await encode(graphics, step.surface, outFormat, args.quality, args.background ?? '#ffffff');
    if (spec.opaquePng && outFormat === 'png' && !step.unchanged && !hasTransparency(step.surface)) bytes = (await import('./animation.ts')).encodeOpaquePng(rasterOf(step.surface));
    const sameShape = image.orientation === 1 && step.surface.width === source.width && step.surface.height === source.height;
    // A compressor hands back the original when the re-encode is no smaller; in another format (a small PNG made
    // into a bigger WebP) only when asked to with keepOriginal, as someone who chose JPEG may need a JPEG.
    const noSmaller = spec.keepSmallerOriginal === true && bytes.length >= file.bytes.length && sameFormat(image.kind) === image.kind;
    const keptOriginal = sameShape && (outFormat === image.kind ? step.unchanged === true || noSmaller : noSmaller && args.keepOriginal === true);
    if (keptOriginal) { bytes = file.bytes; outFormat = image.kind as ImageFormat; }
    let exifNote: string | undefined;
    if (spec.keepExif && !keptOriginal) {
      const exif = carriedExif(file);
      if (exif && (outFormat === 'jpeg' || outFormat === 'png')) {
        bytes = withExif({ name: file.name, type: MIME[outFormat], bytes }, exif);
        exifNote = 'The photo\'s EXIF details (date taken, camera and any location) were kept';
      } else if (exif) exifNote = `${FORMAT_LABEL[outFormat]} output carries no EXIF here, so the date taken and camera details were left out; choose JPEG or PNG to keep them`;
    }
    const produced: Produced = { format: outFormat, bytes: bytes.length, width: step.surface.width, height: step.surface.height, ...(keptOriginal ? { keptOriginal } : {}), ...(outFormat !== requested ? { requested } : {}) };
    const after = spec.after?.(image, produced, args) ?? {};
    const name = outputName(file.name, spec.suffix, outFormat);
    const notes = [
      ...(image.orientation !== 1 ? [`EXIF orientation ${image.orientation} was applied to the pixels`] : []),
      ...(image.kind === 'gif' && inspect(file.bytes).details.animated === true ? ['The GIF is animated; only its first frame was used'] : []),
      ...(outFormat === 'jpeg' && image.kind !== 'jpeg' && hasTransparency(step.surface) ? [`Transparent pixels were filled with ${args.background}`] : []),
      ...(step.notes ?? []),
      ...(after.notes ?? []),
      ...(exifNote ? [exifNote] : []),
    ];
    const line = `${name}: ${produced.width} x ${produced.height} ${FORMAT_LABEL[outFormat]}, ${sizeText(bytes.length)}`
      + ` (from ${file.name}: ${source.width} x ${source.height} ${KIND_LABEL[image.kind]}, ${sizeText(source.bytes)})`
      + (notes.length > 0 ? `. ${notes.join('. ')}.` : '');
    return {
      line,
      file: { name, type: MIME[outFormat], bytes } satisfies FileData,
      data: { name, ...produced, source, ...step.data, ...after.data },
    };
  };

  return {
    id: spec.id,
    outputsFiles: true,
    params,
    async run(args, platform) {
      const graphics = need(platform, 'graphics');
      if (!spec.multiple) {
        const result = await one(args.input, args, graphics);
        return { text: result.line, data: result.data, files: [result.file] };
      }
      const results = [];
      // One unreadable file skips that file, not the whole batch; if none can be read, the first refusal is given.
      const skipped: { name: string; reason: string }[] = [];
      let firstError: unknown;
      for (const file of args.inputs as FileData[]) {
        try {
          results.push(await one(file, args, graphics));
        } catch (error) {
          if (!(error instanceof ToolError)) throw error;
          firstError ??= error;
          skipped.push({ name: file.name, reason: error.message });
        }
      }
      if (results.length === 0) throw firstError;
      const inputBytes = results.reduce((sum, result) => sum + result.data.source.bytes, 0);
      const outputBytes = results.reduce((sum, result) => sum + result.data.bytes, 0);
      return {
        text: [
          `Total: ${results.length} file${results.length === 1 ? '' : 's'}, ${sizeText(inputBytes)} -> ${sizeText(outputBytes)}${skipped.length ? `; ${skipped.length} skipped` : ''}`,
          ...results.map((result) => result.line),
          ...skipped.map((item) => (item.reason.startsWith(item.name) ? `Skipped ${item.reason}` : `Skipped ${item.name}: ${item.reason}`)),
        ].join('\n'),
        data: { count: results.length, inputBytes, outputBytes, files: results.map((result) => result.data), ...(skipped.length ? { skipped } : {}) },
        files: results.map((result) => result.file),
      };
    },
  };
}
