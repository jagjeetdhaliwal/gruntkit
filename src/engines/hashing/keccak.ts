// SHA-3 and Keccak (FIPS 202): the Keccak-f[1600] permutation on 64-bit lanes held as 32-bit halves.

/** Round constants from the rc(t) LFSR of FIPS 202 section 3.2.5, as [low, high] words. */
const RC: number[] = (() => {
  const out: number[] = [];
  let r = 1;
  const rc = () => { const bit = r & 1; r = r & 0x80 ? ((r << 1) ^ 0x71) & 0xff : (r << 1) & 0xff; return bit; };
  for (let round = 0; round < 24; round++) {
    let lo = 0;
    let hi = 0;
    for (let j = 0; j < 7; j++) {
      if (rc()) {
        const bit = (1 << j) - 1;
        if (bit < 32) lo ^= 1 << bit; else hi ^= 1 << (bit - 32);
      }
    }
    out.push(lo >>> 0, hi >>> 0);
  }
  return out;
})();

// Rotation offsets r[x + 5y] (FIPS 202 table 2).
const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];

function keccakF(s: Uint32Array): void {
  const c = new Uint32Array(10);
  const b = new Uint32Array(50);
  for (let round = 0; round < 24; round++) {
    // theta
    for (let x = 0; x < 5; x++) {
      c[2 * x] = s[2 * x]! ^ s[2 * x + 10]! ^ s[2 * x + 20]! ^ s[2 * x + 30]! ^ s[2 * x + 40]!;
      c[2 * x + 1] = s[2 * x + 1]! ^ s[2 * x + 11]! ^ s[2 * x + 21]! ^ s[2 * x + 31]! ^ s[2 * x + 41]!;
    }
    for (let x = 0; x < 5; x++) {
      const px = ((x + 4) % 5) * 2;
      const nx = ((x + 1) % 5) * 2;
      const lo = c[px]! ^ ((c[nx]! << 1) | (c[nx + 1]! >>> 31));
      const hi = c[px + 1]! ^ ((c[nx + 1]! << 1) | (c[nx]! >>> 31));
      for (let y = 0; y < 25; y += 5) { s[2 * (x + y)] = s[2 * (x + y)]! ^ (lo); s[2 * (x + y) + 1] = s[2 * (x + y) + 1]! ^ (hi); }
    }
    // rho and pi: B[y, 2x + 3y] = rot(A[x, y])
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        const i = 2 * (x + 5 * y);
        const lo = s[i]!;
        const hi = s[i + 1]!;
        const n = ROT[x + 5 * y]!;
        let rl: number;
        let rh: number;
        if (n === 0) { rl = lo; rh = hi; }
        else if (n < 32) { rl = (lo << n) | (hi >>> (32 - n)); rh = (hi << n) | (lo >>> (32 - n)); }
        else if (n === 32) { rl = hi; rh = lo; }
        else { const m = n - 32; rl = (hi << m) | (lo >>> (32 - m)); rh = (lo << m) | (hi >>> (32 - m)); }
        const j = 2 * (y + 5 * ((2 * x + 3 * y) % 5));
        b[j] = rl;
        b[j + 1] = rh;
      }
    }
    // chi
    for (let y = 0; y < 25; y += 5) {
      for (let x = 0; x < 5; x++) {
        const i = 2 * (x + y);
        const i1 = 2 * (((x + 1) % 5) + y);
        const i2 = 2 * (((x + 2) % 5) + y);
        s[i] = b[i]! ^ (~b[i1]! & b[i2]!);
        s[i + 1] = b[i + 1]! ^ (~b[i1 + 1]! & b[i2 + 1]!);
      }
    }
    // iota
    s[0] = s[0]! ^ (RC[2 * round]!);
    s[1] = s[1]! ^ (RC[2 * round + 1]!);
  }
}

/** A Keccak sponge: rate in bytes, the domain-separation suffix (0x06 SHA-3, 0x01 Keccak, 0x1f SHAKE) and the output length. */
export function keccak(message: Uint8Array, rate: number, suffix: number, outputLength: number): Uint8Array {
  const state = new Uint32Array(50);
  const bytes = new Uint8Array(state.buffer);
  const littleEndian = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
  const xorByte = (index: number, value: number) => {
    // State bytes are little-endian within each 32-bit word.
    bytes[littleEndian ? index : (index & ~3) | (3 - (index & 3))] = bytes[littleEndian ? index : (index & ~3) | (3 - (index & 3))]! ^ (value);
  };
  const readByte = (index: number) => bytes[littleEndian ? index : (index & ~3) | (3 - (index & 3))]!;
  let offset = 0;
  while (message.length - offset >= rate) {
    for (let i = 0; i < rate; i++) xorByte(i, message[offset + i]!);
    keccakF(state);
    offset += rate;
  }
  const rest = message.length - offset;
  for (let i = 0; i < rest; i++) xorByte(i, message[offset + i]!);
  xorByte(rest, suffix);
  xorByte(rate - 1, 0x80);
  keccakF(state);
  const out = new Uint8Array(outputLength);
  for (let produced = 0; ;) {
    const take = Math.min(rate, outputLength - produced);
    for (let i = 0; i < take; i++) out[produced + i] = readByte(i);
    produced += take;
    if (produced >= outputLength) break;
    keccakF(state);
  }
  return out;
}

export const sha3 = (message: Uint8Array, bits: 224 | 256 | 384 | 512): Uint8Array => keccak(message, 200 - bits / 4, 0x06, bits / 8);
/** The original Keccak padding, as Ethereum's keccak256 uses. */
export const keccak256 = (message: Uint8Array): Uint8Array => keccak(message, 136, 0x01, 32);
export const shake = (message: Uint8Array, bits: 128 | 256, outputLength: number): Uint8Array => keccak(message, 200 - bits / 4, 0x1f, outputLength);
