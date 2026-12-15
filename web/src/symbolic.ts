// The browser side of the `symbolic` capability: symbolic-maths jobs run in a worker, one at a time.
// A job still running after the time limit, or when a newer one arrives (the form re-runs as you
// type), is stopped by ending the worker; the next job starts a fresh one.
import { ToolError, UnsupportedError } from '../../src/errors.ts';
import { loadFailureMessage, workerProblem } from '../../src/load-failure.ts';
import type { Args, ToolResult } from '../../src/registry.ts';
import type { SymbolicKind } from '../../src/engines/calc/cas.ts';
import type { Reply, Request } from './symbolic-worker.ts';

const LIMIT_MS = 10_000;
// The same words as SYMBOLIC_STOPPED in cas.ts, which this file must not import: that would pull the engine into the page's own bundle.
const STOPPED = 'The algebra engine stopped without an answer; try again, or write the expression another way';

let worker: Worker | undefined;
// Workers that have answered at least once, so a later error is a job failing and not the script failing to load.
const started = new WeakSet<Worker>();
let current: { reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> } | undefined;

function stop(error: Error): void {
  worker?.terminate();
  worker = undefined;
  if (current) {
    clearTimeout(current.timer);
    current.reject(error);
    current = undefined;
  }
}

export function browserSymbolic(kind: SymbolicKind, args: Args): Promise<ToolResult> {
  if (current) stop(new ToolError('Stopped: a newer calculation replaced this one'));
  const active = (worker ??= new Worker(new URL('./symbolic-worker.ts', import.meta.url), { type: 'module', name: 'algebra' }));
  let answered = started.has(active);
  return new Promise<ToolResult>((resolve, reject) => {
    const timer = setTimeout(() => stop(new ToolError(`The algebra engine was still working after ${LIMIT_MS / 1000} seconds, so it was stopped and no answer is given`)), LIMIT_MS);
    current = { reject, timer };
    active.onmessage = (event: MessageEvent<Reply>) => {
      clearTimeout(timer);
      current = undefined;
      const reply = event.data;
      started.add(active);
      answered = true;
      if (reply.ok) resolve(reply.result);
      // symbolicJob() rejects only with a ToolError or its subclass; anything else is the worker's own failure.
      else reject(reply.name === 'UnsupportedError' ? new UnsupportedError(reply.message) : new ToolError(reply.name === 'ToolError' ? reply.message : STOPPED));
    };
    // A worker that never answered did not arrive (offline, or a deploy replaced it) or did not start. Each browser words that event
    // differently, or not at all, so it is said in the one fixed form.
    active.onerror = (event) => stop(new ToolError(answered ? STOPPED : loadFailureMessage('the algebra engine', workerProblem(event))));
    active.onmessageerror = () => stop(new ToolError(STOPPED));
    active.postMessage({ kind, args } satisfies Request);
  });
}
