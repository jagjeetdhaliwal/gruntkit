// The browser side of the `symbolic` capability: symbolic-maths jobs run in a worker, one at a time.
// A job still running after the time limit, or when a newer one arrives (the form re-runs as you
// type), is stopped by ending the worker; the next job starts a fresh one.
import { ToolError } from '../../src/errors.ts';
import type { Args, ToolResult } from '../../src/registry.ts';
import type { SymbolicKind } from '../../src/engines/calc/cas.ts';
import type { Reply, Request } from './symbolic-worker.ts';

const LIMIT_MS = 10_000;

let worker: Worker | undefined;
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
  return new Promise<ToolResult>((resolve, reject) => {
    const timer = setTimeout(() => stop(new ToolError(`The algebra engine was still working after ${LIMIT_MS / 1000} seconds, so it was stopped and no answer is given`)), LIMIT_MS);
    current = { reject, timer };
    active.onmessage = (event: MessageEvent<Reply>) => {
      clearTimeout(timer);
      current = undefined;
      const reply = event.data;
      if (reply.ok) resolve(reply.result);
      else reject(reply.name === 'ToolError' || reply.name === 'UnsupportedError' ? new ToolError(reply.message) : new Error(reply.message));
    };
    active.onerror = (event) => stop(new ToolError(`The algebra engine failed to start: ${event.message || 'unknown error'}`));
    active.postMessage({ kind, args } satisfies Request);
  });
}
