// The inference capability in Node: onnxruntime-web's WebAssembly build (MIT) in a worker thread
// (onnx-worker.ts), so a long model run never stalls the command line or the MCP server.
// onnxruntime-web is downloaded on first use (see on-demand.ts), and so is each model, from
// gruntkit.com, checked against the size and SHA-256 pinned in engines/vision-ai/models.ts.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { availableParallelism, homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { UnsupportedError } from '../errors.ts';
import { inferenceClient, type HostPort } from '../engines/vision-ai/client.ts';
import type { HostReply } from '../engines/vision-ai/host.ts';
import { modelMegabytes, storedName, type AiModel } from '../engines/vision-ai/models.ts';
import type { Inference } from '../platform.ts';
import { resolveOnDemand } from './on-demand.ts';

/** Where an installed gruntkit keeps a model: ~/.cache/gruntkit/<name>/<version>/. */
export function modelCacheDir(model: AiModel): string {
  const base = process.env.XDG_CACHE_HOME || (process.platform === 'win32' && process.env.LOCALAPPDATA) || join(homedir(), '.cache');
  return join(base, 'gruntkit', model.name, model.version);
}

/** Where a model's files are looked for: GRUNTKIT_AI_MODELS/<name>/<version>, the cache folder, then vendor-build/ in a checkout. */
function modelDirs(model: AiModel): string[] {
  const env = process.env.GRUNTKIT_AI_MODELS;
  return [env ? join(env, model.name, model.version) : undefined, modelCacheDir(model), fileURLToPath(new URL(`../../vendor-build/${model.name}/${model.version}/`, import.meta.url))].filter((dir): dir is string => !!dir);
}

/** Where models are downloaded from: this site's copy of them. */
export const MODELS_ORIGIN = 'https://gruntkit.com';
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/**
 * One file of a model, unpacked: from the first folder that has it, otherwise downloaded once
 * into the cache folder. Every file is checked against its pinned size and SHA-256 before use.
 */
export async function modelFile(model: AiModel, name: string, dirs: string[] = modelDirs(model), log: (line: string) => void = (line) => process.stderr.write(`${line}\n`)): Promise<Uint8Array> {
  const file = model.files.find((f) => f.name === name);
  if (!file) throw new UnsupportedError(`${name} is not a file of the ${model.name} model`);
  const unpack = (stored: Uint8Array) => (file.gzip ? new Uint8Array(gunzipSync(stored)) : stored);
  const good = (bytes: Uint8Array) => bytes.length === file.size && sha256(bytes) === file.sha256;
  for (const dir of dirs) {
    const path = join(dir, storedName(file));
    if (!existsSync(path)) continue;
    const bytes = unpack(new Uint8Array(await readFile(path)));
    if (good(bytes)) return bytes;
  }
  const about = `${model.title}, ${model.licence}, about ${modelMegabytes(model)} MB`;
  if (process.env.GRUNTKIT_NO_DOWNLOAD) {
    throw new UnsupportedError(`This tool needs the model ${model.name} (${about}), which is downloaded on first use, but GRUNTKIT_NO_DOWNLOAD is set. Run "node scripts/fetch-ai-models.ts ${model.name} --cache" where downloads are allowed, or set GRUNTKIT_AI_MODELS to a folder that holds ${model.name}/${model.version}/`);
  }
  const url = `${MODELS_ORIGIN}/vendor/${model.name}/${model.version}/${storedName(file)}`;
  log(`Downloading ${model.name} ${name} (${(file.size / 1e6).toFixed(1)} MB, once; kept in ${modelCacheDir(model)})…`);
  let stored: Uint8Array;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    stored = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    throw new UnsupportedError(`The model file ${model.name}/${name} could not be downloaded from ${url} (${(error as Error).message})`);
  }
  const bytes = unpack(stored);
  if (!good(bytes)) throw new UnsupportedError(`The downloaded model file ${model.name}/${name} did not match its pinned SHA-256, so it was not used`);
  const dir = modelCacheDir(model);
  mkdirSync(dir, { recursive: true });
  const temporary = join(dir, `${storedName(file)}.${process.pid}.part`);
  writeFileSync(temporary, stored);
  renameSync(temporary, join(dir, storedName(file)));
  return bytes;
}

async function startThread(): Promise<HostPort> {
  let ort: string;
  try {
    ({ url: ort } = await resolveOnDemand('onnxruntime-web', (s) => import.meta.resolve(s)));
  } catch (error) {
    throw error instanceof UnsupportedError ? error : new UnsupportedError(`The AI tools need ONNX Runtime (onnxruntime-web), which could not be loaded: ${(error as Error).message}`);
  }
  const file = new URL(`./onnx-worker${import.meta.url.endsWith('.ts') ? '.ts' : '.js'}`, import.meta.url);
  // Up to four WebAssembly threads (GRUNTKIT_AI_THREADS sets another number), leaving a core free.
  const threads = Number(process.env.GRUNTKIT_AI_THREADS) || Math.max(1, Math.min(4, availableParallelism() - 1));
  const worker = new Worker(file, { workerData: { ort, threads } });
  worker.unref();
  return {
    post: (request, transfer) => worker.postMessage(request, transfer),
    listen: (handler) => { worker.on('message', (reply: HostReply) => handler(reply)); },
    onFailure: (handler) => { worker.on('error', handler); },
    terminate: () => void worker.terminate(),
    hold: (busy) => (busy ? worker.ref() : worker.unref()),
  };
}

export function nodeInference(): Inference {
  return inferenceClient({ start: startThread, file: (model, name) => modelFile(model, name) });
}
