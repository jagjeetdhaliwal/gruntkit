import { defineTool, type Tool } from '../registry.ts';
import { emailToPdf, emailView } from '../engines/office/email.ts';
import { pdfSplitBySize } from '../engines/pdf/split-size.ts';
import { pdfToPptx } from '../engines/pdf/to-pptx.ts';

// Email files, and PDFs to and from other kinds of document.
export const documentsTools: Tool[] = [
  defineTool(emailToPdf, { id: 'eml-to-pdf', name: 'Email to PDF', category: 'pdf',
    description: 'Turn an email (.eml, or an Outlook .msg) into a PDF: subject, From, To, Cc and Date, then the body (the HTML version laid out without its CSS, or the plain text), then a list of attachments. Pictures inside the message are shown; remote pictures are never fetched. Multipart MIME, base64, quoted-printable and any character set are read. Can return the attachments too.',
    keywords: ['eml to pdf', 'email to pdf', 'save email as pdf', 'msg to pdf', 'outlook to pdf', 'print email', 'mime'] }),
  defineTool(emailView, { id: 'msg-viewer', name: 'Outlook MSG Viewer', category: 'files',
    description: 'Open an Outlook .msg file (or an .eml) without Outlook: shows From, To, Cc, Date, Subject and the body as text, lists the attachments, and returns them as files. The compound-file format and the message properties are read here; nothing is sent anywhere.',
    keywords: ['open msg file', 'msg file viewer', 'outlook message', 'extract msg attachments', 'eml viewer', 'read email file'] }),
  defineTool(pdfToPptx, { id: 'pdf-to-pptx', name: 'PDF to PowerPoint', category: 'pdf',
    description: 'Turn a PDF into a PowerPoint .pptx with each page as a full-slide picture, on slides the shape of the first page. Good for presenting a PDF; the text on the slides is a picture and cannot be edited.',
    keywords: ['pdf to ppt', 'pdf to powerpoint', 'pdf to slides', 'pdf to presentation', 'pptx', 'keynote', 'google slides'] }),
  defineTool(pdfSplitBySize, { id: 'pdf-split-by-size', name: 'Split PDF by Size', category: 'pdf',
    description: 'Split a PDF into consecutive parts that are each under a size in MB, for upload and email limits, with as many pages in each part as fit. Pages are copied unchanged; a page too large on its own becomes a part of its own and is flagged.',
    keywords: ['split pdf by file size', 'pdf under 5mb', 'pdf too large to email', 'upload limit', 'split large pdf', 'mb'] }),
];
