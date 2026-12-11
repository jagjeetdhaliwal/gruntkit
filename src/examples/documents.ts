import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeCfb, type CfbInput } from '../engines/files/cfb.ts';
import { addFixture } from './fixtures.ts';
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
  ],
  'msg-viewer': [
    {
      title: 'an Outlook message with two attachments',
      args: { input: { fixture: 'msg' } },
      expect: {
        text: 'From: Grace Hopper <grace@example.com>\nTo: Ada Lovelace <ada@example.com>\nCc: Alan Turing <alan@example.com>\nDate: 2024-03-01T12:00:00Z\nSubject: Lunch on Friday\n'
          + 'Attachments: menu.txt (text/plain, 11 bytes), big.bin (application/octet-stream, 4.9 KB)\n\nShall we meet at noon?\nGrace',
        data: { hasHtml: false, attachments: [{ name: 'menu.txt', bytes: 11 }, { name: 'big.bin', bytes: 5000 }] },
        files: { count: 2 },
      },
      source: 'MS-OXMSG and MS-CFB; the file is built in memory with a 5000-byte stream outside the mini stream',
    },
    {
      title: 'an .eml, with the body saved as a file',
      args: { input: { fixture: 'eml' }, attachments: false, saveBody: true },
      expect: { contains: ['Subject: Quarterly report – draft', 'Attachments: q1–figures.csv (text/csv, 23 bytes)', 'The figures are attached. Café at 10?'], files: { count: 1, type: 'text/html', contains: ['cid:logo@example.org'] } },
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
