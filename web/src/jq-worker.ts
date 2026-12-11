// A module worker that runs jq (jq-wasm, MIT) off the page's main thread, so the page can
// stop a filter that never ends. jq is loaded once and kept for later runs.
import { loadJq, type Jq } from 'jq-wasm';
import wasmUrl from 'jq-wasm/jq.wasm?url';
import type { JqRun } from '../../src/platform.ts';

export type Request = { input: string; filter: string; flags: string[] };
export type Reply = { ok: true; run: JqRun } | { ok: false; message: string };

const scope = self as unknown as { postMessage(message: Reply): void; onmessage: ((event: MessageEvent<Request>) => void) | null };
let loaded: Promise<Jq> | undefined;

scope.onmessage = (event) => {
  const { input, filter, flags } = event.data;
  (loaded ??= loadJq({ wasmURL: new URL(wasmUrl, self.location.href) }))
    .then((jq) => {
      const run = jq.raw(input, filter, flags);
      scope.postMessage({ ok: true, run: { stdout: run.stdout, stderr: run.stderr, exitCode: run.exitCode, version: jq.version } });
    })
    .catch((error: unknown) => {
      loaded = undefined;
      scope.postMessage({ ok: false, message: error instanceof Error ? error.message : String(error) });
    });
};
