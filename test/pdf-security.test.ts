import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString, StandardFonts, decodePDFRawStream } from 'pdf-lib';
import { runTool, ToolError, type FileData, type ToolResult } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { aesDecrypt, aesEncrypt, aesKey, newPasswordBytes, rc4 } from '../src/engines/pdf/security-crypto.ts';
import { ALL_ALLOWED, openPdf, permissionsFromP, permissionsToP, writeEncrypted, type Algorithm } from '../src/engines/pdf/security-core.ts';
import { pdfSecurityTools } from '../src/tools/pdf-security.ts';

// Encrypted PDFs written by macOS (Quartz PDFContext), embedded so that pdf-unlock is tested against files this
// code did not produce. Both hold one 200 x 100 page with the rectangle "12 34 56 28 re f". Open password
// "open-sesame"; the AES-128 one also has owner password "owner-key" and a title.
const APPLE_AES_128 = 'JVBERi0xLjYKJcTl8uXrp/Og0MTGCjMgMCBvYmoKPDwgL0ZpbHRlciAvRmxhdGVEZWNvZGUgL0xlbmd0aCA2NCA+PgpzdHJlYW0Kcx6aL680lQ2r1W4jNhp6WMp4MpsJ9Gl7fJo7H+MXgxjyZbjWluueoBJ9wkGZX6ok4Ed1dRMfjc/Niw7NumhnTwplbmRzdHJlYW0KZW5kb2JqCjEgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvUmVzb3VyY2VzIDQgMCBSIC9Db250ZW50cyAzIDAgUiAvTWVkaWFCb3ggWzAgMCAyMDAgMTAwXQovUm90YXRlIDAgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL1Byb2NTZXQgWyAvUERGIF0gPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9NZWRpYUJveCBbMCAwIDYxMiA3OTJdIC9Db3VudCAxIC9LaWRzIFsgMSAwIFIgXSA+PgplbmRvYmoKNSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgL1ZlcnNpb24gLzEuNiA+PgplbmRvYmoKNiAwIG9iago8PCAvVGl0bGUgKHNcMDM2mi+vNJVcMDE1q9VuIzZcMDMyeljwQFwwMzFTblwwMDZcMDM2U3dcMDAxRnTzXDAyN65cMDIzPFwwMDG+XDAwNGs6N6z+UGBcMDMzf48ggikKL1Byb2R1Y2VyIChzXDAzNpovrzSVXDAxNavVbiM2XDAzMnpYZlwwMTSOXDAxM1m/k+aQXDAzNpx7eLhWO3jTmVIzyFwoXdNcMDA3YO5Ua5D45fhP/uEnl4RdnXm1e4NBJpezddV7POo1vF6AvK1FXDAxN50pCi9TdWJqZWN0IChzXDAzNpovrzSVXDAxNavVbiM2XDAzMnpYXDAzNUBcMDE2XDAxNnq1bjX4vU/K2mE9La6HXDAyM6OGcrlgmMKienHmhTYpCi9DcmVhdGlvbkRhdGUgKHNcMDM2mi+vNJVcMDE1q9VuIzZcMDMyeliUXCj+/XE+v9Ij8rzHXDAzMCrUQlwwMDW3SD6iN+xQ5eOCXDAzMUXRsFwwMjQpCi9Nb2REYXRlIChzXDAzNpovrzSVXDAxNavVbiM2XDAzMnpYlFwo/v1xPr/SI/K8x1wwMzAq1EJcMDA1t0g+ojfsUOXjglwwMzFF0bBcMDI0KQo+PgplbmRvYmoKNyAwIG9iago8PCAvRmlsdGVyIC9TdGFuZGFyZCAvViA0IC9SIDQgL0xlbmd0aCAxMjggL0NGIDw8IC9TdGRDRiA8PCAvQXV0aEV2ZW50IC9Eb2NPcGVuCi9DRk0gL0FFU1YyIC9MZW5ndGggMTYgPj4gPj4gL1N0bUYgL1N0ZENGIC9TdHJGIC9TdGRDRiAvRW5jcnlwdE1ldGFkYXRhIHRydWUKL08gPGNlMTBhYjMwYzhhZmU1YjQ4MjA3ZmVhZGM4ODg2MzAyNGZkYTlkMDc1YzQxMGYzOTU3YjljMjViZjEzN2IzNjk+IC9VIDxjYWQ4ZTdmM2IyYWRiNTFmMDdlZmQ4Nzg5NGZiMGI0ZjAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwPgovUCAtNCA+PgplbmRvYmoKeHJlZgowIDgKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMTU3IDAwMDAwIG4gCjAwMDAwMDAzMTAgMDAwMDAgbiAKMDAwMDAwMDAyMiAwMDAwMCBuIAowMDAwMDAwMjcxIDAwMDAwIG4gCjAwMDAwMDAzOTMgMDAwMDAgbiAKMDAwMDAwMDQ1NiAwMDAwMCBuIAowMDAwMDAwOTM5IDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUgOCAvUm9vdCA1IDAgUiAvRW5jcnlwdCA3IDAgUiAvSW5mbyA2IDAgUiAvSUQgWyA8OGViMzM0ODRkZjZjODFhNDI1OTM1MDcyYjMwNDk2Y2I+Cjw4ZWIzMzQ4NGRmNmM4MWE0MjU5MzUwNzJiMzA0OTZjYj4gXSA+PgpzdGFydHhyZWYKMTI2MAolJUVPRgo=';
const APPLE_RC4_40 = 'JVBERi0xLjMKJcTl8uXrp/Og0MTGCjMgMCBvYmoKPDwgL0ZpbHRlciAvRmxhdGVEZWNvZGUgL0xlbmd0aCAzMiA+PgpzdHJlYW0KhOrqmnwWsC9ThpXXNLEnMFTsjDeLOzU3apiHfNeuTigKZW5kc3RyZWFtCmVuZG9iagoxIDAgb2JqCjw8IC9UeXBlIC9QYWdlIC9QYXJlbnQgMiAwIFIgL1Jlc291cmNlcyA0IDAgUiAvQ29udGVudHMgMyAwIFIgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL1Byb2NTZXQgWyAvUERGIF0gPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9NZWRpYUJveCBbMCAwIDIwMCAxMDBdIC9Db3VudCAxIC9LaWRzIFsgMSAwIFIgXSA+PgplbmRvYmoKNSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjYgMCBvYmoKPDwgL1Byb2R1Y2VyICiaXDAyMbaz7dd1vrn8nrFcMDAwRNXFzPK3WNQhXDAyMblXVOmxrZR0U+SPuV7TbsbFs6eHkvCdLKwrXDAxNzA0XDAyMCkKL0NyZWF0aW9uRGF0ZSAos0rnzIzBXDAyMun6v8boWlPVxLjyqU7EOXQpIC9Nb2REYXRlICizSufMjMFcMDIy6fq/xuhaU9XEuPKpTsQ5dCkKPj4KZW5kb2JqCjcgMCBvYmoKPDwgL0ZpbHRlciAvU3RhbmRhcmQgL1YgMiAvUiAzIC9MZW5ndGggNDAgL08gPGE5NTQxNzg3Njg4YzliYjBhODJiMWMyYjM3ODhkZDMzZDZhOGYzZDcwZDQ5MDU1NDE1OTY2MGY4Y2UwZWZiMDc+Ci9VIDw4YzZjZGE1YjNhMzFlMTgyMjhhN2VhMjg2YzhkZTE4OTAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwPiAvUCAtMjU4NAo+PgplbmRvYmoKeHJlZgowIDgKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMTI1IDAwMDAwIG4gCjAwMDAwMDAyNDQgMDAwMDAgbiAKMDAwMDAwMDAyMiAwMDAwMCBuIAowMDAwMDAwMjA1IDAwMDAwIG4gCjAwMDAwMDAzMjcgMDAwMDAgbiAKMDAwMDAwMDM3NiAwMDAwMCBuIAowMDAwMDAwNTU5IDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUgOCAvUm9vdCA1IDAgUiAvRW5jcnlwdCA3IDAgUiAvSW5mbyA2IDAgUiAvSUQgWyA8OGViMzM0ODRkZjZjODFhNDI1OTM1MDcyYjMwNDk2Y2I+Cjw4ZWIzMzQ4NGRmNmM4MWE0MjU5MzUwNzJiMzA0OTZjYj4gXSA+PgpzdGFydHhyZWYKNzY4CiUlRU9GCg==';

const platform = await nodePlatform();
const pdfjs = await platform.pdfReader!();
const PERMISSION = pdfjs.PermissionFlag;

const call = (id: string, args: Record<string, unknown>): Promise<ToolResult> => {
  const tool = pdfSecurityTools.find((candidate) => candidate.id === id);
  assert.ok(tool, `tool ${id} exists`);
  return runTool(tool, args, platform);
};
const fileOf = async (id: string, args: Record<string, unknown>): Promise<FileData> => {
  const result = await call(id, args);
  assert.equal(result.files?.length, 1, `${id} returns one file`);
  return result.files![0]!;
};
const rejects = (id: string, args: Record<string, unknown>, pattern: RegExp) =>
  assert.rejects(call(id, args), (error: unknown) => error instanceof ToolError && pattern.test(error.message));

const asFile = (name: string, bytes: Uint8Array): FileData => ({ name, type: 'application/pdf', bytes });
const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0));
// Byte for byte (TextDecoder's "latin1" is really windows-1252, which does not round-trip 0x80 to 0x9f).
const latin1 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('latin1');

const TITLE = 'Quarterly figures (draft)';
const NOTE = 'reviewer note inside an annotation';

/** A PDF whose page N says "Confidential page N", with a title and a text annotation on page 1. */
async function fixture(options: { pages?: number; objectStreams?: boolean } = {}): Promise<FileData> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = doc.embedStandardFont(StandardFonts.Helvetica);
  doc.setTitle(TITLE);
  for (let i = 0; i < (options.pages ?? 2); i++) doc.addPage([300, 200]).drawText(`Confidential page ${i + 1}`, { x: 20, y: 100, size: 14, font });
  const note = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [10, 10, 30, 30], Contents: PDFString.of(NOTE) }));
  doc.getPage(0).node.set(PDFName.of('Annots'), doc.context.obj([note]));
  return asFile('report.pdf', await doc.save({ useObjectStreams: options.objectStreams ?? true }));
}

interface Reading { pages: number; text: string[]; title: unknown; notes: string[]; permissions: Set<number> | null }

/** Open a PDF with pdf.js, an implementation independent of the code under test. */
async function read(file: FileData, password?: string): Promise<Reading> {
  const task = pdfjs.getDocument({ data: file.bytes.slice(), password, verbosity: 0 });
  const doc = await task.promise;
  try {
    const text: string[] = [];
    const notes: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      text.push((await page.getTextContent()).items.map((item) => ('str' in item ? item.str : '')).join(''));
      for (const annotation of await page.getAnnotations()) notes.push(annotation.contentsObj?.str ?? '');
    }
    const permissions = (await doc.getPermissions()) as unknown as Iterable<number> | null;
    return { pages: doc.numPages, text, title: ((await doc.getMetadata()).info as { Title?: unknown }).Title, notes, permissions: permissions ? new Set(permissions) : null };
  } finally {
    await task.destroy();
  }
}

/** pdf.js refuses with code 1 when a password is needed and code 2 when the one given is wrong. */
const refused = (file: FileData, password: string | undefined, code: 1 | 2) =>
  assert.rejects(read(file, password), (error: unknown) => (error as { name?: string }).name === 'PasswordException' && (error as { code?: number }).code === code);

const expectFixture = (reading: Reading, pages = 2): void => {
  assert.equal(reading.pages, pages);
  assert.deepEqual(reading.text, Array.from({ length: pages }, (_, i) => `Confidential page ${i + 1}`));
  assert.equal(reading.title, TITLE);
  assert.deepEqual(reading.notes, [NOTE]);
};

const flags = (...names: (keyof typeof PERMISSION)[]): Set<number> => new Set(names.map((key) => PERMISSION[key]));
const EVERYTHING = flags('PRINT', 'MODIFY_CONTENTS', 'COPY', 'MODIFY_ANNOTATIONS', 'FILL_INTERACTIVE_FORMS', 'COPY_FOR_ACCESSIBILITY', 'ASSEMBLE', 'PRINT_HIGH_QUALITY');

// ---------------------------------------------------------------------------

test('RC4 matches its published test vector', () => {
  const utf8 = (text: string) => new TextEncoder().encode(text);
  assert.equal(Buffer.from(rc4(utf8('Key'), utf8('Plaintext'))).toString('hex'), 'bbf316e8d940af0ad3');
  assert.equal(Buffer.from(rc4(utf8('Wiki'), utf8('pedia'))).toString('hex'), '1021bf0420');
});

test('AES string and stream encryption round-trips at every padding length and tolerates damage', async () => {
  const key = await aesKey(new Uint8Array(32).fill(7));
  for (const length of [0, 1, 15, 16, 17, 31, 32, 1000]) {
    const plain = Uint8Array.from({ length }, (_, i) => (i * 31) & 255);
    const sealed = await aesEncrypt(key, plain);
    assert.equal(sealed.length, 16 + (Math.floor(length / 16) + 1) * 16, 'IV plus PKCS#7-padded blocks');
    assert.deepEqual(await aesDecrypt(key, sealed), plain);
    // A stray byte after the last block is ignored rather than fatal.
    assert.deepEqual(await aesDecrypt(key, Uint8Array.from([...sealed, 0x0a])), plain);
  }
  assert.equal((await aesDecrypt(key, new Uint8Array(0))).length, 0);
  assert.equal((await aesDecrypt(key, new Uint8Array(16))).length, 0);
});

test('permission flags map to /P as ISO 32000 table 22 defines', () => {
  assert.equal(permissionsToP(ALL_ALLOWED), -4); // 0xFFFFFFFC: everything but the two reserved low bits
  const nothing = { print: 'none', copy: false, modify: false, annotate: false, fillForms: false, assemble: false } as const;
  assert.equal(permissionsToP(nothing), -3392); // 0xFFFFF2C0: reserved bits plus bit 10 (accessibility), which is always set
  assert.equal(permissionsToP({ ...nothing, print: 'low' }), -3392 + 4);
  assert.equal(permissionsToP({ ...nothing, print: 'high' }), -3392 + 4 + 2048);
  assert.equal(permissionsToP({ ...nothing, copy: true }), -3392 + 16);
  assert.equal(permissionsToP({ ...nothing, modify: true }), -3392 + 8);
  assert.equal(permissionsToP({ ...nothing, annotate: true }), -3392 + 32);
  assert.equal(permissionsToP({ ...nothing, fillForms: true }), -3392 + 256);
  assert.equal(permissionsToP({ ...nothing, assemble: true }), -3392 + 1024);
  assert.deepEqual(permissionsFromP(-3392 + 4 + 16, 6), { ...nothing, print: 'low', copy: true });
  assert.deepEqual(permissionsFromP(-4, 3), ALL_ALLOWED);
});

for (const algorithm of ['aes-256', 'aes-128'] as const) {
  test(`pdf-protect (${algorithm}): pdf.js opens the result with either password and with no other`, async () => {
    const plain = await fixture();
    const result = await call('pdf-protect', { input: plain, userPassword: 'open sesame', ownerPassword: 'master key', algorithm, print: 'low', copy: false });
    const file = result.files![0]!;
    assert.equal(file.name, 'report-protected.pdf');
    assert.match(result.text, algorithm === 'aes-256' ? /Encrypted with AES-256/ : /Encrypted with AES-128/);
    assert.match(result.text, /advisory/);
    assert.doesNotMatch(result.text + JSON.stringify(result.data), /open sesame|master key/, 'passwords are not echoed');

    const expected = new Set(EVERYTHING);
    expected.delete(PERMISSION.COPY);
    expected.delete(PERMISSION.PRINT_HIGH_QUALITY);
    for (const password of ['open sesame', 'master key']) {
      const reading = await read(file, password);
      expectFixture(reading);
      assert.deepEqual(reading.permissions, expected);
    }
    await refused(file, undefined, 1);
    await refused(file, 'open sesam', 2);
    await refused(file, 'Master key', 2);

    // Nothing readable is left in the bytes, and pdf-lib sees an encrypted file.
    const raw = latin1(file.bytes);
    assert.ok(!raw.includes('Quarterly') && !raw.includes('reviewer note') && !raw.includes('Confidential'));
    assert.match(raw, algorithm === 'aes-256' ? /\/CFM \/AESV3/ : /\/CFM \/AESV2/);
    await assert.rejects(PDFDocument.load(file.bytes), /encrypted/i);
  });

  test(`pdf-restrict (${algorithm}): opens without a password and states the restrictions`, async () => {
    const file = await fileOf('pdf-restrict', { input: await fixture(), ownerPassword: 'master key', algorithm, print: 'none', copy: true, modify: false, assemble: false });
    assert.equal(file.name, 'report-restricted.pdf');
    const expected = flags('COPY', 'MODIFY_ANNOTATIONS', 'FILL_INTERACTIVE_FORMS', 'COPY_FOR_ACCESSIBILITY');
    for (const password of [undefined, 'master key']) {
      const reading = await read(file, password);
      expectFixture(reading);
      assert.deepEqual(reading.permissions, expected);
    }
  });

  test(`pdf-unlock (${algorithm}): either password gives back the plain document`, async () => {
    for (const objectStreams of [true, false]) {
      const plain = await fixture({ pages: 3, objectStreams });
      const locked = await fileOf('pdf-protect', { input: plain, userPassword: 'open sesame', ownerPassword: 'master key', algorithm, copy: false });
      for (const [password, role] of [['open sesame', 'user'], ['master key', 'owner']] as const) {
        const result = await call('pdf-unlock', { input: locked, password });
        const file = result.files![0]!;
        assert.equal(file.name, 'report-protected-unlocked.pdf');
        assert.equal((result.data as { removed: { authenticatedAs: string } }).removed.authenticatedAs, role);
        assert.equal((result.data as { removed: { permissions: { copy: boolean } } }).removed.permissions.copy, false);
        const reading = await read(file);
        expectFixture(reading, 3);
        assert.equal(reading.permissions, null, 'no encryption dictionary is left');
        const doc = await PDFDocument.load(file.bytes, { updateMetadata: false });
        assert.equal(doc.getPageCount(), 3);
        assert.equal(doc.getTitle(), TITLE);
      }
      await rejects('pdf-unlock', { input: locked, password: 'guess' }, /is not the password .* does not search/);
      await rejects('pdf-unlock', { input: locked, password: '' }, /is password-protected/);
    }
  });
}

test('pdf-unlock removes restrictions only for the owner password', async () => {
  const restricted = await fileOf('pdf-restrict', { input: await fixture(), ownerPassword: 'master key', copy: false });
  await rejects('pdf-unlock', { input: restricted, password: '' }, /opens without a password .* give that owner password/);
  await rejects('pdf-unlock', { input: restricted, password: 'guess' }, /not that owner password/);
  const result = await call('pdf-unlock', { input: restricted, password: 'master key' });
  assert.equal((result.data as { removed: { authenticatedAs: string } }).removed.authenticatedAs, 'owner');
  expectFixture(await read(result.files![0]!));
});

test('pdf-unlock and pdf-change-password reject a PDF that is not encrypted, and files that are not PDFs', async () => {
  const plain = await fixture();
  await rejects('pdf-unlock', { input: plain, password: 'x' }, /not password-protected/);
  await rejects('pdf-change-password', { input: plain, currentPassword: 'x', userPassword: 'y' }, /not password-protected.*pdf-protect/);
  await rejects('pdf-unlock', { input: asFile('notes.pdf', new TextEncoder().encode('hello')), password: 'x' }, /not a PDF/);
  await rejects('pdf-protect', { input: asFile('notes.pdf', new TextEncoder().encode('hello')), userPassword: 'x' }, /not a PDF/);
});

test('pdf-change-password: old passwords stop working, new ones work, flags and content are kept', async () => {
  const locked = await fileOf('pdf-protect', { input: await fixture(), userPassword: 'old open', ownerPassword: 'old owner', algorithm: 'aes-128', print: 'none', copy: false });
  const expected = new Set(EVERYTHING);
  for (const flag of ['COPY', 'PRINT', 'PRINT_HIGH_QUALITY'] as const) expected.delete(PERMISSION[flag]);

  // With the open password alone, both passwords can be replaced.
  const result = await call('pdf-change-password', { input: locked, currentPassword: 'old open', userPassword: 'new open', ownerPassword: 'new owner' });
  const changed = result.files![0]!;
  assert.equal(changed.name, 'report-protected-repassworded.pdf');
  assert.match(result.text, /Encrypted with AES-256/, 're-encrypted with the default algorithm');
  assert.doesNotMatch(result.text + JSON.stringify(result.data), /old open|old owner|new open|new owner/);
  for (const password of ['new open', 'new owner']) {
    const reading = await read(changed, password);
    expectFixture(reading);
    assert.deepEqual(reading.permissions, expected);
  }
  await refused(changed, 'old open', 2);
  await refused(changed, 'old owner', 2);

  // Only a new owner password: the result opens without a password and keeps its restrictions.
  const ownerOnly = await fileOf('pdf-change-password', { input: changed, currentPassword: 'new owner', ownerPassword: 'third owner', algorithm: 'aes-128' });
  const reading = await read(ownerOnly);
  expectFixture(reading);
  assert.deepEqual(reading.permissions, expected);
  await rejects('pdf-unlock', { input: ownerOnly, password: 'new owner' }, /not that owner password/);

  await rejects('pdf-change-password', { input: locked, currentPassword: 'old open' }, /Give a new/);
  await rejects('pdf-change-password', { input: locked, currentPassword: 'nope', userPassword: 'x' }, /is not the password/);
});

test('pdf-protect and pdf-restrict: an encrypted input needs currentPassword, and its protection is replaced', async () => {
  const locked = await fileOf('pdf-protect', { input: await fixture(), userPassword: 'first', algorithm: 'aes-128' });
  await rejects('pdf-protect', { input: locked, userPassword: 'second' }, /password-protected .* "currentPassword"/);
  await rejects('pdf-protect', { input: locked, userPassword: 'second', currentPassword: 'wrong' }, /is not the password/);
  const result = await call('pdf-protect', { input: locked, userPassword: 'second', currentPassword: 'first' });
  assert.match(result.text, /already encrypted \(AES-128 \(V4\/R4\)\)/);
  expectFixture(await read(result.files![0]!, 'second'));
  await refused(result.files![0]!, 'first', 2);

  const restricted = await fileOf('pdf-restrict', { input: locked, ownerPassword: 'boss', copy: false, currentPassword: 'first' });
  const reading = await read(restricted);
  expectFixture(reading);
  assert.ok(!reading.permissions!.has(PERMISSION.COPY));

  await rejects('pdf-protect', { input: await fixture(), userPassword: 'a', currentPassword: 'b' }, /not password-protected.*currentPassword/);
});

test('pdf-protect and pdf-restrict refuse settings that would not do what they say', async () => {
  const plain = await fixture();
  await rejects('pdf-protect', { input: plain, userPassword: '' }, /"userPassword" is empty/);
  await rejects('pdf-protect', { input: plain, userPassword: 'same', copy: false }, /needs an "ownerPassword" different/);
  await rejects('pdf-protect', { input: plain, userPassword: 'same', ownerPassword: 'same', print: 'none' }, /needs an "ownerPassword" different/);
  // pdf-restrict starts with copying and editing forbidden; allowing everything is refused.
  await rejects('pdf-restrict', { input: plain, ownerPassword: 'boss', copy: true, modify: true }, /Nothing is restricted/);
  await rejects('pdf-restrict', { input: plain, ownerPassword: '', copy: false }, /"ownerPassword" is empty/);
  await rejects('pdf-restrict', { input: plain, ownerPassword: 'boss', modify: true, assemble: false }, /"assemble": false has no effect while "modify" is true/);
  await rejects('pdf-restrict', { input: plain, ownerPassword: 'boss', fillForms: false }, /"fillForms": false has no effect while "annotate" is true/);
  await rejects('pdf-protect', { input: plain, userPassword: 'tab\there' }, /control character/);
});

test('passwords: Unicode with AES-256, printable ASCII and 32 characters at most with AES-128', async () => {
  const plain = await fixture();
  const password = 'pässwörd ✓ 密码';
  const modern = await fileOf('pdf-protect', { input: plain, userPassword: password });
  expectFixture(await read(modern, password));
  expectFixture(await read(await fileOf('pdf-unlock', { input: modern, password })));
  // SASLprep: a non-ASCII space becomes U+0020 and a soft hyphen disappears, so these spellings are the same password.
  const spaced = await fileOf('pdf-protect', { input: plain, userPassword: 'two words', ownerPassword: 'boss' });
  expectFixture(await read(spaced, 'two words'));
  expectFixture(await read(await fileOf('pdf-unlock', { input: spaced, password: 'two wo­rds' })));
  await rejects('pdf-protect', { input: plain, userPassword: 'x'.repeat(128) }, /127 bytes/);

  await rejects('pdf-protect', { input: plain, userPassword: password, algorithm: 'aes-128' }, /other than printable ASCII/);
  await rejects('pdf-protect', { input: plain, userPassword: 'café', algorithm: 'aes-128' }, /other than printable ASCII/);
  await rejects('pdf-protect', { input: plain, userPassword: 'x'.repeat(33), algorithm: 'aes-128' }, /32 characters/);
  const legacy = await fileOf('pdf-protect', { input: plain, userPassword: ' ~Tilde & co! ', algorithm: 'aes-128' });
  expectFixture(await read(legacy, ' ~Tilde & co! '));
  expectFixture(await read(await fileOf('pdf-unlock', { input: legacy, password: ' ~Tilde & co! ' })));
});

test('pdf-unlock accepts the byte forms other writers give non-ASCII passwords', async () => {
  // Older revisions: Latin-1 (as pdf.js and Acrobat read it) or UTF-8 (as poppler reads it). AES-256: the
  // standard's NFC UTF-8, or decomposed UTF-8 (as macOS writes it).
  const cases = [
    ['rc4-128', 'legacy', Uint8Array.of(0x63, 0x61, 0x66, 0xe9)],
    ['aes-128', 'legacy', new TextEncoder().encode('café')],
    ['aes-256', 'modern', new TextEncoder().encode('café')],
  ] as const;
  for (const [algorithm, family, user] of cases) {
    const opened = await openPdf(await fixture(), undefined, 'password');
    const bytes = await writeEncrypted(opened.context, { algorithm, user, owner: newPasswordBytes('boss', family, 'owner'), p: -4 });
    const result = await call('pdf-unlock', { input: asFile('accented.pdf', bytes), password: 'café' });
    assert.equal((result.data as { removed: { authenticatedAs: string } }).removed.authenticatedAs, 'user', algorithm);
    expectFixture(await read(result.files![0]!));
  }
});

test('a signature dictionary keeps its /Contents through protect and unlock', async () => {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.addPage([100, 100]);
  const contents = 'a1b2c3d4'.repeat(8);
  const signature = doc.context.register(doc.context.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', ByteRange: [0, 10, 20, 30], Contents: PDFHexString.of(contents), Reason: PDFString.of('approved') }));
  doc.catalog.set(PDFName.of('TestSig'), signature);
  const locked = await fileOf('pdf-protect', { input: asFile('signed.pdf', await doc.save()), userPassword: 'pw', algorithm: 'aes-128' });
  const unlocked = await PDFDocument.load((await fileOf('pdf-unlock', { input: locked, password: 'pw' })).bytes);
  const dict = unlocked.catalog.lookup(PDFName.of('TestSig')) as unknown as { lookup(key: PDFName): PDFHexString | PDFString };
  assert.equal(Buffer.from(dict.lookup(PDFName.of('Contents')).asBytes()).toString('hex'), contents);
  assert.equal(dict.lookup(PDFName.of('Reason')).decodeText(), 'approved');
});

// The older handlers are not offered by the tools, but files that use them must be readable. The writer can
// produce them, pdf.js confirms each one is a valid encrypted file, and then pdf-unlock has to read it.
for (const [algorithm, label] of [['rc4-40', 'RC4-40 (V1/R2)'], ['rc4-128', 'RC4-128 (V2/R3)'], ['aes-256-r5', 'AES-256 (V5/R5)']] as const) {
  test(`reads ${label}: a file pdf.js accepts is unlocked with either password`, async () => {
    const family = algorithm === 'aes-256-r5' ? 'modern' : 'legacy';
    const opened = await openPdf(await fixture(), undefined, 'password');
    const bytes = await writeEncrypted(opened.context, {
      algorithm: algorithm as Algorithm,
      user: newPasswordBytes('open sesame', family, 'user'), owner: newPasswordBytes('master key', family, 'owner'),
      p: permissionsToP({ ...ALL_ALLOWED, copy: false }),
    });
    const locked = asFile('old.pdf', bytes);
    expectFixture(await read(locked, 'open sesame'));
    expectFixture(await read(locked, 'master key'));
    await refused(locked, 'wrong', 2);
    for (const [password, role] of [['open sesame', 'user'], ['master key', 'owner']] as const) {
      const result = await call('pdf-unlock', { input: locked, password });
      assert.deepEqual((result.data as { removed: object }).removed, { algorithm: label, authenticatedAs: role, permissions: { ...ALL_ALLOWED, copy: false } });
      expectFixture(await read(result.files![0]!));
    }
    await rejects('pdf-unlock', { input: locked, password: 'wrong' }, /is not the password/);
  });
}

/** The decoded content stream of the only page. */
async function pageContent(file: FileData): Promise<string> {
  const doc = await PDFDocument.load(file.bytes, { updateMetadata: false });
  assert.equal(doc.getPageCount(), 1);
  const stream = doc.getPage(0).node.Contents();
  assert.ok(stream instanceof PDFRawStream);
  return latin1(decodePDFRawStream(stream).decode());
}

test('pdf-unlock reads AES-128 and 40-bit RC4 files written by macOS', async () => {
  const aes = asFile('apple-aes.pdf', fromBase64(APPLE_AES_128));
  assert.equal((await read(aes, 'open-sesame')).title, 'External sample title', 'pdf.js agrees on the password');
  for (const [password, role] of [['open-sesame', 'user'], ['owner-key', 'owner']] as const) {
    const result = await call('pdf-unlock', { input: aes, password });
    assert.deepEqual((result.data as { removed: object }).removed, { algorithm: 'AES-128 (V4/R4)', authenticatedAs: role, permissions: ALL_ALLOWED });
    const file = result.files![0]!;
    assert.match(await pageContent(file), /12 34 56 28 re\s+f/);
    const doc = await PDFDocument.load(file.bytes, { updateMetadata: false });
    assert.equal(doc.getTitle(), 'External sample title');
    assert.equal(doc.getSubject(), 'Made by another program');
    assert.deepEqual(doc.getPage(0).getSize(), { width: 200, height: 100 });
  }
  await rejects('pdf-unlock', { input: aes, password: 'open-sesam' }, /is not the password/);

  const rc4File = asFile('apple-rc4.pdf', fromBase64(APPLE_RC4_40));
  const result = await call('pdf-unlock', { input: rc4File, password: 'open-sesame' });
  const removed = (result.data as { removed: { algorithm: string; authenticatedAs: string; permissions: { print: string; copy: boolean } } }).removed;
  assert.equal(removed.algorithm, 'RC4-40 (V2/R3)');
  assert.equal(removed.authenticatedAs, 'user');
  assert.equal(removed.permissions.print, 'none');
  assert.equal(removed.permissions.copy, false);
  assert.match(await pageContent(result.files![0]!), /12 34 56 28 re\s+f/);

  // And the other way round: re-protect the macOS file and let pdf.js read it.
  const again = await fileOf('pdf-change-password', { input: aes, currentPassword: 'owner-key', userPassword: 'fresh' });
  assert.equal((await read(again, 'fresh')).title, 'External sample title');
});

test('a stream whose /Length is an indirect object keeps ciphertext that ends in a line break', async () => {
  // pdf-lib finds the end of such a stream by searching for "endstream" and drops a CR or LF before it. In an
  // encrypted file that can be the last byte of the data. Encrypt until some stream ends that way, then
  // rewrite every /Length as a reference to an object placed after its stream.
  for (let attempt = 0; attempt < 2000; attempt++) {
    const locked = await fileOf('pdf-protect', { input: await fixture({ pages: 4 }), userPassword: 'pw', algorithm: attempt % 2 ? 'aes-128' : 'aes-256' });
    const raw = latin1(locked.bytes);
    let endsInLineBreak = false;
    let next = 9000;
    const patched = raw.replace(/\/Length (\d+)\n>>\nstream\n/g, (match, digits: string, offset: number) => {
      const length = Number(digits);
      const dataStart = offset + match.length;
      const dictStart = raw.lastIndexOf('<<', offset);
      if (raw.slice(dictStart, offset).includes('/Type /XRef')) return match;
      const last = raw.charCodeAt(dataStart + length - 1);
      if (last === 0x0a || last === 0x0d) endsInLineBreak = true;
      const ref = next++;
      // The length object follows the whole stream object; it is found by the first parsing run.
      lengthObjects.push([dataStart + length, `${ref} 0 obj\n${length}\nendobj\n\n`]);
      return `/Length ${ref} 0 R\n>>\nstream\n`;
    });
    const pending = lengthObjects.splice(0);
    if (!endsInLineBreak) continue;
    // Append the length objects just before the cross-reference stream object (the last "N 0 obj" in the file).
    const xrefAt = patched.lastIndexOf('\n', patched.lastIndexOf(' 0 obj\n<<\n/Type /XRef')) + 1;
    assert.ok(xrefAt > 0 && pending.length >= 5);
    const rebuilt = patched.slice(0, xrefAt) + pending.map(([, object]) => object).join('') + patched.slice(xrefAt);
    const file = asFile('indirect.pdf', Uint8Array.from(rebuilt, (ch) => ch.charCodeAt(0)));
    const unlocked = await fileOf('pdf-unlock', { input: file, password: 'pw' });
    expectFixture(await read(unlocked), 4);
    return;
  }
  assert.fail('no ciphertext ended in a line break in 2000 attempts');
});
const lengthObjects: [number, string][] = [];
