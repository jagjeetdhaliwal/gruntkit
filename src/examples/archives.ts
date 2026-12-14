import { gunzipSync, strToU8, zipSync } from 'fflate';
import { addFixture } from './fixtures.ts';
import { rar4, rar5 } from './rar-samples.ts';
import type { Examples } from './types.ts';

// The TAR fixture was made by bsdtar (libarchive), the ZipCrypto one by Info-ZIP
// zip -e, and the AES one by bsdtar --options zip:encryption=aes256, so reading
// them checks against other implementations. Archives this group writes were
// opened with bsdtar and unzip while the examples were made. Checksums: shasum.

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const file = (name: string, type: string, base64: string) => async () => ({ name, type, bytes: fromBase64(base64) });

addFixture('tar-gz', file('src.tar.gz', 'application/gzip', 'H4sIAPs0HGsAA+2UwQrDIAyGPe8pfIIuamOfx7aDHTYc6mCPv8igBw+WMWwZzXcwBAX/+JvEMJ1FYwBgQJQ5EmX8JAoNDGC0NihBKauNkNhaWOYZkwskJXifaufW9svi/oRI/s9+ii0/wff+a0T2fxOy/65Lr2ptP0LvYfu+5r8t/bcAQkJDTQsH99/dHld32lsFsxfL/B+7+9zojtX+V7rof0MJ9/8WjJfkZF54BjAMwxyKN7UMt/oAEAAA'));
// A web server log: long and repetitive, as the files people gzip usually are.
addFixture('access-log', async () => ({ name: 'access.log', type: 'text/plain', bytes: strToU8(Array.from({ length: 60 }, (_, i) => `2026-12-14 09:${String(i).padStart(2, '0')}:00 GET /${['index.html', 'about.html', 'style.css'][i % 3]} 200\n`).join('')) }));
addFixture('zip-zipcrypto', file('secret.zip', 'application/zip', 'UEsDBAoACQAAAI+Ui13aiUmbGAAAAAwAAAAFAAAAcy50eHQ0o6+/89HgSEG3XPZkqJlWPlotp/WpVFJQSwcI2olJmxgAAAAMAAAAUEsBAh4DCgAJAAAAj5SLXdqJSZsYAAAADAAAAAUAAAAAAAAAAQAAAKSBAAAAAHMudHh0UEsFBgAAAAABAAEAMwAAAEsAAAAAAA=='));
addFixture('zip-aes', file('secret-aes.zip', 'application/zip', 'UEsDBBQACQBjAI6Ui10AAAAAAAAAAAAAAAAFACsAcy50eHR1eAsAAQT1AQAABAAAAAABmQcAAgBBRQMIAFVUDQAHnTQca500HGudNBxr3qxnjM95xMaz+yRFrP60Fwj8XWZRHqS+r3hcoc/iiEKNHY//pgEiIZq9UEsHCAAAAAAqAAAADAAAAFBLAQIUAxQACQBjAI6Ui10AAAAAKgAAAAwAAAAFACMAAAAAAAAAAACkgQAAAABzLnR4dHV4CwABBPUBAAAEAAAAAAGZBwACAEFFAwgAVVQFAAGdNBxrUEsFBgAAAAABAAEAVgAAAIgAAAAAAA=='));

const bin64 = async () => ({ name: 'data.bin', type: 'application/octet-stream', bytes: Uint8Array.from({ length: 64 }, (_, i) => i) });
addFixture('part-1', async () => ({ ...(await bin64()), name: 'data.bin.001', bytes: (await bin64()).bytes.slice(0, 25) }));
addFixture('part-2', async () => ({ ...(await bin64()), name: 'data.bin.002', bytes: (await bin64()).bytes.slice(25, 50) }));
addFixture('part-3', async () => ({ ...(await bin64()), name: 'data.bin.003', bytes: (await bin64()).bytes.slice(50) }));

const MBOX = `From alice@example.com Mon Jul  1 09:00:00 2024
From: Alice <alice@example.com>
To: bob@example.com
Subject: Lunch?
Date: Mon, 1 Jul 2024 09:00:00 +0000

Shall we meet at noon?
>From the garden, perhaps.

From carol@example.org Tue Jul  2 10:30:00 2024
From: Carol <carol@example.org>
To: bob@example.com
Subject: =?UTF-8?Q?R=C3=A9sum=C3=A9?=
Date: Tue, 2 Jul 2024 10:30:00 +0000
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="b1"

--b1
Content-Type: text/plain; charset=utf-8

Attached.
--b1
Content-Type: text/plain; name="cv.txt"
Content-Disposition: attachment; filename="cv.txt"

Carol, engineer.
--b1--
`;
addFixture('mbox', async () => ({ name: 'mail.mbox', type: 'application/mbox', bytes: new TextEncoder().encode(MBOX) }));

// ---- a tiny APK: AndroidManifest.xml in Android's binary XML, written by hand from the AOSP ResourceTypes.h layout.

function axml(): Uint8Array {
  const strings = ['versionCode', 'versionName', 'minSdkVersion', 'targetSdkVersion', 'name', 'debuggable', 'exported', 'label',
    'http://schemas.android.com/apk/res/android', 'android', 'package', 'manifest', 'com.example.notes', '2.4.1', 'uses-sdk', 'uses-permission',
    'android.permission.INTERNET', 'android.permission.CAMERA', 'application', 'Notes', 'activity', '.MainActivity', 'intent-filter', 'action',
    'android.intent.action.MAIN', 'category', 'android.intent.category.LAUNCHER'];
  const ids = [0x0101021b, 0x0101021c, 0x0101020c, 0x01010270, 0x01010003, 0x0101000f, 0x01010010, 0x01010001];
  const s = (text: string) => strings.indexOf(text);
  const out: number[] = [];
  const u16 = (n: number) => out.push(n & 0xff, (n >> 8) & 0xff);
  const u32 = (n: number) => out.push(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
  const patch32 = (at: number, n: number) => { out[at] = n & 0xff; out[at + 1] = (n >>> 8) & 0xff; out[at + 2] = (n >>> 16) & 0xff; out[at + 3] = (n >>> 24) & 0xff; };
  u16(0x0003); u16(8); u32(0);
  // String pool, UTF-16.
  const poolAt = out.length;
  u16(0x0001); u16(28); u32(0); u32(strings.length); u32(0); u32(0); u32(28 + strings.length * 4); u32(0);
  let offset = 0;
  for (const text of strings) { u32(offset); offset += 2 + text.length * 2 + 2; }
  for (const text of strings) { u16(text.length); for (const ch of text) u16(ch.charCodeAt(0)); u16(0); }
  while (out.length % 4) out.push(0);
  patch32(poolAt + 4, out.length - poolAt);
  // Resource map for the attribute names.
  u16(0x0180); u16(8); u32(8 + ids.length * 4); for (const id of ids) u32(id);
  const ns = s('http://schemas.android.com/apk/res/android');
  type Attr = [name: string, type: 'str' | 'int' | 'bool', value: string | number, android?: boolean];
  const start = (name: string, attrs: Attr[]) => {
    u16(0x0102); u16(16); u32(36 + attrs.length * 20); u32(1); u32(0xffffffff);
    u32(0xffffffff); u32(s(name)); u16(20); u16(20); u16(attrs.length); u16(0); u16(0); u16(0);
    for (const [attr, type, value, android = true] of attrs) {
      u32(android ? ns : 0xffffffff); u32(s(attr));
      u32(type === 'str' ? s(value as string) : 0xffffffff);
      u16(8); out.push(0, type === 'str' ? 0x03 : type === 'int' ? 0x10 : 0x12);
      u32(type === 'str' ? s(value as string) : type === 'bool' ? (value ? 0xffffffff : 0) : (value as number));
    }
  };
  const end = (name: string) => { u16(0x0103); u16(16); u32(24); u32(1); u32(0xffffffff); u32(0xffffffff); u32(s(name)); };
  start('manifest', [['versionCode', 'int', 241], ['versionName', 'str', '2.4.1'], ['package', 'str', 'com.example.notes', false]]);
  start('uses-sdk', [['minSdkVersion', 'int', 24], ['targetSdkVersion', 'int', 34]]); end('uses-sdk');
  start('uses-permission', [['name', 'str', 'android.permission.INTERNET']]); end('uses-permission');
  start('uses-permission', [['name', 'str', 'android.permission.CAMERA']]); end('uses-permission');
  start('application', [['label', 'str', 'Notes'], ['debuggable', 'bool', 1]]);
  start('activity', [['name', 'str', '.MainActivity'], ['exported', 'bool', 1]]);
  start('intent-filter', []);
  start('action', [['name', 'str', 'android.intent.action.MAIN']]); end('action');
  start('category', [['name', 'str', 'android.intent.category.LAUNCHER']]); end('category');
  end('intent-filter'); end('activity'); end('application'); end('manifest');
  patch32(4, out.length);
  return Uint8Array.from(out);
}

const at1980 = { mtime: new Date(1980, 0, 1) };
addFixture('apk', async () => ({
  name: 'notes.apk', type: 'application/vnd.android.package-archive',
  bytes: zipSync({ 'AndroidManifest.xml': axml(), 'classes.dex': strToU8('dex\n035\0'), 'lib/arm64-v8a/libnative.so': new Uint8Array(4), 'META-INF/CERT.RSA': new Uint8Array(4) }, at1980),
}));
addFixture('jar', async () => ({
  name: 'tool.jar', type: 'application/java-archive',
  bytes: zipSync({
    'META-INF/MANIFEST.MF': strToU8('Manifest-Version: 1.0\r\nMain-Class: com.example.Tool\r\nImplementation-Version: 3.1\r\nCreated-By: 21.0.2 (Oracle Corporation)\r\n\r\n'),
    'com/example/Tool.class': Uint8Array.of(0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 65),
    'com/example/util/Strings.class': Uint8Array.of(0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 61),
  }, at1980),
}));
addFixture('ipa', async () => ({
  name: 'Demo.ipa', type: 'application/octet-stream',
  bytes: zipSync({
    'Payload/Demo.app/Info.plist': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.example.demo</string><key>CFBundleName</key><string>Demo</string><key>CFBundleShortVersionString</key><string>1.2</string><key>CFBundleVersion</key><string>45</string><key>MinimumOSVersion</key><string>16.0</string><key>CFBundleExecutable</key><string>Demo</string><key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array><key>NSCameraUsageDescription</key><string>Scan receipts</string></dict></plist>'),
    'Payload/Demo.app/Demo': new Uint8Array(4),
    'Payload/Demo.app/_CodeSignature/CodeResources': new Uint8Array(4),
  }, at1980),
}));

// RAR archives are written in memory from the format descriptions (rar-samples.ts); they were
// checked with bsdtar 3.7.4 (the system libarchive), which lists and extracts them. The 7-Zip one
// was made by bsdtar --format 7zip (LZMA-compressed).
const RAR_ITEMS = () => [
  { path: 'docs/hello.txt', bytes: strToU8('Hello, RAR!\n') },
  { path: 'docs/notes/todo.txt', bytes: strToU8('buy milk') },
  { path: 'readme.md', bytes: strToU8('# Sample') },
];
addFixture('rar4', async () => ({ name: 'old.rar', type: 'application/vnd.rar', bytes: rar4(RAR_ITEMS()) }));
addFixture('rar5', async () => ({ name: 'bundle.rar', type: 'application/vnd.rar', bytes: rar5(RAR_ITEMS()) }));
addFixture('rar-damaged', async () => {
  const bytes = rar5(RAR_ITEMS());
  bytes[24] = bytes[24]! ^ 0xff; // inside the first file header, so its CRC no longer matches
  return { name: 'damaged.rar', type: 'application/vnd.rar', bytes };
});
addFixture('7z', file('notes.7z', 'application/x-7z-compressed', 'N3q8ryccAAMeiDGfuQAAAAAAAAAiAAAAAAAAAFaz8sMAKZlKxmdlHRE8tqZszH+1BdjRNQWZ+/Orndvd8Lj9qnsbMUb//WIAAAAAgTMHrg/QluR8nz9HQVjW/gJqJajogIV6AgzI9eo64AezU8s1M7mQHf9kRDh+tR3RcE/TCfSqCcZseaTaukeqKvVHXRp6uyQifRxBeuCHM3o/rWCYA7eNHN4ybtyD7CIovNfJpQn7i3A76itpU4JOD6gXjgRS092Y8r0Z9i0CcfFSB5jo1RJlWZ//ongAABcGKQEJgJAABwsBAAEjAwEBBV0AAIAADIDZCgGETHGbAAA='));

// An ISO 9660 image with Joliet names, made by macOS hdiutil makehybrid -iso -joliet from readme.txt
// and docs/notes.txt. Only its first 29 sectors hold anything; the other 421 of its 450 are zeros,
// so the fixture stores those 29 (gzipped) and pads the rest back.
const ISO_HEAD = 'H4sIAAAAAAACA+3cwWoTQRzH8f/EgrEVBW2qrRXGgrcQk6Cl9OSwO8WVZHfJjtpeFNEKHlrB9OBJqAfxKD6DL+HFh+ldPHnW3WySUo1u1SqafD/b7cxOJpvpQvsbupOIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA5fn1ekOJieOW1UHo1arabcR2Vdfr9aYe8m07Osz5Lh4ofvC66Ve2S7ksc3nT3Oz+w2ezb0tSyY8qUs6Ksjw/ebK0WpPS4Pka+Hua9eZyo9lIi2srV5frdfmm4RC/cPzNAfBvKPXzX4zE6dYSK1oCCcWTmlTTupONtN2Kn+5tKZwDDPL/8pXrh87/hbxp4fz+w+fy/J/Pj+a/m/9sbAXbEXYi/wGMkc+D/AcAABOjl/yVrJjKanOi/MhLuC4AAIx3/lf6s4Cp3n14JeQ/AADjbq9wjV0SH1fvP4rtvFPTwV0JrLX34kZzpeluWJ0d6d6RjjuRi7yolVVuB75NdHIrjqOO02tRR8dREqzrtaBldbKRONvWiW2b0AVeUotb1iRWe1HojOf08LyJM6FvOn6ifRubjmvb0FV1HCSeceaO2ajq8GZV30pM7xWyp+UjSWLrBWtB2iuIwlrhKkL1YrgCcXSPqd6UyJhTpf3rFq9X1QeT1cyHfnPpU++fKerToM+g3a1dUqf7pxxZyCu5kPe9cDovB93zuZma7ljjt23NrbsR43i7m9V23/bv4qivx3GsXxSPAwAwKZYKsk8Vr8JXL2Ux77E4k5czB9PrRBg5m2Th9fPZNdUvyC4AAI5OL27ns6IX7gtp7aE8kQfS5doAADC++T/fnwXk78NLa+Q/AABjbq/wPfb///3/gp9QvRx+AsHoHuXhlOhPrgF4U7AGYFaeyqbcT8eylZY12ZFn6c5qAADAr1gqyD5V/Ck86nXB/f8zsp3m506aWt3fyC1WAgAAcFQ6m/cf6q1N/ejx0+5ObZoLAgDABPAfdx/o7Sc7m12yHwCASfEFjyfdKQDoAAA=';
addFixture('iso', async () => {
  const bytes = new Uint8Array(450 * 2048);
  bytes.set(gunzipSync(fromBase64(ISO_HEAD)));
  return { name: 'demo.iso', type: 'application/x-iso9660-image', bytes };
});
// A disc image with only UDF's volume recognition descriptors (BEA01, NSR02, TEA01) from sector 16.
addFixture('iso-udf', async () => {
  const bytes = new Uint8Array(40 * 2048);
  ['BEA01', 'NSR02', 'TEA01'].forEach((id, i) => bytes.set([0, ...strToU8(id), 1], (16 + i) * 2048));
  return { name: 'movie.iso', type: 'application/x-iso9660-image', bytes };
});

// Made by xz 5.8 (xz -9, and xz -C sha256) and bzip2 1.0.8 (bzip2 -9) from fox.txt, 45 bytes, and from
// logs.tar, written by bsdtar --format ustar from logs/sizes.csv (14 bytes) and logs/build.log (23 bytes).
addFixture('xz', file('fox.txt.xz', 'application/x-xz', '/Td6WFoAAATm1rRGBMAxLSEBFgAAAAAAAAAAAKW71xYBACxUaGUgcXVpY2sgYnJvd24gZm94IGp1bXBzIG92ZXIgdGhlIGxhenkgZG9nLgoAAAAA4yYLUgRZ0igAAU0tFtiOIB+2830BAAAAAARZWg=='));
addFixture('xz-sha256', file('fox.txt.xz', 'application/x-xz', '/Td6WFoAAArh+wyhBMAxLSEBFgAAAAAAAAAAAKW71xYBACxUaGUgcXVpY2sgYnJvd24gZm94IGp1bXBzIG92ZXIgdGhlIGxhenkgZG9nLgoAAAAAtHzA8QS2LUx8MLzWj9jmdhPih9xK2MMQ7xDLreqcQ4AAAWUtvHbTfRibS5oBAAAAAApZWg=='));
addFixture('bz2', file('fox.txt.bz2', 'application/x-bzip2', 'QlpoOTFBWSZTWbM1tvIAAAVTgAAQQAEEAD////AgACMeJBoNGIbRtSFAAAAADgJDhSXt/m8yngx0tFnekYokFskasgHWN7/i7kinChIWZrbeQA=='));
addFixture('tar-xz', file('logs.tar.xz', 'application/x-xz', '/Td6WFoAAATm1rRGBMCmAYAcIQEcAAAAAAAAADjobo/gDf8Anl0ANhvJGrPYqUFgFMA4YD8llKc02Nv6EEDik4n9+CWhxntOh5z79sfGvkbg800N2D0GiQsfolKJnKCSBtVZXNkAm/pFjBouYmo9hvxqiobclg7ebktC8acF0Sfax7oi8Ds+K3GvAq8F0qPjN+nXVN6HdUCQdsmsvr+uYeVV1JSa1Y+zyUfR1fUZp/msr5NkpG8ypevZyPfp4hMYxsgiCQAAAAD83eXNR4ER8gABwgGAHAAA/a5wWrHEZ/sCAAAAAARZWg=='));
addFixture('tar-bz2', file('logs.tar.bz2', 'application/x-bzip2', 'QlpoOTFBWSZTWUeC2lEAALf7kdKQACBABf+AEAh+r58QBAAAEIAIMAC4QyoAA00AAAaaaGAGTTQZDBDTEaMCKRNGhE2pobSPKZDEaHZdMdnjGL/OMMVBHKmVoPRogWIWc+XKg7htHgbbCbv48bKmuHWcO4uvQwGAcmEL3Nh0NZDYw1ZDqwN2knzo6TGmx8pVpG1qXNpLeUb7bxoxFxeTZjOriOfTsEu+vPPq8HF7/eEvYfwFnMNrMvzKN2kAYuAJUdq5y+xACmFhjBdSMiR+LuSKcKEgjwW0og=='));
addFixture('bz2-damaged', async () => {
  const bytes = fromBase64('QlpoOTFBWSZTWbM1tvIAAAVTgAAQQAEEAD////AgACMeJBoNGIbRtSFAAAAADgJDhSXt/m8yngx0tFnekYokFskasgHWN7/i7kinChIWZrbeQA==');
  bytes[40]! ^= 0x08;
  return { name: 'fox.txt.bz2', type: 'application/x-bzip2', bytes };
});

export const archivesExamples: Examples = {
  '7z-extract': [
    { title: 'a 7-Zip archive', args: { input: { fixture: '7z' } }, expect: { text: 'notes.7z: 7-Zip archive, 2 files, 1 other entry, 30 bytes\nreadme.txt  19 bytes\nnotes/list.txt -> list.txt  11 bytes', files: { count: 2 } }, source: 'bsdtar -tvf' },
    { title: 'list a RAR 4 archive', args: { input: { fixture: 'rar4' }, mode: 'list' }, expect: { text: 'old.rar: RAR 4 archive, 3 files, 0 other entries, 28 bytes\n  12  docs/hello.txt\n   8  docs/notes/todo.txt\n   8  readme.md' }, source: 'bsdtar -tvf' },
    { title: 'one folder of a RAR 5 archive', args: { input: { fixture: 'rar5' }, filter: 'docs/*' }, expect: { text: 'bundle.rar: RAR 5 archive, 2 files, 0 other entries, 20 bytes\ndocs/hello.txt -> hello.txt  12 bytes\ndocs/notes/todo.txt -> todo.txt  8 bytes', files: { count: 2 } } },
    { title: 'list an ISO 9660 disc image', args: { input: { fixture: 'iso' }, mode: 'list' }, expect: { text: 'demo.iso: ISO 9660 disc image archive, 2 files, 2 other entries, 26 bytes\n   0  ./\n   0  docs/\n  15  readme.txt\n  11  docs/notes.txt' }, source: 'bsdtar -tvf demo.iso' },
    { title: 'one folder of an ISO', args: { input: { fixture: 'iso' }, filter: 'docs/*' }, expect: { text: 'demo.iso: ISO 9660 disc image archive, 1 file, 1 other entry, 11 bytes\ndocs/notes.txt -> notes.txt  11 bytes', files: { count: 1, contains: ['Disc notes'] } } },
    { title: 'a UDF-only disc image', args: { input: { fixture: 'iso-udf' } }, expect: { error: 'UDF-only disc image' } },
    { title: 'a damaged RAR', args: { input: { fixture: 'rar-damaged' } }, expect: { error: 'looks damaged or incomplete. Download it again (Header CRC error)' } },
    { title: 'not an archive', args: { input: { fixture: 'txt' } }, expect: { error: 'is not an archive this tool reads' } },
  ],
  'rar-to-zip': [
    { args: { input: { fixture: 'rar5' }, level: 0 }, expect: { text: 'bundle.rar (RAR 5) -> bundle.zip: 3 files, 28 bytes -> 362 bytes\ndocs/hello.txt  12 bytes\ndocs/notes/todo.txt  8 bytes\nreadme.md  8 bytes', files: { count: 1, type: 'application/zip', contains: ['docs/notes/todo.txt', 'Hello, RAR!'] } } },
    { title: 'a 7-Zip archive', args: { input: { fixture: '7z' } }, expect: { matches: '^notes\\.7z \\(7-Zip\\) -> notes\\.zip: 2 files, 30 bytes -> ', data: { paths: ['readme.txt', 'notes/list.txt'] } } },
    { title: 'a CBR comic becomes a CBZ', args: { input: { fixture: 'cbr' } }, expect: { data: { name: 'issue-2.cbz', files: 4 }, files: { count: 1, type: 'application/vnd.comicbook+zip' } } },
  ],
  'tar-extract': [
    {
      title: 'list a .tar.gz made by bsdtar',
      args: { input: { fixture: 'tar-gz' }, mode: 'list' },
      expect: { text: 'src.tar.gz: gzip-compressed TAR, 2 files, 2 folders, 16 bytes; times in UTC\ndrwxr-xr-x     0  2026-12-11 17:36  src/\ndrwxr-xr-x     0  2026-12-11 17:36  src/docs/\n-rw-r--r--     6  2026-12-11 17:36  src/a.txt\n-rw-r--r--    10  2026-12-11 17:36  src/docs/b.md' },
    },
    { title: 'extract', args: { input: { fixture: 'tar-gz' } }, expect: { contains: ['src/a.txt -> a.txt  6 bytes', 'src/docs/b.md -> b.md  10 bytes'], files: { count: 2 } } },
    { title: 'only Markdown', args: { input: { fixture: 'tar-gz' }, filter: '*.md' }, expect: { files: { count: 1, contains: ['beta beta'] } } },
    { title: 'list a .tar.xz', args: { input: { fixture: 'tar-xz' }, mode: 'list' }, expect: { text: 'logs.tar.xz: xz-compressed TAR, 2 files, 1 folder, 37 bytes; times in UTC\ndrwxr-xr-x     0  2026-12-01 08:00  logs/\n-rw-r--r--    14  2026-12-01 08:00  logs/sizes.csv\n-rw-r--r--    23  2026-12-01 08:00  logs/build.log' }, source: 'bsdtar -tvf logs.tar.xz' },
    { title: 'not a TAR', args: { input: { fixture: 'txt' } }, expect: { error: 'not a TAR archive' } },
  ],
  'xz-bz2-extract': [
    { args: { input: { fixture: 'xz' } }, expect: { text: 'fox.txt.xz -> fox.txt: xz, 112 bytes -> 45 bytes', files: { count: 1, contains: ['The quick brown fox jumps over the lazy dog.'] } }, source: 'xz -dc fox.txt.xz' },
    { title: 'a .bz2 file', args: { input: { fixture: 'bz2' } }, expect: { text: 'fox.txt.bz2 -> fox.txt: bzip2, 82 bytes -> 45 bytes', files: { count: 1, contains: ['The quick brown fox jumps over the lazy dog.'] } }, source: 'bzip2 -dc fox.txt.bz2' },
    { title: 'list a .tar.bz2', args: { input: { fixture: 'tar-bz2' }, mode: 'list' }, expect: { text: 'logs.tar.bz2: bzip2-compressed TAR, 2 files, 1 folder, 37 bytes; times in UTC\ndrwxr-xr-x     0  2026-12-01 08:00  logs/\n-rw-r--r--    14  2026-12-01 08:00  logs/sizes.csv\n-rw-r--r--    23  2026-12-01 08:00  logs/build.log' }, source: 'bsdtar -tvf logs.tar.bz2' },
    { title: 'extract a .tar.xz', args: { input: { fixture: 'tar-xz' } }, expect: { text: 'logs.tar.xz: xz-compressed TAR, extracted 2 files, 37 bytes\nlogs/sizes.csv -> sizes.csv  14 bytes\nlogs/build.log -> build.log  23 bytes', files: { count: 2 } } },
    { title: 'keep the .tar whole', args: { input: { fixture: 'tar-xz' }, unpackTar: false }, expect: { text: 'logs.tar.xz -> logs.tar: xz, 232 bytes -> 3584 bytes (3.50 KiB)', files: { count: 1, type: 'application/x-tar' } } },
    { title: 'a damaged .bz2', args: { input: { fixture: 'bz2-damaged' } }, expect: { error: 'is damaged' } },
    { title: 'an xz file with a SHA-256 check', args: { input: { fixture: 'xz-sha256' } }, expect: { error: 'SHA-256 check' } },
    { title: 'not xz or bzip2', args: { input: { fixture: 'txt' } }, expect: { error: 'not xz or bzip2 data' } },
  ],
  'tar-create': [
    {
      args: { inputs: [{ fixture: 'txt' }, { fixture: 'csv' }], name: 'myapp-1.0', folder: 'myapp-1.0' },
      expect: { contains: ['myapp-1.0.tar.gz: 2 files, 36 bytes', 'myapp-1.0/notes.txt  12 bytes', 'myapp-1.0/table.csv  24 bytes'], files: { count: 1, type: 'application/gzip' } },
    },
    { title: 'a plain .tar', args: { inputs: [{ fixture: 'txt' }], compression: 'none' }, expect: { contains: ['archive.tar: 1 file, 12 bytes -> 2048 bytes'], files: { count: 1, contains: ['hello\nworld'] } } },
  ],
  'gzip-tool': [
    { args: { input: { fixture: 'access-log' } }, expect: { matches: '^access\\.log -> access\\.log\\.gz: 2380 bytes \\(2\\.32 KiB\\) -> \\d{3} bytes \\(\\d{1,2}(\\.\\d)?% of the original\\)$', files: { count: 1, type: 'application/gzip' } } },
    { title: 'a tiny file grows', args: { input: { fixture: 'csv' } }, expect: { matches: '^table\\.csv -> table\\.csv\\.gz: 24 bytes -> \\d+ bytes \\(\\d+(\\.\\d)?% of the original; very small files grow', files: { count: 1, type: 'application/gzip' } } },
    { title: 'decompress, taking the name from inside', args: { input: { fixture: 'tar-gz' } }, expect: { text: 'src.tar.gz -> src.tar: 189 bytes -> 4096 bytes (4.00 KiB)', files: { count: 1 } } },
  ],
  'zip-password': [
    { title: 'AES-256', args: { inputs: [{ fixture: 'txt' }, { fixture: 'csv' }], password: 'correct horse battery' }, expect: { contains: ['protected.zip: 2 files, AES-256'], files: { count: 1, type: 'application/zip' } } },
    { title: 'open an AES ZIP made by bsdtar', args: { mode: 'extract', inputs: [{ fixture: 'zip-aes' }], password: 'hunter2' }, expect: { text: 'Extracted 1 file from secret-aes.zip; each checked\ns.txt  12 bytes, AES-256 (AE-2)', files: { count: 1, contains: ['secret text'] } } },
    { title: 'open a ZipCrypto ZIP made by zip -e', args: { mode: 'extract', inputs: [{ fixture: 'zip-zipcrypto' }], password: 'hunter2' }, expect: { contains: ['s.txt  12 bytes, ZipCrypto'], files: { count: 1, contains: ['secret text'] } } },
    { title: 'a wrong password', args: { mode: 'extract', inputs: [{ fixture: 'zip-aes' }], password: 'hunter3' }, expect: { error: 'Wrong password for "s.txt"' } },
  ],
  'apk-inspector': [
    {
      title: 'an Android APK',
      args: { input: { fixture: 'apk' } },
      expect: { contains: ['Android app: com.example.notes', 'version: 2.4.1 (code 241)', 'min SDK: 24 (Android 7.0); target SDK: 34 (Android 14)', 'launcher activity: .MainActivity', 'native libraries for arm64-v8a', 'v1 (JAR) signature META-INF/CERT.RSA', 'WARNING: android:debuggable is true', 'android.permission.CAMERA  [sensitive]'] },
    },
    { title: 'a Java JAR', args: { input: { fixture: 'jar' } }, expect: { contains: ['Java archive: 2 classes in 2 packages', 'needs Java 21 or later (class file version 65)', 'Main-Class: com.example.Tool', 'Implementation-Version: 3.1'] } },
    { title: 'an iOS IPA', args: { input: { fixture: 'ipa' } }, expect: { contains: ['iOS app: Demo (com.example.demo)', 'version: 1.2 (build 45)', 'minimum iOS: 16.0; devices: iPhone, iPad', 'NSCameraUsageDescription: Scan receipts'] } },
    { title: 'an ordinary ZIP', args: { input: { fixture: 'zip' } }, expect: { error: 'not an APK, IPA or JAR' } },
  ],
  'file-splitter': [
    { args: { input: { fixture: 'bin' }, size: '25 B' }, expect: { contains: ['data.bin (64 bytes) -> 3 pieces of up to 25 bytes\ndata.bin.001  25 bytes\ndata.bin.002  25 bytes\ndata.bin.003  14 bytes', 'SHA-256 of the whole file: fdeab9acf3710362bd2658cdc9a29e8f9c757fcf9811603a8c447cd1d9151108'], files: { count: 3 } } },
    { title: 'three equal parts', args: { input: { fixture: 'bin' }, by: 'parts', parts: 3 }, expect: { contains: ['3 pieces of up to 22 bytes'], files: { count: 3 } } },
  ],
  'file-joiner': [
    { title: 'pieces in any order', args: { inputs: [{ fixture: 'part-3' }, { fixture: 'part-1' }, { fixture: 'part-2' }], expectedSha256: 'fdeab9acf3710362bd2658cdc9a29e8f9c757fcf9811603a8c447cd1d9151108' }, expect: { text: 'data.bin: 3 pieces, 64 bytes\nSHA-256: fdeab9acf3710362bd2658cdc9a29e8f9c757fcf9811603a8c447cd1d9151108  OK, matches', files: { count: 1 } } },
    { title: 'a missing piece', args: { inputs: [{ fixture: 'part-3' }, { fixture: 'part-1' }] }, expect: { error: 'Piece 2 is missing' } },
  ],
  'dummy-file-generator': [
    { args: { size: '10 MB' }, expect: { text: 'dummy.bin: 10000000 bytes (9.54 MiB) of zero bytes', files: { count: 1 } } },
    { title: 'random bytes in binary units', args: { size: '1.5 KiB', content: 'random', seed: 'x', name: 'upload-test.bin' }, expect: { text: 'upload-test.bin: 1536 bytes (1.50 KiB) of random bytes' } },
    { title: 'repeated text', args: { size: '200', content: 'text', name: 'big.txt' }, expect: { files: { count: 1, type: 'text/plain', contains: ['Lorem ipsum dolor sit amet'] } } },
  ],
  'file-to-base64': [
    { args: { input: { fixture: 'txt' } }, expect: { text: 'aGVsbG8Kd29ybGQK' } },
    { title: 'a PDF as a data URI', args: { input: { fixture: 'pdf' }, format: 'data-uri' }, expect: { matches: '^data:application/pdf;base64,JVBERi0' } },
    { title: 'URL-safe', args: { input: { fixture: 'bin' }, format: 'base64url' }, expect: { matches: '^AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8gISIjJCUmJygpKissLS4vMDEyMzQ1Njc4OTo7PD0-Pw$' } },
  ],
  'mbox-viewer': [
    {
      args: { input: { fixture: 'mbox' } },
      expect: { text: 'mail.mbox: 2 messages\n   1  Mon, 1 Jul 2024 09:00:00 +0000  Alice <alice@example.com>  Lunch?\n   2  Tue, 2 Jul 2024 10:30:00 +0000  Carol <carol@example.org>  Résumé  [1 attachment]' },
    },
    { title: 'read one, with mboxrd ">From" unescaped', args: { input: { fixture: 'mbox' }, mode: 'read', message: 1 }, expect: { contains: ['Subject: Lunch?', 'Shall we meet at noon?\nFrom the garden, perhaps.'] } },
    { title: 'attachments', args: { input: { fixture: 'mbox' }, mode: 'attachments' }, expect: { contains: ['message 2: cv.txt (16 bytes)'], files: { count: 1, contains: ['Carol, engineer.'] } } },
    { title: 'an index as CSV', args: { input: { fixture: 'mbox' }, mode: 'csv' }, expect: { files: { count: 1, type: 'text/csv', contains: ['number,date,from,to,subject,attachments,bytes', '2,"Tue, 2 Jul 2024 10:30:00 +0000",Carol <carol@example.org>,bob@example.com,Résumé,1,'] } } },
    { title: 'search', args: { input: { fixture: 'mbox' }, search: 'résumé' }, expect: { contains: ['1 matching'] } },
  ],
};
