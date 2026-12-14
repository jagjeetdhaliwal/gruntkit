// What differs between Node and browsers, handed to engines as their second
// argument. Engines stay portable by asking for a capability instead of
// importing a Node or DOM API. Every capability is optional: an engine that
// needs one calls `need()` and the caller gets a clear error when it is absent.

import { UnsupportedError } from './errors.ts';
import type { Args, ToolResult } from './registry.ts';
import type { SymbolicKind } from './engines/calc/cas.ts';
import type { HeavyResults, JobOf as HeavyJobOf, Kind as HeavyKind } from './engines/heavy/jobs.ts';

/** The stylesheet languages compiled by the reference compilers (engines/cssgen/preprocess.ts). */
export type StylesheetLanguage = 'scss' | 'less';
/** Longest one stylesheet compile may take: an @while whose condition stays true never ends. */
export const STYLESHEET_LIMIT_MS = 15_000;
/** The most memory one stylesheet compile may use where that can be limited (Node worker threads). */
export const STYLESHEET_MEMORY_MB = 512;

/** What one jq run printed; exitCode is jq's own. */
export interface JqRun { stdout: string; stderr: string; exitCode: number; version: string }

/** Longest one jq run may take: some filters, such as last(repeat(1)), never end. */
export const JQ_LIMIT_MS = 10_000;
export const jqTimeout = (): string => `jq was still running after ${JQ_LIMIT_MS / 1000} seconds, so it was stopped; the filter may never end (for example repeat or recurse without a limit)`;

/**
 * A caller's regular expression and the texts it will be run over. A pattern such as ^(a+)+$
 * backtracks for ever on some text, and a running JavaScript regular expression cannot be
 * interrupted, so such jobs are first run off the main thread (see engines/patterns.ts).
 */
export interface RegexJob { source: string; flags: string; inputs: string[] }
/** Longest the caller's regular expressions may take over all of a tool's input together. */
export const REGEX_LIMIT_MS = 3_000;

export type ImageFormat = 'png' | 'jpeg' | 'webp' | 'avif';

/** A drawing surface with the standard Canvas 2D API (an OffscreenCanvas in browsers). */
export interface Surface {
  readonly width: number;
  readonly height: number;
  readonly context: OffscreenCanvasRenderingContext2D;
  /** What `context.drawImage` accepts for this surface. */
  readonly source: CanvasImageSource;
}

export interface Graphics {
  /** Decode an image file (PNG, JPEG, WebP, GIF first frame, and what else the platform reads) onto a new surface. */
  decode(bytes: Uint8Array): Promise<Surface>;
  /** A blank, fully transparent surface. */
  create(width: number, height: number): Surface;
  /** Encode a surface. `quality` is 0-1 and applies to lossy formats. Throws ToolError if the platform cannot write the format. */
  encode(surface: Surface, format: ImageFormat, quality?: number): Promise<Uint8Array>;
}

/** OpenPGP.js (LGPL-3.0-or-later), loaded unmodified; see src/data/README.md. */
export type OpenPgp = typeof import('openpgp');

/** The pdf.js library, which reads and renders PDFs. Each platform loads its own build. */
export type PdfReader = typeof import('pdfjs-dist');

/**
 * Where pdf.js finds the data files it needs to draw pages. Each value is a directory location that ends in
 * "/": a URL in browsers, a file path in Node. They are passed to `getDocument` under the same names.
 */
export interface PdfAssets {
  /** The 14 standard fonts, for PDFs that name Helvetica, Times and so on without embedding them. */
  standardFontDataUrl: string;
  /** Predefined CMaps, for CJK text in fonts that rely on them. */
  cMapUrl: string;
  /** WebAssembly decoders for JPEG 2000 and JBIG2 images and colour management. */
  wasmUrl: string;
  /** ICC profiles for CMYK conversion. */
  iccUrl: string;
}

export interface Platform {
  graphics?: Graphics;
  /** Loads pdf.js on first use. */
  pdfReader?: () => Promise<PdfReader>;
  /** Present when pages can be rendered to pixels (see engines/pdf/render.ts); reading text does not need it. */
  pdfAssets?: PdfAssets;
  /** FFmpeg: the system binaries in Node, ffmpeg.wasm in browsers (see engines/media/). */
  media?: Media;
  /**
   * How a long run is going, for the person waiting ("Rendering page 3 of 120…"): the web page shows it in its
   * status line. Optional: engines call it as `platform.progress?.(…)`.
   */
  progress?: (text: string) => void;
  /**
   * Pandoc, for document conversion (see engines/pandoc/): in browsers, the official pandoc.wasm in a worker,
   * downloaded when a conversion first runs; in Node, a pandoc.wasm run with node:wasi or a pandoc program.
   */
  pandoc?: Pandoc;
  /**
   * Have I Been Pwned's Pwned Passwords range for a 5-character upper-case SHA-1 prefix: lines of
   * "SUFFIX:COUNT", padded with count-0 lines. Node asks api.pwnedpasswords.com; browsers ask this
   * site's /api/pwned/<prefix>, which asks it for them (see engines/convert/pwned.ts).
   */
  pwnedRange?: (prefix: string) => Promise<string>;
  /**
   * A whole exchange-rate table from gruntkit.com/api/rates (web/worker.js, from Frankfurter), as JSON
   * text. `path` is "" for the latest rates, "YYYY-MM-DD" for a past day, or "series/<BASE>/<RANGE>"
   * for a run of days (see engines/money/currency.ts). Node asks https://gruntkit.com; browsers ask the
   * site they are on. Nothing a person typed is sent: only which table.
   */
  exchangeRates?: (path: string) => Promise<string>;
  /** Annual consumer-price inflation by country from the World Bank (see src/data/README.md): read from disk in Node, fetched on first use in browsers. */
  cpiInflation?: () => Promise<string>;
  /** The ENABLE word list in its front-coded form (see src/data/README.md): read from disk in Node, fetched on first use in browsers. */
  wordList?: () => Promise<string>;
  /** US baby-name counts from the SSA in compact text form (see src/data/README.md): read from disk in Node, fetched on first use in browsers. */
  babyNames?: () => Promise<string>;
  /**
   * OpenPGP.js, loaded on first use: the package's own Node build in Node; on the website, the package's
   * browser build served byte for byte as a separate file.
   */
  openpgp?: () => Promise<OpenPgp>;
  /** The Lucide icon set in compact text form (see src/data/README.md): read from disk in Node, fetched on first use in browsers. */
  icons?: () => Promise<string>;
  /** Rhyme sounds and syllable counts from the CMU Pronouncing Dictionary (see src/data/README.md): read from disk in Node, fetched on first use in browsers. */
  pronunciations?: () => Promise<string>;
  /**
   * Type-checks a TypeScript project. Node runs the native TypeScript 7 compiler (`tsc --noEmit`) on a
   * temporary copy of the files; browsers run TypeScript 5.9, the last JavaScript release, loaded on first
   * use with only the lib files the options need. Both report diagnostics the same way.
   */
  typescriptCheck?: (job: TypeScriptJob) => Promise<TypeScriptRun>;
  /**
   * Runs a symbolic-maths job (engines/calc/cas.ts) in a worker and stops it after a time limit, as some
   * inputs send the algebra into a search that would otherwise never end. Without it, jobs run in-thread.
   */
  symbolic?: (kind: SymbolicKind, args: Args) => Promise<ToolResult>;
  /**
   * Compiles SCSS or Less (engines/cssgen/preprocess.ts) in a worker that is stopped after
   * STYLESHEET_LIMIT_MS or, in Node, past STYLESHEET_MEMORY_MB, so a stylesheet that loops for ever
   * cannot take down a long-running server. Without it, compiles run in-thread.
   */
  stylesheets?: (language: StylesheetLanguage, args: Args) => Promise<ToolResult>;
  /** SQLite compiled to WebAssembly by sql.js (MIT), loaded on first use: from disk in Node, its .wasm fetched in browsers. */
  sqlite?: () => Promise<SqlJs>;
  /** Runs jq 1.8 (jq-wasm, MIT) once, off the main thread, stopped after JQ_LIMIT_MS: a worker thread in Node, a Web Worker in browsers. */
  jq?: (input: string, filter: string, flags: string[]) => Promise<JqRun>;
  /**
   * Runs every match of each job's pattern over each of its inputs, in order, on a worker thread (a
   * Web Worker in browsers) that is stopped after `limitMs`. Resolves with the index of the job still
   * running when it was stopped, or -1 when all finished. Without it, patterns run unguarded.
   */
  regexTimer?: (jobs: RegexJob[], limitMs: number) => Promise<number>;
  /**
   * WebAssembly builds of image, vision and PDF libraries, each started on first use (see
   * engines/wasm/): read from node_modules in Node; in browsers, files of this site's own,
   * downloaded only when a tool that needs one runs.
   */
  libraries?: Libraries;
  /**
   * Harper (harper.js, Apache-2.0), the English grammar checker, loaded on first use: in browsers its
   * WebAssembly runs in a worker; in Node, the harper.js package when it is installed.
   */
  grammar?: Grammar;
  /** A Hunspell dictionary (.aff and .dic) for a language code from engines/language/dictionaries.ts, loaded on first use. */
  spellDictionary?: (language: string) => Promise<{ aff: Uint8Array; dic: Uint8Array }>;
  /** WordNet 3.1 in the compact form built by scripts/build-thesaurus.ts (see src/data/README.md): read from disk in Node, fetched on first use in browsers. */
  wordnet?: () => Promise<string>;
  /** Offline machine translation with the Firefox Translations models (browsers only; see engines/language/translate.ts). */
  translator?: Translator;
  /**
   * The heavier converters, each loaded when a tool first needs it and run off the main thread with a time
   * limit: Assimp, Open CASCADE, LibreDWG, RNNoise and SpessaSynth (see engines/heavy/jobs.ts).
   */
  heavy?: Heavy;
  /**
   * Neural-network models (engines/vision-ai/models.ts) run by ONNX Runtime off the main thread:
   * onnxruntime-web in a Web Worker in browsers (WebGPU when there is one, otherwise WebAssembly),
   * and its WebAssembly build in a worker thread in Node. Each model is downloaded on first use and
   * checked against its pinned SHA-256.
   */
  inference?: Inference;
  /**
   * HarfBuzz's font subsetter (hb-subset, MIT) from the harfbuzzjs package: a WebAssembly module with no
   * imports, compiled on first use. Read from node_modules in Node; a file of this site's own in browsers.
   */
  harfbuzzSubset?: () => Promise<WebAssembly.Module>;
  /**
   * fontTools 4.62 run with Pyodide, off the main thread and stopped after FONTTOOLS_LIMIT_MS: a Web Worker in
   * browsers, a worker thread in Node (see engines/design/fonttools.ts). Its wheel is fetched on first use.
   */
  fontTools?: FontTools;
  /**
   * The DB-IP Lite tables (engines/developer/dbip.ts) from /vendor/dbip/<version>/: fetched from this site in
   * browsers; downloaded once into the cache in Node. Nothing a person typed is sent, only which file or block.
   */
  ipTables?: IpTables;
}

export interface IpTables {
  /** A whole file (country.bin.gz or city-index.bin), checked against its pinned size and SHA-256. */
  file(name: string): Promise<Uint8Array>;
  /** `length` bytes at `offset` of city-ranges.bin or city-places.bin; the engine checks each block against the index. */
  piece(name: string, offset: number, length: number): Promise<Uint8Array>;
}

export interface FontTools {
  /** A CFF-flavoured OpenType font rebuilt with TrueType outlines. Throws ToolError for fonts it cannot convert. */
  otfToTtf(font: Uint8Array, maxError: number, name: string): Promise<{ bytes: Uint8Array; glyphs: number }>;
}

export interface Heavy {
  /** Runs one job. Throws ToolError when the input cannot be converted, UnsupportedError when the library cannot be loaded. */
  run<K extends HeavyKind>(job: HeavyJobOf<K>): Promise<HeavyResults[K]>;
}

export type { TensorData } from './engines/vision-ai/host.ts';

export interface Inference {
  /**
   * Runs one ONNX file of a model with the given inputs and returns its outputs (only those named
   * in `outputs`, when given). Throws
   * UnsupportedError when the model cannot be downloaded, ToolError when the run fails or times out.
   */
  run(model: import('./engines/vision-ai/models.ts').ModelName, file: string, feeds: Record<string, import('./engines/vision-ai/host.ts').TensorData>, outputs?: string[]): Promise<Record<string, import('./engines/vision-ai/host.ts').TensorData>>;
  /** Another file of a model, such as a vocabulary, downloaded and checked like the model files. */
  file(model: import('./engines/vision-ai/models.ts').ModelName, name: string): Promise<Uint8Array>;
}

/** One problem Harper found. Offsets count UTF-16 code units, as JavaScript strings do. */
export interface GrammarLint {
  start: number;
  end: number;
  /** Harper's category, such as "Spelling" or "Agreement". */
  kind: string;
  message: string;
  suggestions: { kind: 'replace' | 'remove' | 'insert-after'; text: string }[];
}

export interface Grammar {
  check(text: string, options: { dialect: 'american' | 'british' | 'australian' | 'canadian' | 'indian'; markdown: boolean }): Promise<GrammarLint[]>;
}

export interface Translator {
  /** Translates plain text with one model pair, such as "enes". Throws UnsupportedError when the models cannot be loaded. */
  translate(pair: string, text: string): Promise<string>;
}

/** The parts of sql.js the SQL tools use. */
export interface SqlJs {
  Database: new (data?: Uint8Array) => SqlDatabase;
}
/** A bigint only for integers read with useBigInt (or bound as such): sql.js otherwise reads every integer as a double. */
export type SqlValue = number | bigint | string | Uint8Array | null;
export interface SqlStatement {
  step(): boolean;
  get(params?: SqlValue[] | null, config?: { useBigInt?: boolean }): SqlValue[];
  getColumnNames(): string[];
  free(): boolean;
}
export interface SqlDatabase {
  exec(sql: string, params?: SqlValue[] | null, config?: { useBigInt?: boolean }): { columns: string[]; values: SqlValue[][] }[];
  run(sql: string, params?: SqlValue[]): unknown;
  prepare(sql: string): { run(params?: SqlValue[]): void; free(): boolean };
  /** Each statement of a script in turn, prepared; the iterator frees each one as it moves on. */
  iterateStatements(sql: string): IterableIterator<SqlStatement>;
  export(): Uint8Array;
  getRowsModified(): number;
  close(): void;
}

/** An image decoded to 8-bit RGBA, rows top to bottom. */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

/** libheif-js: libheif (LGPL-3.0) with the libde265 HEVC decoder. Only what the engines call is typed. */
export interface HeifLib {
  HeifDecoder: new () => { decode(bytes: Uint8Array): HeifImageHandle[] };
}
export interface HeifImageHandle {
  get_width(): number;
  get_height(): number;
  is_primary(): boolean;
  has_alpha_channel(): boolean;
  display(target: { data: Uint8ClampedArray; width: number; height: number }, done: (result: unknown) => void): void;
}

/** libjxl (BSD-3-Clause) as built by @jsquash/jxl. */
export interface JxlDecoder {
  decode(bytes: Uint8Array): { width: number; height: number; data: Uint8ClampedArray } | null;
}
export interface JxlEncoder {
  /** Null when it fails (out of memory). The browser's runs in a worker, so it answers later. */
  encode(data: Uint8ClampedArray, width: number, height: number, options: Record<string, unknown>): Uint8Array | null | Promise<Uint8Array | null>;
}

/** OpenJPEG's decoder (BSD-2-Clause) as built by @cornerstonejs/codec-openjpeg. */
export interface OpenJpegLib {
  J2KDecoder: new () => {
    getEncodedBuffer(length: number): Uint8Array;
    decode(): void;
    getFrameInfo(): { width: number; height: number; bitsPerSample: number; componentCount: number; isSigned: boolean };
    getDecodedBuffer(): Uint8Array;
    getColorSpace?(): number;
    delete(): void;
  };
}

/** qpdf (Apache-2.0) compiled with Emscripten: a fresh instance for each command, as its main() runs once. */
export interface QpdfInstance {
  FS: { writeFile(path: string, data: Uint8Array): void; readFile(path: string): Uint8Array; unlink(path: string): void };
  callMain(args: string[]): number;
  /** What qpdf printed to standard output and standard error, one string per line. */
  output: string[];
}

export interface Libraries {
  heif(): Promise<HeifLib>;
  jxlDecoder(): Promise<JxlDecoder>;
  jxlEncoder(): Promise<JxlEncoder>;
  openjpeg(): Promise<OpenJpegLib>;
  /** magick-wasm: ImageMagick with LibRaw, OpenEXR and its other format libraries, ready to use. */
  magick(): Promise<typeof import('@imagemagick/magick-wasm')>;
  /** OpenCV.js (Apache-2.0), ready to use. Its API is large and untyped here. */
  opencv(): Promise<OpenCv>;
  qpdf(): Promise<QpdfInstance>;
  /**
   * DjVu.js (GPL-2.0-or-later), which is not bundled: browsers fetch it from this site's
   * /vendor/djvujs/; Node needs a downloaded copy (see src/node/libraries.ts).
   */
  djvu(): Promise<DjVuLib>;
}

/** The DjVu.js library: only what the engines call is typed. */
export interface DjVuLib {
  VERSION: string;
  Document: new (buffer: ArrayBuffer) => {
    getPagesQuantity(): number;
    getPage(number: number): Promise<{
      getImageData(rotate?: boolean): { width: number; height: number; data: Uint8ClampedArray };
      getDpi(): number;
      getText?(): string;
    }>;
  };
}

/** OpenCV.js ships no usable types; engines/images/vision.ts keeps its use of the API in one place. */
export type OpenCv = any;

/** A TypeScript project to check: source files with paths relative to its top folder, and the options a tsconfig.json would hold. */
export interface TypeScriptJob {
  /** Paths use "/" and stay inside the top folder, such as "src/app.ts". */
  files: { path: string; text: string }[];
  /** As written in tsconfig.json: { "target": "es2022", "lib": ["dom"] ... }. */
  compilerOptions: Record<string, unknown>;
}

export interface TypeScriptDiagnostic {
  /** Path relative to the project's top folder, "tsconfig.json" for a problem with the options, or null for one that belongs to no file. */
  file: string | null;
  /** 1-based; null when file is null. */
  line: number | null;
  column: number | null;
  /** Such as "TS2322". */
  code: string;
  category: 'error' | 'warning' | 'message';
  /** The compiler's message; a chain of reasons follows on new lines, indented two spaces per level as tsc prints it. */
  message: string;
}

export interface TypeScriptRun {
  /** The compiler's version, such as "7.0.2" or "5.9.3". */
  version: string;
  diagnostics: TypeScriptDiagnostic[];
}

/** A file in a media job's working directory. */
export interface MediaFile {
  name: string;
  bytes: Uint8Array;
}

export interface MediaJob {
  /** Written to an empty working directory first. Names are plain file names chosen by the engine. */
  inputs: MediaFile[];
  /** ffmpeg argument lists, without the program name, run in order in that directory. A later one can read what an earlier one wrote. */
  commands: string[][];
}

export interface Media {
  /** Runs a job and returns every file the commands created, sorted by name. Throws ToolError when ffmpeg fails. */
  run(job: MediaJob): Promise<MediaFile[]>;
  /** `ffprobe -show_format -show_streams` as parsed JSON; `countFrames` adds nb_read_frames to each stream. */
  probe(file: MediaFile, options?: { countFrames?: boolean }): Promise<unknown>;
}

/** One document conversion. Every field has been checked by the engine (formats from a fixed list). */
export interface PandocJob {
  /** Pandoc's names for the formats, such as "markdown" and "docx". */
  from: string;
  to: string;
  /** The document. Its name is chosen by the engine and is the name pandoc sees. */
  input: MediaFile;
  /** A file for pandoc to write instead of standard output (always, for Word, ODT, EPUB and PowerPoint). */
  output?: string;
  /** A zip to collect the pictures of a Word, ODT or EPUB input into; references in the output point into it. */
  extractMedia?: string;
  standalone: boolean;
  toc: boolean;
  wrap: 'auto' | 'none' | 'preserve';
  /** The document's title metadata; empty leaves it out. */
  title: string;
}

export interface PandocRun {
  /** What pandoc wrote to standard output: the result when no output file was asked for. */
  text: string;
  /** The output file and the media zip, when pandoc wrote them. */
  files: MediaFile[];
  /** pandoc's warnings, one line each. */
  warnings: string[];
  /** The pandoc that ran, such as "3.14". */
  version: string;
}

export interface Pandoc {
  /** Runs one conversion. Throws ToolError when pandoc rejects the input, UnsupportedError when pandoc is not available. */
  convert(job: PandocJob): Promise<PandocRun>;
}

/** Largest surface engines should create, in pixels, to stay inside browser canvas limits. */
export const MAX_SURFACE_PIXELS = 64_000_000;

export function need<K extends keyof Platform>(platform: Platform, capability: K): NonNullable<Platform[K]> {
  const value = platform[capability];
  if (!value) throw new UnsupportedError(`This tool needs "${capability}" support, which is not available in this environment`);
  return value as NonNullable<Platform[K]>;
}
