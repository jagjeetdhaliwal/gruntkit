// The language capabilities in Node: Harper for grammar, Hunspell dictionaries for spelling, and
// bergamot-translator with the Firefox Translations models for offline translation. Harper and
// bergamot-translator are downloaded on first use (see on-demand.ts); so is each language pair's
// models, from gruntkit.com, checked against the SHA-256 pinned in translate-models.ts.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { UnsupportedError } from '../errors.ts';
import { bergamotTranslator } from '../engines/language/bergamot.ts';
import { harperGrammar } from '../engines/language/harper.ts';
import { SPELL_LANGUAGES, type SpellLanguageCode } from '../engines/language/dictionaries.ts';
import { MODELS_VERSION, PAIRS } from '../engines/language/translate-models.ts';
import { importOnDemand, resolveOnDemand } from './on-demand.ts';
import type { Grammar, Translator } from '../platform.ts';

/**
 * Harper from the harper.js package (Apache-2.0), with its WebAssembly inlined so no file has to be
 * fetched. harper.js is about 95 MB installed, so it is not a dependency of gruntkit: it is used from
 * beside gruntkit if installed there, otherwise downloaded once on first use (see on-demand.ts).
 */
export function nodeGrammar(): Grammar {
  let loaded: Promise<Grammar> | undefined;
  const load = () => (loaded ??= Promise.all([importOnDemand<typeof import('harper.js')>('harper.js'), importOnDemand<typeof import('harper.js/binaryInlined')>('harper.js/binaryInlined')])
    .then(([harper, { binaryInlined }]) => harperGrammar(harper, binaryInlined))
    .catch((error: unknown) => { loaded = undefined; throw error instanceof UnsupportedError ? error : new UnsupportedError(`Grammar checking needs Harper (harper.js 3.2.0), which could not be started: ${(error as Error).message}`); }));
  return { check: async (text, options) => (await load()).check(text, options) };
}

/** A language's .aff and .dic, read from its dictionary-* package. */
export async function nodeSpellDictionary(language: string): Promise<{ aff: Uint8Array; dic: Uint8Array }> {
  const entry = SPELL_LANGUAGES[language as SpellLanguageCode];
  if (!entry) throw new UnsupportedError(`There is no dictionary for "${language}"`);
  let folder: URL;
  try {
    folder = new URL('./', import.meta.resolve(entry.pkg));
  } catch {
    throw new UnsupportedError(`The ${entry.name} dictionary (${entry.pkg}) is not installed`);
  }
  const [aff, dic] = await Promise.all([readFile(new URL('index.aff', folder)), readFile(new URL('index.dic', folder))]);
  return { aff, dic };
}

/** Where an installed gruntkit looks for the translation models: ~/.cache/gruntkit/translate-models/<version>/. */
export function translateModelsCacheDir(): string {
  const base = process.env.XDG_CACHE_HOME || (process.platform === 'win32' && process.env.LOCALAPPDATA) || join(homedir(), '.cache');
  return join(base, 'gruntkit', 'translate-models', MODELS_VERSION);
}

/** Where the gzipped models are looked for: GRUNTKIT_TRANSLATE_MODELS, the cache folder, then vendor-build/ in a checkout. */
function modelDirs(): string[] {
  return [process.env.GRUNTKIT_TRANSLATE_MODELS, translateModelsCacheDir(), fileURLToPath(new URL(`../../vendor-build/translate-models/${MODELS_VERSION}/`, import.meta.url))].filter((dir): dir is string => !!dir);
}

/**
 * bergamot-translator's worker script in a worker thread. The script is CommonJS inside an ES-module
 * package, so it runs from its text, told the folder its WebAssembly is in.
 */
function startWorker(entry: string) {
  const dir = fileURLToPath(new URL('./worker/', entry));
  const code = `var __dirname = ${JSON.stringify(dir)}; var __filename = ${JSON.stringify(join(dir, 'translator-worker.js'))};\n${readFileSync(join(dir, 'translator-worker.js'), 'utf8')}`;
  const worker = new Worker(code, { eval: true });
  return {
    post: (message: unknown, transfer: ArrayBuffer[] = []) => worker.postMessage(message, transfer),
    listen: (handler: (data: { id: number; result?: unknown; error?: { message?: string } }) => void) => { worker.on('message', handler); },
    // The worker keeps the process running only while it has work to answer.
    hold: (busy: boolean) => (busy ? worker.ref() : worker.unref()),
    onFailure: (handler: (error: Error) => void) => { worker.on('error', handler); },
    terminate: () => void worker.terminate(),
  };
}

/** Where the models are downloaded from: this site's copy of the Firefox Translations models. */
export const MODELS_ORIGIN = 'https://gruntkit.com';
const MODEL_SHA256 = new Map(Object.values(PAIRS).flat().map((file) => [file.name, file.sha256]));
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/**
 * One model file, unpacked: from the first folder that has it, otherwise downloaded once into the
 * cache folder. Every file is checked against its pinned SHA-256 before use.
 */
export async function modelFile(name: string, dirs: string[] = modelDirs()): Promise<Uint8Array> {
  const expected = MODEL_SHA256.get(name);
  if (!expected) throw new UnsupportedError(`${name} is not one of the translation model files`);
  for (const dir of dirs) {
    const path = join(dir, `${name}.gz`);
    if (!existsSync(path)) continue;
    const bytes = gunzipSync(await readFile(path));
    if (sha256(bytes) === expected) return bytes;
  }
  if (process.env.GRUNTKIT_NO_DOWNLOAD) {
    throw new UnsupportedError(`Offline translation needs the Firefox Translations models (MPL-2.0, about 90 MB for six pairs), which are downloaded on first use, but GRUNTKIT_NO_DOWNLOAD is set. Set GRUNTKIT_TRANSLATE_MODELS to a folder that holds them, or put them in ${translateModelsCacheDir()}`);
  }
  const url = `${MODELS_ORIGIN}/vendor/translate-models/${MODELS_VERSION}/${name}.gz`;
  process.stderr.write(`Downloading the translation model file ${name} (once; kept in ${translateModelsCacheDir()})…\n`);
  let packed: Uint8Array;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    packed = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    throw new UnsupportedError(`The translation model ${name} could not be downloaded from ${url} (${(error as Error).message})`);
  }
  const bytes = gunzipSync(packed);
  if (sha256(bytes) !== expected) throw new UnsupportedError(`The downloaded translation model ${name} did not match its pinned SHA-256, so it was not used`);
  const dir = translateModelsCacheDir();
  mkdirSync(dir, { recursive: true });
  const temporary = join(dir, `${name}.gz.${process.pid}.part`);
  writeFileSync(temporary, packed);
  renameSync(temporary, join(dir, `${name}.gz`));
  process.stderr.write(`${name}: ${(packed.length / 1e6).toFixed(1)} MB downloaded and checked.\n`);
  return bytes;
}

export function nodeTranslator(): Translator {
  let translator: Promise<Translator> | undefined;
  const load = () => (translator ??= resolveOnDemand('@browsermt/bergamot-translator', (s) => import.meta.resolve(s))
    .then(({ url }) => bergamotTranslator(() => startWorker(url), async (name) => {
      const bytes = await modelFile(name);
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    }))
    .catch((error: unknown) => { translator = undefined; throw error; }));
  return { translate: async (pair, text) => (await load()).translate(pair, text) };
}
