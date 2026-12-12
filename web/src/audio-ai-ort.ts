// ONNX Runtime for the AI audio tools in the browser (src/engines/audio-ai/), inside heavy-worker.ts:
// onnxruntime-web's WebAssembly build (MIT), its code bundled into the worker's own lazily loaded chunk
// and its 15 MB WebAssembly a file of this site's own, fetched with progress only when a model first runs.
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { configureOrt, type Ort } from '../../src/engines/audio-ai/onnx.ts';

export async function browserOrt(fetchWithProgress: (url: string, what: string) => Promise<Uint8Array>): Promise<Ort> {
  const [ort, wasm] = await Promise.all([import('onnxruntime-web/wasm'), fetchWithProgress(ortWasm, 'ONNX Runtime')]);
  const runtime = configureOrt(ort as unknown as Ort);
  runtime.env.wasm.wasmBinary = wasm;
  return runtime;
}
