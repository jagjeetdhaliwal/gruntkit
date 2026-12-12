// ONNX Runtime for the AI audio tools in Node (engines/audio-ai/), inside heavy-worker.ts:
// onnxruntime-web's Node entry, which runs the same WebAssembly as the browser. It is used from
// beside Gruntkit or fetched on first use (on-demand.ts); the models come from vendor-files.ts.
import { availableParallelism } from 'node:os';
import { configureOrt, type Ort } from '../engines/audio-ai/onnx.ts';
import { importOnDemand } from './on-demand.ts';

export async function nodeOrt(): Promise<Ort> {
  // Up to four threads, leaving at least one core free.
  return configureOrt(await importOnDemand<Ort>('onnxruntime-web'), Math.max(1, Math.min(4, availableParallelism() - 1)));
}
