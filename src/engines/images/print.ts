// Print layouts as PDFs at exact physical sizes: several copies of photos on
// one sheet (4 x 6, wallet, passport sizes) and one picture split across many
// sheets to assemble into a wall poster.
import { clip, endPath, popGraphicsState, pushGraphicsState, rectangle, rgb, StandardFonts, type PDFDocument, type PDFImage, type PDFPage } from 'pdf-lib';
import { need, type Graphics } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { newPdf, PAPER, PAPER_NAMES, pdfResult, round2 } from '../pdf/util.ts';
import { jpegWithDpi } from './exif-edit.ts';
import { encode, loadImage, rasterOf, resample, surfaceOf } from './io.ts';
import { cropRaster, reorient } from './pixels.ts';

const MM = 72 / 25.4;
const mm = (points: number) => round2(points / MM);

/** Named print sizes, width x height in points (portrait). */
const SIZES: Record<string, [number, number]> = {
  wallet: [2.5 * 72, 3.5 * 72],
  passport: [35 * MM, 45 * MM],
  'us-passport': [2 * 72, 2 * 72],
};

/** Sizes that are ID photos: they stay upright, never turned to suit the photo or the sheet. */
const UPRIGHT = new Set(['passport', 'us-passport']);

/** "4x6in", "10x15cm", "35x45mm", "wallet", "passport" or "us-passport" as points, portrait. A size without a unit is in inches when both sides are 10 or less ("4x6", "8x10"). */
export function parsePrintSize(text: string): [number, number] {
  const key = text.trim().toLowerCase();
  const named = SIZES[key];
  if (named) return named;
  const match = /^(\d+(?:\.\d+)?)[x×](\d+(?:\.\d+)?)(in|"|inch|inches|mm|cm)?$/.exec(key.replace(/\s+/g, ''));
  if (!match) throw new ToolError(`Cannot read print size "${text}"; use a size such as 4x6in, 10x15cm or 35x45mm, or wallet, passport or us-passport`);
  // Photo prints written without a unit (4x6, 5x7, 8x10) are in inches; larger bare numbers could be cm or mm.
  if (!match[3] && !(Number(match[1]) <= 10 && Number(match[2]) <= 10)) throw new ToolError(`Say which unit "${text}" is in, such as ${match[1]}x${match[2]}cm or ${match[1]}x${match[2]}mm`);
  const unit = !match[3] || match[3] === 'in' || match[3] === '"' || match[3].startsWith('inch') ? 72 : match[3] === 'cm' ? 10 * MM : MM;
  const [a, b] = [Number(match[1]) * unit, Number(match[2]) * unit];
  if (!(a >= 0.5 * MM && b >= 0.5 * MM)) throw new ToolError('Each side of the print size must be at least 0.5 mm');
  return [Math.min(a, b), Math.max(a, b)];
}

/** Lay out `count` slots: columns and rows of `slot` (w, h) on a page, with gaps, inside margins. */
const fitCount = (room: number, slot: number, gap: number) => Math.max(0, Math.floor((room + gap) / (slot + gap)));

/** A photo cut (or fitted) to a slot's aspect ratio, turned to match it, ready to embed. */
async function preparePhoto(graphics: Graphics, doc: PDFDocument, file: FileData, slot: [number, number], fill: boolean, upright: boolean): Promise<{ image: PDFImage; rotated: boolean; pixels: [number, number]; draw: [number, number]; shape: [number, number] }> {
  const loaded = await loadImage(file, graphics);
  let raster = rasterOf(loaded.surface);
  const shape: [number, number] = [raster.width, raster.height];
  const slotLandscape = slot[0] > slot[1];
  // A photo is turned only to match a slot of the other shape, and never for an ID photo or a square slot.
  const rotated = !upright && slot[0] !== slot[1] && raster.width !== raster.height && (raster.width > raster.height) !== slotLandscape;
  if (rotated) raster = reorient(raster, 6);
  const target = slot[0] / slot[1];
  let draw: [number, number] = [slot[0], slot[1]];
  if (fill) {
    // The largest centred rectangle of the slot's shape, so the photo fills it edge to edge.
    const wide = raster.width / raster.height > target;
    const w = wide ? Math.max(1, Math.round(raster.height * target)) : raster.width;
    const h = wide ? raster.height : Math.max(1, Math.round(raster.width / target));
    raster = cropRaster(raster, Math.floor((raster.width - w) / 2), Math.floor((raster.height - h) / 2), w, h);
  } else {
    const scale = Math.min(slot[0] / raster.width, slot[1] / raster.height);
    draw = [raster.width * scale, raster.height * scale];
  }
  // Very large photos are reduced to 600 pixels per inch of print, more than any printer resolves.
  const limit = Math.ceil((Math.max(draw[0], draw[1]) / 72) * 600);
  let surface = surfaceOf(graphics, raster);
  if (Math.max(raster.width, raster.height) > limit) {
    const scale = limit / Math.max(raster.width, raster.height);
    surface = resample(graphics, surface, Math.max(1, Math.round(raster.width * scale)), Math.max(1, Math.round(raster.height * scale)));
  }
  const png = loaded.kind !== 'jpeg';
  const bytes = await encode(graphics, surface, png ? 'png' : 'jpeg', 95, '#ffffff');
  const image = png ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  return { image, rotated, pixels: [surface.width, surface.height], draw, shape };
}

export const photoPrintLayout: Engine = {
  id: 'photo-print-layout',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, required: true, accept: ['image/*'], description: 'One or more photos; each gets its own set of copies' },
    size: { type: 'string', default: '4x6in', description: 'Print size of each copy: width x height with in, cm or mm (4x6in, 10x15cm, 35x45mm), or wallet (2.5 x 3.5 in), passport (35 x 45 mm) or us-passport (2 x 2 in); 4x6 without a unit means inches. Turned to suit each photo, except passport sizes, which stay upright' },
    paper: { type: 'enum', values: PAPER_NAMES, default: 'a4', description: 'Sheet size, portrait' },
    copies: { type: 'number', default: 0, description: 'Copies of each photo, 1-500; 0 fills one sheet with a single photo, or gives one copy each of several' },
    fit: { type: 'enum', values: ['fill', 'whole'], default: 'fill', description: 'fill crops each photo from the centre to the exact print shape; whole shows the whole photo, leaving blank bands' },
    gap: { type: 'number', default: 2, description: 'Space between copies in millimetres, 0-50' },
    margin: { type: 'number', default: 6, description: 'Blank border round the sheet in millimetres, 0-50 (most printers need about 5)' },
    guides: { type: 'boolean', default: true, description: 'Draw thin grey cutting lines round each copy' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const files = args.inputs as FileData[];
    const [short, long] = parsePrintSize(args.size);
    const sizeKey = String(args.size).trim().toLowerCase();
    const upright = UPRIGHT.has(sizeKey);
    const paper = paperName(args.paper);
    const gap = inRangeMm(args.gap, 'gap');
    const margin = inRangeMm(args.margin, 'margin');
    if (!Number.isInteger(args.copies) || args.copies < 0 || args.copies > 500) throw new ToolError('"copies" must be a whole number from 0 to 500');
    const [pageW, pageH] = PAPER[args.paper]!;
    const roomW = pageW - 2 * margin;
    const roomH = pageH - 2 * margin;
    // Choose the slot orientation that fits more copies on the sheet (portrait on a tie).
    const portrait = fitCount(roomW, short, gap) * fitCount(roomH, long, gap);
    const landscape = fitCount(roomW, long, gap) * fitCount(roomH, short, gap);
    const slot: [number, number] = landscape > portrait && !upright ? [long, short] : [short, long];
    const columns = fitCount(roomW, slot[0], gap);
    const rows = fitCount(roomH, slot[1], gap);
    const perPage = columns * rows;
    if (perPage === 0) throw new ToolError(`A ${mm(short)} x ${mm(long)} mm print does not fit on ${paper} paper inside ${mm(margin)} mm margins`);
    const copies = args.copies || (files.length === 1 ? perPage : 1);
    const doc = await newPdf();
    const gridW = columns * slot[0] + (columns - 1) * gap;
    const gridH = rows * slot[1] + (rows - 1) * gap;
    const left = (pageW - gridW) / 2;
    const top = (pageH + gridH) / 2;
    let page: PDFPage | undefined;
    let placed = 0;
    const photos: Record<string, unknown>[] = [];
    const notes: string[] = [];
    for (const file of files) {
      const prepared = await preparePhoto(graphics, doc, file, slot, args.fit === 'fill', upright);
      const dpi = Math.round(prepared.pixels[0] / (prepared.draw[0] / 72));
      photos.push({ name: file.name, copies, rotated: prepared.rotated, dpi });
      if (dpi < 150) notes.push(`${file.name} prints at only ${dpi} DPI at this size and may look soft (300 is ideal)`);
      if (upright && prepared.shape[0] > prepared.shape[1] && slot[0] < slot[1]) {
        notes.push(`${file.name} is a landscape photo; passport photos must be upright, so ${args.fit === 'fill' ? 'its centre was cut out' : 'it is shown whole with blank bands above and below'}. A portrait photo of the head and shoulders works best`);
      }
      for (let n = 0; n < copies; n++) {
        if (placed % perPage === 0) page = doc.addPage([pageW, pageH]);
        const cell = placed % perPage;
        const x = left + (cell % columns) * (slot[0] + gap);
        const y = top - Math.floor(cell / columns) * (slot[1] + gap) - slot[1];
        page!.drawImage(prepared.image, { x: x + (slot[0] - prepared.draw[0]) / 2, y: y + (slot[1] - prepared.draw[1]) / 2, width: prepared.draw[0], height: prepared.draw[1] });
        if (args.guides) page!.drawRectangle({ x, y, width: slot[0], height: slot[1], borderColor: rgb(0.7, 0.7, 0.7), borderWidth: 0.25 });
        placed++;
      }
    }
    const pages = doc.getPageCount();
    const assumed = /^\d+(\.\d+)?\s*[x×]\s*\d+(\.\d+)?$/.test(sizeKey) ? [`The size "${args.size}" was read as inches`] : [];
    const line = `${placed} cop${placed === 1 ? 'y' : 'ies'} of ${mm(slot[0])} x ${mm(slot[1])} mm on ${pages} ${paper} sheet${pages === 1 ? '' : 's'} (${columns} across, ${rows} down, ${perPage} per sheet). Print at 100% ("actual size"), not "fit to page".`;
    return pdfResult(doc, `${(files[0]!.name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'photos')}-print.pdf`,
      { copies: placed, perPage, columns, rows, slotMm: { width: mm(slot[0]), height: mm(slot[1]) }, paper: args.paper, photos },
      [line, ...photos.map((photo) => `  ${photo.name}: ${photo.copies} cop${photo.copies === 1 ? 'y' : 'ies'}, ${photo.dpi} DPI${photo.rotated ? ', turned 90 degrees to fit' : ''}`), ...assumed, ...notes].join('\n'));
  },
};

/** Paper names as people write them: A4, Letter, Tabloid. */
const paperName = (paper: string) => (/^a\d$/.test(paper) ? paper.toUpperCase() : paper.charAt(0).toUpperCase() + paper.slice(1));

function inRangeMm(value: number, name: string): number {
  if (!(value >= 0 && value <= 50)) throw new ToolError(`"${name}" must be a number of millimetres from 0 to 50`);
  return value * MM;
}

export const posterTilePrint: Engine = {
  id: 'poster-tile-print',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['image/*'], description: 'Picture to turn into a poster' },
    across: { type: 'number', default: 3, description: 'Poster width in sheets, 1-20; the number of rows follows from the picture\'s shape' },
    paper: { type: 'enum', values: PAPER_NAMES, default: 'a4', description: 'Sheet size' },
    orientation: { type: 'enum', values: ['portrait', 'landscape'], default: 'portrait', description: 'Orientation of each sheet' },
    margin: { type: 'number', default: 8, description: 'Unprinted border on each sheet in millimetres, 0-50; cut it off one side of each joint' },
    overlap: { type: 'number', default: 5, description: 'How much each sheet repeats of its neighbour, in millimetres (0-50), to hide joins and allow for glue' },
    guides: { type: 'boolean', default: true, description: 'Mark the printed area\'s corners and write each sheet\'s row and column in the margin' },
  },
  async run(args, platform) {
    const file = args.input as FileData;
    if (!Number.isInteger(args.across) || args.across < 1 || args.across > 20) throw new ToolError('"across" must be a whole number of sheets from 1 to 20');
    const margin = inRangeMm(args.margin, 'margin');
    const overlap = inRangeMm(args.overlap, 'overlap');
    const [a, b] = PAPER[args.paper]!;
    const [pageW, pageH] = args.orientation === 'landscape' ? [b, a] : [a, b];
    const printW = pageW - 2 * margin;
    const printH = pageH - 2 * margin;
    if (overlap >= Math.min(printW, printH)) throw new ToolError('"overlap" must be smaller than the printed area of a sheet');
    const doc = await newPdf();
    const graphics = need(platform, 'graphics');
    const loaded = await loadImage(file, graphics);
    const { width: px, height: py } = loaded.surface;
    const image = loaded.kind === 'jpeg' && loaded.orientation === 1 ? await doc.embedJpg(file.bytes) : await doc.embedPng(await encode(graphics, loaded.surface, 'png', 90, '#ffffff'));
    const stepX = printW - overlap;
    const stepY = printH - overlap;
    const posterW = args.across * stepX + overlap;
    const posterH = (posterW * py) / px;
    const down = Math.max(1, Math.ceil((posterH - overlap) / stepY));
    if (args.across * down > 400) throw new ToolError(`That poster would need ${args.across * down} sheets; use fewer sheets across`);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let row = 0; row < down; row++) {
      for (let col = 0; col < args.across; col++) {
        const page = doc.addPage([pageW, pageH]);
        // The picture is drawn whole on every sheet and clipped to the printed area; the PDF holds it once.
        page.pushOperators(pushGraphicsState(), rectangle(margin, margin, printW, printH), clip(), endPath());
        page.drawImage(image, { x: margin - col * stepX, y: pageH - margin + row * stepY - posterH, width: posterW, height: posterH });
        page.pushOperators(popGraphicsState());
        if (args.guides) {
          const grey = rgb(0.55, 0.55, 0.55);
          const tick = Math.min(margin, 5 * MM);
          if (tick > 0) {
            for (const [x, y] of [[margin, margin], [pageW - margin, margin], [margin, pageH - margin], [pageW - margin, pageH - margin]] as const) {
              page.drawLine({ start: { x: x < pageW / 2 ? x - tick : x, y }, end: { x: x < pageW / 2 ? x : x + tick, y }, thickness: 0.3, color: grey });
              page.drawLine({ start: { x, y: y < pageH / 2 ? y - tick : y }, end: { x, y: y < pageH / 2 ? y : y + tick }, thickness: 0.3, color: grey });
            }
          }
          if (margin >= 4 * MM) page.drawText(`Row ${row + 1} of ${down}, column ${col + 1} of ${args.across}`, { x: margin, y: Math.max(2, margin / 2 - 3), size: 7, font, color: grey });
        }
      }
    }
    const cm = (points: number) => round2(points / MM / 10);
    const dpi = Math.round(px / (posterW / 72));
    const notes = [`Print at 100% ("actual size"). The finished poster is ${cm(posterW)} x ${cm(posterH)} cm, at ${dpi} DPI.`];
    if (dpi < 72) notes.push(`At ${dpi} DPI the picture will look blocky up close; a larger picture or fewer sheets gives a sharper poster`);
    return pdfResult(doc, `${(file.name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'poster')}-poster.pdf`,
      // The printed area of each sheet and the overlap say where every sheet falls on the picture (the page draws it).
      { across: args.across, down, sheets: args.across * down, posterCm: { width: cm(posterW), height: cm(posterH) }, dpi, sheetCm: { width: cm(printW), height: cm(printH) }, overlapCm: cm(overlap) },
      `${args.across} x ${down} = ${args.across * down} ${paperName(args.paper)} sheet${args.across * down === 1 ? '' : 's'}. ${notes.join(' ')}`);
  },
};

/** The shape of a print as the smallest whole numbers with its proportions: 35 x 45 mm is 7:9. */
function proportions(widthMm: number, heightMm: number): string {
  const [a, b] = [Math.round(widthMm * 10), Math.round(heightMm * 10)];
  const gcd = (x: number, y: number): number => (y ? gcd(y, x % y) : x);
  const d = gcd(a, b);
  return `${a / d}:${b / d}`;
}

/** Which part of a photo of another shape is kept: the middle, or its top or bottom (left or right for a wide cut). */
const KEEP = ['center', 'top', 'bottom'] as const;

/**
 * One ID photo at an exact print size: the photo cut to the shape of the size (the largest rectangle of that shape,
 * from the part `position` names), scaled to the pixels the size takes at `dpi`, and saved as a JPEG whose header
 * records that DPI, so it prints at the size at 100%. It checks and says the size, the proportions and the
 * resolution; it cannot see a face, so it says that the rest of a document's rules are not checked.
 */
export const idPhoto: Engine = {
  id: 'id-photo',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['image/*'], description: 'A photo of the head and shoulders' },
    size: { type: 'string', default: 'us-passport', description: 'Size of the photo: us-passport (2 x 2 in), passport (35 x 45 mm, the size of Schengen and UK visa photos) or width x height with in, cm or mm (35x45mm, 2x2in, 5x7cm)' },
    dpi: { type: 'number', default: 300, description: 'Print resolution, 150-1200 dots per inch: the photo gets as many pixels as the size takes at it, and the DPI is written in the file' },
    position: { type: 'enum', values: [...KEEP], default: 'center', description: 'Which part of a photo of another shape is kept: the middle, or the top or bottom of a tall photo (the left or right of a wide one)' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const file = args.input as FileData;
    const dpi = args.dpi as number;
    if (!Number.isInteger(dpi) || dpi < 150 || dpi > 1200) throw new ToolError('"dpi" must be a whole number from 150 to 1200');
    // A photo is upright: the size is read as width x height, the narrower side first, as parsePrintSize gives it.
    const [short, long] = parsePrintSize(args.size);
    const [widthMm, heightMm] = [mm(short), mm(long)];
    const [width, height] = [Math.round((short / 72) * dpi), Math.round((long / 72) * dpi)];
    const loaded = await loadImage(file, graphics);
    const [W, H] = [loaded.surface.width, loaded.surface.height];
    // The largest rectangle of the photo's shape inside it.
    const shape = width / height;
    const tall = W / H < shape;
    const cutW = tall ? W : Math.max(1, Math.round(H * shape));
    const cutH = tall ? Math.max(1, Math.round(W / shape)) : H;
    const spare = tall ? H - cutH : W - cutW;
    const from = args.position === 'top' ? 0 : args.position === 'bottom' ? spare : Math.floor(spare / 2);
    const crop = { x: tall ? 0 : from, y: tall ? from : 0, width: cutW, height: cutH };
    const out = resample(graphics, loaded.surface, width, height, crop);
    const bytes = jpegWithDpi(await encode(graphics, out, 'jpeg', 95, '#ffffff'), dpi).bytes;
    const name = `${(file.name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'photo')}-${widthMm}x${heightMm}mm.jpg`;
    const ratio = proportions(widthMm, heightMm);
    const enlarged = cutW < width;
    const sides = tall ? ['top', 'bottom'] : ['left', 'right'];
    const cut = spare === 0 ? `Nothing was cut from the ${W} x ${H} photo: it already has these proportions.`
      : `Cut from the ${W} x ${H} photo: ${from} pixels from the ${sides[0]} and ${spare - from} from the ${sides[1]}, keeping ${args.position === 'center' ? 'its middle' : `its ${sides[args.position === 'top' ? 0 : 1]}`}.`;
    return {
      text: [
        `${name}: one ${widthMm} x ${heightMm} mm photo, ${width} x ${height} pixels at ${dpi} DPI.`,
        `Size: ${widthMm} x ${heightMm} mm when printed at 100% ("actual size"). Proportions: ${ratio}, width to height. Resolution: ${dpi} DPI, written in the file.`,
        cut,
        ...(enlarged ? [`The part kept is ${cutW} x ${cutH} pixels, enlarged to ${width} x ${height}: it may print soft. A larger photo prints sharper.`] : []),
        'Not checked: where the face is and how large, the background, the light, the expression or glasses. Check these against the rules of the document the photo is for.',
      ].join('\n'),
      data: { name, widthMm, heightMm, proportions: ratio, dpi, width, height, crop, enlarged },
      files: [{ name, type: 'image/jpeg', bytes }],
    };
  },
};
