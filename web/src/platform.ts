// The browser implementation of the platform layer: an OffscreenCanvas and the
// browser's own image decoders and encoders.
import { ToolError } from '../../src/errors.ts';
import { cachedRates, fetchRates, RATES_PATH } from '../../src/engines/money/rates-fetch.ts';
import type { Graphics, Libraries, OpenPgp, PdfAssets, PdfReader, Platform, SqlJs, Surface } from '../../src/platform.ts';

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

// Pandoc (the official pandoc.wasm) in a worker; its code loads only when a document converter runs (see pandoc.ts).
const pandoc: NonNullable<Platform['pandoc']> = {
  convert: async (job) => (await import('./pandoc.ts')).browserPandoc.convert(job),
};

// Breach checks ask this site's /api/pwned/<prefix> (web/worker.js), which asks Have I Been Pwned
// with padding and caches the answer. Only the 5-character hash prefix is in the request.
async function pwnedRange(prefix: string): Promise<string> {
  if (!/^[0-9A-F]{5}$/.test(prefix)) throw new ToolError('The prefix must be 5 hex characters');
  const response = await fetch(`/api/pwned/${prefix}`, { headers: { Accept: 'text/plain' } });
  if (!response.ok) {
    const reason = await response.json().then((body: { error?: string }) => body.error, () => undefined);
    throw new Error(reason ?? `the breach service answered ${response.status}`);
  }
  return response.text();
}

// Currency tools ask this site's /api/rates (web/worker.js), which asks Frankfurter and caches the
// answer. The request names only which whole table (latest, a date, or a base and range).
const exchangeRates = cachedRates(async (path) => {
  if (!RATES_PATH.test(path)) throw new ToolError(`Not a rate table: "${path}"`);
  return fetchRates(path, fetch, location.origin);
});

// The World Bank inflation table (about 100 KB) is a separate file, fetched only when the inflation tool runs.
async function cpiInflation(): Promise<string> {
  const url = (await import('../../src/data/cpi-inflation.txt?url')).default;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`the inflation data could not be loaded (${response.status})`);
  return response.text();
}

// The word list (about 560 KB, 230 KB gzipped) is its own chunk, fetched only when a word tool runs.
const wordList = async (): Promise<string> => (await import('../../src/data/words.txt?raw')).default;

// The baby-name data (about 2.9 MB, 1.3 MB gzipped) is a separate file, fetched only when the baby-name tool runs.
async function babyNames(): Promise<string> {
  const url = (await import('../../src/data/baby-names.txt?url')).default;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`the baby-name data could not be loaded (${response.status})`);
  return response.text();
}

// The Lucide icon set (about 780 KB, 180 KB gzipped) is a separate file, fetched only when the icon tool runs.
async function icons(): Promise<string> {
  const url = (await import('../../src/data/lucide-icons.txt?url')).default;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`the icon set could not be loaded (${response.status})`);
  return response.text();
}

// OpenPGP.js (LGPL-3.0-or-later; about 395 KB, 130 KB gzipped): the package's own browser build, emitted
// byte for byte as a file of its own (not bundled or re-minified) and imported when a PGP tool first runs.
// The path is relative because the package's exports map does not list its dist files.
let pgp: Promise<OpenPgp> | undefined;
const openpgp = () => (pgp ??= import('../../node_modules/openpgp/dist/openpgp.min.mjs?url')
  .then((url) => import(/* @vite-ignore */ url.default) as Promise<OpenPgp>)
  .catch((error: unknown) => { pgp = undefined; throw error; }));

// The CMU Pronouncing Dictionary rhyme data (about 1.7 MB, 620 KB gzipped) is a separate file, fetched only when a rhyme or syllable tool runs.
async function pronunciations(): Promise<string> {
  const url = (await import('../../src/data/cmudict-rhymes.txt?url')).default;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`the pronunciation data could not be loaded (${response.status})`);
  return response.text();
}
// TypeScript 5.9 for type-checking (about 9 MB of JavaScript), a chunk of its own imported when a check first runs (see typescript.ts).
const typescriptCheck: NonNullable<Platform['typescriptCheck']> = async (job) => (await import('./typescript.ts')).typescriptCheck(job);

// Symbolic maths (nerdamer, about 680 KB) runs in a worker that can be stopped (see symbolic.ts).
const symbolic: NonNullable<Platform['symbolic']> = async (kind, args) => (await import('./symbolic.ts')).browserSymbolic(kind, args);

// SQLite compiled to WebAssembly by sql.js (MIT; about 50 KB of JavaScript and a 690 KB .wasm file), loaded when a SQL tool first runs.
let sql: Promise<SqlJs> | undefined;
const sqlite = () => (sql ??= Promise.all([import('sql.js'), import('sql.js/dist/sql-wasm-browser.wasm?url')])
  .then(([mod, wasm]) => mod.default({ locateFile: () => wasm.default }))
  .catch((error: unknown) => { sql = undefined; throw error; }));
// jq 1.8 (jq-wasm, MIT; a 930 KB .wasm file) runs in a worker that can be stopped (see jq.ts), loaded when a jq tool first runs.
const jq: NonNullable<Platform['jq']> = async (input, filter, flags) => (await import('./jq.ts')).browserJq(input, filter, flags);

// WebAssembly libraries for rarer image formats, OpenCV and qpdf: each is loaded only when a tool that needs it runs (see libraries.ts).
const library = <K extends keyof Libraries>(name: K) => (async () => (await import('./libraries.ts')).browserLibraries[name]()) as Libraries[K];
const libraries: Libraries = {
  heif: library('heif'), jxlDecoder: library('jxlDecoder'), jxlEncoder: library('jxlEncoder'), openjpeg: library('openjpeg'),
  magick: library('magick'), opencv: library('opencv'), qpdf: library('qpdf'), djvu: library('djvu'),
};

export const browserPlatform: Platform = { graphics, pdfReader, pdfAssets, media, pandoc, pwnedRange, exchangeRates, cpiInflation, wordList, babyNames, icons, openpgp, pronunciations, typescriptCheck, symbolic, sqlite, jq, libraries };
