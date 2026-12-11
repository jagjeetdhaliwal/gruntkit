import { defineTool, type Tool } from '../registry.ts';
import { djvuToPdf } from '../engines/pdf/djvu.ts';
import { pdfLinearize } from '../engines/pdf/linearize.ts';

// PDF tools on engines loaded when they run: qpdf (WebAssembly) and DjVu.js (GPL, fetched separately).
export const pdfEngineTools: Tool[] = [
  defineTool(pdfLinearize, { id: 'pdf-linearize', name: 'Linearize PDF (Fast Web View)', category: 'pdf',
    description: 'Linearise a PDF for fast web view with qpdf, so browsers show the first page before the whole file has downloaded. The pages and content stay as they are.',
    keywords: ['linearize pdf', 'fast web view', 'optimize pdf for web', 'web optimized pdf', 'qpdf linearize', 'byte serving'] }),
  defineTool(djvuToPdf, { id: 'djvu-to-pdf', name: 'DjVu to PDF', category: 'pdf',
    description: 'Convert a DjVu book or scan to PDF on your device: each page is drawn by DjVu.js and placed at its own resolution, so the paper size stays the same.',
    keywords: ['djvu to pdf', 'convert djvu', 'open djvu', 'djv to pdf', 'djvu converter', 'djvu reader'] }),
];
