// The browser side of the `fontTools` capability: fontTools in Pyodide in a module worker
// (fonttools-worker.ts), loaded only when otf-to-ttf runs. Pyodide (about 13 MB) comes from this site's
// /pyodide/<version>/ and the fontTools wheel (1.1 MB) from /vendor/fonttools/<version>/; neither is
// part of the site's JavaScript. A conversion that runs past FONTTOOLS_LIMIT_MS stops the worker.
import { version as PYODIDE_VERSION } from '../../node_modules/pyodide/package.json';
import { ToolError, UnsupportedError } from '../../src/errors.ts';
import { FONTTOOLS_LIMIT_MS, FONTTOOLS_VERSION, FONTTOOLS_WHEEL, OTF_TO_TTF_PY, fontToolsError } from '../../src/engines/design/fonttools.ts';
import { loadFailureMessage, workerProblem } from '../../src/load-failure.ts';
import type { FontTools } from '../../src/platform.ts';
import { megabytes } from './download.ts';
import type { Reply, Request } from './fonttools-worker.ts';

const BASE = new URL(`/pyodide/${PYODIDE_VERSION}/`, location.href).href;
const WHEEL = new URL(`/vendor/fonttools/${FONTTOOLS_VERSION}/${FONTTOOLS_WHEEL.name}`, location.href).href;

/** Progress for whatever page is listening: the tool page shows it in its status line. */
const announce = (text: string) => dispatchEvent(new CustomEvent('gruntkit:media', { detail: { text } }));

type Pending = { resolve: (value: { bytes: Uint8Array; glyphs: number }) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout>; name: string };

let worker: Worker | undefined;
let ready = false;
let next = 0;
const pending = new Map<number, Pending>();

function stop(error: Error): void {
  worker?.terminate();
  worker = undefined;
  ready = false;
  for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
  pending.clear();
}

function start(): Worker {
  if (worker) return worker;
  if (typeof WebAssembly !== 'object' || typeof Worker !== 'function') throw new UnsupportedError('This browser cannot run fontTools: it needs WebAssembly and web workers');
  const created = new Worker(new URL('./fonttools-worker.ts', import.meta.url), { type: 'module', name: 'fonttools' });
  created.onmessage = (event: MessageEvent<Reply>) => {
    const reply = event.data;
    if ('progress' in reply) {
      const { loaded, total } = reply.progress;
      announce(total && loaded < total ? `Downloading Python and fontTools (once): ${megabytes(reply.progress)}…` : 'Starting fontTools…');
      return;
    }
    const entry = pending.get(reply.id);
    if (!entry) return;
    pending.delete(reply.id);
    clearTimeout(entry.timer);
    if (reply.ok) { ready = true; announce('Working…'); entry.resolve({ bytes: reply.bytes, glyphs: reply.glyphs }); }
    else if (reply.python !== undefined) { ready = true; entry.reject(fontToolsError(reply.python, entry.name)); }
    else if (reply.load) entry.reject(new UnsupportedError(loadFailureMessage('fontTools', reply.load)));
    else entry.reject(new UnsupportedError(`This tool needs fontTools, which could not be loaded in this browser: ${reply.error}`));
  };
  created.onerror = (event) => {
    event.preventDefault();
    // Before its first answer the worker did not arrive or start; after it, fontTools crashed. The event's own text is not shown.
    stop(ready ? new ToolError('fontTools stopped unexpectedly. Try again.') : new UnsupportedError(loadFailureMessage('fontTools', workerProblem(event))));
  };
  worker = created;
  return created;
}

export const browserFontTools: FontTools = {
  otfToTtf(font, maxError, name) {
    const target = start();
    const id = ++next;
    if (!ready) announce('Loading fontTools…');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => stop(new ToolError(`fontTools took longer than ${FONTTOOLS_LIMIT_MS / 60_000} minutes and was stopped`)), FONTTOOLS_LIMIT_MS);
      pending.set(id, { resolve, reject, timer, name });
      // The font is copied, not transferred: the caller still owns its file.
      target.postMessage({ id, base: BASE, wheel: WHEEL, code: OTF_TO_TTF_PY, font, maxError } satisfies Request);
    });
  },
};
