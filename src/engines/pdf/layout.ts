import { PDFArray, PDFPageLeaf, PDFRef, clip, degrees, endPath, popGraphicsState, pushGraphicsState, rectangle, rgb } from 'pdf-lib';
import type { PDFDocument, PDFEmbeddedPage, PDFPage } from 'pdf-lib';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { PAPER, PAPER_NAMES, checkNumber, copyInfo, formatPages, inputPdf, key, loadPdf, newPdf, normalRotation, pageSet, pageView, pdfResult, plural, round2, stem, unrotateSides, visibleBox } from './util.ts';
import type { Box } from './util.ts';

// Page geometry. Crop and margins only change the page boxes, so nothing is lost. N-up, booklet and resize
// redraw each source page as a form XObject on a new sheet, which keeps the page content exactly but not
// its annotations (links, form fields, comments).

interface Slot { embedded: PDFEmbeddedPage | undefined; rotation: 0 | 90 | 180 | 270; width: number; height: number }

/** Embed every page of `source` once, sharing fonts and images, and return a drawable slot per page. */
async function embedAll(target: PDFDocument, source: PDFDocument): Promise<Slot[]> {
  const pages = source.getPages();
  const drawable: PDFPage[] = [];
  const boxes: { left: number; bottom: number; right: number; top: number }[] = [];
  const slots: Slot[] = [];
  for (const page of pages) {
    page.node.delete(key('Annots'));
    const view = pageView(page);
    const contents = page.node.Contents();
    const blank = !contents || (contents instanceof PDFArray && contents.size() === 0);
    slots.push({ embedded: undefined, rotation: view.rotation, width: view.width, height: view.height });
    if (blank) continue;
    const box = visibleBox(page);
    drawable.push(page);
    boxes.push({ left: box.x, bottom: box.y, right: box.x + box.width, top: box.y + box.height });
  }
  const embedded = await target.embedPages(drawable, boxes);
  let next = 0;
  pages.forEach((page, i) => {
    if (drawable[next] === page) slots[i]!.embedded = embedded[next++];
  });
  return slots;
}

/** Embedding copies each source page object into the target; drop those copies and their content streams once the forms exist. */
async function dropPageCopies(target: PDFDocument): Promise<void> {
  await target.flush();
  const live = new Set(target.getPages().map((page) => page.ref));
  for (const [ref, object] of target.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFPageLeaf) || live.has(ref)) continue;
    const contents = object.get(key('Contents'));
    const list = contents instanceof PDFRef ? target.context.lookup(contents) : contents;
    if (list instanceof PDFArray) {
      for (let i = 0; i < list.size(); i++) {
        const item = list.get(i);
        if (item instanceof PDFRef) target.context.delete(item);
      }
    }
    if (contents instanceof PDFRef) target.context.delete(contents);
    target.context.delete(ref);
  }
}

/** Draw a slot scaled to fit inside `cell` and centred, upright as the source page is displayed. */
function place(sheet: PDFPage, slot: Slot, cell: Box, frame: boolean): void {
  const scale = Math.min(cell.width / slot.width, cell.height / slot.height);
  const width = slot.width * scale;
  const height = slot.height * scale;
  const x = cell.x + (cell.width - width) / 2;
  const y = cell.y + (cell.height - height) / 2;
  if (slot.embedded) {
    // The form is in unrotated page space; turn it clockwise by the page's /Rotate about its origin.
    const origin = slot.rotation === 90 ? { x, y: y + height }
      : slot.rotation === 180 ? { x: x + width, y: y + height }
      : slot.rotation === 270 ? { x: x + width, y }
      : { x, y };
    sheet.drawPage(slot.embedded, { ...origin, xScale: scale, yScale: scale, rotate: degrees(-slot.rotation) });
  }
  if (frame) sheet.drawRectangle({ x, y, width, height, borderColor: rgb(0.6, 0.6, 0.6), borderWidth: 0.5 });
}

const SHEET_VALUES = ['auto', ...PAPER_NAMES] as const;

function sheetSize(sheet: string, orientation: 'portrait' | 'landscape', first: Slot | undefined): [number, number] {
  const [short, long] = sheet === 'auto'
    ? [Math.min(first?.width ?? 595.28, first?.height ?? 841.89), Math.max(first?.width ?? 595.28, first?.height ?? 841.89)]
    : PAPER[sheet]!;
  return orientation === 'portrait' ? [short, long] : [long, short];
}

// Columns x rows on a landscape sheet; a portrait sheet swaps them.
const GRIDS: Record<string, readonly [number, number]> = { '2': [2, 1], '4': [2, 2], '6': [3, 2], '8': [4, 2], '9': [3, 3], '16': [4, 4] };

export const pdfNup: Engine = {
  id: 'pdf-n-up',
  outputsFiles: true,
  params: {
    input: inputPdf,
    perSheet: { type: 'enum', values: ['2', '4', '6', '8', '9', '16'], description: 'Source pages per output sheet.', default: '2' },
    sheet: { type: 'enum', values: SHEET_VALUES, description: 'Output sheet size; "auto" uses the size of the first source page.', default: 'auto' },
    orientation: { type: 'enum', values: ['auto', 'portrait', 'landscape'], description: 'Sheet orientation; "auto" picks the one that draws the first page larger.', default: 'auto' },
    margin: { type: 'number', description: 'Blank border around the sheet, in points (1/72 inch).', default: 18 },
    gap: { type: 'number', description: 'Space between pages, in points.', default: 9 },
    frame: { type: 'boolean', description: 'Draw a thin grey outline around each page.', default: false },
  },
  async run({ input, perSheet, sheet, orientation, margin, gap, frame }) {
    const file = input as FileData;
    checkNumber(margin, 'margin', 0, 200);
    checkNumber(gap, 'gap', 0, 200);
    const source = await loadPdf(file);
    const target = await newPdf();
    copyInfo(source, target);
    const slots = await embedAll(target, source);
    const [a, b] = GRIDS[perSheet]!;

    const layout = (turn: 'portrait' | 'landscape') => {
      const [width, height] = sheetSize(sheet, turn, slots[0]);
      const [cols, rows] = turn === 'landscape' ? [a, b] : [b, a];
      const cellWidth = (width - 2 * margin - (cols - 1) * gap) / cols;
      const cellHeight = (height - 2 * margin - (rows - 1) * gap) / rows;
      const first = slots[0];
      const scale = first ? Math.min(cellWidth / first.width, cellHeight / first.height) : 0;
      return { width, height, cols, rows, cellWidth, cellHeight, scale };
    };
    const portrait = layout('portrait');
    const landscape = layout('landscape');
    const chosen = orientation === 'portrait' ? portrait : orientation === 'landscape' ? landscape : landscape.scale > portrait.scale ? landscape : portrait;
    if (chosen.cellWidth <= 0 || chosen.cellHeight <= 0) throw new ToolError('"margin" and "gap" leave no room for the pages; make them smaller');

    const per = chosen.cols * chosen.rows;
    for (let start = 0; start < slots.length; start += per) {
      const page = target.addPage([chosen.width, chosen.height]);
      slots.slice(start, start + per).forEach((slot, i) => {
        const col = i % chosen.cols;
        const row = Math.floor(i / chosen.cols);
        place(page, slot, {
          x: margin + col * (chosen.cellWidth + gap),
          y: chosen.height - margin - (row + 1) * chosen.cellHeight - row * gap,
          width: chosen.cellWidth, height: chosen.cellHeight,
        }, frame);
      });
    }
    await dropPageCopies(target);
    return pdfResult(target, `${stem(file.name)}-${perSheet}up.pdf`, {
      sourcePages: slots.length, perSheet: per, columns: chosen.cols, rows: chosen.rows,
      sheetWidth: round2(chosen.width), sheetHeight: round2(chosen.height),
    }, `${plural(slots.length, 'page')} placed ${chosen.cols} x ${chosen.rows} on ${round2(chosen.width)} x ${round2(chosen.height)} pt sheets`);
  },
};

export const pdfBooklet: Engine = {
  id: 'pdf-booklet',
  outputsFiles: true,
  params: {
    input: inputPdf,
    sheet: { type: 'enum', values: SHEET_VALUES, description: 'Sheet size, used in landscape; "auto" is twice the width of the first source page.', default: 'auto' },
  },
  async run({ input, sheet }) {
    const file = input as FileData;
    const source = await loadPdf(file);
    const target = await newPdf();
    copyInfo(source, target);
    const slots = await embedAll(target, source);
    const first = slots[0];
    if (!first) throw new ToolError(`${file.name} has no pages`);
    const [width, height] = sheet === 'auto' ? [first.width * 2, first.height] : sheetSize(sheet, 'landscape', first);
    const total = Math.ceil(slots.length / 4) * 4;
    const blank: Slot = { embedded: undefined, rotation: 0, width: first.width, height: first.height };
    const at = (index: number): Slot => slots[index] ?? blank;
    const sides: number[][] = [];
    for (let i = 0; i < total / 4; i++) {
      sides.push([total - 1 - 2 * i, 2 * i], [2 * i + 1, total - 2 - 2 * i]);
    }
    for (const [left, right] of sides) {
      const page = target.addPage([width, height]);
      place(page, at(left!), { x: 0, y: 0, width: width / 2, height }, false);
      place(page, at(right!), { x: width / 2, y: 0, width: width / 2, height }, false);
    }
    await dropPageCopies(target);
    const order = sides.map((side) => side.map((index) => (index < slots.length ? index + 1 : null)));
    return pdfResult(target, `${stem(file.name)}-booklet.pdf`, {
      sourcePages: slots.length, blanksAdded: total - slots.length, sheetsOfPaper: total / 4, sides: order,
      sheetWidth: round2(width), sheetHeight: round2(height),
    }, `${plural(slots.length, 'page')} imposed on ${plural(total / 4, 'sheet')} of paper (${plural(total - slots.length, 'blank')} added); print double-sided, flipping on the short edge, then fold`);
  },
};

export const pdfResize: Engine = {
  id: 'pdf-resize',
  outputsFiles: true,
  params: {
    input: inputPdf,
    size: { type: 'enum', values: [...PAPER_NAMES, 'custom'], description: 'Target page size; "custom" uses width and height.', default: 'a4' },
    width: { type: 'number', description: 'Custom page width in points (1/72 inch), for size "custom".', default: 595.28 },
    height: { type: 'number', description: 'Custom page height in points, for size "custom".', default: 841.89 },
    orientation: { type: 'enum', values: ['auto', 'portrait', 'landscape'], description: '"auto" keeps each page\'s own orientation; for "custom" it uses width and height as given.', default: 'auto' },
    pages: { type: 'string', description: 'Pages to resize, such as "1-3,5"; empty means every page. Other pages are redrawn at their own size.', default: '' },
  },
  async run({ input, size, width, height, orientation, pages }) {
    const file = input as FileData;
    if (size === 'custom') {
      checkNumber(width, 'width', 1, 14400);
      checkNumber(height, 'height', 1, 14400);
    }
    const source = await loadPdf(file);
    const chosen = new Set(pageSet(pages, source.getPageCount()));
    const target = await newPdf();
    copyInfo(source, target);
    const slots = await embedAll(target, source);
    const sizes: { page: number; width: number; height: number }[] = [];
    slots.forEach((slot, i) => {
      let w = slot.width;
      let h = slot.height;
      if (chosen.has(i)) {
        [w, h] = size === 'custom' ? [width, height] : PAPER[size]!;
        const wantLandscape = orientation === 'auto' ? (size === 'custom' ? w > h : slot.width > slot.height) : orientation === 'landscape';
        if ((w > h) !== wantLandscape && w !== h) [w, h] = [h, w];
        sizes.push({ page: i + 1, width: round2(w), height: round2(h) });
      }
      place(target.addPage([w, h]), slot, { x: 0, y: 0, width: w, height: h }, false);
    });
    await dropPageCopies(target);
    return pdfResult(target, `${stem(file.name)}-resized.pdf`, { resized: [...chosen].map((i) => i + 1), size }, sizeNote(sizes));
  },
};

/** "Pages 1-3: now 540 x 720 pt (190.5 x 254 mm)", one line per size, so a person can check the result without opening it. */
function sizeNote(sizes: readonly { page: number; width: number; height: number }[]): string {
  const groups = new Map<string, number[]>();
  for (const { page, width, height } of sizes) {
    const text = `${width} x ${height} pt (${round1(width / MM)} x ${round1(height / MM)} mm)`;
    groups.set(text, [...(groups.get(text) ?? []), page - 1]);
  }
  return [...groups].map(([text, pages]) => `${pages.length === 1 ? 'Page' : 'Pages'} ${formatPages(pages)}: now ${text}`).join('\n');
}

const MM = 72 / 25.4;
const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Points per unit of the crop and margin amounts. */
const UNITS: Record<string, number> = { pt: 1, mm: MM, cm: MM * 10, in: 72 };

const side = (label: string) => ({ type: 'number' as const, description: `${label} side, in the chosen unit, measured on the page as displayed; overrides "all" for that side.` });

export const pdfBoxes: Engine = {
  id: 'pdf-boxes',
  outputsFiles: true,
  params: {
    input: inputPdf,
    mode: { type: 'enum', values: ['crop', 'margins'], description: 'Trim the visible page area, or extend it with blank space.', required: true },
    all: { type: 'number', description: 'Amount for all four sides, in the chosen unit.', default: 0 },
    unit: { type: 'enum', values: ['pt', 'mm', 'cm', 'in'], description: 'Unit of the amounts: points (1/72 inch), millimetres, centimetres or inches.', default: 'pt' },
    top: side('Top'),
    right: side('Right'),
    bottom: side('Bottom'),
    left: side('Left'),
    pages: { type: 'string', description: 'Pages to change, such as "1-3,5"; empty means every page.', default: '' },
  },
  async run({ input, mode, all, unit, top, right, bottom, left, pages }) {
    const file = input as FileData;
    const factor = UNITS[unit] ?? 1;
    // Amounts are checked in the unit given (up to 14,400 pt, 200 inches) and then worked in points.
    const pick = (value: number | undefined, label: string) => checkNumber(value ?? all, value === undefined ? 'all' : label, 0, round2(14400 / factor)) * factor;
    const shown = { top: pick(top, 'top'), right: pick(right, 'right'), bottom: pick(bottom, 'bottom'), left: pick(left, 'left') };
    if (shown.top + shown.right + shown.bottom + shown.left === 0) throw new ToolError(`Give "all" or at least one of "top", "right", "bottom", "left" as a positive amount (in ${unit})`);
    const doc = await loadPdf(file);
    const indices = pageSet(pages, doc.getPageCount());
    const sign = mode === 'crop' ? 1 : -1;
    const sizes: { page: number; width: number; height: number }[] = [];
    for (const index of indices) {
      const page = doc.getPage(index);
      const box = visibleBox(page);
      const sides = unrotateSides(page, shown);
      const next: Box = {
        x: box.x + sign * sides.left,
        y: box.y + sign * sides.bottom,
        width: box.width - sign * (sides.left + sides.right),
        height: box.height - sign * (sides.top + sides.bottom),
      };
      if (next.width < 1 || next.height < 1) {
        throw new ToolError(`Page ${index + 1} is ${round2(pageView(page).width)} x ${round2(pageView(page).height)} pt as displayed; cropping that much leaves nothing, so use smaller values`);
      }
      if (mode === 'margins') {
        // Clip the existing content to the old visible area, so the new margin is blank even where
        // content had been hidden outside the page boxes.
        page.node.normalize();
        const start = doc.context.register(doc.context.contentStream([pushGraphicsState(), rectangle(box.x, box.y, box.width, box.height), clip(), endPath()]));
        const end = doc.context.register(doc.context.contentStream([popGraphicsState()]));
        page.node.wrapContentStreams(start, end);
      }
      page.setMediaBox(next.x, next.y, next.width, next.height);
      page.setCropBox(next.x, next.y, next.width, next.height);
      // The remaining boxes may only lie inside the MediaBox; drop them rather than leave them inconsistent.
      for (const name of ['BleedBox', 'TrimBox', 'ArtBox']) page.node.delete(key(name));
      const turned = normalRotation(page) === 90 || normalRotation(page) === 270;
      sizes.push({ page: index + 1, width: round2(turned ? next.height : next.width), height: round2(turned ? next.width : next.height) });
    }
    const given = [top ?? all, right ?? all, bottom ?? all, left ?? all];
    const where = mode === 'crop' ? 'from' : 'on';
    const amounts = given.every((n) => n === given[0])
      ? `${given[0]} ${unit} ${where} each side`
      : ['top', 'right', 'bottom', 'left'].flatMap((name, i) => (given[i] ? [`${given[i]} ${unit} ${where} the ${name}`] : [])).join(', ');
    const note = `${mode === 'crop' ? 'Trimmed' : 'Added'} ${amounts}.\n${sizeNote(sizes)}`;
    return pdfResult(doc, `${stem(file.name)}-${mode === 'crop' ? 'cropped' : 'margins'}.pdf`, { changed: sizes, top: round2(shown.top), right: round2(shown.right), bottom: round2(shown.bottom), left: round2(shown.left), unit }, note);
  },
};
