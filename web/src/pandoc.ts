// The browser side of the `pandoc` capability: the official pandoc.wasm
// (GPL-2.0-or-later) in a worker. This module is loaded only when a document
// converter runs. The module is a separate file served by this site from
// /vendor/pandoc/<version>/ and is never bundled into the site's JavaScript.
import { ToolError, UnsupportedError } from '../../src/errors.ts';
import { PANDOC_VERSION, PANDOC_WASM_FILE } from '../../src/engines/pandoc/version.ts';
import { loadFailureMessage, workerProblem } from '../../src/load-failure.ts';
import type { Pandoc, PandocRun } from '../../src/platform.ts';
import type { Reply, Request } from './pandoc-worker.ts';

const URL_OF_WASM = new URL(`/vendor/pandoc/${PANDOC_VERSION}/${PANDOC_WASM_FILE}`, location.href).href;
/** A conversion that has not answered in this time stops the worker; a new one starts for the next. */
const WALL_LIMIT_MS = 5 * 60_000;

type Pending = { resolve: (value: PandocRun) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

let worker: Worker | undefined;
let ready = false;
let next = 0;
const pending = new Map<number, Pending>();

/** Progress for whatever page is listening: the tool page shows it in its status line, as it does for FFmpeg. */
const announce = (text: string) => dispatchEvent(new CustomEvent('gruntkit:media', { detail: { text } }));

function stop(error: Error): void {
  worker?.terminate();
  worker = undefined;
  ready = false;
  for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
  pending.clear();
}

function start(): Worker {
  if (worker) return worker;
  if (typeof WebAssembly !== 'object' || typeof Worker !== 'function') throw new UnsupportedError('This browser cannot run pandoc: it needs WebAssembly and web workers');
  if (typeof DecompressionStream !== 'function') throw new UnsupportedError('This browser cannot unpack pandoc: it needs DecompressionStream (Chrome 80, Firefox 113, Safari 16.4 or later)');
  const created = new Worker(new URL('./pandoc-worker.ts', import.meta.url), { type: 'module', name: 'pandoc' });
  created.onmessage = (event: MessageEvent<Reply>) => {
    const reply = event.data;
    if ('progress' in reply) {
      const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
      const { loaded, total } = reply.progress;
      announce(total && loaded < total ? `Downloading pandoc (once): ${mb(loaded)} of ${mb(total)} MB…` : 'Starting pandoc…');
      return;
    }
    const entry = pending.get(reply.id);
    if (!entry) return;
    pending.delete(reply.id);
    clearTimeout(entry.timer);
    // The module could not be fetched or started (offline, or not on this server): say so as a missing capability.
    if (!reply.ok && 'load' in reply) { entry.reject(new UnsupportedError(loadFailureMessage('pandoc', reply.load))); return; }
    if (!ready) { ready = true; announce('Working…'); }
    if (reply.ok) entry.resolve(reply.value);
    else if (reply.error.name === 'UnsupportedError') entry.reject(new UnsupportedError(reply.error.message));
    else if (reply.error.name === 'ToolError') entry.reject(new ToolError(reply.error.message));
    // Neither a refusal nor a failed load: pandoc broke on this job. What it threw is the engine's text and is not shown.
    else entry.reject(new ToolError('pandoc stopped without finishing this document. Try again.'));
  };
  created.onerror = (event) => {
    event.preventDefault();
    // Before its first answer the worker did not arrive or start; after it, pandoc crashed. The event's own text is not shown.
    stop(ready ? new ToolError('pandoc stopped unexpectedly. Try again.') : new UnsupportedError(loadFailureMessage('pandoc', workerProblem(event))));
  };
  worker = created;
  return created;
}

export const browserPandoc: Pandoc = {
  convert(job) {
    const target = start();
    const id = ++next;
    if (!ready) announce('Loading pandoc…');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => stop(new ToolError(`pandoc took longer than ${WALL_LIMIT_MS / 60_000} minutes and was stopped`)), WALL_LIMIT_MS);
      pending.set(id, { resolve, reject, timer });
      // The input is copied, not transferred: the caller still owns its file.
      target.postMessage({ id, url: URL_OF_WASM, job } satisfies Request);
    });
  },
};
