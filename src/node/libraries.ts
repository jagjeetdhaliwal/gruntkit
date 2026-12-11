// The Node side of the `libraries` capability: WebAssembly libraries started when a tool
// first needs one. They are not installed with Gruntkit: each is used from a copy beside
// it if there is one, otherwise downloaded once into the cache (see on-demand.ts).
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UnsupportedError } from '../errors.ts';
import { resolveOnDemand } from './on-demand.ts';
import { startDjvu } from '../engines/djvu/start.ts';
import { DJVUJS_FILE, DJVUJS_SHA256, DJVUJS_URL, DJVUJS_VERSION } from '../engines/djvu/version.ts';
import { once, opencvReady, startQpdf, type EmscriptenFactory } from '../engines/wasm/start.ts';
import type { HeifLib, JxlDecoder, JxlEncoder, Libraries, OpenJpegLib } from '../platform.ts';

/** The cache folder searched for djvu.js: $XDG_CACHE_HOME/gruntkit/djvujs/ or ~/.cache/gruntkit/djvujs/ (%LOCALAPPDATA% on Windows). */
export function djvuCacheDir(): string {
  const base = process.env.XDG_CACHE_HOME || (process.platform === 'win32' && process.env.LOCALAPPDATA) || join(homedir(), '.cache');
  return join(base, 'gruntkit', 'djvujs');
}

/**
 * DjVu.js is GPL-2.0-or-later and not installed with Gruntkit. It is looked for at GRUNTKIT_DJVUJS,
 * in the cache folder, then in a checkout's vendor-build/djvujs/<version>/ (scripts/fetch-djvu.ts puts
 * it there), and is run only when it is exactly the release Gruntkit was checked against.
 */
async function loadDjvu() {
  const candidates = [process.env.GRUNTKIT_DJVUJS, join(djvuCacheDir(), DJVUJS_FILE), fileURLToPath(new URL(`../../vendor-build/djvujs/${DJVUJS_VERSION}/${DJVUJS_FILE}`, import.meta.url))];
  const path = candidates.find((candidate) => candidate && existsSync(candidate));
  if (!path) {
    throw new UnsupportedError(`This tool needs DjVu.js ${DJVUJS_VERSION}, which is GPL-2.0-or-later and not bundled with Gruntkit. Download ${DJVUJS_URL} to ${join(djvuCacheDir(), DJVUJS_FILE)} (or set GRUNTKIT_DJVUJS to its path)`);
  }
  const code = await readFile(path);
  const hash = createHash('sha256').update(code).digest('hex');
  if (hash !== DJVUJS_SHA256) throw new UnsupportedError(`${path} is not DjVu.js ${DJVUJS_VERSION} as released (SHA-256 ${hash}); download ${DJVUJS_URL} again`);
  return startDjvu(code.toString('utf8'));
}

/** The path of a file inside a library: installed beside Gruntkit, or fetched on first use (see on-demand.ts). */
async function packageFile(specifier: string): Promise<string> {
  return fileURLToPath((await resolveOnDemand(specifier, (s) => import.meta.resolve(s))).url);
}

async function load<T>(specifier: string): Promise<T> {
  return (await (await resolveOnDemand(specifier, (s) => import.meta.resolve(s))).load()) as T;
}

const factoryOf = (module: { default: unknown }) => module.default as EmscriptenFactory;
const quiet = { print: () => {}, printErr: () => {} };

export const nodeLibraries: Libraries = {
  heif: once(async () => {
    const module = await load<{ default: (options?: object) => Promise<HeifLib> }>('libheif-js/libheif-wasm/libheif-bundle.mjs');
    return module.default();
  }),
  jxlDecoder: once(async () => {
    const factory = factoryOf(await load('@jsquash/jxl/codec/dec/jxl_dec.js'));
    return (await factory({ noInitialRun: true, wasmBinary: await readFile(await packageFile('@jsquash/jxl/codec/dec/jxl_dec.wasm')), ...quiet })) as JxlDecoder;
  }),
  jxlEncoder: once(async () => {
    const factory = factoryOf(await load('@jsquash/jxl/codec/enc/jxl_enc.js'));
    return (await factory({ noInitialRun: true, wasmBinary: await readFile(await packageFile('@jsquash/jxl/codec/enc/jxl_enc.wasm')), ...quiet })) as JxlEncoder;
  }),
  openjpeg: once(async () => {
    const factory = factoryOf(await load('@cornerstonejs/codec-openjpeg/decodewasmjs'));
    return (await factory({ wasmBinary: await readFile(await packageFile('@cornerstonejs/codec-openjpeg/decodewasm')), ...quiet })) as OpenJpegLib;
  }),
  magick: once(async () => {
    const magick = await load<typeof import('@imagemagick/magick-wasm')>('@imagemagick/magick-wasm');
    await magick.initializeImageMagick(await readFile(await packageFile('@imagemagick/magick-wasm/magick.wasm')));
    return magick;
  }),
  // OpenCV.js's Node glue adds process-wide uncaughtException and unhandledRejection handlers as it
  // loads; they would change how every other failure in the process is reported, so they are taken off.
  opencv: once(async () => {
    const events = ['uncaughtException', 'unhandledRejection'] as const;
    const before = events.map((event) => new Set(process.listeners(event)));
    try {
      return await opencvReady((await load<{ default: unknown }>('@techstark/opencv-js')).default);
    } finally {
      events.forEach((event, i) => {
        for (const listener of process.listeners(event)) if (!before[i]!.has(listener)) process.off(event, listener as never);
      });
    }
  }),
  djvu: once(loadDjvu),
  async qpdf() {
    const factory = factoryOf(await load('@neslinesli93/qpdf-wasm'));
    return startQpdf(factory, await packageFile('@neslinesli93/qpdf-wasm/dist/qpdf.wasm'));
  },
};
