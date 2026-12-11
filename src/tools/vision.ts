import { defineTool, type Tool } from '../registry.ts';
import { imageDeskew } from '../engines/images/deskew.ts';
import { panoramaStitch, perspectiveCorrect } from '../engines/images/vision.ts';
import { pdfDeskew } from '../engines/pdf/deskew.ts';

// Straightening photos and scans, and stitching panoramas: OpenCV.js for corners and matching, loaded when used.
export const visionTools: Tool[] = [
  defineTool(perspectiveCorrect, { id: 'perspective-correct', name: 'Perspective Correction', category: 'images',
    description: 'Straighten a photo of a page, receipt, whiteboard or sign taken at an angle: give its four corners or let OpenCV find them, and get a flat, square-on picture.',
    keywords: ['perspective correction', 'straighten document photo', 'keystone correction', 'flatten photo of paper', 'document scanner', 'fix angle'] }),
  defineTool(panoramaStitch, { id: 'panorama-stitch', name: 'Panorama Stitcher', category: 'images',
    description: 'Stitch two or more overlapping photos into one panorama on your device: OpenCV matches features, lines the photos up, blends the seams and crops the empty edges.',
    keywords: ['panorama stitcher', 'stitch photos', 'join photos', 'merge overlapping images', 'panorama maker', 'stitch scans'] }),
  defineTool(imageDeskew, { id: 'image-deskew', name: 'Deskew a Scanned Image', category: 'images',
    description: 'Find how far a scanned page or photographed document is tilted, by its lines of text, and turn it level. Reports the angle; pictures without text are left as they are.',
    keywords: ['deskew', 'straighten scan', 'fix crooked scan', 'rotate scanned page', 'auto straighten'] }),
  defineTool(pdfDeskew, { id: 'pdf-deskew', name: 'Deskew a Scanned PDF', category: 'pdf',
    description: 'Straighten the crooked pages of a scanned PDF: each page\'s tilt is measured from its lines of text and fixed pages are redrawn level; level pages are kept unchanged.',
    keywords: ['deskew pdf', 'straighten scanned pdf', 'fix crooked pdf pages', 'rotate scan slightly', 'scan alignment'] }),
];
