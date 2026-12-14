import { defineTool, type Tool } from '../registry.ts';
import { docxToHtml, docxToMarkdown, docxToText, odtToText } from '../engines/office/doc-text.ts';

// Word and OpenDocument text documents out as text, HTML or Markdown.
export const officeTextTools: Tool[] = [
  defineTool(docxToText, { id: 'docx-to-text', name: 'Word to Text', category: 'text',
    description: 'Get the plain text out of a Word .docx file: paragraphs, headings, lists, tables row by row, and footnotes at the end, without opening Word.',
    keywords: ['docx to txt', 'word to text', 'extract text from word', 'docx text', 'word document text'] }),
  defineTool(docxToHtml, { id: 'docx-to-html', name: 'Word to HTML', category: 'text',
    description: 'Turn a Word .docx into clean HTML: headings, paragraphs, bold and italic, nested lists, tables and pictures, without Word\'s styling clutter.',
    keywords: ['docx to html', 'word to html', 'convert word to web page', 'clean html from word', 'word to cms'] }),
  defineTool(docxToMarkdown, { id: 'docx-to-markdown', name: 'Word to Markdown', category: 'text',
    description: 'Turn a Word .docx into Markdown for a wiki, docs site or notes app: headings, emphasis, lists, tables, links, quotations, code and footnotes, with pictures saved beside it.',
    keywords: ['docx to markdown', 'word to md', 'convert word to markdown', 'docx to md', 'word to wiki'] }),
  defineTool(odtToText, { id: 'odt-to-text', name: 'ODT to Text', category: 'text',
    description: 'Get the plain text out of an OpenDocument .odt file from LibreOffice Writer, OpenOffice or Google Docs, with lists, tables and notes.',
    keywords: ['odt to txt', 'libreoffice to text', 'opendocument text', 'extract text from odt', 'odt reader'] }),
];
