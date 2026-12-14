import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeCfb, type CfbInput } from '../engines/files/cfb.ts';
import { compressRtf } from '../engines/office/rtf-compressed.ts';
import { addFixture } from './fixtures.ts';
import { RTF_NESTED, RTF_TABLE } from './rtf-samples.ts';
import type { Examples } from './types.ts';

const utf8 = (text: string) => new TextEncoder().encode(text);
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
// A 1 x 1 PNG.
const DOT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

// A multipart email: plain text and HTML alternatives, the HTML in ISO-8859-1 quoted-printable with a
// picture by Content-ID, a script and a style sheet, an RFC 2047 subject and sender, and an attachment
// whose name is given the RFC 2231 way.
const EML = [
  'From: =?UTF-8?Q?Ren=C3=A9e_Dupont?= <renee@example.org>',
  'To: Ada Lovelace <ada@example.com>,',
  ' bob@example.com',
  'Cc: grace@example.com',
  `Subject: =?UTF-8?B?${base64(utf8('Quarterly report – draft'))}?=`,
  'Date: Tue, 05 Mar 2024 09:30:00 +0100',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="mix"',
  '',
  '--mix',
  'Content-Type: multipart/alternative; boundary="alt"',
  '',
  '--alt',
  'Content-Type: text/plain; charset=utf-8',
  'Content-Transfer-Encoding: quoted-printable',
  '',
  'Hello Ada,',
  '',
  'The figures are attached. Caf=C3=A9 at 10?',
  '--alt',
  'Content-Type: multipart/related; boundary="rel"',
  '',
  '--rel',
  'Content-Type: text/html; charset=iso-8859-1',
  'Content-Transfer-Encoding: quoted-printable',
  '',
  '<html><head><title>ignored</title><style>p { color: red }</style></head><body><p>Hello <b>Ada</b>,</p><p>The figures are attached. Caf=E9 at =',
  '10?</p><p><img src=3D"cid:logo@example.org" alt=3D"logo"></p><script>alert(1)</script></body></html>',
  '--rel',
  'Content-Type: image/png',
  'Content-Transfer-Encoding: base64',
  'Content-ID: <logo@example.org>',
  '',
  DOT,
  '--rel--',
  '--alt--',
  '--mix',
  'Content-Type: text/csv; name="figures.csv"',
  "Content-Disposition: attachment; filename*=UTF-8''q1%E2%80%93figures.csv",
  'Content-Transfer-Encoding: base64',
  '',
  base64(utf8('region,total\nNorth,120\n')),
  '--mix--',
  '',
].join('\r\n');
addFixture('eml', async () => ({ name: 'report.eml', type: 'message/rfc822', bytes: utf8(EML) }));

// An Outlook message: properties as UTF-16 streams, two recipients, a small and a large attachment.
const utf16 = (text: string) => {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) { out[i * 2] = text.charCodeAt(i) & 0xff; out[i * 2 + 1] = text.charCodeAt(i) >> 8; }
  return out;
};
/** A __properties_version1.0 stream: a header of `head` bytes, then 16-byte entries. */
function properties(head: number, entries: [type: number, id: number, value: bigint][]): Uint8Array {
  const out = new Uint8Array(head + entries.length * 16);
  const view = new DataView(out.buffer);
  entries.forEach(([type, id, value], i) => {
    const at = head + i * 16;
    view.setUint16(at, type, true);
    view.setUint16(at + 2, id, true);
    view.setUint32(at + 4, 6, true);
    view.setBigUint64(at + 8, value, true);
  });
  return out;
}
const fileTime = (iso: string) => (BigInt(Date.parse(iso)) + 11_644_473_600_000n) * 10_000n;
const s = (id: string, text: string): [string, Uint8Array] => [`__substg1.0_${id}001F`, utf16(text)];
const MSG: CfbInput = {
  ...Object.fromEntries([s('0037', 'Lunch on Friday'), s('0C1A', 'Grace Hopper'), s('5D01', 'grace@example.com'), s('0E04', 'Ada Lovelace'), s('1000', 'Shall we meet at noon?\r\nGrace')]),
  '__properties_version1.0': properties(32, [[0x0040, 0x0039, fileTime('2024-03-01T12:00:00Z')]]),
  '__recip_version1.0_#00000000': { ...Object.fromEntries([s('3001', 'Ada Lovelace'), s('39FE', 'ada@example.com')]), '__properties_version1.0': properties(8, [[0x0003, 0x0c15, 1n]]) },
  '__recip_version1.0_#00000001': { ...Object.fromEntries([s('3001', 'Alan Turing'), s('39FE', 'alan@example.com')]), '__properties_version1.0': properties(8, [[0x0003, 0x0c15, 2n]]) },
  '__attach_version1.0_#00000000': { ...Object.fromEntries([s('3707', 'menu.txt'), s('370E', 'text/plain')]), '__substg1.0_37010102': utf8('Soup\nBread\n'), '__properties_version1.0': properties(8, [[0x0003, 0x3705, 1n]]) },
  // Over 4096 bytes, so it is stored in ordinary sectors rather than the mini stream.
  '__attach_version1.0_#00000001': { ...Object.fromEntries([s('3707', 'big.bin')]), '__substg1.0_37010102': Uint8Array.from({ length: 5000 }, (_, i) => i % 251), '__properties_version1.0': properties(8, [[0x0003, 0x3705, 1n]]) },
};
addFixture('msg', async () => ({ name: 'lunch.msg', type: 'application/vnd.ms-outlook', bytes: writeCfb(MSG) }));

// RTF samples. Byte strings: one character per byte, so \'hh escapes and 8-bit text stay as written.
const latin1 = (text: string) => Uint8Array.from(text, (ch) => ch.charCodeAt(0) & 0xff);

/** HTML encapsulated in RTF the way Outlook writes it ([MS-OXRTFEX] 2.1.3.1): \fromhtml1, \*\htmltag groups and \htmlrtf. */
export const RTF_FROM_HTML = [
  '{\\rtf1\\ansi\\ansicpg1252\\fromhtml1 \\deff0{\\fonttbl{\\f0\\fswiss\\fcharset0 Arial;}{\\f1\\fmodern Courier New;}}',
  '{\\colortbl\\red0\\green0\\blue0;}',
  '{\\*\\htmltag19 <html>}{\\*\\htmltag34 <head>}{\\*\\htmltag177 <title>ignored</title>}{\\*\\htmltag241 <style>p \\{ color: red \\}</style>}{\\*\\htmltag41 </head>}',
  '{\\*\\htmltag50 <body>}\\htmlrtf {\\htmlrtf0',
  "{\\*\\htmltag64 <p>}\\htmlrtf {\\htmlrtf0 Hello {\\*\\htmltag84 <b>}\\htmlrtf {\\b \\htmlrtf0 Ada\\htmlrtf }\\htmlrtf0 {\\*\\htmltag92 </b>}, the caf\\'e9 budget is \\u8364?120.\\htmlrtf\\par}\\htmlrtf0",
  '{\\*\\htmltag72 </p>}',
  '{\\*\\htmltag64 <p>}\\htmlrtf {\\htmlrtf0 See {\\*\\htmltag84 <a href="https://example.com/budget">}\\htmlrtf {\\htmlrtf0 the sheet\\htmlrtf }\\htmlrtf0 {\\*\\htmltag92 </a>}.\\htmlrtf\\par}\\htmlrtf0',
  '{\\*\\htmltag72 </p>}{\\*\\htmltag84 <script>alert(1)</script>}',
  '\\htmlrtf }\\htmlrtf0 {\\*\\htmltag58 </body>}{\\*\\htmltag27 </html>}}',
].join('\r\n');

/** Ordinary RTF: Windows-1252 and Windows-1250 escapes, \u escapes (one a surrogate pair), bold, italic, underline, a link field, a tab and a line break. */
export const RTF_NATIVE = [
  '{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\fswiss\\fcharset0 Arial;}{\\f1\\fswiss\\fcharset238 Arial CE;}}{\\colortbl;\\red255\\green0\\blue0;}',
  '{\\info{\\title Hidden title}}{\\*\\generator Sample 1.0;}',
  "\\pard\\f0 Caf\\'e9 for \\'805, {\\b bold}, {\\i italic} and {\\ul underlined}.\\par",
  "{\\f1 Za\\'bf\\'f3\\'b3\\'e6} \\u8364? \\u-10179?\\u-8704? \\line second line\\tab tabbed\\par",
  '{\\field{\\*\\fldinst HYPERLINK "https://example.com/?a=1&b=2"}{\\fldrslt example}} <not a tag>\\par}',
].join('\r\n');

/** [MS-OXRTFCP] section 3.1.1: "{\rtf1\ansi\ansicpg1252\pard hello world}" CR LF, compressed. */
export const LZFU_EXAMPLE = '2d 00 00 00 2b 00 00 00 4c 5a 46 75 f1 c5 c7 a7 03 00 0a 00 72 63 70 67 31 32 35 42 32 0a f3 20 68 65 6c 09 00 20 62 77 05 b0 6c 64 7d 0a 80 0f a0';
const fromHex = (hex: string) => Uint8Array.from(hex.split(' '), (h) => parseInt(h, 16));

addFixture('rtf', async () => ({ name: 'sample.rtf', type: 'application/rtf', bytes: latin1(RTF_NATIVE) }));
addFixture('rtf-html', async () => ({ name: 'encapsulated.rtf', type: 'application/rtf', bytes: latin1(RTF_FROM_HTML) }));
addFixture('rtf-compressed', async () => ({ name: 'body.bin', type: 'application/octet-stream', bytes: fromHex(LZFU_EXAMPLE) }));
addFixture('rtf-bad-crc', async () => {
  const bytes = fromHex(LZFU_EXAMPLE);
  bytes[40] = bytes[40]! ^ 0x01;
  return { name: 'damaged.bin', type: 'application/octet-stream', bytes };
});

/** An Outlook message whose only body is PR_RTF_COMPRESSED (0x1009): no PR_BODY, no PR_HTML. */
const rtfOnlyMsg = (rtf: string): CfbInput => ({
  ...Object.fromEntries([s('0037', 'Budget review'), s('0C1A', 'Grace Hopper'), s('5D01', 'grace@example.com'), s('0E04', 'Ada Lovelace')]),
  '__substg1.0_10090102': compressRtf(latin1(rtf)),
  '__properties_version1.0': properties(32, [[0x0040, 0x0039, fileTime('2024-03-04T09:15:00Z')]]),
  '__recip_version1.0_#00000000': { ...Object.fromEntries([s('3001', 'Ada Lovelace'), s('39FE', 'ada@example.com')]), '__properties_version1.0': properties(8, [[0x0003, 0x0c15, 1n]]) },
});
addFixture('msg-rtf', async () => ({ name: 'budget.msg', type: 'application/vnd.ms-outlook', bytes: writeCfb(rtfOnlyMsg(RTF_FROM_HTML)) }));
addFixture('msg-rtf-native', async () => ({ name: 'notes.msg', type: 'application/vnd.ms-outlook', bytes: writeCfb(rtfOnlyMsg(RTF_NATIVE)) }));
addFixture('msg-rtf-table', async () => ({ name: 'sales.msg', type: 'application/vnd.ms-outlook', bytes: writeCfb(rtfOnlyMsg(RTF_TABLE)) }));
addFixture('msg-rtf-nested', async () => ({ name: 'status.msg', type: 'application/vnd.ms-outlook', bytes: writeCfb(rtfOnlyMsg(RTF_NESTED)) }));

const TABLE_HTML = `<p>Sales by region:</p>
<table style="border-collapse:collapse;margin-left:auto;margin-right:auto">
<colgroup><col style="width:72pt"><col style="width:72pt"><col style="width:72pt"></colgroup>
<tr><td rowspan="2" style="background-color:#ddebf7;text-align:center"><b>Quarter</b></td><td colspan="2" style="background-color:#ddebf7;text-align:center"><b>Sales</b></td></tr>
<tr><td style="background-color:#ddebf7;text-align:center">North</td><td style="background-color:#ddebf7;text-align:center">South</td></tr>
<tr><td style="border-bottom:0.75pt double #000000">Q1</td><td style="border-bottom:0.75pt double #000000;text-align:right">120</td><td style="border-bottom:0.75pt double #000000;text-align:right">95</td></tr>
</table>
<p>Totals follow.</p>`;

// Five pages of dense text, each about 4 kB saved on its own, for splitting by size.
addFixture('pdf-dense', async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Courier);
  doc.setCreationDate(new Date(Date.UTC(2020, 0, 1)));
  doc.setModificationDate(new Date(Date.UTC(2020, 0, 1)));
  let seed = 1;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let p = 0; p < 5; p++) {
    const page = doc.addPage([612, 792]);
    for (let line = 0; line < 40; line++) {
      let row = '';
      for (let i = 0; i < 80; i++) row += '0123456789abcdef'[Math.floor(next() * 16)];
      page.drawText(row, { x: 20, y: 760 - line * 18, size: 9, font });
    }
  }
  return { name: 'dense.pdf', type: 'application/pdf', bytes: await doc.save({ useObjectStreams: false }) };
});

const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

export const documentsExamples: Examples = {
  'eml-to-pdf': [
    {
      title: 'a multipart email with a picture, a script and an attachment',
      args: { input: { fixture: 'eml' } },
      expect: {
        contains: ['From: Renée Dupont <renee@example.org>\nTo: Ada Lovelace <ada@example.com>, bob@example.com\nCc: grace@example.com\nDate: Tue, 05 Mar 2024 09:30:00 +0100\nSubject: Quarterly report – draft\nBody: HTML\nAttachments: q1–figures.csv (23 bytes)'],
        data: { body: 'html', images: 1, attachments: [{ name: 'q1–figures.csv', type: 'text/csv', bytes: 23 }] },
        files: { count: 1, type: 'application/pdf', pdfText: ['Quarterly report – draft', 'Renée Dupont', 'Hello', 'Ada', 'Café at 10?', '1 attachment', 'q1–figures.csv (text/csv, 23 bytes)'], pdfTextAbsent: ['alert(1)', 'color: red', 'ignored'] },
      },
      source: 'RFC 2045, 2047 and 2231 decoded by hand',
    },
    {
      title: 'the plain-text body, with the attachment returned too',
      args: { input: { fixture: 'eml' }, body: 'text', attachments: true },
      expect: { contains: ['Body: plain text'], files: { count: 2 } },
    },
    {
      title: 'an Outlook .msg works the same way',
      args: { input: { fixture: 'msg' } },
      expect: { contains: ['Subject: Lunch on Friday', 'Body: plain text'], files: { count: 1, type: 'application/pdf', pdfText: ['Lunch on Friday', 'Grace Hopper <grace@example.com>', 'Shall we meet at noon?', '2 attachments', 'menu.txt'] } },
    },
    {
      title: 'an Outlook .msg with only a compressed RTF body',
      args: { input: { fixture: 'msg-rtf' } },
      expect: {
        contains: ['Subject: Budget review\nBody: HTML, recovered from the compressed RTF body'],
        data: { body: 'html', bodySource: 'rtf-html' },
        files: { count: 1, type: 'application/pdf', pdfText: ['Budget review', 'Hello', 'Ada', 'café budget is €120.', 'See', 'the sheet'], pdfTextAbsent: ['alert(1)', 'color: red', 'ignored', 'htmltag', 'htmlrtf'] },
      },
      source: 'MS-OXRTFCP and MS-OXRTFEX; the HTML then takes the same path as any email HTML (no scripts, no CSS, nothing fetched)',
    },
    {
      title: 'an Outlook .msg whose RTF body is a table with merged and shaded cells',
      args: { input: { fixture: 'msg-rtf-table' } },
      expect: {
        contains: ['Body: HTML, converted from the compressed RTF body'],
        data: { body: 'html', bodySource: 'rtf' },
        files: { count: 1, type: 'application/pdf', pdfText: ['Sales by region:', 'Quarter', 'Sales', 'North', 'South', 'Q1', '120', '95', 'Totals follow.'] },
      },
      source: 'the table is laid out with its column widths, colspan, rowspan, shading and centring; checked by rendering the page',
    },
    {
      title: 'an Outlook .msg whose RTF body (from Word) has a table nested in a table cell, with its own borders',
      args: { input: { fixture: 'msg-rtf-nested' } },
      expect: {
        contains: ['Body: HTML, converted from the compressed RTF body'],
        data: { body: 'html', bodySource: 'rtf' },
        files: { count: 1, type: 'application/pdf', pdfPages: 1, pdfText: ['Project status, week 12', 'Team', 'Work in progress', 'Platform', 'Item', 'Owner', 'Due', 'Login page', 'Ada', '14 March', 'Search', 'Grace', 'overdue', 'Two items left this week.', 'Design', 'Next review on Friday.'] },
      },
      source: 'the inner table is laid out inside the outer cell with its 0.5pt blue lines, the 1.5pt double line under its header and dotted lines between its rows; checked by rendering the page and in test/table-borders.test.ts',
    },
  ],
  'msg-viewer': [
    {
      title: 'an Outlook message with two attachments',
      args: { input: { fixture: 'msg' } },
      expect: {
        text: 'From: Grace Hopper <grace@example.com>\nTo: Ada Lovelace <ada@example.com>\nCc: Alan Turing <alan@example.com>\nDate: 2024-03-01T12:00:00Z\nSubject: Lunch on Friday\n'
          + 'Attachments: menu.txt (text/plain, 11 bytes), big.bin (application/octet-stream, 4.9 KB)\nBody: plain text\n\nShall we meet at noon?\nGrace',
        data: { hasHtml: false, bodySource: 'text', attachments: [{ name: 'menu.txt', bytes: 11 }, { name: 'big.bin', bytes: 5000 }] },
        files: { count: 2 },
      },
      source: 'MS-OXMSG and MS-CFB; the file is built in memory with a 5000-byte stream outside the mini stream',
    },
    {
      title: 'a message whose only body is compressed RTF holding encapsulated HTML',
      args: { input: { fixture: 'msg-rtf' }, saveBody: true },
      expect: {
        text: 'From: Grace Hopper <grace@example.com>\nTo: Ada Lovelace <ada@example.com>\nDate: 2024-03-04T09:15:00Z\nSubject: Budget review\nAttachments: none\n'
          + 'Body: the text of the HTML, recovered from the compressed RTF body\nNote: body.html: 1 unsafe part removed (scripts, forms, event handlers, unsafe links)\n\nHello Ada, the café budget is €120.\n\nSee the sheet.',
        data: { hasHtml: true, hasText: false, bodySource: 'rtf-html', htmlSource: 'rtf-html' },
        files: { count: 1, type: 'text/html', contains: ['<p>Hello <b>Ada</b>, the café budget is €120.</p><p>See <a href="https://example.com/budget">the sheet</a>.</p>'] },
      },
      source: 'PR_RTF_COMPRESSED decompressed by MS-OXRTFCP and de-encapsulated by MS-OXRTFEX 2.2.3.2; the sample is written by hand',
    },
    {
      title: 'a message whose only body is ordinary RTF',
      args: { input: { fixture: 'msg-rtf-native' } },
      expect: {
        contains: ['Body: plain text, from the compressed RTF body; formatted body: HTML, converted from the compressed RTF body\n\nCafé for €5, bold, italic and underlined.\nZażółć € 😀\nsecond line\ttabbed\nexample <not a tag>'],
        data: { bodySource: 'rtf-text', htmlSource: 'rtf' },
      },
    },
    {
      title: 'a message whose RTF body is a table: tab-separated in the text, a real table in the saved HTML',
      args: { input: { fixture: 'msg-rtf-table' }, saveBody: true },
      expect: {
        contains: ['\n\nSales by region:\nQuarter\tSales\n\tNorth\tSouth\nQ1\t120\t95\nTotals follow.'],
        data: { bodySource: 'rtf-text', htmlSource: 'rtf' },
        files: { count: 1, type: 'text/html', contains: [TABLE_HTML] },
      },
    },
    {
      title: 'an .eml, with the body saved as a file',
      args: { input: { fixture: 'eml' }, attachments: false, saveBody: true },
      expect: { contains: ['Subject: Quarterly report – draft', 'Attachments: q1–figures.csv (text/csv, 23 bytes)', 'The figures are attached. Café at 10?'], files: { count: 1, type: 'text/html', contains: ['<img src="data:image/png;base64,iVBORw0KGgo', 'alt="logo"'] } },
    },
  ],
  'rtf-to-html': [
    {
      title: 'ordinary RTF: code pages 1252 and 1250, \\u escapes, bold, italic, underline, a link, a tab and a line break',
      args: { input: { fixture: 'rtf' } },
      expect: {
        text: '<p>Café for €5, <b>bold</b>, <i>italic</i> and <u>underlined</u>.</p>\n<p><span style="font-family:\'Arial CE\',sans-serif">Zażółć</span> € 😀 <br>second line&nbsp;&nbsp;&nbsp;&nbsp;tabbed</p>\n'
          + '<p><a href="https://example.com/?a=1&amp;b=2">example</a> &lt;not a tag&gt;</p>',
        data: { source: 'rtf', codepage: 1252, images: 0 },
      },
      source: "Windows-1252 0xE9 = é and 0x80 = €; Windows-1250 (\\fcharset238) 0xBF 0xF3 0xB3 0xE6 = żółć; \\u-10179 \\u-8704 = U+D83D U+DE00 = 😀",
    },
    {
      title: 'HTML that Outlook encapsulated (\\fromhtml1) is recovered, with the script, head and styles taken out',
      args: { input: { fixture: 'rtf-html' } },
      expect: {
        text: '<p>Hello <b>Ada</b>, the café budget is €120.</p><p>See <a href="https://example.com/budget">the sheet</a>.</p>',
        data: { source: 'html' },
      },
      source: 'MS-OXRTFEX 2.2.3.2: \\*\\htmltag content copied, \\htmlrtf regions skipped; then only safe formatting elements kept',
    },
    {
      title: 'the same RTF converted as RTF, ignoring the encapsulated HTML',
      args: { input: { fixture: 'rtf-html' }, encapsulated: false },
      expect: { text: '<p>Hello <b>Ada</b>, the café budget is €120.</p>\n<p>See the sheet.</p>', data: { source: 'rtf' } },
    },
    {
      title: 'a compressed RTF body: the worked example of MS-OXRTFCP section 3.1.1',
      args: { input: { fixture: 'rtf-compressed' }, save: true },
      expect: {
        text: '<p>hello world</p>',
        data: { compressed: { type: 'LZFu', compressedBytes: 49, rawBytes: 43, crc: '0xa7c7c5f1' } },
        files: { count: 1, type: 'text/html', contains: ['<p>hello world</p>'] },
      },
      source: 'MS-OXRTFCP 3.1.1, whose compressed bytes decompress to "{\\rtf1\\ansi\\ansicpg1252\\pard hello world}" CR LF',
    },
    {
      title: 'a table with cells merged across (\\clmgf, \\clmrg) and down (\\clvmgf, \\clvmrg), shading, a double bottom border and a centred row',
      args: { input: { fixture: 'rtf-table' } },
      expect: { text: TABLE_HTML, data: { source: 'rtf', tables: 1 } },
      source: '\\cellx1440 = 1 inch = 72pt; \\clcbpat2 = colour 2 of \\colortbl = #ddebf7; \\brdrw15 = 15 twips = 0.75pt',
    },
    {
      title: 'a table nested in a table cell, saved by Word: \\itap2 cells with \\nestcell, row definitions in \\*\\nesttableprops, coloured double and dotted borders',
      args: { input: { fixture: 'rtf-nested' } },
      expect: {
        contains: [
          '<td style="border-top:0.5pt solid #000000;border-right:0.5pt solid #000000;border-bottom:0.5pt solid #000000;border-left:0.5pt solid #000000"><table style="border-collapse:collapse">\n<colgroup><col style="width:130pt"><col style="width:105pt"><col style="width:85pt"></colgroup>',
          'border-bottom:1.5pt double #4472c4;border-left:0.5pt solid #4472c4;background-color:#d9e2f3"><b>Item</b></td>',
          'border-bottom:0.5pt dotted #4472c4;border-left:0.5pt solid #4472c4">Login page</td>',
          '</table>\n<p>Two items left this week.</p></td></tr>',
        ],
        data: { source: 'rtf', tables: 2 },
      },
      source: '\\brdrw10 = 0.5pt, \\brdrdb\\brdrw30 = a 1.5pt double line, \\brdrdot = dotted; \\cellx2600 to \\cellx4700 = 105pt; \\red68\\green114\\blue196 = #4472c4',
    },
    {
      title: 'nested lists from \\listtable: bullets around a lettered sub-list, then numbers from 3, with the \\listtext markers dropped',
      args: { input: { fixture: 'rtf-lists' } },
      expect: {
        text: '<ul><li>Fruit<ol type="a"><li>Apples</li><li>Pears</li></ol></li><li>Vegetables</li></ul>\n<p>Steps:</p>\n<ol start="3"><li>Wash</li><li>Cut</li></ol>',
      },
      source: '\\levelnfc23 = bullet, \\levelnfc4 = lower-case letter, \\levelnfc0 = decimal; \\levelstartat3',
    },
    {
      title: 'fonts, sizes and colours: serif and monospaced runs, red, highlighted and big blue text, superscript, subscript, small caps and capitals',
      args: { input: { fixture: 'rtf-fonts' } },
      expect: {
        text: `<p>Plain, <span style="font-family:'Times New Roman',serif">serif</span>, <span style="font-family:'Courier New',monospace;font-size:10pt">code</span>, `
          + '<span style="color:#c00000">red</span>, <span style="background-color:#ffff00">marked</span>, <span style="font-size:16pt;color:#0070c0"><b>big blue</b></span>, '
          + 'x<sup>2</sup> H<sub>2</sub>O, <span style="font-variant:small-caps">Small Caps</span> and <span style="text-transform:uppercase">loud</span>.</p>',
      },
      source: '\\fs20 = 10pt and \\fs32 = 16pt (half-points); \\red192\\green0\\blue0 = #c00000',
    },
    {
      title: 'centred, justified and right-aligned paragraphs with indents and spacing',
      args: { input: { fixture: 'rtf-align' } },
      expect: {
        text: '<p style="text-align:center;margin-bottom:12pt">A centred title</p>\n'
          + '<p style="text-align:justify;margin-left:36pt;margin-right:36pt;text-indent:18pt">Justified text fills each line to both margins, except the last line of the paragraph, which stays at the left as usual.</p>\n'
          + '<p style="text-align:right;line-height:1.5">Right, at one and a half lines</p>',
      },
      source: '\\sa240 = 12pt, \\li720 = 36pt, \\fi360 = 18pt; \\sl360\\slmult1 = 360/240 lines',
    },
    {
      title: 'a header, a footer, two footnotes (numbered notes at the end), a page break and a rule',
      args: { input: { fixture: 'rtf-notes' } },
      expect: {
        text: '<p><b>Header:</b></p>\n<p style="text-align:right">Draft</p>\n<hr>\n<p>The sky is blue.<sup>1</sup></p>\n<p>Water is wet.<sup>2</sup></p>\n'
          + '<hr style="page-break-after:always">\n<p>After the break.</p>\n<hr>\n<p>End.</p>\n<hr>\n<p><b>Footer:</b></p>\n<p style="text-align:center">Page 1</p>\n'
          + '<hr>\n<ol><li>Rayleigh scattering.</li><li>Mostly.</li></ol>',
      },
    },
    {
      title: 'a report saved by Word: style sheet headings, a \\listtable list, a header, a bordered table and a mailto link',
      args: { input: { fixture: 'rtf-word' } },
      expect: {
        contains: [
          `<p><b>Header:</b></p>\n<p style="text-align:right">Confidential</p>\n<hr>\n<h1 style="margin-top:12pt"><span style="font-family:'Calibri Light',sans-serif;font-size:16pt;color:#2f5496">Quarterly plan</span></h1>`,
          '<ul><li style="margin-bottom:8pt;line-height:1.08">Ship the reader<ol type="a"><li style="margin-bottom:8pt;line-height:1.08">Write the tests <b>first</b></li></ol></li><li style="margin-bottom:8pt;line-height:1.08">Hire two people</li></ul>',
          `<h2 style="margin-top:2pt"><span style="font-family:'Calibri Light',sans-serif;font-size:13pt;color:#2f5496">Owners</span></h2>`,
          '<td style="border-top:0.25pt solid #000000;border-right:0.25pt solid #000000;border-bottom:0.25pt solid #000000;border-left:0.25pt solid #000000;background-color:#f2f2f2"><b>Task</b></td>',
          '<p style="margin-bottom:8pt;line-height:1.08">Questions to <a href="mailto:ada@example.com"><span style="color:#0000ff"><u>Ada</u></span></a>.</p>',
        ],
        matches: '^(?![\\s\\S]*(Ada Lovelace|Normal|heading 1|Symbol|504b03|wordml|\uf0b7))',
        data: { source: 'rtf', tables: 1, images: 0 },
      },
      source: 'Written by hand after the RTF 1.9.1 specification and the way Word 2016 lays out its files; \\*\\defchp sets Calibri 11pt as the base, so only other runs carry a font',
    },
    {
      title: 'a note saved by WordPad: \\pn bullets and numbers, colours and a centred title',
      args: { input: { fixture: 'rtf-wordpad' } },
      expect: {
        contains: [
          '<p style="text-align:center;margin-bottom:10pt;line-height:1.15"><span style="font-size:16pt"><b>Meeting notes</b></span></p>',
          '<span style="font-size:11pt;color:#ff0000">Alan</span>',
          '<ul><li style="margin-bottom:10pt;line-height:1.15"><span style="font-size:11pt">Budget approved</span></li>',
          '<ol><li style="margin-bottom:10pt;line-height:1.15"><span style="font-size:11pt">Send the minutes</span></li>',
        ],
        matches: '^(?![\\s\\S]*(·|Riched20))',
      },
    },
    {
      title: 'a damaged compressed body is refused',
      args: { input: { fixture: 'rtf-bad-crc' } },
      expect: { error: 'The compressed RTF is corrupt: its CRC is 0xa7c7c5f1 but the data gives 0xb0bcd1b2' },
    },
  ],
  'rtf-to-text': [
    {
      args: { input: { fixture: 'rtf' } },
      expect: { text: 'Café for €5, bold, italic and underlined.\nZażółć € 😀\nsecond line\ttabbed\nexample <not a tag>', data: { source: 'rtf' } },
    },
    {
      title: 'the text of HTML that Outlook encapsulated',
      args: { input: { fixture: 'rtf-html' } },
      expect: { text: 'Hello Ada, the café budget is €120.\n\nSee the sheet.', data: { source: 'html' } },
    },
  ],
  'pdf-to-pptx': [
    {
      args: { input: { fixture: 'pdf' } },
      expect: { contains: ['sample.pptx (3 slides', 'on 8.5 x 11 inch slides'], data: { slides: 3, slideWidthEmu: 7772400, slideHeightEmu: 10058400 }, files: { count: 1, type: PPTX } },
      source: '612 x 792 points at 12,700 EMU per point',
    },
    { title: 'chosen pages as PNG', args: { input: { fixture: 'pdf' }, pages: '3,1', format: 'png', dpi: 72 }, expect: { data: { slides: 2, pages: [1, 3], format: 'png' } } },
  ],
  'pdf-split-by-size': [
    {
      title: 'parts under 8 kB',
      args: { input: { fixture: 'pdf-dense' }, maxMb: 0.008 },
      expect: { contains: ['into 3 parts of at most 0.008 MB'], data: { sourcePages: 5, parts: [{ file: 'dense-part1.pdf', pages: [1, 2], overLimit: false }, { file: 'dense-part2.pdf', pages: [3, 4] }, { file: 'dense-part3.pdf', pages: [5, 5] }] }, files: { count: 3, type: 'application/pdf' } },
    },
    { title: 'a PDF already under the limit stays whole', args: { input: { fixture: 'pdf' }, maxMb: 5 }, expect: { data: { parts: [{ pages: [1, 3] }] }, files: { count: 1, pdfPages: 3 } } },
    { title: 'a page larger than the limit on its own is flagged', args: { input: { fixture: 'pdf-dense' }, maxMb: 0.003 }, expect: { contains: ['OVER THE LIMIT', 'WARNING: 5 pages'], files: { count: 5, pdfPages: 1 } } },
  ],
};
