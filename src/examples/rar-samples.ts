// Tiny RAR archives for examples, written byte by byte from the published RAR
// format descriptions (RAR 4.x "technote.txt" and the RAR 5.0 archive format
// page on rarlab.com). There is no rar program here to make them, and RAR
// compression is proprietary, so every file is stored uncompressed (method 0),
// which is still a valid archive that any RAR reader opens.
import { crc32 } from '../engines/files/util.ts';

export interface RarItem { path: string; bytes: Uint8Array }

const enc = new TextEncoder();
const join = (parts: (Uint8Array | number[])[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const u16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const u32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

// 2001-01-01 00:00:00 as a DOS date and time, and as Unix seconds.
const DOS_TIME = ((2001 - 1980) << 25) | (1 << 21) | (1 << 16);
const UNIX_TIME = 978307200;

/** RAR 4.x: marker block, archive header, one file header per entry (stored), end-of-archive block. */
export function rar4(items: RarItem[]): Uint8Array {
  // Each header's CRC is the low 16 bits of the CRC-32 of the header from HEAD_TYPE on.
  const block = (body: number[] | Uint8Array) => join([u16(crc32(Uint8Array.from(body)) & 0xffff), body]);
  const parts: Uint8Array[] = [Uint8Array.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00])];
  parts.push(block([0x73, ...u16(0), ...u16(13), ...u16(0), ...u32(0)]));
  for (const item of items) {
    const name = enc.encode(item.path);
    const size = item.bytes.length;
    // Flags: 0x8000 (a data area follows). Host OS 3 is Unix, so ATTR is a Unix mode; method 0x30 stores.
    parts.push(block([0x74, ...u16(0x8000), ...u16(32 + name.length), ...u32(size), ...u32(size), 3, ...u32(crc32(item.bytes)),
      ...u32(DOS_TIME), 20, 0x30, ...u16(name.length), ...u32(0o100644), ...name]), item.bytes);
  }
  parts.push(block([0x7b, ...u16(0x4000), ...u16(7)]));
  return join(parts);
}

/** RAR 5.0 variable-length integer: 7 bits per byte, low bits first, high bit set when more follow. */
function vint(n: number): number[] {
  const out: number[] = [];
  do { let b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 0x80; out.push(b); } while (n > 0);
  return out;
}

/** RAR 5.0: signature, main header, one file header per entry (stored), end-of-archive header. */
export function rar5(items: RarItem[]): Uint8Array {
  // A header is CRC32, then its size as a vint, then its fields; the CRC covers the size and the fields.
  const header = (fields: number[]) => {
    const body = [...vint(fields.length), ...fields];
    return join([u32(crc32(Uint8Array.from(body))), body]);
  };
  const parts: Uint8Array[] = [Uint8Array.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])];
  parts.push(header([1, 0, 0]));
  for (const item of items) {
    const name = [...enc.encode(item.path)];
    // Type 2 (file), header flag 2 (data area), file flags 2|4 (Unix mtime and CRC32 present),
    // compression info 0 (version 0, method 0 = store), host OS 1 (Unix).
    parts.push(header([2, 0x02, ...vint(item.bytes.length), 0x06, ...vint(item.bytes.length), ...vint(0o100644), ...u32(UNIX_TIME),
      ...u32(crc32(item.bytes)), 0, 1, ...vint(name.length), ...name]), item.bytes);
  }
  parts.push(header([5, 0, 0]));
  return join(parts);
}
