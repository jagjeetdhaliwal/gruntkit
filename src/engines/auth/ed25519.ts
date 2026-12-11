// Ed25519 signing, written from RFC 8032 section 5.1. Web Crypto can sign with Ed25519, but
// Safari's implementation adds randomness, so the same key and message give a different (still
// valid) signature each time. RFC 8032 signatures are deterministic; computing them here makes a
// certificate or CSR from a given key come out byte-for-byte the same in every browser and Node.
// This is not constant-time; it signs with a key the user already holds, on their own device.

const P = 2n ** 255n - 19n;
const L = 2n ** 252n + 27742317777372353535851937790883648493n;
const mod = (a: bigint, m = P) => ((a % m) + m) % m;

function pow(base: bigint, exponent: bigint): bigint {
  let result = 1n;
  base = mod(base);
  while (exponent > 0n) {
    if (exponent & 1n) result = mod(result * base);
    base = mod(base * base);
    exponent >>= 1n;
  }
  return result;
}

const D = mod(-121665n * pow(121666n, P - 2n));
const D2 = mod(2n * D);

/** A point in extended coordinates (X:Y:Z:T), x = X/Z, y = Y/Z, x*y = T/Z. */
type Point = [bigint, bigint, bigint, bigint];

const BX = 15112221349535400772501151409588531511454012693041857206046113283949847762202n;
const BY = 46316835694926478169428394003475163141307993866256225615783033603165251855960n;
const BASE: Point = [BX, BY, 1n, mod(BX * BY)];
const ZERO: Point = [0n, 1n, 1n, 0n];

// RFC 8032 section 5.1.4.
function add([x1, y1, z1, t1]: Point, [x2, y2, z2, t2]: Point): Point {
  const a = mod((y1 - x1) * (y2 - x2));
  const b = mod((y1 + x1) * (y2 + x2));
  const c = mod(t1 * D2 * t2);
  const d = mod(z1 * 2n * z2);
  const e = b - a, f = d - c, g = d + c, h = b + a;
  return [mod(e * f), mod(g * h), mod(f * g), mod(e * h)];
}

function multiply(scalar: bigint, point: Point): Point {
  let result = ZERO;
  for (let addend = point; scalar > 0n; scalar >>= 1n, addend = add(addend, addend)) {
    if (scalar & 1n) result = add(result, addend);
  }
  return result;
}

function littleEndian(bytes: Uint8Array): bigint {
  let n = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(bytes[i]!);
  return n;
}

function toLittleEndian(n: bigint, length = 32): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++, n >>= 8n) out[i] = Number(n & 255n);
  return out;
}

// RFC 8032 section 5.1.2.
function encode([x, y, z]: Point): Uint8Array {
  const inverse = pow(z, P - 2n);
  const bytes = toLittleEndian(mod(y * inverse));
  bytes[31] = bytes[31]! | (Number(mod(x * inverse) & 1n) << 7);
  return bytes;
}

async function sha512(...parts: Uint8Array[]): Promise<Uint8Array> {
  const joined = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) { joined.set(part, at); at += part.length; }
  return new Uint8Array(await crypto.subtle.digest('SHA-512', joined));
}

/** The 32-byte public key for a 32-byte private key (seed). */
export async function ed25519PublicKey(seed: Uint8Array): Promise<Uint8Array> {
  const h = await sha512(seed);
  return encode(multiply(clamp(h), BASE));
}

function clamp(h: Uint8Array): bigint {
  const a = h.slice(0, 32);
  a[0] = a[0]! & 248;
  a[31] = (a[31]! & 127) | 64;
  return littleEndian(a);
}

/** RFC 8032 section 5.1.6: the 64-byte signature of a message with a 32-byte private key (seed). */
export async function ed25519Sign(seed: Uint8Array, message: Uint8Array): Promise<Uint8Array> {
  if (seed.length !== 32) throw new Error('An Ed25519 private key is 32 bytes');
  const h = await sha512(seed);
  const s = clamp(h);
  const publicKey = encode(multiply(s, BASE));
  const r = mod(littleEndian(await sha512(h.subarray(32), message)), L);
  const R = encode(multiply(r, BASE));
  const k = mod(littleEndian(await sha512(R, publicKey, message)), L);
  const signature = new Uint8Array(64);
  signature.set(R);
  signature.set(toLittleEndian(mod(r + k * s, L)), 32);
  return signature;
}
