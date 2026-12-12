// Runs ONNX Runtime sessions on their own thread for src/node/vision-ai.ts. onnxruntime-web's
// Node build runs the WebAssembly backend from this thread (no WebGPU), with as many WebAssembly
// threads as vision-ai.ts asks for.
import { parentPort, workerData } from 'node:worker_threads';
import { sessionHost, type HostRequest, type OrtLike } from '../engines/vision-ai/host.ts';

const ort = (await import(workerData.ort as string)) as OrtLike & { env: { wasm: { numThreads: number }; logLevel: string } };
ort.env.wasm.numThreads = workerData.threads as number;
ort.env.logLevel = 'error';
const host = sessionHost(ort, ['wasm']);
let chain: Promise<unknown> = Promise.resolve();
parentPort!.on('message', (request: HostRequest) => {
  chain = chain.then(() => host(request)).then((reply) => {
    const transfer = reply.ok && reply.outputs ? Object.values(reply.outputs).map((t) => t.data.buffer as ArrayBuffer) : [];
    parentPort!.postMessage(reply, transfer);
  });
});
