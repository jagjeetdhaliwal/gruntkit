import type { Examples } from './types.ts';

// The "pdf" fixture is three US Letter pages (612 x 792 pt): 72 dpi gives 612 x 792 px.
export const pdfRenderExamples: Examples = {
  'pdf-to-images': [{ args: { input: { fixture: 'pdf' }, format: 'png', dpi: 72 }, expect: { files: { count: 3, type: 'image/png', image: { width: 612, height: 792 } } } }],
  'pdf-to-png': [{ args: { input: { fixture: 'pdf' }, pages: '2', dpi: 36 }, expect: { files: { count: 1, type: 'image/png', image: { width: 306, height: 396 } } } }],
  'pdf-to-jpg': [{ args: { input: { fixture: 'pdf' }, pages: '1-2', dpi: 72 }, expect: { files: { count: 2, type: 'image/jpeg', image: { width: 612, height: 792 } } } }],
  'pdf-to-webp': [{ args: { input: { fixture: 'pdf' }, pages: '3', dpi: 72 }, expect: { files: { count: 1, type: 'image/webp', image: { width: 612, height: 792 } } } }],
  'pdf-redact': [
    { title: 'by search text', args: { input: { fixture: 'pdf' }, search: 'Page two', dpi: 72 }, expect: { files: { count: 1, type: 'application/pdf', pdfPages: 3, pdfText: ['Page one', 'Page three'], pdfTextAbsent: ['Page two'] } } },
    { title: 'nothing to redact is an error', args: { input: { fixture: 'pdf' }, search: 'not in the file' }, expect: { error: '' } },
  ],
};
