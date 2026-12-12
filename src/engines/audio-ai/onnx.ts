// The ONNX side of the AI audio tools: how a platform gives the worker ONNX Runtime and the pinned
// model files, and a session cache so each model is read once per worker. The tools themselves
// (separate.ts, transcribe.ts, speak.ts) only see this interface, so they run the same in the
// browser's Web Worker and in Node's worker thread.
import type * as OrtModule from 'onnxruntime-web';
import type { VendorFile } from '../heavy/vendor.ts';

/** onnxruntime-web (MIT), its WebAssembly build: the browser bundle in browsers, its Node entry in Node. */
export type Ort = typeof OrtModule;
export type OrtSession = OrtModule.InferenceSession;
export type OrtTensor = OrtModule.Tensor;

export interface AudioAiLibs {
  /** ONNX Runtime, loaded once. */
  ort(): Promise<Ort>;
  /** A pinned model or data file, checked against its SHA-256; `what` names it in progress and errors. */
  file(file: VendorFile, what: string): Promise<Uint8Array>;
  /** Tells the person how a long job is going (the page's status line; nothing in Node). */
  progress(text: string): void;
}

const sessions = new Map<string, Promise<OrtSession>>();

/** One model's session, created once per worker. */
export function session(libs: AudioAiLibs, file: VendorFile, what: string): Promise<OrtSession> {
  let made = sessions.get(file.sha256);
  if (!made) {
    made = (async () => {
      const [ort, bytes] = await Promise.all([libs.ort(), libs.file(file, what)]);
      libs.progress(`Starting ${what}…`);
      return ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    })();
    made.catch(() => sessions.delete(file.sha256));
    sessions.set(file.sha256, made);
  }
  return made;
}

/**
 * Sets ONNX Runtime up the same way everywhere. Browsers use one thread (threads there need a
 * cross-origin-isolated page); Node may use a few, which makes speech about twice as fast.
 */
export function configureOrt(ort: Ort, threads = 1): Ort {
  ort.env.wasm.numThreads = threads;
  ort.env.wasm.proxy = false;
  ort.env.logLevel = 'error';
  return ort;
}
