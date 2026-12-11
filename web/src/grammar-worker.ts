// A module worker that runs Harper (harper.js, Apache-2.0), the grammar checker, off the page's
// main thread. On the first request it downloads Harper's WebAssembly (about 20 MB) from this
// site, reporting progress, and starts it once.
import * as harper from 'harper.js';
import { harperGrammar } from '../../src/engines/language/harper.ts';
import type { Grammar, GrammarLint } from '../../src/platform.ts';
import { download } from './download.ts';

export type Request = { id: number; url: string; text: string; options: Parameters<Grammar['check']>[1] };
export type Reply =
  | { id: number; ok: true; lints: GrammarLint[] }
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
  try {
    const lints = await (await load(url)).check(text, options);
    scope.postMessage({ id, ok: true, lints });
  } catch (error) {
    scope.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) });
  }
};
