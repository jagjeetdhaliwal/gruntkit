import { isoDate, impossibleDate } from '../iso-date.ts';
import { ToolError } from '../../registry.ts';

// Reading binary payloads that arrive as text: hex dumps, Base64 (standard or
// URL-safe, with or without padding) and data: URIs.

export const BYTES_PARAM = {
  type: 'enum',
  values: ['auto', 'hex', 'base64'],
  description: 'How the bytes are written: hex (spaces, colons and 0x allowed), Base64 (standard or URL-safe), or auto to tell from the characters used.',
  default: 'auto',
} as const;

// Hex digits in groups split by spaces, colons, commas or dashes; each group may start
// with 0x (as in a C array: 0x08, 0x96). A 0x inside a group is left to Base64.
const looksHex = (text: string): boolean => text.split(/[\s:,-]+/).every((group) => /^(?:0x)?[0-9a-f]*$/i.test(group));

/** Decode Base64 or Base64url, ignoring whitespace; padding is optional. */
export function decodeBase64(text: string, what = 'input'): Uint8Array {
  const clean = text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/]*$/.test(clean)) {
    const bad = /[^A-Za-z0-9+/]/.exec(clean)!;
    throw new ToolError(`The ${what} is not Base64: "${bad[0]}" at character ${bad.index + 1} is not a Base64 character`);
  }
  if (clean.length % 4 === 1) throw new ToolError(`The ${what} is not valid Base64: its length leaves one stray character`);
  const binary = atob(clean + '='.repeat((4 - (clean.length % 4)) % 4));
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

export function decodeHex(text: string, what = 'input'): Uint8Array {
  const clean = text.replace(/0x/gi, '').replace(/[\s:,-]+/g, '');
  if (!/^[0-9a-fA-F]*$/.test(clean)) throw new ToolError(`The ${what} is not hex`);
  if (clean.length % 2) throw new ToolError(`The ${what} has an odd number of hex digits (${clean.length}); every byte needs two`);
  return Uint8Array.from(clean.match(/../g) ?? [], (pair) => parseInt(pair, 16));
}

/** Read bytes written as hex or Base64; `auto` picks hex when only hex digits and separators appear. */
export function readBytes(text: string, encoding: string, what = 'input'): { bytes: Uint8Array; encoding: 'hex' | 'base64' } {
  const trimmed = text.trim();
  if (trimmed === '') throw new ToolError(`The ${what} is empty`);
  const hex = encoding === 'hex' || (encoding === 'auto' && looksHex(trimmed) && trimmed.replace(/0x|[\s:,-]/gi, '').length % 2 === 0);
  return hex ? { bytes: decodeHex(trimmed, what), encoding: 'hex' } : { bytes: decodeBase64(trimmed, what), encoding: 'base64' };
}

export interface DataUri { mime: string | null; bytes: Uint8Array; parameters: Record<string, string> }

/** Base64 text, or a data: URI (Base64 or percent-encoded). */
export function readDataUri(text: string): DataUri {
  // Quotes and a trailing comma or semicolon, as copied from JSON, code or CSS, are not part of it.
  const trimmed = text.trim().replace(/^(["'`])([\s\S]*)\1\s*[,;]?$/, '$2').trim();
  if (trimmed === '') throw new ToolError('The input is empty; paste Base64 text or a data: URI');
  const match = /^data:([^,]*?),(.*)$/is.exec(trimmed);
  if (!match) return { mime: null, bytes: decodeBase64(trimmed), parameters: {} };
  const [first, ...rest] = match[1]!.split(';').map((part) => part.trim());
  const isBase64 = rest.some((part) => part.toLowerCase() === 'base64');
  const parameters = Object.fromEntries(rest.filter((part) => part.includes('=')).map((part) => {
    const at = part.indexOf('=');
    return [part.slice(0, at).toLowerCase(), part.slice(at + 1)];
  }));
  const body = match[2]!;
  let bytes: Uint8Array;
  if (isBase64) {
    let text: string;
    try { text = decodeURIComponent(body); } catch { throw new ToolError('The data URI has a broken percent-escape'); }
    bytes = decodeBase64(text, 'data URI');
  }
  else {
    try {
      bytes = new TextEncoder().encode(decodeURIComponent(body));
    } catch {
      throw new ToolError('The data URI has a broken percent-escape');
    }
  }
  return { mime: first ? first.toLowerCase() : 'text/plain', bytes, parameters };
}

export const hex = (bytes: Uint8Array, separator = ''): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(separator);

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** JSON text in which bigints are written as plain integers rather than rejected. */
export function jsonWithBigints(value: unknown, indent = 2): string {
  const marks: string[] = [];
  const text = JSON.stringify(value, (_key, item) => {
    if (typeof item === 'bigint') {
      marks.push(item.toString());
      return `\u0000big${marks.length - 1}\u0000`;
    }
    return item;
  }, indent);
  return text.replace(/"\\u0000big(\d+)\\u0000"/g, (_, index: string) => marks[Number(index)]!);
}

/** A seeded or secure source of random bytes. */
export function byteSource(seed: string): (count: number) => Uint8Array {
  if (seed === '') return (count) => crypto.getRandomValues(new Uint8Array(count));
  // xoshiro128** seeded from an FNV-1a hash of the seed text, spread with splitmix32.
  let h = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(seed)) h = Math.imul(h ^ byte, 0x01000193) >>> 0;
  const split = () => {
    h = (h + 0x9e3779b9) >>> 0;
    let z = h;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };
  const s = [split(), split(), split(), split()];
  const next = () => {
    const result = Math.imul(((Math.imul(s[1]!, 5) << 7) | (Math.imul(s[1]!, 5) >>> 25)) >>> 0, 9) >>> 0;
    const t = (s[1]! << 9) >>> 0;
    s[2]! ^= s[0]!; s[3]! ^= s[1]!; s[1]! ^= s[2]!; s[0]! ^= s[3]!; s[2]! ^= t;
    s[3] = ((s[3]! << 11) | (s[3]! >>> 21)) >>> 0;
    return result;
  };
  return (count) => {
    const out = new Uint8Array(count);
    for (let i = 0; i < count; i += 4) {
      const word = next();
      for (let j = 0; j < 4 && i + j < count; j++) out[i + j] = (word >>> (j * 8)) & 0xff;
    }
    return out;
  };
}

/** Uniform random bigint in [0, bound) from a byte source, by rejection. */
export function randomBelow(random: (count: number) => Uint8Array, bound: bigint): bigint {
  if (bound <= 1n) return 0n;
  const bits = (bound - 1n).toString(2).length;
  const bytes = Math.ceil(bits / 8);
  const mask = (1n << BigInt(bits)) - 1n;
  for (;;) {
    let value = 0n;
    for (const byte of random(bytes)) value = (value << 8n) | BigInt(byte);
    value &= mask;
    if (value < bound) return value;
  }
}

/** A point in time from an ISO 8601 date-time, or Unix milliseconds; empty means now. */
export function readInstant(text: string, label: string): number {
  const trimmed = text.trim();
  if (trimmed === '') return Date.now();
  if (/^-?\d+$/.test(trimmed)) return Number(trimmed);
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2}))?$/.test(trimmed)) {
    throw new ToolError(`${label} must be an ISO 8601 date or date-time with Z or an offset (2024-05-01T12:00:00Z), or Unix milliseconds`);
  }
  const ms = Date.parse(trimmed.length === 10 ? `${trimmed}T00:00:00Z` : trimmed);
  if (Number.isNaN(ms) || impossibleDate(trimmed)) throw new ToolError(`${label} "${trimmed}" is not a real date`);
  return ms;
}

/** Unix ms as ISO 8601; a time outside the range of dates is described instead of throwing. */
export const iso = (ms: number): string => isoDate(ms);
