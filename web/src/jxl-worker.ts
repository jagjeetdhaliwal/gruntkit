// A module worker that runs the JPEG XL encoder (libjxl through @jsquash/jxl) off the page's main
// thread: a 12-megapixel photo takes many seconds, and on the main thread the page froze for all of
// them. The encoder is started once and kept for later pictures.
import type { EmscriptenFactory } from '../../src/engines/wasm/start.ts';
import { arriving, fetchFile, imported, problemOf, type LoadProblem } from '../../src/load-failure.ts';
import type { JxlEncoder } from '../../src/platform.ts';

export type Request = { data: Uint8ClampedArray; width: number; height: number; options: Record<string, unknown> };
/** `load`: the encoder did not arrive or start, and which kind of failure that was, for the page to put into words. */
export type Reply = { started: true } | { ok: true; bytes: Uint8Array | null } | { ok: false; load: LoadProblem };

const scope = self as unknown as { postMessage(message: Reply, transfer?: Transferable[]): void; onmessage: ((event: MessageEvent<Request>) => void) | null };
let encoder: Promise<JxlEncoder> | undefined;

const start = async (): Promise<JxlEncoder> => {
  const [code, wasm] = await imported(Promise.all([import('@jsquash/jxl/codec/enc/jxl_enc.js'), import('@jsquash/jxl/codec/enc/jxl_enc.wasm?url')]));
  const factory = code.default as unknown as EmscriptenFactory;
  // The WebAssembly is fetched here, not by the module, so that a file that does not come is known for what it is.
  const wasmBinary = await arriving((await fetchFile(wasm.default)).arrayBuffer());
  return (await factory({ noInitialRun: true, wasmBinary, locateFile: () => wasm.default, print: () => {}, printErr: () => {} })) as JxlEncoder;
};

scope.onmessage = async ({ data: { data, width, height, options } }) => {
  try {
    const ready = await (encoder ??= start().catch((error: unknown) => { encoder = undefined; throw error; }));
    scope.postMessage({ started: true });
    let bytes: Uint8Array | null;
    try {
      bytes = (await ready.encode(data, width, height, options))?.slice() ?? null;
    } catch {
      bytes = null; // Out of memory, most likely: the caller says so.
    }
    scope.postMessage({ ok: true, bytes }, bytes ? [bytes.buffer as ArrayBuffer] : []);
  } catch (error) {
    scope.postMessage({ ok: false, load: problemOf(error) });
  }
};
