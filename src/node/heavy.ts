// The Node side of the `heavy` capability: Assimp, Open CASCADE, LibreDWG, RNNoise and
// SpessaSynth run on their own thread (heavy-worker.ts), one job at a time. A job still running
// after HEAVY_LIMIT_MS is stopped by ending the thread; the next job starts a fresh one. An idle
// thread never keeps the process alive.
import { Worker } from 'node:worker_threads';
import { ToolError, UnsupportedError } from '../errors.ts';
import { HEAVY_LIMIT_MS, type Kind, type JobOf, type HeavyResults } from '../engines/heavy/jobs.ts';
import type { HeavyReply } from './heavy-worker.ts';
import type { Heavy } from '../platform.ts';

let thread: Worker | undefined;
let nextId = 0;
const waiting = new Map<number, { owner: Worker; resolve: (reply: HeavyReply) => void; reject: (error: Error) => void }>();
let queue: Promise<unknown> = Promise.resolve();

function stopThread(): void {
  const old = thread;
  thread = undefined;
  if (old) void old.terminate();
}

function worker(): Worker {
  if (thread) return thread;
  // Under node src/cli.ts this file is .ts; in the published package it is .js.
  const created = new Worker(new URL(`./heavy-worker${import.meta.url.endsWith('.ts') ? '.ts' : '.js'}`, import.meta.url));
  created.on('message', ({ id, reply }: { id: number; reply: HeavyReply }) => {
    waiting.get(id)?.resolve(reply);
    waiting.delete(id);
    if (![...waiting.values()].some((job) => job.owner === created)) created.unref();
  });
  const fail = (error: Error) => {
    if (thread === created) thread = undefined;
    for (const [id, job] of waiting) if (job.owner === created) { job.reject(error); waiting.delete(id); }
  };
  created.on('error', fail);
  created.on('exit', (code) => fail(new ToolError(`The converter's thread stopped unexpectedly (exit code ${code})`)));
  created.unref();
  thread = created;
  return created;
}

function ask(job: unknown, limitMs: number): Promise<HeavyReply> {
  const run = queue.then(() => new Promise<HeavyReply>((resolve, reject) => {
    const target = worker();
    const id = nextId++;
    const timer = setTimeout(() => {
      waiting.delete(id);
      stopThread();
      reject(new ToolError(`The conversion took longer than ${Math.round(limitMs / 60_000)} minutes and was stopped`));
    }, limitMs);
    timer.unref();
    waiting.set(id, {
      owner: target,
      resolve: (reply) => { clearTimeout(timer); resolve(reply); },
      reject: (error) => { clearTimeout(timer); reject(error); },
    });
    target.ref();
    target.postMessage({ id, job });
  }));
  queue = run.catch(() => undefined);
  return run;
}

export function nodeHeavy(limitMs = HEAVY_LIMIT_MS): Heavy {
  return {
    async run<K extends Kind>(job: JobOf<K>): Promise<HeavyResults[K]> {
      const reply = await ask(job, limitMs);
      if (!reply.ok) throw reply.kind === 'unsupported' ? new UnsupportedError(reply.message) : new ToolError(reply.message);
      return reply.result as HeavyResults[K];
    },
  };
}

/** For tests: stop the thread, so the next job starts afresh. */
export function resetHeavy(): void {
  stopThread();
}
