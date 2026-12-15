import type { Examples } from './types.ts';
import { addFixture } from './fixtures.ts';
import { dngSample, exrSample, HEIC_SAMPLE, J2K_SAMPLE, JP2_SAMPLE, JXL_SAMPLE, xcfSample } from './camera-samples.ts';

// The decoders are WebAssembly libraries; where an environment cannot load one, these examples skip.
addFixture('dng', async () => ({ name: 'test-sensor.dng', type: 'image/x-adobe-dng', bytes: dngSample() }));
addFixture('heic', async () => ({ name: 'halves.heic', type: 'image/heic', bytes: HEIC_SAMPLE }));
addFixture('jxl', async () => ({ name: 'halves.jxl', type: 'image/jxl', bytes: JXL_SAMPLE }));
addFixture('jp2', async () => ({ name: 'halves.jp2', type: 'image/jp2', bytes: JP2_SAMPLE }));
addFixture('j2k', async () => ({ name: 'halves.j2k', type: 'image/x-jp2-codestream', bytes: J2K_SAMPLE }));
addFixture('exr', async () => ({ name: 'render.exr', type: 'image/x-exr', bytes: exrSample() }));
addFixture('xcf', async () => ({ name: 'poster.xcf', type: 'image/x-xcf', bytes: xcfSample() }));

/** The 24 x 16 sample's two halves, #e03020 and #2050d0, at a pixel in each. */
const halves = (tolerance = 0) => [{ x: 2, y: 8, rgba: [224, 48, 32, 255] as [number, number, number, number], tolerance }, { x: 21, y: 8, rgba: [32, 80, 208, 255] as [number, number, number, number], tolerance }];

export const cameraFormatsExamples: Examples = {
  'raw-to-jpg': [
    { args: { input: { fixture: 'dng' } }, expect: { files: { count: 1, type: 'image/jpeg', image: { width: 32, height: 24 } }, data: { name: 'test-sensor.jpg', width: 32, height: 24, camera: { make: 'Gruntkit', model: 'Test Sensor' }, shot: {} } },
      source: 'a 32 x 24 DNG written by hand: RGGB filter, red light on the left half and blue on the right' },
    { title: 'as PNG, every pixel kept', args: { input: { fixture: 'dng' }, format: 'png' }, expect: { files: { count: 1, type: 'image/png', pixels: [{ x: 4, y: 12, rgba: [255, 129, 129, 255] }, { x: 27, y: 12, rgba: [129, 129, 255, 255] }] }, data: { name: 'test-sensor.png' } } },
    { title: 'a file that is not raw', args: { input: { fixture: 'txt' } }, expect: { error: 'cannot be read as a camera raw file' } },
  ],
  'heic-to-png': [
    { args: { input: { fixture: 'heic' } }, expect: { files: { count: 1, type: 'image/png', image: { width: 24, height: 16 }, pixels: halves(3) }, data: { images: 1, files: [{ name: 'halves.png', width: 24, height: 16, primary: true, alpha: false }] } },
      source: 'made with macOS sips from a 24 x 16 PNG: left half #e03020, right half #2050d0 (HEVC is lossy, hence the tolerance)' },
    { title: 'as JPEG', args: { input: { fixture: 'heic' }, format: 'jpeg' }, expect: { files: { count: 1, type: 'image/jpeg', image: { width: 24, height: 16 } }, data: { files: [{ name: 'halves.jpg' }] } } },
    { title: 'as WebP', args: { input: { fixture: 'heic' }, format: 'webp' }, expect: { files: { count: 1, type: 'image/webp', image: { width: 24, height: 16 } }, data: { files: [{ name: 'halves.webp' }] } } },
    { title: 'as JPEG at quality 70', args: { input: { fixture: 'heic' }, format: 'jpeg', quality: 70 }, expect: { files: { count: 1, type: 'image/jpeg', image: { width: 24, height: 16 } }, data: { files: [{ name: 'halves.jpg' }] } } },
    { title: 'a JPEG is not HEIC', args: { input: { fixture: 'jpeg' } }, expect: { error: 'sample.jpg is a JPEG image, not HEIC' } },
  ],
  'heic-to-pdf': [
    { args: { inputs: [{ fixture: 'heic' }, { fixture: 'heic' }] }, expect: { files: { count: 1, type: 'application/pdf', pdfPages: 2 }, data: { images: [{ widthPx: 24, heightPx: 16, pageWidth: 841.89, pageHeight: 595.28 }, { widthPx: 24, heightPx: 16 }] } },
      source: 'A4 turned to landscape for a landscape photo: 841.89 x 595.28 points' },
    { title: 'pages the size of the photo', args: { inputs: [{ fixture: 'heic' }], pageSize: 'fit', margin: 0 }, expect: { files: { pdfPages: 1 }, data: { images: [{ pageWidth: 24, pageHeight: 16 }] } } },
  ],
  'jxl-to-jpg': [
    { args: { input: { fixture: 'jxl' } }, expect: { files: { count: 1, type: 'image/jpeg', image: { width: 24, height: 16 } }, data: { name: 'halves.jpg', width: 24, height: 16 } },
      source: 'made with libjxl\'s cjxl -d 0 (lossless) from the 24 x 16 picture' },
    { title: 'lossless JPEG XL to PNG: the exact pixels', args: { input: { fixture: 'jxl' }, format: 'png' }, expect: { files: { count: 1, type: 'image/png', pixels: halves() }, data: { name: 'halves.png' } } },
    { title: 'as WebP', args: { input: { fixture: 'jxl' }, format: 'webp' }, expect: { files: { count: 1, type: 'image/webp', image: { width: 24, height: 16 } }, data: { name: 'halves.webp' } } },
    { title: 'JPEG at quality 70', args: { input: { fixture: 'jxl' }, quality: 70 }, expect: { files: { count: 1, type: 'image/jpeg', image: { width: 24, height: 16 } }, data: { name: 'halves.jpg' } } },
    { title: 'not JPEG XL', args: { input: { fixture: 'png' } }, expect: { error: 'does not start with a JPEG XL signature' } },
  ],
  'jpg-to-jxl': [
    { title: 'lossless', args: { input: { fixture: 'png' }, lossless: true }, expect: { files: { count: 1, type: 'image/jxl' }, data: { name: 'sample.jxl', width: 64, height: 48, lossless: true, quality: 100, effort: 7 } } },
    { title: 'lossy at quality 80', args: { input: { fixture: 'jpeg' }, quality: 80 }, expect: { files: { count: 1, type: 'image/jxl' }, data: { name: 'sample.jxl', lossless: false, quality: 80 } } },
    { title: 'effort out of range', args: { input: { fixture: 'png' }, effort: 12 }, expect: { error: '"effort" must be a whole number from 1 to 9' } },
  ],
  'jp2-to-jpg': [
    { args: { input: { fixture: 'jp2' } }, expect: { files: { count: 1, type: 'image/jpeg', image: { width: 24, height: 16 } }, data: { name: 'halves.jpg', source: { container: 'jp2', components: 3, bitsPerSample: 8, signed: false } } },
      source: 'made with OpenJPEG\'s opj_compress (reversible 5/3 wavelet, lossless) from the 24 x 16 picture' },
    { title: 'a bare codestream to PNG: the exact pixels', args: { input: { fixture: 'j2k' }, format: 'png' }, expect: { files: { count: 1, type: 'image/png', pixels: halves() }, data: { name: 'halves.png', source: { container: 'j2k' } } } },
    { title: 'not JPEG 2000', args: { input: { fixture: 'png' } }, expect: { error: 'is not a JPEG 2000 image' } },
  ],
  'exr-to-png': [
    { args: { input: { fixture: 'exr' } }, expect: { files: { count: 1, type: 'image/png', image: { width: 8, height: 4 }, pixels: [{ x: 0, y: 2, rgba: [255, 137, 0, 255] }, { x: 7, y: 2, rgba: [0, 188, 255, 255] }, { x: 7, y: 0, rgba: [255, 255, 255, 255] }] }, data: { name: 'render.png', width: 8, height: 4 } },
      source: 'linear (1, 0.25, 0) and (0, 0.5, 1) in sRGB: 0.25 is 64/255 at 8 bits, which sRGB encodes as 137; 0.5 as 188; the 4.0 pixel clips to white' },
  ],
  'xcf-to-png': [
    { args: { input: { fixture: 'xcf' } }, expect: { files: { count: 1, type: 'image/png', image: { width: 16, height: 12 }, pixels: [{ x: 1, y: 1, rgba: [32, 80, 208, 255] }, { x: 7, y: 5, rgba: [230, 30, 30, 255] }, { x: 15, y: 11, rgba: [32, 80, 208, 255] }] },
      data: { name: 'poster.png', layers: [{ name: 'Hidden', width: 16, height: 12, visible: false }, { name: 'Dot', left: 6, top: 4, width: 4, height: 4 }, { name: 'Background', left: 0, top: 0 }] } },
      source: 'a GIMP file written by hand: a blue background, a red 4 x 4 dot at (6, 4) and a hidden green layer over both' },
    { title: 'not a GIMP file', args: { input: { fixture: 'png' } }, expect: { error: 'sample.png is not a GIMP file (it is a PNG image)' } },
  ],
};
