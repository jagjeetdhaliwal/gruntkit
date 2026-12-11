import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unzipSync, strFromU8 } from 'fflate';
import { readCfb, writeCfb } from '../src/engines/files/cfb.ts';
import { decodeWords, parseEml, parseParams } from '../src/engines/office/mime.ts';
import { parseXml } from '../src/engines/office/xml.ts';
import { extractText } from '../src/engines/pdf/text.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import '../src/examples/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { runTool, type FileData } from '../src/registry.ts';
import { getTool } from '../src/tools.ts';

const platform = await nodePlatform();
const call = (id: string, args: Record<string, unknown>) => runTool(getTool(id)!, args, platform);
const eml = (body: string): FileData => ({ name: 'm.eml', type: 'message/rfc822', bytes: Uint8Array.from(body.replace(/\n/g, '\r\n'), (ch) => ch.charCodeAt(0) & 0xff) });

test('compound files: storages, the mini stream and large streams read back', () => {
  const big = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 7) % 256);
  const bytes = writeCfb({ a: new Uint8Array([1, 2, 3]), empty: new Uint8Array(0), folder: { inner: new TextEncoder().encode('hello'), big } });
  const root = readCfb(bytes);
  assert.deepEqual(root.children.map((c) => c.name), ['a', 'empty', 'folder']);
  const folder = root.children[2]!;
  assert.equal(folder.kind, 'storage');
  assert.deepEqual(folder.children.map((c) => c.path), ['folder/big', 'folder/inner']);
  assert.deepEqual([...root.children[0]!.read()], [1, 2, 3]);
  assert.equal(root.children[1]!.read().length, 0);
  assert.deepEqual(folder.children[0]!.read(), big);
  assert.equal(new TextDecoder().decode(folder.children[1]!.read()), 'hello');
  assert.throws(() => readCfb(new Uint8Array(600)), /not a compound file/);
});

test('MIME details: encoded words, RFC 2231 continuations, nested messages', () => {
  assert.equal(decodeWords('=?ISO-8859-1?Q?Caf=E9?= =?UTF-8?B?4oCT?= ok'), 'Café– ok');
  assert.deepEqual(parseParams("attachment; filename*0*=UTF-8''%C3%A9t%C3%A9; filename*1=\" report.pdf\"").params, { filename: 'été report.pdf' });
  const message = parseEml(eml([
    'From: a@example.com', 'Subject: outer', 'Content-Type: multipart/mixed; boundary=b', '',
    '--b', 'Content-Type: text/plain; charset=windows-1252', 'Content-Transfer-Encoding: 8bit', '', 'price: 5 \x80',
    '--b', 'Content-Type: message/rfc822', '', 'Subject: Inner note', 'From: b@example.com', '', 'inner body',
    '--b--', '',
  ].join('\n')));
  assert.equal(message.text, 'price: 5 €');
  assert.deepEqual(message.attachments.map((a) => [a.name, a.type]), [['Inner note.eml', 'message/rfc822']]);
});

test('eml-to-pdf shows inline pictures and leaves remote ones unfetched', async () => {
  const result = await call('eml-to-pdf', { input: eml([
    'From: a@example.com', 'Subject: Pictures', 'Content-Type: text/html; charset=utf-8', '',
    '<p>Before</p><img src="https://example.com/track.png" alt="tracker"><p>After</p>',
  ].join('\n')) });
  const pages = await extractText(result.files![0]!, platform);
  const all = pages.map((p) => p.text).join('\n');
  assert.match(all, /Before/);
  assert.match(all, /\[image: tracker\]/);
  assert.equal((result.data as { externalImages: number }).externalImages, 1);
  await assert.rejects(call('eml-to-pdf', { input: eml('just some text\n') }), /does not look like an email message/);
});

test('msg-viewer reads 8-bit strings in the message code page', async () => {
  const props = new Uint8Array(32 + 16);
  const view = new DataView(props.buffer);
  view.setUint16(32, 0x0003, true); view.setUint16(34, 0x3ffd, true); view.setUint32(40, 1251, true);
  const bytes = writeCfb({ '__substg1.0_0037001E': Uint8Array.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]), '__properties_version1.0': props });
  const result = await call('msg-viewer', { input: { name: 'ru.msg', type: 'application/vnd.ms-outlook', bytes } });
  assert.equal((result.data as { subject: string }).subject, 'Привет');
  await assert.rejects(call('msg-viewer', { input: { name: 'x.msg', type: '', bytes: writeCfb({ other: new Uint8Array(1) }) } }), /not an Outlook message/);
});

test('pdf-to-pptx writes a deck that reads back slide by slide', async () => {
  const pdf = await fixtures.pdf!(platform);
  const deck = (await call('pdf-to-pptx', { input: pdf, dpi: 72 })).files![0]!;
  const parts = unzipSync(deck.bytes);
  for (const [path, bytes] of Object.entries(parts)) if (path.endsWith('.xml') || path.endsWith('.rels')) assert.ok(parseXml(strFromU8(bytes)), path);
  assert.equal(Object.keys(parts).filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p)).length, 3);
  const back = await call('pptx-to-pdf', { input: deck });
  assert.equal((back.data as { pages: number }).pages, 3);
  assert.equal((back.data as { images: number }).images, 3);
});
