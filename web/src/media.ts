// The browser side of the `media` capability: FFmpeg compiled to WebAssembly
// (ffmpeg.wasm), run in a worker. This module is loaded only when a media tool
// runs. The core (GPL-2.0-or-later) is a separate file served by this site from
// /vendor/ffmpeg/<version>/ and is never bundled into the site's JavaScript.
import { ToolError, UnsupportedError } from '../../src/errors.ts';
import { loadFailureMessage, workerProblem } from '../../src/load-failure.ts';
import type { Media } from '../../src/platform.ts';
import type { Message, Reply, Request } from './media-worker.ts';
import { FFMPEG_CORE_VERSION } from './media-info.ts';

const BASE = new URL(`/vendor/ffmpeg/${FFMPEG_CORE_VERSION}/`, location.href).href;
/** A request that has not answered in this time stops the worker; a new one starts for the next request. */
const WALL_LIMIT_MS = 15 * 60_000;

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

let worker: Worker | undefined;
let ready = false;
let next = 0;
const pending = new Map<number, Pending>();

/** Progress for whatever page is listening (the tool page shows it in its status line, with Cancel when one is given). */
const announce = (text: string, cancel?: () => void) => dispatchEvent(new CustomEvent('gruntkit:media', { detail: { text, cancel } }));

function stop(error: Error): void {
  worker?.terminate();
  worker = undefined;
  ready = false;
  for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
  pending.clear();
}

function start(): Worker {
  if (worker) return worker;
  if (typeof WebAssembly !== 'object' || typeof Worker !== 'function') throw new UnsupportedError('This browser cannot run FFmpeg: it needs WebAssembly and web workers');
  const created = new Worker(new URL('./media-worker.ts', import.meta.url), { type: 'module', name: 'ffmpeg' });
  created.onmessage = (event: MessageEvent<Reply>) => {
    const reply = event.data;
    // A long job can be stopped: the worker is ended, and the next job starts a fresh one.
    if ('status' in reply) { announce(reply.status, () => stop(new ToolError('Stopped: you cancelled it before it finished'))); return; }
    if ('progress' in reply) {
      const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
      const { loaded, total } = reply.progress;
      announce(total && loaded < total ? `Downloading FFmpeg (once): ${mb(loaded)} of ${mb(total)} MB…` : 'Starting FFmpeg…');
      return;
    }
    const entry = pending.get(reply.id);
    if (!entry) return;
    pending.delete(reply.id);
    clearTimeout(entry.timer);
    // FFmpeg did not arrive or start: the worker says which kind of failure it was, and the sentence is ours.
    if (!reply.ok && 'load' in reply) { entry.reject(new ToolError(loadFailureMessage('FFmpeg', reply.load))); return; }
    if (!ready) { ready = true; announce('Working…'); }
    if (reply.ok) entry.resolve(reply.value);
    else if (reply.error.name === 'UnsupportedError') entry.reject(new UnsupportedError(reply.error.message));
    else if (reply.error.name === 'ToolError') entry.reject(new ToolError(reply.error.message));
    // Neither a refusal nor a failed load: FFmpeg broke on this job. What it threw is the engine's text and is not shown.
    else entry.reject(new ToolError('FFmpeg stopped without finishing this job. Try again, or try a smaller file.'));
  };
  created.onerror = (event) => {
    event.preventDefault();
    // Before its first answer the worker did not arrive or start; after it, FFmpeg crashed. The event's own text is not shown.
    stop(new ToolError(ready ? 'FFmpeg stopped unexpectedly. Try again.' : loadFailureMessage('FFmpeg', workerProblem(event))));
  };
  worker = created;
  return created;
}

function ask(message: Message): Promise<unknown> {
  const target = start();
  const id = ++next;
  if (!ready) announce('Loading FFmpeg…');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => stop(new ToolError(`FFmpeg took longer than ${WALL_LIMIT_MS / 60_000} minutes and was stopped`)), WALL_LIMIT_MS);
    pending.set(id, { resolve, reject, timer });
    // Inputs are copied, not transferred: the caller still owns its files.
    target.postMessage({ ...message, id, base: BASE } satisfies Request);
  });
}

export const browserMedia: Media = {
  run: (job) => ask({ kind: 'run', job }) as ReturnType<Media['run']>,
  probe: (file, options) => ask({ kind: 'probe', file, countFrames: options?.countFrames ?? false }),
};
