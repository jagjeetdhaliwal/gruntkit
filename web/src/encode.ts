// Writes a canvas surface as an image file, in the page or in a Worker.
//
// The browser's own canvas encoder is used where it can do the job. Where it
// cannot write the format (Safari has no WebP encoder, Chrome and Firefox no
// AVIF encoder; they quietly hand back a PNG), or writes it but ignores the
// quality setting (Safari's AVIF encoder), libwebp or libavif compiled to
// WebAssembly writes the file instead (web/src/wasm-encode.ts). That module and
// its .wasm files are fetched from this site the first time they are needed.
// web/src/platform.ts loads this file on first use; the photo editor's worker imports it.
import { UnsupportedError } from '../../src/errors.ts';
import { stripJpeg, stripPng } from '../../src/engines/images/formats.ts';
import { loadFailureMessage } from '../../src/load-failure.ts';
import type { ImageFormat, Surface } from '../../src/platform.ts';

const canvasHonoursQuality = new Map<string, Promise<boolean>>();

/** Whether this browser's canvas writes `type` itself and its quality setting changes the file. Tested once, on a small noisy picture. */
function canvasWrites(type: string): Promise<boolean> {
  let known = canvasHonoursQuality.get(type);
  if (!known) {
    known = (async () => {
      const canvas = new OffscreenCanvas(64, 64);
      const context = canvas.getContext('2d')!;
      const image = context.createImageData(64, 64);
      let seed = 1;
      for (let i = 0; i < image.data.length; i++) image.data[i] = i % 4 === 3 ? 255 : (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 24;
      context.putImageData(image, 0, 0);
      const [low, high] = await Promise.all([0.1, 0.9].map((quality) => canvas.convertToBlob({ type, quality })));
      return low!.type === type && high!.type === type && low!.size !== high!.size;
    })();
    canvasHonoursQuality.set(type, known);
  }
  return known;
}

async function encodeWithWasm(surface: Surface, format: ImageFormat, quality?: number): Promise<Uint8Array> {
  const wasm = await import('./wasm-encode.ts').catch(() => {
    // What the engine says of an import that failed differs by browser and is not quoted.
    const label = format === 'webp' ? 'WebP' : format.toUpperCase();
    throw new UnsupportedError(`${loadFailureMessage(`the ${label} encoder`, { kind: 'code' })}. This browser cannot write ${label} images without it.`);
  });
  return wasm.encodeWasm(surface, format, quality);
}

/** `quality` is 0-1, as for canvas.convertToBlob; it applies to JPEG, WebP and AVIF. */
export async function encodeSurface(surface: Surface, format: ImageFormat, quality?: number): Promise<Uint8Array> {
  const type = `image/${format}`;
  if ((format === 'webp' || format === 'avif') && !(await canvasWrites(type))) return encodeWithWasm(surface, format, quality);
  const blob = await (surface.source as OffscreenCanvas).convertToBlob({ type, quality });
  if (blob.type !== type) return encodeWithWasm(surface, format, quality);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // Safari's encoders add EXIF (and, in a JPEG, a Photoshop block) to pixels that had none.
  // A canvas carries no metadata, so whatever the encoder invents is cut out again; colour profiles stay.
  const keep = { keepColorProfile: true, keepOrientation: false };
  if (format === 'png') return stripPng(bytes, keep).bytes;
  if (format === 'jpeg') return stripJpeg(bytes, keep).bytes;
  return bytes;
}
