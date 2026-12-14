// The browser side of the inference capability, loaded only when an AI tool runs. ONNX Runtime
// runs in a module worker: with WebGPU when the browser has a GPU adapter (its WebAssembly, over
// the static-file limit, comes gzipped from /vendor/onnxruntime/), otherwise the plain WebAssembly
// build, a file of this site. Models come from /vendor/<name>/<version>/ with download progress,
// are checked against their pinned SHA-256 and kept in this browser's Cache Storage
// ("gruntkit-models"), which the Your data page lists and can erase.
import { UnsupportedError } from '../../src/errors.ts';
import { inferenceClient, type HostPort } from '../../src/engines/vision-ai/client.ts';
import type { HostReply } from '../../src/engines/vision-ai/host.ts';
import { MODELS, ORT_WASM, vendorPath, type AiModel, type ModelFile } from '../../src/engines/vision-ai/models.ts';
import type { Inference } from '../../src/platform.ts';
import ortWasmUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import { download, megabytes } from './download.ts';
import type { Init } from './onnx-serve.ts';

export const MODEL_CACHE = 'gruntkit-models';

/** Progress for whatever page is listening: the tool page shows it in its status line. */
const announce = (text: string) => dispatchEvent(new CustomEvent('gruntkit:media', { detail: { text } }));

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

/** A file from this site, from the cache when it is there and still matches its hash, otherwise downloaded and checked. */
async function checkedFile(url: string, file: Pick<ModelFile, 'size' | 'sha256' | 'gzip'>, label: string, what: string): Promise<Uint8Array> {
  const good = async (bytes: Uint8Array) => bytes.length === file.size && (await sha256(bytes)) === file.sha256;
  const cache = await openCache();
  const hit = await cache?.match(url).catch(() => undefined);
  if (hit) {
    const bytes = new Uint8Array(await hit.arrayBuffer());
    if (await good(bytes)) return bytes;
    await cache!.delete(url);
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await download(url, { gzip: file.gzip, onProgress: (progress) => announce(`Downloading ${label} (once): ${megabytes(progress)}…`) }));
  } catch (error) {
    throw new UnsupportedError(`The ${what} could not be downloaded: ${(error as Error).message}`);
  }
  if (!(await good(bytes))) {
    // A server without the file answers with its own web page: say that, not "the checksum differs".
    const page = /^\s*<(?:!doctype|html)/i.test(new TextDecoder().decode(bytes.subarray(0, 64)));
    if (page) throw new UnsupportedError(`The ${label} model is not available on this server (a web page came back instead of the ${Math.round(file.size / 1e6)} MB file). Try again later.`);
    throw new UnsupportedError(`The downloaded ${what} did not match its pinned SHA-256, so it was not used`);
  }
  await cache?.put(url, new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.length) } })).catch(() => undefined);
  return bytes;
}

const modelFile = (model: AiModel, name: string): Promise<Uint8Array> => {
  const file = model.files.find((f) => f.name === name)!;
  return checkedFile(vendorPath(model, file), file, model.title.split(' (')[0]!, `model file ${model.name}/${name}`);
};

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
    ? await modelFile(runtime, runtime.files[0]!.name)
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

const client = inferenceClient({ start, file: modelFile, announce });

export const browserInference: Inference & { backend(): string | undefined } = client;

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
