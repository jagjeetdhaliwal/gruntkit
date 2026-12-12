// The inference capability in Node: onnxruntime-web's WebAssembly build (MIT) in a worker thread
// (onnx-worker.ts), so a long model run never stalls the command line or the MCP server.
// onnxruntime-web is downloaded on first use (see on-demand.ts), and so is each model, from
// gruntkit.com through the shared vendor-file download (vendor-files.ts), checked against the size
// and SHA-256 pinned in engines/vision-ai/models.ts.
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { UnsupportedError } from '../errors.ts';
import { inferenceClient, type HostPort } from '../engines/vision-ai/client.ts';
import type { HostReply } from '../engines/vision-ai/host.ts';
import type { VendorFile } from '../engines/heavy/vendor.ts';
import { modelMegabytes, storedName, type AiModel, type ModelFile } from '../engines/vision-ai/models.ts';
import type { Inference } from '../platform.ts';
import { resolveOnDemand } from './on-demand.ts';
import { vendorBytes, vendorCacheDir } from './vendor-files.ts';

/** A model file as one of the site's pinned vendor files, so the shared download code (vendor-files.ts) fetches it. */
export function asVendorFile(model: AiModel, file: ModelFile): VendorFile {
  return { set: model.name, version: model.version, name: file.name, served: storedName(file), size: file.size, sha256: file.sha256 };
}

/** Where an installed gruntkit keeps a model: ~/.cache/gruntkit/<name>/<version>/. */
export const modelCacheDir = (model: AiModel): string => vendorCacheDir({ set: model.name, version: model.version, name: '', served: '', size: 0, sha256: '' });

/** Where a model's files are looked for: GRUNTKIT_AI_MODELS/<name>/<version>, the cache folder, then vendor-build/ in a checkout. */
function modelDirs(model: AiModel): string[] {
  const env = process.env.GRUNTKIT_AI_MODELS;
  return [env ? join(env, model.name, model.version) : undefined, modelCacheDir(model), fileURLToPath(new URL(`../../vendor-build/${model.name}/${model.version}/`, import.meta.url))].filter((dir): dir is string => !!dir);
}

/**
 * One file of a model, unpacked: from the first folder that has it, otherwise downloaded once from
 * gruntkit.com/vendor/ into the cache folder (honouring GRUNTKIT_NO_DOWNLOAD). Every file is checked
 * against its pinned size and SHA-256 before use.
 */
export async function modelFile(model: AiModel, name: string, dirs: string[] = modelDirs(model)): Promise<Uint8Array> {
  const file = model.files.find((f) => f.name === name);
  if (!file) throw new UnsupportedError(`${name} is not a file of the ${model.name} model`);
  return vendorBytes(asVendorFile(model, file), `the model ${model.name} (${model.title}, ${model.licence}, about ${modelMegabytes(model)} MB)`, dirs);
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
