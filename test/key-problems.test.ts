// A key Web Crypto will not take is explained in this code's own words, read from the key: the engines' own
// messages differ (Node "Invalid keyData", Firefox and Safari "Data provided to an operation does not meet
// requirements", Chrome nothing at all) and none names the cause. Many of these keys are taken by Node and
// refused by a browser, so the reader is tested on its own as well as through the tools.
import assert from 'node:assert/strict';
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { test } from 'node:test';
import { algorithmMismatch, derKeyProblem, importFailure, jwkKeyProblem, NO_REASON, rsaModulusBits, spkiKeyProblem, type KeyKindLike } from '../src/engines/auth/key-problems.ts';
import { normaliseBlock } from '../src/engines/auth/keys.ts';
import { bitString, child, content, NULL, octetString, oid, parseDer, raw, seq, smallInt, tlv, uint, type Asn1 } from '../src/engines/pdf/der.ts';
import { uncheckable } from '../src/engines/pdf/signature.ts';
import { getTool, runTool, ToolError, UnsupportedError } from '../src/index.ts';

const RSA: KeyKindLike = { type: 'RSA', name: 'RSA' };
const P256: KeyKindLike = { type: 'EC', curve: 'P-256', name: 'EC P-256' };
const ED: KeyKindLike = { type: 'OKP', curve: 'Ed25519', name: 'Ed25519' };
const RSA_OID = '1.2.840.113549.1.1.1';
const EC_OID = '1.2.840.10045.2.1';
const P256_OID = '1.2.840.10045.3.1.7';

const pair = (type: string, options: Record<string, unknown> = {}) => {
  // The kind of key is a string here, which none of generateKeyPairSync's signatures (one for each kind) takes.
  const { publicKey, privateKey } = (generateKeyPairSync as unknown as (type: string, options: object) => { publicKey: KeyObject; privateKey: KeyObject })(type, options);
  return {
    spki: new Uint8Array(publicKey.export({ type: 'spki', format: 'der' })),
    pkcs8: new Uint8Array(privateKey.export({ type: 'pkcs8', format: 'der' })),
    publicJwk: publicKey.export({ format: 'jwk' }) as Record<string, string>,
    privateJwk: privateKey.export({ format: 'jwk' }) as Record<string, string>,
  };
};
const pem = (label: string, der: Uint8Array): string => `-----BEGIN ${label}-----\n${Buffer.from(der).toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END ${label}-----`;
const flip = (bytes: Uint8Array, at: number): Uint8Array => { const out = Uint8Array.from(bytes); out[at < 0 ? out.length + at : at]! ^= 0x01; return out; };
const unpadded = (bytes: Uint8Array): Uint8Array => bytes.subarray(bytes.findIndex((b) => b !== 0));
const b64u = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');
const fromB64u = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'base64url'));
const refuses = (id: string, args: Record<string, unknown>, message: string) =>
  assert.rejects(runTool(getTool(id)!, args), (error: unknown) => error instanceof ToolError && error.message === message, `${id}: ${message}`);

const rsa = pair('rsa', { modulusLength: 2048 });
const ec = pair('ec', { namedCurve: 'prime256v1' });
const ed = pair('ed25519');
const modulus = unpadded(content(parseDer(content(child(parseDer(rsa.spki), 1, 'key')).subarray(1)).children[0]!));
const rsaSpki = (n: Uint8Array, e: Uint8Array, parameters: Uint8Array[] = [NULL]) => seq(seq(oid(RSA_OID), ...parameters), bitString(seq(uint(n), uint(e))));
const E = Uint8Array.of(1, 0, 1);

test('a key with nothing wrong with it has no problem to report', () => {
  for (const [type, options, kind] of [
    ['rsa', { modulusLength: 2048 }, RSA], ['ec', { namedCurve: 'prime256v1' }, P256],
    ['ec', { namedCurve: 'secp384r1' }, { type: 'EC', curve: 'P-384', name: 'EC P-384' }], ['ec', { namedCurve: 'secp521r1' }, { type: 'EC', curve: 'P-521', name: 'EC P-521' }],
    ['ed25519', {}, ED], ['x25519', {}, { type: 'OKP', curve: 'X25519', name: 'X25519' }],
  ] as [string, Record<string, unknown>, KeyKindLike][]) {
    // Several of each, so that an EC coordinate or private value with a leading zero byte comes up.
    for (let round = 0; round < (type === 'rsa' ? 1 : 12); round++) {
      const key = pair(type, options);
      assert.equal(derKeyProblem(key.spki, 'spki', kind), undefined, `${kind.name} SPKI`);
      assert.equal(derKeyProblem(key.pkcs8, 'pkcs8', kind), undefined, `${kind.name} PKCS #8`);
      assert.equal(jwkKeyProblem(key.publicJwk, kind), undefined, `${kind.name} JWK`);
      assert.equal(jwkKeyProblem(key.privateJwk, kind), undefined, `${kind.name} private JWK`);
      assert.equal(spkiKeyProblem(key.spki), undefined, `${kind.name} SPKI, type read from it`);
    }
  }
  assert.equal(rsaModulusBits(rsa.spki, 'spki'), 2048);
  assert.equal(rsaModulusBits(rsa.pkcs8, 'pkcs8'), 2048);
});

test('what is wrong with an RSA key is read from the key', () => {
  const spki = (der: Uint8Array) => derKeyProblem(der, 'spki', RSA);
  assert.equal(spki(rsaSpki(Uint8Array.from({ length: 32 }, (_, i) => (i === 0 ? 0xc5 : i * 2 + 1)), E)), 'its modulus is only 256 bits long, which Web Crypto here does not accept (RSA keys in use today are 2048 bits or more)');
  assert.equal(spki(rsaSpki(flip(modulus, -1), E)), 'its modulus is an even number, so it is not the product of two primes');
  assert.equal(spki(rsaSpki(modulus, Uint8Array.of(1))), 'its public exponent is 1; an RSA exponent must be an odd number of 3 or more (65537 is usual)');
  assert.equal(spki(rsaSpki(modulus, Uint8Array.of(1, 0, 0))), 'its public exponent is 65536; an RSA exponent must be an odd number of 3 or more (65537 is usual)');
  assert.equal(spki(rsaSpki(modulus, E, [])), 'its algorithm identifier has no NULL after rsaEncryption, which an RSA key must have (RFC 3279)');
  assert.equal(spki(seq(seq(oid(RSA_OID), NULL), bitString(seq(tlv(0x02, modulus), uint(E))))), 'its modulus is written as a negative number: the zero byte that belongs in front of it is missing');
  assert.equal(spki(seq(seq(oid(RSA_OID), NULL), tlv(0x03, Uint8Array.of(3), seq(uint(modulus), uint(E))))), 'its BIT STRING says 3 bits at its end are unused; a key\'s must say none');
  const notAKey = 'the key inside it is not an RSA public key (a SEQUENCE of two INTEGERs: the modulus and the public exponent)';
  assert.equal(spki(seq(seq(oid(RSA_OID), NULL), bitString(Uint8Array.from({ length: 270 }, (_, i) => i * 13 + 1)))), notAKey);
  assert.equal(spki(seq(seq(oid(RSA_OID), NULL), bitString(seq(uint(modulus), uint(E), uint(E))))), notAKey);
  assert.equal(spki(Uint8Array.of(...rsa.spki, 0, 0)), 'it has 2 bytes after the end of the key');
  // A certificate's key, whose type is read from it. An id-RSASSA-PSS key has its own parameters, not NULL.
  assert.equal(spkiKeyProblem(rsaSpki(modulus, Uint8Array.of(1))), 'its public exponent is 1; an RSA exponent must be an odd number of 3 or more (65537 is usual)');
  assert.equal(spkiKeyProblem(seq(seq(oid('1.2.840.113549.1.1.10')), bitString(seq(uint(modulus), uint(E))))), undefined);

  // The private key: PKCS #8 around PKCS #1's nine numbers.
  const numbers = parseDer(content(child(parseDer(rsa.pkcs8), 2, 'key'))).children.map((c) => raw(c));
  const pkcs8 = (parts: Uint8Array[], version = 0) => derKeyProblem(seq(smallInt(version), seq(oid(RSA_OID), NULL), octetString(seq(...parts))), 'pkcs8', RSA);
  const changed = (index: number) => numbers.map((part, i) => (i === index ? flip(part, -1) : part));
  assert.equal(pkcs8(numbers), undefined);
  assert.equal(pkcs8(changed(4)), 'its primes p and q do not multiply to its modulus n');
  assert.equal(pkcs8(changed(3)), 'its private exponent d does not belong with its primes and its public exponent');
  assert.equal(pkcs8(changed(8)), 'its CRT values (dp, dq and qi) do not match its primes');
  assert.equal(pkcs8(numbers.slice(0, 5)), 'the key inside it is not an RSA private key (PKCS #1: a version, then the numbers n, e, d, p, q, dP, dQ and qInv)');
  assert.equal(pkcs8(numbers, 1), 'its PKCS #8 version is 1, and Web Crypto here reads version 0 only');

  const jwk = (change: Record<string, string>, from = rsa.privateJwk) => jwkKeyProblem({ ...from, ...change }, RSA);
  assert.equal(jwk({ n: `${rsa.publicJwk.n!.slice(0, -3)}!!!` }, rsa.publicJwk), 'its "n" is not Base64URL: it has the character "!", which Base64URL does not use');
  assert.equal(jwk({ e: 'AQAB==' }, rsa.publicJwk), 'its "e" is not Base64URL: it has = padding, which a JWK value must not have');
  assert.equal(jwk({ n: b64u(Uint8Array.of(0, ...fromB64u(rsa.publicJwk.n!))) }, rsa.publicJwk), 'its "n" starts with a zero byte, which a number in a JWK must not have (RFC 7518)');
  assert.equal(jwk({ n: b64u(Uint8Array.of(0xc5, 3, 9, 0x0b)) }, rsa.publicJwk), 'its modulus is only 32 bits long, which Web Crypto here does not accept (RSA keys in use today are 2048 bits or more)');
  assert.equal(jwk({ p: b64u(flip(fromB64u(rsa.privateJwk.p!), -2)) }), 'its primes p and q do not multiply to its modulus n');
  assert.equal(jwk({ d: b64u(flip(fromB64u(rsa.privateJwk.d!), -1)) }), 'its private exponent d does not belong with its primes and its public exponent');
  assert.equal(jwk({ qi: b64u(flip(fromB64u(rsa.privateJwk.qi!), -1)) }), 'its CRT values (dp, dq and qi) do not match its primes');
});

test('what is wrong with an EC, Ed25519 or X25519 key is read from the key', () => {
  const outer = parseDer(ec.spki);
  const algorithm = raw(child(outer, 0, 'algorithm'));
  const point = content(child(outer, 1, 'point')).subarray(1);
  const spki = (bytes: Uint8Array) => derKeyProblem(seq(algorithm, bitString(bytes)), 'spki', P256);
  assert.equal(spki(point), undefined);
  assert.equal(spki(flip(point, -1)), 'its public point is not on the curve P-256; the key is damaged, or belongs to another curve');
  assert.equal(spki(point.subarray(0, 64)), 'its public point is 64 bytes long; an uncompressed P-256 point is 65 (04, then x and y of 32 bytes each)');
  assert.equal(spki(Uint8Array.of(0)), 'its public point is the point at infinity, which is not a key');
  assert.match(spki(Uint8Array.of(6 + (point[64]! & 1), ...point.subarray(1)))!, /^its public point is in the hybrid form \(it starts 06 or 07\), which Web Crypto here does not read; write it uncompressed \(openssl ec /);
  assert.equal(spki(Uint8Array.of(2 + (point[64]! & 1), ...point.subarray(1, 33))), undefined); // Compressed: every engine reads it.

  const sec1: Asn1 = parseDer(content(child(parseDer(ec.pkcs8), 2, 'key')));
  const d = content(child(sec1, 1, 'd'));
  const publicPart = raw(sec1.children.find((c) => c.tag === 0xa1)!);
  const pkcs8 = (...parts: Uint8Array[]) => derKeyProblem(seq(smallInt(0), seq(oid(EC_OID), oid(P256_OID)), octetString(seq(...parts))), 'pkcs8', P256);
  assert.equal(pkcs8(smallInt(1), octetString(d), publicPart), undefined);
  assert.equal(pkcs8(smallInt(1), octetString(new Uint8Array(32)), publicPart), 'its private value is zero, so it is not a P-256 private key');
  assert.equal(pkcs8(smallInt(1), octetString(new Uint8Array(32).fill(0xff)), publicPart), 'its private value is not below the number of points on the curve, so it is not a P-256 private key');
  assert.equal(pkcs8(smallInt(1), octetString(Uint8Array.of(0, ...d)), publicPart), 'its private value is 33 bytes long; a P-256 private value is exactly 32, with its leading zeros kept');
  assert.equal(pkcs8(smallInt(2), octetString(d), publicPart), 'the EC private key inside it has version 2; it must be 1 (RFC 5915)');
  assert.match(pkcs8(smallInt(1), octetString(d))!, /^it does not carry its public point, which Web Crypto here needs; openssl pkey /);
  assert.match(pkcs8(smallInt(1), octetString(d), tlv(0xa0, oid(P256_OID)), publicPart)!, /^the EC private key inside it names its curve a second time, which Web Crypto here does not accept; openssl pkcs8 /);
  assert.equal(pkcs8(Uint8Array.of(1, 2, 3)), 'the key inside it is not an EC private key (RFC 5915: a version, the private value, and the public point)');

  const J = ec.publicJwk;
  assert.equal(jwkKeyProblem({ ...J, y: b64u(flip(fromB64u(J.y!), -1)) }, P256), 'its public point is not on the curve P-256; the key is damaged, or belongs to another curve');
  assert.equal(jwkKeyProblem({ ...J, x: b64u(Uint8Array.of(0, ...fromB64u(J.x!))) }, P256), 'its "x" is 33 bytes long; on P-256 it is exactly 32, with leading zeros kept');
  assert.equal(jwkKeyProblem({ ...J, x: `${J.x!.slice(0, 10)} ${J.x!.slice(10)}` }, P256), 'its "x" is not Base64URL: it has a space or a line break in it');
  assert.equal(jwkKeyProblem({ ...J, x: 'ab+/' }, P256), 'its "x" is not Base64URL: it uses + or /, which belong to plain Base64; Base64URL has - and _ in their place');
  assert.equal(jwkKeyProblem({ ...ec.privateJwk, d: b64u(fromB64u(ec.privateJwk.d!).subarray(1)) }, P256), 'its "d" is 31 bytes long; on P-256 it is exactly 32, with leading zeros kept');

  const edOuter = parseDer(ed.spki);
  const edAlgorithm = raw(child(edOuter, 0, 'algorithm'));
  const edKey = content(child(edOuter, 1, 'key')).subarray(1);
  const seed = content(parseDer(content(child(parseDer(ed.pkcs8), 2, 'key'))));
  assert.equal(derKeyProblem(seq(edAlgorithm, bitString(edKey.subarray(1))), 'spki', ED), 'its public key is 31 bytes long; an Ed25519 public key is exactly 32');
  assert.equal(derKeyProblem(seq(seq(oid('1.3.101.112'), NULL), bitString(edKey)), 'spki', ED), 'its algorithm identifier has parameters after the name; an Ed25519 key\'s must have none (RFC 8410)');
  assert.equal(derKeyProblem(seq(smallInt(0), edAlgorithm, octetString(seed)), 'pkcs8', ED), 'its 32-byte private key is not wrapped in a second OCTET STRING, as RFC 8410 has it');
  assert.equal(derKeyProblem(seq(smallInt(0), edAlgorithm, octetString(octetString(seed.subarray(1)))), 'pkcs8', ED), 'its private key is 31 bytes long; an Ed25519 private key is exactly 32');
  assert.equal(jwkKeyProblem({ ...ed.publicJwk, x: b64u(fromB64u(ed.publicJwk.x!).subarray(1)) }, ED), 'its "x" is 31 bytes long; an Ed25519 public key is exactly 32');
});

test('a refusal says the same thing whatever the engine said', () => {
  const kind = P256;
  // The four engines' messages for one bad key: none of them reaches the caller.
  const said = ['Invalid keyData', '', 'Data provided to an operation does not meet requirements', 'The imported EC key is invalid'].map((message) =>
    importFailure(new DOMException(message, 'DataError'), 'The EC P-256 public key', kind, () => 'its public point is not on the curve P-256').message);
  assert.deepEqual([...new Set(said)], ['The EC P-256 public key could not be loaded: its public point is not on the curve P-256']);
  // Nothing found in the key: one fixed sentence.
  assert.equal(importFailure(new DOMException('', 'OperationError'), 'The RSA private key', RSA, () => undefined).message, `The RSA private key could not be loaded: ${NO_REASON}`);
  assert.equal(importFailure(new DOMException('x', 'DataError'), 'The RSA private key', RSA, () => { throw new Error('unreadable'); }).message, `The RSA private key could not be loaded: ${NO_REASON}`);
  // An engine without the algorithm at all is a different thing, and says so.
  const unsupported = importFailure(new DOMException('Unrecognized name.', 'NotSupportedError'), 'The Ed25519 public key', ED, () => 'never read');
  assert.ok(unsupported instanceof UnsupportedError);
  assert.equal(unsupported.message, 'The Ed25519 public key could not be loaded: Web Crypto in this browser or runtime does not support Ed25519 keys');
  // A refusal of our own passes through.
  const own = new ToolError('secp256k1 keys cannot be loaded by Web Crypto');
  assert.equal(importFailure(own, 'The key', kind, () => undefined), own);

  assert.equal(algorithmMismatch(P256, { name: 'RSASSA-PKCS1-v1_5' }), 'The key is an EC P-256 key, but an RSA key is needed here');
  assert.equal(algorithmMismatch(P256, { name: 'ECDSA', namedCurve: 'P-384' } as Algorithm), 'The key is an EC P-256 key, but an EC P-384 key is needed here');
  assert.equal(algorithmMismatch(ED, { name: 'X25519' }), 'The key is an Ed25519 key, but an X25519 key is needed here');
  assert.equal(algorithmMismatch(RSA, { name: 'RSA-PSS' }), undefined);
  assert.equal(algorithmMismatch(P256, { name: 'ECDSA', namedCurve: 'P-256' } as Algorithm), undefined);

  // The PDF signature check words its failures the same way.
  assert.equal(uncheckable(new DOMException('', 'DataError'), rsaSpki(modulus, Uint8Array.of(1))), 'the signature could not be checked, because the key in the signer\'s certificate cannot be used: its public exponent is 1; an RSA exponent must be an odd number of 3 or more (65537 is usual)');
  assert.equal(uncheckable(new DOMException('Invalid keyData', 'DataError'), rsa.spki), 'the signature could not be checked: Web Crypto here refused the signer\'s key or the signature value, and nothing wrong was found in the way the key is written');
  assert.equal(uncheckable(new DOMException('Unrecognized name.', 'NotSupportedError'), ed.spki), 'the signature could not be checked here: Web Crypto in this browser or runtime does not support the signer\'s key or signature algorithm');
});

test('the key tools refuse a damaged key in their own words', async () => {
  const point = content(child(parseDer(ec.spki), 1, 'point')).subarray(1);
  const ecAlgorithm = raw(child(parseDer(ec.spki), 0, 'algorithm'));
  await refuses('pem-jwk-converter', { input: pem('PUBLIC KEY', seq(ecAlgorithm, bitString(flip(point, -1)))) }, 'The EC P-256 public key could not be loaded: its public point is not on the curve P-256; the key is damaged, or belongs to another curve');
  await refuses('pem-jwk-converter', { input: pem('PUBLIC KEY', seq(seq(oid(RSA_OID), NULL), bitString(Uint8Array.of(4, 2, 1, 2)))) }, 'The RSA public key could not be loaded: the key inside it is not an RSA public key (a SEQUENCE of two INTEGERs: the modulus and the public exponent)');
  await refuses('pem-jwk-converter', { input: JSON.stringify({ ...rsa.privateJwk, p: b64u(flip(fromB64u(rsa.privateJwk.p!), -2)) }) }, 'The RSA private JWK could not be loaded: its primes p and q do not multiply to its modulus n');
  await refuses('pem-jwk-converter', { input: JSON.stringify({ ...ed.publicJwk, x: b64u(fromB64u(ed.publicJwk.x!).subarray(1)) }) }, 'The Ed25519 JWK could not be loaded: its "x" is 31 bytes long; an Ed25519 public key is exactly 32');
  // The numbers are each well formed, but the private value belongs to another key: nothing in the writing is wrong.
  await refuses('pem-jwk-converter', { input: JSON.stringify({ ...ec.privateJwk, d: b64u(flip(fromB64u(ec.privateJwk.d!), 3)) }) }, `The EC P-256 private JWK could not be loaded: ${NO_REASON}`);
  // A key with a part missing was an uncaught error.
  await refuses('pem-jwk-converter', { input: pem('PUBLIC KEY', seq(seq(oid(EC_OID)), bitString(point))) }, 'The PUBLIC KEY is damaged or incomplete: missing EC curve');

  // A PKCS #8 EC key that names its curve a second time inside (Safari refuses it) is rewritten without the repeat.
  const sec1 = parseDer(content(child(parseDer(ec.pkcs8), 2, 'key')));
  const repeated = seq(smallInt(0), seq(oid(EC_OID), oid(P256_OID)), octetString(seq(raw(sec1.children[0]!), raw(sec1.children[1]!), tlv(0xa0, oid(P256_OID)), ...sec1.children.slice(2).map((c) => raw(c)))));
  const parsed = normaliseBlock({ label: 'PRIVATE KEY', der: Uint8Array.from(repeated) });
  assert.ok(!parseDer(content(child(parseDer(parsed.der), 2, 'key'))).children.some((c) => c.tag === 0xa0));
  const converted = await runTool(getTool('pem-jwk-converter')!, { input: pem('PRIVATE KEY', repeated), kid: false });
  assert.deepEqual(JSON.parse(String(converted.text)), { kty: 'EC', crv: 'P-256', x: ec.privateJwk.x, y: ec.privateJwk.y, d: ec.privateJwk.d });

  // The RSA tool: a key too short for the padding and hash is refused before Web Crypto fails without a word.
  const short = pair('rsa', { modulusLength: 512 });
  const medium = pair('rsa', { modulusLength: 1024 });
  const rsaArgs = { input: 'hello', signature: 'AAAA' };
  await refuses('rsa-encrypt', { ...rsaArgs, action: 'encrypt', key: pem('PUBLIC KEY', short.spki) }, 'A 512-bit RSA key is too short for RSA-OAEP with SHA-256, which needs a key of at least 521 bits; use a longer key or a shorter hash');
  await refuses('rsa-encrypt', { ...rsaArgs, action: 'sign', key: pem('PRIVATE KEY', short.pkcs8), hash: 'SHA-512' }, 'A 512-bit RSA key is too short for RSA PKCS #1 v1.5 with SHA-512, which needs a key of at least 745 bits; use a longer key or a shorter hash');
  await refuses('rsa-encrypt', { ...rsaArgs, action: 'sign', key: pem('PRIVATE KEY', medium.pkcs8), hash: 'SHA-512', scheme: 'pss' }, 'A 1024-bit RSA key is too short for RSA-PSS with SHA-512, which needs a key of at least 1034 bits; use a longer key or a shorter hash');
  await refuses('rsa-encrypt', { ...rsaArgs, action: 'verify', key: pem('PUBLIC KEY', short.spki), hash: 'SHA-512' }, 'A 512-bit RSA key is too short for RSA PKCS #1 v1.5 with SHA-512, which needs a key of at least 745 bits; use a longer key or a shorter hash');
  // The same keys where they do fit.
  assert.equal(((await runTool(getTool('rsa-encrypt')!, { ...rsaArgs, action: 'sign', key: pem('PRIVATE KEY', short.pkcs8), hash: 'SHA-256' })).data as { bytes: number }).bytes, 64);
  assert.equal(((await runTool(getTool('rsa-encrypt')!, { ...rsaArgs, action: 'sign', key: pem('PRIVATE KEY', medium.pkcs8), hash: 'SHA-512' })).data as { bytes: number }).bytes, 128);
  assert.equal(((await runTool(getTool('rsa-encrypt')!, { ...rsaArgs, action: 'encrypt', key: pem('PUBLIC KEY', medium.spki), hash: 'SHA-256' })).data as { bytes: number }).bytes, 128);
  await refuses('rsa-encrypt', { ...rsaArgs, action: 'encrypt', key: pem('PUBLIC KEY', seq(seq(oid(RSA_OID), NULL), bitString(Uint8Array.of(4, 2, 1, 2)))) }, 'The RSA key could not be used to encrypt: the key inside it is not an RSA public key (a SEQUENCE of two INTEGERs: the modulus and the public exponent)');

  // jwt-verify: a key of the wrong kind for the token's algorithm is named, in every engine, before the import.
  const token = `${b64u(Buffer.from('{"alg":"RS256"}'))}.${b64u(Buffer.from('{"sub":"1"}'))}.AAAA`;
  await refuses('jwt-verify', { token, key: pem('PUBLIC KEY', ec.spki) }, 'The key is an EC P-256 key, but an RSA key is needed here');
  const es384 = `${b64u(Buffer.from('{"alg":"ES384"}'))}.${b64u(Buffer.from('{"sub":"1"}'))}.AAAA`;
  await refuses('jwt-verify', { token: es384, key: pem('PUBLIC KEY', ec.spki) }, 'The key is an EC P-256 key, but an EC P-384 key is needed here');
});
