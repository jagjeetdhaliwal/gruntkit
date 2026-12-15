// Decoders for image formats no canvas reads, on top of the WebAssembly libraries in
// `platform.libraries`: HEIC (libheif), JPEG XL (libjxl), JPEG 2000 (OpenJPEG), and
// camera raw, OpenEXR and GIMP XCF (ImageMagick, with LibRaw and OpenEXR inside it).
// Every decoder returns 8-bit RGBA pixels, rows top to bottom.
import type { IMagickImage } from '@imagemagick/magick-wasm';
import { need, type Pixels, type Platform } from '../../platform.ts';
import { ToolError } from '../../errors.ts';
import { checkSize } from '../images/io.ts';
import { KIND_LABEL, sniff } from '../images/formats.ts';

const bad = (name: string, what: string, why?: string): ToolError => new ToolError(`${name} cannot be read as ${what}${why ? `: ${why}` : ' (it is damaged or not that format)'}`);

/** The common image format a file plainly is (JPEG, PNG, ...), for saying so instead of "damaged". TIFF is left out: raw files are TIFF inside. */
function plainImage(bytes: Uint8Array): string | undefined {
  const kind = sniff(bytes);
  return kind === 'unknown' || kind === 'tiff' ? undefined : KIND_LABEL[kind];
}

// ------------------------------------------------------------------ HEIC

export interface HeicImage extends Pixels {
  primary: boolean;
  alpha: boolean;
}

/** Every top-level image in a HEIC or HEIF file, decoded, with rotation and mirroring applied. */
export async function decodeHeic(bytes: Uint8Array, name: string, platform: Platform, which: 'primary' | 'all'): Promise<{ images: HeicImage[]; count: number }> {
  const heif = await need(platform, 'libraries').heif();
  // libheif-js reports failures on the console and returns no images; keep that off the console.
  const log = console.log;
  let handles: ReturnType<InstanceType<typeof heif.HeifDecoder>['decode']>;
  try {
    console.log = () => {};
    handles = new heif.HeifDecoder().decode(bytes);
  } finally {
    console.log = log;
  }
  if (!handles.length) {
    const other = plainImage(bytes);
    throw other && other !== 'HEIC' && other !== 'AVIF' ? new ToolError(`${name} is a ${other} image, not HEIC; it opens in most programs already`) : bad(name, 'HEIC or HEIF');
  }
  const chosen = which === 'all' ? handles : [handles.find((handle) => handle.is_primary()) ?? handles[0]!];
  const images: HeicImage[] = [];
  for (const handle of chosen) {
    const width = handle.get_width();
    const height = handle.get_height();
    checkSize(width, height, name);
    const data = new Uint8ClampedArray(width * height * 4);
    const done = await new Promise<unknown>((resolve) => handle.display({ data, width, height }, resolve));
    if (!done) throw bad(name, 'HEIC or HEIF', 'an image in it could not be decoded (it may use a codec other than HEVC)');
    images.push({ width, height, data, primary: handle.is_primary(), alpha: handle.has_alpha_channel() });
  }
  return { images, count: handles.length };
}

// ------------------------------------------------------------------ JPEG XL

export const isJxl = (bytes: Uint8Array): boolean =>
  (bytes[0] === 0xff && bytes[1] === 0x0a) || [0, 0, 0, 0x0c, 0x4a, 0x58, 0x4c, 0x20].every((value, i) => bytes[i] === value);

export async function decodeJxl(bytes: Uint8Array, name: string, platform: Platform): Promise<Pixels> {
  if (!isJxl(bytes)) throw bad(name, 'JPEG XL', 'it does not start with a JPEG XL signature');
  const decoder = await need(platform, 'libraries').jxlDecoder();
  let result: ReturnType<typeof decoder.decode>;
  try {
    result = decoder.decode(bytes);
  } catch {
    result = null;
  }
  if (!result) throw bad(name, 'JPEG XL');
  return { width: result.width, height: result.height, data: result.data };
}

/** True when a JPEG XL container holds a `jbrd` box: the data to rebuild the JPEG it was packed from. */
export function hasJpegReconstruction(bytes: Uint8Array): boolean {
  if (bytes[0] === 0xff && bytes[1] === 0x0a) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while (at + 8 <= bytes.length) {
    let size = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (type === 'jbrd') return true;
    if (size === 1) {
      if (at + 16 > bytes.length) break;
      size = Number(view.getBigUint64(at + 8));
    } else if (size === 0) break;
    if (size < 8) break;
    at += size;
  }
  return false;
}

/**
 * The most pixels the bundled encoder can take at an effort. Its WebAssembly memory stops at 2 GB;
 * measured with @jsquash/jxl 1.3.0: efforts 1-7 need about 95 bytes a pixel and failed
 * near 23 million pixels, efforts 8 and 9 failed at 8 million.
 */
export const jxlPixelLimit = (effort: number): number => (effort >= 8 ? 6_000_000 : 20_000_000);

/** `quality` 1-100; `lossless` keeps every pixel (quality is then ignored). `effort` 1-9 trades time for size. */
export async function encodeJxl(pixels: Pixels, options: { quality: number; lossless: boolean; effort: number }, platform: Platform): Promise<Uint8Array> {
  const limit = jxlPixelLimit(options.effort);
  const megapixels = (n: number) => Math.round(n / 1e5) / 10;
  if (pixels.width * pixels.height > limit) {
    const lower = options.effort >= 8 && pixels.width * pixels.height <= jxlPixelLimit(7) ? ' Use effort 7 or lower, or make it smaller first.' : ' Make it smaller first with Resize Image.';
    throw new ToolError(`This ${pixels.width} x ${pixels.height} image is ${megapixels(pixels.width * pixels.height)} megapixels; the JPEG XL encoder here runs out of memory above ${megapixels(limit)} megapixels at effort ${options.effort}.${lower}`);
  }
  const encoder = await need(platform, 'libraries').jxlEncoder();
  const data = pixels.data instanceof Uint8ClampedArray ? pixels.data : new Uint8ClampedArray(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength);
  // The options @jsquash/jxl passes by default, with ours on top.
  const settings = { effort: options.effort, quality: options.lossless ? 100 : options.quality, progressive: false, epf: -1, lossyPalette: false, decodingSpeedTier: 0, photonNoiseIso: 0, lossyModular: false, lossless: options.lossless };
  let out: Uint8Array | null;
  try {
    out = await encoder.encode(data, pixels.width, pixels.height, settings);
  } catch (error) {
    if (error instanceof ToolError) throw error; // cancelled, or the encoder could not be loaded
    out = null;
  }
  if (!out) throw new ToolError(`The JPEG XL encoder could not write this ${pixels.width} x ${pixels.height} image (most likely it ran out of memory); try a lower effort or a smaller image`);
  return out.slice();
}

// ------------------------------------------------------------------ JPEG 2000

export interface Jpeg2000Info {
  container: 'jp2' | 'j2k';
  components: number;
  bitsPerSample: number;
  signed: boolean;
}

const JP2_SIGNATURE = [0, 0, 0, 0x0c, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a];

export function jpeg2000Container(bytes: Uint8Array): 'jp2' | 'j2k' | undefined {
  if (JP2_SIGNATURE.every((value, i) => bytes[i] === value)) return 'jp2';
  if (bytes[0] === 0xff && bytes[1] === 0x4f && bytes[2] === 0xff && bytes[3] === 0x51) return 'j2k';
  return undefined;
}

/** A JP2 file's contiguous codestream (the jp2c box), or the bytes themselves for a bare codestream. */
function codestream(bytes: Uint8Array): Uint8Array {
  if (jpeg2000Container(bytes) === 'j2k') return bytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while (at + 8 <= bytes.length) {
    let size = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    let head = 8;
    if (size === 1) {
      if (at + 16 > bytes.length) break;
      size = Number(view.getBigUint64(at + 8));
      head = 16;
    } else if (size === 0) size = bytes.length - at;
    if (size < head || at + size > bytes.length) break;
    if (type === 'jp2c') return bytes.subarray(at + head, at + size);
    at += size;
  }
  return new Uint8Array(0);
}

/** Decode JPEG 2000 with ImageMagick; components, bits and sign come from the codestream's SIZ marker. */
async function jpeg2000ByMagick(bytes: Uint8Array, stream: Uint8Array, container: Jpeg2000Info['container'], name: string, platform: Platform): Promise<Pixels & { info: Jpeg2000Info }> {
  const siz = stream[2] === 0xff && stream[3] === 0x51 && stream.length > 42 ? { components: (stream[40]! << 8) | stream[41]!, bits: (stream[42]! & 0x7f) + 1, signed: (stream[42]! & 0x80) !== 0 } : undefined;
  if (!siz || siz.components < 1 || siz.components > 4) throw bad(name, 'JPEG 2000', siz ? `${siz.components} components are not supported (1 to 4 are)` : undefined);
  const magick = await need(platform, 'libraries').magick();
  const settings = new magick.MagickReadSettings();
  settings.format = container === 'j2k' ? magick.MagickFormat.J2k : magick.MagickFormat.Jp2;
  try {
    const pixels = magick.ImageMagick.read(bytes, settings, (image) => pixelsOf(magick, image));
    return { ...pixels, info: { container, components: siz.components, bitsPerSample: siz.bits, signed: siz.signed } };
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw bad(name, 'JPEG 2000');
  }
}

export async function decodeJpeg2000(bytes: Uint8Array, name: string, platform: Platform): Promise<Pixels & { info: Jpeg2000Info }> {
  const container = jpeg2000Container(bytes);
  if (!container) throw bad(name, 'JPEG 2000', 'it starts with neither a JP2 signature nor a codestream marker');
  const stream = codestream(bytes);
  if (!stream.length) throw bad(name, 'JPEG 2000', 'the JP2 file has no codestream box');
  const lib = await need(platform, 'libraries').openjpeg();
  const decoder = new lib.J2KDecoder();
  try {
    decoder.getEncodedBuffer(stream.length).set(stream);
    try {
      decoder.decode();
    } catch {
      // This OpenJPEG build refuses some valid files (four components with a channel definition, as
      // Pillow writes RGBA); ImageMagick's own OpenJPEG reads them.
      return await jpeg2000ByMagick(bytes, stream, container, name, platform);
    }
    const frame = decoder.getFrameInfo();
    const { width, height, componentCount: components, bitsPerSample: bits, isSigned: signed } = frame;
    checkSize(width, height, name);
    if (components < 1 || components > 4) throw bad(name, 'JPEG 2000', `${components} components are not supported (1 to 4 are)`);
    const raw = decoder.getDecodedBuffer();
    // Samples come interleaved, one byte each up to 8 bits and two (little-endian) above.
    const wide = bits > 8;
    const samples = wide ? new DataView(raw.buffer, raw.byteOffset, raw.byteLength) : undefined;
    const max = 2 ** bits - 1;
    const offset = signed ? 2 ** (bits - 1) : 0;
    const read = (i: number): number => {
      const value = wide ? (signed ? samples!.getInt16(i * 2, true) : samples!.getUint16(i * 2, true)) : (signed ? (raw[i]! << 24) >> 24 : raw[i]!);
      return Math.round(((value + offset) * 255) / max);
    };
    const data = new Uint8ClampedArray(width * height * 4);
    for (let p = 0; p < width * height; p++) {
      const at = p * components;
      const o = p * 4;
      if (components <= 2) {
        data[o] = data[o + 1] = data[o + 2] = read(at);
        data[o + 3] = components === 2 ? read(at + 1) : 255;
      } else {
        data[o] = read(at);
        data[o + 1] = read(at + 1);
        data[o + 2] = read(at + 2);
        data[o + 3] = components === 4 ? read(at + 3) : 255;
      }
    }
    return { width, height, data, info: { container, components, bitsPerSample: bits, signed } };
  } finally {
    decoder.delete();
  }
}

// ------------------------------------------------------------------ ImageMagick: raw, EXR, XCF

export type MagickInput = 'raw' | 'exr' | 'xcf';

export interface MagickLayer {
  name: string;
  left: number;
  top: number;
  width: number;
  height: number;
  /** False for a layer GIMP shows hidden: it is left out of the merged picture. */
  visible: boolean;
}

export interface MagickDecoded extends Pixels {
  /** ImageMagick's name for the format it read, such as "NEF" or "EXR". */
  format: string;
  /** Bits per sample in the file as ImageMagick reports them. */
  depth: number;
  /** Text properties ImageMagick found, such as "dng:make". */
  properties: Record<string, string>;
  /** XCF only: the layers, top first, as ImageMagick read them (hidden ones are left out of the merged image). */
  layers: MagickLayer[];
}

type Magick = typeof import('@imagemagick/magick-wasm');


function pixelsOf(magick: Magick, image: IMagickImage): Pixels {
  image.depth = 8;
  const width = image.width;
  const height = image.height;
  checkSize(width, height);
  const data = image.write(magick.MagickFormat.Rgba, (bytes: Uint8Array) => new Uint8ClampedArray(bytes));
  return { width, height, data };
}

/** Linear light to sRGB, for OpenEXR, whose values are linear. */
const SRGB = Uint8Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
});

export async function decodeWithMagick(bytes: Uint8Array, name: string, kind: MagickInput, platform: Platform, options: { autoWhiteBalance?: boolean } = {}): Promise<MagickDecoded> {
  const magick = await need(platform, 'libraries').magick();
  const settings = new magick.MagickReadSettings();
  // ImageMagick's LibRaw reader handles every raw format under the name DNG.
  settings.format = kind === 'raw' ? magick.MagickFormat.Dng : kind === 'exr' ? magick.MagickFormat.Exr : magick.MagickFormat.Xcf;
  if (kind === 'raw') {
    settings.setDefine(magick.MagickFormat.Dng, 'use-camera-wb', !options.autoWhiteBalance);
    settings.setDefine(magick.MagickFormat.Dng, 'use-auto-wb', Boolean(options.autoWhiteBalance));
  }
  const what = kind === 'raw' ? 'a camera raw file' : kind === 'exr' ? 'OpenEXR' : 'a GIMP XCF file';
  // Say what a file plainly is before handing it over: ImageMagick's own errors are internal codes.
  const other = plainImage(bytes);
  if (kind === 'raw' && other) throw new ToolError(`${name} is a ${other} image, not a camera raw file, so it needs no developing; Image Converter changes its format`);
  const head = String.fromCharCode(...bytes.subarray(0, 9));
  if (kind === 'xcf' && head !== 'gimp xcf ') throw new ToolError(`${name} is not a GIMP file${other ? ` (it is a ${other} image)` : ' (it does not start with "gimp xcf")'}`);
  if (kind === 'exr' && !(bytes[0] === 0x76 && bytes[1] === 0x2f && bytes[2] === 0x31 && bytes[3] === 0x01)) throw new ToolError(`${name} is not an OpenEXR file${other ? ` (it is a ${other} image)` : ' (it does not start with the OpenEXR signature)'}`);
  try {
    if (kind === 'xcf') {
      return magick.MagickImageCollection.use((collection) => {
        collection.read(bytes, settings);
        // ImageMagick marks a hidden layer by giving it no compose operation.
        const layers: MagickLayer[] = [...collection].reverse().map((layer) => ({ name: layer.label ?? '', left: layer.page.x, top: layer.page.y, width: layer.width, height: layer.height, visible: layer.compose !== magick.CompositeOperator.No }));
        // Flattened onto the image's canvas: a layer partly off the canvas is cut at its edge, as GIMP shows it.
        // The canvas starts transparent (ImageMagick's default is white); JPEG output puts white behind later.
        if (collection.length) collection[0]!.backgroundColor = new magick.MagickColor(0, 0, 0, 0);
        const flat = collection.flatten((merged) => pixelsOf(magick, merged));
        return { ...flat, format: 'XCF', depth: 8, properties: {}, layers };
      });
    }
    return magick.ImageMagick.read(bytes, settings, (image) => {
      const format = String(image.format);
      const depth = image.depth;
      const properties: Record<string, string> = {};
      for (const key of image.attributeNames) if (!key.startsWith('date:')) properties[key] = image.getAttribute(key) ?? '';
      if (kind === 'raw') image.autoOrient();
      const pixels = pixelsOf(magick, image);
      if (kind === 'exr') for (let i = 0; i < pixels.data.length; i++) if (i % 4 !== 3) pixels.data[i] = SRGB[pixels.data[i]!]!;
      return { ...pixels, format, depth, properties, layers: [] };
    });
  } catch (error) {
    if (error instanceof ToolError) throw error;
    // The signature matched, so the file is that format but cut short, damaged, or (for raw) a camera LibRaw does not know.
    throw bad(name, what, kind === 'raw' ? 'it looks damaged or cut short, or it is a raw format LibRaw does not know' : 'it looks cut short or damaged');
  }
}
