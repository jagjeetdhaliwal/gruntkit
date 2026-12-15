import { ToolError, UnsupportedError } from '../../errors.ts';
import { content, parseDer, readOid, toHex, type Asn1 } from '../pdf/der.ts';

// Why Web Crypto would not take a key, read from the key itself.
//
// Web Crypto refuses a bad key with a DataError, and each engine words it differently: Node says "Invalid
// keyData", Firefox and Safari "Data provided to an operation does not meet requirements", and Chrome often
// says nothing at all. None of them says what is wrong. So after a refusal the key is read again here, by this
// code, and the first thing found wrong is said in the same words everywhere. Where nothing is found, one fixed
// sentence stands in (NO_REASON). The engine's own message is never shown.
//
// The engines also differ in what they refuse (Chrome wants an RSA key of 512 bits or more and checks a
// private key's numbers against each other; Safari wants an EC private key to carry its public point). These
// checks do not make the engines agree: they explain a refusal once one has happened.

/** A key's type, as keys.ts reads it from the key. */
export interface KeyKindLike { type: 'RSA' | 'EC' | 'OKP'; curve?: string; name: string }

export const NO_REASON = 'Web Crypto here refused it, and nothing wrong was found in the way it is written; its numbers may be damaged, or may not belong together';

const big = (bytes: Uint8Array): bigint => (bytes.length === 0 ? 0n : BigInt(`0x${toHex(bytes)}`));
const bitLength = (n: bigint): number => (n === 0n ? 0 : n.toString(2).length);
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

// ----- RSA -----

interface RsaNumbers { n: bigint; e: bigint; d?: bigint; p?: bigint; q?: bigint; dp?: bigint; dq?: bigint; qi?: bigint }

function rsaProblem(key: RsaNumbers): string | undefined {
  const size = bitLength(key.n);
  if (size < 512) return `its modulus is only ${plural(size, 'bit')} long, which Web Crypto here does not accept (RSA keys in use today are 2048 bits or more)`;
  if (key.n % 2n === 0n) return 'its modulus is an even number, so it is not the product of two primes';
  if (key.e < 3n || key.e % 2n === 0n) return `its public exponent is ${key.e < 1_000_000n ? key.e.toString() : 'an even number'}; an RSA exponent must be an odd number of 3 or more (65537 is usual)`;
  const { d, p, q, dp, dq, qi } = key;
  if (d === undefined || p === undefined || q === undefined) return undefined;
  if (p < 3n || q < 3n || p * q !== key.n) return 'its primes p and q do not multiply to its modulus n';
  if ((d * key.e) % (p - 1n) !== 1n || (d * key.e) % (q - 1n) !== 1n) return 'its private exponent d does not belong with its primes and its public exponent';
  if (dp === undefined || dq === undefined || qi === undefined) return undefined;
  if (dp !== d % (p - 1n) || dq !== d % (q - 1n) || (qi * q) % p !== 1n) return 'its CRT values (dp, dq and qi) do not match its primes';
  return undefined;
}

const RSA_NO_NULL = 'its algorithm identifier has no NULL after rsaEncryption, which an RSA key must have (RFC 3279)';
const NOT_RSA_PUBLIC = 'the key inside it is not an RSA public key (a SEQUENCE of two INTEGERs: the modulus and the public exponent)';
const NOT_RSA_PRIVATE = 'the key inside it is not an RSA private key (PKCS #1: a version, then the numbers n, e, d, p, q, dP, dQ and qInv)';
const isNegative = (integer: Asn1): boolean => ((content(integer)[0] ?? 0) & 0x80) !== 0;

function inner(bytes: Uint8Array): Asn1 | undefined {
  try {
    const node = parseDer(bytes);
    return node.end === bytes.length ? node : undefined;
  } catch {
    return undefined;
  }
}

/** The public key of a SubjectPublicKeyInfo: the BIT STRING's bytes, and how many bits it says are unused. */
function spkiKey(spki: Asn1): { bytes: Uint8Array; unused: number } | undefined {
  const bits = spki.children[1];
  if (bits?.tag !== 0x03 || bits.contentEnd === bits.contentStart) return undefined;
  const all = content(bits);
  return { bytes: all.subarray(1), unused: all[0]! };
}

function rsaSpkiProblem(spki: Asn1): string | undefined {
  const key = spkiKey(spki);
  const sequence = key && inner(key.bytes);
  if (!key || !sequence || sequence.tag !== 0x30 || sequence.children.length !== 2 || sequence.children.some((c) => c.tag !== 0x02)) return NOT_RSA_PUBLIC;
  const [n, e] = sequence.children as [Asn1, Asn1];
  if (isNegative(n)) return 'its modulus is written as a negative number: the zero byte that belongs in front of it is missing';
  const numbers = rsaProblem({ n: big(content(n)), e: big(content(e)) });
  if (numbers) return numbers;
  if (key.unused !== 0) return `its BIT STRING says ${plural(key.unused, 'bit')} at its end are unused; a key's must say none`;
  // RFC 3279 section 2.3.1: the parameters of rsaEncryption are NULL, and must be there.
  if (spki.children[0]?.children[1]?.tag !== 0x05) return RSA_NO_NULL;
  return undefined;
}

function rsaPkcs8Problem(pkcs8: Asn1): string | undefined {
  const holder = pkcs8.children[2];
  const sequence = holder?.tag === 0x04 ? inner(content(holder)) : undefined;
  if (!sequence || sequence.tag !== 0x30 || sequence.children.length < 9 || sequence.children.slice(0, 9).some((c) => c.tag !== 0x02)) return NOT_RSA_PRIVATE;
  const [, n, e, d, p, q, dp, dq, qi] = sequence.children.map((c) => big(content(c))) as [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint];
  if (sequence.children.slice(1, 9).some(isNegative)) return 'one of its numbers is written as a negative number: the zero byte that belongs in front of it is missing';
  return rsaProblem({ n, e, d, p, q, dp, dq, qi }) ?? pkcs8VersionProblem(pkcs8);
}

function pkcs8VersionProblem(pkcs8: Asn1): string | undefined {
  const version = pkcs8.children[0];
  const value = version?.tag === 0x02 ? big(content(version)) : undefined;
  return value === undefined || value === 0n ? undefined : `its PKCS #8 version is ${value}, and Web Crypto here reads version 0 only`;
}

/** The length of an RSA key's modulus in bits, read from its SPKI or PKCS #8 DER; undefined if it cannot be read. */
export function rsaModulusBits(der: Uint8Array, format: 'spki' | 'pkcs8'): number | undefined {
  const outer = inner(der);
  if (!outer) return undefined;
  const holder = format === 'spki' ? spkiKey(outer)?.bytes : outer.children[2]?.tag === 0x04 ? content(outer.children[2]) : undefined;
  const sequence = holder && inner(holder);
  const n = sequence?.children[format === 'spki' ? 0 : 1];
  return n?.tag === 0x02 ? bitLength(big(content(n))) : undefined;
}

// ----- EC -----

// The NIST curves y^2 = x^3 - 3x + b over the prime p, with n points (FIPS 186-4, appendix D.1.2).
const EC: Record<string, { size: number; p: bigint; b: bigint; n: bigint }> = {
  'P-256': {
    size: 32,
    p: 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn,
    b: 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn,
    n: 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n,
  },
  'P-384': {
    size: 48,
    p: 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000ffffffffn,
    b: 0xb3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aefn,
    n: 0xffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973n,
  },
  'P-521': {
    size: 66,
    p: (1n << 521n) - 1n,
    b: 0x51953eb9618e1c9a1f929a21a0b68540eea2da725b99b315f3b8b489918ef109e156193951ec7e937b1652c0bd3bb1bf073573df883d2c34f1ef451fd46b503f00n,
    n: 0x1fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffa51868783bf2f966b7fcc0148f709a5d03bb5c9b8899c47aebb6fb71e91386409n,
  },
};

function offCurve(curve: string, x: Uint8Array, y: Uint8Array): string | undefined {
  const c = EC[curve];
  if (!c) return undefined;
  const X = big(x);
  const Y = big(y);
  const on = X < c.p && Y < c.p && (Y * Y - (X * X * X - 3n * X + c.b)) % c.p === 0n;
  return on ? undefined : `its public point is not on the curve ${curve}; the key is damaged, or belongs to another curve`;
}

/** A public point as SEC 1 writes it: 04, then x and y. */
function pointProblem(curve: string, point: Uint8Array): string | undefined {
  const c = EC[curve];
  if (!c) return undefined;
  const lead = point[0];
  if (lead === undefined || (lead === 0 && point.length === 1)) return 'its public point is the point at infinity, which is not a key';
  if (lead === 6 || lead === 7) return 'its public point is in the hybrid form (it starts 06 or 07), which Web Crypto here does not read; write it uncompressed (openssl ec -pubin -in key.pem -conv_form uncompressed -out key2.pem)';
  if (lead === 2 || lead === 3) return point.length === 1 + c.size ? undefined : `its compressed public point is ${plural(point.length, 'byte')} long; on ${curve} it is ${1 + c.size}`;
  if (lead !== 4) return `its public point starts with the byte ${lead.toString(16).padStart(2, '0')}; an uncompressed point starts with 04`;
  if (point.length !== 1 + 2 * c.size) return `its public point is ${plural(point.length, 'byte')} long; an uncompressed ${curve} point is ${1 + 2 * c.size} (04, then x and y of ${c.size} bytes each)`;
  return offCurve(curve, point.subarray(1, 1 + c.size), point.subarray(1 + c.size));
}

function scalarProblem(curve: string, d: Uint8Array, strictLength: boolean): string | undefined {
  const c = EC[curve];
  if (!c) return undefined;
  const value = big(d);
  if (value === 0n || value >= c.n) return `its private value is ${value === 0n ? 'zero' : 'not below the number of points on the curve'}, so it is not a ${curve} private key`;
  if (strictLength && d.length !== c.size) return `its private value is ${plural(d.length, 'byte')} long; a ${curve} private value is exactly ${c.size}, with its leading zeros kept`;
  return undefined;
}

function ecPkcs8Problem(pkcs8: Asn1, curve: string): string | undefined {
  const holder = pkcs8.children[2];
  const key = holder?.tag === 0x04 ? inner(content(holder)) : undefined;
  const [version, d] = key?.children ?? [];
  if (!key || key.tag !== 0x30 || version?.tag !== 0x02 || d?.tag !== 0x04) return 'the key inside it is not an EC private key (RFC 5915: a version, the private value, and the public point)';
  const scalar = scalarProblem(curve, content(d), false);
  if (scalar) return scalar;
  const point = key.children.find((c) => c.tag === 0xa1)?.children[0];
  if (point) {
    const bytes = point.tag === 0x03 ? content(point).subarray(1) : new Uint8Array();
    const fault = pointProblem(curve, bytes);
    if (fault) return fault;
  }
  if (big(content(version)) !== 1n) return `the EC private key inside it has version ${big(content(version))}; it must be 1 (RFC 5915)`;
  const length = scalarProblem(curve, content(d), true);
  if (length) return length;
  if (key.children.some((c) => c.tag === 0xa0)) return 'the EC private key inside it names its curve a second time, which Web Crypto here does not accept; openssl pkcs8 -topk8 -nocrypt -in key.pem -out key2.pem writes it without';
  if (!point) return 'it does not carry its public point, which Web Crypto here needs; openssl pkey -in key.pem -out key2.pem writes the key with it';
  return pkcs8VersionProblem(pkcs8);
}

// ----- Ed25519 and X25519 -----

function okpProblem(node: Asn1, format: 'spki' | 'pkcs8', name: string): string | undefined {
  if (node.children[format === 'spki' ? 0 : 1]?.children.length !== 1) return `its algorithm identifier has parameters after the name; an ${name} key's must have none (RFC 8410)`;
  if (format === 'spki') {
    const key = spkiKey(node);
    if (!key) return `it has no BIT STRING holding the ${name} public key`;
    return key.bytes.length === 32 ? undefined : `its public key is ${plural(key.bytes.length, 'byte')} long; an ${name} public key is exactly 32`;
  }
  const holder = node.children[2];
  if (holder?.tag !== 0x04) return `it has no OCTET STRING holding the ${name} private key`;
  const wrapped = inner(content(holder));
  if (wrapped?.tag !== 0x04) {
    return content(holder).length === 32
      ? `its 32-byte private key is not wrapped in a second OCTET STRING, as RFC 8410 has it`
      : `its private key is not an OCTET STRING of 32 bytes inside the outer one (RFC 8410)`;
  }
  const length = wrapped.contentEnd - wrapped.contentStart;
  return length === 32 ? pkcs8VersionProblem(node) : `its private key is ${plural(length, 'byte')} long; an ${name} private key is exactly 32`;
}

// ----- DER -----

/**
 * The first thing wrong with a key in SPKI or PKCS #8 DER, as a clause that can follow "The key could not be
 * loaded: " ("its modulus is only 256 bits long ..."), or undefined when nothing wrong is found.
 */
export function derKeyProblem(der: Uint8Array, format: 'spki' | 'pkcs8', kind: KeyKindLike): string | undefined {
  let node: Asn1;
  try { node = parseDer(der); } catch { return 'it is not valid DER'; }
  if (node.tag !== 0x30) return 'it is not a DER SEQUENCE, as every key is';
  if (node.end !== der.length) return `it has ${plural(der.length - node.end, 'byte')} after the end of the key`;
  if (kind.type === 'RSA') return format === 'spki' ? rsaSpkiProblem(node) : rsaPkcs8Problem(node);
  if (kind.type === 'OKP') return okpProblem(node, format, kind.curve ?? kind.name);
  if (format === 'pkcs8') return ecPkcs8Problem(node, kind.curve ?? '');
  const key = spkiKey(node);
  if (!key) return 'it has no BIT STRING holding the public point';
  return pointProblem(kind.curve ?? '', key.bytes) ?? (key.unused !== 0 ? `its BIT STRING says ${plural(key.unused, 'bit')} at its end are unused; a key's must say none` : undefined);
}

// The key types a certificate's public key is read as here, by the object identifier of its algorithm (and curve).
const SPKI_KINDS: Record<string, KeyKindLike> = {
  '1.2.840.113549.1.1.1': { type: 'RSA', name: 'RSA' },
  '1.2.840.113549.1.1.10': { type: 'RSA', name: 'RSA' },
  '1.2.840.10045.3.1.7': { type: 'EC', curve: 'P-256', name: 'EC P-256' },
  '1.3.132.0.34': { type: 'EC', curve: 'P-384', name: 'EC P-384' },
  '1.3.132.0.35': { type: 'EC', curve: 'P-521', name: 'EC P-521' },
  '1.3.101.112': { type: 'OKP', curve: 'Ed25519', name: 'Ed25519' },
  '1.3.101.110': { type: 'OKP', curve: 'X25519', name: 'X25519' },
};

/** derKeyProblem() for a public key whose type is not yet known, as a certificate's is: undefined for a type not read here. */
export function spkiKeyProblem(spki: Uint8Array): string | undefined {
  let id: string;
  let kind: KeyKindLike | undefined;
  try {
    const [name, parameter] = parseDer(spki).children[0]?.children ?? [];
    id = name ? readOid(name) : '';
    kind = SPKI_KINDS[id === '1.2.840.10045.2.1' && parameter?.tag === 0x06 ? readOid(parameter) : id];
  } catch {
    return 'it is not valid DER';
  }
  if (!kind) return undefined;
  const problem = derKeyProblem(spki, 'spki', kind);
  // An id-RSASSA-PSS key has its own parameters where an rsaEncryption key has NULL; that is not a fault in it.
  return id === '1.2.840.113549.1.1.10' && problem === RSA_NO_NULL ? undefined : problem;
}

// ----- JWK -----

/** What stops a JWK member from being Base64URL (RFC 7515 section 2: no padding, no line breaks), if anything does. */
function base64UrlFault(text: string): string | undefined {
  if (/\s/.test(text)) return 'it has a space or a line break in it';
  if (text.includes('=')) return 'it has = padding, which a JWK value must not have';
  if (/[+/]/.test(text)) return 'it uses + or /, which belong to plain Base64; Base64URL has - and _ in their place';
  const other = /[^A-Za-z0-9_-]/.exec(text);
  if (other) return `it has the character ${JSON.stringify(other[0])}, which Base64URL does not use`;
  return text.length % 4 === 1 ? 'no Base64URL value has that many characters' : undefined;
}

const decode = (text: string): Uint8Array => {
  const plain = text.replaceAll('-', '+').replaceAll('_', '/');
  return Uint8Array.from(atob(plain.padEnd(Math.ceil(plain.length / 4) * 4, '=')), (ch) => ch.charCodeAt(0));
};

const JWK_NUMBERS: Record<KeyKindLike['type'], string[]> = { RSA: ['n', 'e', 'd', 'p', 'q', 'dp', 'dq', 'qi'], EC: ['x', 'y', 'd'], OKP: ['x', 'd'] };

/** The first thing wrong with a JWK's numbers, as a clause that can follow "The JWK could not be loaded: ". */
export function jwkKeyProblem(jwk: Record<string, unknown>, kind: KeyKindLike): string | undefined {
  const bytes: Record<string, Uint8Array> = {};
  for (const member of JWK_NUMBERS[kind.type]) {
    const value = jwk[member];
    if (typeof value !== 'string') continue;
    const fault = base64UrlFault(value);
    if (fault) return `its "${member}" is not Base64URL: ${fault}`;
    bytes[member] = decode(value);
  }
  const { x, y, d } = bytes;
  if (kind.type === 'RSA') {
    if (!bytes.n || !bytes.e) return undefined;
    const number = (member: string) => (bytes[member] ? big(bytes[member]) : undefined);
    const numbers = rsaProblem({ n: big(bytes.n), e: big(bytes.e), d: number('d'), p: number('p'), q: number('q'), dp: number('dp'), dq: number('dq'), qi: number('qi') });
    if (numbers) return numbers;
    // RFC 7518 section 2: a number takes the fewest bytes that hold it.
    const padded = JWK_NUMBERS.RSA.find((member) => bytes[member] && bytes[member].length > 1 && bytes[member][0] === 0);
    return padded ? `its "${padded}" starts with a zero byte, which a number in a JWK must not have (RFC 7518)` : undefined;
  }
  if (kind.type === 'OKP') {
    for (const [member, value] of [['x', x], ['d', d]] as const) {
      if (value && value.length !== 32) return `its "${member}" is ${plural(value.length, 'byte')} long; an ${kind.name} ${member === 'x' ? 'public' : 'private'} key is exactly 32`;
    }
    return undefined;
  }
  const curve = kind.curve ?? '';
  const c = EC[curve];
  if (!c) return undefined;
  for (const [member, value] of [['x', x], ['y', y], ['d', d]] as const) {
    if (value && value.length !== c.size) return `its "${member}" is ${plural(value.length, 'byte')} long; on ${curve} it is exactly ${c.size}, with leading zeros kept`;
  }
  return (x && y ? offCurve(curve, x, y) : undefined) ?? (d ? scalarProblem(curve, d, false) : undefined);
}

// ----- the refusal -----

/** Web Crypto's sign that it has no such algorithm at all. The name is the same in every engine; the message is not. */
export const isUnsupported = (error: unknown): boolean => (error as { name?: unknown } | undefined)?.name === 'NotSupportedError';

/**
 * The ToolError for a key Web Crypto would not import. `subject` starts the sentence ("The RSA key"); `problem`
 * reads the key for what is wrong with it.
 */
export function importFailure(error: unknown, subject: string, kind: KeyKindLike, problem: () => string | undefined): ToolError {
  if (error instanceof ToolError) return error;
  if (isUnsupported(error)) return new UnsupportedError(`${subject} could not be loaded: Web Crypto in this browser or runtime does not support ${kind.name} keys`);
  let why: string | undefined;
  try { why = problem(); } catch { /* a key this reader cannot follow gets the fixed sentence */ }
  return new ToolError(`${subject} could not be loaded: ${why ?? NO_REASON}`);
}

/** Why a key of this kind cannot be imported for the algorithm in `params`, when it is the wrong kind of key for it. */
export function algorithmMismatch(kind: KeyKindLike, params: Algorithm): string | undefined {
  const name = params.name;
  const curve = (params as { namedCurve?: string }).namedCurve;
  const needs = name.startsWith('RS') ? 'RSA' : name === 'ECDSA' || name === 'ECDH' ? `EC${curve ? ` ${curve}` : ''}` : name === 'Ed25519' || name === 'X25519' ? name : undefined;
  if (!needs) return undefined;
  const fits = needs === 'RSA' ? kind.type === 'RSA' : needs.startsWith('EC') ? kind.type === 'EC' && (!curve || kind.curve === curve) : kind.type === 'OKP' && kind.curve === needs;
  return fits ? undefined : `The key is an ${kind.name} key, but an ${needs} key is needed here`;
}
