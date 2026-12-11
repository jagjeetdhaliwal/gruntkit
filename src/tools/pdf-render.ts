import { defineTool, type Tool } from '../registry.ts';
import { pdfRedact } from '../engines/pdf/redact.ts';
import { pdfToImages } from '../engines/pdf/render.ts';
import { pdfToLongImage, pdfToTiff, pdfVisualCompare } from '../engines/pdf/raster.ts';

const RENDER = 'Each page is drawn as displayed (crop box, with its rotation applied) at the chosen DPI (150 by default; 72 gives one pixel per point), including annotations that have an appearance; fonts that are not embedded are drawn with metric-compatible substitutes. Returns one image per page, named with the page number.';

export const pdfRenderTools: Tool[] = [
  defineTool(pdfToImages, { id: 'pdf-to-images', name: 'PDF to Images', category: 'pdf',
    description: `Render all or selected pages of a PDF to PNG, JPEG or WebP image files. ${RENDER}`,
    keywords: ['rasterize', 'render pages', 'convert pdf to image', 'page thumbnails', 'screenshot', 'dpi'] }),
  defineTool(pdfToImages, { id: 'pdf-to-png', name: 'PDF to PNG', category: 'pdf', preset: { format: 'png', quality: 90 },
    description: `Render all or selected pages of a PDF to lossless PNG files, on a background colour or transparent. ${RENDER}`,
    keywords: ['rasterize', 'render pages', 'png', 'lossless', 'transparent'] }),
  defineTool(pdfToImages, { id: 'pdf-to-jpg', name: 'PDF to JPG', category: 'pdf', preset: { format: 'jpeg' },
    description: `Render all or selected pages of a PDF to JPEG files at a chosen quality, on a background colour (white by default). ${RENDER}`,
    keywords: ['rasterize', 'render pages', 'jpeg', 'jpg', 'photo'] }),
  defineTool(pdfToImages, { id: 'pdf-to-webp', name: 'PDF to WebP', category: 'pdf', preset: { format: 'webp' },
    description: `Render all or selected pages of a PDF to WebP files at a chosen quality, on a background colour or transparent. ${RENDER}`,
    keywords: ['rasterize', 'render pages', 'webp', 'web images'] }),
  defineTool(pdfToImages, { id: 'pdf-to-cbz', name: 'PDF to CBZ', category: 'pdf', preset: { format: 'jpeg', bundle: 'cbz' },
    description: `Turn a PDF comic or manga into a CBZ comic book archive: each page rendered to a JPEG, numbered in order and packed into one file that comic readers open as a book. ${RENDER}`,
    keywords: ['cbz', 'comic book', 'manga', 'comic reader', 'pdf to comic', 'cbr'] }),
  defineTool(pdfToTiff, { id: 'pdf-to-tiff', name: 'PDF to TIFF', category: 'pdf',
    description: 'Render PDF pages to a multi-page TIFF (or one TIFF per page) in colour, greyscale or 1-bit black and white, LZW-compressed, at a chosen DPI, for fax, archive and document systems that want TIFF.',
    keywords: ['tif', 'tiff', 'multipage tiff', 'fax', 'archive', 'scan format', 'black and white'] }),
  defineTool(pdfToLongImage, { id: 'pdf-to-long-image', name: 'PDF to One Long Image', category: 'pdf',
    description: 'Render the pages of a PDF and stack them top to bottom into one tall PNG, JPEG or WebP picture, with a gap between pages, to share a document as a single scrollable image.',
    keywords: ['long image', 'stitch pages', 'one image', 'tall screenshot', 'scrolling screenshot', 'combine pages into image'] }),
  defineTool(pdfVisualCompare, { id: 'pdf-visual-compare', name: 'Compare PDFs Visually', category: 'pdf',
    description: 'Render two versions of a PDF page by page and find what looks different, layout and pictures included: the percentage of changed pixels and where the changes are, with a picture of each changed page marking removed content red and added content green.',
    keywords: ['visual diff', 'compare pdf', 'pixel diff', 'layout changes', 'what changed', 'overlay compare', 'redline'] }),
  defineTool(pdfRedact, { id: 'pdf-redact', name: 'Redact PDF', category: 'pdf',
    description: 'Permanently black out parts of a PDF, given as rectangles in points per page ("page x y width height", measured on the page as displayed from its bottom-left or top-left corner) and/or as search text whose text runs are located and covered. Every page with a redaction is rendered to an image at the chosen DPI, painted, and replaced by that image, so its text is no longer selectable or searchable; that replacement is what guarantees the hidden content is gone from the file rather than merely covered. Other pages are copied unchanged and keep their text. Returns the redacted PDF with the pages, boxes and number of matches covered; search finds real text only (not text in scans or pictures) and reports terms with no match.',
    keywords: ['redaction', 'black out', 'censor', 'remove sensitive', 'hide text', 'privacy', 'sanitize'] }),
];
