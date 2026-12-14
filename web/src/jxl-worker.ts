// A module worker that runs the JPEG XL encoder (libjxl through @jsquash/jxl) off the page's main
// thread: a 12-megapixel photo takes many seconds, and on the main thread the page froze for all of
// them. The encoder is started once and kept for later pictures.
import type { EmscriptenFactory } from '../../src/engines/wasm/start.ts';
import type { JxlEncoder } from '../../src/platform.ts';

export type Request = { data: Uint8ClampedArray; width: number; height: number; options: Record<string, unknown> };
export type Reply = { started: true } | { ok: true; bytes: Uint8Array | null } | { ok: false; message: string };

const scope = self as unknown as { postMessage(message: Reply, transfer?: Transferable[]): void; onmessage: ((event: MessageEvent<Request>) => void) | null };
let encoder: Promise<JxlEncoder> | undefined;

const start = async (): Promise<JxlEncoder> => {
  const [code, wasm] = await Promise.all([import('@jsquash/jxl/codec/enc/jxl_enc.js'), import('@jsquash/jxl/codec/enc/jxl_enc.wasm?url')]);
  const factory = code.default as unknown as EmscriptenFactory;
  return (await factory({ noInitialRun: true, locateFile: () => wasm.default, print: () => {}, printErr: () => {} })) as JxlEncoder;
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
    scope.postMessage({ ok: false, message: error instanceof Error ? error.message : String(error) });
  }
};
