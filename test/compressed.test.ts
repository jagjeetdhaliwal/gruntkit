import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool, ToolError } from '../src/index.ts';
import { bunzip2 } from '../src/engines/archives/bzip2.ts';
import { decompressedName } from '../src/engines/archives/compressed.ts';
import { decompress, gunzipAll } from '../src/engines/archives/decompress.ts';
import { gzipSync } from 'fflate';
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

test('gunzip: every member of a multi-member file, checked against its trailers', () => {
  const one = gzipSync(new TextEncoder().encode('part one\n'));
  const two = gzipSync(new TextEncoder().encode('part two\n'));
  assert.equal(new TextDecoder().decode(gunzipAll(new Uint8Array([...one, ...two]), 'm.gz')), 'part one\npart two\n');
  const badCrc = new Uint8Array([...one, ...two]);
  badCrc[one.length - 8]! ^= 1;
  assert.throws(() => gunzipAll(badCrc, 'c.gz'), /CRC-32 checksum does not match the data \(member 1 of 2\)/);
  const badSize = one.slice();
  badSize[badSize.length - 1] = 0xff;
  assert.throws(() => gunzipAll(badSize, 's.gz'), /its stored length does not match/);
  assert.throws(() => gunzipAll(one.subarray(0, one.length - 3), 't.gz'), /truncated/);
  assert.throws(() => gunzipAll(gzipSync(new Uint8Array(100000)), 'z.gz', 50000), /unpacks to more than/);
});

test('decompress: the size limit applies to xz while it streams', async () => {
  // xz 5.4: 45 bytes, "The quick brown fox jumps over the lazy dog.\n"
  const xz = b64('/Td6WFoAAATm1rRGBMAxLSEBHAAAAAAAAAAAAGwr9QEBACxUaGUgcXVpY2sgYnJvd24gZm94IGp1bXBzIG92ZXIgdGhlIGxhenkgZG9nLgoAAAAA4yYLUgRZ0igAAU0tFtiOIB+2830BAAAAAARZWg==');
  assert.equal((await decompress(xz, 'f.xz', 'xz')).length, 45);
  await assert.rejects(decompress(xz, 'f.xz', 'xz', 10), /f\.xz unpacks to more than 10 B/);
});

test('7z-extract: XAR archives are read by the XAR reader, folders and checksums included', async () => {
  // bsdtar 3.7 --format xar of src/a.txt ("hello\n") and src/deep/b.txt ("deep one\n"): zlib data, SHA-1 checksums.
  const xar = b64('eGFyIQAcAAEAAAAAAAACiwAAAAAAAAkeAAAAAXic3ZZLc5swEIDv+RWM744e6EVGIbf+gvTSmyxWmNY2HiCpk19fIQPGDxzaY2c8w2q1rORvvtlBvxy2m+gdqrood88L8ogXEexsmRW7/Hnx/fXbUi1e0gd9MFX6EOmmtP4RaVuBafwby6bYQkoxFUtC/e+V0ifGn3Ci0XlJeGkN9lf9to3q5mMDz4t6bcii3Yl06VwNTYo16qKQrYvPtrlGIWhboL5HWLliA1GR+Wt3bXbGH1VXVqMQhVzzsYc0KyqwTVl9aBTWYafYlRmkTPI4JgnzxxwTYS+D98LCrkyJkFLSONZoSIWCbVuKJecabYe33oos5Zho1AbHTA1V+tPkeeGTbRyyud/25+V9VV6Vb/v09xpg47NhEfJ2Cu8PT6Ln6u9yp2x7KjN3ysypbKBKj1Q7rBnAfsT1DthLsmRM9mu0t9negDtB9wrvJN+5gOcSnot4xJh1jDvIq8fm0Iwpd5jb+jHhS8TxGeIZjHvIgrEx5FuUpzBfc54GPZv0bNSzWXsYpjFdHOkN7PJmnRKpURf2O93kidnZEBrmUHIaQyHZT8l+mpn9flPYMPLQYZl/FvsFGopNZdfFO2TL2zOQKGYkoUJga4T/Q2qlHBEEBFutYqUYxzgjMXgFrhqd7nNoKmObyTMMEThJgDlpaMyZJMwSpZQ3IDEu48qKeAXceS7XnXqS6IRSo9bJ48QYhYPY8dnwMJde39b6wmr6b4Pjwun/anCMXB5UZhcq9yZTfGHyUWRxJvLfePyVxlwmyknHrJFc8UxxDGAEEwQb4mScKacykCae1vhLix2XNIsT4QwkFAtBlRfZragFjJ2kkDBHKVdu2uKRxCdxh8jb2H7iaBQ+eP4AQnyVAGt68Nx3mgeFmq0GM0G7qG/uzZpieJzLSM3JyecCAAhLAh94nEtJTS1QyM9L5QIAEJIDC3ic3ZZLc5swEIDv+RWM744e6EVG');
  const listed = await call('7z-extract', { input: { name: 'd.xar', type: '', bytes: xar }, mode: 'list' });
  assert.deepEqual((listed.data as { entries: { path: string }[] }).entries.map((e) => e.path), ['src/', 'src/deep/', 'src/deep/b.txt', 'src/a.txt']);
  const out = await call('7z-extract', { input: { name: 'd.xar', type: '', bytes: xar }, filter: 'src/deep/*' });
  assert.equal(out.files?.length, 1);
  assert.equal(new TextDecoder().decode(out.files![0]!.bytes), 'deep one\n');
  const damaged = xar.slice();
  damaged[704]! ^= 0xff; // inside src/a.txt's zlib data (heap at 679, the file at heap offset 20)
  await assert.rejects(call('7z-extract', { input: { name: 'd.xar', type: '', bytes: damaged } }), ToolError);
  await assert.rejects(call('7z-extract', { input: { name: 'd.xar', type: '', bytes: xar.subarray(0, 100) } }), /truncated|damaged/);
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
