// The CLI and MCP server download a translation model file once, check it, and keep it in the cache.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { PAIRS } from '../src/engines/language/translate-models.ts';
import { MODELS_ORIGIN, modelFile, translateModelsCacheDir } from '../src/node/language.ts';

const vocab = PAIRS.enes!.find((file) => file.part === 'vocab')!;

function withServer(body: (name: string) => Uint8Array | undefined) {
  const asked: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    asked.push(url);
    const bytes = body(url.slice(url.lastIndexOf('/') + 1, -'.gz'.length));
    return bytes ? new Response(gzipSync(bytes)) : new Response('Not found', { status: 404 });
  }) as typeof fetch;
  const cache = mkdtempSync(join(tmpdir(), 'gruntkit-models-'));
  const before = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = cache;
  return { asked, done: () => { globalThis.fetch = original; process.env.XDG_CACHE_HOME = before; if (before === undefined) delete process.env.XDG_CACHE_HOME; rmSync(cache, { recursive: true, force: true }); } };
}

// A stand-in file with the right hash is not available, so the real one comes from vendor-build/ when present.
const real = join(import.meta.dirname, '..', 'vendor-build', 'translate-models', '0.3.3', `${vocab.name}.gz`);

test('a model file is downloaded once, checked, and then read from the cache', { skip: !existsSync(real) && 'needs vendor-build/translate-models (node scripts/fetch-translation-models.ts)' }, async () => {
  const { gunzipSync } = await import('node:zlib');
  const original = gunzipSync(readFileSync(real));
  const server = withServer((name) => (name === vocab.name ? original : undefined));
  try {
    const bytes = await modelFile(vocab.name, []);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), vocab.sha256);
    assert.deepEqual(server.asked, [`${MODELS_ORIGIN}/vendor/translate-models/0.3.3/${vocab.name}.gz`]);
    assert.ok(existsSync(join(translateModelsCacheDir(), `${vocab.name}.gz`)));
    await modelFile(vocab.name, [translateModelsCacheDir()]);
    assert.equal(server.asked.length, 1, 'the cached copy is used');
  } finally { server.done(); }
});

test('a file that does not match its pinned hash is refused and not kept', async () => {
  const server = withServer(() => new TextEncoder().encode('not a model'));
  try {
    await assert.rejects(modelFile(vocab.name, []), /did not match its pinned SHA-256/);
    assert.equal(existsSync(join(translateModelsCacheDir(), `${vocab.name}.gz`)), false);
    await assert.rejects(modelFile('model.xxyy.bin', []), /not one of the translation model files/);
  } finally { server.done(); }
});

test('GRUNTKIT_NO_DOWNLOAD stops the download', async () => {
  const server = withServer(() => undefined);
  process.env.GRUNTKIT_NO_DOWNLOAD = '1';
  try {
    await assert.rejects(modelFile(vocab.name, []), /GRUNTKIT_NO_DOWNLOAD is set/);
    assert.equal(server.asked.length, 0);
  } finally { delete process.env.GRUNTKIT_NO_DOWNLOAD; server.done(); }
});
