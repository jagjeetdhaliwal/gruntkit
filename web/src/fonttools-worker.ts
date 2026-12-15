// A module worker that runs fontTools (MIT) in Pyodide (MPL-2.0) off the page's main thread. On the
// first request it loads Pyodide from this site's /pyodide/<version>/ (copied there by
// scripts/build-catalog.ts) and the fontTools wheel from /vendor/fonttools/<version>/, checks the
// wheel's SHA-256, and unpacks it. Every download is counted, so the page can show real progress.
import { ToolError } from '../../src/errors.ts';
import { FONTTOOLS_WHEEL } from '../../src/engines/design/fonttools.ts';
import { arriving, fetchFile, imported, problemOf, type LoadProblem } from '../../src/load-failure.ts';

export type Request = { id: number; base: string; wheel: string; code: string; font: Uint8Array; maxError: number };
export type Reply =
  | { id: number; ok: true; bytes: Uint8Array; glyphs: number }
  /** `python`: fontTools refused the font. `load`: Python or fontTools did not arrive, and which kind of failure that was. `error`: what arrived was the wrong file, in our words. */
  | { id: number; ok: false; python?: string; load?: LoadProblem; error?: string }
  | { progress: { loaded: number; total: number } };

interface PyProxy { toJs(): [Uint8Array, number]; destroy(): void }
interface Pyodide {
  runPythonAsync(code: string): Promise<unknown>;
  unpackArchive(buffer: ArrayBuffer, format: string): void;
  globals: { get(name: string): (...args: unknown[]) => PyProxy };
}

const scope = self as unknown as { postMessage(message: Reply, transfer?: Transferable[]): void; onmessage: ((event: MessageEvent<Request>) => void) | null };

// Count Pyodide's own big downloads (pyodide.asm.wasm, python_stdlib.zip) and the wheel as they arrive.
const plainFetch = self.fetch.bind(self);
const sizes = new Map<string, { loaded: number; total: number }>();
let last = 0;
const report = (force = false) => {
  let loaded = 0, total = 0;
  for (const s of sizes.values()) { loaded += s.loaded; total += s.total; }
  if (!force && loaded - last < 256 * 1024) return;
  last = loaded;
  scope.postMessage({ progress: { loaded, total } });
};
// What a request for one of Python's own files came to when it did not bring the file. Pyodide makes those
// requests itself and reports a failure in its own or the engine's words, so the kind is noted here.
let failed: LoadProblem | undefined;
self.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  let response: Response;
  try {
    response = await plainFetch(input, init);
  } catch (error) {
    failed ??= { kind: 'network' };
    throw error;
  }
  if (!response.ok) failed ??= { kind: 'status', status: response.status };
  const url = String(input instanceof Request ? input.url : input);
  if (!/\.(wasm|zip|whl)(\?|$)/.test(url) || !response.body) return response;
  const entry = { loaded: 0, total: Number(response.headers.get('content-length')) || 0 };
  sizes.set(url, entry);
  const counted = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) { entry.loaded += chunk.length; report(); controller.enqueue(chunk); },
    flush() { entry.total ||= entry.loaded; report(true); },
  }));
  return new Response(counted, { status: response.status, statusText: response.statusText, headers: response.headers });
};

async function wheelBytes(url: string): Promise<ArrayBuffer> {
  const bytes = await arriving((await fetchFile(url)).arrayBuffer());
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (bytes.byteLength !== FONTTOOLS_WHEEL.size || digest !== FONTTOOLS_WHEEL.sha256) {
    // A server without the file answers with its own web page: say that, not that the checksum differs.
    if (/^\s*<(?:!doctype|html)/i.test(new TextDecoder().decode(new Uint8Array(bytes, 0, Math.min(64, bytes.byteLength))))) {
      throw new ToolError('the font library is not available on this server (a web page came back instead of the file); try again later');
    }
    throw new ToolError('the downloaded font library was not the expected file (its checksum differs), so it was not used; try again later');
  }
  return bytes;
}

let pyodide: Promise<Pyodide> | undefined;

const load = (request: Request): Promise<Pyodide> => (pyodide ??= (async () => {
  failed = undefined;
  const [module, wheel] = await Promise.all([
    imported(import(/* @vite-ignore */ `${request.base}pyodide.mjs`) as Promise<{ loadPyodide(options: object): Promise<Pyodide> }>),
    wheelBytes(request.wheel),
  ]);
  const py = await module.loadPyodide({ indexURL: request.base, stdout: () => {}, stderr: () => {} });
  py.unpackArchive(wheel, 'wheel');
  await py.runPythonAsync(request.code);
  return py;
})().catch((error: unknown) => {
  pyodide = undefined; // Let the next request try again.
  throw error;
}));

scope.onmessage = async (event) => {
  const request = event.data;
  let py: Pyodide;
  try {
    py = await load(request);
  } catch (error) {
    // Our own words for a wrong file pass as they are; anything else crosses as a kind of failure, never as the engine's text.
    scope.postMessage(error instanceof ToolError ? { id: request.id, ok: false, error: error.message } : { id: request.id, ok: false, load: failed ?? problemOf(error) });
    return;
  }
  let result: PyProxy;
  try {
    result = py.globals.get('otf_to_ttf')(request.font, request.maxError);
  } catch (error) {
    scope.postMessage({ id: request.id, ok: false, python: error instanceof Error ? error.message : String(error) });
    return;
  }
  const [bytes, glyphs] = result.toJs();
  result.destroy();
  const out = Uint8Array.from(bytes);
  scope.postMessage({ id: request.id, ok: true, bytes: out, glyphs }, [out.buffer]);
};
