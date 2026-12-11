// BLAKE2b and BLAKE2s (RFC 7693) and BLAKE3 (the BLAKE3 specification, 2020). BLAKE2b's 64-bit words
// are held as pairs of 32-bit halves, low word first, so it runs without BigInt.

const SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];

/** The SHA-256 initial hash values: BLAKE2s's and BLAKE3's IV. */
const IV32 = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
/** The SHA-512 initial hash values, as [low, high] pairs: BLAKE2b's IV. */
const IV64 = [
  0xf3bcc908, 0x6a09e667, 0x84caa73b, 0xbb67ae85, 0xfe94f82b, 0x3c6ef372, 0x5f1d36f1, 0xa54ff53a,
  0xade682d1, 0x510e527f, 0x2b3e6c1f, 0x9b05688c, 0xfb41bd6b, 0x1f83d9ab, 0x137e2179, 0x5be0cd19,
];

const le32 = (bytes: Uint8Array, at: number) => (bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16) | (bytes[at + 3]! << 24)) >>> 0;

// ---------------------------------------------------------------------------
// BLAKE2b

/** a += b for 64-bit words at even indices of v (low word, then high word). */
function add64(v: Uint32Array, a: number, b: number): void {
  const lo = v[a]! + v[b]!;
  v[a + 1] = v[a + 1]! + v[b + 1]! + (lo > 0xffffffff ? 1 : 0);
  v[a] = lo;
}
function add64m(v: Uint32Array, a: number, lo: number, hi: number): void {
  const sum = v[a]! + lo;
  v[a + 1] = v[a + 1]! + hi + (sum > 0xffffffff ? 1 : 0);
  v[a] = sum;
}

/** v[d] = (v[d] ^ v[a]) rotated right by n (32, 24, 16 or 63). */
function xorRot(v: Uint32Array, d: number, a: number, n: number): void {
  const lo = v[d]! ^ v[a]!;
  const hi = v[d + 1]! ^ v[a + 1]!;
  if (n === 32) { v[d] = hi; v[d + 1] = lo; }
  else if (n < 32) { v[d] = (lo >>> n) | (hi << (32 - n)); v[d + 1] = (hi >>> n) | (lo << (32 - n)); }
  else { const m = n - 32; v[d] = (hi >>> m) | (lo << (32 - m)); v[d + 1] = (lo >>> m) | (hi << (32 - m)); }
}

function g64(v: Uint32Array, m: Uint32Array, a: number, b: number, c: number, d: number, x: number, y: number): void {
  add64(v, a, b); add64m(v, a, m[x]!, m[x + 1]!); xorRot(v, d, a, 32);
  add64(v, c, d); xorRot(v, b, c, 24);
  add64(v, a, b); add64m(v, a, m[y]!, m[y + 1]!); xorRot(v, d, a, 16);
  add64(v, c, d); xorRot(v, b, c, 63);
}

function compress2b(h: Uint32Array, block: Uint8Array, counter: number, last: boolean): void {
  const v = new Uint32Array(32);
  const m = new Uint32Array(32);
  for (let i = 0; i < 32; i++) m[i] = le32(block, i * 4);
  v.set(h, 0);
  v.set(IV64, 16);
  v[24] = v[24]! ^ (counter >>> 0);
  v[25] = v[25]! ^ (Math.floor(counter / 0x100000000));
  if (last) { v[28] = ~v[28]!; v[29] = ~v[29]!; }
  for (let round = 0; round < 12; round++) {
    const s = SIGMA[round % 10]!;
    g64(v, m, 0, 8, 16, 24, s[0]! * 2, s[1]! * 2);
    g64(v, m, 2, 10, 18, 26, s[2]! * 2, s[3]! * 2);
    g64(v, m, 4, 12, 20, 28, s[4]! * 2, s[5]! * 2);
    g64(v, m, 6, 14, 22, 30, s[6]! * 2, s[7]! * 2);
    g64(v, m, 0, 10, 20, 30, s[8]! * 2, s[9]! * 2);
    g64(v, m, 2, 12, 22, 24, s[10]! * 2, s[11]! * 2);
    g64(v, m, 4, 14, 16, 26, s[12]! * 2, s[13]! * 2);
    g64(v, m, 6, 8, 18, 28, s[14]! * 2, s[15]! * 2);
  }
  for (let i = 0; i < 16; i++) h[i] = h[i]! ^ v[i]! ^ v[i + 16]!;
}

function wordsToBytes(words: Uint32Array, length: number): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) out[i] = words[i >> 2]! >>> (8 * (i & 3));
  return out;
}

/** BLAKE2b with an output of 1-64 bytes and an optional key of up to 64 bytes. */
export function blake2b(message: Uint8Array, outputLength = 64, key: Uint8Array = new Uint8Array(0)): Uint8Array {
  const h = new Uint32Array(IV64);
  h[0] = h[0]! ^ (0x01010000 ^ (key.length << 8) ^ outputLength);
  const data = key.length ? concatBlock(key, 128, message) : message;
  let offset = 0;
  while (data.length - offset > 128) {
    compress2b(h, data.subarray(offset, offset + 128), offset + 128, false);
    offset += 128;
  }
  const last = new Uint8Array(128);
  last.set(data.subarray(offset));
  compress2b(h, last, data.length, true);
  return wordsToBytes(h, outputLength);
}

// ---------------------------------------------------------------------------
// BLAKE2s

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

function g32(v: Uint32Array, a: number, b: number, c: number, d: number, x: number, y: number, r1: number, r2: number, r3: number, r4: number): void {
  v[a] = v[a]! + v[b]! + x; v[d] = rotr(v[d]! ^ v[a]!, r1);
  v[c] = v[c]! + v[d]!; v[b] = rotr(v[b]! ^ v[c]!, r2);
  v[a] = v[a]! + v[b]! + y; v[d] = rotr(v[d]! ^ v[a]!, r3);
  v[c] = v[c]! + v[d]!; v[b] = rotr(v[b]! ^ v[c]!, r4);
}

function compress2s(h: Uint32Array, block: Uint8Array, counter: number, last: boolean): void {
  const v = new Uint32Array(16);
  const m = new Uint32Array(16);
  for (let i = 0; i < 16; i++) m[i] = le32(block, i * 4);
  v.set(h, 0);
  v.set(IV32, 8);
  v[12] = v[12]! ^ (counter >>> 0);
  v[13] = v[13]! ^ (Math.floor(counter / 0x100000000));
  if (last) v[14] = ~v[14]!;
  for (let round = 0; round < 10; round++) {
    const s = SIGMA[round]!;
    g32(v, 0, 4, 8, 12, m[s[0]!]!, m[s[1]!]!, 16, 12, 8, 7);
    g32(v, 1, 5, 9, 13, m[s[2]!]!, m[s[3]!]!, 16, 12, 8, 7);
    g32(v, 2, 6, 10, 14, m[s[4]!]!, m[s[5]!]!, 16, 12, 8, 7);
    g32(v, 3, 7, 11, 15, m[s[6]!]!, m[s[7]!]!, 16, 12, 8, 7);
    g32(v, 0, 5, 10, 15, m[s[8]!]!, m[s[9]!]!, 16, 12, 8, 7);
    g32(v, 1, 6, 11, 12, m[s[10]!]!, m[s[11]!]!, 16, 12, 8, 7);
    g32(v, 2, 7, 8, 13, m[s[12]!]!, m[s[13]!]!, 16, 12, 8, 7);
    g32(v, 3, 4, 9, 14, m[s[14]!]!, m[s[15]!]!, 16, 12, 8, 7);
  }
  for (let i = 0; i < 8; i++) h[i] = h[i]! ^ v[i]! ^ v[i + 8]!;
}

function concatBlock(key: Uint8Array, blockSize: number, message: Uint8Array): Uint8Array {
  const out = new Uint8Array(blockSize + message.length);
  out.set(key);
  out.set(message, blockSize);
  return out;
}

/** BLAKE2s with an output of 1-32 bytes and an optional key of up to 32 bytes. */
export function blake2s(message: Uint8Array, outputLength = 32, key: Uint8Array = new Uint8Array(0)): Uint8Array {
  const h = new Uint32Array(IV32);
  h[0] = h[0]! ^ (0x01010000 ^ (key.length << 8) ^ outputLength);
  const data = key.length ? concatBlock(key, 64, message) : message;
  let offset = 0;
  while (data.length - offset > 64) {
    compress2s(h, data.subarray(offset, offset + 64), offset + 64, false);
    offset += 64;
  }
  const last = new Uint8Array(64);
  last.set(data.subarray(offset));
  compress2s(h, last, data.length, true);
  return wordsToBytes(h, outputLength);
}

// ---------------------------------------------------------------------------
// BLAKE3

const CHUNK_START = 1;
const CHUNK_END = 2;
const PARENT = 4;
const ROOT = 8;
const KEYED_HASH = 16;
const DERIVE_KEY_CONTEXT = 32;
const DERIVE_KEY_MATERIAL = 64;
const PERMUTATION = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];

function compress3(cv: Uint32Array, block: Uint32Array, counter: number, blockLength: number, flags: number): Uint32Array {
  const v = new Uint32Array(16);
  v.set(cv, 0);
  v.set(IV32.slice(0, 4), 8);
  v[12] = counter >>> 0;
  v[13] = Math.floor(counter / 0x100000000);
  v[14] = blockLength;
  v[15] = flags;
  let m = block;
  for (let round = 0; round < 7; round++) {
    g32(v, 0, 4, 8, 12, m[0]!, m[1]!, 16, 12, 8, 7);
    g32(v, 1, 5, 9, 13, m[2]!, m[3]!, 16, 12, 8, 7);
    g32(v, 2, 6, 10, 14, m[4]!, m[5]!, 16, 12, 8, 7);
    g32(v, 3, 7, 11, 15, m[6]!, m[7]!, 16, 12, 8, 7);
    g32(v, 0, 5, 10, 15, m[8]!, m[9]!, 16, 12, 8, 7);
    g32(v, 1, 6, 11, 12, m[10]!, m[11]!, 16, 12, 8, 7);
    g32(v, 2, 7, 8, 13, m[12]!, m[13]!, 16, 12, 8, 7);
    g32(v, 3, 4, 9, 14, m[14]!, m[15]!, 16, 12, 8, 7);
    if (round < 6) m = Uint32Array.from(PERMUTATION, (i) => m[i]!);
  }
  for (let i = 0; i < 8; i++) { v[i] = v[i]! ^ (v[i + 8]!); v[i + 8] = v[i + 8]! ^ (cv[i]!); }
  return v;
}

function blockWords(bytes: Uint8Array): Uint32Array {
  const padded = new Uint8Array(64);
  padded.set(bytes);
  return Uint32Array.from({ length: 16 }, (_, i) => le32(padded, i * 4));
}

/** What the root compression needs, so the output can be extended to any length. */
interface Output { cv: Uint32Array; block: Uint32Array; counter: number; blockLength: number; flags: number }

function chunkOutput(key: Uint32Array, chunk: Uint8Array, counter: number, flags: number): Output {
  let cv = key;
  const blocks = Math.max(1, Math.ceil(chunk.length / 64));
  for (let i = 0; i < blocks - 1; i++) {
    cv = compress3(cv, blockWords(chunk.subarray(i * 64, i * 64 + 64)), counter, 64, flags | (i === 0 ? CHUNK_START : 0)).subarray(0, 8);
  }
  const lastBytes = chunk.subarray((blocks - 1) * 64);
  return { cv, block: blockWords(lastBytes), counter, blockLength: lastBytes.length, flags: flags | CHUNK_END | (blocks === 1 ? CHUNK_START : 0) };
}

const parentOutput = (left: Uint32Array, right: Uint32Array, key: Uint32Array, flags: number): Output => {
  const block = new Uint32Array(16);
  block.set(left, 0);
  block.set(right, 8);
  return { cv: key, block, counter: 0, blockLength: 64, flags: flags | PARENT };
};

const chainingValue = (out: Output) => compress3(out.cv, out.block, out.counter, out.blockLength, out.flags).subarray(0, 8);

function blake3Core(message: Uint8Array, key: Uint32Array, flags: number, outputLength: number): Uint8Array {
  const chunks = Math.max(1, Math.ceil(message.length / 1024));
  const stack: Uint32Array[] = [];
  let output: Output | undefined;
  for (let c = 0; c < chunks; c++) {
    const out = chunkOutput(key, message.subarray(c * 1024, c * 1024 + 1024), c, flags);
    if (c === chunks - 1) { output = out; break; }
    // Merge completed subtrees: one merge per trailing zero bit of the new total chunk count.
    let cv = chainingValue(out);
    let total = c + 1;
    while ((total & 1) === 0) {
      cv = chainingValue(parentOutput(stack.pop()!, cv, key, flags));
      total >>= 1;
    }
    stack.push(cv);
  }
  while (stack.length) output = parentOutput(stack.pop()!, chainingValue(output!), key, flags);
  const root = output!;
  const out = new Uint8Array(outputLength);
  for (let block = 0, at = 0; at < outputLength; block++, at += 64) {
    const words = compress3(root.cv, root.block, block, root.blockLength, root.flags | ROOT);
    const bytes = wordsToBytes(words, 64);
    out.set(bytes.subarray(0, Math.min(64, outputLength - at)), at);
  }
  return out;
}

const keyWords = (key: Uint8Array) => Uint32Array.from({ length: 8 }, (_, i) => le32(key, i * 4));

/** BLAKE3 in its three modes: plain hash, keyed hash (32-byte key) and key derivation from a context string. */
export function blake3(message: Uint8Array, outputLength = 32, options: { key?: Uint8Array; context?: string } = {}): Uint8Array {
  if (options.key) return blake3Core(message, keyWords(options.key), KEYED_HASH, outputLength);
  if (options.context !== undefined) {
    const contextKey = blake3Core(new TextEncoder().encode(options.context), Uint32Array.from(IV32), DERIVE_KEY_CONTEXT, 32);
    return blake3Core(message, keyWords(contextKey), DERIVE_KEY_MATERIAL, outputLength);
  }
  return blake3Core(message, Uint32Array.from(IV32), 0, outputLength);
}
