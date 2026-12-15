// A module worker that runs Harper (harper.js, Apache-2.0), the grammar checker, off the page's
// main thread. On the first request it downloads Harper's WebAssembly (about 20 MB) from this
// site, reporting progress, and starts it once.
import * as harper from 'harper.js';
import { harperGrammar } from '../../src/engines/language/harper.ts';
import { problemOf, type LoadProblem } from '../../src/load-failure.ts';
import type { Grammar, GrammarLint } from '../../src/platform.ts';
import { download } from './download.ts';

export type Request = { id: number; url: string; text: string; options: Parameters<Grammar['check']>[1] };
export type Reply =
  | { id: number; ok: true; lints: GrammarLint[] }
  /** Harper did not arrive or start: what kind of failure it was, for the page to put into words. */
  | { id: number; ok: false; load: LoadProblem }
  | { id: number; ok: false; error: string }
  | { progress: { loaded: number; total: number } };

const scope = self as unknown as { postMessage(message: Reply): void; onmessage: ((event: MessageEvent<Request>) => void) | null };

let grammar: Promise<Grammar> | undefined;

const load = (url: string) => (grammar ??= download(url, { onProgress: (progress) => scope.postMessage({ progress }) })
  .then((bytes) => {
    const blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' }));
    return harperGrammar(harper, harper.createBinaryModuleFromUrl(blobUrl, 'full'));
  })
  .catch((error: unknown) => { grammar = undefined; throw error; }));

scope.onmessage = async (event) => {
  const { id, url, text, options } = event.data;
  let ready: Grammar;
  try {
    ready = await load(url);
  } catch (error) {
    scope.postMessage({ id, ok: false, load: problemOf(error) });
    return;
  }
  try {
    scope.postMessage({ id, ok: true, lints: await ready.check(text, options) });
  } catch (error) {
    scope.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) });
  }
};
