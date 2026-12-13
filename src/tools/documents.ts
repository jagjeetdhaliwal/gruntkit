import { defineTool, type Tool } from '../registry.ts';
import { emailToPdf, emailView } from '../engines/office/email.ts';
import { pdfSplitBySize } from '../engines/pdf/split-size.ts';
import { pdfToPptx } from '../engines/pdf/to-pptx.ts';
import { rtfConvert } from '../engines/office/rtf.ts';
import { pdfTables, pdfToMarkdown } from '../engines/pdf/structure.ts';

// Email files, and PDFs to and from other kinds of document.
export const documentsTools: Tool[] = [
  defineTool(emailToPdf, { id: 'eml-to-pdf', name: 'Email to PDF', category: 'pdf',
    description: 'Turn an email (.eml, or an Outlook .msg) into a PDF: subject, From, To, Cc and Date, then the body (the HTML version laid out with a fixed set of inline styles (alignment, colours, sizes, table widths, shading and borders, and tables nested in tables) but no style sheets, or the plain text; for an Outlook message with only an RTF body, the HTML recovered from it or the RTF converted), then a list of attachments. Pictures inside the message are shown; remote pictures are never fetched. Multipart MIME, base64, quoted-printable and any character set are read. Can return the attachments too.',
    keywords: ['eml to pdf', 'email to pdf', 'save email as pdf', 'msg to pdf', 'outlook to pdf', 'print email', 'mime'] }),
  defineTool(emailView, { id: 'msg-viewer', name: 'Outlook MSG Viewer', category: 'files',
    description: 'Open an Outlook .msg file (or an .eml) without Outlook: shows From, To, Cc, Date, Subject and the body as text, lists the attachments, and returns them as files. The formatted body is taken from the HTML property, or from the compressed RTF body (the HTML Outlook encapsulated in it, or the RTF converted), and can be saved as body.html; the summary says which was used. The compound-file format and the message properties are read here; nothing is sent anywhere.',
    keywords: ['open msg file', 'msg file viewer', 'outlook message', 'extract msg attachments', 'eml viewer', 'read email file'] }),
  defineTool(rtfConvert, { id: 'rtf-to-html', name: 'RTF to HTML', category: 'text', preset: { to: 'html' },
    description: 'Convert an RTF document (Word, WordPad, Outlook) to HTML: paragraphs with alignment, indents and spacing; headings from the style sheet; bullet and numbered lists, nested, with their start numbers; tables with column widths, cells merged across and down, borders and shading, nested tables; fonts, sizes, colours, highlighting, bold, italic, underline, strikethrough, superscript, subscript, small caps and capitals; headers and footers (marked), footnotes as numbered notes at the end, page breaks and rules; http and mailto links; and PNG or JPEG pictures. Styles are written as inline style attributes built only from checked values (colours as #rrggbb, sizes in pt, font names cleaned and quoted). Linked pictures are never fetched, only noted. \\\'hh and \\u characters are decoded in the document\'s code page (Windows 1250 to 1258, Japanese, Chinese, Korean and others). When Outlook encapsulated an HTML email in the RTF (\\fromhtml1), the original HTML is recovered instead, made safe the same way: only formatting elements and checked attributes are kept (scripts, styles, frames, forms, event handlers and non-http links are removed). Also reads a compressed RTF body (LZFu or MELA) taken from an Outlook message.',
    keywords: ['rtf to html', 'rich text format', 'convert rtf', 'wordpad', 'outlook rtf', 'fromhtml', 'compressed rtf', 'lzfu'] }),
  defineTool(rtfConvert, { id: 'rtf-to-text', name: 'RTF to Text', category: 'text', preset: { to: 'text' },
    description: 'Get the plain text out of an RTF document: paragraphs and line breaks kept, list items numbered or bulleted, table cells separated by tabs, headers, footers and footnotes included, formatting, font tables, styles and pictures dropped, characters decoded in the document\'s code page. Recovers the original text or HTML that Outlook encapsulated (\\fromtext, \\fromhtml1), and reads compressed RTF (LZFu or MELA).',
    keywords: ['rtf to txt', 'rtf to plain text', 'strip rtf', 'rich text to text', 'rtf reader', 'open rtf file'] }),
  defineTool(pdfToPptx, { id: 'pdf-to-pptx', name: 'PDF to PowerPoint', category: 'pdf',
    description: 'Turn a PDF into a PowerPoint .pptx with each page as a full-slide picture, on slides the shape of the first page. Good for presenting a PDF; the text on the slides is a picture and cannot be edited.',
    keywords: ['pdf to ppt', 'pdf to powerpoint', 'pdf to slides', 'pdf to presentation', 'pptx', 'keynote', 'google slides'] }),
  defineTool(pdfToMarkdown, { id: 'pdf-to-markdown', name: 'PDF to Markdown', category: 'pdf',
    description: 'Turn the text of a PDF into Markdown, working out headings from larger type, paragraphs from line spacing, bullet and numbered lists, and bold lines, and leaving out page numbers and running heads; good for notes apps and as input to an AI model. Text layer only (no OCR); tables come out as text.',
    keywords: ['pdf to md', 'markdown', 'llm', 'notes', 'obsidian', 'notion', 'extract text with headings'] }),
  defineTool(pdfTables, { id: 'pdf-to-csv', name: 'PDF Tables to CSV', category: 'pdf',
    description: 'Find the tables in a PDF\'s text, lines with text in two or more aligned columns, and save each as a CSV file, or all of them in one. Columns are worked out from where the text sits, so it suits ruled or neatly aligned tables; scanned tables need OCR first.',
    keywords: ['pdf to csv', 'extract tables', 'pdf table', 'pdf to excel', 'bank statement', 'tabula', 'pdf to spreadsheet'] }),
  defineTool(pdfSplitBySize, { id: 'pdf-split-by-size', name: 'Split PDF by Size', category: 'pdf',
    description: 'Split a PDF into consecutive parts that are each under a size in MB, for upload and email limits, with as many pages in each part as fit. Pages are copied unchanged; a page too large on its own becomes a part of its own and is flagged.',
    keywords: ['split pdf by file size', 'pdf under 5mb', 'pdf too large to email', 'upload limit', 'split large pdf', 'mb'] }),
];
