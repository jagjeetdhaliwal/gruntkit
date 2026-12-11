// The Node side of the `symbolic` capability: each symbolic-maths job runs in a worker thread,
// which is stopped if it has not answered within the time limit (see engines/calc/cas.ts).
import { Worker } from 'node:worker_threads';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ToolError } from '../errors.ts';
import type { Args, ToolResult } from '../registry.ts';
import type { SymbolicKind } from '../engines/calc/cas.ts';
import { resolveOnDemand } from './on-demand.ts';

export const SYMBOLIC_LIMIT_MS = 10_000;

// The engine module beside this one: cas.ts when run from source, cas.js once built.
const ENGINE = new URL(`../engines/calc/cas${extname(fileURLToPath(import.meta.url))}`, import.meta.url).href;

const CODE = `
const { parentPort, workerData } = require('node:worker_threads');
import(workerData.engine)
  .then((m) => { m.useNerdamer(() => import(workerData.nerdamer)); return m.symbolicJob(workerData.kind, workerData.args); })
  .then((result) => parentPort.postMessage({ ok: true, result }),
        (error) => parentPort.postMessage({ ok: false, name: error && error.name, message: String(error && error.message || error) }));
`;

type Reply = { ok: true; result: ToolResult } | { ok: false; name: string; message: string };

export async function nodeSymbolic(kind: SymbolicKind, args: Args): Promise<ToolResult> {
  // nerdamer from beside Gruntkit, or downloaded once into the cache (see on-demand.ts); resolved here, as the worker has no folder to resolve from.
  const nerdamer = (await resolveOnDemand('nerdamer', (s) => import.meta.resolve(s))).url;
  return new Promise((resolve, reject) => {
    const worker = new Worker(CODE, { eval: true, workerData: { engine: ENGINE, nerdamer, kind, args } });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new ToolError(`The algebra engine was still working after ${SYMBOLIC_LIMIT_MS / 1000} seconds, so it was stopped and no answer is given`));
    }, SYMBOLIC_LIMIT_MS);
    worker.once('message', (reply: Reply) => {
      clearTimeout(timer);
      void worker.terminate();
      if (reply.ok) resolve(reply.result);
      else reject(reply.name === 'ToolError' ? new ToolError(reply.message) : new Error(reply.message));
    });
    worker.once('error', (error) => { clearTimeout(timer); reject(error); });
  });
}
