// WOFF2 in both directions with Google's woff2 reference code, compiled to WebAssembly and
// packaged as wawoff2. The decoder is about 320 KB and the encoder (which carries Brotli's
// dictionary) about 950 KB, so each is loaded on first use and never at startup.
import { ToolError, type FileData } from '../../registry.ts';

/** The exact library version; worked examples depend on its Brotli output. package.json pins the same. */
export const WOFF2_LIBRARY = 'wawoff2 2.0.1';

interface Binding {
  calledRun?: boolean;
  onRuntimeInitialized?: () => void;
  compress?(bytes: Uint8Array): Uint8Array | false;
  decompress?(bytes: Uint8Array): Uint8Array | false;
}

// Each binding is an Emscripten module whose WebAssembly is inlined as base64, so loading it
// fetches nothing. It starts compiling as soon as it is imported; wait for that to finish.
function ready(module: { default?: Binding } & Binding): Promise<Binding> {
  const binding = module.default ?? module;
  if (binding.calledRun) return Promise.resolve(binding);
  return new Promise((resolve) => {
    const previous = binding.onRuntimeInitialized;
    binding.onRuntimeInitialized = () => {
      previous?.();
      resolve(binding);
    };
  });
}

let decoder: Promise<Binding> | undefined;
let encoder: Promise<Binding> | undefined;
const loadDecoder = () => (decoder ??= import('wawoff2/build/decompress_binding.js').then(ready));
const loadEncoder = () => (encoder ??= import('wawoff2/build/compress_binding.js').then(ready));

export const isWoff2 = (bytes: Uint8Array): boolean => bytes.length >= 4 && bytes[0] === 0x77 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x32;

/** The TrueType or OpenType font a WOFF2 file holds, rebuilt table for table. */
export async function woff2ToSfnt(bytes: Uint8Array, name = 'The font'): Promise<Uint8Array> {
  if (!isWoff2(bytes)) throw new ToolError(`${name} is not a WOFF2 font (it should start with "wOF2")`);
  if (bytes.length < 48) throw new ToolError(`${name} is too short to be a WOFF2 font`);
  const binding = await loadDecoder();
  let out: Uint8Array | false;
  try {
    out = binding.decompress!(bytes);
  } catch {
    out = false;
  }
  if (!out || out.length < 12) throw new ToolError(`${name} could not be decoded: the WOFF2 data is truncated or corrupt`);
  return Uint8Array.from(out);
}

/** A TrueType or OpenType font packed as WOFF2 (Brotli, with the glyf and loca tables transformed). */
export async function sfntToWoff2(bytes: Uint8Array, name = 'The font'): Promise<Uint8Array> {
  const binding = await loadEncoder();
  let out: Uint8Array | false;
  try {
    out = binding.compress!(bytes);
  } catch {
    out = false;
  }
  if (!out || out.length === 0) throw new ToolError(`${name} could not be packed as WOFF2: its tables are not laid out the way the specification requires`);
  return Uint8Array.from(out);
}

/** A font file with any WOFF2 wrapping removed, so the sfnt and WOFF 1.0 readers can take it. */
export async function unwrapWoff2(file: FileData): Promise<{ file: FileData; woff2: boolean }> {
  if (!isWoff2(file.bytes)) return { file, woff2: false };
  return { file: { ...file, bytes: await woff2ToSfnt(file.bytes, file.name) }, woff2: true };
}
