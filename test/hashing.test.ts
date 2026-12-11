import assert from 'node:assert/strict';
import { createHash, pbkdf2Sync, randomBytes, scryptSync } from 'node:crypto';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';
import { blake2b, blake2s, blake3 } from '../src/engines/hashing/blake.ts';
import { checkValues } from '../src/engines/hashing/crc.ts';
import { keccak256, sha3, shake } from '../src/engines/hashing/keccak.ts';
import { ripemd160 } from '../src/engines/hashing/ripemd160.ts';
import { scryptBytes } from '../src/engines/hashing/kdf.ts';
import { argon2 } from '../src/engines/hashing/argon2.ts';
import { bcrypt } from '../src/engines/hashing/bcrypt.ts';

const text = async (id: string, args: Record<string, unknown> = {}) => (await runTool(getTool(id)!, args)).text;
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const node = (algorithm: string, bytes: Uint8Array, options?: { outputLength: number }) => createHash(algorithm, options).update(bytes).digest('hex');

test('SHA-3, SHAKE and RIPEMD-160 match Node at every length around the block sizes', () => {
  for (let length = 0; length < 300; length += 7) {
    const msg = new Uint8Array(randomBytes(length));
    for (const bits of [224, 256, 384, 512] as const) assert.equal(hex(sha3(msg, bits)), node(`sha3-${bits}`, msg), `sha3-${bits} at ${length}`);
    assert.equal(hex(shake(msg, 128, 200)), node('shake128', msg, { outputLength: 200 }));
    assert.equal(hex(shake(msg, 256, 64)), node('shake256', msg, { outputLength: 64 }));
    assert.equal(hex(ripemd160(msg)), node('ripemd160', msg), `ripemd160 at ${length}`);
  }
  assert.equal(hex(keccak256(new Uint8Array())), 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
});

test('BLAKE2 matches Node, and BLAKE3 extended output extends the default', () => {
  for (const length of [0, 1, 63, 64, 65, 127, 128, 129, 1000]) {
    const msg = new Uint8Array(randomBytes(length));
    assert.equal(hex(blake2b(msg)), node('blake2b512', msg));
    assert.equal(hex(blake2s(msg)), node('blake2s256', msg));
  }
  // Extended output is a prefix-extension of the default output.
  const msg = new Uint8Array(5000).map((_, i) => i % 251);
  assert.equal(hex(blake3(msg, 64)).slice(0, 64), hex(blake3(msg)));
});

test('every CRC model gives its catalogue check value', () => {
  for (const [name, expected, actual] of checkValues()) assert.equal(actual, expected, name);
});

test('PBKDF2 and scrypt match Node', async () => {
  assert.equal(await text('pbkdf2-hash', { password: 'pässword', salt: 'pepper', iterations: 1000, hash: 'SHA-512', length: 48 }), pbkdf2Sync('pässword', 'pepper', 1000, 48, 'sha512').toString('hex'));
  assert.equal(await text('scrypt-hash', { password: 'pässword', salt: 'pepper', cost: 1024, blockSize: 8, parallelism: 2, length: 40 }), scryptSync('pässword', 'pepper', 40, { N: 1024, r: 8, p: 2 }).toString('hex'));
});

test('Argon2 matches the RFC 9106 test vectors', async () => {
  const fill = (byte: number, n: number) => new Uint8Array(n).fill(byte);
  const common = { password: fill(1, 32), salt: fill(2, 16), secret: fill(3, 8), data: fill(4, 12), memory: 32, passes: 3, lanes: 4, length: 32 };
  assert.equal(hex(argon2({ ...common, variant: 'argon2d' })), '512b391b6f1162975371d30919734294f868e3be3984f3c1a13a4db9fabe4acb');
  assert.equal(hex(argon2({ ...common, variant: 'argon2i' })), 'c814d9d1dc7f37aa13f0d77f2494bda1c8de6b016dd388d29952a4c4672b6ce8');
  assert.equal(hex(argon2({ ...common, variant: 'argon2id' })), '0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659');
});

test('Argon2 hashes verify, and a random salt is used when none is given', async () => {
  const encoded = await text('argon2-hash', { password: 'hunter2', memory: 64, iterations: 1 });
  assert.match(encoded, /^\$argon2id\$v=19\$m=64,t=1,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
  assert.match(await text('argon2-hash', { password: 'hunter2', mode: 'verify', encoded }), /^match/);
  assert.match(await text('argon2-hash', { password: 'hunter3', mode: 'verify', encoded }), /^no match/);
});

test('bcrypt matches jBCrypt vectors', () => {
  assert.equal(bcrypt('', 6, 'DCq7YPn5Rq63x1Lad4cll.', '2a'), '$2a$06$DCq7YPn5Rq63x1Lad4cll.TV4S6ytwfsfvkgY8jIucDrjc8deX1s.');
  assert.equal(bcrypt('a', 6, 'm0CrhHm10qJ3lXRY.5zDGO', '2a'), '$2a$06$m0CrhHm10qJ3lXRY.5zDGO3rS2KdeeWLuGmsfGlMfOxih58VYVfxe');
});

test('htpasswd lines verify for each algorithm', async () => {
  for (const algorithm of ['bcrypt', 'apr1', 'sha1']) {
    const line = await text('htpasswd-generator', { username: 'ada', password: 'pw', algorithm, cost: 4 });
    assert.match(await text('htpasswd-generator', { username: 'ada', password: 'pw', verify: line }), /^match/, algorithm);
    assert.match(await text('htpasswd-generator', { username: 'ada', password: 'px', verify: line }), /^no match/, algorithm);
  }
});

test('scrypt matches RFC 7914 vector 1 (empty password and salt) and derives more than 256 bytes', async () => {
  assert.equal(hex(await scryptBytes(new Uint8Array(), new Uint8Array(), 16, 1, 1, 64)), '77d6576238657b203b19ca42c18a0497f16b4844e3074ae8dfdffa3fede21442fcd0069ded0948f8326a753a0fc81f17e8d3e0fb2e0d3628cf35e20c38d18906');
  assert.equal(hex(await scryptBytes(new TextEncoder().encode('pw'), new TextEncoder().encode('salt'), 64, 2, 3, 600)), scryptSync('pw', 'salt', 600, { N: 64, r: 2, p: 3 }).toString('hex'));
});
