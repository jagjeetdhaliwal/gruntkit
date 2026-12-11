import { defineTool, type Tool } from '../registry.ts';
import { exrToImage, heicToImage, heicToPdf, imageToJxl, jpeg2000ToImage, jxlToImage, rawToImage, xcfToImage } from '../engines/images/camera-formats.ts';

// Camera raw, HEIC, JPEG XL, JPEG 2000, OpenEXR and GIMP files, decoded on the device by WebAssembly libraries.
export const cameraFormatsTools: Tool[] = [
  defineTool(rawToImage, { id: 'raw-to-jpg', name: 'Camera RAW to JPG', category: 'images',
    description: 'Develop a camera raw photo (DNG, Canon CR2 and CR3, Nikon NEF, Sony ARW, Fujifilm RAF and more) into a JPEG, PNG or WebP with LibRaw, on your device. Lists the camera and shot details.',
    keywords: ['raw to jpg', 'raw converter', 'cr2 to jpg', 'nef to jpg', 'arw to jpg', 'dng to jpg', 'open raw file', 'camera raw'] }),
  defineTool(heicToImage, { id: 'heic-to-png', name: 'HEIC to PNG', category: 'images',
    description: 'Convert an iPhone HEIC or HEIF photo to PNG, JPEG or WebP with libheif, on your device: the main picture, or every picture in the file, with rotation applied.',
    keywords: ['heic to png', 'heic to jpg', 'heif converter', 'iphone photo', 'open heic', 'heic converter'] }),
  defineTool(heicToPdf, { id: 'heic-to-pdf', name: 'HEIC to PDF', category: 'images',
    description: 'Put one or more iPhone HEIC photos into a PDF, one per page, on A4, Letter or a page the size of each photo. The photos are decoded on your device and placed as JPEG.',
    keywords: ['heic to pdf', 'iphone photos to pdf', 'heif to pdf', 'combine heic'] }),
  defineTool(jxlToImage, { id: 'jxl-to-jpg', name: 'JPEG XL to JPG', category: 'images',
    description: 'Convert a JPEG XL (.jxl) image to JPEG, PNG or WebP with libjxl, on your device, for programs and sites that do not open JPEG XL yet. Transparency is kept in PNG and WebP.',
    keywords: ['jxl to jpg', 'jpeg xl to jpg', 'jxl to png', 'open jxl', 'jxl converter'] }),
  defineTool(imageToJxl, { id: 'jpg-to-jxl', name: 'JPG to JPEG XL', category: 'images',
    description: 'Convert a JPEG, PNG, WebP or other image to JPEG XL with libjxl, lossy at a chosen quality or fully lossless, on your device. Reports how much smaller the result is.',
    keywords: ['jpg to jxl', 'png to jxl', 'jpeg xl encoder', 'convert to jxl', 'jxl converter'] }),
  defineTool(jpeg2000ToImage, { id: 'jp2-to-jpg', name: 'JPEG 2000 to JPG', category: 'images',
    description: 'Convert a JPEG 2000 image (.jp2, .j2k, .j2c, .jpx) to JPEG, PNG or WebP with OpenJPEG, on your device: grey or colour, with alpha, and samples deeper than 8 bits scaled.',
    keywords: ['jp2 to jpg', 'jpeg 2000 to jpg', 'j2k to png', 'open jp2', 'jpeg2000 converter'] }),
  defineTool(exrToImage, { id: 'exr-to-png', name: 'OpenEXR to PNG', category: 'images',
    description: 'Convert an OpenEXR (.exr) render or HDR image to PNG, JPEG or WebP with ImageMagick and OpenEXR, on your device: linear light becomes sRGB, and values over 1.0 clip to white.',
    keywords: ['exr to png', 'exr to jpg', 'openexr viewer', 'open exr', 'hdr render to png'] }),
  defineTool(xcfToImage, { id: 'xcf-to-png', name: 'GIMP XCF to PNG', category: 'images',
    description: 'Flatten a GIMP .xcf file into a PNG, JPEG or WebP with ImageMagick, on your device, without installing GIMP. Hidden layers are left out; each layer is listed with its size and position.',
    keywords: ['xcf to png', 'gimp to png', 'open xcf', 'xcf viewer', 'xcf to jpg'] }),
];
