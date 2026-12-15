// Whole-file decompression for the single-stream formats: gzip (fflate), bzip2 (bzip2.ts) and xz.
// xz is decoded by xz-embedded compiled to WebAssembly, as packaged by xz-decompress (MIT; the
// WebAssembly, about 20 KB, is inlined in its script), which is loaded only when an .xz file is opened.
import { Gunzip } from 'fflate';
import { loadFailureMessage } from '../../load-failure.ts';
import { ToolError } from '../../registry.ts';
import { crc32, formatBytes } from '../files/util.ts';
import { bunzip2 } from './bzip2.ts';

export type Compression = 'gzip' | 'xz' | 'bzip2';

/** The most a single compressed file may unpack to; checked while decompressing, so a bomb stops early. */
export const MAX_DECOMPRESSED = 1024 ** 3;

const tooBig = (name: string, limit: number) => new ToolError(`${name} unpacks to more than ${formatBytes(limit)}, which is more than this tool can hold`);

/** The parts in one array; `owned` parts (fresh copies) are not copied again when there is only one. */
function join(parts: Uint8Array[], size: number, owned = false): Uint8Array {
  if (owned && parts.length === 1) return parts[0]!;
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

/**
 * Every member of a gzip file, joined, as gzip -d gives them (cat a.gz b.gz makes a valid
 * two-member file). Each member's CRC-32 and length trailer is checked, and the output is
 * limited while it is inflated.
 */
export function gunzipAll(bytes: Uint8Array, name: string, limit = MAX_DECOMPRESSED): Uint8Array {
  const parts: Uint8Array[] = [];
  let size = 0;
  const members = [{ start: 0, outStart: 0 }];
  const stream = new Gunzip((chunk) => {
    size += chunk.length;
    if (size > limit) throw tooBig(name, limit);
    if (chunk.length) parts.push(chunk);
  });
  stream.onmember = (offset) => members.push({ start: offset, outStart: size });
  try {
    // Small pieces, so the limit is checked every few megabytes of output rather than after a whole member.
    const step = 16384;
    if (bytes.length === 0) stream.push(bytes, true);
    for (let at = 0; at < bytes.length; at += step) stream.push(bytes.subarray(at, at + step), at + step >= bytes.length);
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError(`${name} is not valid gzip data, or it is truncated`);
  }
  const out = join(parts, size, true); // fflate hands out fresh copies
  members.forEach((member, i) => {
    const end = members[i + 1]?.start ?? bytes.length;
    const outEnd = members[i + 1]?.outStart ?? size;
    if (end - member.start < 18) throw new ToolError(`${name} is not valid gzip data, or it is truncated`);
    const view = new DataView(bytes.buffer, bytes.byteOffset + end - 8, 8);
    const which = members.length > 1 ? ` (member ${i + 1} of ${members.length})` : '';
    if (view.getUint32(0, true) !== crc32(out.subarray(member.outStart, outEnd))) throw new ToolError(`${name} is damaged or truncated: its CRC-32 checksum does not match the data${which}`);
    if (view.getUint32(4, true) !== (outEnd - member.outStart) % 2 ** 32) throw new ToolError(`${name} is damaged or truncated: its stored length does not match the data${which}`);
  });
  return out;
}

/** The compression the bytes start with, by their signature, or undefined. */
export function compressionOf(bytes: Uint8Array): Compression | undefined {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return 'gzip';
  if (bytes[0] === 0xfd && bytes[1] === 0x37 && bytes[2] === 0x7a && bytes[3] === 0x58 && bytes[4] === 0x5a && bytes[5] === 0x00) return 'xz';
  if (bytes[0] === 0x42 && bytes[1] === 0x5a && bytes[2] === 0x68 && bytes[3]! >= 0x31 && bytes[3]! <= 0x39) return 'bzip2';
  return undefined;
}

type XzModule = { XzReadableStream: new (input: ReadableStream<Uint8Array>) => ReadableStream<Uint8Array> };
let xzLoading: Promise<XzModule> | undefined;
const loadXz = () => (xzLoading ??= import('xz-decompress').then((mod) => ((mod as { default?: XzModule }).default ?? mod) as XzModule).catch(() => {
  xzLoading = undefined;
  // What the engine says of an import that failed differs by browser and is not quoted.
  throw new ToolError(loadFailureMessage('the xz decoder', { kind: 'code' }));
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

async function unxz(bytes: Uint8Array, name: string, limit: number): Promise<Uint8Array> {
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
      size += value.length;
      if (size > limit) {
        await reader.cancel().catch(() => undefined);
        throw tooBig(name, limit);
      }
      parts.push(value);
    }
    return join(parts, size);
  } catch (error) {
    if (error instanceof ToolError) throw error;
    const code = /error code (\d+)/.exec(error instanceof Error ? error.message : '')?.[1];
    throw new ToolError(`${name} ${(code && XZ_ERRORS[code]) ?? `could not be decompressed: ${error instanceof Error ? error.message : String(error)}`}`);
  }
}

/** The whole decompressed contents, at most `limit` bytes. Throws ToolError for damaged or truncated data. */
export async function decompress(bytes: Uint8Array, name: string, kind: Compression, limit = MAX_DECOMPRESSED): Promise<Uint8Array> {
  if (kind === 'bzip2') return bunzip2(bytes, name, limit);
  if (kind === 'xz') return unxz(bytes, name, limit);
  return gunzipAll(bytes, name, limit);
}
