// AES block encryption (FIPS 197) for counter modes that Web Crypto cannot
// express, such as WinZip's little-endian counter. Encryption only: CTR mode
// never needs the inverse cipher.

const SBOX = new Uint8Array(256);
const T0 = new Uint32Array(256);
const T1 = new Uint32Array(256);
const T2 = new Uint32Array(256);
const T3 = new Uint32Array(256);
{
  // Build the S-box from the multiplicative inverse in GF(2^8) and the affine map.
  const exp = new Uint8Array(256);
  const log = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    exp[i] = x;
    log[x] = i;
    x ^= (x << 1) ^ (x & 0x80 ? 0x11b : 0);
    x &= 0xff;
  }
  for (let i = 0; i < 256; i++) {
    const inv = i === 0 ? 0 : exp[(255 - log[i]!) % 255]!;
    let s = inv;
    for (let r = 1; r <= 4; r++) s ^= ((inv << r) | (inv >> (8 - r))) & 0xff;
    SBOX[i] = s ^ 0x63;
  }
  const xtime = (b: number) => ((b << 1) ^ (b & 0x80 ? 0x11b : 0)) & 0xff;
  for (let i = 0; i < 256; i++) {
    const s = SBOX[i]!;
    const s2 = xtime(s);
    const s3 = s2 ^ s;
    T0[i] = ((s2 << 24) | (s << 16) | (s << 8) | s3) >>> 0;
    T1[i] = ((s3 << 24) | (s2 << 16) | (s << 8) | s) >>> 0;
    T2[i] = ((s << 24) | (s3 << 16) | (s2 << 8) | s) >>> 0;
    T3[i] = ((s << 24) | (s << 16) | (s3 << 8) | s2) >>> 0;
  }
}

export class Aes {
  private readonly keys: Uint32Array;
  private readonly rounds: number;

  constructor(key: Uint8Array) {
    if (![16, 24, 32].includes(key.length)) throw new Error('AES keys are 16, 24 or 32 bytes');
    const nk = key.length / 4;
    this.rounds = nk + 6;
    const words = new Uint32Array(4 * (this.rounds + 1));
    for (let i = 0; i < nk; i++) words[i] = ((key[4 * i]! << 24) | (key[4 * i + 1]! << 16) | (key[4 * i + 2]! << 8) | key[4 * i + 3]!) >>> 0;
    let rcon = 1;
    for (let i = nk; i < words.length; i++) {
      let t = words[i - 1]!;
      if (i % nk === 0) {
        t = ((SBOX[(t >>> 16) & 0xff]! << 24) | (SBOX[(t >>> 8) & 0xff]! << 16) | (SBOX[t & 0xff]! << 8) | SBOX[t >>> 24]!) ^ (rcon << 24);
        rcon = ((rcon << 1) ^ (rcon & 0x80 ? 0x11b : 0)) & 0xff;
      } else if (nk > 6 && i % nk === 4) {
        t = (SBOX[t >>> 24]! << 24) | (SBOX[(t >>> 16) & 0xff]! << 16) | (SBOX[(t >>> 8) & 0xff]! << 8) | SBOX[t & 0xff]!;
      }
      words[i] = (words[i - nk]! ^ t) >>> 0;
    }
    this.keys = words;
  }

  /** Encrypt one 16-byte block from `input` at `at` into `output` at `out`. */
  encryptBlock(input: Uint8Array, at: number, output: Uint8Array, out: number): void {
    const k = this.keys;
    let s0 = ((input[at]! << 24) | (input[at + 1]! << 16) | (input[at + 2]! << 8) | input[at + 3]!) ^ k[0]!;
    let s1 = ((input[at + 4]! << 24) | (input[at + 5]! << 16) | (input[at + 6]! << 8) | input[at + 7]!) ^ k[1]!;
    let s2 = ((input[at + 8]! << 24) | (input[at + 9]! << 16) | (input[at + 10]! << 8) | input[at + 11]!) ^ k[2]!;
    let s3 = ((input[at + 12]! << 24) | (input[at + 13]! << 16) | (input[at + 14]! << 8) | input[at + 15]!) ^ k[3]!;
    let ki = 4;
    for (let r = 1; r < this.rounds; r++) {
      const t0 = T0[s0 >>> 24]! ^ T1[(s1 >>> 16) & 0xff]! ^ T2[(s2 >>> 8) & 0xff]! ^ T3[s3 & 0xff]! ^ k[ki]!;
      const t1 = T0[s1 >>> 24]! ^ T1[(s2 >>> 16) & 0xff]! ^ T2[(s3 >>> 8) & 0xff]! ^ T3[s0 & 0xff]! ^ k[ki + 1]!;
      const t2 = T0[s2 >>> 24]! ^ T1[(s3 >>> 16) & 0xff]! ^ T2[(s0 >>> 8) & 0xff]! ^ T3[s1 & 0xff]! ^ k[ki + 2]!;
      const t3 = T0[s3 >>> 24]! ^ T1[(s0 >>> 16) & 0xff]! ^ T2[(s1 >>> 8) & 0xff]! ^ T3[s2 & 0xff]! ^ k[ki + 3]!;
      s0 = t0; s1 = t1; s2 = t2; s3 = t3;
      ki += 4;
    }
    const last = (a: number, b: number, c: number, d: number, key: number) =>
      (((SBOX[a >>> 24]! << 24) | (SBOX[(b >>> 16) & 0xff]! << 16) | (SBOX[(c >>> 8) & 0xff]! << 8) | SBOX[d & 0xff]!) ^ key) >>> 0;
    const w = [last(s0, s1, s2, s3, k[ki]!), last(s1, s2, s3, s0, k[ki + 1]!), last(s2, s3, s0, s1, k[ki + 2]!), last(s3, s0, s1, s2, k[ki + 3]!)];
    for (let i = 0; i < 4; i++) {
      output[out + 4 * i] = w[i]! >>> 24;
      output[out + 4 * i + 1] = (w[i]! >>> 16) & 0xff;
      output[out + 4 * i + 2] = (w[i]! >>> 8) & 0xff;
      output[out + 4 * i + 3] = w[i]! & 0xff;
    }
  }
}

/** WinZip AES counter mode: a 16-byte little-endian counter starting at 1. Encrypts and decrypts alike. */
export function winzipCtr(key: Uint8Array, data: Uint8Array): Uint8Array {
  const aes = new Aes(key);
  const out = new Uint8Array(data.length);
  const counter = new Uint8Array(16);
  const stream = new Uint8Array(16);
  for (let at = 0; at < data.length; at += 16) {
    for (let i = 0; i < 16 && ++counter[i]! === 256; i++) counter[i] = 0;
    aes.encryptBlock(counter, 0, stream, 0);
    const end = Math.min(16, data.length - at);
    for (let i = 0; i < end; i++) out[at + i] = data[at + i]! ^ stream[i]!;
  }
  return out;
}
