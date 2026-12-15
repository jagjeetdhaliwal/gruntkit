// The browser side of the `jq` capability: runs happen in a worker, one at a time. A run still
// going after JQ_LIMIT_MS, or when a newer one arrives (the playground re-runs as you type),
// is stopped by ending the worker; the next run starts a fresh one.
import { ToolError } from '../../src/errors.ts';
import { loadFailureMessage, workerProblem } from '../../src/load-failure.ts';
import { JQ_LIMIT_MS, jqTimeout, type JqRun } from '../../src/platform.ts';
import type { Reply, Request } from './jq-worker.ts';

let worker: Worker | undefined;
// Workers that have answered at least once, so a later error is a run failing and not the script failing to load.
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

export function browserJq(input: string, filter: string, flags: string[]): Promise<JqRun> {
  if (current) stop(new ToolError('Stopped: a newer jq run replaced this one'));
  const active = (worker ??= new Worker(new URL('./jq-worker.ts', import.meta.url), { type: 'module', name: 'jq' }));
  return new Promise<JqRun>((resolve, reject) => {
    const timer = setTimeout(() => stop(new ToolError(jqTimeout())), JQ_LIMIT_MS);
    current = { reject, timer };
    active.onmessage = (event: MessageEvent<Reply>) => {
      clearTimeout(timer);
      current = undefined;
      const reply = event.data;
      started.add(active);
      if (reply.ok) resolve(reply.run);
      // jq did not arrive or start: the worker says which kind of failure it was, and the sentence is ours.
      else if ('load' in reply) reject(new ToolError(loadFailureMessage('jq', reply.load)));
      else reject(new ToolError(`jq could not run: ${reply.message}`));
    };
    // Before its first answer the worker did not arrive or start; after it, jq crashed. The event's own text is not shown.
    active.onerror = (event) => stop(new ToolError(started.has(active) ? 'jq stopped unexpectedly. Try again.' : loadFailureMessage('jq', workerProblem(event))));
    active.postMessage({ input, filter, flags } satisfies Request);
  });
}
