// The font subsetter's code point parser, the pinned vendor-file download used by otf-to-ttf and
// ip-geolocation-offline, and the DB-IP table readers on small tables built here.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'fflate';
import { getTool, runTool } from '../src/index.ts';
import { parseUnicodes } from '../src/engines/design/subset.ts';
import { fontToolsError } from '../src/engines/design/fonttools.ts';
import { blockFor, checkedBlock, countryOf, placeFromBlock, placeInBlock, putVarint, readCountryTable } from '../src/engines/developer/dbip.ts';
import { pinnedVendorFile, vendorCacheDir, VENDOR_ORIGIN, type PinnedFile } from '../src/node/vendor-files.ts';
import type { IpTables } from '../src/platform.ts';

test('parseUnicodes: points, ranges, wildcards and named sets', () => {
  assert.deepEqual([...parseUnicodes('U+0041, 42 0x43-0x44')], [0x41, 0x42, 0x43, 0x44]);
  assert.equal(parseUnicodes('U+00??').size, 256);
  assert.equal(parseUnicodes('ascii').size, 95);
  assert.ok(parseUnicodes('latin').has(0x20ac));
  assert.throws(() => parseUnicodes('U+0050-0040'), /runs backwards/);
  assert.throws(() => parseUnicodes('U+110000'), /beyond the last Unicode code point/);
  assert.throws(() => parseUnicodes('hello'), /not a code point or range/);
});

test('fontToolsError: markers and the last line of a traceback', () => {
  assert.match(fontToolsError('Traceback…\nValueError: GRUNTKIT:CFF2', 'v.otf').message, /variable font with CFF2/);
  assert.match(fontToolsError('Traceback (most recent call last):\n  File "x"\nfontTools.ttLib.TTLibError: Not a TrueType or OpenType font (bad sfntVersion)', 'x.otf').message, /could not convert x\.otf: Not a TrueType/);
});

function withServer(body: Uint8Array | undefined) {
  const asked: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => { asked.push(String(input)); return body ? new Response(body as BodyInit) : new Response('Not found', { status: 404 }); }) as typeof fetch;
  const cache = mkdtempSync(join(tmpdir(), 'gruntkit-vendor-'));
  const before = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = cache;
  return { asked, done: () => { globalThis.fetch = original; process.env.XDG_CACHE_HOME = before; if (before === undefined) delete process.env.XDG_CACHE_HOME; rmSync(cache, { recursive: true, force: true }); } };
}

const content = new TextEncoder().encode('pinned file body');
const pinned: PinnedFile = { set: 'demo', version: '1.0.0', name: 'demo.bin', size: content.length, sha256: createHash('sha256').update(content).digest('hex'), about: 'the demo table' };

test('a pinned vendor file is downloaded once, checked, and then read from the cache', async () => {
  const server = withServer(content);
  try {
    assert.deepEqual(await pinnedVendorFile(pinned, [vendorCacheDir('demo', '1.0.0')]), content);
    assert.deepEqual(server.asked, [`${VENDOR_ORIGIN}/vendor/demo/1.0.0/demo.bin`]);
    assert.ok(existsSync(join(vendorCacheDir('demo', '1.0.0'), 'demo.bin')));
    await pinnedVendorFile(pinned, [vendorCacheDir('demo', '1.0.0')]);
    assert.equal(server.asked.length, 1, 'the cached copy is used');
  } finally { server.done(); }
});

test('a vendor file that does not match its pin is refused and not kept; GRUNTKIT_NO_DOWNLOAD stops the download', async () => {
  const server = withServer(new TextEncoder().encode('something else entirely'));
  try {
    await assert.rejects(pinnedVendorFile(pinned, []), /did not match its pinned size and SHA-256/);
    assert.equal(existsSync(join(vendorCacheDir('demo', '1.0.0'), 'demo.bin')), false);
    process.env.GRUNTKIT_NO_DOWNLOAD = '1';
    await assert.rejects(pinnedVendorFile(pinned, []), /needs the demo table.*GRUNTKIT_NO_DOWNLOAD is set/);
    assert.equal(server.asked.length, 1);
  } finally { delete process.env.GRUNTKIT_NO_DOWNLOAD; server.done(); }
});

// A country table of three IPv4 ranges (0.0.0.0 ZZ, 1.0.0.0 AU, 2.0.0.0 FR) and two IPv6 ones (:: ZZ, 2000:: DE).
function countryTable(): Uint8Array {
  const out: number[] = [...'GKC1'].map((c) => c.charCodeAt(0));
  out.push(0, 4, ...'ZZAUFRDE'.split('').map((c) => c.charCodeAt(0)), 0, 0, 0, 3, 0, 0, 0, 2);
  for (const [delta, code] of [[0, 0], [0x01000000, 1], [0x01000000, 2]] as const) { putVarint(out, delta); out.push(code); }
  for (const [delta, code] of [[0n, 0], [0x2000n << 112n, 3]] as const) { putVarint(out, delta); out.push(code); }
  return gzipSync(Uint8Array.from(out));
}

test('the country table: last range starting at or below the address', () => {
  const table = readCountryTable(countryTable());
  assert.equal(countryOf(table, { v4: 0x00ffffff }), 'ZZ');
  assert.equal(countryOf(table, { v4: 0x01020304 }), 'AU');
  assert.equal(countryOf(table, { v4: 0xffffffff }), 'FR');
  assert.equal(countryOf(table, { v6: 0x2001n << 112n }), 'DE');
  assert.equal(countryOf(table, { v6: 1n }), 'ZZ');
});

test('city blocks: ranges, places and checksums', async () => {
  const body: number[] = [];
  for (const [delta, place] of [[0, 7], [256, 8], [1024, 9]] as const) { putVarint(body, delta); putVarint(body, place); }
  const block = Uint8Array.from(body);
  assert.equal(placeInBlock(block, 0x0a000000, 0x0a000000), 7);
  assert.equal(placeInBlock(block, 0x0a000000, 0x0a0001ff), 8);
  assert.equal(placeInBlock(block, 0x0a000000, 0x0a0fffff), 9);
  assert.equal(placeInBlock(block, 0x0a000000, 0x09ffffff), undefined);
  assert.deepEqual(blockFor([{ start: 10, offset: 0, length: 1, sha256: '' }, { start: 20, offset: 1, length: 1, sha256: '' }], 15)?.offset, 0);
  assert.deepEqual(placeFromBlock(new TextEncoder().encode('US\tCalifornia\tMountain View\t37.422\t-122.085\nAU\tQueensland\tBrisbane\t-27.47\t153.02'), 1), { country: 'AU', region: 'Queensland', city: 'Brisbane', latitude: -27.47, longitude: 153.02 });
  const packed = gzipSync(new TextEncoder().encode('hello'));
  const ref = { offset: 0, length: packed.length, sha256: createHash('sha256').update(packed).digest('hex') };
  assert.equal(new TextDecoder().decode(await checkedBlock(packed, ref)), 'hello');
  await assert.rejects(checkedBlock(packed, { ...ref, sha256: '0'.repeat(64) }), /did not match its checksum/);
});

test('ip-geolocation-offline reads only the country table and sends no address', async () => {
  const asked: string[] = [];
  const ipTables: IpTables = {
    file: async (name) => { asked.push(name); return countryTable(); },
    piece: async () => { throw new Error('no pieces in country mode'); },
  };
  const result = await runTool(getTool('ip-geolocation-offline')!, { input: '1.2.3.4\n[2001:db8::1]\n0.1.2.3' }, { ipTables });
  assert.deepEqual((result.data as { results: { ip: string; country: string }[] }).results.map((r) => `${r.ip} ${r.country}`), ['1.2.3.4 AU', '2001:db8::1 DE', '0.1.2.3 ZZ']);
  assert.deepEqual(asked, ['country.bin.gz']);
  await assert.rejects(runTool(getTool('ip-geolocation-offline')!, { input: '1.2.3' }, { ipTables }), /not an IPv4 address/);
});
