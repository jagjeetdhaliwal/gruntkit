// The CLI and MCP server download a pinned vendor file (LibreDWG, the SoundFont) once from
// gruntkit.com, check its size and SHA-256, and keep it in the cache folder.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { LIBREDWG_FILES, SOUNDFONT_FILE, vendorPath, type VendorFile } from '../src/engines/heavy/vendor.ts';
import { VENDOR_ORIGIN, vendorBytes, vendorCacheDir } from '../src/node/vendor-files.ts';

const content = new TextEncoder().encode('pinned content for the test');
const pinned = (served: string): VendorFile => ({
  set: 'test-set', version: '1.0.0', name: served.replace(/\.gz$/, ''), served, size: content.length, sha256: createHash('sha256').update(content).digest('hex'),
});

function withServer(body: (path: string) => Uint8Array | undefined) {
  const asked: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    asked.push(url);
    const bytes = body(new URL(url).pathname);
    return bytes ? new Response(bytes as BodyInit) : new Response('Not found', { status: 404 });
  }) as typeof fetch;
  const cache = mkdtempSync(join(tmpdir(), 'gruntkit-vendor-'));
  const before = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = cache;
  return { asked, done: () => { globalThis.fetch = original; process.env.XDG_CACHE_HOME = before; if (before === undefined) delete process.env.XDG_CACHE_HOME; rmSync(cache, { recursive: true, force: true }); } };
}

test('a gzipped vendor file is downloaded once, unpacked, checked and then read from the cache', async () => {
  const file = pinned('data.bin.gz');
  const server = withServer((path) => (path === vendorPath(file) ? gzipSync(content) : undefined));
  try {
    assert.deepEqual(await vendorBytes(file, 'the test file'), content);
    assert.deepEqual(server.asked, [`${VENDOR_ORIGIN}/vendor/test-set/1.0.0/data.bin.gz`]);
    assert.ok(existsSync(join(vendorCacheDir(file), 'data.bin.gz')));
    assert.deepEqual(await vendorBytes(file, 'the test file'), content);
    assert.equal(server.asked.length, 1, 'the cached copy is used');
  } finally { server.done(); }
});

test('a vendor file that does not match its pin is refused and not kept', async () => {
  const file = pinned('data.bin');
  const server = withServer(() => new TextEncoder().encode('something else entirely'));
  try {
    await assert.rejects(vendorBytes(file, 'the test file', []), /did not match its pinned size and SHA-256/);
    assert.equal(existsSync(join(vendorCacheDir(file), 'data.bin')), false);
  } finally { server.done(); }
});

test('a missing vendor file and GRUNTKIT_NO_DOWNLOAD both say what the tool needs', async () => {
  const file = pinned('data.bin');
  const server = withServer(() => undefined);
  try {
    await assert.rejects(vendorBytes(file, 'LibreDWG', []), /This tool needs LibreDWG, which could not be downloaded/);
    process.env.GRUNTKIT_NO_DOWNLOAD = '1';
    await assert.rejects(vendorBytes(file, 'LibreDWG', []), /GRUNTKIT_NO_DOWNLOAD is set/);
    assert.equal(server.asked.length, 1);
  } finally { delete process.env.GRUNTKIT_NO_DOWNLOAD; server.done(); }
});

test('the pinned files are named as web/worker.js serves them', () => {
  assert.deepEqual([...Object.values(LIBREDWG_FILES), SOUNDFONT_FILE].map(vendorPath), [
    '/vendor/libredwg/0.9.4/libredwg-web.js', '/vendor/libredwg/0.9.4/libredwg-web.wasm.gz', '/vendor/soundfont/2.305/FluidR3Mono_GM.sf3',
  ]);
});
