import { defineTool, type Tool } from '../registry.ts';
import { imagesToPdf, markdownToPdf, textToPdf } from '../engines/pdf/create.ts';
import { pdfCompress } from '../engines/pdf/compress.ts';
import { ITEM_SHAPES, documentGenerator } from '../engines/pdf/documents.ts';
import { pdfAttachments, pdfFlatten, pdfImages, pdfMetadata, pdfReport, pdfResave, pdfSize, pdfStripMetadata } from '../engines/pdf/inspect.ts';
import { pdfBooklet, pdfBoxes, pdfNup, pdfResize } from '../engines/pdf/layout.ts';
import { labelMaker } from '../engines/pdf/labels.ts';
import { payslip } from '../engines/pdf/payslip.ts';
import { pdfDuplicate, pdfInterleave, pdfMerge, pdfParity, pdfReorder, pdfReverse, pdfRotate, pdfSelect, pdfSplit } from '../engines/pdf/pages.ts';
import { pdfBates, pdfDateStamp, pdfHeaderFooter, pdfPageNumbers, pdfSign, pdfWatermark } from '../engines/pdf/stamp.ts';
import { pdfCompare, pdfToHtml, pdfToText, pdfWordCount } from '../engines/pdf/text.ts';

const COPIED = 'Pages are copied with their content and annotations; bookmarks, form field definitions and document-level attachments are not carried over.';
const REDRAWN = 'Page content is redrawn exactly, but links, form fields and other annotations are not carried over.';
const LATIN = 'Only Latin text in the Windows-1252 (WinAnsi) character set is supported; other characters are rejected.';
const MONEY = 'Amounts are computed in whole cents: each line is quantity x unit price rounded half away from zero, discount is a percentage of the subtotal, tax a percentage of the subtotal after discount, and shipping is added untaxed.';
const NO_SUMS = { discountPercent: 0, taxPercent: 0, taxLabel: 'Tax', shipping: 0 };

const generator = (id: string, name: string, kind: string, what: string, shape: string, keywords: string[], preset: Record<string, unknown> = {}, sums = true): Tool =>
  defineTool(documentGenerator, {
    id, name, category: 'business', keywords, preset: { kind, ...preset },
    description: `${what} Line items are JSON such as ${shape}. ${sums ? `${MONEY} ` : ''}${LATIN} Returns the PDF and the computed figures.`,
  });

export const pdfTools: Tool[] = [
  // Whole pages
  defineTool(pdfMerge, { id: 'pdf-merge', name: 'Merge PDFs', category: 'pdf',
    description: `Join two or more PDF files into one, in the order given, and return the merged PDF with the page count of each source. ${COPIED}`,
    keywords: ['combine', 'join', 'concatenate', 'append'] }),
  defineTool(pdfSplit, { id: 'pdf-split', name: 'Split PDF', category: 'pdf',
    description: `Split a PDF into several files: one per page, one per fixed number of pages, or one per listed page selection ("1-3;4-6;7-"). ${COPIED}`,
    keywords: ['separate', 'burst', 'chunks', 'divide'] }),
  defineTool(pdfSelect, { id: 'pdf-extract', name: 'Extract PDF Pages', category: 'pdf', preset: { mode: 'extract' },
    description: `Build a new PDF from a page selection such as "1-3,5,8-" (1-based), in the order written, repeats included. ${COPIED}`,
    keywords: ['select pages', 'page range', 'keep pages', 'subset'] }),
  defineTool(pdfSelect, { id: 'pdf-delete-pages', name: 'Delete PDF Pages', category: 'pdf', preset: { mode: 'delete' },
    description: `Remove a page selection such as "2,5-7" (1-based) from a PDF and return the remaining pages in their original order. ${COPIED}`,
    keywords: ['remove pages', 'drop pages', 'page range', 'blank pages'] }),
  defineTool(pdfParity, { id: 'pdf-extract-odd-even', name: 'Extract Odd or Even Pages', category: 'pdf',
    description: `Keep only the odd-numbered (1, 3, 5...) or even-numbered (2, 4, 6...) pages of a PDF. ${COPIED}`,
    keywords: ['odd pages', 'even pages', 'duplex', 'alternate'] }),
  defineTool(pdfReorder, { id: 'pdf-reorder', name: 'Reorder PDF Pages', category: 'pdf',
    description: `Rearrange the pages of a PDF into a new order such as "3,1,2" or "5-1"; every page must be listed exactly once. ${COPIED}`,
    keywords: ['rearrange', 'move pages', 'sort pages', 'organise'] }),
  defineTool(pdfReverse, { id: 'pdf-reverse', name: 'Reverse PDF Pages', category: 'pdf',
    description: `Return a PDF with its pages in reverse order, last page first. ${COPIED}`,
    keywords: ['flip order', 'backwards', 'last to first'] }),
  defineTool(pdfDuplicate, { id: 'pdf-duplicate', name: 'Duplicate PDF Pages', category: 'pdf',
    description: `Repeat selected pages of a PDF so that each appears a given number of times in a row; other pages stay as they are. ${COPIED}`,
    keywords: ['repeat pages', 'copy pages', 'clone'] }),
  defineTool(pdfRotate, { id: 'pdf-rotate', name: 'Rotate PDF Pages', category: 'pdf',
    description: 'Rotate all or selected pages of a PDF clockwise by 90, 180 or 270 degrees by changing each page\'s rotation entry; nothing else in the file is altered.',
    keywords: ['turn', 'orientation', 'landscape', 'portrait', 'upside down'] }),
  defineTool(pdfInterleave, { id: 'pdf-interleave', name: 'Interleave Two PDFs', category: 'pdf',
    description: `Merge a PDF of front sides with a PDF of back sides by alternating their pages (front 1, back 1, front 2...), optionally reading the backs in reverse; leftover pages of the longer file go at the end. ${COPIED}`,
    keywords: ['front and back scans', 'duplex scan', 'alternate', 'collate', 'zip pages'] }),

  // Page geometry
  defineTool(pdfNup, { id: 'pdf-n-up', name: 'N-up PDF', category: 'pdf',
    description: `Place 2, 4, 6, 8, 9 or 16 pages of a PDF on each sheet, scaled to fit a grid, filled left to right and top to bottom. ${REDRAWN}`,
    keywords: ['pages per sheet', '2-up', '4-up', 'handout', 'imposition', 'save paper'] }),
  defineTool(pdfBooklet, { id: 'pdf-booklet', name: 'PDF Booklet', category: 'pdf',
    description: `Impose a PDF for saddle-stitch booklet printing: two pages per landscape sheet side, ordered so the folded stack reads in sequence, padded with blanks to a multiple of four. ${REDRAWN}`,
    keywords: ['imposition', 'saddle stitch', 'fold', 'zine', 'duplex printing'] }),
  defineTool(pdfBoxes, { id: 'pdf-crop', name: 'Crop PDF', category: 'pdf', preset: { mode: 'crop' },
    description: 'Trim the visible area of PDF pages by a number of points from each side, by shrinking the page boxes; content outside the new edge is hidden, not deleted from the file.',
    keywords: ['trim', 'cropbox', 'mediabox', 'cut margins', 'remove borders'] }),
  defineTool(pdfBoxes, { id: 'pdf-margins', name: 'Add PDF Margins', category: 'pdf', preset: { mode: 'margins' },
    description: 'Add blank space around PDF pages by enlarging the page boxes by a number of points on each side; the content keeps its size and position, and is clipped to the old page edge so the new margin is empty.',
    keywords: ['padding', 'white space', 'border', 'binding margin', 'enlarge page'] }),
  defineTool(pdfResize, { id: 'pdf-resize', name: 'Resize PDF Pages', category: 'pdf',
    description: `Change PDF pages to a paper size (A3, A4, A5, Letter, Legal, Tabloid) or a custom size in points, scaling the content to fit and centring it. ${REDRAWN}`,
    keywords: ['page size', 'a4', 'letter', 'scale pages', 'paper size'] }),

  // Stamps
  defineTool(pdfPageNumbers, { id: 'pdf-page-numbers', name: 'Add PDF Page Numbers', category: 'pdf',
    description: `Draw a page number on each selected page, in a corner or centred at the top or bottom, using a format such as "Page {n} of {total}" and a chosen starting number. ${LATIN}`,
    keywords: ['numbering', 'pagination', 'footer', 'page x of y'] }),
  defineTool(pdfHeaderFooter, { id: 'pdf-header-footer', name: 'PDF Header and Footer', category: 'pdf',
    description: `Draw header and footer text on PDF pages in up to six positions (left, centre, right at top and bottom), with {n} for the page number and {total} for the page count. ${LATIN}`,
    keywords: ['running head', 'footer text', 'page header', 'stamp'] }),
  defineTool(pdfDateStamp, { id: 'pdf-add-date', name: 'Add Date to PDF', category: 'pdf',
    description: `Stamp a given date (YYYY-MM-DD) on PDF pages in a chosen format and position, with an optional prefix such as "Received: "; the date is validated and never taken from the clock. ${LATIN}`,
    keywords: ['date stamp', 'received', 'timestamp', 'dated'] }),
  defineTool(pdfBates, { id: 'pdf-bates', name: 'Bates Numbering', category: 'pdf',
    description: `Stamp sequential, zero-padded Bates numbers with an optional prefix and suffix (ABC-000001, ABC-000002...) on the pages of a PDF. ${LATIN}`,
    keywords: ['legal numbering', 'discovery', 'sequential stamp', 'exhibit'] }),
  defineTool(pdfWatermark, { id: 'pdf-watermark', name: 'PDF Text Watermark', category: 'pdf',
    description: `Draw semi-transparent text such as DRAFT or CONFIDENTIAL across the centre of PDF pages at a chosen angle, size, colour and opacity; the text is added on top of the page and remains selectable and removable. ${LATIN}`,
    keywords: ['draft', 'confidential', 'stamp', 'overlay', 'mark'] }),
  defineTool(pdfSign, { id: 'pdf-sign', name: 'Place Signature Image on PDF', category: 'pdf',
    description: 'Place an image of a signature on one page of a PDF at a position and width given in points; this is a visible picture, not a cryptographic digital signature.',
    keywords: ['signature', 'sign', 'stamp image', 'add image', 'logo'] }),

  // Reading
  defineTool(pdfToText, { id: 'pdf-to-text', name: 'PDF to Text', category: 'pdf',
    description: 'Extract the text of a PDF, page by page, in the order the file stores it; scanned pages without a text layer give no text (there is no OCR).',
    keywords: ['extract text', 'read pdf', 'copy text', 'plain text'] }),
  defineTool(pdfToHtml, { id: 'pdf-to-html', name: 'PDF to HTML', category: 'pdf',
    description: 'Convert the text of a PDF to a simple HTML file with one section per page and one paragraph per block of lines; layout, fonts and images are not reproduced.',
    keywords: ['convert', 'web page', 'extract text', 'markup'] }),
  defineTool(pdfWordCount, { id: 'pdf-word-counter', name: 'PDF Word Count', category: 'pdf',
    description: 'Count the words, characters and text lines in a PDF, in total and per page; a word is a whitespace-separated token containing at least one letter or digit.',
    keywords: ['word count', 'character count', 'length', 'statistics'] }),
  defineTool(pdfCompare, { id: 'pdf-compare', name: 'Compare PDF Text', category: 'pdf',
    description: 'Compare the extracted text of two PDFs page by page and return which pages differ with the added and removed lines; it compares text only, not appearance, images or formatting.',
    keywords: ['diff', 'differences', 'changes', 'versions', 'redline'] }),

  // Inspecting
  defineTool(pdfMetadata, { id: 'pdf-inspector', name: 'PDF Metadata', category: 'pdf',
    description: 'Read a PDF\'s document information (title, author, subject, keywords, creator, producer, creation and modification dates as ISO 8601) plus its page count, version, language and whether it carries XMP metadata.',
    keywords: ['properties', 'author', 'title', 'info dictionary', 'xmp', 'details'] }),
  defineTool(pdfReport, { id: 'pdf-structure', name: 'PDF Structure Overview', category: 'pdf', preset: { view: 'overview' },
    description: 'Summarise what a PDF contains: version, pages and their sizes, object and stream counts, fonts, images, attachments, annotations, form fields, and whether it has bookmarks, tags, page labels, JavaScript or XMP metadata.',
    keywords: ['inspect', 'analyse', 'objects', 'tagged', 'bookmarks', 'forms'] }),
  defineTool(pdfReport, { id: 'pdf-page-counter', name: 'PDF Page Count', category: 'pdf', preset: { view: 'count' },
    description: 'Return the number of pages in a PDF as a single number.',
    keywords: ['count pages', 'how many pages', 'length'] }),
  defineTool(pdfReport, { id: 'pdf-page-dimensions', name: 'PDF Page Sizes', category: 'pdf', preset: { view: 'pages' },
    description: 'Report each PDF page\'s size as displayed (points, millimetres and inches), its rotation and orientation, and the paper size it matches within 1 point (A3, A4, A5, Letter, Legal, Tabloid).',
    keywords: ['page size', 'orientation', 'width height', 'a4 or letter', 'rotation'] }),
  defineTool(pdfReport, { id: 'pdf-version', name: 'PDF Version', category: 'pdf', preset: { view: 'version' },
    description: 'Report the PDF version of a file: the one in its header, the one in its catalog, and the effective version (the later of the two).',
    keywords: ['pdf 1.4', 'pdf 1.7', 'pdf 2.0', 'compatibility', 'header'] }),
  defineTool(pdfReport, { id: 'pdf-fonts', name: 'PDF Fonts', category: 'pdf', preset: { view: 'fonts' },
    description: 'List the fonts a PDF uses with each font\'s type, encoding and whether it is embedded, subset-embedded or not embedded.',
    keywords: ['typefaces', 'embedded fonts', 'subset', 'truetype', 'type1'] }),
  defineTool(pdfReport, { id: 'pdf-color-space', name: 'PDF Image Colour Spaces', category: 'pdf', preset: { view: 'images' },
    description: 'List the image objects in a PDF with their pixel size, colour space (DeviceRGB, DeviceCMYK, DeviceGray, ICCBased, Indexed...), bits per component, compression filter and stored size, with a count per colour space.',
    keywords: ['cmyk', 'rgb', 'grayscale', 'icc profile', 'prepress', 'image list'] }),
  defineTool(pdfSize, { id: 'pdf-size-analyzer', name: 'PDF Size Breakdown', category: 'pdf',
    description: 'Show what takes up space in a PDF: stored bytes of images, fonts, page content, attachments, metadata and other streams, each as a share of the file size, plus the five largest streams.',
    keywords: ['file size', 'why is my pdf big', 'bloat', 'space usage'] }),
  defineTool(pdfAttachments, { id: 'pdf-attachments', name: 'Extract PDF Attachments', category: 'pdf',
    description: 'List the files attached to a PDF (document-level and file-attachment annotations) and save each one under its own name.',
    keywords: ['embedded files', 'attached files', 'portfolio', 'extract'] }),
  defineTool(pdfImages, { id: 'pdf-images', name: 'Extract PDF Images', category: 'pdf',
    description: 'Save the image objects stored in a PDF: JPEG and JPEG 2000 data exactly as stored, and grey, RGB and indexed-RGB images as PNG (with an 8-bit soft mask as alpha); CMYK and other colour spaces, stencil masks and inline images are reported but not extracted.',
    keywords: ['pictures', 'photos', 'export images', 'jpg', 'png'] }),

  // Rewriting
  defineTool(pdfStripMetadata, { id: 'pdf-remove-metadata', name: 'Remove PDF Metadata', category: 'pdf',
    description: 'Remove a PDF\'s document information (title, author, producer, dates and so on), every XMP metadata stream and private application data, and return the cleaned file; page content and visible text are not changed.',
    keywords: ['strip metadata', 'privacy', 'anonymise', 'author', 'clean'] }),
  defineTool(pdfFlatten, { id: 'pdf-flatten', name: 'Flatten PDF Form', category: 'pdf',
    description: 'Turn the fillable form fields of a PDF into ordinary page content showing their current values, so they can no longer be edited; other annotations are left as they are.',
    keywords: ['acroform', 'form fields', 'lock form', 'make uneditable'] }),
  defineTool(pdfCompress, { id: 'pdf-compress', name: 'Compress PDF', category: 'pdf',
    description: 'Make a PDF smaller by shrinking its pictures, which is where scanned and photo-heavy PDFs keep their size: each JPEG or Flate image is decoded, scaled down to a resolution (150 pixels per inch at "balanced", 100 at "strong") for the largest size it is drawn on any page, re-encoded as JPEG (quality 70 or 50) and swapped in only if smaller. Text, fonts and vector drawings are kept as they are; pages are never turned into pictures. With "targetKb", quality and resolution step down until the file fits, or the result says how close it got. "lossless" only re-packs the file structure. Skipped: masks, colour-keyed, CMYK, JPEG 2000, JBIG2 and CCITT images. Returns the sizes before and after and how many images changed.',
    keywords: ['compress', 'reduce size', 'shrink', 'smaller pdf', 'downsample', 'scanned pdf', 'optimise', 'file size'] }),
  defineTool(pdfResave, { id: 'pdf-repack', name: 'Re-pack PDF', category: 'pdf',
    description: 'Re-save a PDF with object streams and a compressed cross-reference table, dropping unused space left by earlier edits; lossless: it does not recompress images or fonts, and returns the original bytes unchanged if the result is not smaller. For smaller pictures, use pdf-compress.',
    keywords: ['lossless', 'object streams', 'optimise', 're-save', 'rebuild xref'] }),

  // Creating
  defineTool(imagesToPdf, { id: 'images-to-pdf', name: 'Images to PDF', category: 'pdf',
    description: 'Make a PDF with one image per page, either sized to each image or fitted and centred on a paper size; JPEG and PNG data is embedded without re-encoding.',
    keywords: ['jpg to pdf', 'png to pdf', 'photo to pdf', 'scan', 'combine images'] }),
  defineTool(textToPdf, { id: 'text-to-pdf', name: 'Text to PDF', category: 'pdf',
    description: `Lay out plain text as a PDF with a built-in font, keeping line breaks and spacing, wrapping long lines and adding pages as needed. ${LATIN}`,
    keywords: ['txt to pdf', 'plain text', 'print text', 'document'] }),
  defineTool(markdownToPdf, { id: 'markdown-to-pdf', name: 'Markdown to PDF', category: 'pdf',
    description: `Lay out Markdown as a PDF with built-in fonts. Supported: # headings, paragraphs, bold, italic, inline code, links (shown as text followed by the URL), bullet and numbered lists with nesting, block quotes, fenced code blocks and horizontal rules; tables, images, HTML and underlined (setext) headings are printed as plain text. ${LATIN}`,
    keywords: ['md to pdf', 'render markdown', 'document', 'export'] }),

  // Business documents
  generator('invoice-generator', 'Invoice Generator', 'invoice', 'Create an invoice PDF with issuer, customer, numbered details, line items and totals.', ITEM_SHAPES.priced, ['invoice', 'billing', 'bill customer', 'tax invoice']),
  generator('invoice-hours', 'Timesheet to Invoice', 'hours', 'Create an invoice PDF from hours worked: each line is hours x hourly rate.', ITEM_SHAPES.hours, ['timesheet', 'hourly', 'freelance', 'time tracking', 'billable hours']),
  generator('bill-generator', 'Bill Generator', 'bill', 'Create a simple bill PDF with line items and a total.', ITEM_SHAPES.priced, ['bill', 'statement', 'charge']),
  generator('proforma-invoice', 'Pro Forma Invoice', 'proforma', 'Create a pro forma invoice PDF: a preliminary invoice sent before goods or services are delivered.', ITEM_SHAPES.priced, ['proforma', 'preliminary invoice', 'customs', 'advance']),
  generator('quote-generator', 'Quote Generator', 'quote', 'Create a quote or estimate PDF with line items, totals and a valid-until date.', ITEM_SHAPES.priced, ['estimate', 'quotation', 'proposal', 'pricing']),
  generator('purchase-order', 'Purchase Order', 'purchase', 'Create a purchase order PDF from a buyer to a supplier with line items and totals.', ITEM_SHAPES.priced, ['po', 'order', 'procurement', 'supplier']),
  generator('receipt-generator', 'Receipt Generator', 'receipt', 'Create a receipt PDF acknowledging payment for the listed items.', ITEM_SHAPES.priced, ['payment received', 'proof of payment', 'sales receipt']),
  generator('credit-note', 'Credit Note', 'credit', 'Create a credit note PDF for a refund or correction, listing the credited items and the total credit.', ITEM_SHAPES.priced, ['credit memo', 'refund', 'adjustment', 'return']),
  generator('packing-slip', 'Packing Slip', 'packing', 'Create a packing slip PDF listing the items and quantities in a shipment, without prices, and the exact total quantity.', ITEM_SHAPES.packing, ['delivery note', 'shipping list', 'dispatch', 'fulfilment'], { ...NO_SUMS, currency: '' }, false),
  generator('expense-report', 'Expense Report', 'expense', 'Create an expense report PDF listing dated expenses with subtotals per category and an exact total in whole cents.', ITEM_SHAPES.expense, ['expenses', 'reimbursement', 'claim', 'travel costs'], NO_SUMS, false),
  defineTool(payslip, { id: 'payslip-generator', name: 'Payslip Generator', category: 'business',
    description: `Create a payslip PDF for your own staff from the earnings and deductions you type in (no tax rules are applied): lines are an amount or hours x rate, with optional year-to-date figures; gross pay, total deductions and net pay are added up exactly in whole cents, in the currency and number style you choose. ${LATIN} Returns the PDF and the figures.`,
    keywords: ['salary slip', 'pay stub', 'paystub', 'pay slip', 'wage slip', 'payroll', 'earnings statement'] }),
  defineTool(labelMaker, { id: 'label-maker', name: 'Label Maker', category: 'business',
    description: `Lay out address or product labels on a standard sticky-label sheet (Avery L7160, L7163, 5160, 5163 and more, A4 or US Letter) as a PDF to print at 100% scale: one label per block of lines, with copies, skipped labels for a part-used sheet, and text shrunk to fit. ${LATIN}`,
    keywords: ['address labels', 'avery', 'l7160', '5160', 'mailing labels', 'sticker sheet', 'product labels', 'print labels'] }),
];
