// WebP and AVIF encoders compiled to WebAssembly: libwebp and libavif, as
// packaged by @jsquash/webp and @jsquash/avif (Apache-2.0). Only loaded, by
// web/src/encode.ts, when the browser's canvas cannot write the format.
//
// The Emscripten modules are called directly rather than through the packages'
// encode(), so that exactly one build of each is bundled (the single-threaded
// AVIF encoder: the site is not cross-origin isolated, so the threaded one
// could never run) and the .wasm files come from this site's own assets.
import { ToolError, UnsupportedError } from '../../src/errors.ts';
import { stripWebp } from '../../src/engines/images/formats.ts';
import { arriving, fetchFile, imported, loadFailureMessage, problemOf } from '../../src/load-failure.ts';
import type { ImageFormat, Surface } from '../../src/platform.ts';
import { defaultOptions as webpDefaults } from '@jsquash/webp/meta.js';
import { defaultOptions as avifDefaults } from '@jsquash/avif/meta.js';

interface Codec {
  encode(data: BufferSource, width: number, height: number, options: object): Uint8Array | null;
}
type Factory = (options: { noInitialRun: boolean; wasmBinary: ArrayBuffer; locateFile: (path: string) => string }) => Promise<Codec>;

// The same probe wasm-feature-detect uses: a function that returns a v128.
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

async function start(load: () => Promise<[{ default: unknown }, { default: string }]>): Promise<Codec> {
  const [factory, wasm] = await imported(load());
  // The WebAssembly is fetched here, not by the module, so that a file that does not come is known for what it is.
  const wasmBinary = await arriving((await fetchFile(wasm.default)).arrayBuffer());
  return (factory.default as Factory)({ noInitialRun: true, wasmBinary, locateFile: () => wasm.default });
}

const loaders = {
  webp: () => start(() => WebAssembly.validate(SIMD_PROBE)
    ? Promise.all([import('@jsquash/webp/codec/enc/webp_enc_simd.js'), import('@jsquash/webp/codec/enc/webp_enc_simd.wasm?url')])
    : Promise.all([import('@jsquash/webp/codec/enc/webp_enc.js'), import('@jsquash/webp/codec/enc/webp_enc.wasm?url')])),
  avif: () => start(() => Promise.all([import('@jsquash/avif/codec/enc/avif_enc.js'), import('@jsquash/avif/codec/enc/avif_enc.wasm?url')])),
};

const codecs: Partial<Record<'webp' | 'avif', Promise<Codec>>> = {};

/** Encode with libwebp or libavif. `quality` is 0-1, as for the canvas, and becomes the libraries' 0-100 quality. */
export async function encodeWasm(surface: Surface, format: ImageFormat, quality?: number): Promise<Uint8Array> {
  if (format !== 'webp' && format !== 'avif') throw new UnsupportedError(`This browser cannot write ${format.toUpperCase()} images`);
  const label = format === 'webp' ? 'WebP' : 'AVIF';
  let codec: Codec;
  try {
    codec = await (codecs[format] ??= loaders[format]());
  } catch (error) {
    delete codecs[format]; // Let a later attempt try the download again.
    throw new UnsupportedError(`${loadFailureMessage(`the ${label} encoder`, problemOf(error))}. This browser cannot write ${label} images without it.`);
  }
  const q = Math.round(Math.min(1, Math.max(0, quality ?? 0.9)) * 100);
  const { width, height } = surface;
  const pixels = surface.context.getImageData(0, 0, width, height).data;
  // libwebp and libavif, called like this, write no EXIF, XMP or ICC data (checked by test/browser/apps.spec.ts).
  // Quality 100 means lossless WebP, as in Chrome's canvas encoder: lossy WebP stores colour at half resolution,
  // which smears every small or sharp-edged image however high the quality.
  const options = format === 'webp' ? { ...webpDefaults, quality: q, ...(q === 100 ? { lossless: 1 } : {}) } : { ...avifDefaults, quality: q };
  let out: Uint8Array | null;
  try {
    // As @jsquash's own encode() passes them: the clamped array to libwebp, a plain byte view to libavif.
    out = codec.encode(format === 'webp' ? pixels : new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength), width, height, options);
  } catch {
    out = null;
  }
  if (!out) throw new ToolError(`The ${label} encoder could not write this ${width} × ${height} image`);
  // Stripped all the same, as the canvas path strips PNG and JPEG: a copy, out of the WebAssembly memory, with nothing but pixels.
  return format === 'webp' ? stripWebp(out, { keepColorProfile: true, keepOrientation: false }).bytes : out.slice();
}
