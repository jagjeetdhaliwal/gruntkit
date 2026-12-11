import { ToolError, type Engine } from '../../registry.ts';
import { BYTES_PARAM, hex, readBytes } from './bytes.ts';

// Decode a Protocol Buffers message without its .proto schema, from the wire
// format alone. The text output is in the style of `protoc --decode_raw`:
// field numbers, varints as unsigned decimals, fixed32 and fixed64 as hex.
// A length-delimited field is shown as printable UTF-8 text when it is that,
// else as a nested message when its bytes parse as one, else as bytes. (protoc
// tries the message reading first, so it shows short strings such as "hi" as
// messages.)

interface Field {
  field: number;
  wire: 'varint' | 'fixed64' | 'length' | 'group' | 'fixed32';
  /** Varint as an unsigned decimal, fixed values as hex. */
  value?: string;
  /** Other readings of the same bytes. */
  as?: Record<string, string | number>;
  message?: Field[];
  string?: string;
  bytes?: string;
}

class WireError extends Error {}

function readVarint(bytes: Uint8Array, at: number): [bigint, number] {
  let value = 0n;
  for (let shift = 0n, i = at; i < bytes.length; i++, shift += 7n) {
    if (shift > 63n) throw new WireError('a varint is longer than 10 bytes');
    value |= BigInt(bytes[i]! & 0x7f) << shift;
    if (!(bytes[i]! & 0x80)) return [value & 0xffffffffffffffffn, i + 1];
  }
  throw new WireError('a varint runs past the end of the data');
}

const signed64 = (v: bigint) => (v >= 1n << 63n ? v - (1n << 64n) : v);
const zigzag = (v: bigint) => (v & 1n ? -(v >> 1n) - 1n : v >> 1n);

function utf8Text(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return /[\u0000-\u0008\u000e-\u001f\u007f]/.test(text) ? null : text;
  } catch {
    return null;
  }
}

function parse(bytes: Uint8Array, start: number, end: number, depth: number, endGroup?: number): [Field[], number] {
  if (depth > 64) throw new WireError('messages are nested more than 64 deep');
  const fields: Field[] = [];
  let at = start;
  while (at < end) {
    const [key, next] = readVarint(bytes, at);
    at = next;
    const number = Number(key >> 3n);
    const wire = Number(key & 7n);
    if (number === 0 || number > 536870911) throw new WireError(`field number ${number} is out of range`);
    if (wire === 0) {
      const [value, after] = readVarint(bytes, at);
      at = after;
      const as: Record<string, string | number> = {};
      if (value >= 1n << 63n) as.int64 = signed64(value).toString();
      if (value > 0n) as.sint = zigzag(value).toString();
      if (value <= 1n) as.bool = value === 1n ? 'true' : 'false';
      fields.push({ field: number, wire: 'varint', value: value.toString(), as });
    } else if (wire === 1 || wire === 5) {
      const size = wire === 1 ? 8 : 4;
      if (at + size > end) throw new WireError(`a fixed${size * 8} value runs past the end`);
      const view = new DataView(bytes.buffer, bytes.byteOffset + at, size);
      const raw = size === 8 ? view.getBigUint64(0, true) : BigInt(view.getUint32(0, true));
      const as: Record<string, string | number> = size === 8
        ? { int64: view.getBigInt64(0, true).toString(), double: view.getFloat64(0, true) }
        : { int32: view.getInt32(0, true), float: Number(view.getFloat32(0, true).toPrecision(9)) };
      fields.push({ field: number, wire: size === 8 ? 'fixed64' : 'fixed32', value: `0x${raw.toString(16).padStart(size * 2, '0')}`, as });
      at += size;
    } else if (wire === 2) {
      const [length, after] = readVarint(bytes, at);
      at = after;
      if (BigInt(at) + length > BigInt(end)) throw new WireError('a length-delimited field runs past the end');
      const stop = at + Number(length);
      const body = bytes.subarray(at, stop);
      const field: Field = { field: number, wire: 'length' };
      let nested: Field[] | null = null;
      if (body.length > 0) {
        try { nested = parse(bytes, at, stop, depth + 1)[0]; } catch (error) { if (!(error instanceof WireError)) throw error; }
      }
      const text = utf8Text(body);
      // Readable text wins over a message reading unless the text is not printable.
      if (nested && (text === null || body.length === 0)) field.message = nested;
      else if (text !== null) field.string = text;
      else field.bytes = hex(body);
      if (nested && text !== null) field.as = { message: 'also parses as a nested message' };
      fields.push(field);
      at = stop;
    } else if (wire === 3) {
      const [inner, after] = parse(bytes, at, end, depth + 1, number);
      fields.push({ field: number, wire: 'group', message: inner });
      at = after;
    } else if (wire === 4) {
      if (endGroup !== number) throw new WireError(`an end-group tag for field ${number} has no matching start`);
      return [fields, at];
    } else {
      throw new WireError(`wire type ${wire} does not exist (field ${number})`);
    }
  }
  if (endGroup !== undefined) throw new WireError(`group ${endGroup} is never closed`);
  return [fields, at];
}

/** C-style escaping, as protoc prints strings. */
function cEscape(text: string): string {
  let out = '';
  for (const byte of new TextEncoder().encode(text)) {
    if (byte === 0x0a) out += '\\n';
    else if (byte === 0x0d) out += '\\r';
    else if (byte === 0x09) out += '\\t';
    else if (byte === 0x22) out += '\\"';
    else if (byte === 0x27) out += "\\'";
    else if (byte === 0x5c) out += '\\\\';
    else if (byte < 0x20 || byte >= 0x7f) out += `\\${byte.toString(8).padStart(3, '0')}`;
    else out += String.fromCharCode(byte);
  }
  return out;
}

function render(fields: Field[], depth: number, lines: string[]): void {
  const pad = '  '.repeat(depth);
  for (const f of fields) {
    if (f.message) {
      lines.push(`${pad}${f.field} {`);
      render(f.message, depth + 1, lines);
      lines.push(`${pad}}`);
    } else if (f.string !== undefined) lines.push(`${pad}${f.field}: "${cEscape(f.string)}"`);
    else if (f.bytes !== undefined) lines.push(`${pad}${f.field}: "${f.bytes.match(/../g)?.map((pair) => `\\${parseInt(pair, 16).toString(8).padStart(3, '0')}`).join('') ?? ''}"`);
    else lines.push(`${pad}${f.field}: ${f.value}`);
  }
}

export const protobufDecode: Engine = {
  id: 'protobuf-decode',
  params: {
    input: { type: 'text', description: 'The encoded message as hex or Base64.', required: true },
    encoding: BYTES_PARAM,
    output: { type: 'enum', values: ['text', 'json'], description: 'text prints like protoc --decode_raw; json lists every field with its wire type and the other ways to read its value (signed, zigzag, float).', default: 'text' },
  },
  run({ input, encoding, output }) {
    const { bytes } = readBytes(input, encoding);
    let fields: Field[];
    try {
      fields = parse(bytes, 0, bytes.length, 0)[0];
    } catch (error) {
      if (error instanceof WireError) throw new ToolError(`Not a valid protobuf message: ${error.message}`);
      throw error;
    }
    const lines: string[] = [];
    render(fields, 0, lines);
    const json = JSON.stringify(fields, null, 2);
    return { text: output === 'json' ? json : lines.join('\n'), data: { bytes: bytes.length, fields } };
  },
};
