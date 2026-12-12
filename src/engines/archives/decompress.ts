// Whole-file decompression for the single-stream formats: gzip (fflate), bzip2 (bzip2.ts) and xz.
// xz is decoded by xz-embedded compiled to WebAssembly, as packaged by xz-decompress (MIT; the
// WebAssembly, about 20 KB, is inlined in its script), which is loaded only when an .xz file is opened.
import { gunzipSync } from 'fflate';
import { ToolError } from '../../registry.ts';
import { bunzip2 } from './bzip2.ts';

export type Compression = 'gzip' | 'xz' | 'bzip2';

/** The compression the bytes start with, by their signature, or undefined. */
export function compressionOf(bytes: Uint8Array): Compression | undefined {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return 'gzip';
  if (bytes[0] === 0xfd && bytes[1] === 0x37 && bytes[2] === 0x7a && bytes[3] === 0x58 && bytes[4] === 0x5a && bytes[5] === 0x00) return 'xz';
  if (bytes[0] === 0x42 && bytes[1] === 0x5a && bytes[2] === 0x68 && bytes[3]! >= 0x31 && bytes[3]! <= 0x39) return 'bzip2';
  return undefined;
}

type XzModule = { XzReadableStream: new (input: ReadableStream<Uint8Array>) => ReadableStream<Uint8Array> };
let xzLoading: Promise<XzModule> | undefined;
const loadXz = () => (xzLoading ??= import('xz-decompress').then((mod) => ((mod as { default?: XzModule }).default ?? mod) as XzModule).catch((error: unknown) => {
  xzLoading = undefined;
  throw new ToolError(`The xz decoder could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
}));

// xz-embedded's return codes (xz.h): what each means for the person with the file.
const XZ_ERRORS: Record<string, string> = {
  '2': 'uses an integrity check this decoder does not know',
  '3': 'needs more memory than is available',
  '4': 'needs more memory than is available',
  '5': 'is not xz data, or its header is damaged',
  '6': 'uses an option this decoder does not support (such as a SHA-256 check, from xz -C sha256, or a BCJ filter)',
  '7': 'is damaged: its compressed data or a checksum does not match',
  '8': 'is truncated: the xz data ends early',
};

async function unxz(bytes: Uint8Array, name: string): Promise<Uint8Array> {
  const { XzReadableStream } = await loadXz();
  try {
    // Read the stream directly: Chromium's Response.arrayBuffer() replaces the decoder's error (and its
    // code) with a bare "Failed to fetch".
    const reader = new XzReadableStream(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream()).getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      size += value.length;
    }
    const out = new Uint8Array(size);
    let at = 0;
    for (const part of parts) { out.set(part, at); at += part.length; }
    return out;
  } catch (error) {
    const code = /error code (\d+)/.exec(error instanceof Error ? error.message : '')?.[1];
    throw new ToolError(`${name} ${(code && XZ_ERRORS[code]) ?? `could not be decompressed: ${error instanceof Error ? error.message : String(error)}`}`);
  }
}

/** The whole decompressed contents. Throws ToolError for damaged or truncated data. */
export async function decompress(bytes: Uint8Array, name: string, kind: Compression): Promise<Uint8Array> {
  if (kind === 'bzip2') return bunzip2(bytes, name);
  if (kind === 'xz') return unxz(bytes, name);
  try { return gunzipSync(bytes); } catch { throw new ToolError(`${name} is not valid gzip data, or it is truncated`); }
}
