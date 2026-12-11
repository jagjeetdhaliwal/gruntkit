// The browser side of the `libraries` capability. Each library is a chunk or file of
// this site's own, fetched only when a tool that needs it runs, and started once per
// page. The two large ones, ImageMagick (about 15 MB) and OpenCV (about 11 MB), are
// downloaded with their progress shown in the tool's status line.
import { UnsupportedError } from '../../src/errors.ts';
import { startDjvu } from '../../src/engines/djvu/start.ts';
import { DJVUJS_FILE, DJVUJS_SHA256, DJVUJS_VERSION } from '../../src/engines/djvu/version.ts';
import { once, opencvReady, startQpdf, type EmscriptenFactory } from '../../src/engines/wasm/start.ts';
import type { HeifLib, JxlDecoder, JxlEncoder, Libraries, OpenJpegLib } from '../../src/platform.ts';

/** Progress for whatever page is listening: the tool page shows it in its status line, as it does for FFmpeg. */
const announce = (text: string) => dispatchEvent(new CustomEvent('gruntkit:media', { detail: { text } }));

/** Fetches a file of this site's, reporting the download as it goes. */
async function download(url: string, what: string): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw new UnsupportedError(`${what} could not be downloaded; check the connection and try again`);
  }
  if (!response.ok || !response.body) throw new UnsupportedError(`${what} could not be loaded from this site (${response.status})`);
  const total = Number(response.headers.get('content-length')) || 0;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
  let loaded = 0;
  let last = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    if (loaded - last > 256 * 1024) {
      last = loaded;
      announce(total && loaded < total ? `Downloading ${what} (once): ${mb(loaded)} of ${mb(total)} MB…` : `Downloading ${what} (once): ${mb(loaded)} MB…`);
    }
  }
  announce(`Starting ${what}…`);
  const bytes = new Uint8Array(loaded);
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  return bytes;
}

/** Starts an Emscripten module whose .wasm is a file of this site's. */
async function emscripten<T>(what: string, load: () => Promise<[{ default: unknown }, { default: string }]>): Promise<T> {
  announce(`Loading ${what}…`);
  let factory: EmscriptenFactory;
  let wasm: string;
  try {
    const [code, url] = await load();
    factory = code.default as EmscriptenFactory;
    wasm = url.default;
  } catch {
    throw new UnsupportedError(`${what} could not be loaded from this site; check the connection and try again`);
  }
  return (await factory({ noInitialRun: true, locateFile: () => wasm, print: () => {}, printErr: () => {} })) as T;
}

let qpdfModule: Promise<[EmscriptenFactory, string]> | undefined;

export const browserLibraries: Libraries = {
  heif: once(async () => {
    announce('Loading the HEIC decoder…');
    const module = await import('libheif-js/libheif-wasm/libheif-bundle.mjs') as { default: (options?: object) => Promise<HeifLib> };
    return module.default();
  }),
  jxlDecoder: once(() => emscripten<JxlDecoder>('the JPEG XL decoder', () => Promise.all([import('@jsquash/jxl/codec/dec/jxl_dec.js'), import('@jsquash/jxl/codec/dec/jxl_dec.wasm?url')]))),
  // The single-threaded encoder: the site is not cross-origin isolated, so the threaded builds could never start.
  jxlEncoder: once(() => emscripten<JxlEncoder>('the JPEG XL encoder', () => Promise.all([import('@jsquash/jxl/codec/enc/jxl_enc.js'), import('@jsquash/jxl/codec/enc/jxl_enc.wasm?url')]))),
  openjpeg: once(() => emscripten<OpenJpegLib>('the JPEG 2000 decoder', () => Promise.all([import('@cornerstonejs/codec-openjpeg/decodewasmjs'), import('@cornerstonejs/codec-openjpeg/decodewasm?url')]))),
  magick: once(async () => {
    const [magick, url] = await Promise.all([import('@imagemagick/magick-wasm'), import('@imagemagick/magick-wasm/magick.wasm?url')]);
    await magick.initializeImageMagick(await download(url.default, 'ImageMagick'));
    return magick;
  }),
  opencv: once(async () => {
    // OpenCV.js is one script with its WebAssembly inside, written to run as a classic script. It is
    // served as a file, fetched with progress and run with a private `module` object to receive it.
    const url = (await import('@techstark/opencv-js/dist/opencv.js?url')).default;
    const code = new TextDecoder().decode(await download(url, 'OpenCV'));
    const holder: { exports: unknown } = { exports: {} };
    new Function('module', 'exports', `${code}\n//# sourceURL=opencv.js`)(holder, holder.exports);
    return opencvReady(holder.exports);
  }),
  // DjVu.js (GPL-2.0-or-later) is not part of this site's code: it is fetched as it was released from
  // /vendor/djvujs/<version>/, checked against its published SHA-256, and only then run.
  djvu: once(async () => {
    const code = await download(new URL(`/vendor/djvujs/${DJVUJS_VERSION}/${DJVUJS_FILE}`, location.href).href, 'DjVu.js');
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', code as BufferSource)), (b) => b.toString(16).padStart(2, '0')).join('');
    if (hash !== DJVUJS_SHA256) throw new UnsupportedError('The DjVu.js file this site served is not the expected release, so it was not run');
    return startDjvu(new TextDecoder().decode(code));
  }),
  async qpdf() {
    qpdfModule ??= (async () => {
      announce('Loading qpdf…');
      const [code, url] = await Promise.all([import('@neslinesli93/qpdf-wasm'), import('@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url')]);
      // Fetched once here so that a missing file is reported plainly; each qpdf instance then reads it from the cache.
      const response = await fetch(url.default);
      if (!response.ok) throw new UnsupportedError(`qpdf could not be loaded from this site (${response.status})`);
      await response.arrayBuffer();
      return [(code as { default: unknown }).default as EmscriptenFactory, url.default] as [EmscriptenFactory, string];
    })().catch((error: unknown) => {
      qpdfModule = undefined;
      throw error instanceof UnsupportedError ? error : new UnsupportedError('qpdf could not be loaded from this site; check the connection and try again');
    });
    const [factory, wasm] = await qpdfModule;
    return startQpdf(factory, wasm);
  },
};
