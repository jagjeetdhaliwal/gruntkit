import { defineTool, type Tool } from '../registry.ts';
import { DOCX_NOTES, docxToPdf } from '../engines/office/docx.ts';
import { htmlToPdf } from '../engines/office/html.ts';
import { pptxToPdf } from '../engines/office/pptx.ts';
import { xlsxToPdf } from '../engines/office/xlsx.ts';
import { csvToPdf, odsToPdf, odtToPdf, rtfToPdf } from '../engines/office/odf.ts';
import { xpsToPdf } from '../engines/office/xps.ts';

// Office documents and HTML to PDF. These tools have no Word, Excel, PowerPoint or browser layout
// engine behind them: they carry the content and basic structure of a document into a clean PDF
// and say what they leave behind. The intro stays short; what is carried over and what is dropped
// is told in the description of the file option.

export const pdfOfficeTools: Tool[] = [
  defineTool(docxToPdf, { id: 'docx-to-pdf', name: 'Word to PDF', category: 'pdf',
    description: 'Make a clean PDF of a Word (.docx) file: its text, headings, lists, tables and pictures. It does not copy Word\'s exact layout; page breaks fall where this tool\'s own layout puts them.',
    paramDescriptions: { input: `The Word document (.docx). An older .doc file is not read (save it as .docx in Word, LibreOffice or Google Docs first), nor is one protected with a password. ${DOCX_NOTES}` },
    keywords: ['word', 'docx', 'document', 'convert', 'office', 'doc to pdf'] }),
  defineTool(xlsxToPdf, { id: 'xlsx-to-pdf', name: 'Excel to PDF', category: 'pdf',
    description: 'Print an Excel workbook (.xlsx) as plain tables, one per sheet, with numbers in their number format and the first row repeated on every page. It is not a copy of how Excel prints: fonts, colours, borders, charts and pictures are left out.',
    paramDescriptions: { input: 'The Excel workbook (.xlsx or .xlsm). An older .xls file is not read (convert it with xls-to-xlsx first), nor is one protected with a password. '
      + 'Carried over: text, numbers, booleans, error values and the stored results of formulas, from the first to the last used cell of each sheet; empty rows and columns inside that range are kept. '
      + 'Numbers use their number format where it can be applied exactly: digit, decimal and thousands places, percent, scientific notation, literal text and currency symbols, separate positive/negative/zero sections, and date and time formats including elapsed [h]:mm:ss, with English month and day names, "." as decimal point and "," for thousands. '
      + 'The locale-dependent short date (built-in formats 14 and 22) is written yyyy-mm-dd. Cells without a format show the stored number to 15 significant digits. Fraction formats, conditional sections, engineering notation and locale-dependent built-in currency formats are not applied: those cells show the stored value and are counted in the result. '
      + 'Columns are sized to their content; a sheet too wide for the page is set in smaller type (down to 6 pt), then has its text wrapped, and beyond about 40 points per column is split into groups of columns one after another. Long sheets run over several pages with the first row repeated as a header. Numbers are right-aligned. '
      + 'Dropped: fonts, colours, borders, alignment, column widths and row heights, hidden-row and hidden-column state (they are shown), charts, pictures, comments, conditional formatting and print settings. Merged cells are not merged: the value appears in the top-left cell of the range and the other cells are empty. Hidden sheets are skipped unless named in "sheets". Formulas are never recalculated; one without a stored result is left empty and counted.' },
    keywords: ['excel', 'xlsx', 'spreadsheet', 'workbook', 'sheet', 'table', 'convert', 'office'] }),
  defineTool(pptxToPdf, { id: 'pptx-to-pdf', name: 'PowerPoint to PDF', category: 'pdf',
    description: 'Make a PDF of a PowerPoint (.pptx) deck with one page per slide: each slide\'s title, text, tables and pictures in reading order, with speaker notes if you want them. It is an outline of each slide, not a picture of it.',
    paramDescriptions: { input: 'The PowerPoint presentation (.pptx). An older .ppt file is not read (save it as .pptx in PowerPoint, LibreOffice or Google Slides first), nor is one protected with a password. Pages are the slide\'s own size (landscape for ordinary decks). '
      + 'Carried over: the slide title as a heading, then the text of every placeholder and text box in reading order (top to bottom, left to right for shapes side by side, using positions inherited from the layout and master where the slide gives none), '
      + 'bullet levels as indents, bullets and automatic numbers where the slide, layout or master turns them on (every bullet character is drawn as a round bullet), bold, italic, underline, strikethrough, superscript and subscript, tables, and pictures (PNG and JPEG as they are, other formats if this environment can decode them), scaled to fit. '
      + 'Dropped: positions and sizes of shapes, fonts, font sizes, colours, backgrounds, themes, drawn shapes and connectors, charts, SmartArt, video and audio, animations, transitions, slide numbers, dates and footers. '
      + 'A slide whose content does not fit its page is set in smaller type, down to half size; if it still does not fit it runs onto further pages, which the result reports. Hidden slides are skipped unless "hiddenSlides" is set.' },
    keywords: ['powerpoint', 'pptx', 'slides', 'presentation', 'deck', 'convert', 'office', 'handout'] }),
  defineTool(htmlToPdf, { id: 'html-to-pdf', name: 'HTML to PDF', category: 'pdf',
    description: 'Lay out HTML as a clean PDF document: headings, paragraphs, lists, tables with borders, links and embedded pictures. It is not a browser rendering: style sheets, classes and scripts have no effect, and nothing is fetched from the web.',
    paramDescriptions: { input: 'HTML source: a whole document or a fragment. Of style attributes only a fixed set is read (color, background-color, font-size, font-family as serif, sans-serif or monospace, font-weight, font-style, text-decoration, vertical-align super, sub, top, middle and bottom, small caps, uppercase, text-align including justify, margin-left, page breaks, width on a table, col or cell in px, pt or %, padding on a cell in px or pt, margin auto to centre a table, and table borders: border and border-top/right/bottom/left with their -width, -style and -color forms, border-collapse and border-spacing; also font color/size/face, align, valign, width, bgcolor (on a table, row or cell), and border, bordercolor, cellspacing and cellpadding on a table). '
      + 'Supported: h1-h6, p and other block containers, br, hr, b/strong, i/em/cite/var, u/ins, s/del, code/kbd/samp, sup, sub, q, a (the link text followed by the address in brackets), ul and ol nested to any depth (with start, type and li value), dl, blockquote (nested), pre, '
      + 'tables with caption, thead, th, colspan, rowspan (the content laid out across the rows, which are kept on one page), stated widths, padding, and table, row and cell backgrounds (header rows are repeated when a table, nested or not, runs over a page; rows are kept whole unless taller than a page, and a row split between pages gets a line at each side of the break; columns without a stated width are sized between their longest word and their longest line, as browsers size them), tables inside table cells laid out in the cell to any depth up to 8, and img whose src is a data: URL (PNG and JPEG as they are, other formats if this environment can decode them; width and height attributes in pixels are honoured at 96 per inch). '
      + 'Borders follow the CSS model: per side, solid, dashed, dotted, double, and groove, ridge, inset and outset in two tones of the colour, widths in px or pt up to 9 pt, colours as hex, rgb() or a name; with border-collapse the stronger of two borders on a line is drawn (wider, then double, solid, dashed, dotted, ridge, outset, groove, inset), otherwise each cell has its own box with the spacing between; a table that mentions no borders, and is not inside one that does, gets a light grey grid. '
      + 'Character references are decoded and end tags that HTML lets authors omit (p, li, td, tr and others) are implied. Unknown elements pass their text through. '
      + 'Ignored: script, style, head, template, form controls, iframe, object, audio, video, canvas, inline SVG and MathML, and elements with the hidden attribute. External resources are never fetched: an img with any other src becomes the text "[image: alt text]".' },
    keywords: ['html', 'web page', 'convert', 'print', 'render', 'document'] }),
  defineTool(csvToPdf, { id: 'csv-to-pdf', name: 'CSV to PDF', category: 'pdf',
    description: 'Lay out a CSV table as a neat PDF to print: a grid with the header row in bold and repeated on every page, numbers right-aligned, landscape by default. Comma, semicolon and tab separated files are recognised.',
    keywords: ['csv to pdf', 'print csv', 'table to pdf', 'spreadsheet to pdf', 'tsv to pdf'] }),
  defineTool(rtfToPdf, { id: 'rtf-to-pdf', name: 'RTF to PDF', category: 'pdf',
    description: 'Turn an RTF document (WordPad, TextEdit, Word) into a PDF: paragraphs, headings, alignment, bold, italic, underline, colours, lists, tables and PNG or JPEG pictures are carried over; the page layout is this tool\'s own.',
    keywords: ['rtf to pdf', 'wordpad to pdf', 'rich text to pdf', 'textedit', 'convert rtf'] }),
  defineTool(odtToPdf, { id: 'odt-to-pdf', name: 'ODT to PDF', category: 'pdf',
    description: 'Turn an OpenDocument text file (.odt, from LibreOffice Writer or OpenOffice) into a PDF: headings, paragraphs and alignment, bold, italic, underline and colour, lists, tables, pictures, links and footnotes (as endnotes); the page layout is this tool\'s own.',
    keywords: ['odt to pdf', 'libreoffice to pdf', 'openoffice', 'writer', 'opendocument', 'convert odt'] }),
  defineTool(odsToPdf, { id: 'ods-to-pdf', name: 'ODS to PDF', category: 'pdf',
    description: 'Turn an OpenDocument spreadsheet (.ods, from LibreOffice Calc) into a PDF with one table per sheet under its name, using the text each cell shows, numbers right-aligned and merged cells kept; fonts, colours, borders and charts are not reproduced.',
    keywords: ['ods to pdf', 'libreoffice calc', 'spreadsheet to pdf', 'opendocument spreadsheet', 'convert ods'] }),
  defineTool(xpsToPdf, { id: 'xps-to-pdf', name: 'XPS to PDF', category: 'pdf',
    description: 'Turn an XPS or OpenXPS file (.xps, .oxps, from the Microsoft XPS Document Writer) into a PDF with the same pages: shapes, lines, colours and PNG or JPEG pictures are redrawn in place, and text is set in Helvetica at its original positions (the embedded fonts are not reused); gradients become an even colour.',
    keywords: ['xps to pdf', 'oxps to pdf', 'xps viewer', 'microsoft xps document writer', 'convert xps', 'openxps'] }),
];
