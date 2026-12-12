// The thread side of the inference capability: it holds ONNX Runtime sessions and runs them.
// Browsers run it in a Web Worker (web/src/onnx-worker.ts) and Node in a worker thread
// (src/node/onnx-worker.ts); both hand in their own onnxruntime-web build. Messages carry model
// bytes (once per file) and plain typed arrays, so nothing here touches the network or disk.

/** A tensor as it crosses between threads. */
export interface TensorData {
  type: 'float32' | 'int64' | 'bool';
  data: Float32Array | BigInt64Array | Uint8Array;
  dims: number[];
}

export type HostRequest =
  | { id: number; op: 'load'; key: string; model: Uint8Array; external?: { path: string; data: Uint8Array }[] }
  | { id: number; op: 'run'; key: string; feeds: Record<string, TensorData>; outputs?: string[] }
  | { id: number; op: 'drop'; keys: string[] };

export type HostReply =
  | { id: number; ok: true; outputs?: Record<string, TensorData>; backend?: string }
  | { id: number; ok: false; message: string };

/** The parts of onnxruntime-web the host uses. */
export interface OrtLike {
  InferenceSession: { create(model: Uint8Array, options: Record<string, unknown>): Promise<OrtSession> };
  Tensor: new (type: string, data: unknown, dims: readonly number[]) => unknown;
}
interface OrtSession {
  run(feeds: Record<string, unknown>, fetches?: string[]): Promise<Record<string, { type: string; data: unknown; dims: readonly number[]; dispose?: () => void }>>;
  release(): Promise<void>;
}

/**
 * Answers requests one at a time. `providers` lists the execution providers to try in order, such
 * as ["webgpu", "wasm"]; a session that cannot start on the first falls back to plain WebAssembly.
 */
export function sessionHost(ort: OrtLike, providers: string[]): (request: HostRequest) => Promise<HostReply> {
  const sessions = new Map<string, { session: OrtSession; backend: string }>();
  return async (request) => {
    try {
      if (request.op === 'drop') {
        for (const key of request.keys) {
          await sessions.get(key)?.session.release();
          sessions.delete(key);
        }
        return { id: request.id, ok: true };
      }
      if (request.op === 'load') {
        await sessions.get(request.key)?.session.release();
        sessions.delete(request.key);
        const options = (list: string[]) => ({ executionProviders: list, graphOptimizationLevel: 'all', logSeverityLevel: 3, ...(request.external ? { externalData: request.external } : {}) });
        let session: OrtSession | undefined;
        let backend = 'wasm';
        for (const [index, provider] of providers.entries()) {
          try {
            session = await ort.InferenceSession.create(request.model, options(providers.slice(index)));
            backend = provider;
            break;
          } catch (error) {
            if (index === providers.length - 1) throw error;
          }
        }
        sessions.set(request.key, { session: session!, backend });
        return { id: request.id, ok: true, backend };
      }
      const entry = sessions.get(request.key);
      if (!entry) return { id: request.id, ok: false, message: `the model ${request.key} is not loaded` };
      const feeds: Record<string, unknown> = {};
      for (const [name, tensor] of Object.entries(request.feeds)) feeds[name] = new ort.Tensor(tensor.type, tensor.data, tensor.dims);
      const results = await (request.outputs ? entry.session.run(feeds, request.outputs) : entry.session.run(feeds));
      const outputs: Record<string, TensorData> = {};
      for (const [name, tensor] of Object.entries(results)) {
        if (tensor.type !== 'float32' && tensor.type !== 'int64' && tensor.type !== 'bool') throw new Error(`the output ${name} is ${tensor.type}, which this host does not pass on`);
        const data = (tensor.data as TensorData['data']).slice() as TensorData['data'];
        outputs[name] = { type: tensor.type, data, dims: [...tensor.dims] };
        tensor.dispose?.();
      }
      return { id: request.id, ok: true, outputs, backend: entry.backend };
    } catch (error) {
      return { id: request.id, ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  };
}
