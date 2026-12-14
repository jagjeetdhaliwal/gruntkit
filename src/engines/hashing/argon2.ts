import { ToolError, type Engine } from '../../registry.ts';
import { toBase64 } from '../convert/bytes.ts';
import { toHex, utf8 } from '../developer/util.ts';
import { blake2b } from './blake.ts';
import { decodeSalt, passwordParam, saltEncodingParam, saltParam } from './kdf.ts';

// Argon2d, Argon2i and Argon2id, version 0x13 (RFC 9106). Memory is an array of 1 KiB blocks of 128
// 64-bit words, each held as two 32-bit halves (low first), so the whole thing runs without BigInt.

const TYPES = { argon2d: 0, argon2i: 1, argon2id: 2 } as const;
type Variant = keyof typeof TYPES;
const VERSION = 0x13;
const SYNC_POINTS = 4;
const MAX_MEMORY_KIB = 256 * 1024;

const le32 = (n: number) => Uint8Array.of(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

/** H' of RFC 9106 section 3.3: a variable-length hash built from BLAKE2b. */
function hPrime(input: Uint8Array, length: number): Uint8Array {
  const prefixed = concat(le32(length), input);
  if (length <= 64) return blake2b(prefixed, length);
  const out = new Uint8Array(length);
  const r = Math.ceil(length / 32) - 2;
  let v = blake2b(prefixed, 64);
  out.set(v.subarray(0, 32), 0);
  for (let i = 1; i < r; i++) {
    v = blake2b(v, 64);
    out.set(v.subarray(0, 32), i * 32);
  }
  out.set(blake2b(v, length - 32 * r), 32 * r);
  return out;
}

// The BlaMka G function on words a, b, c, d of a 256-word (128 x 64-bit) block.
function gb(v: Uint32Array, a: number, b: number, c: number, d: number): void {
  // a = a + b + 2 * lo(a) * lo(b), and so on, all modulo 2^64.
  const fma = (x: number, y: number) => {
    const xl = v[x]!; const yl = v[y]!;
    const lo = Math.imul(xl, yl) >>> 0;
    const ll = (xl & 0xffff) * (yl & 0xffff);
    const lh = (xl & 0xffff) * (yl >>> 16);
    const hl = (xl >>> 16) * (yl & 0xffff);
    const mid = (ll >>> 16) + (lh & 0xffff) + (hl & 0xffff);
    const hi = ((xl >>> 16) * (yl >>> 16) + (lh >>> 16) + (hl >>> 16) + Math.floor(mid / 0x10000)) >>> 0;
    // 2 * product
    const pl = (lo << 1) >>> 0;
    const ph = ((hi << 1) | (lo >>> 31)) >>> 0;
    // x + y + 2xy
    let sl = xl + yl;
    let sh = v[x + 1]! + v[y + 1]! + (sl > 0xffffffff ? 1 : 0);
    sl >>>= 0;
    const tl = sl + pl;
    sh = sh + ph + (tl > 0xffffffff ? 1 : 0);
    v[x] = tl;
    v[x + 1] = sh;
  };
  const xorRot = (x: number, y: number, n: number) => {
    const lo = v[x]! ^ v[y]!;
    const hi = v[x + 1]! ^ v[y + 1]!;
    if (n === 32) { v[x] = hi; v[x + 1] = lo; }
    else if (n < 32) { v[x] = (lo >>> n) | (hi << (32 - n)); v[x + 1] = (hi >>> n) | (lo << (32 - n)); }
    else { const m = n - 32; v[x] = (hi >>> m) | (lo << (32 - m)); v[x + 1] = (lo >>> m) | (hi << (32 - m)); }
  };
  fma(a, b); xorRot(d, a, 32);
  fma(c, d); xorRot(b, c, 24);
  fma(a, b); xorRot(d, a, 16);
  fma(c, d); xorRot(b, c, 63);
}

/** The permutation P on 16 words given by their 64-bit indices. */
function permute(v: Uint32Array, w: number[]): void {
  const i = (k: number) => w[k]! * 2;
  gb(v, i(0), i(4), i(8), i(12)); gb(v, i(1), i(5), i(9), i(13)); gb(v, i(2), i(6), i(10), i(14)); gb(v, i(3), i(7), i(11), i(15));
  gb(v, i(0), i(5), i(10), i(15)); gb(v, i(1), i(6), i(11), i(12)); gb(v, i(2), i(7), i(8), i(13)); gb(v, i(3), i(4), i(9), i(14));
}

const ROWS = Array.from({ length: 8 }, (_, r) => Array.from({ length: 16 }, (_, k) => r * 16 + k));
const COLUMNS = Array.from({ length: 8 }, (_, c) => Array.from({ length: 16 }, (_, k) => 2 * c + (k & 1) + 16 * (k >> 1)));

/** next = G(prev, ref), or next ^= G(prev, ref) when `xor` (passes after the first). Blocks are offsets into `mem`, in words. */
function fillBlock(mem: Uint32Array, prev: number, ref: number, next: number, xor: boolean, r: Uint32Array, tmp: Uint32Array): void {
  for (let k = 0; k < 256; k++) r[k] = mem[prev + k]! ^ mem[ref + k]!;
  tmp.set(r);
  if (xor) for (let k = 0; k < 256; k++) tmp[k] = tmp[k]! ^ (mem[next + k]!);
  for (const row of ROWS) permute(r, row);
  for (const column of COLUMNS) permute(r, column);
  for (let k = 0; k < 256; k++) mem[next + k] = tmp[k]! ^ r[k]!;
}

export interface Argon2Options { variant: Variant; password: Uint8Array; salt: Uint8Array; memory: number; passes: number; lanes: number; length: number; secret?: Uint8Array; data?: Uint8Array }

export function argon2(o: Argon2Options): Uint8Array {
  const type = TYPES[o.variant];
  const h0 = blake2b(concat(
    le32(o.lanes), le32(o.length), le32(o.memory), le32(o.passes), le32(VERSION), le32(type),
    le32(o.password.length), o.password, le32(o.salt.length), o.salt,
    le32(o.secret?.length ?? 0), o.secret ?? new Uint8Array(0), le32(o.data?.length ?? 0), o.data ?? new Uint8Array(0),
  ), 64);
  const blocks = 4 * o.lanes * Math.floor(o.memory / (4 * o.lanes));
  const laneLength = blocks / o.lanes;
  const segmentLength = laneLength / SYNC_POINTS;
  const mem = new Uint32Array(blocks * 256);
  const at = (lane: number, index: number) => (lane * laneLength + index) * 256;
  const load = (bytes: Uint8Array, offset: number) => {
    for (let k = 0; k < 256; k++) mem[offset + k] = (bytes[4 * k]! | (bytes[4 * k + 1]! << 8) | (bytes[4 * k + 2]! << 16) | (bytes[4 * k + 3]! << 24)) >>> 0;
  };
  for (let lane = 0; lane < o.lanes; lane++) {
    load(hPrime(concat(h0, le32(0), le32(lane)), 1024), at(lane, 0));
    load(hPrime(concat(h0, le32(1), le32(lane)), 1024), at(lane, 1));
  }
  const r = new Uint32Array(256);
  const tmp = new Uint32Array(256);
  const zero = new Uint32Array(256);
  const input = new Uint32Array(256);
  const address = new Uint32Array(256);
  // G(zero, G(zero, input)), with the counter in input word 6 bumped first.
  const scratch = new Uint32Array(256 * 3);
  const nextAddresses = () => {
    input[12] = input[12]! + 1;
    scratch.set(zero, 0); scratch.set(input, 256);
    fillBlock(scratch, 0, 256, 512, false, r, tmp);
    scratch.set(scratch.subarray(512, 768), 256);
    fillBlock(scratch, 0, 256, 512, false, r, tmp);
    address.set(scratch.subarray(512, 768));
  };
  for (let pass = 0; pass < o.passes; pass++) {
    for (let slice = 0; slice < SYNC_POINTS; slice++) {
      for (let lane = 0; lane < o.lanes; lane++) {
        const independent = type === 1 || (type === 2 && pass === 0 && slice < SYNC_POINTS / 2);
        if (independent) {
          input.fill(0);
          input[0] = pass; input[2] = lane; input[4] = slice; input[6] = blocks; input[8] = o.passes; input[10] = type;
        }
        let start = 0;
        if (pass === 0 && slice === 0) {
          start = 2;
          if (independent) nextAddresses();
        }
        for (let i = start; i < segmentLength; i++) {
          const index = slice * segmentLength + i;
          const prevIndex = index === 0 ? laneLength - 1 : index - 1;
          let j1: number;
          let j2: number;
          if (independent) {
            if (i % 128 === 0) nextAddresses();
            j1 = address[2 * (i % 128)]!;
            j2 = address[2 * (i % 128) + 1]!;
          } else {
            j1 = mem[at(lane, prevIndex)]!;
            j2 = mem[at(lane, prevIndex) + 1]!;
          }
          const refLane = pass === 0 && slice === 0 ? lane : j2 % o.lanes;
          const sameLane = refLane === lane;
          let area: number;
          if (pass === 0) {
            if (slice === 0) area = i - 1;
            else area = sameLane ? slice * segmentLength + i - 1 : slice * segmentLength + (i === 0 ? -1 : 0);
          } else {
            area = sameLane ? laneLength - segmentLength + i - 1 : laneLength - segmentLength + (i === 0 ? -1 : 0);
          }
          // relative = area - 1 - (area * (j1^2 / 2^32)) / 2^32, in exact integer steps.
          const x = mulHigh(j1, j1);
          const relative = area - 1 - mulHigh(area, x);
          const startPosition = pass !== 0 && slice !== SYNC_POINTS - 1 ? (slice + 1) * segmentLength : 0;
          const refIndex = (startPosition + relative) % laneLength;
          fillBlock(mem, at(lane, prevIndex), at(refLane, refIndex), at(lane, index), pass > 0, r, tmp);
        }
      }
    }
  }
  const final = new Uint32Array(256);
  for (let lane = 0; lane < o.lanes; lane++) for (let k = 0; k < 256; k++) final[k] = final[k]! ^ (mem[at(lane, laneLength - 1) + k]!);
  const bytes = new Uint8Array(1024);
  for (let k = 0; k < 256; k++) { const w = final[k]!; bytes[4 * k] = w; bytes[4 * k + 1] = w >>> 8; bytes[4 * k + 2] = w >>> 16; bytes[4 * k + 3] = w >>> 24; }
  return hPrime(bytes, o.length);
}

/** floor(a * b / 2^32) for 32-bit unsigned a and b. */
function mulHigh(a: number, b: number): number {
  const al = a & 0xffff; const ah = a >>> 16; const bl = b & 0xffff; const bh = b >>> 16;
  const mid = ((al * bl) >>> 16) + (ah * bl & 0xffff) + (al * bh & 0xffff);
  return ah * bh + Math.floor(ah * bl / 0x10000) + Math.floor(al * bh / 0x10000) + Math.floor(mid / 0x10000);
}

// ---------------------------------------------------------------------------
// The PHC string format: $argon2id$v=19$m=65536,t=3,p=4$<salt>$<hash>, Base64 without padding.

const b64 = (bytes: Uint8Array) => toBase64(bytes).replace(/=+$/, '');

function fromB64(text: string, what: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]+$/.test(text) || text.length % 4 === 1) throw new ToolError(`The ${what} in the encoded hash is not unpadded Base64`);
  return Uint8Array.from(atob(text.padEnd(Math.ceil(text.length / 4) * 4, '=')), (ch) => ch.charCodeAt(0));
}

function parseEncoded(encoded: string) {
  const match = /^\$(argon2id|argon2i|argon2d)(?:\$v=(\d+))?\$m=(\d+),t=(\d+),p=(\d+)(?:,[^$]*)?\$([^$]+)\$([^$]+)$/.exec(encoded.trim());
  if (!match) throw new ToolError('encoded must be an Argon2 hash in PHC form, such as $argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>');
  if (match[2] !== undefined && Number(match[2]) !== VERSION) throw new ToolError(`Only Argon2 version 19 (0x13) is supported; this hash is version ${match[2]}`);
  return { variant: match[1] as Variant, memory: Number(match[3]), passes: Number(match[4]), lanes: Number(match[5]), salt: fromB64(match[6]!, 'salt'), hash: fromB64(match[7]!, 'hash') };
}

function checkCosts(memory: number, passes: number, lanes: number, length: number): void {
  if (!Number.isInteger(lanes) || lanes < 1 || lanes > 16) throw new ToolError('parallelism must be a whole number from 1 to 16');
  if (!Number.isInteger(memory) || memory < 8 * lanes || memory > MAX_MEMORY_KIB) throw new ToolError(`memory must be a whole number of KiB from 8 x parallelism (${8 * lanes}) to ${MAX_MEMORY_KIB} (256 MiB)`);
  if (!Number.isInteger(passes) || passes < 1 || passes > 100) throw new ToolError('iterations must be a whole number from 1 to 100');
  if (!Number.isInteger(length) || length < 4 || length > 1024) throw new ToolError('length must be a whole number of bytes from 4 to 1024');
}

/** The same limits as checkCosts, worded for the settings inside an encoded hash rather than the options. */
function checkEncoded(parsed: ReturnType<typeof parseEncoded>): void {
  const { memory, passes, lanes, salt, hash } = parsed;
  const notArgon2 = 'so the string is cut short or not an Argon2 hash';
  if (lanes < 1 || lanes > 16) throw new ToolError(`The encoded hash says p=${lanes} lanes; this tool supports 1 to 16`);
  if (memory < 8 * lanes) throw new ToolError(`The encoded hash says m=${memory} KiB, but Argon2 needs at least 8 KiB per lane (${8 * lanes} for p=${lanes}), ${notArgon2}`);
  if (memory > MAX_MEMORY_KIB) throw new ToolError(`The encoded hash says m=${memory} KiB; this tool can use at most ${MAX_MEMORY_KIB} KiB (256 MiB), so it cannot check it`);
  if (passes < 1 || passes > 100) throw new ToolError(`The encoded hash says t=${passes} passes; this tool supports 1 to 100`);
  if (salt.length < 8) throw new ToolError(`The salt part of the encoded hash is ${salt.length} byte${salt.length === 1 ? '' : 's'}; Argon2 salts are at least 8 bytes, ${notArgon2}`);
  if (hash.length < 4 || hash.length > 1024) throw new ToolError(`The hash part of the encoded hash is ${hash.length} byte${hash.length === 1 ? '' : 's'}; Argon2 hashes are 4 to 1024 bytes, ${notArgon2}`);
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export const argon2Hash: Engine = {
  id: 'argon2',
  params: {
    password: passwordParam,
    mode: { type: 'enum', values: ['hash', 'verify'], description: 'hash derives a new hash; verify checks the password against an encoded hash.', default: 'hash' },
    encoded: { type: 'string', description: 'For verify: the encoded hash, such as $argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHQ$... Its own settings are used.', default: '' },
    variant: { type: 'enum', values: Object.keys(TYPES), description: 'argon2id (recommended for passwords), argon2i or argon2d.', default: 'argon2id' },
    memory: { type: 'number', description: 'Memory in KiB (at least 8 x parallelism, at most 262,144). OWASP suggests 19,456 (19 MiB) with 2 iterations.', default: 19456 },
    iterations: { type: 'number', description: 'Passes over memory, t (1-100).', default: 2 },
    parallelism: { type: 'number', description: 'Lanes, p (1-16). They are computed one after another here, but change the result.', default: 1 },
    salt: { ...saltParam, description: 'The salt, at least 8 bytes. Leave empty for 16 random bytes.' },
    saltEncoding: saltEncodingParam,
    length: { type: 'number', description: 'Hash length in bytes (4-1024).', default: 32 },
    secret: { type: 'string', description: 'Optional secret key (pepper), as UTF-8 text. It is not part of the encoded hash, so verify needs it again.', default: '', secret: true },
  },
  run({ password, mode, encoded, variant, memory, iterations, parallelism, salt, saltEncoding, length, secret }) {
    const pepper = secret ? utf8(secret) : undefined;
    if (mode === 'verify') {
      if (!String(encoded).trim()) throw new ToolError('encoded is empty; paste the $argon2... hash to check the password against');
      const parsed = parseEncoded(encoded);
      checkEncoded(parsed);
      const hash = argon2({ ...parsed, password: utf8(password), length: parsed.hash.length, secret: pepper });
      const match = equal(hash, parsed.hash);
      return { text: match ? 'match: the password is correct' : 'no match: the password is wrong (or the secret differs)', data: { match, variant: parsed.variant, memory: parsed.memory, iterations: parsed.passes, parallelism: parsed.lanes } };
    }
    checkCosts(memory, iterations, parallelism, length);
    const saltBytes = decodeSalt(salt, saltEncoding, 8);
    const hash = argon2({ variant: variant as Variant, password: utf8(password), salt: saltBytes, memory, passes: iterations, lanes: parallelism, length, secret: pepper });
    const text = `$${variant}$v=${VERSION}$m=${memory},t=${iterations},p=${parallelism}$${b64(saltBytes)}$${b64(hash)}`;
    return { text, data: { encoded: text, hash: toHex(hash), salt: toHex(saltBytes), variant, memory, iterations, parallelism } };
  },
};
