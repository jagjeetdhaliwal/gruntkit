import assert from 'node:assert/strict';
import { createCipheriv, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { unzipSync, zipSync, zlibSync } from 'fflate';
import { getTool, runTool, ToolError } from '../src/index.ts';
import type { FileData } from '../src/registry.ts';
import { nodePlatform } from '../src/node/platform.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => runTool(getTool(id)!, args, await nodePlatform());
const text = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).text;
const data = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).data as Record<string, any>;

const bytesOf = (content: string | number[] | Uint8Array): Uint8Array =>
  typeof content === 'string' ? new TextEncoder().encode(content) : Uint8Array.from(content);
const file = (name: string, content: string | number[] | Uint8Array, type = 'application/octet-stream'): FileData => ({ name, type, bytes: bytesOf(content) });
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

// ---------------------------------------------------------------- zip

test('zip-create: archive reads back with another reader, is deterministic, and keeps duplicate names apart', async () => {
  const inputs = [file('a.txt', 'alpha '.repeat(200)), file('b.bin', [0, 1, 2, 255]), file('a.txt', 'second')];
  const result = await call('zip-create', { inputs, name: 'bundle', folder: 'docs/' });
  const archive = result.files![0]!;
  assert.equal(archive.name, 'bundle.zip');
  assert.equal(archive.type, 'application/zip');
  const unpacked = unzipSync(archive.bytes);
  assert.deepEqual(Object.keys(unpacked), ['docs/a.txt', 'docs/b.bin', 'docs/a-2.txt']);
  assert.equal(new TextDecoder().decode(unpacked['docs/a.txt']), 'alpha '.repeat(200));
  assert.deepEqual([...unpacked['docs/b.bin']!], [0, 1, 2, 255]);
  assert.equal(new TextDecoder().decode(unpacked['docs/a-2.txt']), 'second');
  assert.ok(archive.bytes.length < 1200, 'repetitive text is deflated');
  assert.deepEqual((await call('zip-create', { inputs, name: 'bundle', folder: 'docs/' })).files![0]!.bytes, archive.bytes);
  const stored = (await call('zip-create', { inputs: [inputs[0]], level: 0 })).files![0]!;
  assert.equal(stored.name, 'archive.zip');
  assert.ok(stored.bytes.length > 1200);
  await assert.rejects(call('zip-create', { inputs, level: 10 }), ToolError);
  await assert.rejects(call('zip-create', { inputs, name: 'a/b.zip' }), ToolError);
  await assert.rejects(call('zip-create', { inputs, folder: '../up' }), ToolError);
});

test('zip-browser: lists entries with sizes, method and CRC-32', async () => {
  const mtime = new Date(2024, 1, 29, 13, 45, 10);
  const archive = file('t.zip', zipSync({ 'nine.txt': [bytesOf('123456789'), { level: 0, mtime }], 'dir/': [new Uint8Array(0), { mtime }], 'dir/big.txt': [bytesOf('z'.repeat(5000)), { level: 9, mtime }] }));
  const d = await data('zip-browser', { input: archive });
  assert.equal(d.files, 2);
  assert.equal(d.folders, 1);
  assert.equal(d.size, 5009);
  assert.deepEqual(d.entries[0], { path: 'nine.txt', directory: false, size: 9, compressedSize: 9, method: 'stored', modified: '2024-02-29 13:45:10', crc32: 'cbf43926', encrypted: false });
  assert.equal(d.entries[1].directory, true);
  assert.equal(d.entries[2].method, 'deflate');
  assert.ok(d.entries[2].compressedSize < 100);
  assert.match(await text('zip-browser', { input: archive }), /^t\.zip: 2 files, 1 folder, 5009 bytes \(4\.89 KiB\) uncompressed/);
  assert.deepEqual((await data('zip-browser', { input: archive, filter: 'dir/*' })).entries.map((entry: any) => entry.path), ['dir/', 'dir/big.txt']);
  assert.deepEqual((await data('zip-browser', { input: archive, filter: '*.txt' })).entries.map((entry: any) => entry.path), ['nine.txt', 'dir/big.txt']);
  assert.deepEqual((await data('zip-browser', { input: archive, filter: '????.txt' })).entries.map((entry: any) => entry.path), ['nine.txt']);
  await assert.rejects(call('zip-browser', { input: file('x.zip', 'not a zip at all, just text') }), /not a ZIP archive/);
  await assert.rejects(call('zip-browser', { input: archive, filter: '*.png' }), /No entry matches/);
});

test('zip-extract: returns verified files, flattens paths, filters, and refuses damaged or encrypted entries', async () => {
  const zipped = zipSync({ 'a.txt': [bytesOf('stored text'), { level: 0 }], 'x/a.txt': bytesOf('deflated '.repeat(50)), 'x/y/c.bin': Uint8Array.from([9, 8, 7]) });
  const archive = file('t.zip', zipped);
  const result = await call('zip-extract', { input: archive });
  assert.deepEqual(result.files!.map((item) => item.name), ['a.txt', 'x_a.txt', 'c.bin']);
  assert.equal(new TextDecoder().decode(result.files![0]!.bytes), 'stored text');
  assert.equal(new TextDecoder().decode(result.files![1]!.bytes), 'deflated '.repeat(50));
  assert.deepEqual([...result.files![2]!.bytes], [9, 8, 7]);
  assert.deepEqual((result.data as any).files[1], { path: 'x/a.txt', name: 'x_a.txt', size: 450 });

  const filtered = await call('zip-extract', { input: archive, filter: 'x/y/*' });
  assert.deepEqual(filtered.files!.map((item) => item.name), ['c.bin']);

  // Data placed in front of the archive shifts every offset; the entries must still be found.
  const prefixed = new Uint8Array(zipped.length + 100);
  prefixed.set(zipped, 100);
  assert.equal(new TextDecoder().decode((await call('zip-extract', { input: file('sfx.zip', prefixed), filter: 'a.txt' })).files![0]!.bytes), 'stored text');

  // Change one byte of the stored entry's content: the CRC-32 no longer matches.
  const damaged = zipped.slice();
  damaged[30 + 'a.txt'.length] = damaged[30 + 'a.txt'.length]! ^ 0xff;
  await assert.rejects(call('zip-extract', { input: file('bad.zip', damaged) }), /integrity check/);

  // Set the "encrypted" flag (bit 0 of the general-purpose flags) in the first central directory record.
  const locked = zipped.slice();
  const view = new DataView(locked.buffer);
  let central = 0;
  while (view.getUint32(central, true) !== 0x02014b50) central++;
  view.setUint16(central + 8, view.getUint16(central + 8, true) | 1, true);
  await assert.rejects(call('zip-extract', { input: file('locked.zip', locked) }), /password-protected/);
  assert.equal((await data('zip-browser', { input: file('locked.zip', locked) })).entries[0].encrypted, true);

  await assert.rejects(call('zip-extract', { input: file('trunc.zip', zipped.subarray(0, zipped.length - 30)) }), ToolError);
});

// ---------------------------------------------------------------- inspect / detect

const typeOf = async (content: string | number[] | Uint8Array, name = 'sample') => (await data('file-type-detector', { inputs: [file(name, content)] })).files[0];

test('file-type-detector: recognises signatures and says "unknown" otherwise', async () => {
  const pad = (head: number[], length: number) => Object.assign(new Uint8Array(length), head);
  const cases: [number[] | string | Uint8Array, string, string][] = [
    [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0], 'PNG image', 'image/png'],
    [[0xff, 0xd8, 0xff, 0xe0, 0, 16], 'JPEG image', 'image/jpeg'],
    ['GIF89a\x01\x00\x01\x00', 'GIF image', 'image/gif'],
    ['RIFF\x00\x00\x00\x00WEBPVP8 ', 'WebP image', 'image/webp'],
    ['RIFF\x00\x00\x00\x00WAVEfmt ', 'WAV audio', 'audio/wav'],
    ['%PDF-1.7\n', 'PDF document', 'application/pdf'],
    [[0x1f, 0x8b, 0x08, 0x00], 'gzip compressed data', 'application/gzip'],
    [[0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4], '7-Zip archive', 'application/x-7z-compressed'],
    [[0x7f, 0x45, 0x4c, 0x46, 2, 1, 1], 'ELF executable or library', 'application/x-elf'],
    [[0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0], 'WebAssembly module', 'application/wasm'],
    ['SQLite format 3\0', 'SQLite database', 'application/vnd.sqlite3'],
    ['\0\0\0\x20ftypavif\0\0\0\0', 'AVIF image', 'image/avif'],
    ['\0\0\0\x20ftypisom\0\0\0\0', 'MPEG-4 video', 'video/mp4'],
    [[0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 61], 'Java class file', 'application/java-vm'],
    [[0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 2], 'Mach-O universal binary', 'application/x-mach-binary'],
    [[0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d], 'WebM video', 'video/webm'],
    [pad([...bytesOf('x'.repeat(257)), ...bytesOf('ustar')], 512), 'tar archive', 'application/x-tar'],
    ['wOF2\0\x01\0\0', 'WOFF2 font', 'font/woff2'],
    ['<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'SVG image', 'image/svg+xml'],
    ['<?xml version="1.0"?>\n<note/>', 'XML document', 'application/xml'],
    ['<!DOCTYPE html><html></html>', 'HTML document', 'text/html'],
    ['{"a": [1, 2, 3]}\n', 'JSON document', 'application/json'],
    ['{not json', 'Plain text', 'text/plain'],
    ['just some words\n', 'Plain text', 'text/plain'],
  ];
  for (const [content, label, mime] of cases) {
    const detected = await typeOf(content);
    assert.equal(detected.type, label);
    assert.equal(detected.mime, mime);
  }
  const unknown = await typeOf([0x00, 0x01, 0x02, 0x03, 0xfe, 0xff, 0x00, 0x10]);
  assert.equal(unknown.type, 'unknown');
  assert.equal(unknown.mime, null);
  assert.equal(unknown.extensionMatches, null);
  assert.equal((await typeOf([])).type, 'empty file');
  // Two bytes of "BM" or "MZ" alone are not enough to call a file a bitmap or an executable.
  assert.equal((await typeOf('BMW owners club newsletter')).type, 'Plain text');
  assert.equal((await typeOf([0x4d, 0x5a, 0x00, 0x01])).type, 'unknown');
});

test('file-type-detector: extension agreement and ZIP-based formats', async () => {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  assert.equal((await typeOf(png, 'photo.PNG')).extensionMatches, true);
  assert.equal((await typeOf(png, 'photo.jpg')).extensionMatches, false);
  assert.equal((await typeOf(png, 'photo')).extensionMatches, null);
  assert.equal((await typeOf('hello', 'notes.md')).extensionMatches, null);
  assert.match(await text('file-type-detector', { inputs: [file('photo.jpg', png)] }), /type: PNG image\nmime: image\/png\nusual extensions: \.png\nextension matches content: no \(named \.jpg\)$/);

  const docx = zipSync({ '[Content_Types].xml': bytesOf('<Types/>'), 'word/document.xml': bytesOf('<w/>') });
  assert.equal((await typeOf(docx, 'report.docx')).type, 'Word document (OOXML)');
  assert.equal((await typeOf(docx, 'report.docx')).extensionMatches, true);
  const xlsx = zipSync({ '[Content_Types].xml': bytesOf('<Types/>'), 'xl/workbook.xml': bytesOf('<w/>') });
  assert.equal((await typeOf(xlsx)).extensions[0], 'xlsx');
  const epub = zipSync({ mimetype: [bytesOf('application/epub+zip'), { level: 0 }], 'content.opf': bytesOf('<p/>') });
  assert.equal((await typeOf(epub)).mime, 'application/epub+zip');
  assert.equal((await typeOf(zipSync({ 'a.txt': bytesOf('a') }))).type, 'ZIP archive');
});

test('file-inspector: text details, entropy, checksum and image size', async () => {
  const crlf = (await data('file-inspector', { inputs: [file('a.txt', 'one\r\ntwo\r\nthree')] })).files[0];
  assert.equal(crlf.content, 'text');
  assert.equal(crlf.encoding, 'ASCII');
  assert.equal(crlf.lines, 3);
  assert.equal(crlf.lineEndings, 'CRLF');
  assert.equal(crlf.sha256, sha256(bytesOf('one\r\ntwo\r\nthree')));
  assert.equal(crlf.firstBytes, '6f6e650d0a74776f0d0a7468726565');

  const mixed = (await data('file-inspector', { inputs: [file('b.txt', 'café\nx\r\n')] })).files[0];
  assert.equal(mixed.encoding, 'UTF-8');
  assert.equal(mixed.lines, 2);
  assert.equal(mixed.lineEndings, 'mixed (CRLF, LF)');
  assert.equal((await data('file-inspector', { inputs: [file('c.txt', [0xef, 0xbb, 0xbf, 0x68, 0x69])] })).files[0].encoding, 'UTF-8 with BOM');
  assert.equal((await data('file-inspector', { inputs: [file('d.txt', [0xff, 0xfe, 0x68, 0x00, 0x69, 0x00])] })).files[0].encoding, 'UTF-16LE');
  // 0xE9 alone is Latin-1, not valid UTF-8: text in a legacy code page (older Notepad, Excel CSV), read as Windows-1252.
  const latin = (await data('file-inspector', { inputs: [file('e.txt', [0x63, 0x61, 0x66, 0xe9])] })).files[0];
  assert.equal(latin.content, 'text');
  assert.equal(latin.encoding, 'Windows-1252 / Latin-1 (guessed)');
  // A control byte other than tab, CR, LF, form feed or escape still means binary.
  assert.equal((await data('file-inspector', { inputs: [file('f.bin', [0x63, 0x01, 0xe9])] })).files[0].content, 'binary');

  const entropyOf = async (content: number[] | string) => (await data('file-inspector', { inputs: [file('x', content)] })).files[0].entropy;
  assert.equal(await entropyOf(Array.from({ length: 256 }, (_, i) => i)), 8);
  assert.equal(await entropyOf('aaaaaaaa'), 0);
  assert.equal(await entropyOf('aabb'), 1);
  assert.equal(await entropyOf('abcd'), 2);

  const { graphics } = await nodePlatform();
  if (graphics) {
    const png = await graphics.encode(graphics.create(37, 21), 'png');
    const report = (await data('file-inspector', { inputs: [file('p.png', png)] })).files[0];
    assert.deepEqual([report.type, report.width, report.height], ['PNG image', 37, 21]);
    const jpeg = await graphics.encode(graphics.create(40, 24), 'jpeg');
    const jpegReport = (await data('file-inspector', { inputs: [file('p.jpg', jpeg)] })).files[0];
    assert.deepEqual([jpegReport.type, jpegReport.width, jpegReport.height], ['JPEG image', 40, 24]);
    const webp = await graphics.encode(graphics.create(19, 33), 'webp');
    const webpReport = (await data('file-inspector', { inputs: [file('p.webp', webp)] })).files[0];
    assert.deepEqual([webpReport.type, webpReport.width, webpReport.height], ['WebP image', 19, 33]);
  }
  const gif = (await data('file-inspector', { inputs: [file('g.gif', [...bytesOf('GIF89a'), 0x40, 0x01, 0xf0, 0x00, 0, 0, 0])] })).files[0];
  assert.deepEqual([gif.width, gif.height], [320, 240]);
  await assert.rejects(call('file-inspector', {}), ToolError);
});

// ---------------------------------------------------------------- sizes

test('file-size-analyzer and folder-inspector: ranking, shares and statistics', async () => {
  const inputs = [file('small.txt', 'x'.repeat(100)), file('big.BIN', new Uint8Array(3000)), file('mid.txt', 'x'.repeat(900)), file('README', 'x'.repeat(1000))];
  const d = await data('file-size-analyzer', { inputs });
  assert.equal(d.totalSize, 5000);
  assert.equal(d.meanSize, 1250);
  assert.equal(d.medianSize, 950);
  assert.deepEqual(d.largest, { name: 'big.BIN', size: 3000 });
  assert.deepEqual(d.smallest, { name: 'small.txt', size: 100 });
  assert.deepEqual(d.list.map((item: any) => [item.name, item.size, item.share]), [['big.BIN', 3000, 0.6], ['README', 1000, 0.2], ['mid.txt', 900, 0.18], ['small.txt', 100, 0.02]]);
  const lines = (await text('file-size-analyzer', { inputs })).split('\n');
  assert.equal(lines[0], '4 files, 5000 bytes (4.88 KiB) in total');
  assert.equal(lines[4], ' 3000  2.93 KiB  60.0%  big.BIN');

  const types = await data('folder-inspector', { inputs });
  assert.deepEqual(types.types, [
    { extension: 'bin', files: 1, size: 3000, share: 0.6 },
    { extension: 'txt', files: 2, size: 1000, share: 0.2 },
    { extension: '', files: 1, size: 1000, share: 0.2 },
  ]);
  assert.match(await text('folder-inspector', { inputs }), /\n 1000 {4}1000 B {2}20\.0% {6}1 {2}\(no extension\)$/);
  assert.equal((await data('file-size-analyzer', { inputs: [file('empty', '')] })).totalSize, 0);
});

// ---------------------------------------------------------------- rename

test('batch-rename: pattern, replace and case modes return the same bytes under new names', async () => {
  const inputs = [file('IMG_0001.JPG', [1]), file('IMG_0002.JPG', [2]), file('My Holiday Photo.png', [3])];
  const names = async (args: Record<string, unknown>) => (await call('batch-rename', { inputs, ...args })).files!.map((item) => item.name);

  assert.deepEqual(await names({ mode: 'pattern', pattern: 'trip-{n:3}' }), ['trip-001.JPG', 'trip-002.JPG', 'trip-003.png']);
  assert.deepEqual(await names({ mode: 'pattern', pattern: '{n}_{name}', start: 10, step: 5, extension: 'lower' }), ['10_IMG_0001.jpg', '15_IMG_0002.jpg', '20_My Holiday Photo.png']);
  assert.deepEqual(await names({ mode: 'pattern' }), ['IMG_0001-1.JPG', 'IMG_0002-2.JPG', 'My Holiday Photo-3.png']);
  assert.deepEqual(await names({ mode: 'replace', find: 'IMG_', replace: 'photo-' }), ['photo-0001.JPG', 'photo-0002.JPG', 'My Holiday Photo.png']);
  assert.deepEqual(await names({ mode: 'replace', find: 'o', replace: '$&$1' }), ['IMG_0001.JPG', 'IMG_0002.JPG', 'My H$&$1liday Ph$&$1t$&$1.png']);
  assert.deepEqual(await names({ mode: 'replace', find: '^IMG_0*(\\d+)$', replace: 'shot $1', regex: true }), ['shot 1.JPG', 'shot 2.JPG', 'My Holiday Photo.png']);
  assert.deepEqual(await names({ mode: 'replace', find: 'img', replace: 'pic', ignoreCase: true }), ['pic_0001.JPG', 'pic_0002.JPG', 'My Holiday Photo.png']);
  assert.deepEqual(await names({ mode: 'case', case: 'kebab' }), ['img-0001.JPG', 'img-0002.JPG', 'my-holiday-photo.png']);
  assert.deepEqual(await names({ mode: 'case', case: 'snake', extension: 'lower' }), ['img_0001.jpg', 'img_0002.jpg', 'my_holiday_photo.png']);
  assert.deepEqual(await names({ mode: 'case', case: 'camel' }), ['img0001.JPG', 'img0002.JPG', 'myHolidayPhoto.png']);
  assert.deepEqual(await names({ mode: 'case', case: 'pascal' }), ['Img0001.JPG', 'Img0002.JPG', 'MyHolidayPhoto.png']);
  assert.deepEqual(await names({ mode: 'case', case: 'upper' }), ['IMG_0001.JPG', 'IMG_0002.JPG', 'MY HOLIDAY PHOTO.png']);
  assert.deepEqual(await names({ mode: 'case', case: 'title' }), ['Img_0001.JPG', 'Img_0002.JPG', 'My Holiday Photo.png']);

  const result = await call('batch-rename', { inputs, mode: 'case', case: 'lower' });
  assert.deepEqual(result.files!.map((item) => [...item.bytes]), [[1], [2], [3]]);
  assert.deepEqual((result.data as any).files[2], { from: 'My Holiday Photo.png', to: 'my holiday photo.png' });
  assert.equal(result.text.split('\n')[1], 'IMG_0001.JPG -> img_0001.JPG');

  const camel = await call('batch-rename', { inputs: [file('someFileName2Go.txt', 'x')], mode: 'case', case: 'kebab' });
  assert.equal(camel.files![0]!.name, 'some-file-name2-go.txt');

  await assert.rejects(call('batch-rename', { inputs, mode: 'pattern', pattern: 'same' }), /would both become "same\.JPG"/);
  await assert.rejects(call('batch-rename', { inputs, mode: 'pattern', pattern: '{date}-{n}' }), /Unknown placeholder \{date\}/);
  await assert.rejects(call('batch-rename', { inputs, mode: 'pattern', pattern: 'a/{n}' }), /slash/);
  await assert.rejects(call('batch-rename', { inputs, mode: 'replace' }), /find must not be empty/);
  await assert.rejects(call('batch-rename', { inputs, mode: 'replace', find: '(', regex: true }), /not a valid regular expression/);
  await assert.rejects(call('batch-rename', { inputs: [file('---.txt', 'x')], mode: 'case', case: 'kebab' }), /empty name/);
  await assert.rejects(call('batch-rename', { inputs, mode: 'pattern', start: 1.5 }), ToolError);
});

// ---------------------------------------------------------------- compare / duplicates

test('file-compare: identical files, differing bytes and differing lengths', async () => {
  const same = await data('file-compare', { inputs: [file('a', 'hello world'), file('b', 'hello world')] });
  assert.equal(same.identical, true);
  assert.equal(same.firstDifference, null);
  assert.equal(same.a.sha256, sha256(bytesOf('hello world')));

  const differs = await data('file-compare', { inputs: [file('a', 'hello world'), file('b', 'hellO worlD')] });
  assert.equal(differs.identical, false);
  assert.equal(differs.firstDifference, 4);
  assert.equal(differs.differingBytes, 2);
  assert.deepEqual(differs.differences, [{ offset: 4, a: '6f', b: '4f' }, { offset: 10, a: '64', b: '44' }]);

  const longer = await data('file-compare', { inputs: [file('a', 'hello'), file('b', 'hello world')] });
  assert.deepEqual([longer.identical, longer.firstDifference, longer.differingBytes, longer.sizeDifference], [false, 5, 0, 6]);
  assert.match(await text('file-compare', { inputs: [file('a', 'hello'), file('b', 'hello world')] }), /first difference at offset 5 \(0x00000005\)\n.*\nB is 6 bytes longer than A$/);
  assert.equal((await data('file-compare', { inputs: [file('a', 'abcdef'), file('b', 'ABCDEF')], maxDifferences: 2 })).differences.length, 2);
  assert.equal((await data('file-compare', { inputs: [file('a', ''), file('b', '')] })).identical, true);

  await assert.rejects(call('file-compare', { inputs: [file('a', 'x')] }), /exactly two files/);
  await assert.rejects(call('file-compare', { inputs: [file('a', 'x'), file('b', 'x'), file('c', 'x')] }), /exactly two files/);
});

test('duplicate-files: groups identical content whatever the names', async () => {
  const inputs = [file('a.txt', 'same content'), file('b.txt', 'different!!!'), file('copy of a.txt', 'same content'), file('c.bin', 'xy'), file('d.bin', 'xy'), file('e.bin', 'xy'), file('f', 'unique')];
  const d = await data('duplicate-files', { inputs });
  assert.equal(d.duplicateGroups, 2);
  assert.equal(d.redundantFiles, 3);
  assert.equal(d.reclaimableBytes, 12 + 2 * 2);
  assert.deepEqual(d.groups[0], { sha256: sha256(bytesOf('same content')), size: 12, names: ['a.txt', 'copy of a.txt'] });
  assert.deepEqual(d.groups[1].names, ['c.bin', 'd.bin', 'e.bin']);
  assert.match(await text('duplicate-files', { inputs }), /^2 groups of identical files among 7; 3 redundant copies, 16 bytes reclaimable/);
  assert.equal(await text('duplicate-files', { inputs: [file('a', 'one'), file('b', 'two')] }), 'No duplicates: all 2 files have different content.');
  await assert.rejects(call('duplicate-files', { inputs: [file('a', 'one')] }), /at least two/);
});

// ---------------------------------------------------------------- hex dump

test('hex-dump: xxd layout, offsets and partial lines', async () => {
  // Expected text is the output of `xxd` for these bytes.
  const input = file('a.bin', [...bytesOf('Hello world, this is xxd!\n'), 0x00, 0xff]);
  assert.equal(await text('hex-dump', { input }), '00000000: 4865 6c6c 6f20 776f 726c 642c 2074 6869  Hello world, thi\n00000010: 7320 6973 2078 7864 210a 00ff            s is xxd!...');
  assert.equal(await text('hex-dump', { input, offset: 3, length: 11, columns: 5 }), '00000003: 6c6f 2077 6f  lo wo\n00000008: 726c 642c 20  rld, \n0000000d: 74            t');
  assert.equal(await text('hex-dump', { input, offset: -2 }), '0000001a: 00ff                                     ..');
  const d = await data('hex-dump', { input, offset: 26, length: 100 });
  assert.deepEqual([d.offset, d.length, d.hex, d.fileSize], [26, 2, '00ff', 28]);
  assert.match(await text('hex-dump', { input, offset: 28 }), /no bytes at offset 28/);
  await assert.rejects(call('hex-dump', { input, offset: 29 }), /outside the file/);
  await assert.rejects(call('hex-dump', { input, offset: -29 }), /outside the file/);
  await assert.rejects(call('hex-dump', { input, length: 0 }), ToolError);
  await assert.rejects(call('hex-dump', { input, columns: 65 }), ToolError);
});

// ---------------------------------------------------------------- hash

test('file-hash: published test vectors and verification', async () => {
  const abc = file('abc.txt', 'abc');
  assert.equal(await text('file-hash', { inputs: [abc] }), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  abc.txt');
  assert.equal(await text('file-hash', { inputs: [abc], algorithm: 'MD5' }), '900150983cd24fb0d6963f7d28e17f72  abc.txt');
  assert.equal(await text('file-hash', { inputs: [abc], algorithm: 'SHA-1' }), 'a9993e364706816aba3e25717850c26c9cd0d89d  abc.txt');
  assert.equal(await text('file-hash', { inputs: [file('check', '123456789')], algorithm: 'CRC-32' }), 'cbf43926  check');
  const empty = (await data('file-hash', { inputs: [file('empty', '')], algorithm: 'all' })).files[0].hashes;
  assert.equal(empty['MD5'], 'd41d8cd98f00b204e9800998ecf8427e');
  assert.equal(empty['SHA-1'], 'da39a3ee5e6b4b0d3255bfef95601890afd80709');
  assert.equal(empty['SHA-256'], 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(empty['CRC-32'], '00000000');
  const big = new Uint8Array(100_000).map((_, i) => (i * 31) & 0xff);
  const all = (await data('file-hash', { inputs: [file('big', big)], algorithm: 'all' })).files[0].hashes;
  for (const [name, node] of [['MD5', 'md5'], ['SHA-1', 'sha1'], ['SHA-256', 'sha256'], ['SHA-384', 'sha384'], ['SHA-512', 'sha512']] as const) {
    assert.equal(all[name], createHash(node).update(big).digest('hex'));
  }

  const verified = await call('file-hash', { inputs: [abc, file('other', 'abd')], expected: ' BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD ' });
  assert.match(verified.text, /abc\.txt {2}OK\n.*other {2}MISMATCH\nba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad {2}expected$/);
  assert.match(verified.note ?? '', /^MISMATCH: 1 of 2 files do NOT match/);
  assert.equal((verified.data as any).allMatch, false);
  assert.equal((verified.data as any).files[0].matches, true);
  await assert.rejects(call('file-hash', { inputs: [abc], expected: 'abc123' }), /64 hex digits/);
  await assert.rejects(call('file-hash', { inputs: [abc], algorithm: 'all', expected: '900150983cd24fb0d6963f7d28e17f72' }), ToolError);
});

// ---------------------------------------------------------------- image to base64

test('image-to-base64: data URI with the MIME type taken from the content', async () => {
  const gifBytes = bytesOf('GIF89a\x01\x00\x01\x00\x00\x00\x00');
  const base64 = Buffer.from(gifBytes).toString('base64');
  assert.equal(base64, 'R0lGODlhAQABAAAAAA==');
  // Named .png, but the bytes are a GIF.
  const input = file('pixel.png', gifBytes, 'image/png');
  assert.equal(await text('image-to-base64', { input }), `data:image/gif;base64,${base64}`);
  assert.equal(await text('image-to-base64', { input, format: 'base64' }), base64);
  assert.equal(await text('image-to-base64', { input, format: 'css' }), `background-image: url("data:image/gif;base64,${base64}");`);
  assert.equal(await text('image-to-base64', { input, format: 'html', alt: 'a "dot" <1>' }), `<img src="data:image/gif;base64,${base64}" alt="a &quot;dot&quot; &lt;1&gt;">`);
  assert.equal(await text('image-to-base64', { input, format: 'markdown', alt: 'dot [1]' }), `![dot \\[1\\]](data:image/gif;base64,${base64})`);
  const d = await data('image-to-base64', { input });
  assert.deepEqual([d.mime, d.bytes, d.base64Length], ['image/gif', 13, 20]);

  const large = new Uint8Array(200_000).map((_, i) => i & 0xff);
  large.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(await text('image-to-base64', { input: file('big.png', large), format: 'base64' }), Buffer.from(large).toString('base64'));
  assert.match(await text('image-to-base64', { input: file('i.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>') }), /^data:image\/svg\+xml;base64,PHN2Zy/);
  await assert.rejects(call('image-to-base64', { input: file('doc.png', '%PDF-1.4', 'image/png') }), /not a recognised image/);
  await assert.rejects(call('image-to-base64', { input: file('empty.png', '', 'image/png') }), /empty/);
});

// ---------------------------------------------------------------- encryption

test('encrypt-file / decrypt-file: round trip, documented container and failure modes', async () => {
  const original = new Uint8Array(5000).map((_, i) => (i * 7 + 3) & 0xff);
  const encrypted = await call('encrypt-file', { input: file('report.pdf', original), password: 'correct horse' });
  const sealed = encrypted.files![0]!;
  assert.equal(sealed.name, 'report.pdf.gkenc');
  assert.equal(sealed.bytes.length, 40 + 5000 + 16);
  assert.equal(new TextDecoder().decode(sealed.bytes.subarray(0, 8)), 'GKENCF1\0');
  assert.equal(new DataView(sealed.bytes.buffer, sealed.bytes.byteOffset).getUint32(8), 600_000);
  assert.equal((await typeOf(sealed.bytes, sealed.name)).type, 'Gruntkit encrypted file');
  const again = (await call('encrypt-file', { input: file('report.pdf', original), password: 'correct horse' })).files![0]!;
  assert.notDeepEqual(again.bytes, sealed.bytes, 'salt and nonce are random');

  const decrypted = await call('decrypt-file', { input: sealed, password: 'correct horse' });
  assert.equal(decrypted.files![0]!.name, 'report.pdf');
  assert.deepEqual(decrypted.files![0]!.bytes, original);
  assert.equal((await call('decrypt-file', { input: { ...sealed, name: 'blob' }, password: 'correct horse' })).files![0]!.name, 'blob.decrypted');

  await assert.rejects(call('decrypt-file', { input: sealed, password: 'wrong' }), /password is wrong/);
  for (const position of [9, 20, 35, 100, sealed.bytes.length - 1]) {
    const tampered = sealed.bytes.slice();
    tampered[position] = tampered[position]! ^ 1;
    await assert.rejects(call('decrypt-file', { input: { ...sealed, bytes: tampered }, password: 'correct horse' }), ToolError);
  }
  await assert.rejects(call('decrypt-file', { input: file('plain.txt', 'x'.repeat(100)), password: 'p' }), /not a file made by encrypt-file/);
  await assert.rejects(call('encrypt-file', { input: file('a', 'x'), password: '' }), /must not be empty/);
});

test('decrypt-file: opens a container built independently from the documented layout', async () => {
  const [password, plain, iterations] = ['pässword', bytesOf('independent vector ✓'), 1000];
  const [salt, nonce] = [randomBytes(16), randomBytes(12)];
  const prefix = Buffer.concat([Buffer.from('GKENCF1\0', 'latin1'), Buffer.alloc(4)]);
  prefix.writeUInt32BE(iterations, 8);
  const cipher = createCipheriv('aes-256-gcm', pbkdf2Sync(Buffer.from(password, 'utf8'), salt, iterations, 32, 'sha256'), nonce);
  cipher.setAAD(prefix);
  const container = Buffer.concat([prefix, salt, nonce, cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  const result = await call('decrypt-file', { input: file('vector.txt.gkenc', new Uint8Array(container)), password });
  assert.equal(result.files![0]!.name, 'vector.txt');
  assert.equal(new TextDecoder().decode(result.files![0]!.bytes), 'independent vector ✓');
});

// ---------------------------------------------------------------- fonts

/** Assemble an sfnt font from raw tables (checksums left at zero; the inspector does not use them). */
function buildFont(tables: Record<string, Uint8Array>): Uint8Array {
  const tags = Object.keys(tables).sort();
  let offset = 12 + tags.length * 16;
  const out = new Uint8Array(offset + tags.reduce((sum, tag) => sum + ((tables[tag]!.length + 3) & ~3), 0));
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, tags.length);
  tags.forEach((tag, i) => {
    const table = tables[tag]!;
    out.set(bytesOf(tag), 12 + i * 16);
    view.setUint32(12 + i * 16 + 8, offset);
    view.setUint32(12 + i * 16 + 12, table.length);
    out.set(table, offset);
    offset += (table.length + 3) & ~3;
  });
  return out;
}

function sampleTables(): Record<string, Uint8Array> {
  const make = (length: number, fill: (view: DataView) => void) => {
    const bytes = new Uint8Array(length);
    fill(new DataView(bytes.buffer));
    return bytes;
  };
  const head = make(54, (v) => {
    v.setUint32(0, 0x00010000);
    v.setUint32(4, 0x00028000); // revision 2.5
    v.setUint32(12, 0x5f0f3cf5);
    v.setUint16(18, 1000);
    v.setBigInt64(20, 2_082_844_800n + 86_400n); // 1970-01-02
    v.setBigInt64(28, 2_082_844_800n + 1_700_000_000n); // 2023-11-14T22:13:20Z
    v.setInt16(36, -100); v.setInt16(38, -200); v.setInt16(40, 900); v.setInt16(42, 800);
  });
  const hhea = make(36, (v) => { v.setUint32(0, 0x00010000); v.setInt16(4, 800); v.setInt16(6, -200); v.setInt16(8, 90); });
  const maxp = make(6, (v) => { v.setUint32(0, 0x00005000); v.setUint16(4, 5); });
  const os2 = make(96, (v) => {
    v.setUint16(0, 4); v.setUint16(4, 700); v.setUint16(6, 3); v.setUint16(8, 0x0104);
    new Uint8Array(v.buffer).set(bytesOf('TEST'), 58);
    v.setUint16(62, 0x0020); // fsSelection: bold
    v.setInt16(68, 750); v.setInt16(70, -250); v.setInt16(72, 100); v.setUint16(74, 900); v.setUint16(76, 300);
    v.setInt16(86, 500); v.setInt16(88, 700);
  });
  const post = make(32, (v) => { v.setUint32(0, 0x00030000); v.setInt32(4, -12 * 65536); v.setInt16(8, -75); v.setInt16(10, 50); v.setUint32(12, 1); });

  // name: Windows English records in UTF-16BE, plus Macintosh Roman ones (0x8E is "é" in Mac Roman).
  const utf16 = (value: string) => Uint8Array.from([...value].flatMap((ch) => [ch.charCodeAt(0) >> 8, ch.charCodeAt(0) & 0xff]));
  const records: [platform: number, encoding: number, language: number, id: number, bytes: Uint8Array][] = [
    [1, 0, 0, 1, bytesOf('Mac Family')],
    [1, 0, 0, 6, Uint8Array.from([0x54, 0x65, 0x73, 0x74, 0x8e])],
    [3, 1, 0x0407, 2, utf16('Fett')],
    [3, 1, 0x0409, 1, utf16('Testé Sans')],
    [3, 1, 0x0409, 2, utf16('Bold')],
    [3, 1, 0x0409, 5, utf16('Version 2.500')],
  ];
  const storage = 6 + records.length * 12;
  const name = make(storage + records.reduce((sum, record) => sum + record[4].length, 0), (v) => {
    v.setUint16(2, records.length);
    v.setUint16(4, storage);
    let at = 0;
    records.forEach(([platform, encoding, language, id, bytes], i) => {
      [platform, encoding, language, id, bytes.length, at].forEach((value, field) => v.setUint16(6 + i * 12 + field * 2, value));
      new Uint8Array(v.buffer).set(bytes, storage + at);
      at += bytes.length;
    });
  });

  // cmap format 4 with three segments:
  //   U+0041-0043 -> glyphs 1-3 through idDelta
  //   U+0061-0062 -> glyphIdArray [4, 0] through idRangeOffset, so only U+0061 has a glyph
  //   U+FFFF      -> the required end marker
  const words = [4, 0, 0, 6, 4, 1, 2, /* end */ 0x43, 0x62, 0xffff, /* pad */ 0, /* start */ 0x41, 0x61, 0xffff, /* delta */ (1 - 0x41) & 0xffff, 0, 1, /* rangeOffset */ 0, 4, 0, /* glyphIdArray */ 4, 0];
  const cmap = make(12 + words.length * 2, (v) => {
    v.setUint16(2, 1);
    v.setUint16(4, 3); v.setUint16(6, 1); v.setUint32(8, 12);
    words.forEach((word, i) => v.setUint16(12 + i * 2, word));
    v.setUint16(14, words.length * 2);
  });
  return { head, hhea, maxp, 'OS/2': os2, post, name, cmap, glyf: new Uint8Array(4) };
}

test('font-inspector: reads names, metrics and character count from sfnt tables', async () => {
  const font = buildFont(sampleTables());
  const d = await data('font-inspector', { input: file('test.ttf', font) });
  assert.equal(d.container, 'TrueType/OpenType (sfnt)');
  assert.equal(d.outlines, 'TrueType (glyf)');
  assert.deepEqual(d.names, { family: 'Testé Sans', subfamily: 'Bold', version: 'Version 2.500', postScriptName: 'Testé' });
  assert.equal(d.glyphs, 5);
  assert.equal(d.characters, 4);
  assert.equal(d.unitsPerEm, 1000);
  assert.equal(d.revision, 2.5);
  assert.equal(d.created, '1970-01-02T00:00:00Z');
  assert.equal(d.modified, '2023-11-14T22:13:20Z');
  assert.deepEqual(d.boundingBox, { xMin: -100, yMin: -200, xMax: 900, yMax: 800 });
  assert.deepEqual(d.hhea, { ascender: 800, descender: -200, lineGap: 90 });
  assert.deepEqual(d.typoMetrics, { ascender: 750, descender: -250, lineGap: 100 });
  assert.deepEqual(d.winMetrics, { ascent: 900, descent: 300 });
  assert.deepEqual([d.weightClass, d.widthClass, d.xHeight, d.capHeight, d.vendor], [700, 3, 500, 700, 'TEST']);
  assert.equal(d.embedding, 'preview and print, no subsetting');
  assert.deepEqual([d.bold, d.italic, d.monospaced, d.italicAngle, d.variable], [true, false, true, -12, false]);
  assert.deepEqual(d.underline, { position: -75, thickness: 50 });
  assert.deepEqual(d.tables, ['OS/2', 'cmap', 'glyf', 'head', 'hhea', 'maxp', 'name', 'post']);
  const report = await text('font-inspector', { input: file('test.ttf', font) });
  assert.match(report, /^file: test\.ttf\ncontainer: TrueType\/OpenType \(sfnt\)\noutlines: TrueType \(glyf\)\nfamily: Testé Sans\nstyle: Bold\n/);
  assert.match(report, /\nweight class: 700 \(Bold\)\nwidth class: 3 \(Condensed\)\n/);
  assert.match(report, /\ncharacters mapped: 4 \(cmap platform 3, encoding 1, format 4\)\n/);
});

test('font-inspector: variable fonts, WOFF, collections and rejected inputs', async () => {
  const tables = sampleTables();
  const fvar = new Uint8Array(36);
  const v = new DataView(fvar.buffer);
  v.setUint16(0, 1); v.setUint16(4, 16); v.setUint16(6, 2); v.setUint16(8, 1); v.setUint16(10, 20);
  fvar.set(bytesOf('wght'), 16);
  v.setInt32(20, 100 * 65536); v.setInt32(24, 400 * 65536); v.setInt32(28, 900 * 65536);
  const variable = await data('font-inspector', { input: file('var.ttf', buildFont({ ...tables, fvar })) });
  assert.equal(variable.variable, true);
  assert.deepEqual(variable.axes, [{ tag: 'wght', min: 100, default: 400, max: 900 }]);

  // WOFF 1.0: a 44-byte header, 20-byte directory entries, tables zlib-compressed when that is smaller.
  const tags = Object.keys(tables).sort();
  const packed = tags.map((tag) => {
    const compressed = zlibSync(tables[tag]!);
    return compressed.length < tables[tag]!.length ? compressed : tables[tag]!;
  });
  let offset = 44 + tags.length * 20;
  const woff = new Uint8Array(offset + packed.reduce((sum, table) => sum + ((table.length + 3) & ~3), 0));
  const w = new DataView(woff.buffer);
  woff.set(bytesOf('wOFF'));
  w.setUint32(4, 0x00010000);
  w.setUint32(8, woff.length);
  w.setUint16(12, tags.length);
  tags.forEach((tag, i) => {
    const at = 44 + i * 20;
    woff.set(bytesOf(tag), at);
    w.setUint32(at + 4, offset);
    w.setUint32(at + 8, packed[i]!.length);
    w.setUint32(at + 12, tables[tag]!.length);
    woff.set(packed[i]!, offset);
    offset += (packed[i]!.length + 3) & ~3;
  });
  assert.ok(packed.some((table, i) => table.length < tables[tags[i]!]!.length), 'at least one table is compressed');
  const fromWoff = await data('font-inspector', { input: file('test.woff', woff) });
  assert.equal(fromWoff.container, 'WOFF 1.0');
  assert.deepEqual([fromWoff.names.family, fromWoff.glyphs, fromWoff.characters, fromWoff.weightClass], ['Testé Sans', 5, 4, 700]);

  // A collection of two fonts: the same font twice, the second with another glyph count.
  const second = sampleTables();
  new DataView(second.maxp!.buffer).setUint16(4, 77);
  const [fontA, fontB] = [buildFont(tables), buildFont(second)];
  const shift = (font: Uint8Array, by: number) => {
    const moved = font.slice();
    const view = new DataView(moved.buffer);
    for (let i = 0; i < view.getUint16(4); i++) view.setUint32(12 + i * 16 + 8, view.getUint32(12 + i * 16 + 8) + by);
    return moved;
  };
  const ttc = new Uint8Array(20 + fontA.length + fontB.length);
  const t = new DataView(ttc.buffer);
  ttc.set(bytesOf('ttcf'));
  t.setUint32(4, 0x00010000); t.setUint32(8, 2); t.setUint32(12, 20); t.setUint32(16, 20 + fontA.length);
  ttc.set(shift(fontA, 20), 20);
  ttc.set(shift(fontB, 20 + fontA.length), 20 + fontA.length);
  assert.deepEqual([(await data('font-inspector', { input: file('two.ttc', ttc) })).glyphs, (await data('font-inspector', { input: file('two.ttc', ttc), index: 1 })).glyphs], [5, 77]);
  assert.equal((await data('font-inspector', { input: file('two.ttc', ttc) })).fontsInFile, 2);
  await assert.rejects(call('font-inspector', { input: file('two.ttc', ttc), index: 2 }), /holds 2 fonts/);

  await assert.rejects(call('font-inspector', { input: file('f.woff2', 'wOF2' + '\0'.repeat(60)) }), /f\.woff2 could not be decoded/);
  await assert.rejects(call('font-inspector', { input: file('f.ttf', '%PDF-1.4 not a font at all') }), /not a TrueType, OpenType or WOFF font/);
  await assert.rejects(call('font-inspector', { input: file('f.ttf', fontA.subarray(0, 200)) }), /truncated or corrupt/);
  await assert.rejects(call('font-inspector', { input: file('f.ttf', fontA), index: 1 }), /index must be 0/);
});

test('files group: every tool is registered in its reference category', () => {
  const expected: Record<string, string> = {
    'zip-create': 'files', 'zip-extract': 'files', 'zip-browser': 'files', 'file-inspector': 'files', 'file-type-detector': 'files',
    'file-size-analyzer': 'files', 'folder-inspector': 'files', 'batch-rename': 'files', 'duplicate-files': 'files', 'file-compare': 'files',
    'hex-dump': 'files', 'font-inspector': 'design', 'file-hash': 'security', 'image-to-base64': 'images', 'encrypt-file': 'security', 'decrypt-file': 'security',
  };
  for (const [id, category] of Object.entries(expected)) assert.equal(getTool(id)?.category, category, id);
});

// ---------------------------------------------------------------- 3D printing, e-books (probe fixes)

test('gcode-viewer: filament is the net E advance, across retractions, M83 and G92', async () => {
  const absolute = 'G90\nM82\nG92 E0\nG1 Z0.2 F600\nG1 X0 Y0\nG1 X10 Y0 E1 F1200\nG1 E0.5\nG1 X10 Y10 F6000\nG1 E1\nG1 X0 Y10 E2 F1200\nG92 E0\nG1 X0 Y0 E1\n';
  assert.equal((await data('gcode-viewer', { input: file('a.gcode', absolute) })).filamentMm, 3);
  const relative = 'G90\nM83\nG1 Z0.2 F600\nG1 X0 Y0\nG1 X20 Y0 E2 F1200\nG1 E-0.8\nG1 X20 Y20 F6000\nG1 E0.8\nG1 X0 Y20 E2 F1200\n';
  assert.equal((await data('gcode-viewer', { input: file('r.gcode', relative) })).filamentMm, 4);
  await assert.rejects(call('gcode-viewer', { input: file('a.gcode', absolute), filamentDiameter: 0 }), /filamentDiameter/);
  await assert.rejects(call('gcode-viewer', { input: file('h.gcode', 'G1 X0 Y0 Z0.2\nG1 X99999999999 Y0 E1 F1200\n') }), /too large/);
});

test('3D tools refuse sizes whose measurements would overflow, instead of printing Infinity or NaN', async () => {
  const stl = 'solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid t\n';
  await assert.rejects(call('stl-to-obj', { input: file('t.stl', stl), scale: 1e300 }), /too large/);
  await assert.rejects(call('stl-print-cost', { input: file('t.stl', stl), scale: 1e300 }), /too large/);
  await assert.rejects(call('stl-print-cost', { input: file('t.stl', stl), diameter: 0 }), /diameter/);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="10mm" viewBox="0 0 20 10"><rect width="20" height="10"/></svg>';
  await assert.rejects(call('svg-to-stl', { input: file('f.svg', svg), width: 1e300 }), /width/);
  await assert.rejects(call('svg-to-stl', { input: file('f.svg', svg), height: 1e308 }), /height/);
});

test('gltf-to-glb: a .bin shorter than the buffer it stands for is refused', async () => {
  const gltf = JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'b.bin', byteLength: 36 }], bufferViews: [{ buffer: 0, byteLength: 36 }] });
  await assert.rejects(call('gltf-to-glb', { inputs: [file('t.gltf', gltf), file('b.bin', new Uint8Array(12))] }), /12 bytes, but the \.gltf says it is 36/);
});

test('epub-to-text: font obfuscation is not DRM, real encryption is; CDATA titles are read', async () => {
  const epub = (encryption?: string) => {
    const entries: Record<string, Uint8Array> = {
      mimetype: bytesOf('application/epub+zip'),
      'META-INF/container.xml': bytesOf('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="c.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
      'c.opf': bytesOf('<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title><![CDATA[Fish & Chips]]></dc:title></metadata><manifest><item id="a" href="a.html" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>'),
      'a.html': bytesOf('<html><body><p>Some text.</p></body></html>'),
    };
    if (encryption) entries['META-INF/encryption.xml'] = bytesOf(`<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">${encryption}</encryption>`);
    return file('b.epub', zipSync(entries));
  };
  const block = (algorithm: string, uri: string) => `<enc:EncryptedData><enc:EncryptionMethod Algorithm="${algorithm}"/><enc:CipherData><enc:CipherReference URI="${uri}"/></enc:CipherData></enc:EncryptedData>`;
  assert.equal((await data('epub-to-text', { input: epub() })).title, 'Fish & Chips');
  assert.match(await text('epub-to-text', { input: epub(block('http://www.idpf.org/2008/embedding', 'f.otf') + block('http://ns.adobe.com/pdf/enc#RC', 'g.otf')) }), /Some text\./);
  const aes = block('http://www.w3.org/2001/04/xmlenc#aes128-cbc', 'a.html');
  await assert.rejects(call('epub-to-text', { input: epub(aes) }), /DRM/);
  await assert.rejects(call('epub-to-text', { input: epub(aes + block('http://www.idpf.org/2008/embedding', 'f.otf')) }), /DRM/);
});

test('ebook-converter: a FictionBook picture that is not Base64 is refused clearly', async () => {
  const fb2 = '<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><book-title>B</book-title></title-info></description><body><section><p>x</p></section></body><binary id="p.png" content-type="image/png">@@not base64@@</binary></FictionBook>';
  await assert.rejects(call('ebook-converter', { input: file('b.fb2', fb2) }), /"p\.png".*not valid Base64/);
});
