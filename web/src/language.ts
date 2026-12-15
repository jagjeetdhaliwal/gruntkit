// The browser side of the grammar and translation capabilities, loaded only when one of those
// tools runs. Harper runs in a module worker of this site (grammar-worker.ts). Translation runs
// bergamot-translator's own worker script, copied byte for byte to /bergamot/<version>/ by
// scripts/build-catalog.ts, with the models fetched from /vendor/translate-models/<version>/.
import { ToolError, UnsupportedError } from '../../src/errors.ts';
import { bergamotTranslator } from '../../src/engines/language/bergamot.ts';
import { BERGAMOT_VERSION, MODELS_VERSION } from '../../src/engines/language/translate-models.ts';
import { loadFailureMessage, unavailable, workerProblem } from '../../src/load-failure.ts';
import type { Grammar, GrammarLint, Translator } from '../../src/platform.ts';
import harperWasm from '../../node_modules/harper.js/dist/harper_wasm_bg.wasm?url';
import { download, megabytes } from './download.ts';
import type { Reply, Request } from './grammar-worker.ts';

/** Progress for whatever page is listening: the tool page shows it in its status line. */
const announce = (text: string) => dispatchEvent(new CustomEvent('gruntkit:media', { detail: { text } }));

let grammarWorker: Worker | undefined;
let grammarReady = false;
let next = 0;
const pending = new Map<number, { resolve: (lints: GrammarLint[]) => void; reject: (error: Error) => void }>();

function startGrammar(): Worker {
  if (grammarWorker) return grammarWorker;
  if (typeof WebAssembly !== 'object' || typeof Worker !== 'function') throw new UnsupportedError('This browser cannot run Harper: it needs WebAssembly and web workers');
  const worker = new Worker(new URL('./grammar-worker.ts', import.meta.url), { type: 'module', name: 'grammar' });
  worker.onmessage = (event: MessageEvent<Reply>) => {
    const reply = event.data;
    if ('progress' in reply) {
      announce(!reply.progress.total || reply.progress.loaded < reply.progress.total ? `Downloading Harper (once): ${megabytes(reply.progress)}…` : 'Starting Harper…');
      return;
    }
    const entry = pending.get(reply.id);
    if (!entry) return;
    pending.delete(reply.id);
    if (reply.ok) { grammarReady = true; entry.resolve(reply.lints); }
    // Harper did not arrive, or has yet to answer one check: either way it is not here to use, and what it threw is not shown.
    else if ('load' in reply || !grammarReady) entry.reject(new UnsupportedError(loadFailureMessage('Harper', 'load' in reply ? reply.load : { kind: 'other' })));
    else {
      // A failed check leaves Harper's WebAssembly instance broken (every later call fails), so
      // this worker is ended and the next check starts a fresh one.
      entry.reject(new ToolError(`Harper could not check this text (${reply.error.split('\n')[0]}); it has been restarted for the next check`));
      if (grammarWorker === worker) grammarWorker = undefined;
      worker.terminate();
      for (const other of pending.values()) other.reject(new ToolError('Harper was restarted after a failure; try again'));
      pending.clear();
    }
  };
  worker.onerror = (event) => {
    event.preventDefault();
    worker.terminate();
    grammarWorker = undefined;
    // Before its first answer the worker itself did not arrive or start; after it, Harper crashed. The event's own text is the engine's and is not shown.
    const failure = grammarReady ? new ToolError('Harper stopped unexpectedly. Try again.') : new UnsupportedError(loadFailureMessage('Harper', workerProblem(event)));
    for (const entry of pending.values()) entry.reject(failure);
    pending.clear();
  };
  grammarWorker = worker;
  return worker;
}

export const browserGrammar: Grammar = {
  check(text, options) {
    const worker = startGrammar();
    if (!grammarReady) announce('Loading Harper…');
    const id = ++next;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      worker.postMessage({ id, url: new URL(harperWasm, location.href).href, text, options } satisfies Request);
    });
  },
};

const NAMES: Record<string, string> = { en: 'English', es: 'Spanish', fr: 'French', de: 'German' };

function startBergamot() {
  const worker = new Worker(new URL(`/bergamot/${BERGAMOT_VERSION}/translator-worker.js`, location.href));
  let answered = false;
  worker.addEventListener('message', () => { answered = true; });
  return {
    post: (message: unknown, transfer: ArrayBuffer[] = []) => worker.postMessage(message, transfer),
    listen: (handler: (data: { id: number; result?: unknown; error?: { message?: string } }) => void) => worker.addEventListener('message', (event) => handler(event.data)),
    // A worker that never answered did not arrive or start; one that had answered crashed. Neither sentence carries the event's own text.
    onFailure: (handler: (error: Error) => void) => worker.addEventListener('error', (event) => {
      event.preventDefault();
      handler(answered ? new ToolError('The translator stopped unexpectedly. Try again.') : new UnsupportedError(loadFailureMessage('the translator', workerProblem(event))));
    }),
    terminate: () => worker.terminate(),
  };
}

let translator: Translator | undefined;
export const browserTranslator: Translator = {
  async translate(pair, text) {
    if (typeof WebAssembly !== 'object' || typeof Worker !== 'function') throw new UnsupportedError('This browser cannot translate offline: it needs WebAssembly and web workers');
    const label = `${NAMES[pair.slice(0, 2)]} to ${NAMES[pair.slice(2, 4)]}`;
    translator ??= bergamotTranslator(startBergamot, async (name) => {
      try {
        return await download(`/vendor/translate-models/${MODELS_VERSION}/${name}.gz`, {
          gzip: true,
          onProgress: (progress) => announce(`Downloading the ${label} model (once): ${name.split('.')[0]} ${megabytes(progress)}…`),
        });
      } catch (error) {
        throw unavailable('the translation model', error);
      }
    });
    announce(`Translating ${label}…`);
    try {
      return await translator.translate(pair, text);
    } catch (error) {
      if (error instanceof ToolError) throw error;
      throw new ToolError(`The translator failed: ${(error as Error).message}`);
    }
  },
};
