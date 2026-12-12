// ONNX Runtime with its plain WebAssembly build, for browsers without WebGPU (see onnx-serve.ts).
import * as ort from 'onnxruntime-web/wasm';
import { serve } from './onnx-serve.ts';

serve(ort as unknown as Parameters<typeof serve>[0], ['wasm']);
