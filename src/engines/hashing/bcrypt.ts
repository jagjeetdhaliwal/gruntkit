import { ToolError } from '../../registry.ts';

// bcrypt (Provos and Mazières, 1999), as OpenBSD and Apache write it: $2y$ (or $2b$, $2a$), the cost,
// 22 characters of salt and 31 of hash. Blowfish's initial P-array and S-boxes are the hexadecimal
// digits of pi's fractional part, computed here once (Machin's formula in BigInt) rather than typed in.

const WORDS = 18 + 4 * 256;
let PI_WORDS: Uint32Array | undefined;

/** The first `count` 32-bit words of the fractional part of pi. */
function piWords(count: number): Uint32Array {
  const bits = BigInt(count * 32 + 64);
  const one = 1n << bits;
  const arctanInverse = (x: bigint) => {
    // arctan(1/x) = 1/x - 1/(3x^3) + 1/(5x^5) - ...
    let power = one / x;
    let sum = power;
    const xx = x * x;
    for (let k = 1n; power > 0n; k++) {
      power /= xx;
      const term = power / (2n * k + 1n);
      sum += k % 2n ? -term : term;
    }
    return sum;
  };
  const pi = 16n * arctanInverse(5n) - 4n * arctanInverse(239n);
  const fraction = pi % one; // drop the 3
  const out = new Uint32Array(count);
  for (let i = 0; i < count; i++) out[i] = Number((fraction >> (bits - 32n * BigInt(i + 1))) & 0xffffffffn);
  return out;
}

class Blowfish {
  p: Uint32Array;
  s: Uint32Array;
  constructor() {
    PI_WORDS ??= piWords(WORDS);
    this.p = PI_WORDS.slice(0, 18);
    this.s = PI_WORDS.slice(18);
  }
  private f(x: number): number {
    const s = this.s;
    return (((s[x >>> 24]! + s[256 + ((x >>> 16) & 0xff)]!) ^ s[512 + ((x >>> 8) & 0xff)]!) + s[768 + (x & 0xff)]!) >>> 0;
  }
  encrypt(lr: Uint32Array, at: number): void {
    let l = lr[at]!;
    let r = lr[at + 1]!;
    const p = this.p;
    l ^= p[0]!;
    for (let i = 1; i <= 16; i += 2) {
      r ^= this.f(l) ^ p[i]!;
      l ^= this.f(r) ^ p[i + 1]!;
    }
    lr[at] = r ^ p[17]!;
    lr[at + 1] = l;
  }
  /** ExpandKey(state, salt, key); with an empty salt, the plain Blowfish key schedule. */
  expand(key: Uint8Array, salt: Uint8Array): void {
    let k = 0;
    const word = (bytes: Uint8Array, pos: { i: number }) => {
      let w = 0;
      for (let j = 0; j < 4; j++) { w = (w << 8) | bytes[pos.i]!; pos.i = (pos.i + 1) % bytes.length; }
      return w >>> 0;
    };
    const keyPos = { i: k };
    for (let i = 0; i < 18; i++) this.p[i] = this.p[i]! ^ (word(key, keyPos));
    k = 0;
    const saltPos = { i: k };
    const lr = new Uint32Array(2);
    const step = (target: Uint32Array, i: number) => {
      if (salt.length) { lr[0] = lr[0]! ^ (word(salt, saltPos)); lr[1] = lr[1]! ^ (word(salt, saltPos)); }
      this.encrypt(lr, 0);
      target[i] = lr[0]!;
      target[i + 1] = lr[1]!;
    };
    for (let i = 0; i < 18; i += 2) step(this.p, i);
    for (let i = 0; i < 1024; i += 2) step(this.s, i);
  }
}

const ALPHABET = './ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export function bcryptBase64(bytes: Uint8Array, chars: number): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += ALPHABET[(n >> 18) & 63]! + ALPHABET[(n >> 12) & 63]! + ALPHABET[(n >> 6) & 63]! + ALPHABET[n & 63]!;
  }
  return out.slice(0, chars);
}

function decodeSalt(text: string): Uint8Array {
  if (!/^[./A-Za-z0-9]{22}$/.test(text)) throw new ToolError('A bcrypt salt is 22 characters from ./A-Za-z0-9');
  const out = new Uint8Array(18);
  for (let i = 0, o = 0; i < 24; i += 4) {
    const v = [0, 1, 2, 3].map((j) => Math.max(0, ALPHABET.indexOf(text[i + j] ?? '.')));
    const n = (v[0]! << 18) | (v[1]! << 12) | (v[2]! << 6) | v[3]!;
    out[o++] = n >> 16; out[o++] = (n >> 8) & 0xff; out[o++] = n & 0xff;
  }
  const salt = out.subarray(0, 16);
  if (bcryptBase64(salt, 22) !== text) throw new ToolError(`The bcrypt salt "${text}" is not canonical: its last character must be one of . O e u`);
  return salt;
}

/** bcrypt of a password (its UTF-8 bytes; only the first 72 count) with a 22-character salt. */
export function bcrypt(password: string, cost: number, saltText: string, prefix = '2y'): string {
  if (!Number.isInteger(cost) || cost < 4 || cost > 31) throw new ToolError('cost must be a whole number from 4 to 31');
  const salt = decodeSalt(saltText);
  const encoded = new TextEncoder().encode(password);
  const key = new Uint8Array(Math.min(encoded.length + 1, 72));
  key.set(encoded.subarray(0, key.length));
  const bf = new Blowfish();
  bf.expand(key, salt);
  const empty = new Uint8Array(0);
  for (let i = 0; i < 2 ** cost; i++) { bf.expand(key, empty); bf.expand(salt, empty); }
  const text = new TextEncoder().encode('OrpheanBeholderScryDoubt');
  const lr = new Uint32Array(6);
  for (let i = 0; i < 6; i++) lr[i] = ((text[4 * i]! << 24) | (text[4 * i + 1]! << 16) | (text[4 * i + 2]! << 8) | text[4 * i + 3]!) >>> 0;
  for (let round = 0; round < 64; round++) for (let i = 0; i < 6; i += 2) bf.encrypt(lr, i);
  const bytes = new Uint8Array(24);
  for (let i = 0; i < 6; i++) { bytes[4 * i] = lr[i]! >>> 24; bytes[4 * i + 1] = lr[i]! >>> 16; bytes[4 * i + 2] = lr[i]! >>> 8; bytes[4 * i + 3] = lr[i]!; }
  return `$${prefix}$${String(cost).padStart(2, '0')}$${saltText}${bcryptBase64(bytes.subarray(0, 23), 31)}`;
}

export const randomBcryptSalt = (): string => bcryptBase64(crypto.getRandomValues(new Uint8Array(16)), 22);
