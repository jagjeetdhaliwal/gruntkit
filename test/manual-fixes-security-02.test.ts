// Regression tests for the by-hand review of the security, PGP and cipher tools (test/manual/batches/tools-security-02.json):
// what the probe cases cannot check, such as the note shown above a result or a param's flags.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';
import '../src/examples/index.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import { ADA_PUBLIC } from '../src/examples/pgp-keys.ts';
import { nodePlatform } from '../src/node/platform.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args, await nodePlatform());
};
const file = (name: string, bytes: Uint8Array | string, type = 'application/octet-stream') => ({ name, type, bytes: typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes });

test('encrypt-file and decrypt-file mask the password; a short one is warned about', async () => {
  for (const id of ['encrypt-file', 'decrypt-file']) assert.equal(getTool(id)!.params.password!.secret, true, id);
  assert.match(getTool('encrypt-file')!.params.input!.description, /^The file to encrypt/);
  assert.match(getTool('decrypt-file')!.params.input!.description, /\.gkenc file made by Encrypt File/);
  const short = await call('encrypt-file', { input: file('a.txt', 'secret'), password: '1' });
  assert.match(short.note ?? '', /fewer than 8 characters/);
  const long = await call('encrypt-file', { input: file('a.txt', 'secret'), password: 'correct horse battery' });
  assert.equal(long.note, undefined);
  const back = await call('decrypt-file', { input: long.files![0]!, password: 'correct horse battery' });
  assert.equal(back.files![0]!.type, 'text/plain');
});

test('pgp-encrypt warns about a short password', async () => {
  const result = await call('pgp-encrypt', { input: 'hi', password: 'a' });
  assert.match(result.note ?? '', /fewer than 8 characters/);
  assert.equal((await call('pgp-encrypt', { input: 'hi', password: 'a much longer passphrase' })).note, undefined);
});

test('pgp-verify refuses an empty message instead of reporting a BAD signature', async () => {
  await assert.rejects(call('pgp-verify', { publicKey: ADA_PUBLIC }), /Paste the signed message/);
});

test('shamir-secret-sharing keeps seed off the web form and flags a seeded split', async () => {
  assert.equal(getTool('shamir-secret-sharing')!.params.seed!.agentOnly, true);
  const seeded = await call('shamir-secret-sharing', { input: 'correct horse', seed: 'demo' });
  assert.match(seeded.note ?? '', /NOT secure/);
  assert.equal((await call('shamir-secret-sharing', { input: 'correct horse' })).note, undefined);
});

test('otpauth-qr returns the QR as an SVG file, the warning as a note, and no secret in the text', async () => {
  const result = await call('otpauth-qr', { secret: 'JBSWY3DPEHPK3PXP', account: 'ada@example.com', issuer: 'Example Co' });
  assert.match(result.note ?? '', /Anyone who scans this code/);
  assert.ok(!result.text.includes('JBSWY3DPEHPK3PXP') && !result.text.includes('<svg'));
  assert.equal(result.files?.[0]?.type, 'image/svg+xml');
  assert.match((result.data as { svg: string }).svg, /^<svg /);
});

test('exif-viewer points to remove-metadata when the photo has a GPS location', async () => {
  const photo = await fixtures['images-exif-jpeg']!(await nodePlatform());
  const result = await call('exif-viewer', { input: photo });
  assert.match(result.note ?? '', /Remove Metadata \(remove-metadata\)/);
  const plain = await call('exif-viewer', { input: await fixtures.png!(await nodePlatform()) });
  assert.equal(plain.note, undefined);
});

test('file-hash marks a mismatch as a failure', async () => {
  const result = await call('file-hash', { inputs: [file('hello.txt', 'hello\n')], expected: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' });
  assert.match(result.note ?? '', /^MISMATCH: the file does NOT match/);
  const ok = await call('file-hash', { inputs: [file('hello.txt', 'hello\n')], expected: '5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03' });
  assert.equal(ok.note, undefined);
});

test('cipher-identifier almost never ranks a statistical guess above Base64 for random bytes', async () => {
  let above = 0;
  for (let i = 0; i < 200; i++) {
    const bytes = crypto.getRandomValues(new Uint8Array(16 + (i % 180)));
    const result = await call('cipher-identifier', { input: Buffer.from(bytes).toString('base64') });
    const candidates = (result.data as { candidates: { name: string; confidence: number }[] }).candidates;
    if (!candidates[0]?.name.startsWith('Base64')) above++;
  }
  assert.ok(above <= 2, `${above} of 200 random Base64 strings ranked something above Base64`);
});
