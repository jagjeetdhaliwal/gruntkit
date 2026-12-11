// The language capabilities in Node: Harper for grammar and Hunspell dictionaries for spelling.
import { existsSync, readFileSync } from 'node:fs';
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
import { MODELS_VERSION } from '../engines/language/translate-models.ts';
import type { Grammar, Translator } from '../platform.ts';

/**
 * Harper from the harper.js package (Apache-2.0), with its WebAssembly inlined so no file has to be
 * fetched. harper.js is about 95 MB installed, so it is not a dependency of gruntkit: install it
 * beside gruntkit (npm install harper.js@3.2.0) to check grammar from the command line or MCP.
 */
export function nodeGrammar(): Grammar {
  let loaded: Promise<Grammar> | undefined;
  const load = () => (loaded ??= Promise.all([import('harper.js'), import('harper.js/binaryInlined')])
    .then(([harper, { binaryInlined }]) => harperGrammar(harper, binaryInlined))
    .catch(() => { loaded = undefined; throw new UnsupportedError('Grammar checking needs Harper: install it with npm install harper.js@3.2.0 next to gruntkit'); }));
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

/** The folder holding the gzipped models: GRUNTKIT_TRANSLATE_MODELS, the cache folder, or vendor-build/ in a checkout. */
function modelsDir(): string | undefined {
  const candidates = [process.env.GRUNTKIT_TRANSLATE_MODELS, translateModelsCacheDir(), fileURLToPath(new URL(`../../vendor-build/translate-models/${MODELS_VERSION}/`, import.meta.url))];
  return candidates.find((dir): dir is string => !!dir && existsSync(join(dir, 'vocab.esen.spm.gz')));
}

/**
 * bergamot-translator's worker script in a worker thread. The script is CommonJS inside an ES-module
 * package, so it runs from its text, told the folder its WebAssembly is in.
 */
function startWorker() {
  const dir = fileURLToPath(new URL('./worker/', import.meta.resolve('@browsermt/bergamot-translator')));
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

export function nodeTranslator(): Translator {
  let translator: Translator | undefined;
  return {
    translate(pair, text) {
      const dir = modelsDir();
      if (!dir) throw new UnsupportedError(`Offline translation needs the Firefox Translations models (MPL-2.0, about 90 MB for six pairs). In a Gruntkit checkout run node scripts/fetch-translation-models.ts --cache, or set GRUNTKIT_TRANSLATE_MODELS to a folder that holds them (looked for in ${translateModelsCacheDir()})`);
      translator ??= bergamotTranslator(startWorker, async (name) => {
        const bytes = gunzipSync(await readFile(join(dir, `${name}.gz`)));
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      });
      return translator.translate(pair, text);
    },
  };
}
