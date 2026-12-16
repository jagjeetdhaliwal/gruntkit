import { ToolError, type Engine, type Param } from '../../registry.ts';
import { fromUtf8, toHex, utf8 } from './util.ts';

/** The standards' data, which only a page's tables use: imported when the build asks for them, never in the browser. */
const standards = () => import('../hashing/standards.ts');

// Base58 (Bitcoin alphabet, with optional Base58Check), Ascii85 and Z85, and Base45 (RFC 9285).
// Each works on bytes; `bytes` says whether those bytes are given and shown as UTF-8 text or as hex.

const MAX_BASE58_BYTES = 8192;

export const bytesParam: Param = {
  type: 'enum', values: ['text', 'hex'], default: 'text',
  description: 'How the plain side is written: text (its UTF-8 bytes) or hex (for binary data such as keys and hashes). Applies to the input when encoding and to the output when decoding.',
};

const directionParam: Param = { type: 'enum', values: ['encode', 'decode'], description: 'encode turns the bytes into the encoding; decode turns it back.', default: 'encode' };

export function plainBytes(input: string, bytes: string): Uint8Array<ArrayBuffer> {
  if (bytes === 'text') return utf8(input);
  const cleaned = input.replace(/\b0x/gi, '').replace(/[\s:,-]/g, '');
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(cleaned)) throw new ToolError('input is not hex: it must be an even number of hexadecimal digits (spaces and colons are allowed)');
  return Uint8Array.from(cleaned.match(/../g) ?? [], (pair) => parseInt(pair, 16));
}

/** The decoded bytes as text or hex, with both in `data`. */
export function decoded(bytes: Uint8Array, format: string, name: string) {
  const hex = toHex(bytes);
  if (format === 'hex') return { text: hex, data: { hex, length: bytes.length } };
  let text: string;
  try {
    text = fromUtf8(bytes, name);
  } catch {
    throw new ToolError(`The decoded ${name} bytes are not valid UTF-8 text; set bytes to "hex" to see them as hex (${bytes.length} bytes)`);
  }
  return { text, data: { text, hex, length: bytes.length } };
}

// ---------------------------------------------------------------------------
// Base58

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function base58Encode(bytes: Uint8Array): string {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  // Repeated division of the big-endian number by 58, digits kept least significant first.
  const digits: number[] = [];
  for (let i = zeros; i < bytes.length; i++) {
    let carry = bytes[i]!;
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j]! * 256;
      digits[j] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) { digits.push(carry % 58); carry = Math.floor(carry / 58); }
  }
  return '1'.repeat(zeros) + digits.reverse().map((d) => B58[d]).join('');
}

export function base58Decode(text: string): Uint8Array<ArrayBuffer> {
  let ones = 0;
  while (ones < text.length && text[ones] === '1') ones++;
  const bytes: number[] = [];
  for (let i = ones; i < text.length; i++) {
    let carry = B58.indexOf(text[i]!);
    if (carry < 0) throw new ToolError(`"${text[i]}" is not a Base58 character (the Bitcoin alphabet leaves out 0, O, I and l)`);
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j]! * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  return Uint8Array.from([...new Array<number>(ones).fill(0), ...bytes.reverse()]);
}

async function doubleSha256(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const once = await crypto.subtle.digest('SHA-256', bytes);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', once));
}

export const base58: Engine = {
  id: 'base58',
  params: {
    input: { type: 'text', description: 'Text or hex to encode, or Base58 to decode.', required: true },
    direction: directionParam,
    bytes: bytesParam,
    check: { type: 'boolean', description: 'Base58Check, as Bitcoin addresses and WIF keys use: encoding appends the first 4 bytes of SHA-256(SHA-256(data)); decoding verifies and removes them.', default: false },
  },
  /** The rule, the alphabet's source and its test vectors (see standards.ts). */
  tables: async (fixed) => (fixed.check || fixed.bytes ? undefined : [(await standards()).encodingTable('base58', fixed.direction)]),
  async run({ input, direction, bytes, check }) {
    if (direction === 'encode') {
      const data = plainBytes(input, bytes);
      if (data.length > MAX_BASE58_BYTES) throw new ToolError(`Base58 input is limited to ${MAX_BASE58_BYTES} bytes; got ${data.length}`);
      const full = check ? Uint8Array.from([...data, ...(await doubleSha256(data)).subarray(0, 4)]) : data;
      const text = base58Encode(full);
      return { text, data: { encoded: text, check, length: data.length } };
    }
    const text = input.trim();
    if (text === '') throw new ToolError('input is empty');
    if (text.length > MAX_BASE58_BYTES * 2) throw new ToolError(`Base58 input is limited to ${MAX_BASE58_BYTES * 2} characters`);
    let data = base58Decode(text);
    if (check) {
      if (data.length < 4) throw new ToolError('Base58Check data must be at least 4 bytes (the checksum)');
      const body = data.slice(0, -4);
      const sum = (await doubleSha256(body)).subarray(0, 4);
      if (!sum.every((b, i) => b === data[data.length - 4 + i])) throw new ToolError(`Base58Check checksum does not match: expected ${toHex(sum)}, found ${toHex(data.subarray(-4))}; the text has a typo or is not Base58Check`);
      data = body;
    }
    const out = decoded(data, bytes, 'Base58');
    return { text: out.text, data: { ...out.data, ...(check ? { version: data.length ? data[0] : null, checksumValid: true } : {}) } };
  },
};

// ---------------------------------------------------------------------------
// Base85: Ascii85 (Adobe, btoa) and Z85 (ZeroMQ RFC 32)

const Z85 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?&<>()[]{}@%$#';

function base85Encode(bytes: Uint8Array, variant: string): string {
  const z85 = variant === 'z85';
  if (z85 && bytes.length % 4 !== 0) throw new ToolError(`Z85 encodes whole 4-byte groups only; the input is ${bytes.length} bytes (pad it to a multiple of 4)`);
  let out = '';
  for (let i = 0; i < bytes.length; i += 4) {
    const n = Math.min(4, bytes.length - i);
    let value = 0;
    for (let j = 0; j < 4; j++) value = value * 256 + (bytes[i + j] ?? 0);
    if (!z85 && n === 4 && value === 0) { out += 'z'; continue; }
    const chars: string[] = [];
    for (let j = 0; j < 5; j++) { chars.unshift(z85 ? Z85[value % 85]! : String.fromCharCode(33 + (value % 85))); value = Math.floor(value / 85); }
    out += chars.slice(0, n + 1).join('');
  }
  return out;
}

function base85Decode(text: string, variant: string): Uint8Array<ArrayBuffer> {
  const z85 = variant === 'z85';
  let body = text.replace(/\s+/g, '');
  if (!z85) body = body.replace(/^<~/, '').replace(/~>$/, '');
  const out: number[] = [];
  let group: number[] = [];
  const flush = (count: number) => {
    let value = 0;
    for (let j = 0; j < 5; j++) value = value * 85 + (group[j] ?? 84);
    if (value > 0xffffffff) throw new ToolError('A Base85 group is larger than 2^32 - 1, so the text is not valid Base85');
    for (let j = 0; j < count; j++) out.push(Math.floor(value / 256 ** (3 - j)) % 256);
    group = [];
  };
  for (const ch of body) {
    if (!z85 && ch === 'z') {
      if (group.length) throw new ToolError('"z" (four zero bytes) may only appear between groups of five characters');
      out.push(0, 0, 0, 0);
      continue;
    }
    const value = z85 ? Z85.indexOf(ch) : ch.charCodeAt(0) - 33;
    if (value < 0 || value > 84) {
      throw new ToolError(z85
        ? `"${ch}" is not a Z85 character (Z85 uses 0-9, a-z, A-Z and . - : + = ^ ! / * ? & < > ( ) [ ] { } @ % $ #)`
        : `"${ch}" is not an Ascii85 character (Ascii85 uses ! to u, plus z for four zero bytes)`);
    }
    group.push(value);
    if (group.length === 5) flush(4);
  }
  if (group.length) {
    if (z85) throw new ToolError('Z85 text must be a multiple of 5 characters long');
    if (group.length === 1) throw new ToolError('Ascii85 text ends with a single character, which cannot encode a byte');
    flush(group.length - 1);
  }
  return Uint8Array.from(out);
}

export const base85: Engine = {
  id: 'base85',
  params: {
    input: { type: 'text', description: 'Text or hex to encode, or Base85 to decode. Whitespace in encoded text is ignored.', required: true },
    direction: directionParam,
    variant: { type: 'enum', values: ['ascii85', 'z85'], description: 'ascii85: Adobe Ascii85 as in PDF and PostScript (characters ! to u, "z" for four zero bytes). z85: the ZeroMQ alphabet, safe in source code and JSON, for whole 4-byte groups.', default: 'ascii85' },
    bytes: bytesParam,
    delimiters: { type: 'boolean', description: 'Ascii85 only: wrap the encoded text in <~ and ~>, as Adobe tools write it. Decoding accepts it either way.', default: false },
  },
  /** For each variant the page offers: its rule, its standard and its test vectors (see standards.ts). */
  tables: async (fixed) => {
    if (fixed.delimiters || fixed.bytes) return undefined;
    const { encodingTable } = await standards();
    return (fixed.variant ? [fixed.variant as string] : ['ascii85', 'z85']).map((variant) => encodingTable(variant, fixed.direction, { variant }));
  },
  run({ input, direction, variant, bytes, delimiters }) {
    if (direction === 'encode') {
      const body = base85Encode(plainBytes(input, bytes), variant);
      const text = variant === 'ascii85' && delimiters ? `<~${body}~>` : body;
      return { text, data: { encoded: text, variant } };
    }
    return decoded(base85Decode(input, variant), bytes, variant === 'z85' ? 'Z85' : 'Ascii85');
  },
};

// ---------------------------------------------------------------------------
// Base45 (RFC 9285)

const B45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

function base45Encode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 2) {
    if (i + 1 < bytes.length) {
      const n = bytes[i]! * 256 + bytes[i + 1]!;
      out += B45[n % 45]! + B45[Math.floor(n / 45) % 45]! + B45[Math.floor(n / 2025)]!;
    } else {
      const n = bytes[i]!;
      out += B45[n % 45]! + B45[Math.floor(n / 45)]!;
    }
  }
  return out;
}

function base45Decode(text: string): Uint8Array<ArrayBuffer> {
  if (text.length % 3 === 1) {
    const n = text.length;
    throw new ToolError(`Base45 text is ${n} character${n === 1 ? '' : 's'} long, but valid Base45 never has a length that is one more than a multiple of 3; check a character was not lost when copying`);
  }
  const values = Array.from(text, (ch) => {
    const value = B45.indexOf(ch);
    if (value < 0) throw new ToolError(`"${ch}" is not a Base45 character (0-9, A-Z, space and $ % * + - . / :)`);
    return value;
  });
  const out: number[] = [];
  for (let i = 0; i < values.length; i += 3) {
    if (i + 2 < values.length) {
      const n = values[i]! + values[i + 1]! * 45 + values[i + 2]! * 2025;
      if (n > 0xffff) throw new ToolError(`The Base45 triplet "${text.slice(i, i + 3)}" is above 65535, so the text is not valid Base45`);
      out.push(n >> 8, n & 0xff);
    } else {
      const n = values[i]! + values[i + 1]! * 45;
      if (n > 0xff) throw new ToolError(`The final Base45 pair "${text.slice(i)}" is above 255, so the text is not valid Base45`);
      out.push(n);
    }
  }
  return Uint8Array.from(out);
}

export const base45: Engine = {
  id: 'base45',
  params: {
    input: { type: 'text', description: 'Text or hex to encode, or Base45 to decode. A leading "HC1:" (EU health certificate QR payloads) is removed before decoding.', required: true },
    direction: directionParam,
    bytes: bytesParam,
  },
  /** The rule, the standard and the test vectors of RFC 9285 (see standards.ts). */
  tables: async (fixed) => (fixed.bytes ? undefined : [(await standards()).encodingTable('base45', fixed.direction)]),
  run({ input, direction, bytes }) {
    if (direction === 'encode') {
      const text = base45Encode(plainBytes(input, bytes));
      return { text, data: { encoded: text } };
    }
    // Space is a Base45 character, so only line breaks around the text are trimmed.
    const text = input.replace(/^[\r\n]+|[\r\n]+$/g, '').replace(/^HC1:/, '');
    return decoded(base45Decode(text), bytes, 'Base45');
  },
};
