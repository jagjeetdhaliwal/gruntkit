import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeCfb } from '../src/engines/files/cfb.ts';
import { encapsulation, readRtf } from '../src/engines/office/rtf.ts';
import { compressRtf, decompressRtf, rtfCrc } from '../src/engines/office/rtf-compressed.ts';
import { LZFU_EXAMPLE } from '../src/examples/documents.ts';
import '../src/examples/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { runTool } from '../src/registry.ts';
import { getTool } from '../src/tools.ts';

const platform = await nodePlatform();
const call = (id: string, args: Record<string, unknown>) => runTool(getTool(id)!, args, platform);
const hex = (text: string) => Uint8Array.from(text.trim().split(/\s+/), (h) => parseInt(h, 16));
const bytes = (text: string) => Uint8Array.from(text, (ch) => ch.charCodeAt(0) & 0xff);
const ascii = (data: Uint8Array) => String.fromCharCode(...data);

// [MS-OXRTFCP] section 3.1.2: a reference that reads past the dictionary's write position.
const EXAMPLE_2 = '1a 00 00 00 1c 00 00 00 4c 5a 46 75 e2 d4 4b 51 41 00 04 20 57 58 59 5a 0d 6e 7d 01 0e b0';

test('compressed RTF: the worked examples of MS-OXRTFCP section 3 decompress, and compress back to the same bytes', () => {
  const one = decompressRtf(hex(LZFU_EXAMPLE));
  assert.equal(ascii(one.rtf), '{\\rtf1\\ansi\\ansicpg1252\\pard hello world}\r\n');
  assert.deepEqual(one.info, { type: 'LZFu', compSize: 0x2d, rawSize: 0x2b, crc: 0xa7c7c5f1 });
  const two = decompressRtf(hex(EXAMPLE_2));
  assert.equal(ascii(two.rtf), '{\\rtf1 WXYZWXYZWXYZWXYZWXYZ}');
  assert.equal(two.info.crc, 0x514bd4e2);
  // Section 3.2 compresses the same two inputs to exactly these bytes.
  assert.deepEqual(compressRtf(one.rtf), hex(LZFU_EXAMPLE));
  assert.deepEqual(compressRtf(two.rtf), hex(EXAMPLE_2));
  // The CRC is CRC-32's table started at 0 with no final inversion: not the ZIP CRC-32.
  assert.equal(rtfCrc(hex(LZFU_EXAMPLE).subarray(16)), 0xa7c7c5f1);
  assert.equal(rtfCrc(new Uint8Array(0)), 0);
});

test('compressed RTF: long input wraps the 4096-byte dictionary; MELA is stored as is', () => {
  let text = '{\\rtf1\\ansi ';
  for (let i = 0; text.length < 20_000; i++) text += `\\par line ${i} ${'abcdefghij'.slice(i % 10)} {\\b ${i * 7919 % 1000}}`;
  text += '}';
  const raw = bytes(text);
  const packed = compressRtf(raw);
  assert.ok(packed.length < raw.length / 2, `compressed to ${packed.length} of ${raw.length}`);
  assert.deepEqual(decompressRtf(packed).rtf, raw);
  const noise = Uint8Array.from({ length: 9000 }, (_, i) => (i * 2654435761) >>> 24);
  assert.deepEqual(decompressRtf(compressRtf(noise)).rtf, noise);
  assert.deepEqual(decompressRtf(compressRtf(new Uint8Array(0))).rtf, new Uint8Array(0));
  const stored = compressRtf(raw, 'MELA');
  assert.equal(ascii(stored.subarray(8, 12)), 'MELA');
  assert.equal(new DataView(stored.buffer).getUint32(12, true), 0);
  assert.deepEqual(decompressRtf(stored).rtf, raw);
});

test('compressed RTF: bad CRC, truncation, a wrong type and a missing end marker give clear errors', () => {
  const good = hex(LZFU_EXAMPLE);
  const flipped = good.slice();
  flipped[30] = flipped[30]! ^ 0x40;
  assert.throws(() => decompressRtf(flipped), /corrupt: its CRC is 0xa7c7c5f1 but the data gives 0x[0-9a-f]{8}/);
  assert.throws(() => decompressRtf(good.subarray(0, 30)), /truncated: its header gives 49 bytes but there are 30/);
  assert.throws(() => decompressRtf(good.subarray(0, 10)), /shorter than its 16-byte header/);
  const wrongType = good.slice();
  wrongType.set(bytes('ABCD'), 8);
  assert.throws(() => decompressRtf(wrongType), /Not compressed RTF: the type field is 0x44434241/);
  // Cut the end marker off and fix up the size and CRC: the data now runs out before the end.
  const cut = good.slice(0, good.length - 2);
  const view = new DataView(cut.buffer);
  view.setUint32(0, cut.length - 4, true);
  view.setUint32(12, rtfCrc(cut.subarray(16)), true);
  assert.throws(() => decompressRtf(cut), /truncated: the data ends/);
  // An end marker reached before RAWSIZE bytes were produced.
  const short = good.slice();
  new DataView(short.buffer).setUint32(4, 100, true);
  assert.throws(() => decompressRtf(short), /holds 43 bytes but its header gives 100/);
});

// [MS-OXRTFEX] section 3.1, the RTF exactly as printed there.
const SPEC_RTF = [
  '{\\rtf1\\ANSI\\ansicpg1251\\fromhtml1 \\deff0',
  '{\\fonttbl {\\f0\\fmodern Courier New;}{\\f1\\fswiss Arial;}{\\f2\\fswiss\\fcharset0 Arial;}}',
  '{\\colortbl\\red0\\green0\\blue0;\\red0\\green0\\blue255;}',
  '{\\*\\htmltag64}',
  '\\uc1\\pard\\plain\\deftab360 \\f0\\fs24',
  '{\\*\\htmltag <HTML><head>\\par',
  '<style>\\par',
  '<!--\\par',
  ' /* Style Definitions */\\par',
  ' p.MsoNormal, li.MsoNormal \\{font-family:Arial;\\}\\par',
  '-->\\par',
  '</style>\\par',
  '\\tab <!-- This is a HTML comment.\\par',
  'There is a horizontal tab (%x09) character before the comment, \\par',
  'and some new lines inside the comment. -->\\par',
  '</head>\\par',
  '<body>\\par',
  '<p\\par',
  'class="MsoNormal">}',
  '{\\htmlrtf \\f1 \\htmlrtf0 Note the line break inside a P tag. {\\*\\htmltag <b>}{\\htmlrtf \\b',
  '\\htmlrtf0 This is a bold text{\\*\\htmltag </b>}} \\htmlrtf\\par\\htmlrtf0}',
  '\\htmlrtf \\par \\htmlrtf0',
  '{\\*\\htmltag </p>\\par',
  '<p class="MsoNormal">\\par}',
  '{\\htmlrtf \\f1 \\htmlrtf0 This is a normal text with a character references:',
  "{\\*\\htmltag &nbsp;}\\htmlrtf \\'a0\\htmlrtf0 {\\*\\htmltag &lt;}\\htmlrtf <\\htmlrtf0 {\\*\\htmltag",
  "&uml;}\\htmlrtf {\\f2\\'a8}\\htmlrtf0{\\*\\htmltag <br>\\par}\\htmlrtf\\line\\htmlrtf0",
  'characters which have special meaning in RTF: \\{\\}\\\\{\\*\\htmltag',
  '<br>\\par}\\htmlrtf\\line\\htmlrtf0\\htmlrtf\\par\\htmlrtf0}',
  '{\\*\\htmltag </p>\\par',
  '<ol>\\par',
  '<li class="MsoNormal">}{\\htmlrtf',
  '{{\\*\\pn\\pnlvlbody\\pndec\\pnstart1\\pnindent360{\\pntxta.}}\\li360\\fi-360{\\pntext 1.\\tab} \\f1',
  '\\htmlrtf0 This is a list item}\\htmlrtf\\par\\htmlrtf0}',
  '{\\*\\htmltag \\par',
  '</ol>\\par',
  '</body>\\par',
  '</HTML>\\par }}',
].join('\r\n');

test('de-encapsulation: the HTML of MS-OXRTFEX section 3.1 comes back', () => {
  const result = readRtf(bytes(SPEC_RTF));
  assert.equal(result.kind, 'html');
  assert.equal(result.codepage, 1251);
  assert.equal(result.html, [
    '<HTML><head>', '<style>', '<!--', ' /* Style Definitions */', ' p.MsoNormal, li.MsoNormal {font-family:Arial;}', '-->', '</style>',
    '\t<!-- This is a HTML comment.', 'There is a horizontal tab (%x09) character before the comment, ', 'and some new lines inside the comment. -->',
    '</head>', '<body>', '<p', 'class="MsoNormal">Note the line break inside a P tag. <b>This is a bold text</b> </p>', '<p class="MsoNormal">',
    // The printed RTF has no space between the references (a space after \htmlrtf0 only ends the word).
    'This is a normal text with a character references:&nbsp;&lt;&uml;<br>', 'characters which have special meaning in RTF: {}\\<br>',
    '</p>', '<ol>', '<li class="MsoNormal">This is a list item', '</ol>', '</body>', '</HTML>', '',
  ].join('\r\n'));
});

test('de-encapsulation: code pages, \\uN with \\ucN, and text in \\htmltag read in the default code page', () => {
  // Default code page 1251; a Windows-1252 font for the run outside the tag.
  const rtf = "{\\rtf1\\ansi\\ansicpg1251\\fromhtml1 \\deff0{\\fonttbl{\\f0\\fswiss\\fcharset204 Arial;}{\\f1\\fswiss\\fcharset0 Arial;}}"
    + "{\\*\\htmltag <p title=\"\\'cf\\'f0\\'e8\">}{\\f1 caf\\'e9} \\uc2\\u8364\\'80\\'80 \\uc0\\u8211 x{\\*\\mhtmltag <img src=\"x\">}\\htmlrtf {\\b ignored}\\htmlrtf0 {\\*\\htmltag </p>}}";
  assert.equal(readRtf(bytes(rtf)).html, '<p title="При">café € –x</p>');
  // \fromhtml without 1, or after the first 10 tokens, is not encapsulation.
  assert.equal(encapsulation(bytes('{\\rtf1\\ansi\\fromhtml \\deff0}')), 'rtf');
  assert.equal(encapsulation(bytes('{\\rtf1\\a\\b\\c\\d\\e\\f\\g\\h\\i\\fromhtml1}')), 'rtf');
  assert.equal(encapsulation(bytes('{\\rtf1 text\\fromhtml1}')), 'rtf');
  assert.equal(encapsulation(bytes('{\\rtf1\\ansi\\ansicpg1252\\fromtext \\deff0{\\fonttbl}}')), 'text');
});

test('de-encapsulation: \\fromtext gives back the plain text', () => {
  const rtf = "{\\rtf1\\ansi\\ansicpg1252\\fromtext \\fbidis \\deff0{\\fonttbl\n{\\f0\\fswiss Arial;}\n{\\f1\\fmodern Courier New;}}\n{\\colortbl\\red0\\green0\\blue0;}\n\\uc1\\pard\\plain\\deftab360 \\f0\\fs20 Dear Ada,\\par\n\\par\nThe na\\'efve plan\\tab costs \\u8364?3 \\{really\\}.\\par\n}";
  const result = readRtf(bytes(rtf));
  assert.equal(result.kind, 'text');
  assert.equal(result.text, 'Dear Ada,\r\n\r\nThe naïve plan\tcosts €3 {really}.\r\n');
});

test('ordinary RTF: double-byte code pages, \\bin, pictures, hidden text and destinations left out', () => {
  // Shift_JIS (\fcharset128): 0x93 0xFA 0x96 0x7B = 日本.
  const jp = readRtf(bytes("{\\rtf1\\ansi\\ansicpg932\\deff0{\\fonttbl{\\f0\\fnil\\fcharset128 MS Gothic;}}\\f0 \\'93\\'fa\\'96\\'7b\\par}"));
  assert.equal(jp.text, '日本');
  // Big5 by \ansicpg alone, and GBK and EUC-KR by font charset.
  assert.equal(readRtf(bytes("{\\rtf1\\ansi\\ansicpg950 \\'a4\\'a4\\'a4\\'e5}")).text, '中文');
  assert.equal(readRtf(bytes("{\\rtf1\\ansi{\\fonttbl{\\f0\\fcharset134 SimSun;}{\\f1\\fcharset129 Gulim;}}{\\f0 \\'d6\\'d0}{\\f1 \\'c7\\'d1}}")).text, '中한');
  // Windows-1253 and 1257 via \cpg and \fcharset.
  assert.equal(readRtf(bytes("{\\rtf1\\ansi{\\fonttbl{\\f0\\cpg1253 A;}{\\f1\\fcharset186 B;}}{\\f0 \\'e1\\'e2}{\\f1 \\'e0}}")).text, 'αβą');
  const png = hex('89 50 4e 47 0d 0a 1a 0a');
  const rtf = '{\\rtf1\\ansi{\\stylesheet{\\s1 Heading;}}{\\*\\userprops secret}A{\\v hidden}B{\\*\\shppict{\\pict\\pngblip\\picwgoal1500\\pichgoal750 89504e470d0a1a0a}}'
    + '{\\nonshppict{\\pict\\wmetafile8 0102}}{\\pict\\emfblip 0102}{\\object{\\*\\objdata \\bin4 {}\\}}{\\result C}}\\u65?\\uc0\\u66 D\\par}';
  const result = readRtf(bytes(rtf));
  assert.equal(result.text, 'ABCABD');
  assert.equal(result.images, 1);
  assert.match(result.html!, new RegExp(`^<p>AB<img src="data:image/png;base64,${btoa(String.fromCharCode(...png))}" alt="picture 1" width="100" height="50">CABD</p>$`));
  assert.deepEqual(result.notes, ['pictures other than PNG and JPEG (such as WMF and EMF) are left out']);
  assert.throws(() => readRtf(bytes('hello')), /not RTF/);
  // Unbalanced or cut-off RTF does not crash.
  assert.equal(readRtf(bytes('{\\rtf1 {\\b open {\\i deeper')).text, 'open deeper');
  // A cut-off \'h escape is dropped; the digit after it stays as text.
  assert.equal(readRtf(bytes("{\\rtf1 x\\'4")).text, 'x4');
});

test('a .msg whose compressed RTF body is damaged falls back to the plain text with a note', async () => {
  const utf16 = (text: string) => Uint8Array.from([...text].flatMap((ch) => [ch.charCodeAt(0) & 0xff, ch.charCodeAt(0) >> 8]));
  const damaged = hex(LZFU_EXAMPLE);
  damaged[40] = damaged[40]! ^ 1;
  const msg = writeCfb({ '__substg1.0_0037001F': utf16('Hi'), '__substg1.0_1000001F': utf16('plain body'), '__substg1.0_10090102': damaged, '__properties_version1.0': new Uint8Array(32) });
  const result = await call('msg-viewer', { input: { name: 'x.msg', type: '', bytes: msg } });
  assert.match(result.text, /Note: the formatted \(RTF\) body could not be read \(the compressed RTF is corrupt: its CRC is 0xa7c7c5f1 but the data gives 0x[0-9a-f]{8}\); the plain-text body is shown\n\nplain body$/);
  const pdf = await call('eml-to-pdf', { input: { name: 'x.msg', type: '', bytes: msg } });
  assert.equal((pdf.data as { bodySource: string }).bodySource, 'text');
  // A PR_HTML property wins over the RTF body.
  const both = writeCfb({ '__substg1.0_10130102': bytes('<p>from PR_HTML</p>'), '__substg1.0_10090102': compressRtf(bytes('{\\rtf1 from RTF}')), '__properties_version1.0': new Uint8Array(32) });
  const viewed = await call('msg-viewer', { input: { name: 'y.msg', type: '', bytes: both }, saveBody: true });
  assert.equal((viewed.data as { htmlSource: string }).htmlSource, 'html');
  // The saved body is a page of its own, holding the sanitised HTML.
  assert.equal(new TextDecoder().decode(viewed.files![0]!.bytes), '<!DOCTYPE html>\n<meta charset="utf-8">\n<title>Message</title>\n<p>from PR_HTML</p>\n');
});

test('rtf-to-text reads a MELA (uncompressed) body and an .rtf file with \\fromhtml1 when told to convert', async () => {
  const stored = compressRtf(bytes('{\\rtf1\\ansi Stored {\\i as is}.\\par}'), 'MELA');
  const result = await call('rtf-to-text', { input: { name: 'body.bin', type: '', bytes: stored }, save: true });
  assert.equal(result.text, 'Stored as is.');
  assert.equal(result.files![0]!.name, 'body.txt');
  assert.deepEqual((result.data as { compressed: unknown }).compressed, { type: 'MELA', compressedBytes: stored.length, rawBytes: 35, crc: '0x00000000' });
});

const html = (rtf: string) => readRtf(bytes(rtf)).html;

test('ordinary RTF: nested tables, merges that cross rows, rows left open, and a footnote in a cell', () => {
  // \itap2 with \nestcell and \nestrow (row properties in \*\nesttableprops); \nonesttables is the stand-in for old readers.
  assert.equal(html('{\\rtf1\\ansi\\trowd\\cellx2000\\cellx4000\\pard\\intbl A\\cell \\pard\\intbl\\itap2 x\\nestcell y\\nestcell'
    + '{\\*\\nesttableprops\\trowd\\cellx1000\\cellx2000\\nestrow}{\\nonesttables\\par}\\pard\\intbl after\\cell\\row}'),
  '<table style="border-collapse:collapse">\n<colgroup><col style="width:100pt"><col style="width:100pt"></colgroup>\n<tr><td>A</td><td>'
    + '<table style="border-collapse:collapse">\n<colgroup><col style="width:50pt"><col style="width:50pt"></colgroup>\n<tr><td>x</td><td>y</td></tr>\n</table>\n'
    + '<p>after</p></td></tr>\n</table>');
  // A cell merged down; the merged cell's text (empty) is dropped.
  assert.equal(html('{\\rtf1\\ansi\\trowd\\clvmgf\\cellx1000\\cellx2000\\intbl a\\cell b\\cell\\row\\trowd\\clvmrg\\cellx1000\\cellx2000\\intbl\\cell c\\cell\\row}'),
    '<table style="border-collapse:collapse">\n<colgroup><col style="width:50pt"><col style="width:50pt"></colgroup>\n'
    + '<tr><td rowspan="2">a</td><td>b</td></tr>\n<tr><td>c</td></tr>\n</table>');
  // A document that ends without \row still shows its cells.
  assert.match(html('{\\rtf1\\ansi\\trowd\\cellx1000\\cellx2000\\intbl a\\cell b\\cell}')!, /<tr><td>a<\/td><td>b<\/td><\/tr>/);
  // Cells with no \trowd at all still make a row.
  assert.match(html('{\\rtf1\\ansi\\intbl a\\cell b\\cell\\row}')!, /<tr><td>a<\/td><td>b<\/td><\/tr>/);
  const notes = readRtf(bytes('{\\rtf1\\ansi\\trowd\\cellx1000\\intbl a{\\super\\chftn}{\\footnote{\\super\\chftn} note}\\cell\\row}'));
  assert.match(notes.html!, /<td>a<sup>1<\/sup><\/td>[\s\S]*<hr>\n<ol><li>note<\/li><\/ol>$/);
  assert.equal(notes.text, 'a1\n[1] note');
  assert.equal(notes.tables, 1);
});

test('ordinary RTF: values from the document never reach a style attribute unchecked', () => {
  // A font name with quotes and markup, colours out of range (clamped), indexes past the colour table (no colour) and a huge size.
  const out = html("{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}{\\f1 Ev\\'27il\" x:url(a)</style><script>;}}{\\colortbl;\\red999\\green-5\\blue128;}"
    + '\\f1\\fs99999\\cf1 a<b>{\\cf7 c}{\\cf0\\highlight9 d}\\par}');
  assert.equal(out, '<p><span style="font-family:\'Evil xurlastylescript\';font-size:1638pt;color:#ff0080">a&lt;b&gt;</span>'
    + '<span style="font-family:\'Evil xurlastylescript\';font-size:1638pt">cd</span></p>');
  // Hidden text, field instructions and the \listtext and \pntext stand-ins are not shown.
  assert.equal(readRtf(bytes('{\\rtf1\\ansi a{\\v secret}b{\\listtext 1.\\tab}{\\pntext 2.\\tab}\\par}')).text, 'ab');
});

test('ordinary RTF: \\pn lists, headings from the style sheet or \\outlinelevel, rules and linked pictures', () => {
  assert.equal(html('{\\rtf1\\ansi{\\pntext IV.\\tab}{\\*\\pn\\pnlvlbody\\pnucrm\\pnstart4{\\pntxta .}}one\\par{\\pntext V.\\tab}two\\par\\pard after\\par}'),
    '<ol start="4" type="I"><li>one</li><li>two</li></ol>\n<p>after</p>');
  assert.equal(readRtf(bytes('{\\rtf1\\ansi{\\*\\pn\\pnlvlbody\\pnucrm\\pnstart4}one\\par}')).text, 'IV. one');
  assert.equal(html('{\\rtf1\\ansi{\\stylesheet{\\s0 Normal;}{\\s3\\outlinelevel2 Custom;}{\\s4 Heading 4;}}\\pard\\s3 Three\\par\\pard\\s4 Four\\par\\pard\\outlinelevel0 One\\par\\pard\\outlinelevel9 Body\\par}'),
    '<h3>Three</h3>\n<h4>Four</h4>\n<h1>One</h1>\n<p>Body</p>');
  assert.equal(html('{\\rtf1\\ansi x\\par\\pard\\brdrb\\brdrs\\brdrw10\\par y\\par}'), '<p>x</p>\n<hr>\n<p>y</p>');
  // A linked picture is only mentioned: no img, and its address does not appear in the HTML.
  const linked = readRtf(bytes('{\\rtf1\\ansi before {\\field{\\*\\fldinst INCLUDEPICTURE "http://example.com/track.png" \\\\d}{\\fldrslt }} after\\par}'));
  assert.equal(linked.html, '<p>before  after</p>');
  assert.deepEqual(linked.notes, ['a linked picture (http://example.com/track.png) is not fetched; only a copy stored in the document is shown']);
  // A link to anything but http, https or mailto keeps only its text.
  assert.equal(html('{\\rtf1\\ansi{\\field{\\*\\fldinst HYPERLINK "javascript:alert(1)"}{\\fldrslt click}}\\par}'), '<p>click</p>');
});

test('ordinary RTF: list numbering continues across other paragraphs and restarts per list', () => {
  const lists = '{\\*\\listtable{\\list{\\listlevel\\levelnfc0\\levelstartat1}\\listid1}{\\list{\\listlevel\\levelnfc2\\levelstartat1}\\listid2}}'
    + '{\\*\\listoverridetable{\\listoverride\\listid1\\ls1}{\\listoverride\\listid2\\ls2}}';
  const result = readRtf(bytes(`{\\rtf1\\ansi${lists}\\pard\\ls1 a\\par b\\par\\pard note\\par\\pard\\ls1 c\\par\\pard\\ls2 i\\par\\pard\\ls9 unknown\\par}`));
  assert.equal(result.html, '<ol><li>a</li><li>b</li></ol>\n<p>note</p>\n<ol start="3"><li>c</li></ol>\n<ol type="i"><li>i</li></ol>\n<ul><li>unknown</li></ul>');
  assert.equal(result.text, '1. a\n2. b\nnote\n3. c\ni. i\n• unknown');
});

test('rtf-to-html: encapsulated HTML keeps its formatting but loses scripts, handlers, styles and unsafe links', async () => {
  const spec = await call('rtf-to-html', { input: { name: 'spec.rtf', type: 'application/rtf', bytes: bytes(SPEC_RTF) } });
  assert.match(spec.text!, /^<p class="MsoNormal">Note the line break inside a P tag\. <b>This is a bold text<\/b> <\/p>/);
  assert.ok(!/style>|<head|MsoNormal \{/.test(spec.text!), spec.text);
  const html = '<p onclick="x()">Hi <a href="javascript:alert(1)">a</a> <a href="https://e.com/?a=1&amp;b=2">b</a>'
    + '<img src="x" onerror="alert(1)"><span style="color:red">c</span><span style="background:url(http://t/)">d</span></p>'
    + '<script>alert(1)</script><iframe src="https://e.com"></iframe><svg><script>alert(2)</script></svg><scr<script>ipt>x</p>';
  const rtf = `{\\rtf1\\ansi\\fromhtml1 {\\*\\htmltag ${html.replace(/[{}\\]/g, '\\$&')}}}`;
  const result = await call('rtf-to-html', { input: { name: 'evil.rtf', type: 'application/rtf', bytes: bytes(rtf) }, save: true });
  assert.equal((result.data as { source: string }).source, 'html');
  assert.ok(!/<script|<iframe|<svg|onclick|onerror|javascript:|url\(/i.test(result.text!), result.text);
  assert.ok(result.text!.includes('<a href="https://e.com/?a=1&amp;b=2">b</a>'), result.text);
  assert.ok(result.text!.includes('<span style="color:red">c</span><span>d</span>'), result.text);
  assert.ok(!new TextDecoder().decode(result.files![0]!.bytes).includes('<script'));
});

test('rtf-to-html: a stray "}" that closes the document early does not lose the text after it', async () => {
  const result = await call('rtf-to-html', { input: { name: 'junk.rtf', type: 'application/rtf', bytes: bytes('{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}junk;}}\\f0 text\\par}') } });
  assert.equal(result.text, '<p><span style="font-family:\'Arial\'">text</span></p>');
  assert.equal((await call('rtf-to-html', { input: { name: 'ok.rtf', type: 'application/rtf', bytes: bytes('{\\rtf1\\ansi text\\par}  \r\n\0') } })).text, '<p>text</p>');
});
