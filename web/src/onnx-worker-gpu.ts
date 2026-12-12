// ONNX Runtime with WebGPU, falling back to WebAssembly for what WebGPU cannot run (see onnx-serve.ts).
import * as ort from 'onnxruntime-web/webgpu';
import { serve } from './onnx-serve.ts';

serve(ort as unknown as Parameters<typeof serve>[0], ['webgpu', 'wasm']);
