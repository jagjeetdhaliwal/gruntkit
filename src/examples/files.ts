import { addFixture, fixtures } from './fixtures.ts';
import type { Examples } from './types.ts';

// Shared fixtures used here: txt "notes.txt" = "hello\nworld\n" (12 bytes), csv "table.csv" (24 bytes),
// json "data.json" (17 bytes), md "doc.md", svg "sample.svg" (134 bytes), bin "data.bin" = bytes 0..63,
// zip "archive.zip" = a.txt "alpha" and dir/b.txt "beta", pdf "sample.pdf".

const bytes = (text: string) => new TextEncoder().encode(text);

/** notes.txt with one letter changed: "hello\nWorld\n". */
addFixture('files-hello-changed', async () => ({ name: 'notes-v2.txt', type: 'text/plain', bytes: bytes('hello\nWorld\n') }));

/** A PDF saved under a .jpg name. */
// The same notes saved again under another name, as a copy in a Downloads folder often is.
addFixture('files-notes-copy', async () => ({ name: 'notes (copy).txt', type: 'text/plain', bytes: bytes('hello\nworld\n') }));
addFixture('files-misnamed', async (platform) => ({ ...(await fixtures['pdf-b']!(platform)), name: 'scan.jpg', type: 'image/jpeg' }));

/**
 * "secret message\n" encrypted for decrypt-file with the password "correct horse": 1000 PBKDF2 rounds, salt of
 * sixteen 0x07 bytes, nonce of twelve 0x09 bytes. Made with Node's node:crypto (pbkdf2Sync, createCipheriv
 * aes-256-gcm with the 12-byte header as AAD), not with the tool.
 */
addFixture('files-gkenc', async () => ({
  name: 'message.txt.gkenc', type: 'application/octet-stream',
  bytes: Uint8Array.from(atob('R0tFTkNGMQAAAAPoBwcHBwcHBwcHBwcHBwcHBwkJCQkJCQkJCQkJCSVgBR9Sunpm22G7er451qeaAzpFhSAwanUBcY15YGQ='), (c) => c.charCodeAt(0)),
}));

/**
 * A minimal TrueType font: family "Example Sans", style "Bold", version "Version 1.500", 4 glyphs, cmap
 * format 4 mapping U+0041-U+0043, 2048 units per em, weight 700, width 5, monospaced, installable embedding.
 */
addFixture('files-font', async () => {
  const table = (length: number, fill: (v: DataView, b: Uint8Array) => void) => {
    const b = new Uint8Array(length);
    fill(new DataView(b.buffer), b);
    return b;
  };
  const head = table(54, (v) => {
    v.setUint32(0, 0x00010000); v.setUint32(4, 0x00018000); v.setUint32(12, 0x5f0f3cf5); v.setUint16(18, 2048);
    v.setBigInt64(20, 2_082_844_800n + 1_700_000_000n); v.setBigInt64(28, 2_082_844_800n + 1_700_000_000n);
    v.setInt16(36, -50); v.setInt16(38, -400); v.setInt16(40, 1200); v.setInt16(42, 1600); v.setUint16(44, 1);
  });
  const hhea = table(36, (v) => { v.setUint32(0, 0x00010000); v.setInt16(4, 1600); v.setInt16(6, -400); v.setInt16(8, 0); });
  const maxp = table(6, (v) => { v.setUint32(0, 0x00005000); v.setUint16(4, 4); });
  const os2 = table(96, (v, b) => {
    v.setUint16(0, 4); v.setUint16(4, 700); v.setUint16(6, 5); v.setUint16(8, 0);
    b.set(bytes('NONE'), 58); v.setUint16(62, 0x0020);
    v.setInt16(68, 1500); v.setInt16(70, -500); v.setInt16(72, 0); v.setUint16(74, 1600); v.setUint16(76, 400);
    v.setInt16(86, 1000); v.setInt16(88, 1400);
  });
  const post = table(32, (v) => { v.setUint32(0, 0x00030000); v.setInt16(8, -100); v.setInt16(10, 50); v.setUint32(12, 1); });
  const utf16 = (s: string) => Uint8Array.from([...s].flatMap((ch) => [0, ch.charCodeAt(0)]));
  const records: [number, Uint8Array][] = [[1, utf16('Example Sans')], [2, utf16('Bold')], [4, utf16('Example Sans Bold')], [5, utf16('Version 1.500')], [6, utf16('ExampleSans-Bold')]];
  const storage = 6 + records.length * 12;
  const name = table(storage + records.reduce((n, [, s]) => n + s.length, 0), (v, b) => {
    v.setUint16(2, records.length); v.setUint16(4, storage);
    let at = 0;
    records.forEach(([id, s], i) => {
      [3, 1, 0x0409, id, s.length, at].forEach((value, field) => v.setUint16(6 + i * 12 + field * 2, value));
      b.set(s, storage + at);
      at += s.length;
    });
  });
  // cmap format 4: U+0041-0043 -> glyphs 1-3, then the 0xFFFF end segment.
  const words = [4, 0, 0, 4, 4, 1, 0, 0x43, 0xffff, 0, 0x41, 0xffff, (1 - 0x41) & 0xffff, 1, 0, 0];
  const cmap = table(12 + words.length * 2, (v) => {
    v.setUint16(2, 1); v.setUint16(4, 3); v.setUint16(6, 1); v.setUint32(8, 12);
    words.forEach((w, i) => v.setUint16(12 + i * 2, w));
    v.setUint16(14, words.length * 2);
  });
  const tables: Record<string, Uint8Array> = { 'OS/2': os2, cmap, glyf: new Uint8Array(4), head, hhea, maxp, name, post };
  const tags = Object.keys(tables).sort();
  let offset = 12 + tags.length * 16;
  const out = new Uint8Array(offset + tags.reduce((n, t) => n + ((tables[t]!.length + 3) & ~3), 0));
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x00010000); v.setUint16(4, tags.length);
  tags.forEach((t, i) => {
    out.set(bytes(t), 12 + i * 16);
    v.setUint32(20 + i * 16, offset); v.setUint32(24 + i * 16, tables[t]!.length);
    out.set(tables[t]!, offset);
    offset += (tables[t]!.length + 3) & ~3;
  });
  return { name: 'example.ttf', type: 'font/ttf', bytes: out };
});

const TXT = { fixture: 'txt' };
const CSV = { fixture: 'csv' };
const JSON_FILE = { fixture: 'json' };
const NOTES_SHA256 = '4a1e67f2fe1d1cc7b31d0ca2ec441da4778203a036a77da10344c85e24ff0f92';
const SVG_BASE64 = 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0MCIgaGVpZ2h0PSIyMCIgdmlld0JveD0iMCAwIDQwIDIwIj48cmVjdCB3aWR0aD0iNDAiIGhlaWdodD0iMjAiIGZpbGw9IiMwMGZmMDAiLz48L3N2Zz4=';

export const filesExamples: Examples = {
  'zip-create': [
    { args: { inputs: [TXT, CSV], name: 'bundle' }, expect: { contains: ['bundle.zip: 2 files, 36 bytes -> '], data: { name: 'bundle.zip', uncompressedSize: 36, entries: [{ name: 'notes.txt', path: 'notes.txt', size: 12 }, { name: 'table.csv', path: 'table.csv', size: 24 }] }, files: { count: 1, type: 'application/zip' } }, source: 'unzip -l on the output' },
    { title: 'inside a folder, duplicate names kept apart', args: { inputs: [TXT, TXT], folder: 'docs' }, expect: { data: { name: 'archive.zip', entries: [{ path: 'docs/notes.txt' }, { path: 'docs/notes-2.txt' }] } } },
    { title: 'level out of range', args: { inputs: [TXT], level: 10 }, expect: { error: 'level must be a whole number from 0 to 9' } },
  ],
  'zip-extract': [
    { args: { input: { fixture: 'zip' } }, expect: { contains: ['Extracted 2 files, 9 bytes, from archive.zip', 'dir/b.txt -> b.txt  4 bytes'], data: { files: [{ path: 'a.txt', name: 'a.txt', size: 5 }, { path: 'dir/b.txt', name: 'b.txt', size: 4 }] }, files: { count: 2 } }, source: 'unzip -lv' },
    { title: 'only matching paths', args: { input: { fixture: 'zip' }, filter: 'dir/*' }, expect: { files: { count: 1, contains: ['beta'] } } },
    { title: 'nothing matches', args: { input: { fixture: 'zip' }, filter: '*.pdf' }, expect: { error: 'No entry matches "*.pdf"' } },
    { title: 'not a ZIP', args: { input: TXT }, expect: { error: 'not a ZIP archive' } },
  ],
  'zip-browser': [
    {
      args: { input: { fixture: 'zip' } },
      expect: {
        contains: ['archive.zip: 2 files, 0 folders, 9 bytes uncompressed, 13 bytes compressed'],
        data: { files: 2, folders: 0, size: 9, compressedSize: 13, entries: [
          { path: 'a.txt', size: 5, compressedSize: 7, method: 'deflate', modified: '1980-01-01 00:00:00', crc32: 'd0e0396a', encrypted: false },
          { path: 'dir/b.txt', size: 4, compressedSize: 6, method: 'deflate', modified: '1980-01-01 00:00:00', crc32: '8f910463', encrypted: false },
        ] },
      },
      source: 'unzip -lv; Python zlib.crc32',
    },
  ],
  'file-inspector': [
    {
      args: { inputs: [TXT] },
      expect: {
        contains: ['type: Plain text', 'encoding: ASCII', 'lines: 2', 'line endings: LF', 'entropy: 2.8554 bits per byte', 'first bytes: 68 65 6c 6c 6f 0a 77 6f 72 6c 64 0a'],
        data: { files: [{ name: 'notes.txt', size: 12, mime: 'text/plain', content: 'text', lines: 2, entropy: 2.8554, sha256: NOTES_SHA256 }] },
      },
      source: 'shasum -a 256, xxd, Shannon entropy in Python',
    },
    { title: 'an image', args: { inputs: [{ fixture: 'png' }] }, expect: { contains: ['type: PNG image', 'image size: 64 x 48 px'], data: { files: [{ mime: 'image/png', content: 'binary', extensionMatches: true, width: 64, height: 48 }] } } },
  ],
  'file-type-detector': [
    { args: { inputs: [{ fixture: 'zip' }, { fixture: 'pdf' }] }, expect: { data: { files: [{ name: 'archive.zip', type: 'ZIP archive', mime: 'application/zip', extensionMatches: true }, { name: 'sample.pdf', type: 'PDF document', mime: 'application/pdf', extensionMatches: true }] } }, source: 'file --mime-type' },
    { title: 'content and extension disagree', args: { inputs: [{ fixture: 'files-misnamed' }] }, expect: { contains: ['type: PDF document', 'extension matches content: no (named .jpg)'], data: { files: [{ name: 'scan.jpg', extensionMatches: false }] } } },
  ],
  'file-size-analyzer': [
    { args: { inputs: [TXT, CSV, JSON_FILE] }, expect: { contains: ['3 files, 53 bytes in total', 'median 17 B, largest 24 B (table.csv), smallest 12 B (notes.txt)'], data: { totalSize: 53, medianSize: 17, list: [{ name: 'table.csv', size: 24 }, { name: 'data.json', size: 17 }, { name: 'notes.txt', size: 12 }] } }, source: 'wc -c' },
  ],
  'folder-inspector': [
    { title: 'equal sizes: more files first', args: { inputs: [CSV, TXT, TXT] }, expect: { contains: ['3 files, 48 bytes in total'], data: { types: [{ extension: 'txt', files: 2, size: 24, share: 0.5 }, { extension: 'csv', files: 1, size: 24, share: 0.5 }] } } },
  ],
  'batch-rename': [
    { args: { inputs: [TXT, CSV], mode: 'pattern', pattern: 'trip-{n:3}' }, expect: { text: '2 files, 2 renamed (copies are returned; the originals are not touched)\nnotes.txt -> trip-001.txt\ntable.csv -> trip-002.csv', files: { count: 2 } } },
    { title: 'find and replace', args: { inputs: [TXT], mode: 'replace', find: 'notes', replace: 'meeting-notes' }, expect: { data: { changed: 1, files: [{ from: 'notes.txt', to: 'meeting-notes.txt' }] } } },
    { title: 'upper case name and extension', args: { inputs: [{ fixture: 'md' }], mode: 'case', case: 'upper', extension: 'upper' }, expect: { data: { files: [{ from: 'doc.md', to: 'DOC.MD' }] } } },
    { title: 'two files would get the same name', args: { inputs: [TXT, TXT], mode: 'pattern', pattern: 'same' }, expect: { error: 'would both become "same.txt"' } },
  ],
  'duplicate-files': [
    { args: { inputs: [TXT, CSV, { fixture: 'files-notes-copy' }] }, expect: { contains: ['1 group of identical files among 3; 1 redundant copy, 12 bytes reclaimable'], data: { duplicateGroups: 1, redundantFiles: 1, reclaimableBytes: 12, groups: [{ sha256: NOTES_SHA256, size: 12, names: ['notes.txt', 'notes (copy).txt'] }] } }, source: 'shasum -a 256' },
    { title: 'no duplicates', args: { inputs: [TXT, CSV] }, expect: { text: 'No duplicates: all 2 files have different content.' } },
  ],
  'file-compare': [
    { args: { inputs: [TXT, { fixture: 'files-hello-changed' }] }, expect: { contains: ['identical: no', 'first difference at offset 6 (0x00000006)', 'differing bytes in the first 12 bytes: 1', '0x00000006  77  57'], data: { identical: false, firstDifference: 6, differingBytes: 1, sizeDifference: 0, differences: [{ offset: 6, a: '77', b: '57' }] } }, source: 'cmp -l (byte 7: 167 vs 127 octal)' },
    { title: 'identical files', args: { inputs: [TXT, TXT] }, expect: { contains: ['identical: yes'], data: { identical: true, firstDifference: null } } },
  ],
  'hex-dump': [
    { args: { input: { fixture: 'bin' }, length: 32 }, expect: { text: '00000000: 0001 0203 0405 0607 0809 0a0b 0c0d 0e0f  ................\n00000010: 1011 1213 1415 1617 1819 1a1b 1c1d 1e1f  ................' }, source: 'xxd -l 32' },
    { title: 'the last 8 bytes', args: { input: { fixture: 'bin' }, offset: -8 }, expect: { text: '00000038: 3839 3a3b 3c3d 3e3f                      89:;<=>?', data: { offset: 56, length: 8, hex: '38393a3b3c3d3e3f' } }, source: 'xxd -s -8' },
    { title: 'offset past the end', args: { input: TXT, offset: 100 }, expect: { error: 'outside the file' } },
  ],
  'font-inspector': [
    {
      args: { input: { fixture: 'files-font' } },
      expect: {
        contains: ['family: Example Sans', 'style: Bold', 'weight class: 700 (Bold)', 'width class: 5 (Normal)'],
        data: { container: 'TrueType/OpenType (sfnt)', outlines: 'TrueType (glyf)', names: { family: 'Example Sans', subfamily: 'Bold', fullName: 'Example Sans Bold', version: 'Version 1.500', postScriptName: 'ExampleSans-Bold' }, glyphs: 4, characters: 3, unitsPerEm: 2048, revision: 1.5, modified: '2023-11-14T22:13:20Z', bold: true, italic: false, monospaced: true, embedding: 'installable' },
      },
      source: 'exiftool (name table); other fields from the table bytes as built',
    },
    { title: 'a WOFF2 font is unpacked first', args: { input: { fixture: 'brand-font-woff2' } }, expect: { contains: ['container: WOFF 2.0', 'outlines: TrueType (glyf)', 'glyphs: 3'], data: { container: 'WOFF 2.0', glyphs: 3, characters: 2, unitsPerEm: 1000, tables: ['cmap', 'glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp'] } }, source: 'the tiny three-glyph font of the brand examples, packed by wawoff2 2.0.1' },
    { title: 'not a font', args: { input: TXT }, expect: { error: 'not a TrueType, OpenType or WOFF font' } },
  ],
  'file-hash': [
    { args: { inputs: [TXT] }, expect: { text: `${NOTES_SHA256}  notes.txt` }, source: 'shasum -a 256' },
    { title: 'verify an MD5', args: { inputs: [TXT], algorithm: 'MD5', expected: '0F723AE7F9BF07744445E93AC5595156' }, expect: { text: '0f723ae7f9bf07744445e93ac5595156  notes.txt  OK', data: { allMatch: true } }, source: 'md5' },
    { title: 'every algorithm', args: { inputs: [TXT], algorithm: 'all' }, expect: { contains: ['notes.txt (12 bytes)', '  MD5:     0f723ae7f9bf07744445e93ac5595156', '  SHA-1:   58853e8a5e8272b1012f9a52a80758b27bd0d3cb', '  SHA-384: 96ac6e7831767ba8072ce8e0da5301b725e4660926dd127b454d33524cf6818d164ada5a10d4a9bb3b83c6ec56f5460e', '  CRC-32:  c4c55dff'] }, source: 'md5, shasum -a 1/384, Python zlib.crc32' },
    { title: 'expected checksum of the wrong length', args: { inputs: [TXT], expected: 'abc123' }, expect: { error: 'expected must be the 64 hex digits' } },
  ],
  'image-to-base64': [
    { args: { input: { fixture: 'svg' } }, expect: { text: `data:image/svg+xml;base64,${SVG_BASE64}`, data: { mime: 'image/svg+xml', bytes: 134 } }, source: 'base64 -i sample.svg' },
    { title: 'Markdown with alt text', args: { input: { fixture: 'svg' }, format: 'markdown', alt: 'green box' }, expect: { text: `![green box](data:image/svg+xml;base64,${SVG_BASE64})` } },
    { title: 'not an image', args: { input: TXT }, expect: { error: 'is not a recognised image' } },
  ],
  'encrypt-file': [
    { title: 'random salt and nonce: checks the size only', args: { input: TXT, password: 'correct horse' }, expect: { data: { name: 'notes.txt.gkenc', size: 68, originalSize: 12, cipher: 'AES-256-GCM', iterations: 600000 }, files: { count: 1, type: 'application/octet-stream', contains: ['GKENCF1'] } }, source: '40-byte header + 12 bytes + 16-byte GCM tag' },
    { title: 'empty password', args: { input: TXT, password: '' }, expect: { error: 'password must not be empty' } },
  ],
  'decrypt-file': [
    { args: { input: { fixture: 'files-gkenc' }, password: 'correct horse' }, expect: { data: { name: 'message.txt', size: 15 }, files: { count: 1, contains: ['secret message\n'] } }, source: 'encrypted with Node node:crypto aes-256-gcm' },
    { title: 'wrong password', args: { input: { fixture: 'files-gkenc' }, password: 'wrong' }, expect: { error: 'password is wrong' } },
  ],
};
