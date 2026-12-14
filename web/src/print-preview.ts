// Pictures of what a print tool's file will look like, drawn on the page from the result: a PDF or an
// STL cannot be shown as it is, and nobody should find out at the printer (or after a six-hour print)
// that the crop, the grid or the photo was wrong. Loaded only on those tools' pages.
import type { Args, FileData, ToolResult } from '../../src/registry.ts';
import { h } from './dom.ts';
import { browserPlatform } from './platform.ts';

/** Widest the drawn preview is, in pixels. */
const WIDTH = 480;

const figure = (picture: HTMLCanvasElement | HTMLImageElement, caption: string): HTMLElement =>
  h('figure', { className: 'print-preview' }, picture, h('figcaption', { className: 'hint', textContent: caption }));

/** The first sheet of the layout PDF, drawn by pdf.js as it will print. */
async function firstSheet(result: ToolResult): Promise<HTMLElement | undefined> {
  const pdf = result.files?.find((file) => file.type === 'application/pdf');
  if (!pdf) return undefined;
  const { renderPdfPage } = await import('../../src/engines/pdf/render.ts');
  const page = await renderPdfPage(pdf, 0, { scale: 0.75 }, { ...browserPlatform, progress: undefined });
  const canvas = document.createElement('canvas');
  canvas.width = page.surface.width;
  canvas.height = page.surface.height;
  canvas.getContext('2d')!.drawImage(page.surface.source, 0, 0);
  const data = result.data as { copies?: number; perPage?: number } | undefined;
  const sheets = data?.copies && data.perPage ? Math.ceil(data.copies / data.perPage) : 1;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'The first sheet of the layout');
  return figure(canvas, sheets > 1 ? `Sheet 1 of ${sheets}, as it will print.` : 'The sheet, as it will print.');
}

const picture = async (file: FileData): Promise<ImageBitmap> => createImageBitmap(new Blob([file.bytes as BlobPart], { type: file.type }));

/** The picture with each sheet's printed area drawn over it, labelled with the row and column the PDF prints. */
async function posterGrid(args: Args, result: ToolResult): Promise<HTMLElement | undefined> {
  const data = result.data as { across?: number; down?: number; posterCm?: { width: number; height: number }; sheetCm?: { width: number; height: number }; overlapCm?: number } | undefined;
  if (!data?.across || !data.down || !data.posterCm || !data.sheetCm || data.overlapCm === undefined) return undefined;
  const image = await picture(args.input as FileData);
  const { across, down, posterCm, sheetCm, overlapCm } = data;
  const stepX = sheetCm.width - overlapCm;
  const stepY = sheetCm.height - overlapCm;
  const scale = WIDTH / posterCm.width;
  // The last row of sheets can reach past the bottom of the picture: that part prints blank.
  const coverH = Math.max(posterCm.height, down * stepY + overlapCm);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = Math.round(coverH * scale);
  const c = canvas.getContext('2d')!;
  // Grey where a sheet prints nothing, so it is not taken for white in the picture.
  c.fillStyle = '#d9d6ce';
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.drawImage(image, 0, 0, WIDTH, posterCm.height * scale);
  image.close();
  const size = Math.max(9, Math.min(14, (stepX * scale) / 5));
  c.font = `600 ${size}px system-ui, sans-serif`;
  c.textBaseline = 'top';
  for (let row = 0; row < down; row++) {
    for (let col = 0; col < across; col++) {
      const [x, y, w, hgt] = [col * stepX * scale, row * stepY * scale, sheetCm.width * scale, sheetCm.height * scale];
      // A dark line with a light one inside shows on dark and light parts of the picture alike.
      c.lineWidth = 2;
      c.strokeStyle = 'rgba(0, 0, 0, 0.7)';
      c.strokeRect(x + 1, y + 1, w - 2, hgt - 2);
      c.lineWidth = 1;
      c.strokeStyle = 'rgba(255, 255, 255, 0.8)';
      c.strokeRect(x + 2.5, y + 2.5, w - 5, hgt - 5);
      const label = `R${row + 1} C${col + 1}`;
      const pad = 4;
      const width = c.measureText(label).width;
      c.fillStyle = 'rgba(0, 0, 0, 0.65)';
      c.fillRect(x + 4, y + 4, width + 2 * pad, size + 2 * pad);
      c.fillStyle = '#ffffff';
      c.fillText(label, x + 4 + pad, y + 4 + pad);
    }
  }
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `The picture split into ${across} by ${down} sheets`);
  const blank = coverH - posterCm.height > 0.05 ? ' Grey parts of the bottom row stay blank.' : '';
  return figure(canvas, `How the picture falls across the ${across * down} sheets. R2 C3 is row 2, column 3, as printed in each sheet's margin; the sheets overlap by ${Math.round(overlapCm * 100) / 10} mm.${blank}`);
}

/** The plate as it looks held up to a light: thin parts glow, thick parts stay dark. An estimate, not a render. */
async function backlit(args: Args, result: ToolResult): Promise<HTMLElement | undefined> {
  const data = result.data as { columns?: number; rows?: number; minThickness?: number; maxThickness?: number; invert?: boolean } | undefined;
  if (!data?.columns || !data.rows || data.minThickness === undefined || data.maxThickness === undefined) return undefined;
  const image = await picture(args.input as FileData);
  const { columns, rows, minThickness: thin, maxThickness: thick } = data;
  const canvas = document.createElement('canvas');
  canvas.width = columns;
  canvas.height = rows;
  const c = canvas.getContext('2d')!;
  c.drawImage(image, 0, 0, columns, rows);
  image.close();
  const pixels = c.getImageData(0, 0, columns, rows);
  const d = pixels.data;
  // Light fades through the plastic about exponentially: the thickest part lets through about a fifteenth of the thinnest.
  const fade = Math.log(15) / (thick - thin);
  for (let i = 0; i < d.length; i += 4) {
    const alpha = d[i + 3]! / 255;
    // The same grey the model is made from: transparent parts count as white.
    const grey = ((0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!) * alpha + 255 * (1 - alpha)) / 255;
    const depth = (thick - thin) * (data.invert ? grey : 1 - grey);
    const light = Math.exp(-fade * depth);
    // A warm lamp behind white plastic.
    d[i] = Math.round(255 * light);
    d[i + 1] = Math.round(236 * light);
    d[i + 2] = Math.round(200 * light);
    d[i + 3] = 255;
  }
  c.putImageData(pixels, 0, 0);
  canvas.className = 'stretch';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'The lithophane lit from behind');
  return figure(canvas, 'Roughly how it looks lit from behind. Check it is the right way up and not too dark; tick Invert for a front-lit print.');
}

/** The preview for an engine's result, or undefined when it has none or cannot be drawn. */
export async function printPreview(engineId: string, args: Args, result: ToolResult): Promise<HTMLElement | undefined> {
  try {
    if (engineId === 'photo-print-layout') return await firstSheet(result);
    if (engineId === 'poster-tile-print') return await posterGrid(args, result);
    if (engineId === 'lithophane') return await backlit(args, result);
  } catch (error) {
    console.error(error); // The file is still there to download; only the picture is missing.
  }
  return undefined;
}
