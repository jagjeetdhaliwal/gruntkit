import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool, ToolError } from '../src/index.ts';
import { bunzip2 } from '../src/engines/archives/bzip2.ts';
import { decompressedName } from '../src/engines/archives/compressed.ts';
import { isUdfOnly } from '../src/engines/archives/libarchive.ts';
import { nodePlatform } from '../src/node/platform.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => runTool(getTool(id)!, args, await nodePlatform());
const b64 = (text: string) => Uint8Array.from(Buffer.from(text, 'base64'));

// bzip2 1.0.8, bzip2 -1, of ('abc' x 7 + 'z' x 9 + '\n') x 15000: 465,000 bytes in five blocks, with runs
// of nine z's for the first run-length coding and one stream checksum over all five blocks.
const FIVE_BLOCKS = b64('QlpoMTFBWSZTWT/WWJsAEdbBgAIQOAAAECAAcDABNVRnqYQo+EKPxCjSURLqqklMqpJTJREuCFHjFBWSZTWT/WWJsAEdbBgAIQOAAAECAAcDABNVRnqYQo+EKPxCjSURLqqklMqpJTJREuCFHjFBWSZTWT/WWJsAEdbBgAIQOAAAECAAcDABNVRnqYQo+EKPxCjSURLqqklMqpJTJREuCFHjFBWSZTWT/WWJsAEdbBgAIQOAAAECAAcDABNVRnqYQo+EKPxCjSURLqqklMqpJTJREuCFHjFBWSZTWe81olkAAN5BgAIQOAAAECAASClQyBSo0bSqcKp0qmiUMIiaRE+ShhVNF3JFOFCQbBc8aQ==');
const FOX = b64('QlpoOTFBWSZTWbM1tvIAAAVTgAAQQAEEAD////AgACMeJBoNGIbRtSFAAAAADgJDhSXt/m8yngx0tFnekYokFskasgHWN7/i7kinChIWZrbeQA==');

test('bunzip2: several blocks, runs, concatenated streams and trailing zeros', () => {
  const expected = ('abc'.repeat(7) + 'z'.repeat(9) + '\n').repeat(15000);
  assert.equal(new TextDecoder().decode(bunzip2(FIVE_BLOCKS, 'gen.bz2')), expected);
  const twice = new Uint8Array(FOX.length * 2 + 16);
  twice.set(FOX);
  twice.set(FOX, FOX.length);
  assert.equal(new TextDecoder().decode(bunzip2(twice, 'two.bz2')), 'The quick brown fox jumps over the lazy dog.\n'.repeat(2));
});

test('bunzip2: truncated, damaged and foreign data are refused', () => {
  assert.throws(() => bunzip2(FOX.subarray(0, 30), 'cut.bz2'), /cut\.bz2 is truncated/);
  const garbage = new Uint8Array([...FOX, 1, 2, 3]);
  assert.throws(() => bunzip2(garbage, 'g.bz2'), /not another bzip2 stream/);
  assert.throws(() => bunzip2(new TextEncoder().encode('hello'), 'h.txt'), /not bzip2 data/);
  assert.throws(() => bunzip2(FOX, 'big.bz2', 10), /more than/);
});

test('xz-bz2-extract: names, list mode and wrong inputs', async () => {
  assert.deepEqual(['a.txt.xz', 'b.tar.bz2', 'c.txz', 'd.tbz2', 'e.bz', 'f'].map(decompressedName), ['a.txt', 'b.tar', 'c.tar', 'd.tar', 'e', 'f.out']);
  const listed = await call('xz-bz2-extract', { input: { name: 'fox.txt.bz2', type: '', bytes: FOX }, mode: 'list' });
  assert.equal(listed.files, undefined);
  assert.deepEqual(listed.data, { compression: 'bzip2', name: 'fox.txt', size: 45, compressedSize: 82 });
  await assert.rejects(call('xz-bz2-extract', { input: { name: 'fox.txt.bz2', type: '', bytes: FOX }, filter: '*.txt' }), /filter does not apply/);
  await assert.rejects(call('xz-bz2-extract', { input: { name: 'a.gz', type: '', bytes: new Uint8Array([0x1f, 0x8b, 8, 0]) } }), ToolError);
});

test('isUdfOnly: UDF descriptors without an ISO 9660 one', () => {
  const image = (ids: string[]) => {
    const bytes = new Uint8Array(40 * 2048);
    ids.forEach((id, i) => bytes.set([0, ...new TextEncoder().encode(id), 1], (16 + i) * 2048));
    return bytes;
  };
  assert.equal(isUdfOnly(image(['BEA01', 'NSR02', 'TEA01'])), true);
  assert.equal(isUdfOnly(image(['CD001', 'BEA01', 'NSR02', 'TEA01'])), false);
  assert.equal(isUdfOnly(image([])), false);
});
