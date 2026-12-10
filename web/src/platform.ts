// The browser implementation of the platform layer: an OffscreenCanvas and the
// browser's own image decoders and encoders.
import { ToolError } from '../../src/errors.ts';
import type { Graphics, PdfReader, Platform, Surface } from '../../src/platform.ts';

function create(width: number, height: number): Surface {
  const canvas = new OffscreenCanvas(width, height);
  return { width, height, context: canvas.getContext('2d', { willReadFrequently: true })!, source: canvas };
}

const graphics: Graphics = {
  create,
  async decode(bytes) {
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(new Blob([bytes as BlobPart]));
    } catch {
      throw new ToolError('This file is not an image this browser can read');
    }
    const surface = create(bitmap.width, bitmap.height);
    surface.context.drawImage(bitmap, 0, 0);
    bitmap.close();
    return surface;
  },
  async encode(surface, format, quality) {
    const type = `image/${format}`;
    const blob = await (surface.source as OffscreenCanvas).convertToBlob({ type, quality });
    // Browsers silently fall back to PNG for formats they cannot write.
    if (blob.type !== type) throw new ToolError(`This browser cannot write ${format.toUpperCase()} images`);
    return new Uint8Array(await blob.arrayBuffer());
  },
};

let reader: Promise<PdfReader> | undefined;
const pdfReader = () => (reader ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([library, worker]) => {
  library.GlobalWorkerOptions.workerSrc = worker.default;
  return library;
}));

export const browserPlatform: Platform = { graphics, pdfReader };
