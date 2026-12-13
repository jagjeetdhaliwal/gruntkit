import { ToolError, type FileData } from '../../registry.ts';

/** Web Crypto wants an ArrayBuffer-backed view; file bytes always are. */
export const buffer = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => bytes as Uint8Array<ArrayBuffer>;

export const toHex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

export async function sha256(bytes: Uint8Array): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer(bytes))));
}

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

/** CRC-32 as used by ZIP, gzip and PNG (reflected polynomial 0xEDB88320). */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const UNITS = ['KiB', 'MiB', 'GiB', 'TiB'];

/** Bytes in binary units (1 KiB = 1024 bytes), two decimals; plain bytes below 1 KiB. */
export function formatBytes(size: number): string {
  if (!Number.isFinite(size)) throw new ToolError('A size works out too large (or not a number) to write out');
  if (size < 1024) return `${size} B`;
  let value = size;
  let unit = -1;
  do { value /= 1024; unit++; } while (value >= 1024 && unit < UNITS.length - 1);
  return `${value.toFixed(2)} ${UNITS[unit]}`;
}

/** "1536 bytes (1.50 KiB)". */
export const describeSize = (size: number): string => (size < 1024 ? `${size} bytes` : `${size} bytes (${formatBytes(size)})`);

/** Split "archive.tar.gz" into ["archive.tar", ".gz"]; a leading dot is part of the stem. */
export function splitName(name: string): [stem: string, extension: string] {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}

export const extensionOf = (name: string): string => splitName(name)[1].slice(1).toLowerCase();

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function wholeNumber(value: number, name: string, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) throw new ToolError(`${name} must be a whole number from ${min} to ${max}`);
  return value;
}

export const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`;

export type Files = FileData[];
