import { PDFDocument } from 'pdf-lib';
import type { Examples } from './types.ts';
import { addFixture } from './fixtures.ts';
import { need, type Platform } from '../platform.ts';
import { newRaster, seededRandom, type Raster } from '../engines/images/pixels.ts';
import { surfaceOf } from '../engines/images/io.ts';

// Pictures for the vision examples, drawn pixel by pixel (no anti-aliasing) so they are the same
// bytes in Node and in every browser. OpenCV and the deskew measurement then see identical input.

const png = async (platform: Platform, raster: Raster) => {
  const graphics = need(platform, 'graphics');
  return graphics.encode(surfaceOf(graphics, raster), 'png');
};

function fillRect(raster: Raster, x0: number, y0: number, w: number, h: number, rgb: number[]) {
  for (let y = Math.max(0, y0); y < Math.min(raster.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(raster.width, x0 + w); x++) raster.data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * raster.width + x) * 4);
  }
}

/** A 480 x 240 made-up scene: a gradient with 120 coloured blocks, from seed 7. */
function scene(): Raster {
  const raster = newRaster(480, 240);
  for (let y = 0; y < 240; y++) for (let x = 0; x < 480; x++) raster.data.set([Math.round(x / 2), 100 + Math.round(y / 3), 150, 255], (y * 480 + x) * 4);
  const random = seededRandom(7);
  for (let n = 0; n < 120; n++) {
    const w = 6 + Math.floor(random() * 40);
    const h = 6 + Math.floor(random() * 40);
    fillRect(raster, Math.floor(random() * 480) - 10, Math.floor(random() * 240) - 10, w, h, [Math.floor(random() * 256), Math.floor(random() * 256), Math.floor(random() * 256)]);
  }
  return raster;
}

function crop(raster: Raster, x0: number, width: number): Raster {
  const out = newRaster(width, raster.height);
  for (let y = 0; y < raster.height; y++) out.data.set(raster.data.subarray((y * raster.width + x0) * 4, (y * raster.width + x0 + width) * 4), y * width * 4);
  return out;
}

// Two 300 x 240 photos of the scene, the second starting 180 pixels to the right: 120 pixels overlap.
addFixture('pano-left', async (platform) => ({ name: 'street-1.png', type: 'image/png', bytes: await png(platform, crop(scene(), 0, 300)) }));
addFixture('pano-right', async (platform) => ({ name: 'street-2.png', type: 'image/png', bytes: await png(platform, crop(scene(), 180, 300)) }));

const PAGE_CORNERS = [[40, 25], [170, 35], [180, 130], [25, 120]];

/** True when (x, y) is inside the convex polygon, corners in order. */
function insidePolygon(points: number[][], x: number, y: number): boolean {
  let sign = 0;
  for (let i = 0; i < points.length; i++) {
    const [ax, ay] = points[i]!;
    const [bx, by] = points[(i + 1) % points.length]!;
    const cross = (bx! - ax!) * (y - ay!) - (by! - ay!) * (x - ax!);
    if (cross !== 0) {
      if (sign && Math.sign(cross) !== sign) return false;
      sign = Math.sign(cross);
    }
  }
  return true;
}

// A 200 x 150 photo of a pale page lying at an angle on a dark desk, with a dark band printed on it.
addFixture('page-photo', async (platform) => {
  const raster = newRaster(200, 150);
  for (let y = 0; y < 150; y++) {
    for (let x = 0; x < 200; x++) {
      const on = insidePolygon(PAGE_CORNERS, x + 0.5, y + 0.5);
      const band = on && y >= 70 && y < 80 && x >= 60 && x < 150;
      raster.data.set(band ? [40, 40, 120, 255] : on ? [242, 240, 234, 255] : [40, 48, 56, 255], (y * 200 + x) * 4);
    }
  }
  return { name: 'receipt.png', type: 'image/png', bytes: await png(platform, raster) };
});

/** A 600 x 800 page of "text" (rows of black word blocks), turned clockwise by `degrees` about its centre. */
function textPage(degrees: number, seed: number): Raster {
  const W = 600, H = 800;
  const level = new Uint8Array(W * H);
  const random = seededRandom(seed);
  for (let line = 0; line < 20; line++) {
    const top = 90 + line * 30;
    let x = 70;
    while (x < 520) {
      const word = 18 + Math.floor(random() * 60);
      for (let y = top; y < top + 11; y++) for (let u = x; u < Math.min(530, x + word); u++) level[y * W + u] = 1;
      x += word + 10;
    }
  }
  const raster = newRaster(W, H);
  const t = (degrees * Math.PI) / 180;
  const cos = Math.cos(t), sin = Math.sin(t);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // Where this pixel was before the page turned clockwise: turn back anticlockwise.
      const dx = x + 0.5 - W / 2, dy = y + 0.5 - H / 2;
      const u = Math.floor(dx * cos + dy * sin + W / 2), v = Math.floor(-dx * sin + dy * cos + H / 2);
      const ink = u >= 0 && v >= 0 && u < W && v < H && level[v * W + u] === 1;
      raster.data.set(ink ? [20, 20, 20, 255] : [255, 255, 255, 255], (y * W + x) * 4);
    }
  }
  return raster;
}

addFixture('tilted-scan', async (platform) => ({ name: 'letter.png', type: 'image/png', bytes: await png(platform, textPage(3, 11)) }));

// A two-page scan at 150 DPI (288 x 384 points a page): page 1 turned 2 degrees anticlockwise, page 2 level.
addFixture('tilted-scan-pdf', async (platform) => {
  const doc = await PDFDocument.create({ updateMetadata: false });
  for (const [degrees, seed] of [[-2, 21], [0, 22]] as const) {
    const image = await doc.embedPng(await png(platform, textPage(degrees, seed)));
    doc.addPage([288, 384]).drawImage(image, { x: 0, y: 0, width: 288, height: 384 });
  }
  return { name: 'scan.pdf', type: 'application/pdf', bytes: await doc.save({ useObjectStreams: false }) };
});

export const visionExamples: Examples = {
  'perspective-correct': [
    { title: 'corners given', args: { input: { fixture: 'page-photo' }, corners: '40,25 170,35 180,130 25,120', format: 'png' },
      expect: { files: { count: 1, type: 'image/png', image: { width: 155, height: 96 }, pixels: [{ x: 10, y: 10, rgba: [242, 240, 234, 255], tolerance: 2 }, { x: 77, y: 49, rgba: [40, 40, 120, 255], tolerance: 4 }] }, data: { name: 'receipt-straightened.png', width: 155, height: 96, corners: [[40, 25], [170, 35], [180, 130], [25, 120]], found: false } },
      source: 'width: the longer of the top edge (130.4) and bottom edge (155.3); height: the longer side, 96.2; the band runs across the middle' },
    { title: 'corners found in the picture', args: { input: { fixture: 'page-photo' }, format: 'png' }, expect: { files: { count: 1, type: 'image/png', image: { width: 156, height: 97 } }, data: { width: 156, height: 97, corners: [[39, 24], [170, 34], [180, 130], [24, 120]], found: true } },
      source: 'within a pixel of the corners the page was drawn with: the outline is found on its edges, which reach half a pixel outside' },
    { title: 'corners in any order, fixed size', args: { input: { fixture: 'page-photo' }, corners: '25,120 180,130 40,25 170,35', width: 100, height: 60 }, expect: { files: { count: 1, type: 'image/jpeg', image: { width: 100, height: 60 } }, data: { corners: [[40, 25], [170, 35], [180, 130], [25, 120]] } } },
    { title: 'three points are not enough', args: { input: { fixture: 'page-photo' }, corners: '40,25 170,35 180,130' }, expect: { error: 'needs four x,y points' } },
  ],
  'panorama-stitch': [
    { args: { inputs: [{ fixture: 'pano-left' }, { fixture: 'pano-right' }], format: 'png' }, expect: { files: { count: 1, type: 'image/png', image: { width: 479, height: 238 } }, data: { name: 'street-1-panorama.png', width: 479, height: 238, canvas: { width: 480, height: 240 }, photos: 2, model: 'perspective', pairs: [{ matches: 402, inliers: 363 }] } },
      source: 'two 300 x 240 crops of one 480 x 240 scene, overlapping by 120 pixels: the scene comes back within a pixel or two' },
    { title: 'flat pieces with the affine model', args: { inputs: [{ fixture: 'pano-left' }, { fixture: 'pano-right' }], model: 'affine', format: 'png' }, expect: { files: { count: 1, type: 'image/png', image: { width: 480, height: 239 } }, data: { canvas: { width: 480, height: 240 }, photos: 2, model: 'affine' } } },
    { title: 'one photo is not a panorama', args: { inputs: [{ fixture: 'pano-left' }] }, expect: { error: 'Give at least two overlapping photos' } },
  ],
  'image-deskew': [
    { args: { input: { fixture: 'tilted-scan' } }, expect: { files: { count: 1, type: 'image/png', image: { width: 600, height: 800 } }, data: { angle: 3, found: true }, contains: ['turned 3° clockwise'] },
      source: 'a page of word blocks turned 3 degrees clockwise when it was drawn' },
    { title: 'a picture without text is left alone', args: { input: { fixture: 'png' } }, expect: { data: { angle: 0, found: false } } },
  ],
  'pdf-deskew': [
    { args: { input: { fixture: 'tilted-scan-pdf' } }, expect: { files: { count: 1, type: 'application/pdf', pdfPages: 2 }, data: { pages: 2, straightened: 1, checked: [{ page: 1, angle: -2, found: true, straightened: true }, { page: 2, angle: 0, found: true, straightened: false }] } },
      source: 'page 1 was drawn turned 2 degrees anticlockwise, page 2 level' },
    { title: 'only page 2', args: { input: { fixture: 'tilted-scan-pdf' }, pages: '2' }, expect: { data: { straightened: 0, checked: [{ page: 2, angle: 0 }] } } },
  ],
};
