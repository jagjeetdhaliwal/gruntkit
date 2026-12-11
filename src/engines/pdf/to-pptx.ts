// PDF pages as PowerPoint slides: each page drawn as a picture on a slide of its own.
import { need, type ImageFormat } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { MAX_SLIDE, MIN_SLIDE, PPTX_MIME, writePictureDeck, type SlidePicture } from '../office/pptx-write.ts';
import { checkDpi, dpiParam, fontWarning, openPdfRenderer, renderSize } from './render.ts';
import { checkNumber, inputPdf, pageSet, plural, stem } from './util.ts';

const EMU_PER_POINT = 12700;

/** Fit a page of w x h points inside the slide size limits, keeping its shape. */
function slideSize(width: number, height: number): [number, number] {
  let w = width * EMU_PER_POINT, h = height * EMU_PER_POINT;
  const down = Math.min(1, MAX_SLIDE / w, MAX_SLIDE / h);
  w *= down; h *= down;
  const up = Math.max(1, MIN_SLIDE / w, MIN_SLIDE / h);
  w = Math.min(MAX_SLIDE, w * up); h = Math.min(MAX_SLIDE, h * up);
  return [Math.round(w), Math.round(h)];
}

export const pdfToPptx: Engine = {
  id: 'pdf-to-pptx',
  outputsFiles: true,
  params: {
    input: inputPdf,
    pages: { type: 'string', description: 'Pages to include, 1-based, such as "1-3,5,8-"; empty means every page.', default: '' },
    dpi: dpiParam(150, 'Resolution of each page picture'),
    format: { type: 'enum', values: ['jpeg', 'png'], description: 'Picture format: jpeg keeps the file small; png is lossless and sharper for text and line art, but larger.', default: 'jpeg' },
    quality: { type: 'number', description: 'JPEG quality, 1-100.', default: 85 },
  },
  async run({ input, pages, dpi, format, quality }, platform) {
    const file = input as FileData;
    const graphics = need(platform, 'graphics');
    checkDpi(dpi);
    checkNumber(quality, 'quality', 1, 100);
    const renderer = await openPdfRenderer(file, platform);
    try {
      const indices = pageSet(pages, renderer.pageCount);
      if (indices.length > 500) throw new ToolError(`That is ${indices.length} slides; the limit is 500, so choose fewer "pages"`);
      const sizes = [];
      for (const index of indices) {
        const size = await renderer.size(index);
        renderSize(size, dpi / 72, `Page ${index + 1}`);
        sizes.push(size);
      }
      // The deck takes the first page's shape; a page of another shape is fitted inside its slide.
      const [slideW, slideH] = slideSize(sizes[0]!.width, sizes[0]!.height);
      const pictures: SlidePicture[] = [];
      let missing: string[] = [];
      for (const [i, index] of indices.entries()) {
        const rendered = await renderer.render(index, { dpi, background: '#ffffff' });
        missing = rendered.missingFonts;
        const bytes = await graphics.encode(rendered.surface, format as ImageFormat, quality / 100);
        const fit = Math.min(slideW / sizes[i]!.width, slideH / sizes[i]!.height);
        pictures.push({ bytes, format: format as 'png' | 'jpeg', width: sizes[i]!.width * fit, height: sizes[i]!.height * fit, description: `Page ${index + 1} of ${file.name}` });
      }
      const bytes = writePictureDeck(slideW, slideH, pictures, stem(file.name));
      const name = `${stem(file.name)}.pptx`;
      const inches = (emu: number) => +(emu / 914400).toFixed(2);
      return {
        text: [`${name} (${plural(pictures.length, 'slide')}, ${bytes.length} bytes): pages ${indices.length === renderer.pageCount ? 'all' : indices.map((i) => i + 1).join(', ')} of ${file.name} as ${format === 'png' ? 'PNG' : 'JPEG'} pictures at ${dpi} DPI on ${inches(slideW)} x ${inches(slideH)} inch slides.`,
          'Each slide is a picture of the page: its text cannot be edited in PowerPoint.', ...fontWarning(missing)].join('\n'),
        data: { file: name, slides: pictures.length, pages: indices.map((i) => i + 1), slideWidthEmu: slideW, slideHeightEmu: slideH, dpi, format, bytes: bytes.length, missingFonts: missing },
        files: [{ name, type: PPTX_MIME, bytes }],
      };
    } finally {
      await renderer.close();
    }
  },
};
