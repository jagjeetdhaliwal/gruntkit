// A module worker that runs fontTools (MIT) in Pyodide (MPL-2.0) off the page's main thread. On the
// first request it loads Pyodide from this site's /pyodide/<version>/ (copied there by
// scripts/build-catalog.ts) and the fontTools wheel from /vendor/fonttools/<version>/, checks the
// wheel's SHA-256, and unpacks it. Every download is counted, so the page can show real progress.
import { FONTTOOLS_WHEEL } from '../../src/engines/design/fonttools.ts';

export type Request = { id: number; base: string; wheel: string; code: string; font: Uint8Array; maxError: number };
export type Reply =
  | { id: number; ok: true; bytes: Uint8Array; glyphs: number }
  | { id: number; ok: false; python?: string; error?: string }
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
self.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const response = await plainFetch(input, init);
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
  const response = await fetch(url);
  if (!response.ok) throw new Error(`the fontTools wheel could not be downloaded (${response.status} ${url})`);
  const bytes = await response.arrayBuffer();
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (bytes.byteLength !== FONTTOOLS_WHEEL.size || digest !== FONTTOOLS_WHEEL.sha256) {
    // A server without the file answers with its own web page: say that, not that the checksum differs.
    if (/^\s*<(?:!doctype|html)/i.test(new TextDecoder().decode(new Uint8Array(bytes, 0, Math.min(64, bytes.byteLength))))) {
      throw new Error('the font library is not available on this server (a web page came back instead of the file); try again later');
    }
    throw new Error('the downloaded font library was not the expected file (its checksum differs), so it was not used; try again later');
  }
  return bytes;
}

let pyodide: Promise<Pyodide> | undefined;

const load = (request: Request): Promise<Pyodide> => (pyodide ??= (async () => {
  const [module, wheel] = await Promise.all([
    import(/* @vite-ignore */ `${request.base}pyodide.mjs`) as Promise<{ loadPyodide(options: object): Promise<Pyodide> }>,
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
    scope.postMessage({ id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) });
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
