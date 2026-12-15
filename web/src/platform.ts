// The browser implementation of the platform layer: an OffscreenCanvas and the
// browser's own image decoders and encoders.
import { ToolError } from '../../src/errors.ts';
import { checkImageBytes } from '../../src/engines/image-safety.ts';
import { cachedRates, fetchRates, RATES_PATH } from '../../src/engines/money/rates-fetch.ts';
import { answered, arriving, fetchFile, imported, unavailable } from '../../src/load-failure.ts';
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

/**
 * A chunk of this site's own code, fetched when a tool first needs it. One that does not arrive is said by
 * name in the one fixed form (src/load-failure.ts): the browser's own words for it differ by engine.
 */
const part = <T>(what: string, chunk: Promise<T>): Promise<T> => imported(chunk).catch((error: unknown) => { throw unavailable(what, error); });

const graphics: Graphics = {
  create,
  async decode(bytes) {
    // createImageBitmap cannot decode SVG in every browser, so SVG goes through an <img>.
    if (isSvg(bytes)) return decodeSvg(bytes);
    checkImageBytes(bytes, 'This image');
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
  encode: (surface, format, quality) => part('the image encoder', import('./encode.ts')).then((encoder) => encoder.encodeSurface(surface, format, quality)),
};

let reader: Promise<PdfReader> | undefined;
const pdfReader = () => (reader ??= part('the PDF reader', Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])).then(([library, worker]) => {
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
  run: async (job) => (await part('FFmpeg', import('./media.ts'))).browserMedia.run(job),
  probe: async (file, options) => (await part('FFmpeg', import('./media.ts'))).browserMedia.probe(file, options),
};

// Pandoc (the official pandoc.wasm) in a worker; its code loads only when a document converter runs (see pandoc.ts).
const pandoc: NonNullable<Platform['pandoc']> = {
  convert: async (job) => (await part('pandoc', import('./pandoc.ts'))).browserPandoc.convert(job),
};

// Breach checks ask this site's /api/pwned/<prefix> (web/worker.js), which asks Have I Been Pwned
// with padding and caches the answer. Only the 5-character hash prefix is in the request.
async function pwnedRange(prefix: string): Promise<string> {
  if (!/^[0-9A-F]{5}$/.test(prefix)) throw new ToolError('The prefix must be 5 hex characters');
  // A request that gets no answer fails in our words (src/load-failure.ts), not the browser's; the tool adds what it was doing.
  const response = await answered(fetch(`/api/pwned/${prefix}`, { headers: { Accept: 'text/plain' } }));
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
  return fetchRates(path, (input, init) => answered(fetch(input, init)), location.origin);
});

/**
 * One of this site's data files, fetched when a tool first needs it. A file that does not come is said in the
 * one fixed form (src/load-failure.ts) with the data's name, as a capability this page is without for now.
 */
async function dataFile(what: string, address: Promise<{ default: string }>): Promise<Response> {
  try {
    return await fetchFile((await imported(address)).default);
  } catch (error) {
    throw unavailable(what, error);
  }
}
/** The body of such a file: an answer that stops arriving part-way is the same failure. */
const body = <T>(what: string, reading: Promise<T>): Promise<T> => arriving(reading).catch((error: unknown) => { throw unavailable(what, error); });

// The World Bank inflation table (about 100 KB) is a separate file, fetched only when the inflation tool runs.
async function cpiInflation(): Promise<string> {
  const response = await dataFile('the inflation data', import('../../src/data/cpi-inflation.txt?url'));
  return body('the inflation data', response.text());
}

// The word list (about 560 KB, 230 KB gzipped) is its own chunk, fetched only when a word tool runs.
const wordList = async (): Promise<string> => (await part('the word list', import('../../src/data/words.txt?raw'))).default;

// The baby-name data (about 2.9 MB, 1.3 MB gzipped) is a separate file, fetched only when the baby-name tool runs.
async function babyNames(): Promise<string> {
  const response = await dataFile('the baby-name data', import('../../src/data/baby-names.txt?url'));
  return body('the baby-name data', response.text());
}

// The Lucide icon set (about 780 KB, 180 KB gzipped) is a separate file, fetched only when the icon tool runs.
async function icons(): Promise<string> {
  const response = await dataFile('the icon set', import('../../src/data/lucide-icons.txt?url'));
  return body('the icon set', response.text());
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
  const response = await dataFile('the pronunciation data', import('../../src/data/cmudict-rhymes.txt?url'));
  return body('the pronunciation data', response.text());
}
// TypeScript 5.9 for type-checking (about 9 MB of JavaScript), a chunk of its own imported when a check first runs (see typescript.ts).
const typescriptCheck: NonNullable<Platform['typescriptCheck']> = async (job) => (await part('TypeScript', import('./typescript.ts'))).typescriptCheck(job);

// Symbolic maths (nerdamer, about 680 KB) runs in a worker that can be stopped (see symbolic.ts).
const symbolic: NonNullable<Platform['symbolic']> = async (kind, args) => (await part('the algebra engine', import('./symbolic.ts'))).browserSymbolic(kind, args);

// SQLite compiled to WebAssembly by sql.js (MIT; about 50 KB of JavaScript and a 690 KB .wasm file), loaded when a SQL tool first runs.
let sql: Promise<SqlJs> | undefined;
const sqlite = () => (sql ??= imported(Promise.all([import('sql.js'), import('sql.js/dist/sql-wasm-browser.wasm?url')]))
  .then(([mod, wasm]) => mod.default({ locateFile: () => wasm.default }))
  .catch((error: unknown) => { sql = undefined; throw unavailable('SQLite', error); }));
// jq 1.8 (jq-wasm, MIT; a 930 KB .wasm file) runs in a worker that can be stopped (see jq.ts), loaded when a jq tool first runs.
const jq: NonNullable<Platform['jq']> = async (input, filter, flags) => (await part('jq', import('./jq.ts'))).browserJq(input, filter, flags);
// Sass and Less compile in a worker that is ended after 5 seconds (see stylesheets.ts).
const stylesheets: NonNullable<Platform['stylesheets']> = async (language, args) => (await part('the stylesheet compiler', import('./stylesheets.ts'))).browserStylesheets(language, args);
// A caller's regular expressions are tried in a worker that can be stopped (see regex.ts) before a tool runs them.
const regexTimer: NonNullable<Platform['regexTimer']> = async (jobs, limitMs) => (await part('the pattern check', import('./regex.ts'))).browserRegexTimer(jobs, limitMs);

// WebAssembly libraries for rarer image formats, OpenCV and qpdf: each is loaded only when a tool that needs it runs (see libraries.ts).
const LIBRARY_NAMES: Record<keyof Libraries, string> = {
  heif: 'the HEIC decoder', jxlDecoder: 'the JPEG XL decoder', jxlEncoder: 'the JPEG XL encoder', openjpeg: 'the JPEG 2000 decoder',
  magick: 'ImageMagick', opencv: 'OpenCV', qpdf: 'qpdf', djvu: 'DjVu.js',
};
const library = <K extends keyof Libraries>(name: K) => (async () => (await part(LIBRARY_NAMES[name], import('./libraries.ts'))).browserLibraries[name]()) as Libraries[K];
const libraries: Libraries = {
  heif: library('heif'), jxlDecoder: library('jxlDecoder'), jxlEncoder: library('jxlEncoder'), openjpeg: library('openjpeg'),
  magick: library('magick'), opencv: library('opencv'), qpdf: library('qpdf'), djvu: library('djvu'),
};

// Harper (grammar) and bergamot-translator (translation) in workers; their code loads only when those tools run (see language.ts).
const grammar: NonNullable<Platform['grammar']> = {
  check: async (text, options) => (await part('Harper', import('./language.ts'))).browserGrammar.check(text, options),
};
const translator: NonNullable<Platform['translator']> = {
  translate: async (pair, text) => (await part('the translator', import('./language.ts'))).browserTranslator.translate(pair, text),
};

// ONNX Runtime in a worker for the AI image tools; its code, its WebAssembly and each model load only when such a tool runs (see vision-ai.ts).
const inference: NonNullable<Platform['inference']> = {
  run: async (model, file, feeds, outputs) => (await part('ONNX Runtime', import('./vision-ai.ts'))).browserInference.run(model, file, feeds, outputs),
  file: async (model, name) => (await part('ONNX Runtime', import('./vision-ai.ts'))).browserInference.file(model, name),
};

// Hunspell dictionaries (0.5 to 3.5 MB each) are separate files, fetched only for the language asked for.
const DICTIONARIES: Record<string, () => Promise<[{ default: string }, { default: string }]>> = {
  'en-US': () => Promise.all([import('../../node_modules/dictionary-en/index.aff?url'), import('../../node_modules/dictionary-en/index.dic?url')]),
  'en-GB': () => Promise.all([import('../../node_modules/dictionary-en-gb/index.aff?url'), import('../../node_modules/dictionary-en-gb/index.dic?url')]),
  'en-AU': () => Promise.all([import('../../node_modules/dictionary-en-au/index.aff?url'), import('../../node_modules/dictionary-en-au/index.dic?url')]),
  'en-CA': () => Promise.all([import('../../node_modules/dictionary-en-ca/index.aff?url'), import('../../node_modules/dictionary-en-ca/index.dic?url')]),
  fr: () => Promise.all([import('../../node_modules/dictionary-fr/index.aff?url'), import('../../node_modules/dictionary-fr/index.dic?url')]),
  es: () => Promise.all([import('../../node_modules/dictionary-es/index.aff?url'), import('../../node_modules/dictionary-es/index.dic?url')]),
  nl: () => Promise.all([import('../../node_modules/dictionary-nl/index.aff?url'), import('../../node_modules/dictionary-nl/index.dic?url')]),
  sv: () => Promise.all([import('../../node_modules/dictionary-sv/index.aff?url'), import('../../node_modules/dictionary-sv/index.dic?url')]),
  da: () => Promise.all([import('../../node_modules/dictionary-da/index.aff?url'), import('../../node_modules/dictionary-da/index.dic?url')]),
  ru: () => Promise.all([import('../../node_modules/dictionary-ru/index.aff?url'), import('../../node_modules/dictionary-ru/index.dic?url')]),
  ro: () => Promise.all([import('../../node_modules/dictionary-ro/index.aff?url'), import('../../node_modules/dictionary-ro/index.dic?url')]),
};
async function spellDictionary(language: string): Promise<{ aff: Uint8Array; dic: Uint8Array }> {
  const urls = DICTIONARIES[language];
  if (!urls) throw new ToolError(`There is no dictionary for "${language}"`);
  const what = `the ${language} dictionary`;
  const parts = await imported(urls()).catch((error: unknown) => { throw unavailable(what, error); });
  const [aff, dic] = await Promise.all(parts.map(async (address) => {
    const response = await dataFile(what, Promise.resolve(address));
    return new Uint8Array(await body(what, response.arrayBuffer()));
  }));
  return { aff: aff!, dic: dic! };
}

// WordNet (about 12 MB, 4.3 MB gzipped) is a separate file, fetched only when the thesaurus runs.
async function wordnet(): Promise<string> {
  const response = await dataFile('the WordNet data', import('../../src/data/wordnet.txt?url'));
  return body('the WordNet data', response.text());
}

// Assimp, Open CASCADE, LibreDWG, RNNoise and SpessaSynth in a worker; each loads only when a tool that needs it runs (see heavy.ts).
const heavy: NonNullable<Platform['heavy']> = {
  run: async (job) => (await part('the converter', import('./heavy.ts'))).browserHeavy.run(job),
};

// HarfBuzz's subsetter (harfbuzzjs, MIT; a 680 KB .wasm file), fetched and compiled when a font is first subset.
let hb: Promise<WebAssembly.Module> | undefined;
const harfbuzzSubset = () => (hb ??= (async () => {
  const what = 'the font subsetter';
  const response = await dataFile(what, import('../../node_modules/harfbuzzjs/dist/harfbuzz-subset.wasm?url'));
  const bytes = await body(what, response.arrayBuffer());
  return WebAssembly.compile(bytes).catch((error: unknown) => { throw unavailable(what, error); });
})().catch((error: unknown) => { hb = undefined; throw error; }));

// fontTools in Pyodide (about 14 MB with its wheel) in a worker, loaded only when otf-to-ttf runs (see fonttools.ts).
const fontTools: NonNullable<Platform['fontTools']> = {
  otfToTtf: async (font, maxError, name) => (await part('fontTools', import('./fonttools.ts'))).browserFontTools.otfToTtf(font, maxError, name),
};

// DB-IP Lite tables from /vendor/dbip/, loaded only when the IP geolocation tool runs (see ip-tables.ts).
const ipTables: NonNullable<Platform['ipTables']> = {
  file: async (name) => (await part('the IP lookup table', import('./ip-tables.ts'))).browserIpTables.file(name),
  piece: async (name, offset, length) => (await part('the IP lookup table', import('./ip-tables.ts'))).browserIpTables.piece(name, offset, length),
};

// A long run's news goes to the tool page's status line, as FFmpeg's and the models' downloads do.
const progress: NonNullable<Platform['progress']> = (text) => dispatchEvent(new CustomEvent('gruntkit:media', { detail: { text } }));

export const browserPlatform: Platform = { progress, graphics, pdfReader, pdfAssets, media, pandoc, pwnedRange, exchangeRates, cpiInflation, wordList, babyNames, icons, openpgp, pronunciations, typescriptCheck, symbolic, stylesheets, sqlite, jq, regexTimer, libraries, grammar, translator, spellDictionary, wordnet, heavy, harfbuzzSubset, fontTools, ipTables, inference };
