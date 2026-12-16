import { ToolError, type Engine } from '../../registry.ts';
import { assertExactNumbers } from '../json-number.ts';
import { describeJsonError } from '../data/json-tools.ts';
import { graphemes } from '../text/shared.ts';
import { keccak256, sha3 } from '../hashing/keccak.ts';
import { ripemd160 } from '../hashing/ripemd160.ts';
import { randomIndex, toBase64Url, toHex, utf8, wholeNumber } from './util.ts';

/** The standards' data, which only a page's tables use: imported when the build asks for them, never in the browser. */
const standards = () => import('../hashing/standards.ts');

// MD5 (RFC 1321). K[i] = floor(2^32 * abs(sin(i + 1))).
const K = new Uint32Array([
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
  0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
  0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
  0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
  0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
  0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
]);
const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];

export function md5(message: Uint8Array): Uint8Array {
  const length = message.length;
  const padded = new Uint8Array((((length + 8) >> 6) + 1) << 6);
  padded.set(message);
  padded[length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, (length << 3) >>> 0, true);
  view.setUint32(padded.length - 4, Math.floor(length / 0x20000000), true);
  let [a0, b0, c0, d0] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  const m = new Uint32Array(16);
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) m[i] = view.getUint32(offset + i * 4, true);
    let [a, b, c, d] = [a0, b0, c0, d0];
    for (let i = 0; i < 64; i++) {
      const round = i >> 4;
      let f: number;
      let g: number;
      if (round === 0) [f, g] = [(b & c) | (~b & d), i];
      else if (round === 1) [f, g] = [(d & b) | (~d & c), (5 * i + 1) % 16];
      else if (round === 2) [f, g] = [b ^ c ^ d, (3 * i + 5) % 16];
      else [f, g] = [c ^ (b | ~d), (7 * i) % 16];
      const sum = (a + f + K[i]! + m[g]!) >>> 0;
      const shift = S[round * 4 + (i % 4)]!;
      [a, d, c, b] = [d, c, b, (b + ((sum << shift) | (sum >>> (32 - shift)))) >>> 0];
    }
    [a0, b0, c0, d0] = [(a0 + a) >>> 0, (b0 + b) >>> 0, (c0 + c) >>> 0, (d0 + d) >>> 0];
  }
  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((word, i) => outView.setUint32(i * 4, word, true));
  return out;
}

const ALGORITHMS = ['MD5', 'SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'] as const;
// Hashes Web Crypto lacks, written from their specifications (FIPS 202, and the RIPEMD-160 paper).
const EXTRA: Record<string, (bytes: Uint8Array) => Uint8Array> = {
  'SHA3-224': (b) => sha3(b, 224), 'SHA3-256': (b) => sha3(b, 256), 'SHA3-384': (b) => sha3(b, 384), 'SHA3-512': (b) => sha3(b, 512),
  'Keccak-256': keccak256, 'RIPEMD-160': ripemd160,
};

async function digest(algorithm: string, bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  if (EXTRA[algorithm]) return toHex(EXTRA[algorithm](bytes));
  return toHex(algorithm === 'MD5' ? md5(bytes) : new Uint8Array(await crypto.subtle.digest(algorithm, bytes)));
}

export const multiHash: Engine = {
  id: 'multi-hash',
  params: {
    input: { type: 'text', description: 'Text to hash (as UTF-8 bytes).', required: true },
    algorithm: { type: 'enum', values: ['all', ...ALGORITHMS, ...Object.keys(EXTRA)], description: 'One algorithm, or all for MD5, SHA-1, SHA-256, SHA-384 and SHA-512 together. Keccak-256 is the original Keccak padding that Ethereum uses, not SHA3-256.', default: 'all' },
  },
  /** One algorithm's size, standard and test vectors; every algorithm's on a page that leaves the choice open (see standards.ts). */
  tables: async (fixed) => (await standards()).digestTables(fixed.algorithm, [...ALGORITHMS, ...Object.keys(EXTRA)]),
  async run({ input, algorithm }) {
    const bytes = utf8(input);
    if (algorithm !== 'all') {
      const hex = await digest(algorithm, bytes);
      return { text: hex, data: { algorithm, hex } };
    }
    const hashes: Record<string, string> = {};
    for (const name of ALGORITHMS) hashes[name] = await digest(name, bytes);
    return { text: Object.entries(hashes).map(([name, hex]) => `${name}: ${hex}`).join('\n'), data: { hashes } };
  },
};

const NANOID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';

export const nanoid: Engine = {
  id: 'nanoid',
  params: {
    length: { type: 'number', description: 'Characters per ID (1-256).', default: 21 },
    count: { type: 'number', description: 'How many IDs to generate (1-1000).', default: 1 },
    alphabet: { type: 'string', description: 'Characters to draw from (2-256 distinct characters). Default: A-Z a-z 0-9 _ -', default: '' },
  },
  run({ length, count, alphabet }) {
    wholeNumber(length, 'length', 1, 256);
    wholeNumber(count, 'count', 1, 1000);
    // Split into characters as a person sees them, so 👍🏽 or e + combining accent stays one symbol.
    const symbols = graphemes((alphabet as string) || NANOID_ALPHABET);
    if (symbols.length < 2 || symbols.length > 256) throw new ToolError('alphabet must have between 2 and 256 characters');
    if (new Set(symbols).size !== symbols.length) throw new ToolError('alphabet must not repeat a character, or the IDs would not be uniformly random');
    const ids = Array.from({ length: count }, () => Array.from({ length }, () => symbols[randomIndex(symbols.length)]).join(''));
    return { text: ids.join('\n'), data: { ids } };
  },
};

const HMAC_HASH = { HS256: 'SHA-256', HS384: 'SHA-384', HS512: 'SHA-512' } as const;

function secretBytes(secret: string, encoding: string): Uint8Array<ArrayBuffer> {
  if (encoding === 'utf8') return utf8(secret);
  if (encoding === 'hex') {
    if (!/^(?:[0-9a-fA-F]{2})+$/.test(secret)) throw new ToolError('secret is not hex: it must be an even number of hexadecimal digits');
    return Uint8Array.from(secret.match(/../g)!, (pair) => parseInt(pair, 16));
  }
  const cleaned = secret.replace(/=+$/, '').replaceAll('-', '+').replaceAll('_', '/');
  if (!/^[A-Za-z0-9+/]+$/.test(cleaned) || cleaned.length % 4 === 1) throw new ToolError('secret is not valid Base64 or Base64URL');
  return Uint8Array.from(atob(cleaned.padEnd(Math.ceil(cleaned.length / 4) * 4, '=')), (ch) => ch.charCodeAt(0));
}

function jsonObject(text: string, what: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new ToolError(`${what} is not valid JSON: ${describeJsonError(text) ?? (error as Error).message}`);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ToolError(`${what} must be a JSON object, such as {"sub":"123"}`);
  // JSON.parse changes numbers beyond 2^53 or with too many digits; the token would carry the changed value.
  assertExactNumbers(text, what);
  return value as Record<string, unknown>;
}

export const jwtSign: Engine = {
  id: 'jwt-sign',
  params: {
    input: { type: 'text', description: 'The payload (claims) as a JSON object. It is re-serialised as compact JSON and signed; nothing is added, so include iat, exp and other claims yourself, in seconds since the epoch.', required: true },
    secret: { type: 'string', description: 'The HMAC secret.', required: true },
    algorithm: { type: 'enum', values: Object.keys(HMAC_HASH), description: 'HMAC algorithm.', default: 'HS256' },
    secretEncoding: { type: 'enum', values: ['utf8', 'base64', 'hex'], description: 'How to turn the secret into key bytes: as UTF-8 text, or decoded from Base64/Base64URL or hex.', default: 'utf8' },
    header: { type: 'text', description: 'Extra header fields as a JSON object, such as {"kid":"key-1"}. alg is always set from algorithm; typ defaults to JWT.', default: '' },
  },
  async run({ input, secret, algorithm, secretEncoding, header }) {
    const claims = (input as string).trim();
    if (claims === '') throw new ToolError('Enter the claims as a JSON object, such as {"sub":"123","exp":1767225600}');
    // Three dot-separated Base64URL parts: a token pasted where its claims belong.
    if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(claims)) {
      throw new ToolError('This is already a JWT, not a JSON payload; use JWT Decoder to read its claims, then paste them here to sign them again');
    }
    const payload = jsonObject(input, 'input');
    for (const claim of ['exp', 'nbf', 'iat']) {
      if (claim in payload && typeof payload[claim] !== 'number') throw new ToolError(`The ${claim} claim must be a number of seconds since the epoch (RFC 7519)`);
    }
    const extra = (header as string).trim() === '' ? {} : jsonObject(header, 'header');
    if ('alg' in extra && extra.alg !== algorithm) throw new ToolError(`header.alg (${String(extra.alg)}) contradicts algorithm (${algorithm}); remove it from header`);
    const fullHeader = { alg: algorithm as string, typ: 'JWT', ...extra };
    const key = secretBytes(secret, secretEncoding);
    if (key.length === 0) throw new ToolError('secret is empty');
    const signingInput = `${toBase64Url(utf8(JSON.stringify(fullHeader)))}.${toBase64Url(utf8(JSON.stringify(payload)))}`;
    const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: HMAC_HASH[algorithm as keyof typeof HMAC_HASH] }, false, ['sign']);
    const signature = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, utf8(signingInput)));
    const token = `${signingInput}.${toBase64Url(signature)}`;
    return { text: token, data: { token, header: fullHeader, payload } };
  },
};
