import type { Examples } from './types.ts';
import { addFixture } from './fixtures.ts';

// qpdf is WebAssembly installed with Gruntkit. DjVu.js is GPL-2.0-or-later and fetched separately
// (scripts/fetch-djvu.ts); where it has not been, the djvu-to-pdf examples skip.

// A two-page DjVu made for Gruntkit with DjVu.js's own IW44 encoder: a 48 x 32 page and a 32 x 48 page, both at 100 DPI.
addFixture('djvu', async () => ({
  name: 'pamphlet.djvu', type: 'image/vnd.djvu',
  bytes: Uint8Array.from(atob('QVQmVEZPUk0AAAFOREpWTURJUk0AAAAbgQACAAAANAAAANz///C/OHsd7H+M0fuBAcl5AEZPUk0AAACgREpWVUlORk8AAAAKADAAIBgAZAAWAUJHNDQAAACCAGQBAgAwACAA/LL+syDPVSvnY+sC///BZvmcFekBU9HuKyB9lGa5VQAXCuJnHFISRmUorIUHk2vnOaGykGYEGYEGYDbjTQf7idBE6CJ0OF4MpEkSWidq4y4XEspPtr////y8O2AXjq5GBfPXlgqldBNTuJrxZ11jrrHXWQ21RNP8X0ZPUk0AAAB2REpWVUlORk8AAAAKACAAMBgAZAAWAUJHNDQAAABYAGQBAgAgADAA7rqui7tX////88TRD+wnv6MFAVwnOVWbNt6ByaLtgFWZhrC9VvHex9cJK1//U3YSfDl+vh22T0QihksB+ZLPwKBOpl79buaEDYSyVJ4jBw=='), (c) => c.charCodeAt(0)),
}));

export const pdfEngineExamples: Examples = {
  'pdf-linearize': [
    { args: { input: { fixture: 'pdf' } }, expect: { files: { count: 1, type: 'application/pdf', pdfPages: 3, pdfText: ['Page one', 'Page three'], contains: ['/Linearized 1'] }, data: { file: 'sample-web.pdf', pages: 3, wasLinearized: false, linearized: true, warnings: [] } },
      source: 'the result passes qpdf --check-linearization' },
    { title: 'a password-protected PDF keeps its password', args: { input: { fixture: 'pdf-security-apple-aes128' }, password: 'open-sesame' },
      expect: { files: { count: 1, pdfLocked: true, pdfPassword: 'open-sesame', pdfPages: 1 }, data: { pages: 1, linearized: true } }, source: 'input written by macOS Quartz; output opened with pdf.js' },
    { title: 'without its password', args: { input: { fixture: 'pdf-security-apple-aes128' } }, expect: { error: 'needs a password to open' } },
    { title: 'not a PDF', args: { input: { fixture: 'txt' } }, expect: { error: 'is not a PDF' } },
  ],
  'djvu-to-pdf': [
    { args: { input: { fixture: 'djvu' } }, expect: { files: { count: 1, type: 'application/pdf', pdfPages: 2 }, data: { file: 'pamphlet.pdf', pages: 2, djvuPages: 2, converted: [{ page: 1, widthPx: 48, heightPx: 32, dpi: 100, widthPt: 34.56, heightPt: 23.04 }, { page: 2, widthPx: 32, heightPx: 48, dpi: 100, widthPt: 23.04, heightPt: 34.56 }] } },
      source: '48 pixels at 100 DPI is 0.48 inch, 34.56 points' },
    { title: 'page 2 only, as PNG', args: { input: { fixture: 'djvu' }, pages: '2', format: 'png' }, expect: { files: { pdfPages: 1 }, data: { pages: 1, converted: [{ page: 2 }] } } },
    { title: 'not a DjVu file', args: { input: { fixture: 'pdf' } }, expect: { error: 'is not a DjVu document' } },
  ],
};
