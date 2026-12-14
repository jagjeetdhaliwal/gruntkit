import { ToolError, type Engine, type Param } from '../../registry.ts';
import { randomBytes, toBase64 } from '../convert/bytes.ts';
import { toHex, utf8 } from '../developer/util.ts';

// Password-based key derivation: PBKDF2 (RFC 8018) through Web Crypto, and scrypt (RFC 7914),
// whose Salsa20/8 core and ROMix are written here and whose PBKDF2 steps use Web Crypto.

export const passwordParam: Param = { type: 'string', description: 'The password. It is used where the tool runs and is not stored or sent anywhere.', required: true, secret: true };
export const saltParam: Param = { type: 'string', description: 'The salt. Leave empty for 16 random bytes, which are reported so the result can be reproduced.', default: '' };
export const saltEncodingParam: Param = { type: 'enum', values: ['utf8', 'hex', 'base64'], description: 'How the salt is written: as text (its UTF-8 bytes), hex or Base64.', default: 'utf8' };
const lengthParam: Param = { type: 'number', description: 'Length of the derived key in bytes (1-1024).', default: 32 };
const outputParam: Param = { type: 'enum', values: ['hex', 'base64'], description: 'How to write the derived key.', default: 'hex' };

export function decodeSalt(salt: string, encoding: string, minimum = 0): Uint8Array<ArrayBuffer> {
  if (salt === '') return randomBytes(16);
  let bytes: Uint8Array<ArrayBuffer>;
  if (encoding === 'utf8') bytes = utf8(salt);
  else if (encoding === 'hex') {
    const cleaned = salt.replace(/[\s:]/g, '');
    if (!/^(?:[0-9a-fA-F]{2})+$/.test(cleaned)) throw new ToolError('salt is not hex: it must be an even number of hexadecimal digits');
    bytes = Uint8Array.from(cleaned.match(/../g)!, (pair) => parseInt(pair, 16));
  } else {
    const cleaned = salt.replace(/\s+/g, '').replaceAll('-', '+').replaceAll('_', '/').replace(/=+$/, '');
    if (!/^[A-Za-z0-9+/]*$/.test(cleaned) || cleaned.length % 4 === 1) throw new ToolError('salt is not valid Base64');
    bytes = Uint8Array.from(atob(cleaned.padEnd(Math.ceil(cleaned.length / 4) * 4, '=')), (ch) => ch.charCodeAt(0));
  }
  if (bytes.length < minimum) throw new ToolError(`salt must be at least ${minimum} bytes; it is ${bytes.length}`);
  return bytes;
}

function wholeIn(value: number, name: string, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) throw new ToolError(`${name} must be a whole number from ${min.toLocaleString('en-US')} to ${max.toLocaleString('en-US')}`);
  return value;
}

export async function pbkdf2Bytes(password: Uint8Array<ArrayBuffer>, salt: Uint8Array<ArrayBuffer>, iterations: number, hash: string, length: number): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash }, key, length * 8));
}

/**
 * PBKDF2-HMAC-SHA-256 with one iteration, as scrypt uses it, built on HMAC. Each 32-byte block i is
 * HMAC(password, salt || INT(i)). Web Crypto's PBKDF2 would do, but Firefox refuses to derive more
 * than 256 bytes, and scrypt needs p x 128 x r bytes.
 */
async function pbkdf2Once(password: Uint8Array<ArrayBuffer>, salt: Uint8Array, length: number): Promise<Uint8Array<ArrayBuffer>> {
  // Some engines refuse an empty HMAC key; HMAC pads keys with zero bytes, so one zero byte is the same key.
  const key = await crypto.subtle.importKey('raw', password.length ? password : Uint8Array.of(0), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const out = new Uint8Array(Math.ceil(length / 32) * 32);
  const input = new Uint8Array(salt.length + 4);
  input.set(salt);
  for (let i = 1; (i - 1) * 32 < length; i++) {
    new DataView(input.buffer).setUint32(salt.length, i);
    out.set(new Uint8Array(await crypto.subtle.sign('HMAC', key, input)), (i - 1) * 32);
  }
  return out.slice(0, length);
}

const result = (key: Uint8Array, output: string, salt: Uint8Array, randomSalt: boolean, details: Record<string, unknown>) => {
  const encoded = output === 'hex' ? toHex(key) : toBase64(key);
  const data = { key: encoded, ...details, salt: toHex(salt), saltBase64: toBase64(salt), randomSalt, length: key.length };
  if (!randomSalt) return { text: encoded, data };
  // Without the random salt the key can never be derived again, so it goes with the key.
  return {
    text: `${encoded}\nsalt (hex): ${toHex(salt)}`,
    data,
    note: 'The salt was made at random. Keep it with the key: to derive the same key again, enter it as the salt with salt encoding hex.',
  };
};

export const pbkdf2: Engine = {
  id: 'pbkdf2',
  params: {
    password: passwordParam,
    salt: saltParam,
    saltEncoding: saltEncodingParam,
    iterations: { type: 'number', description: 'Iteration count (1-10,000,000). OWASP suggests 600,000 for HMAC-SHA-256 and 210,000 for HMAC-SHA-512.', default: 600000 },
    hash: { type: 'enum', values: ['SHA-256', 'SHA-512', 'SHA-384', 'SHA-1'], description: 'The HMAC hash.', default: 'SHA-256' },
    length: { type: 'number', description: 'Length of the derived key in bytes (1-256). Firefox derives at most 256.', default: 32 },
    output: outputParam,
  },
  async run({ password, salt, saltEncoding, iterations, hash, length, output }) {
    wholeIn(iterations, 'iterations', 1, 10_000_000);
    wholeIn(length, 'length', 1, 256);
    const saltBytes = decodeSalt(salt, saltEncoding);
    const key = await pbkdf2Bytes(utf8(password), saltBytes, iterations, hash, length);
    return result(key, output, saltBytes, salt === '', { algorithm: `PBKDF2-HMAC-${hash}`, iterations });
  },
};

// ---------------------------------------------------------------------------
// scrypt

function salsa20_8(b: Uint32Array, x: Uint32Array): void {
  x.set(b);
  const R = (a: number, n: number) => (a << n) | (a >>> (32 - n));
  for (let i = 0; i < 8; i += 2) {
    x[4] = x[4]! ^ (R(x[0]! + x[12]!, 7)); x[8] = x[8]! ^ (R(x[4]! + x[0]!, 9)); x[12] = x[12]! ^ (R(x[8]! + x[4]!, 13)); x[0] = x[0]! ^ (R(x[12]! + x[8]!, 18));
    x[9] = x[9]! ^ (R(x[5]! + x[1]!, 7)); x[13] = x[13]! ^ (R(x[9]! + x[5]!, 9)); x[1] = x[1]! ^ (R(x[13]! + x[9]!, 13)); x[5] = x[5]! ^ (R(x[1]! + x[13]!, 18));
    x[14] = x[14]! ^ (R(x[10]! + x[6]!, 7)); x[2] = x[2]! ^ (R(x[14]! + x[10]!, 9)); x[6] = x[6]! ^ (R(x[2]! + x[14]!, 13)); x[10] = x[10]! ^ (R(x[6]! + x[2]!, 18));
    x[3] = x[3]! ^ (R(x[15]! + x[11]!, 7)); x[7] = x[7]! ^ (R(x[3]! + x[15]!, 9)); x[11] = x[11]! ^ (R(x[7]! + x[3]!, 13)); x[15] = x[15]! ^ (R(x[11]! + x[7]!, 18));
    x[1] = x[1]! ^ (R(x[0]! + x[3]!, 7)); x[2] = x[2]! ^ (R(x[1]! + x[0]!, 9)); x[3] = x[3]! ^ (R(x[2]! + x[1]!, 13)); x[0] = x[0]! ^ (R(x[3]! + x[2]!, 18));
    x[6] = x[6]! ^ (R(x[5]! + x[4]!, 7)); x[7] = x[7]! ^ (R(x[6]! + x[5]!, 9)); x[4] = x[4]! ^ (R(x[7]! + x[6]!, 13)); x[5] = x[5]! ^ (R(x[4]! + x[7]!, 18));
    x[11] = x[11]! ^ (R(x[10]! + x[9]!, 7)); x[8] = x[8]! ^ (R(x[11]! + x[10]!, 9)); x[9] = x[9]! ^ (R(x[8]! + x[11]!, 13)); x[10] = x[10]! ^ (R(x[9]! + x[8]!, 18));
    x[12] = x[12]! ^ (R(x[15]! + x[14]!, 7)); x[13] = x[13]! ^ (R(x[12]! + x[15]!, 9)); x[14] = x[14]! ^ (R(x[13]! + x[12]!, 13)); x[15] = x[15]! ^ (R(x[14]! + x[13]!, 18));
  }
  for (let i = 0; i < 16; i++) b[i] = b[i]! + x[i]!;
}

/** scryptBlockMix on 2r 64-byte blocks held as 32r words; Y is scratch space of the same size. */
function blockMix(block: Uint32Array, y: Uint32Array, r: number, t: Uint32Array, x: Uint32Array): void {
  t.set(block.subarray((2 * r - 1) * 16, 2 * r * 16));
  for (let i = 0; i < 2 * r; i++) {
    for (let k = 0; k < 16; k++) t[k] = t[k]! ^ (block[i * 16 + k]!);
    salsa20_8(t, x);
    // Even blocks go to the first half, odd blocks to the second.
    y.set(t, ((i & 1) * r + (i >> 1)) * 16);
  }
  block.set(y);
}

function roMix(block: Uint32Array, n: number, r: number): void {
  const words = 32 * r;
  const v = new Uint32Array(words * n);
  const y = new Uint32Array(words);
  const t = new Uint32Array(16);
  const x = new Uint32Array(16);
  for (let i = 0; i < n; i++) { v.set(block, i * words); blockMix(block, y, r, t, x); }
  for (let i = 0; i < n; i++) {
    const j = block[(2 * r - 1) * 16]! & (n - 1); // Integerify: the low bits suffice because n is a power of two
    for (let k = 0; k < words; k++) block[k] = block[k]! ^ (v[j * words + k]!);
    blockMix(block, y, r, t, x);
  }
}

export async function scryptBytes(password: Uint8Array<ArrayBuffer>, salt: Uint8Array<ArrayBuffer>, n: number, r: number, p: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
  const b = await pbkdf2Once(password, salt, p * 128 * r);
  const view = new DataView(b.buffer);
  const words = 32 * r;
  for (let i = 0; i < p; i++) {
    const block = new Uint32Array(words);
    for (let k = 0; k < words; k++) block[k] = view.getUint32((i * words + k) * 4, true);
    roMix(block, n, r);
    for (let k = 0; k < words; k++) view.setUint32((i * words + k) * 4, block[k]!, true);
  }
  return pbkdf2Once(password, b, length);
}

const MAX_SCRYPT_MEMORY = 256 * 1024 * 1024;

export const scrypt: Engine = {
  id: 'scrypt',
  params: {
    password: passwordParam,
    salt: saltParam,
    saltEncoding: saltEncodingParam,
    cost: { type: 'number', description: 'CPU and memory cost N, a power of 2 (2 to 1,048,576). Memory used is 128 x N x r bytes: 16 MiB for N=16384, r=8.', default: 16384 },
    blockSize: { type: 'number', description: 'Block size r (1-64).', default: 8 },
    parallelism: { type: 'number', description: 'Parallelisation p (1-16); the work is done p times, one after another.', default: 1 },
    length: lengthParam,
    output: outputParam,
  },
  async run({ password, salt, saltEncoding, cost, blockSize, parallelism, length, output }) {
    wholeIn(cost, 'cost', 2, 1_048_576);
    if ((cost & (cost - 1)) !== 0) throw new ToolError(`cost (N) must be a power of 2, such as 16384; got ${cost}`);
    wholeIn(blockSize, 'blockSize', 1, 64);
    wholeIn(parallelism, 'parallelism', 1, 16);
    wholeIn(length, 'length', 1, 1024);
    if (128 * cost * blockSize > MAX_SCRYPT_MEMORY) throw new ToolError(`N=${cost} with r=${blockSize} needs ${(128 * cost * blockSize) / 1048576} MiB; the limit here is 256 MiB`);
    const saltBytes = decodeSalt(salt, saltEncoding);
    const key = await scryptBytes(utf8(password), saltBytes, cost, blockSize, parallelism, length);
    return result(key, output, saltBytes, salt === '', { algorithm: 'scrypt', N: cost, r: blockSize, p: parallelism });
  },
};
