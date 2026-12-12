// Runs Harper (harper.js) on its own thread for nodeGrammar in language.ts. harper.js keeps one
// WebAssembly instance per process (or thread), and once Rust code in it panics the instance is
// broken for good: every later call fails with "recursive use of an object". Running it here lets
// nodeGrammar end the thread after a failure and start a fresh instance for the next check.
import { parentPort } from 'node:worker_threads';
import { UnsupportedError } from '../errors.ts';
import { harperGrammar } from '../engines/language/harper.ts';
import { importOnDemand } from './on-demand.ts';
import type { Grammar, GrammarLint } from '../platform.ts';

export type GrammarRequest = { id: number; text: string; options: Parameters<Grammar['check']>[1] };
export type GrammarReply =
  | { id: number; ok: true; lints: GrammarLint[] }
  /** `load`: Harper could not be started; `check`: it failed on this text and this thread is now unusable. */
  | { id: number; ok: false; stage: 'load' | 'check'; message: string };

// Harper's panic hook writes the panic and a long WebAssembly stack with console.error; the
// failure is reported to the caller instead, so nothing else on this thread needs the console.
console.error = () => {};

let loaded: Promise<Grammar> | undefined;
const load = () => (loaded ??= Promise.all([importOnDemand<typeof import('harper.js')>('harper.js'), importOnDemand<typeof import('harper.js/binaryInlined')>('harper.js/binaryInlined')])
  .then(([harper, { binaryInlined }]) => harperGrammar(harper, binaryInlined))
  .catch((error: unknown) => { loaded = undefined; throw error; }));

parentPort!.on('message', async ({ id, text, options }: GrammarRequest) => {
  let grammar: Grammar;
  try {
    grammar = await load();
  } catch (error) {
    const message = error instanceof UnsupportedError ? error.message : `Grammar checking needs Harper (harper.js 3.2.0), which could not be started: ${(error as Error).message}`;
    parentPort!.postMessage({ id, ok: false, stage: 'load', message } satisfies GrammarReply);
    return;
  }
  try {
    parentPort!.postMessage({ id, ok: true, lints: await grammar.check(text, options) } satisfies GrammarReply);
  } catch (error) {
    parentPort!.postMessage({ id, ok: false, stage: 'check', message: error instanceof Error ? error.message : String(error) } satisfies GrammarReply);
  }
});
