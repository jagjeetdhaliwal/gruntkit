import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unzipSync, strFromU8 } from 'fflate';
import { oldOfficeAdvice, oldOfficeRefusal, readCfb, writeCfb } from '../src/engines/files/cfb.ts';
import { detect } from '../src/engines/files/detect.ts';
import { decodeWords, parseEml, parseParams } from '../src/engines/office/mime.ts';
import { parseXml } from '../src/engines/office/xml.ts';
import { extractText } from '../src/engines/pdf/text.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import '../src/examples/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { runTool, type FileData } from '../src/registry.ts';
import { getTool, resolveTool } from '../src/tools.ts';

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

// An old .doc, .xls or .ppt given where the newer format is read: one sentence for every such tool.
const OLD_HEADER = [0xd0, 0xcf, 0x11, 0xe0];
/** The first bytes of an old Office file and nothing more: as much as a cut-off or half-copied file has. */
const stub = (name: string): FileData => ({ name, type: '', bytes: Uint8Array.from([...OLD_HEADER, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]) });
/** A whole compound file holding the named streams, as a real .doc, .xls or .ppt does. */
const compound = (name: string, ...streams: string[]): FileData => ({ name, type: '', bytes: writeCfb(Object.fromEntries(streams.map((stream) => [stream, new Uint8Array(8)]))) });
const WORD = 'in the older Word format (.doc), which this tool cannot read. Open it in Word, LibreOffice or Google Docs and save it as .docx; that copy can be read here.';
const EXCEL = 'in the older Excel format (.xls), which this tool cannot read. Open it in Excel, LibreOffice or Google Sheets and save it as .xlsx, or convert it here with xls-to-xlsx; that copy can be read here.';
const POWERPOINT = 'in the older PowerPoint format (.ppt), which this tool cannot read. Open it in PowerPoint, LibreOffice or Google Slides and save it as .pptx; that copy can be read here.';

test('a compound file is named for what its streams say it is, as a ZIP is', () => {
  const kind = (file: FileData) => { const found = detect(file.bytes).detected!; return [found.label, found.mime, found.extensions[0]]; };
  assert.deepEqual(kind(compound('a', 'WordDocument', '1Table')), ['Word 97-2003 document', 'application/msword', 'doc']);
  assert.deepEqual(kind(compound('a', 'Workbook')), ['Excel 97-2003 workbook', 'application/vnd.ms-excel', 'xls']);
  // Excel 5 and 95 name the stream Book.
  assert.deepEqual(kind(compound('a', 'Book')), ['Excel 97-2003 workbook', 'application/vnd.ms-excel', 'xls']);
  assert.deepEqual(kind(compound('a', 'PowerPoint Document', 'Current User')), ['PowerPoint 97-2003 presentation', 'application/vnd.ms-powerpoint', 'ppt']);
  assert.deepEqual(kind(compound('a', '__properties_version1.0')), ['Outlook message', 'application/vnd.ms-outlook', 'msg']);
  // A .docx saved with a password: a compound file holding the real one, encrypted.
  assert.deepEqual(kind(compound('a', 'EncryptedPackage', 'EncryptionInfo')), ['Office document protected with a password', 'application/x-ole-storage', 'docx']);
  // An installer, a cut-off file: the container's own name, as before.
  for (const file of [compound('a', 'SummaryInformation'), stub('a')]) {
    assert.deepEqual(kind(file), ['Microsoft compound file (legacy Office document or installer)', 'application/x-ole-storage', 'doc']);
  }
  // What the home page says of the two old formats no tool reads; an old workbook is read as it is.
  assert.equal(oldOfficeAdvice('word'), 'No tool here reads the older Word format (.doc). Open it in Word, LibreOffice or Google Docs and save it as .docx; the tools here read that.');
  assert.equal(oldOfficeAdvice('powerpoint'), 'No tool here reads the older PowerPoint format (.ppt). Open it in PowerPoint, LibreOffice or Google Slides and save it as .pptx; the tools here read that.');
  assert.equal(oldOfficeAdvice('excel'), undefined);
});

test('an old Office file where the newer format is read: the sentence says which format and how to save it anew', () => {
  const word = { kinds: ['word'], wanted: 'a Word document (.docx)' } as const;
  const deck = { kinds: ['powerpoint'], wanted: 'a PowerPoint presentation (.pptx)' } as const;
  const any = { kinds: ['word', 'excel', 'powerpoint'], wanted: 'a document this tool reads' } as const;
  const odt = { kinds: [], wanted: 'an OpenDocument text file (.odt)' } as const;

  // Only a compound file is this case: a zip, text and an empty file are someone else's to refuse.
  for (const bytes of [[0x50, 0x4b, 3, 4], [...'hello'].map((ch) => ch.charCodeAt(0)), [], [0xd0, 0xcf, 0x11]]) assert.equal(oldOfficeRefusal({ name: 'x.doc', bytes: Uint8Array.from(bytes) }, word), undefined);

  // From the first four bytes and the file's name alone.
  assert.equal(oldOfficeRefusal({ name: 'old.doc', bytes: Uint8Array.from(OLD_HEADER) }, word), `old.doc is ${WORD}`);
  assert.equal(oldOfficeRefusal(stub('Report.DOC'), word), `Report.DOC is ${WORD}`);
  assert.equal(oldOfficeRefusal(stub('deck.ppt'), deck), `deck.ppt is ${POWERPOINT}`);
  assert.equal(oldOfficeRefusal(stub('show.pps'), deck), `show.pps is ${POWERPOINT}`);
  assert.equal(oldOfficeRefusal(stub('book.xls'), any), `book.xls is ${EXCEL}`);
  // The other program's old file is named for what it is, with no advice that would not help.
  assert.equal(oldOfficeRefusal(stub('old.doc'), deck), 'old.doc is a Word document in the older .doc format, not a PowerPoint presentation (.pptx)');
  assert.equal(oldOfficeRefusal(stub('old.xls'), odt), 'old.xls is an Excel workbook in the older .xls format, not an OpenDocument text file (.odt)');

  // What the file holds outranks its name: an old document renamed .docx is still an old document.
  assert.equal(oldOfficeRefusal(compound('renamed.docx', 'WordDocument', '1Table'), word), `renamed.docx is ${WORD}`);
  assert.equal(oldOfficeRefusal(compound('slides.bin', 'PowerPoint Document', 'Current User'), any), `slides.bin is ${POWERPOINT}`);
  assert.equal(oldOfficeRefusal(compound('old.doc', 'Workbook'), any), `old.doc is ${EXCEL}`);
  assert.equal(oldOfficeRefusal(compound('excel5.xls', 'Book'), any), `excel5.xls is ${EXCEL}`);
  // A newer file with a password is a compound file too, and saving it "as .docx" would not help: it says so.
  const locked = oldOfficeRefusal(compound('secret.docx', 'EncryptionInfo', 'EncryptedPackage'), word)!;
  assert.equal(locked, 'secret.docx is protected with a password, so it cannot be read here. Open it in Word, LibreOffice or Google Docs with its password, save a copy without the password and give that copy.');
  assert.match(oldOfficeRefusal(compound('secret.xlsx', 'EncryptionInfo', 'EncryptedPackage'), any)!, /^secret\.xlsx is protected with a password.* Open it in Excel, LibreOffice or Google Sheets with its password, save a copy without the password/);
  assert.match(oldOfficeRefusal(compound('secret', 'EncryptedPackage'), any)!, /Open it in the program that made it with its password/);
  assert.equal(oldOfficeRefusal(compound('mail.msg', '__properties_version1.0'), word), 'mail.msg is an Outlook message (.msg), not a Word document (.docx)');

  // Neither the contents nor the name say which: both possibilities, and the one save that settles either.
  assert.equal(oldOfficeRefusal(stub('report.docx'), word),
    'report.docx is not a Word document (.docx) that can be read: it is either in the older Word format (.doc) or protected with a password. Open it in Word, LibreOffice or Google Docs and save it as .docx without a password; that copy can be read here.');
  assert.match(oldOfficeRefusal(stub('thing.bin'), any)!, /^thing\.bin is not a document this tool reads: it is in an older Microsoft Office format \(\.doc, \.xls or \.ppt\) or protected with a password\. Open it in the program that made it and save it as \.docx, \.xlsx or \.pptx without a password/);
  assert.equal(oldOfficeRefusal(stub('thing.bin'), odt), 'thing.bin is not an OpenDocument text file (.odt): it is in an older Microsoft Office format (.doc, .xls or .ppt) or protected with a password');
});

test('every tool that reads only the newer Office format gives that sentence for the old one', async () => {
  const refusal = async (id: string, args: Record<string, unknown>) => { try { await call(id, args); } catch (error) { return (error as Error).message; } return assert.fail(`${id} took the old file`); };
  for (const id of ['docx-to-pdf', 'docx-to-text', 'docx-to-html', 'docx-to-markdown']) assert.equal(await refusal(id, { input: stub('old.doc') }), `old.doc is ${WORD}`, id);
  assert.equal(await refusal('pptx-to-pdf', { input: stub('old.ppt') }), `old.ppt is ${POWERPOINT}`);
  assert.equal(await refusal('pptx-to-pdf', { input: compound('old.ppt', 'PowerPoint Document') }), `old.ppt is ${POWERPOINT}`);
  assert.equal(await refusal('xlsx-to-pdf', { input: stub('old.xls') }), `old.xls is ${EXCEL}`);
  assert.equal(await refusal('excel-merge', { inputs: [stub('a.xls'), stub('b.xls')] }), `a.xls is ${EXCEL}`);
  // The pandoc converters: with the format fixed, named, and left to the file's name.
  for (const id of ['docx-to-odt', 'docx-to-latex']) assert.equal(await refusal(id, { file: stub('old.doc') }), `old.doc is ${WORD}`, id);
  assert.equal(await refusal('document-converter', { file: stub('old.ppt'), from: 'pptx', to: 'markdown' }), `old.ppt is ${POWERPOINT}`);
  assert.equal(await refusal('document-converter', { file: stub('old.doc'), to: 'markdown' }), `old.doc is ${WORD}`);
  assert.equal(await refusal('document-converter', { file: compound('old.xls', 'Workbook'), to: 'markdown' }), `old.xls is ${EXCEL}`);
  assert.equal(await refusal('document-converter', { file: stub('old.doc'), from: 'xlsx', to: 'markdown' }), 'old.doc is a Word document in the older .doc format, not an Excel file (.xlsx)');
  // A tool for another kind of package says what the file is and stops there.
  assert.equal(await refusal('odt-to-pdf', { input: stub('old.doc') }), 'old.doc is a Word document in the older .doc format, not an OpenDocument text file (.odt)');
  assert.match(await refusal('docx-to-pdf', { input: compound('secret.docx', 'EncryptionInfo', 'EncryptedPackage') }), /^secret\.docx is protected with a password/);
  // The sentence sends an old workbook to xls-to-xlsx: a real .xls is refused with it, that tool takes the file,
  // and the copy it makes is then read.
  const people = await fixtures['xls-people']!(platform);
  assert.equal(await refusal('xlsx-to-pdf', { input: people }), `people.xls is ${EXCEL}`);
  const { tool, preset } = resolveTool('xls-to-xlsx')!;
  const saved = (await runTool(tool, { ...preset, input: people }, platform)).files![0]!;
  assert.match(saved.name, /\.xlsx$/);
  assert.equal((await call('xlsx-to-pdf', { input: saved })).files![0]!.type, 'application/pdf');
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
