import assert from 'node:assert/strict';
import { createHash, createPrivateKey, generateKeyPairSync, sign, X509Certificate } from 'node:crypto';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';
import { base58Decode, base58Encode } from '../src/engines/developer/basen.ts';
import { punyDecode, punyEncode } from '../src/engines/developer/punycode.ts';
import { ed25519PublicKey, ed25519Sign } from '../src/engines/auth/ed25519.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => runTool(getTool(id)!, args);
const text = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).text;
const b64u = (bytes: Uint8Array | string) => Buffer.from(bytes).toString('base64url');

test('Base58 round-trips random bytes, keeping leading zeros', () => {
  for (let i = 0; i < 50; i++) {
    const bytes = new Uint8Array(i).map((_, j) => (j < i / 4 ? 0 : (j * 37 + i) & 255));
    assert.deepEqual(base58Decode(base58Encode(bytes)), bytes);
  }
});

test('Punycode round-trips and matches RFC 3492 samples', () => {
  assert.equal(punyEncode('münchen'), 'mnchen-3ya');
  assert.equal(punyDecode('mnchen-3ya'), 'münchen');
  for (const label of ['bücher', '日本語', 'ドメイン名例', 'Ελληνικά']) assert.equal(punyDecode(punyEncode(label)), label);
});

test('string escapes round-trip in every language', async () => {
  const input = 'Tab\there "dq" \'sq\' \\ back\nnew é 😀 $HOME';
  for (const language of ['javascript', 'java', 'c', 'csharp', 'python', 'go', 'shell', 'sql', 'mysql']) {
    for (const ascii of [false, true]) {
      const escaped = await text('string-escape', { input, language, ascii, quotes: true });
      assert.equal(await text('string-escape', { input: escaped, language, direction: 'unescape' }), input, `${language} ascii=${ascii}`);
    }
  }
});

test('PEM to JWK matches Node, and JWK to PEM round-trips', async () => {
  for (const type of ['rsa', 'ec', 'ed25519'] as const) {
    const { publicKey, privateKey } = type === 'rsa' ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : type === 'ec' ? generateKeyPairSync('ec', { namedCurve: 'P-384' }) : generateKeyPairSync('ed25519');
    const pem = publicKey.export({ type: 'spki', format: 'pem' }) as string;
    const jwk = JSON.parse(await text('pem-jwk-converter', { input: pem, kid: false }));
    assert.deepEqual(jwk, publicKey.export({ format: 'jwk' }), type);
    const back = await text('pem-jwk-converter', { input: JSON.stringify(jwk) });
    assert.equal(back.trim(), pem.trim(), type);
    const priv = JSON.parse(await text('pem-jwk-converter', { input: privateKey.export({ type: 'pkcs8', format: 'pem' }), kid: false }));
    assert.deepEqual(priv, privateKey.export({ format: 'jwk' }), `${type} private`);
  }
});

test('JWT verification agrees with Node signatures, and rejects tampering and alg none', async () => {
  const at = '2026-01-01T00:00:00Z';
  const body = b64u(JSON.stringify({ sub: 'x', exp: 1767229200 }));
  const cases = [
    { alg: 'RS512', pair: generateKeyPairSync('rsa', { modulusLength: 2048 }), digest: 'sha512', opts: {} },
    { alg: 'ES384', pair: generateKeyPairSync('ec', { namedCurve: 'P-384' }), digest: 'sha384', opts: { dsaEncoding: 'ieee-p1363' as const } },
    { alg: 'EdDSA', pair: generateKeyPairSync('ed25519'), digest: null, opts: {} },
  ];
  for (const { alg, pair, digest, opts } of cases) {
    const input = `${b64u(JSON.stringify({ alg }))}.${body}`;
    const token = `${input}.${b64u(sign(digest, Buffer.from(input), { key: pair.privateKey, ...opts }))}`;
    const key = pair.publicKey.export({ type: 'spki', format: 'pem' });
    assert.match(await text('jwt-verify', { token, key, at }), /^valid/, alg);
    const other = b64u(JSON.stringify({ sub: 'y', exp: 1767229200 }));
    const tampered = `${b64u(JSON.stringify({ alg }))}.${other}.${token.split('.')[2]}`;
    assert.match(await text('jwt-verify', { token: tampered, key, at }), /^invalid/, `${alg} tampered`);
  }
  const none = `${b64u('{"alg":"none"}')}.${body}.`;
  await assert.rejects(call('jwt-verify', { token: none, key: 'secret', at }), /none/);
});

test('generated certificates and CSRs parse in Node and carry the subject', async () => {
  for (const keyType of ['ecdsa-p256', 'rsa-2048', 'ed25519']) {
    const result = await call('self-signed-cert', { commonName: 'localhost', altNames: '127.0.0.1, dev.example.test', keyType, days: 10 });
    const { certificate, privateKey } = result.data as { certificate: string; privateKey: string };
    const cert = new X509Certificate(certificate);
    assert.ok(cert.verify(cert.publicKey), keyType);
    assert.ok(cert.checkPrivateKey(createPrivateKey(privateKey)), keyType);
    assert.equal(cert.subject, 'CN=localhost');
    assert.equal(cert.subjectAltName, 'DNS:localhost, IP Address:127.0.0.1, DNS:dev.example.test');
    const decoded = await text('x509-decoder', { input: certificate });
    assert.match(decoded, new RegExp(`SHA-256 fingerprint: ${cert.fingerprint256}`));
  }
  const key = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
  const csr = await call('csr-generator', { commonName: 'www.example.test', altNames: 'example.test', privateKey: key });
  assert.match(await text('x509-decoder', { input: (csr.data as { csr: string }).csr }), /Signature valid: yes/);
});

test('SSH fingerprints match a SHA-256 of the key blob', async () => {
  const { publicKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url');
  const str = (b: Buffer) => Buffer.concat([Buffer.from([0, 0, 0, b.length]), b]);
  const blob = Buffer.concat([str(Buffer.from('ssh-ed25519')), str(raw)]);
  const expected = createHash('sha256').update(blob).digest('base64').replace(/=+$/, '');
  assert.equal(await text('ssh-key-fingerprint', { input: `ssh-ed25519 ${blob.toString('base64')} me@host` }), `256 SHA256:${expected} me@host (ED25519)`);
});

test('PKCE challenge is the Base64url SHA-256 of the verifier', async () => {
  const result = await call('pkce-generator', {});
  const { codeVerifier, codeChallenge } = result.data as { codeVerifier: string; codeChallenge: string };
  assert.equal(codeChallenge, createHash('sha256').update(codeVerifier).digest('base64url'));
});

test('Ed25519 signing matches RFC 8032 and Node', async () => {
  const h = (hex: string) => Uint8Array.from(Buffer.from(hex, 'hex'));
  const seed1 = h('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60');
  assert.equal(Buffer.from(await ed25519PublicKey(seed1)).toString('hex'), 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
  assert.equal(Buffer.from(await ed25519Sign(seed1, new Uint8Array())).toString('hex'), 'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b');
  assert.equal(Buffer.from(await ed25519Sign(h('4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb'), h('72'))).toString('hex'), '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00');
  for (let i = 0; i < 5; i++) {
    const { privateKey } = generateKeyPairSync('ed25519');
    const seed = Buffer.from(privateKey.export({ format: 'jwk' }).d!, 'base64url');
    const message = Buffer.from(`message ${i}`.repeat(i * 40));
    assert.equal(Buffer.from(await ed25519Sign(seed, message)).toString('hex'), sign(null, message, privateKey).toString('hex'));
  }
});

test('a SEC 1 EC private key becomes PKCS #8 without the repeated curve, as openssl writes it', async () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const sec1 = privateKey.export({ type: 'sec1', format: 'pem' }) as string;
  const jwk = JSON.parse(await text('pem-jwk-converter', { input: sec1, kid: false }));
  assert.deepEqual(jwk, privateKey.export({ format: 'jwk' }));
  const result = await call('self-signed-cert', { commonName: 'x', privateKey: sec1 });
  const cert = new X509Certificate((result.data as { certificate: string }).certificate);
  assert.ok(cert.checkPrivateKey(privateKey));
});
