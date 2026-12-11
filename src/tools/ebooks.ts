import { defineTool, type Tool } from '../registry.ts';
import { cbzToPdf, ebookConvert, epubMetadata, epubToText, textToEpub } from '../engines/ebooks/tools.ts';

export const ebooksTools: Tool[] = [
  defineTool(epubToText, { id: 'epub-to-text', name: 'EPUB to Plain Text', category: 'files',
    description: 'Pull the text out of a DRM-free EPUB in reading order, with chapter titles, for searching, word counts or text-to-speech.',
    keywords: ['epub to txt', 'epub text', 'extract text', 'ebook text', 'word count', 'text to speech'] }),
  defineTool(textToEpub, { id: 'txt-to-epub', name: 'Text or HTML to EPUB', category: 'files',
    description: 'Make an EPUB e-book from plain text, Markdown or HTML: chapters split at headings, with a title, author, contents and an optional cover.',
    keywords: ['txt to epub', 'markdown to epub', 'html to epub', 'make ebook', 'create epub', 'self publish'] }),
  defineTool(epubMetadata, { id: 'epub-metadata-editor', name: 'EPUB Metadata and Cover Editor', category: 'files',
    description: 'See and change an EPUB\'s title, author, language, publisher, date, series and description, or give it a new cover picture.',
    keywords: ['epub metadata', 'edit epub', 'epub cover', 'change title', 'ebook author', 'calibre series'] }),
  defineTool(ebookConvert, { id: 'ebook-converter', name: 'MOBI and FB2 to EPUB', category: 'files',
    description: 'Convert DRM-free MOBI, PRC and FictionBook (FB2) e-books to EPUB, keeping chapters, pictures, the cover and the details.',
    keywords: ['mobi to epub', 'fb2 to epub', 'prc', 'azw', 'kindle', 'fictionbook', 'convert ebook'] }),
  defineTool(cbzToPdf, { id: 'cbz-to-pdf', name: 'Comic to PDF (CBZ, CBR, CB7)', category: 'files',
    description: 'Turn a CBZ, CBR or CB7 comic into a PDF with one page per picture, in natural page order, for e-readers and tablets.',
    keywords: ['cbz to pdf', 'cbr to pdf', 'comic to pdf', 'comic book', 'manga', 'cbz', 'cbr', 'e-reader'] }),
];
