// The browser implementation of the platform layer: an OffscreenCanvas and the
// browser's own image decoders and encoders.
import { ToolError } from '../../src/errors.ts';
import type { Graphics, PdfAssets, PdfReader, Platform, Surface } from '../../src/platform.ts';

function create(width: number, height: number): Surface {
  const canvas = new OffscreenCanvas(width, height);
  return { width, height, context: canvas.getContext('2d', { willReadFrequently: true })!, source: canvas };
}

function isSvg(bytes: Uint8Array): boolean {
  const head = new TextDecoder().decode(bytes.subarray(0, 1024)).replace(/^\uFEFF/, '').trimStart();
  return head.startsWith('<') && /<svg[\s>]/i.test(head);
}

async function decodeSvg(bytes: Uint8Array): Promise<Surface> {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new ToolError('This SVG could not be drawn by this browser');
    }
    // An SVG without width and height has no natural size; browsers then report 0 or 300 x 150.
    const width = image.naturalWidth || 300;
    const height = image.naturalHeight || 150;
    const surface = create(width, height);
    surface.context.drawImage(image, 0, 0, width, height);
    return surface;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const graphics: Graphics = {
  create,
  async decode(bytes) {
    // createImageBitmap cannot decode SVG in every browser, so SVG goes through an <img>.
    if (isSvg(bytes)) return decodeSvg(bytes);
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
  // The canvas encoder, with libwebp/libavif in WebAssembly for formats it cannot write. Loaded on first
  // use, like the tool engines that call it, so the main bundle carries none of it.
  encode: (surface, format, quality) => import('./encode.ts').then((encoder) => encoder.encodeSurface(surface, format, quality)),
};

let reader: Promise<PdfReader> | undefined;
const pdfReader = () => (reader ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([library, worker]) => {
  library.GlobalWorkerOptions.workerSrc = worker.default;
  return library;
}));

// Copies of pdfjs-dist's data directories, served from the site root (copied to web/public/pdfjs/ by scripts/build-catalog.ts).
const assetUrl = (directory: string): string => new URL(`/pdfjs/${directory}/`, location.href).href;
const pdfAssets: PdfAssets = {
  standardFontDataUrl: assetUrl('standard_fonts'),
  cMapUrl: assetUrl('cmaps'),
  wasmUrl: assetUrl('wasm'),
  iccUrl: assetUrl('iccs'),
};

// FFmpeg (ffmpeg.wasm) in a worker; its code loads only when a media tool first runs (see media.ts).
const media: NonNullable<Platform['media']> = {
  run: async (job) => (await import('./media.ts')).browserMedia.run(job),
  probe: async (file, options) => (await import('./media.ts')).browserMedia.probe(file, options),
};

export const browserPlatform: Platform = { graphics, pdfReader, pdfAssets, media };
