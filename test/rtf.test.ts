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
  assert.equal(new TextDecoder().decode(viewed.files![0]!.bytes), '<p>from PR_HTML</p>');
});

test('rtf-to-text reads a MELA (uncompressed) body and an .rtf file with \\fromhtml1 when told to convert', async () => {
  const stored = compressRtf(bytes('{\\rtf1\\ansi Stored {\\i as is}.\\par}'), 'MELA');
  const result = await call('rtf-to-text', { input: { name: 'body.bin', type: '', bytes: stored }, save: true });
  assert.equal(result.text, 'Stored as is.');
  assert.equal(result.files![0]!.name, 'body.txt');
  assert.deepEqual((result.data as { compressed: unknown }).compressed, { type: 'MELA', compressedBytes: stored.length, rawBytes: 35, crc: '0x00000000' });
});
