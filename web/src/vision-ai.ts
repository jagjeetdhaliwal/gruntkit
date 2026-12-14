// The browser side of the inference capability, loaded only when an AI tool runs. ONNX Runtime
// runs in a module worker: with WebGPU when the browser has a GPU adapter (its WebAssembly, over
// the static-file limit, comes gzipped from /vendor/onnxruntime/), otherwise the plain WebAssembly
// build, a file of this site. Models come from /vendor/<name>/<version>/ with download progress,
// are checked against their pinned SHA-256 and kept in this browser's Cache Storage
// ("gruntkit-models"), which the Your data page lists and can erase. All of a model's files are
// fetched together, so the progress is one running total in MB of 10^6 bytes (as the pages state
// sizes), and every announcement carries a cancel() that stops the download or the run.
import { ToolError, UnsupportedError } from '../../src/errors.ts';
import { STOPPED, inferenceClient, type AiInference, type HostPort } from '../../src/engines/vision-ai/client.ts';
import type { HostReply } from '../../src/engines/vision-ai/host.ts';
import { MODELS, ORT_WASM, vendorPath, type AiModel, type ModelFile } from '../../src/engines/vision-ai/models.ts';
import ortWasmUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import type { Init } from './onnx-serve.ts';

export const MODEL_CACHE = 'gruntkit-models';

/** What a page hears: the news, and a way to stop the download or run it is about. */
export interface AiNews { text: string; cancel: () => void }

/** Progress for whatever page is listening: the tool page shows it in its status line. */
const announce = (text: string) => dispatchEvent(new CustomEvent<AiNews>('gruntkit:media', { detail: { text, cancel: () => client.cancel() } }));

// Aborted by cancel() (through the client), then replaced for the next download.
let aborter = new AbortController();

/** "3.2 of 216.2 MB", in MB of 10^6 bytes like the sizes on the pages. */
const megabytes = (loaded: number, total: number): string => `${(loaded / 1e6).toFixed(1)} of ${(total / 1e6).toFixed(1)} MB`;

/** Fetches a file, reporting the bytes that have arrived; a gzipped one is unpacked as it comes. */
async function fetchBytes(url: string, gzip: boolean | undefined, signal: AbortSignal, onBytes: (loaded: number) => void): Promise<Uint8Array> {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new Error(`${url} could not be downloaded (${response.status})`);
  let loaded = 0;
  let last = 0;
  let body = response.body.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(chunk, controller) {
      loaded += chunk.length;
      if (loaded - last > 256 * 1024) { last = loaded; onBytes(loaded); }
      controller.enqueue(chunk);
    },
  }));
  if (gzip) {
    if (typeof DecompressionStream !== 'function') throw new Error('this browser cannot unpack the download: it needs DecompressionStream (Chrome 80, Firefox 113, Safari 16.4 or later)');
    body = body.pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>);
  }
  return new Uint8Array(await new Response(body).arrayBuffer());
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function openCache(): Promise<Cache | undefined> {
  try {
    return typeof caches === 'object' ? await caches.open(MODEL_CACHE) : undefined;
  } catch {
    return undefined; // Cache Storage can be off (private windows in some browsers): download each time.
  }
}

type Pinned = Pick<ModelFile, 'size' | 'sha256' | 'gzip'>;
const good = async (bytes: Uint8Array, file: Pinned) => bytes.length === file.size && (await sha256(bytes)) === file.sha256;

/** The cached copy of a file, if there is one that still matches its hash. */
async function cachedFile(cache: Cache | undefined, url: string, file: Pinned): Promise<Uint8Array | undefined> {
  const hit = await cache?.match(url).catch(() => undefined);
  if (!hit) return undefined;
  const bytes = new Uint8Array(await hit.arrayBuffer());
  if (await good(bytes, file)) return bytes;
  await cache!.delete(url);
  return undefined;
}

/**
 * A file from this site, from the cache when it is there and still matches its hash, otherwise
 * downloaded and checked. `progress` hears the bytes downloaded so far (by default: this file alone).
 */
async function checkedFile(url: string, file: Pinned, label: string, what: string, progress?: (loaded: number) => void, signal = aborter.signal): Promise<Uint8Array> {
  const cache = await openCache();
  const hit = await cachedFile(cache, url, file);
  if (hit) return hit;
  let bytes: Uint8Array;
  try {
    bytes = await fetchBytes(url, file.gzip, signal, progress ?? ((loaded) => announce(`Downloading ${label} (once): ${megabytes(loaded, file.size)}…`)));
  } catch (error) {
    if (signal.aborted) throw new ToolError(STOPPED);
    throw new UnsupportedError(`The ${what} could not be downloaded: ${(error as Error).message}`);
  }
  if (!(await good(bytes, file))) {
    // A server without the file answers with its own web page: say that, not "the checksum differs".
    const page = /^\s*<(?:!doctype|html)/i.test(new TextDecoder().decode(bytes.subarray(0, 64)));
    if (page) throw new UnsupportedError(`The ${label} model is not available on this server (a web page came back instead of the ${Math.round(file.size / 1e6)} MB file). Try again later.`);
    throw new UnsupportedError(`The downloaded ${what} was not the expected file (its checksum differs), so it was not used. Try again later.`);
  }
  await cache?.put(url, new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.length) } })).catch(() => undefined);
  return bytes;
}

const shortTitle = (model: AiModel) => model.title.split(' (')[0]!;
const oneFile = (model: AiModel, file: ModelFile, progress?: (loaded: number) => void, signal?: AbortSignal) =>
  checkedFile(vendorPath(model, file), file, shortTitle(model), `model file ${model.name}/${file.name}`, progress, signal);

/** Every file of a model, the missing ones downloaded one after another under one running total. */
async function wholeModel(model: AiModel): Promise<Map<string, Uint8Array>> {
  const signal = aborter.signal;
  const cache = await openCache();
  const out = new Map<string, Uint8Array>();
  const missing: ModelFile[] = [];
  for (const file of model.files) {
    const hit = await cachedFile(cache, vendorPath(model, file), file);
    if (hit) out.set(file.name, hit); else missing.push(file);
  }
  const total = missing.reduce((sum, file) => sum + file.size, 0);
  let done = 0;
  for (const file of missing) {
    if (signal.aborted) throw new ToolError(STOPPED);
    // A gzipped file counts its packed bytes as they arrive, so the total can end a little short of the sizes.
    out.set(file.name, await oneFile(model, file, (loaded) => announce(`Downloading ${shortTitle(model)} (once): ${megabytes(Math.min(done + loaded, total), total)}…`), signal));
    done += file.size;
  }
  return out;
}

// A model's files, fetched together on the first request and handed out one by one.
const fetched = new Map<string, Promise<Map<string, Uint8Array>>>();

async function modelFile(model: AiModel, name: string): Promise<Uint8Array> {
  const file = model.files.find((f) => f.name === name)!;
  let batch = fetched.get(model.name);
  if (!batch) {
    batch = wholeModel(model);
    fetched.set(model.name, batch);
    batch.catch(() => fetched.delete(model.name));
  }
  const files = await batch;
  const bytes = files.get(name);
  if (!bytes) return oneFile(model, file); // asked for again (a restarted thread): from the cache
  files.delete(name);
  if (!files.size && fetched.get(model.name) === batch) fetched.delete(model.name);
  return bytes;
}

async function hasWebGpu(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return !!(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

/** Which backend the next start uses: "wasm" can be forced with ?backend=wasm, for comparing. */
let backendChoice: Promise<'webgpu' | 'wasm'> | undefined;
const chooseBackend = () => (backendChoice ??= new URLSearchParams(location.search).get('backend') === 'wasm' ? Promise.resolve('wasm') : hasWebGpu().then((yes) => (yes ? 'webgpu' : 'wasm')));

async function startWorker(kind: 'webgpu' | 'wasm'): Promise<HostPort> {
  const runtime = MODELS.onnxruntime;
  const wasm = kind === 'webgpu'
    ? await oneFile(runtime, runtime.files[0]!)
    : await checkedFile(new URL(ortWasmUrl, location.href).href, ORT_WASM, 'ONNX Runtime', 'ONNX Runtime WebAssembly');
  announce('Starting ONNX Runtime…');
  const worker = kind === 'webgpu'
    ? new Worker(new URL('./onnx-worker-gpu.ts', import.meta.url), { type: 'module', name: 'onnx' })
    : new Worker(new URL('./onnx-worker-wasm.ts', import.meta.url), { type: 'module', name: 'onnx' });
  await new Promise<void>((resolve, reject) => {
    worker.onmessage = () => resolve();
    worker.onerror = (event) => { event.preventDefault(); worker.terminate(); reject(new UnsupportedError(`ONNX Runtime could not start in this browser${event.message ? `: ${event.message}` : ''}`)); };
    worker.postMessage({ init: true, wasm: wasm.buffer as ArrayBuffer } satisfies Init, [wasm.buffer as ArrayBuffer]);
  });
  const listeners: ((reply: HostReply) => void)[] = [];
  const failures: ((error: Error) => void)[] = [];
  worker.onmessage = (event: MessageEvent<HostReply>) => { for (const listen of listeners) listen(event.data); };
  worker.onerror = (event) => { event.preventDefault(); for (const fail of failures) fail(new Error(event.message || 'the worker failed')); };
  return {
    post: (request, transfer) => worker.postMessage(request, transfer),
    listen: (handler) => { listeners.push(handler); },
    onFailure: (handler) => { failures.push(handler); },
    terminate: () => worker.terminate(),
  };
}

async function start(): Promise<HostPort> {
  if (typeof WebAssembly !== 'object' || typeof Worker !== 'function') throw new UnsupportedError('This browser cannot run the AI tools: they need WebAssembly and web workers');
  const kind = await chooseBackend();
  if (kind === 'wasm') return startWorker('wasm');
  try {
    return await startWorker('webgpu');
  } catch {
    backendChoice = Promise.resolve('wasm');
    return startWorker('wasm');
  }
}

const client = inferenceClient({
  start, file: modelFile, announce,
  onCancel: () => { aborter.abort(); aborter = new AbortController(); fetched.clear(); },
});

export const browserInference: AiInference = client;

/** The models kept in Cache Storage, for the Your data page: each URL and its size in bytes. */
export async function cachedModels(): Promise<{ url: string; bytes: number }[]> {
  const cache = await openCache();
  if (!cache) return [];
  const out: { url: string; bytes: number }[] = [];
  for (const request of await cache.keys()) {
    const response = await cache.match(request);
    out.push({ url: request.url, bytes: Number(response?.headers.get('Content-Length')) || 0 });
  }
  return out;
}

/** Erases every downloaded model from this browser. */
export async function eraseModels(): Promise<void> {
  if (typeof caches === 'object') await caches.delete(MODEL_CACHE).catch(() => undefined);
}
