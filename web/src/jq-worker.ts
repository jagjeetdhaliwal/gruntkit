// A module worker that runs jq (jq-wasm, MIT) off the page's main thread, so the page can
// stop a filter that never ends. jq is loaded once and kept for later runs.
import { loadJq, type Jq } from 'jq-wasm';
import wasmUrl from 'jq-wasm/jq.wasm?url';
import { arriving, fetchFile, problemOf, type LoadProblem } from '../../src/load-failure.ts';
import type { JqRun } from '../../src/platform.ts';

export type Request = { input: string; filter: string; flags: string[] };
/** `load`: jq did not arrive or start, and which kind of failure that was, for the page to put into words. */
export type Reply = { ok: true; run: JqRun } | { ok: false; load: LoadProblem } | { ok: false; message: string };

const scope = self as unknown as { postMessage(message: Reply): void; onmessage: ((event: MessageEvent<Request>) => void) | null };
let loaded: Promise<Jq> | undefined;

// jq-wasm fetches its WebAssembly itself and words a failure its own way, so the file is asked for here
// first: a request that fails is then known for what it is, and jq-wasm reads the file from the cache.
const start = async (): Promise<Jq> => {
  const wasmURL = new URL(wasmUrl, self.location.href);
  await arriving((await fetchFile(wasmURL)).arrayBuffer());
  return loadJq({ wasmURL });
};

scope.onmessage = async (event) => {
  const { input, filter, flags } = event.data;
  let jq: Jq;
  try {
    jq = await (loaded ??= start());
  } catch (error) {
    loaded = undefined;
    scope.postMessage({ ok: false, load: problemOf(error) });
    return;
  }
  try {
    const run = jq.raw(input, filter, flags);
    scope.postMessage({ ok: true, run: { stdout: run.stdout, stderr: run.stderr, exitCode: run.exitCode, version: jq.version } });
  } catch (error) {
    loaded = undefined;
    scope.postMessage({ ok: false, message: error instanceof Error ? error.message : String(error) });
  }
};
