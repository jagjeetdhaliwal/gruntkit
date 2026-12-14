// A module worker that runs Python with Pyodide (MPL-2.0), self-hosted under /pyodide/<version>/
// (copied from node_modules by scripts/build-catalog.ts). The page stops a run by ending this
// worker and starting a new one. Pyodide fetches its own WebAssembly and standard library; the
// fetch below counts those bytes so the page can show real download progress.
export type Request = { run: string; base: string };
export type Reply =
  | { progress: { loaded: number; total: number } }
  | { ready: string }
  | { out: string; stream: 'stdout' | 'stderr' }
  | { done: true; ok: boolean; result?: string; error?: string; ms: number };

interface Pyodide {
  version: string;
  runPythonAsync(code: string): Promise<unknown>;
  setStdout(options: { batched: (text: string) => void }): void;
  setStderr(options: { batched: (text: string) => void }): void;
  setStdin(options: { stdin: () => string | null }): void;
}

const scope = self as unknown as { postMessage(message: Reply): void; onmessage: ((event: MessageEvent<Request>) => void) | null };
const send = (message: Reply) => scope.postMessage(message);

// Count the two big downloads (pyodide.asm.wasm and python_stdlib.zip) as they arrive.
const plainFetch = self.fetch.bind(self);
const sizes = new Map<string, { loaded: number; total: number }>();
const report = () => {
  let loaded = 0, total = 0;
  for (const s of sizes.values()) { loaded += s.loaded; total += s.total; }
  send({ progress: { loaded, total } });
};
self.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const response = await plainFetch(input, init);
  const url = String(input instanceof Request ? input.url : input);
  if (!/\.(wasm|zip)(\?|$)/.test(url) || !response.body) return response;
  const entry = { loaded: 0, total: Number(response.headers.get('content-length')) || 0 };
  sizes.set(url, entry);
  const counted = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) { entry.loaded += chunk.length; report(); controller.enqueue(chunk); },
  }));
  return new Response(counted, { status: response.status, statusText: response.statusText, headers: response.headers });
};

let pyodide: Promise<Pyodide> | undefined;

function load(base: string): Promise<Pyodide> {
  pyodide ??= (async () => {
    const module = await import(/* @vite-ignore */ `${base}pyodide.mjs`) as { loadPyodide(options: object): Promise<Pyodide> };
    const py = await module.loadPyodide({ indexURL: base });
    py.setStdout({ batched: (text) => send({ out: text, stream: 'stdout' }) });
    py.setStderr({ batched: (text) => send({ out: text, stream: 'stderr' }) });
    // There is no keyboard in a worker: input() reads end of file.
    py.setStdin({ stdin: () => null });
    send({ ready: py.version });
    return py;
  })();
  // A failed download is not kept, so the next run tries again.
  pyodide.catch(() => { pyodide = undefined; });
  return pyodide;
}

/** A traceback with Pyodide's own frames taken off the top, and the code's frames named in plain words. */
export function tidyError(message: string): string {
  const lines = message.split('\n');
  const first = lines.findIndex((line) => line.startsWith('  File "<exec>"'));
  const kept = first > 1 && lines[0]!.startsWith('Traceback') ? [lines[0]!, ...lines.slice(first)] : lines;
  return kept.join('\n')
    .replace(/^ {2}File "<exec>", line (\d+), in <module>$/gm, '  Line $1 of your code')
    .replace(/^ {2}File "<exec>", line (\d+), in (.+)$/gm, '  Line $1 of your code, in $2')
    .replace(/^ {2}File "<exec>", line (\d+)$/gm, '  Line $1 of your code')
    // Pyodide's hint (micropip, loadPackage) does not work on this page.
    // Pyodide writes "No module named 'x'" and then, on the next line, "The module 'x' is included in the
    // Pyodide distribution…"; both forms are matched.
    .replace(/ModuleNotFoundError: (?:No module named '[^']+'\s*\n\s*)?The module '([^']+)' is included in the Pyodide distribution[\s\S]*$/,
      "ModuleNotFoundError: No module named '$1'. Only the Python standard library is available here; $1 and other packages cannot be installed.");
}

scope.onmessage = async (event) => {
  const { run, base } = event.data;
  const started = performance.now();
  try {
    const py = await load(base);
    const value = await py.runPythonAsync(run);
    const result = value === undefined || value === null ? undefined : String(value);
    (value as { destroy?: () => void } | null)?.destroy?.();
    send({ done: true, ok: true, result, ms: Math.round(performance.now() - started) });
  } catch (error) {
    send({ done: true, ok: false, error: tidyError(error instanceof Error ? error.message : String(error)), ms: Math.round(performance.now() - started) });
  }
};
