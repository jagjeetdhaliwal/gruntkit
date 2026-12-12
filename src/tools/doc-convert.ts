import { defineTool, type Tool } from '../registry.ts';
import { documentConvert, fileConverter, textConverter } from '../engines/pandoc/convert.ts';

// Document conversion with pandoc: one converter for every pair of formats, and the
// common pairs as tools of their own. Pandoc runs as a separate program (see
// src/engines/pandoc/), never as part of Gruntkit's code.
const fromDocx = fileConverter('docx');
const fromOdt = fileConverter('odt');
const fromMarkdown = textConverter('markdown', 'HTML tags in it are kept, as Markdown allows.');
// A Word, ODT or EPUB result is always a whole document, its lines never wrapped, and always a file.
const asFile = { standalone: true, wrap: 'none', save: false };

export const docConvertTools: Tool[] = [
  defineTool(documentConvert, { id: 'document-converter', name: 'Document Converter', category: 'text',
    description: 'Convert a document between Markdown, HTML, LaTeX, Word, ODT, EPUB, reStructuredText, Org, MediaWiki, AsciiDoc, Typst and about 30 more formats with pandoc 3.14. Paste text or give a file; Word, ODT, EPUB and PowerPoint come out as files.',
    keywords: ['pandoc', 'pandoc online', 'convert document', 'file converter', 'markup converter', 'docx', 'latex', 'epub', 'rst', 'asciidoc', 'typst'] }),
  defineTool(documentConvert, { id: 'markdown-to-docx', name: 'Markdown to Word', category: 'text', preset: { from: 'markdown', to: 'docx', ...asFile },
    description: 'Turn Markdown into a Word .docx with real headings, lists, tables, links, footnotes and code blocks, using pandoc. Pictures given as data: URLs are embedded; linked ones are left out.',
    keywords: ['md to docx', 'markdown to word', 'convert markdown to word', 'markdown docx'] }),
  defineTool(documentConvert, { id: 'latex-to-docx', name: 'LaTeX to Word', category: 'text', preset: { from: 'latex', to: 'docx', ...asFile },
    description: 'Turn a LaTeX document into a Word .docx with pandoc: sections, lists, tables, footnotes, and equations as editable Word equations. \\input files are not read.',
    keywords: ['tex to docx', 'latex to word', 'convert latex to word', 'overleaf to word', 'equations to word'] }),
  defineTool(documentConvert, { id: 'html-to-docx', name: 'HTML to Word', category: 'text', preset: { from: 'html', to: 'docx', ...asFile },
    description: 'Turn an HTML page or fragment into a Word .docx with pandoc: headings, paragraphs, lists, tables, links and emphasis. Style sheets and scripts are ignored; linked pictures are not fetched.',
    keywords: ['html to word', 'web page to word', 'convert html to docx', 'html docx'] }),
  defineTool(fromOdt, { id: 'odt-to-docx', name: 'ODT to Word', category: 'text', preset: { from: 'odt', to: 'docx', ...asFile },
    description: 'Convert an OpenDocument .odt (LibreOffice Writer, OpenOffice) to a Word .docx with pandoc, keeping headings, lists, tables, notes and pictures; page layout and fonts are not kept.',
    keywords: ['odt to word', 'libreoffice to word', 'opendocument to docx', 'convert odt'] }),
  defineTool(fromDocx, { id: 'docx-to-odt', name: 'Word to ODT', category: 'text', preset: { from: 'docx', to: 'odt', ...asFile },
    description: 'Convert a Word .docx to an OpenDocument .odt for LibreOffice or OpenOffice with pandoc, keeping headings, lists, tables, notes and pictures; page layout and fonts are not kept.',
    keywords: ['word to odt', 'docx to libreoffice', 'docx to opendocument', 'convert docx to odt'] }),
  defineTool(fromDocx, { id: 'docx-to-latex', name: 'Word to LaTeX', category: 'text', preset: { from: 'docx', to: 'latex' },
    description: 'Turn a Word .docx into LaTeX with pandoc: sections, lists, tables, footnotes, links and Word equations as LaTeX maths. Pictures come back as files beside it.',
    keywords: ['docx to tex', 'word to latex', 'convert word to latex', 'word equations to latex'] }),
  defineTool(documentConvert, { id: 'rst-to-markdown', name: 'reStructuredText to Markdown', category: 'text', preset: { from: 'rst', to: 'gfm' },
    description: 'Convert reStructuredText (Sphinx, Python docs) to GitHub Markdown with pandoc: headings, lists, tables, code blocks, links and notes.',
    keywords: ['rst to md', 'restructuredtext to markdown', 'sphinx to markdown', 'convert rst'] }),
  defineTool(documentConvert, { id: 'org-to-markdown', name: 'Org Mode to Markdown', category: 'text', preset: { from: 'org', to: 'gfm' },
    description: 'Convert an Emacs Org mode file to GitHub Markdown with pandoc: headings, lists, check boxes, tables, links, code blocks and emphasis.',
    keywords: ['org to md', 'emacs org to markdown', 'orgmode to markdown', 'convert org file'] }),
  defineTool(documentConvert, { id: 'mediawiki-to-markdown', name: 'MediaWiki to Markdown', category: 'text', preset: { from: 'mediawiki', to: 'gfm' },
    description: 'Convert MediaWiki markup (Wikipedia and wiki pages) to GitHub Markdown with pandoc: headings, lists, tables, links and emphasis. Templates are dropped.',
    keywords: ['wiki to markdown', 'wikipedia to markdown', 'wikitext to markdown', 'convert mediawiki'] }),
  defineTool(documentConvert, { id: 'markdown-to-latex', name: 'Markdown to LaTeX', category: 'text', preset: { from: 'markdown', to: 'latex' },
    description: 'Turn Markdown into LaTeX with pandoc: sections, lists, tables, footnotes, links, code and $maths$. Tick standalone for a whole document with its preamble.',
    keywords: ['md to tex', 'markdown to tex', 'convert markdown to latex', 'markdown latex'] }),
  defineTool(fromMarkdown, { id: 'markdown-to-epub', name: 'Markdown to EPUB', category: 'files', preset: { from: 'markdown', to: 'epub', standalone: true, wrap: 'none', save: false },
    description: 'Make an EPUB 3 e-book from Markdown text or a .md file with pandoc: each top-level heading starts a chapter, with the title you give and an optional contents page. Other formats (Word, LaTeX) go through document-converter.',
    keywords: ['md to epub', 'markdown ebook', 'write an ebook in markdown', 'markdown to kindle'] }),
];
