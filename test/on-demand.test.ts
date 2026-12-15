// Libraries fetched on first use: checked against their pinned hash, unpacked safely into the
// cache, and loaded from there. The registry is mocked; nothing here touches the network.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { fetchLibrary, librariesDir, ON_DEMAND, resolveOnDemand } from '../src/node/on-demand.ts';
import { UnsupportedError } from '../src/registry.ts';

/** A minimal ustar archive of the given files. */
function tar(files: Record<string, string>): Uint8Array {
  const blocks: Uint8Array[] = [];
  for (const [name, text] of Object.entries(files)) {
    const body = new TextEncoder().encode(text);
    const header = new Uint8Array(512);
    const put = (value: string, at: number) => header.set(new TextEncoder().encode(value), at);
    put(name, 0); put('0000644\0', 100); put('0000000\0', 108); put('0000000\0', 116);
    put(`${body.length.toString(8).padStart(11, '0')}\0`, 124); put('00000000000\0', 136);
    put('        ', 148); put('0', 156); put('ustar\0', 257); put('00', 263);
    put(`${header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148);
    blocks.push(header, body, new Uint8Array((512 - (body.length % 512)) % 512));
  }
  blocks.push(new Uint8Array(1024));
  const out = new Uint8Array(blocks.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of blocks) { out.set(b, at); at += b.length; }
  return out;
}

const pack = (files: Record<string, string>) => {
  const bytes = gzipSync(tar(files));
  return { bytes, integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}` };
};

const cache = mkdtempSync(join(tmpdir(), 'gruntkit-libs-'));
const savedCache = process.env.XDG_CACHE_HOME;
const savedFetch = globalThis.fetch;
process.env.XDG_CACHE_HOME = cache;
after(() => {
  rmSync(cache, { recursive: true, force: true });
  if (savedCache === undefined) delete process.env.XDG_CACHE_HOME; else process.env.XDG_CACHE_HOME = savedCache;
  globalThis.fetch = savedFetch;
  delete ON_DEMAND['gk-test-lib'];
  delete ON_DEMAND['gk-bad-lib'];
  delete ON_DEMAND['gk-evil-lib'];
});

let requests: string[] = [];
function serve(tarballs: Record<string, Uint8Array>): void {
  requests = [];
  globalThis.fetch = (async (url: string) => {
    requests.push(String(url));
    const name = Object.keys(tarballs).find((key) => String(url).endsWith(`/${key}`));
    return name ? new Response(tarballs[name] as BodyInit) : new Response('missing', { status: 404 });
  }) as typeof fetch;
}

const notInstalled = (): string => { throw new Error('not installed'); };
beforeEach(() => { delete process.env.GRUNTKIT_NO_DOWNLOAD; });

test('a library is downloaded once, checked, unpacked into the cache and loaded from there', async () => {
  const good = pack({ 'package/package.json': '{"name":"gk-test-lib","type":"module","exports":{".":"./index.js","./data.bin":"./data.bin"}}', 'package/index.js': 'export const answer = 42;\n', 'package/data.bin': 'bytes' });
  ON_DEMAND['gk-test-lib'] = { version: '1.0.0', integrity: good.integrity, about: 'testing' };
  serve({ 'gk-test-lib-1.0.0.tgz': good.bytes });
  const lines: string[] = [];
  await fetchLibrary('gk-test-lib', (line) => lines.push(line));
  assert.deepEqual(requests, ['https://registry.npmjs.org/gk-test-lib/-/gk-test-lib-1.0.0.tgz']);
  assert.match(lines.join('\n'), /Downloading gk-test-lib 1\.0\.0 for testing/);
  const found = await resolveOnDemand('gk-test-lib', notInstalled);
  assert.equal(((await found.load()) as { answer: number }).answer, 42);
  assert.ok((await resolveOnDemand('gk-test-lib/data.bin', notInstalled)).url.startsWith('file:'));
  // Already in the cache: no second download, even in a fresh lookup.
  serve({});
  await resolveOnDemand('gk-test-lib', notInstalled);
  assert.deepEqual(requests, []);
});

test('a copy installed beside Gruntkit is used without any download', async () => {
  serve({});
  const found = await resolveOnDemand('@imagemagick/magick-wasm', (s) => import.meta.resolve(s));
  assert.match(found.url, /node_modules\/@imagemagick\/magick-wasm\//);
  assert.deepEqual(requests, []);
});

test('a download that does not match its pinned hash is refused and nothing is kept', async () => {
  const real = pack({ 'package/index.js': 'export const x = 1;\n' });
  ON_DEMAND['gk-bad-lib'] = { version: '1.0.0', integrity: pack({ 'package/index.js': 'something else' }).integrity, about: 'testing' };
  serve({ 'gk-bad-lib-1.0.0.tgz': real.bytes });
  await assert.rejects(fetchLibrary('gk-bad-lib', () => {}), (error: unknown) => error instanceof UnsupportedError && /did not match its pinned hash/.test(error.message));
  assert.equal(existsSync(join(librariesDir(), 'node_modules', 'gk-bad-lib')), false);
});

test('a path that would leave the library folder is refused', async () => {
  const evil = pack({ 'package/../../escape.js': 'export {};\n' });
  ON_DEMAND['gk-evil-lib'] = { version: '1.0.0', integrity: evil.integrity, about: 'testing' };
  serve({ 'gk-evil-lib-1.0.0.tgz': evil.bytes });
  await assert.rejects(fetchLibrary('gk-evil-lib', () => {}), /unsafe path/);
  assert.equal(existsSync(join(librariesDir(), 'escape.js')), false);
  assert.equal(existsSync(join(librariesDir(), 'node_modules', 'gk-evil-lib')), false);
});

test('with GRUNTKIT_NO_DOWNLOAD set, a missing library is reported instead of downloaded', async () => {
  process.env.GRUNTKIT_NO_DOWNLOAD = '1';
  serve({});
  await assert.rejects(resolveOnDemand('@techstark/opencv-js', notInstalled), (error: unknown) => error instanceof UnsupportedError && /GRUNTKIT_NO_DOWNLOAD/.test(error.message) && /4\.12\.0-release\.1/.test(error.message));
  assert.deepEqual(requests, []);
});

test('a package Gruntkit does not fetch is reported as missing, not downloaded', async () => {
  serve({});
  await assert.rejects(resolveOnDemand('left-pad', notInstalled), /not installed/);
  assert.deepEqual(requests, []);
});
