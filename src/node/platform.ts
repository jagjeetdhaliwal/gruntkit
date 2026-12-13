// The Node implementation of the platform layer. Graphics come from
// @napi-rs/canvas, which implements the Canvas 2D API natively.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { ToolError } from '../errors.ts';
import { checkImageBytes } from '../engines/image-safety.ts';
import type { Graphics, PdfAssets, PdfReader, Platform, SqlJs, Surface } from '../platform.ts';
import { fetchPwnedRange } from '../engines/convert/pwned.ts';
import { cachedRates, fetchRates } from '../engines/money/rates-fetch.ts';
import { nodeLibraries } from './libraries.ts';
import { nodeMedia } from './media.ts';
import { nodeHeavy } from './heavy.ts';
import { nodePandoc } from './pandoc.ts';
import { typescriptCheck } from './typescript.ts';
import { nodeSymbolic } from './symbolic.ts';
import { nodeJq } from './jq.ts';
import { nodeStylesheets } from './stylesheets.ts';
import { nodeRegexTimer } from './regex.ts';
import { importOnDemand } from './on-demand.ts';
import { nodeGrammar, nodeSpellDictionary, nodeTranslator } from './language.ts';
import { nodeInference } from './vision-ai.ts';
import { nodeFontTools } from './fonttools.ts';
import { nodeIpTables } from './ip-tables.ts';

async function loadGraphics(): Promise<Graphics | undefined> {
  let canvasKit: typeof import('@napi-rs/canvas');
  try {
    canvasKit = await import('@napi-rs/canvas');
  } catch {
    return undefined; // Not installed on this system: graphics tools report that they are unavailable.
  }
  const { createCanvas, loadImage } = canvasKit;

  const create = (width: number, height: number): Surface => {
    const canvas = createCanvas(width, height);
    return {
      width,
      height,
      context: canvas.getContext('2d') as unknown as OffscreenCanvasRenderingContext2D,
      source: canvas as unknown as CanvasImageSource,
    };
  };

  return {
    create,
    async decode(bytes) {
      checkImageBytes(bytes, 'This image');
      let image: Awaited<ReturnType<typeof loadImage>>;
      try {
        image = await loadImage(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      } catch {
        throw new ToolError('This file is not an image that can be read');
      }
      const surface = create(image.width, image.height);
      surface.context.drawImage(image as unknown as CanvasImageSource, 0, 0);
      return surface;
    },
    async encode(surface, format, quality) {
      const canvas = surface.source as unknown as import('@napi-rs/canvas').Canvas;
      const q = Math.round(Math.min(1, Math.max(0, quality ?? 0.9)) * 100);
      if (format === 'png') return new Uint8Array(await canvas.encode('png'));
      if (format === 'avif') return new Uint8Array(await canvas.encode('avif', { quality: q }));
      return new Uint8Array(await canvas.encode(format, q));
    },
  };
}

/** The data directories inside the installed pdfjs-dist package, as file paths (pdf.js reads them with fs in Node). */
function pdfAssets(): PdfAssets | undefined {
  try {
    const root = fileURLToPath(new URL('../../', import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs')));
    return { standardFontDataUrl: `${root}standard_fonts/`, cMapUrl: `${root}cmaps/`, wasmUrl: `${root}wasm/`, iccUrl: `${root}iccs/` };
  } catch {
    return undefined;
  }
}

let cached: Promise<Platform> | undefined;

export function nodePlatform(): Promise<Platform> {
  const pdfReader = () => import('pdfjs-dist/legacy/build/pdf.mjs') as unknown as Promise<PdfReader>;
  cached ??= loadGraphics().then((graphics) => {
    const assets = pdfAssets();
    // Rendering needs both a canvas and the pdf.js data files; pdf.js creates its own canvases from @napi-rs/canvas.
    // Media tools use the system ffmpeg; when it is missing they say how to install it.
    const media = nodeMedia();
    // Document conversion uses a pandoc.wasm or pandoc program found on this system; when neither is there it says how to get one.
    const pandoc = nodePandoc();
    // Breach checks go straight to Have I Been Pwned, with padding, and only when asked for.
    const pwnedRange = (prefix: string) => fetchPwnedRange(prefix);
    // The word list sits in src/data (dist/data once built) beside this file's folder.
    const wordList = () => readFile(new URL('../data/words.txt', import.meta.url), 'utf8');
    // Exchange-rate tables come from gruntkit.com/api/rates (whole tables only), when a currency tool runs without --rates.
    const exchangeRates = cachedRates((path) => fetchRates(path));
    const cpiInflation = () => readFile(new URL('../data/cpi-inflation.txt', import.meta.url), 'utf8');
    const babyNames = () => readFile(new URL('../data/baby-names.txt', import.meta.url), 'utf8');
    const icons = () => readFile(new URL('../data/lucide-icons.txt', import.meta.url), 'utf8');
    // OpenPGP.js as published (dist/node/openpgp.mjs), loaded only when a PGP tool runs (downloaded then if needed; see on-demand.ts).
    const openpgp = () => importOnDemand<typeof import('openpgp')>('openpgp');
    const pronunciations = () => readFile(new URL('../data/cmudict-rhymes.txt', import.meta.url), 'utf8');
    // The native TypeScript compiler, started only when a check runs (see typescript.ts).
    // sql.js finds its .wasm file beside its own script; it is downloaded on first use if needed (see on-demand.ts).
    let sql: Promise<SqlJs> | undefined;
    const sqlite = () => (sql ??= importOnDemand<{ default: () => Promise<SqlJs> }>('sql.js').then((mod) => mod.default()).catch((error: unknown) => { sql = undefined; throw error; }));
    const jq = nodeJq;
    // WebAssembly libraries (libheif, libjxl, OpenJPEG, ImageMagick, OpenCV, qpdf) from node_modules, each started on first use.
    const libraries = nodeLibraries;
    const wordnet = () => readFile(new URL('../data/wordnet.txt', import.meta.url), 'utf8');
    // Harper runs when the harper.js package is installed; Hunspell dictionaries come from the dictionary-* packages.
    const grammar = nodeGrammar();
    const spellDictionary = nodeSpellDictionary;
    // Offline translation runs bergamot-translator in a worker thread when the models have been downloaded.
    const translator = nodeTranslator();
    // The AI image tools run onnxruntime-web in a worker thread; it and each model are downloaded on first use.
    const inference = nodeInference();
    // Assimp, Open CASCADE, LibreDWG, RNNoise and SpessaSynth run in a worker thread, loaded when a tool first needs one.
    const heavy = nodeHeavy();
    // HarfBuzz's subsetter, a 680 KB .wasm file in the harfbuzzjs package, compiled when a subset is first made.
    let hb: Promise<WebAssembly.Module> | undefined;
    const harfbuzzSubset = () => (hb ??= readFile(new URL(import.meta.resolve('harfbuzzjs/dist/harfbuzz-subset.wasm'))).then((bytes) => WebAssembly.compile(bytes)).catch((error: unknown) => { hb = undefined; throw error; }));
    // fontTools in Pyodide, in a worker thread, for otf-to-ttf (Pyodide and the wheel are downloaded on first use).
    const fontTools = nodeFontTools();
    // DB-IP Lite tables for ip-geolocation-offline, downloaded once from gruntkit.com and checked.
    const ipTables = nodeIpTables;
    const shared = { pdfReader, media, pandoc, pwnedRange, exchangeRates, cpiInflation, wordList, babyNames, icons, openpgp, pronunciations, typescriptCheck, symbolic: nodeSymbolic, stylesheets: nodeStylesheets, sqlite, jq, regexTimer: nodeRegexTimer, libraries, wordnet, grammar, spellDictionary, translator, heavy, inference, harfbuzzSubset, fontTools, ipTables };
    return graphics ? { graphics, ...shared, ...(assets ? { pdfAssets: assets } : {}) } : shared;
  });
  return cached;
}
