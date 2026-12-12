// The body of the two ONNX Runtime workers (onnx-worker-gpu.ts and onnx-worker-wasm.ts): the
// first message hands over the runtime's WebAssembly (downloaded and checked by vision-ai.ts),
// then every message is a request for the session host.
import { sessionHost, type HostReply, type HostRequest, type OrtLike } from '../../src/engines/vision-ai/host.ts';

export type Init = { init: true; wasm: ArrayBuffer };

interface OrtEnv { env: { wasm: { wasmBinary?: ArrayBuffer; numThreads?: number; proxy?: boolean }; logLevel?: string } }

export function serve(ort: OrtLike & OrtEnv, providers: string[]): void {
  const scope = self as unknown as { postMessage(message: HostReply | { ready: true }, transfer?: Transferable[]): void; onmessage: ((event: MessageEvent<Init | HostRequest>) => void) | null };
  let host: ((request: HostRequest) => Promise<HostReply>) | undefined;
  let chain: Promise<unknown> = Promise.resolve();
  scope.onmessage = (event) => {
    const message = event.data;
    if ('init' in message) {
      ort.env.wasm.wasmBinary = message.wasm;
      // Several WebAssembly threads need a cross-origin-isolated page; this site is not, so one thread.
      ort.env.wasm.numThreads = (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
      ort.env.wasm.proxy = false;
      ort.env.logLevel = 'error';
      host = sessionHost(ort, providers);
      scope.postMessage({ ready: true });
      return;
    }
    chain = chain.then(async () => {
      const reply = host ? await host(message) : { id: message.id, ok: false as const, message: 'the runtime has not started' };
      scope.postMessage(reply, reply.ok && reply.outputs ? Object.values(reply.outputs).map((t) => t.data.buffer as ArrayBuffer) : []);
    });
  };
}
