// The browser side of the `heavy` capability: Assimp, Open CASCADE, LibreDWG, RNNoise and
// SpessaSynth run in a worker (heavy-worker.ts), one job at a time. A job still running after
// HEAVY_LIMIT_MS is stopped by ending the worker; the next job starts a fresh one. Download
// progress goes to the tool page's status line, as FFmpeg's does.
import { ToolError, UnsupportedError } from '../../src/errors.ts';
import { HEAVY_LIMIT_MS, type HeavyResults, type JobOf, type Kind } from '../../src/engines/heavy/jobs.ts';
import { loadFailureMessage, workerProblem } from '../../src/load-failure.ts';
import type { Heavy } from '../../src/platform.ts';
import type { Reply, Request } from './heavy-worker.ts';

const announce = (text: string) => dispatchEvent(new CustomEvent('gruntkit:media', { detail: { text } }));

let worker: Worker | undefined;
let nextId = 0;
let queue: Promise<unknown> = Promise.resolve();
// Workers that have answered at least once, so a later error is a job failing and not the script failing to load.
const started = new WeakSet<Worker>();

function start(): Worker {
  return (worker ??= new Worker(new URL('./heavy-worker.ts', import.meta.url), { type: 'module', name: 'converter' }));
}

function ask(job: unknown, limitMs: number): Promise<unknown> {
  const run = queue.then(() => new Promise<unknown>((resolve, reject) => {
    const active = start();
    const id = nextId++;
    const stop = (error: Error) => {
      clearTimeout(timer);
      active.terminate();
      if (worker === active) worker = undefined;
      reject(error);
    };
    const timer = setTimeout(() => stop(new ToolError(`The conversion took longer than ${Math.round(limitMs / 60_000)} minutes and was stopped`)), limitMs);
    active.onmessage = ({ data }: MessageEvent<Reply>) => {
      started.add(active);
      if (data.id !== id) return;
      if ('progress' in data) { announce(data.progress); return; }
      clearTimeout(timer);
      if (data.ok) resolve(data.result);
      else reject(data.kind === 'unsupported' ? new UnsupportedError(data.message) : new ToolError(data.message));
    };
    // Before its first answer the worker did not arrive or start; after it, the converter crashed. The event's own text is not shown.
    active.onerror = (event) => stop(new ToolError(started.has(active) ? 'The converter stopped unexpectedly. Try again.' : loadFailureMessage('the converter', workerProblem(event))));
    active.postMessage({ id, job: job as Request['job'] } satisfies Request);
  }));
  queue = run.catch(() => undefined);
  return run;
}

export const browserHeavy: Heavy = {
  async run<K extends Kind>(job: JobOf<K>): Promise<HeavyResults[K]> {
    return (await ask(job, HEAVY_LIMIT_MS)) as HeavyResults[K];
  },
};
