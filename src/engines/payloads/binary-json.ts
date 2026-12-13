import { ToolError, type Engine } from '../../registry.ts';
import { BYTES_PARAM, hex, iso, jsonWithBigints, readBytes } from './bytes.ts';
import { setOwn } from '../data/json-tools.ts';

// Read MessagePack, CBOR (RFC 8949) and BSON into JSON. Values JSON cannot
// hold are written as small tagged objects: {"$binary": hex}, {"$ext": type},
// {"$tag": n}, {"$oid": hex}, {"$date": iso}. Integers beyond 2^53 stay exact.

class FormatError extends Error {}
type Value = unknown;

class Reader {
  at = 0;
  readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) { this.bytes = bytes; }
  get view() { return new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength); }
  need(count: number): void {
    if (this.at + count > this.bytes.length) throw new FormatError(`the data ends early: ${count} more bytes were needed at offset ${this.at}`);
  }
  u8(): number { this.need(1); return this.bytes[this.at++]!; }
  take(count: number): Uint8Array { this.need(count); const out = this.bytes.subarray(this.at, this.at + count); this.at += count; return out; }
  uint(size: number, little = false): number | bigint {
    this.need(size);
    const v = this.view;
    const at = this.at;
    this.at += size;
    if (size === 1) return v.getUint8(at);
    if (size === 2) return v.getUint16(at, little);
    if (size === 4) return v.getUint32(at, little);
    const big = v.getBigUint64(at, little);
    return big <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(big) : big;
  }
  int(size: number, little = false): number | bigint {
    this.need(size);
    const v = this.view;
    const at = this.at;
    this.at += size;
    if (size === 1) return v.getInt8(at);
    if (size === 2) return v.getInt16(at, little);
    if (size === 4) return v.getInt32(at, little);
    const big = v.getBigInt64(at, little);
    return big <= BigInt(Number.MAX_SAFE_INTEGER) && big >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(big) : big;
  }
  float(size: number, little = false): number {
    this.need(size);
    const at = this.at;
    this.at += size;
    return size === 4 ? this.view.getFloat32(at, little) : this.view.getFloat64(at, little);
  }
  text(count: number): string {
    const bytes = this.take(count);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new FormatError(`a string at offset ${this.at - count} is not valid UTF-8`); }
  }
}

const num = (value: number | bigint): number => {
  if (typeof value === 'bigint') throw new FormatError('a length is too large');
  return value;
};

/** JSON has no NaN or Infinity; write them as strings so nothing is lost silently. */
const finite = (value: number): Value => (Number.isFinite(value) ? value : String(value));

function mapKey(key: Value): string {
  return typeof key === 'string' ? key : jsonWithBigints(key, 0);
}

// ------------------------------------------------------------------ MessagePack

function readMsgpack(r: Reader, depth: number): Value {
  if (depth > 256) throw new FormatError('nested more than 256 deep');
  const b = r.u8();
  if (b <= 0x7f) return b;
  if (b >= 0xe0) return b - 256;
  if ((b & 0xf0) === 0x80) return msgMap(r, b & 0x0f, depth);
  if ((b & 0xf0) === 0x90) return msgArray(r, b & 0x0f, depth);
  if ((b & 0xe0) === 0xa0) return r.text(b & 0x1f);
  switch (b) {
    case 0xc0: return null;
    case 0xc2: return false;
    case 0xc3: return true;
    case 0xc4: case 0xc5: case 0xc6: return { $binary: hex(r.take(num(r.uint(1 << (b - 0xc4))))) };
    case 0xc7: case 0xc8: case 0xc9: {
      const size = num(r.uint(1 << (b - 0xc7)));
      return extension(r.int(1) as number, r.take(size));
    }
    case 0xca: return finite(r.float(4));
    case 0xcb: return finite(r.float(8));
    case 0xcc: case 0xcd: case 0xce: case 0xcf: return r.uint(1 << (b - 0xcc));
    case 0xd0: case 0xd1: case 0xd2: case 0xd3: return r.int(1 << (b - 0xd0));
    case 0xd4: case 0xd5: case 0xd6: case 0xd7: case 0xd8: {
      const type = r.int(1) as number;
      return extension(type, r.take(1 << (b - 0xd4)));
    }
    case 0xd9: case 0xda: case 0xdb: return r.text(num(r.uint(1 << (b - 0xd9))));
    case 0xdc: case 0xdd: return msgArray(r, num(r.uint(b === 0xdc ? 2 : 4)), depth);
    case 0xde: case 0xdf: return msgMap(r, num(r.uint(b === 0xde ? 2 : 4)), depth);
    default: throw new FormatError(`0x${b.toString(16)} at offset ${r.at - 1} is never used in MessagePack`);
  }
}

function extension(type: number, data: Uint8Array): Value {
  if (type === -1) {
    // The timestamp extension: 32-bit seconds, 64-bit nanoseconds+seconds, or 96-bit.
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let seconds: bigint;
    let nanos = 0;
    if (data.length === 4) seconds = BigInt(view.getUint32(0));
    else if (data.length === 8) { const all = view.getBigUint64(0); nanos = Number(all >> 34n); seconds = all & 0x3ffffffffn; }
    else if (data.length === 12) { nanos = view.getUint32(0); seconds = view.getBigInt64(4); }
    else return { $ext: type, data: hex(data) };
    const ms = Number(seconds) * 1000 + Math.floor(nanos / 1e6);
    return { $timestamp: Number.isFinite(ms) && Math.abs(ms) < 8.64e15 ? `${iso(ms).slice(0, 19)}.${String(nanos).padStart(9, '0')}Z` : seconds.toString(), seconds: Number(seconds), nanoseconds: nanos };
  }
  return { $ext: type, data: hex(data) };
}

function msgArray(r: Reader, count: number, depth: number): Value[] {
  const out: Value[] = [];
  for (let i = 0; i < count; i++) out.push(readMsgpack(r, depth + 1));
  return out;
}

function msgMap(r: Reader, count: number, depth: number): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (let i = 0; i < count; i++) {
    const key = mapKey(readMsgpack(r, depth + 1));
    // Own keys: out["__proto__"] = x would set the prototype and drop the key.
    setOwn(out, key, readMsgpack(r, depth + 1));
  }
  return out;
}

// ------------------------------------------------------------------ CBOR

const BREAK = Symbol('break');

function cborLength(r: Reader, info: number): number | bigint | null {
  if (info < 24) return info;
  if (info <= 27) return r.uint(1 << (info - 24));
  if (info === 31) return null;
  throw new FormatError(`additional information ${info} at offset ${r.at - 1} is reserved`);
}

function halfFloat(bits: number): number {
  const exponent = (bits >> 10) & 0x1f;
  const fraction = bits & 0x3ff;
  const sign = bits & 0x8000 ? -1 : 1;
  if (exponent === 0) return sign * 2 ** -14 * (fraction / 1024);
  if (exponent === 31) return fraction ? NaN : sign * Infinity;
  return sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}

function readCbor(r: Reader, depth: number): Value | typeof BREAK {
  if (depth > 256) throw new FormatError('nested more than 256 deep');
  const first = r.u8();
  const major = first >> 5;
  const info = first & 0x1f;
  if (major === 7) {
    if (info === 20) return false;
    if (info === 21) return true;
    if (info === 22) return null;
    if (info === 23) return { $undefined: true };
    if (info === 25) return finite(halfFloat(r.uint(2) as number));
    if (info === 26) return finite(r.float(4));
    if (info === 27) return finite(r.float(8));
    if (info === 31) return BREAK;
    if (info < 24) return { $simple: info };
    if (info === 24) return { $simple: r.u8() };
    throw new FormatError(`additional information ${info} at offset ${r.at - 1} is reserved`);
  }
  const length = cborLength(r, info);
  switch (major) {
    case 0: return length ?? fail('an integer has no indefinite-length form');
    case 1: {
      if (length === null) return fail('an integer has no indefinite-length form');
      if (typeof length === 'bigint') return -1n - length;
      return length < Number.MAX_SAFE_INTEGER ? -1 - length : -1n - BigInt(length);
    }
    case 2: case 3: {
      let bytes: Uint8Array;
      if (length === null) {
        const parts: Uint8Array[] = [];
        for (;;) {
          // RFC 8949 3.2.3: each chunk is a definite-length string of the same major type.
          const head = r.bytes[r.at];
          if (head !== 0xff && (head === undefined || head >> 5 !== major || (head & 0x1f) === 31)) {
            if (head === undefined) r.need(1);
            throw new FormatError(`a chunk of an indefinite-length ${major === 2 ? 'byte' : 'text'} string at offset ${r.at} is not a definite-length ${major === 2 ? 'byte' : 'text'} string`);
          }
          const chunk = readCbor(r, depth + 1);
          if (chunk === BREAK) break;
          parts.push(major === 2 ? decodeHex((chunk as { $binary: string }).$binary) : new TextEncoder().encode(chunk as string));
        }
        bytes = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
        let at = 0;
        for (const part of parts) { bytes.set(part, at); at += part.length; }
      } else bytes = r.take(num(length));
      if (major === 2) return { $binary: hex(bytes) };
      try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new FormatError('a text string is not valid UTF-8'); }
    }
    case 4: {
      const out: Value[] = [];
      for (let i = 0; length === null || i < num(length); i++) {
        const item = readCbor(r, depth + 1);
        if (item === BREAK) { if (length === null) break; throw new FormatError('an unexpected break code'); }
        out.push(item);
      }
      return out;
    }
    case 5: {
      const out: Record<string, Value> = {};
      for (let i = 0; length === null || i < num(length); i++) {
        const key = readCbor(r, depth + 1);
        if (key === BREAK) { if (length === null) break; throw new FormatError('an unexpected break code'); }
        const value = readCbor(r, depth + 1);
        if (value === BREAK) throw new FormatError('a map key has no value');
        setOwn(out, mapKey(key), value);
      }
      return out;
    }
    case 6: {
      const value = readCbor(r, depth + 1);
      if (value === BREAK) throw new FormatError('a tag has no content');
      if (length === null) return fail('a tag has no indefinite-length form');
      const tag = length;
      if (tag === 1 && typeof value === 'number') return { $tag: 1, value, date: iso(value * 1000) };
      if ((tag === 2 || tag === 3) && value && typeof value === 'object' && '$binary' in value) {
        const big = BigInt(`0x${(value as { $binary: string }).$binary || '0'}`);
        return tag === 2 ? big : -1n - big;
      }
      return { $tag: typeof tag === 'bigint' ? tag.toString() : tag, value };
    }
  }
  throw new FormatError('unreachable');
}

const fail = (message: string): never => { throw new FormatError(message); };
const decodeHex = (text: string) => Uint8Array.from(text.match(/../g) ?? [], (pair) => parseInt(pair, 16));

// ------------------------------------------------------------------ BSON

function cstring(r: Reader): string {
  const end = r.bytes.indexOf(0, r.at);
  if (end < 0) throw new FormatError('a name is never terminated');
  const text = r.text(end - r.at);
  r.at++;
  return text;
}

function readBsonDocument(r: Reader, asArray: boolean, depth: number): Value {
  if (depth > 256) throw new FormatError('nested more than 256 deep');
  const start = r.at;
  const size = r.int(4, true) as number;
  if (size < 5 || start + size > r.bytes.length) throw new FormatError(`a document at offset ${start} claims ${size} bytes`);
  const end = start + size;
  const out: Record<string, Value> = {};
  const list: Value[] = [];
  while (r.at < end - 1) {
    const type = r.u8();
    const name = cstring(r);
    let value: Value;
    switch (type) {
      case 0x01: value = finite(r.float(8, true)); break;
      case 0x02: case 0x0d: case 0x0e: {
        const length = r.int(4, true) as number;
        if (length < 1) throw new FormatError('a string has a bad length');
        const text = r.text(length - 1);
        r.at++;
        value = type === 0x02 ? text : type === 0x0d ? { $code: text } : { $symbol: text };
        break;
      }
      case 0x03: value = readBsonDocument(r, false, depth + 1); break;
      case 0x04: value = readBsonDocument(r, true, depth + 1); break;
      case 0x05: {
        const length = r.int(4, true) as number;
        const subtype = r.u8();
        const data = r.take(length);
        value = subtype === 4 && length === 16 ? { $uuid: hex(data).replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-') } : { $binary: hex(data), subtype };
        break;
      }
      case 0x06: value = { $undefined: true }; break;
      case 0x07: value = { $oid: hex(r.take(12)) }; break;
      case 0x08: value = r.u8() !== 0; break;
      case 0x09: {
        const ms = r.int(8, true);
        value = { $date: typeof ms === 'number' && Math.abs(ms) < 8.64e15 ? iso(ms) : String(ms) };
        break;
      }
      case 0x0a: value = null; break;
      case 0x0b: value = { $regex: cstring(r), options: cstring(r) }; break;
      case 0x10: value = r.int(4, true); break;
      case 0x11: { const increment = r.uint(4, true); const t = r.uint(4, true); value = { $timestamp: { t, i: increment } }; break; }
      case 0x12: value = r.int(8, true); break;
      case 0x13: value = { $decimal128: hex(r.take(16)) }; break;
      case 0x7f: value = { $maxKey: 1 }; break;
      case 0xff: value = { $minKey: 1 }; break;
      default: throw new FormatError(`element type 0x${type.toString(16)} at offset ${r.at} is not a BSON type this tool reads`);
    }
    if (asArray) list.push(value); else setOwn(out, name, value);
  }
  if (r.u8() !== 0 || r.at !== end) throw new FormatError(`the document at offset ${start} does not end where its size says`);
  return asArray ? list : out;
}

// ------------------------------------------------------------------ engine

function decodeAll(bytes: Uint8Array, format: 'msgpack' | 'cbor' | 'bson'): Value[] {
  const r = new Reader(bytes);
  const values: Value[] = [];
  while (r.at < bytes.length) {
    const value = format === 'msgpack' ? readMsgpack(r, 0) : format === 'cbor' ? readCbor(r, 0) : readBsonDocument(r, false, 0);
    if (value === BREAK) throw new FormatError(`a stray break code at offset ${r.at - 1}`);
    values.push(value);
  }
  return values;
}

const looksLikeBson = (bytes: Uint8Array) => bytes.length >= 5 && new DataView(bytes.buffer, bytes.byteOffset).getInt32(0, true) === bytes.length && bytes[bytes.length - 1] === 0;

export const binaryJson: Engine = {
  id: 'binary-json',
  params: {
    input: { type: 'text', description: 'The encoded bytes as hex or Base64.', required: true },
    encoding: BYTES_PARAM,
    format: { type: 'enum', values: ['auto', 'msgpack', 'cbor', 'bson'], description: 'The binary format. auto takes BSON when the first four bytes give the total length, otherwise whichever of MessagePack and CBOR reads every byte, preferring the one that reads a single value (MessagePack on a tie).', default: 'auto' },
    indent: { type: 'number', description: 'Spaces of JSON indentation (0-8); 0 writes one line.', default: 2 },
  },
  run({ input, encoding, format, indent }) {
    const { bytes } = readBytes(input, encoding);
    const spaces = Math.min(8, Math.max(0, Math.trunc(indent)));
    const tryFormat = (name: 'msgpack' | 'cbor' | 'bson') => {
      try { return { name, values: decodeAll(bytes, name) }; } catch (error) {
        if (error instanceof FormatError) return { name, error: error.message };
        throw error;
      }
    };
    let chosen: { name: string; values?: Value[]; error?: string };
    if (format !== 'auto') chosen = tryFormat(format);
    else if (looksLikeBson(bytes)) chosen = tryFormat('bson');
    else {
      const msgpack = tryFormat('msgpack');
      const cbor = tryFormat('cbor');
      // Both formats read most byte strings; a reading that yields one whole value is the likelier one.
      if (msgpack.values && cbor.values) chosen = cbor.values.length < msgpack.values.length ? cbor : msgpack;
      else chosen = msgpack.values ? msgpack : cbor.values ? cbor : { name: 'msgpack or cbor', error: `MessagePack: ${msgpack.error}; CBOR: ${cbor.error}` };
    }
    const label: Record<string, string> = { msgpack: 'MessagePack', cbor: 'CBOR', bson: 'BSON' };
    if (!chosen.values) throw new ToolError(`Could not read the bytes as ${label[chosen.name] ?? chosen.name}: ${chosen.error}`);
    const value = chosen.values.length === 1 ? chosen.values[0] : chosen.values;
    return {
      text: jsonWithBigints(value, spaces),
      data: { format: chosen.name, bytes: bytes.length, items: chosen.values.length },
    };
  },
};
