// The Node side of the `jq` capability: each run happens in a worker thread that is stopped
// if it has not answered within JQ_LIMIT_MS, so a filter that never ends cannot hang the
// command line or the MCP server.
import { Worker } from 'node:worker_threads';
import { ToolError } from '../errors.ts';
import { JQ_LIMIT_MS, jqTimeout, type JqRun } from '../platform.ts';

// Resolved here, because code given to a worker as text has no folder to resolve a package from.
const MODULE = import.meta.resolve('jq-wasm');

const CODE = `
const { parentPort, workerData } = require('node:worker_threads');
import(workerData.module)
  .then((m) => m.loadJq())
  .then((jq) => ({ ...jq.raw(workerData.input, workerData.filter, workerData.flags), version: jq.version }))
  .then((run) => parentPort.postMessage({ ok: true, run: { stdout: run.stdout, stderr: run.stderr, exitCode: run.exitCode, version: run.version } }),
        (error) => parentPort.postMessage({ ok: false, message: String(error && error.message || error) }));
`;

type Reply = { ok: true; run: JqRun } | { ok: false; message: string };

export function nodeJq(input: string, filter: string, flags: string[]): Promise<JqRun> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(CODE, { eval: true, workerData: { module: MODULE, input, filter, flags } });
    const timer = setTimeout(() => { void worker.terminate(); reject(new ToolError(jqTimeout())); }, JQ_LIMIT_MS);
    worker.once('message', (reply: Reply) => {
      clearTimeout(timer);
      void worker.terminate();
      if (reply.ok) resolve(reply.run);
      else reject(new ToolError(`jq could not run: ${reply.message}`));
    });
    worker.once('error', (error) => { clearTimeout(timer); reject(error); });
  });
}
