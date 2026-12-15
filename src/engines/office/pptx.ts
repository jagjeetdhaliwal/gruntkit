import { ToolError, type Engine, type FileData, type Args, type ToolResult } from '../../registry.ts';
import type { Platform } from '../../platform.ts';
import { checkNumber, newPdf, pdfResult, plural, stem } from '../pdf/util.ts';
import { cleanBlocks, fontParam, formatCounter, makeStyle, Renderer, replacedNote, replaceParam, resolveImages, spansText, withWideFonts } from './layout.ts';
import type { Block, CounterKind, Span, Style, TableCell } from './layout.ts';
import { OfficePackage, child, descend, elements, find, isEl, mediaFile, relOfType, textOf } from './xml.ts';
import type { Relationship, XmlEl } from './xml.ts';

// PowerPoint presentations: the text, tables and pictures of each slide, top to bottom, one slide per page.

const EMU_PER_POINT = 12700;
const TITLE_TYPES = new Set(['title', 'ctrTitle']);
const SKIPPED_TYPES = new Set(['dt', 'ftr', 'sldNum', 'hdr']);

interface Box { x: number; y: number; width: number; height: number }
interface Placeholder { type: string; index: string | undefined }
/** Where list styles for a shape's paragraphs are looked up, nearest first. */
type StyleSources = (XmlEl | undefined)[];

interface Item { box?: Box; order: number; title: boolean; blocks: Block[] }

/** The position of a shape from its own transform. */
function readBox(properties: XmlEl | undefined): Box | undefined {
  const xfrm = child(properties, 'a:xfrm') ?? child(properties, 'p:xfrm');
  const off = child(xfrm, 'a:off');
  const ext = child(xfrm, 'a:ext');
  if (!off || !ext) return undefined;
  return { x: Number(off.attrs.x) || 0, y: Number(off.attrs.y) || 0, width: Number(ext.attrs.cx) || 0, height: Number(ext.attrs.cy) || 0 };
}

const readPlaceholder = (shape: XmlEl): Placeholder | undefined => {
  const ph = find(child(shape, 'p:nvSpPr') ?? child(shape, 'p:nvPicPr') ?? child(shape, 'p:nvGraphicFramePr'), 'p:ph');
  return ph ? { type: ph.attrs.type ?? 'obj', index: ph.attrs.idx } : undefined;
};

/** Placeholder shapes of a layout or master. */
function placeholders(root: XmlEl | undefined): { placeholder: Placeholder; shape: XmlEl }[] {
  const out: { placeholder: Placeholder; shape: XmlEl }[] = [];
  for (const shape of elements(descend(root, 'p:cSld', 'p:spTree'), 'p:sp')) {
    const placeholder = readPlaceholder(shape);
    if (placeholder) out.push({ placeholder, shape });
  }
  return out;
}

const bodyLike = (type: string): boolean => !TITLE_TYPES.has(type);

/** The layout or master shape a slide placeholder inherits from: same index, else same kind. */
function inherited(list: { placeholder: Placeholder; shape: XmlEl }[], wanted: Placeholder, byIndex: boolean): XmlEl | undefined {
  if (byIndex && wanted.index !== undefined) {
    const same = list.find((entry) => entry.placeholder.index === wanted.index);
    if (same) return same.shape;
  }
  const exact = list.find((entry) => entry.placeholder.type === wanted.type);
  if (exact) return exact.shape;
  if (TITLE_TYPES.has(wanted.type)) return list.find((entry) => TITLE_TYPES.has(entry.placeholder.type))?.shape;
  if (wanted.type === 'subTitle' || wanted.type === 'obj') return list.find((entry) => entry.placeholder.type === 'body')?.shape;
  return undefined;
}

type Bullet = { kind: 'none' } | { kind: 'char' } | { kind: 'number'; scheme: string; start: number };

function bulletOf(paragraphProps: XmlEl | undefined): Bullet | undefined {
  if (!paragraphProps) return undefined;
  if (child(paragraphProps, 'a:buNone')) return { kind: 'none' };
  const auto = child(paragraphProps, 'a:buAutoNum');
  if (auto) return { kind: 'number', scheme: auto.attrs.type ?? 'arabicPeriod', start: Number(auto.attrs.startAt ?? 1) || 1 };
  if (child(paragraphProps, 'a:buChar') || child(paragraphProps, 'a:buBlip')) return { kind: 'char' };
  return undefined;
}

function numberLabel(n: number, scheme: string): string {
  const match = /^(arabic|alphaLc|alphaUc|romanLc|romanUc)(Period|ParenR|ParenBoth|Plain)$/.exec(scheme);
  const kinds: Record<string, CounterKind> = { arabic: 'decimal', alphaLc: 'lowerLetter', alphaUc: 'upperLetter', romanLc: 'lowerRoman', romanUc: 'upperRoman' };
  const text = formatCounter(n, match ? kinds[match[1]!]! : 'decimal', true);
  const suffix = match?.[2] ?? 'Period';
  return suffix === 'ParenR' ? `${text})` : suffix === 'ParenBoth' ? `(${text})` : suffix === 'Plain' ? text : `${text}.`;
}

function runSpans(paragraph: XmlEl): Span[] {
  const spans: Span[] = [];
  for (const node of elements(paragraph)) {
    if (node.name === 'a:br') { spans.push({ text: '\n' }); continue; }
    if (node.name !== 'a:r' && node.name !== 'a:fld') continue;
    const props = child(node, 'a:rPr');
    const text = textOf(child(node, 'a:t')).replace(/\u000b/g, '\n');
    if (text === '') continue;
    const baseline = Number(props?.attrs.baseline ?? 0);
    spans.push({
      text,
      ...(props?.attrs.b === '1' || props?.attrs.b === 'true' ? { bold: true } : {}),
      ...(props?.attrs.i === '1' || props?.attrs.i === 'true' ? { italic: true } : {}),
      ...(props?.attrs.u !== undefined && props.attrs.u !== 'none' ? { underline: true } : {}),
      ...(props?.attrs.strike !== undefined && props.attrs.strike !== 'noStrike' ? { strike: true } : {}),
      ...(baseline > 0 ? { script: 'super' as const } : baseline < 0 ? { script: 'sub' as const } : {}),
    });
  }
  return spans;
}

/** Paragraphs of a text body as blocks, with bullets and numbers resolved through the style sources. */
function textBlocks(body: XmlEl | undefined, sources: StyleSources, heading?: number): Block[] {
  const blocks: Block[] = [];
  const counters: { scheme: string; value: number }[] = [];
  for (const paragraph of elements(body, 'a:p')) {
    const props = child(paragraph, 'a:pPr');
    const level = Math.min(Math.max(Number(props?.attrs.lvl ?? 0) || 0, 0), 8);
    const spans = runSpans(paragraph);
    if (spansText(spans).trim() === '') continue;
    let bullet = bulletOf(props);
    for (const source of sources) {
      if (bullet) break;
      bullet = bulletOf(child(source, `a:lvl${level + 1}pPr`));
    }
    counters.length = Math.min(counters.length, level + 1); // Deeper numbering starts again.
    let marker: string | undefined;
    if (bullet?.kind === 'number') {
      const current = counters[level];
      const value = current && current.scheme === bullet.scheme ? current.value + 1 : bullet.start;
      counters[level] = { scheme: bullet.scheme, value };
      marker = numberLabel(value, bullet.scheme);
    } else {
      delete counters[level];
      if (bullet?.kind === 'char') marker = '•';
    }
    if (heading !== undefined) blocks.push({ kind: 'text', spans, heading });
    else if (marker !== undefined) blocks.push({ kind: 'text', spans, marker, indent: 22 * (level + 1) });
    else blocks.push({ kind: 'text', spans, indent: 22 * level });
  }
  return blocks;
}

interface SlideContext {
  pkg: OfficePackage;
  rels: Map<string, Relationship>;
  layout: { placeholder: Placeholder; shape: XmlEl }[];
  master: { placeholder: Placeholder; shape: XmlEl }[];
  masterStyles: XmlEl | undefined;
  counts: { tables: number; pictures: number; graphics: number };
}

/** Map a box inside a group to slide coordinates. */
interface GroupTransform { scaleX: number; scaleY: number; dx: number; dy: number }
const applyGroup = (box: Box | undefined, group: GroupTransform | undefined): Box | undefined =>
  box && group ? { x: box.x * group.scaleX + group.dx, y: box.y * group.scaleY + group.dy, width: box.width * group.scaleX, height: box.height * group.scaleY } : box;

function collect(tree: XmlEl, context: SlideContext, items: Item[], group?: GroupTransform): void {
  for (const node of tree.children) {
    if (!isEl(node)) continue;
    const order = items.length;
    if (node.name === 'p:sp') {
      const placeholder = readPlaceholder(node);
      if (placeholder && SKIPPED_TYPES.has(placeholder.type)) continue;
      const layoutShape = placeholder ? inherited(context.layout, placeholder, true) : undefined;
      const masterShape = placeholder ? inherited(context.master, placeholder, false) : undefined;
      const body = child(node, 'p:txBody');
      const title = placeholder !== undefined && TITLE_TYPES.has(placeholder.type);
      const masterStyle = !placeholder ? 'p:otherStyle' : title ? 'p:titleStyle' : bodyLike(placeholder.type) && ['body', 'subTitle', 'obj'].includes(placeholder.type) ? 'p:bodyStyle' : 'p:otherStyle';
      const sources: StyleSources = [child(body, 'a:lstStyle'), descend(layoutShape, 'p:txBody', 'a:lstStyle'), descend(masterShape, 'p:txBody', 'a:lstStyle'), child(context.masterStyles, masterStyle)];
      const blocks = textBlocks(body, sources, title ? 1 : undefined);
      if (blocks.length === 0) continue;
      const box = applyGroup(readBox(child(node, 'p:spPr')), group) ?? readBox(child(layoutShape, 'p:spPr')) ?? readBox(child(masterShape, 'p:spPr'));
      items.push({ box, order, title, blocks });
    } else if (node.name === 'p:pic') {
      const id = find(node, 'a:blip')?.attrs['r:embed'];
      const rel = id === undefined ? undefined : context.rels.get(id);
      const file = rel && !rel.external ? mediaFile(context.pkg, rel.target) : undefined;
      const placeholder = readPlaceholder(node);
      const box = applyGroup(readBox(child(node, 'p:spPr')), group) ?? (placeholder ? readBox(child(inherited(context.layout, placeholder, true), 'p:spPr')) : undefined);
      if (!file) { items.push({ box, order, title: false, blocks: [{ kind: 'text', spans: [{ text: '[linked picture not fetched]', italic: true }] }] }); continue; }
      context.counts.pictures++;
      const sized = box && box.width > 0 && box.height > 0 ? { width: box.width / EMU_PER_POINT, height: box.height / EMU_PER_POINT } : {};
      items.push({ box, order, title: false, blocks: [{ kind: 'imageSource', file, ...sized, label: find(node, 'p:cNvPr')?.attrs.name }] });
    } else if (node.name === 'p:graphicFrame') {
      const table = find(node, 'a:tbl');
      const box = applyGroup(readBox(node), group);
      if (!table) { context.counts.graphics++; continue; }
      context.counts.tables++;
      const rows: TableCell[][] = [];
      for (const tr of elements(table, 'a:tr')) {
        const row: TableCell[] = [];
        for (const tc of elements(tr, 'a:tc')) {
          if (tc.attrs.hMerge === '1' || tc.attrs.hMerge === 'true') continue; // Covered by the cell to its left.
          const mergeUp = tc.attrs.vMerge === '1' || tc.attrs.vMerge === 'true';
          const content = mergeUp ? [] : elements(child(tc, 'a:txBody'), 'a:p').map(runSpans).filter((spans) => spansText(spans).trim() !== '');
          row.push({ content, span: Math.max(Number(tc.attrs.gridSpan ?? 1) || 1, 1), mergeUp });
        }
        if (row.length > 0) rows.push(row);
      }
      const firstRow = child(table, 'a:tblPr')?.attrs.firstRow;
      if (rows.length > 0) items.push({ box, order, title: false, blocks: [{ kind: 'table', rows, headerRows: (firstRow === '1' || firstRow === 'true') && rows.length > 1 ? 1 : 0 }] });
    } else if (node.name === 'p:grpSp') {
      const xfrm = descend(node, 'p:grpSpPr', 'a:xfrm');
      const off = child(xfrm, 'a:off');
      const ext = child(xfrm, 'a:ext');
      const childOff = child(xfrm, 'a:chOff');
      const childExt = child(xfrm, 'a:chExt');
      let inner = group;
      if (off && ext && childOff && childExt) {
        const scaleX = (Number(ext.attrs.cx) || 1) / (Number(childExt.attrs.cx) || 1);
        const scaleY = (Number(ext.attrs.cy) || 1) / (Number(childExt.attrs.cy) || 1);
        // First into this group's frame, then through any outer group.
        const own: GroupTransform = { scaleX, scaleY, dx: (Number(off.attrs.x) || 0) - (Number(childOff.attrs.x) || 0) * scaleX, dy: (Number(off.attrs.y) || 0) - (Number(childOff.attrs.y) || 0) * scaleY };
        inner = group ? { scaleX: own.scaleX * group.scaleX, scaleY: own.scaleY * group.scaleY, dx: own.dx * group.scaleX + group.dx, dy: own.dy * group.scaleY + group.dy } : own;
      }
      collect(node, context, items, inner);
    } else if (node.name === 'mc:AlternateContent') {
      const pick = child(node, 'mc:Choice') ?? child(node, 'mc:Fallback');
      if (pick) collect(pick, context, items, group);
    } else if (node.name === 'p:cxnSp') {
      // Connector lines carry no content.
    }
  }
}

/**
 * Reading order: the title first, then shapes from top to bottom, with shapes that share a band of
 * the slide (their tops within half the height of the shorter one) read left to right. Shapes with
 * no known position follow in the order they are stored.
 */
function readingOrder(items: Item[]): Item[] {
  const title = items.find((item) => item.title);
  const rest = items.filter((item) => item !== title);
  const placed = rest.filter((item) => item.box).sort((a, b) => a.box!.y - b.box!.y || a.box!.x - b.box!.x || a.order - b.order);
  const bands: Item[][] = [];
  for (const item of placed) {
    const band = bands[bands.length - 1];
    const lead = band?.[0];
    if (band && lead && item.box!.y - lead.box!.y < Math.min(lead.box!.height, item.box!.height) / 2) band.push(item);
    else bands.push([item]);
  }
  const ordered = bands.flatMap((band) => band.sort((a, b) => a.box!.x - b.box!.x || a.order - b.order));
  return [...(title ? [title] : []), ...ordered, ...rest.filter((item) => !item.box)];
}

const FIT_STEPS = [1, 0.9, 0.8, 0.7, 0.6, 0.5];

export const pptxToPdf: Engine = {
  id: 'pptx-to-pdf',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'The PowerPoint presentation (.pptx). An older .ppt file is not read (save it as .pptx in PowerPoint, LibreOffice or Google Slides first), nor is one protected with a password.', required: true, accept: ['.pptx', '.ppsx'] },
    notes: { type: 'boolean', description: 'Add the speaker notes of each slide that has any, on a page of their own after the slide.', default: false },
    hiddenSlides: { type: 'boolean', description: 'Include slides marked as hidden; by default they are skipped, as when presenting.', default: false },
    margin: { type: 'number', description: 'Page margin in points (1/72 inch).', default: 40 },
    fontSize: { type: 'number', description: 'Body font size in points; the slide title is twice this size. A slide whose content does not fit its page is set smaller, down to half size.', default: 16 },
    lineHeight: { type: 'number', description: 'Line height as a multiple of the font size.', default: 1.25 },
    font: fontParam,
    replaceUnsupported: replaceParam,
  },
  run: (args, platform) => withWideFonts((attempt) => convertPptx(args, platform, attempt)),
};

/** Converts a presentation; `attempt` says whether the wide fonts are embedded (see withWideFonts). */
async function convertPptx(args: Args, platform: Platform, attempt: 'first' | 'wide'): Promise<ToolResult> {
  const file = args.input as FileData;
  checkNumber(args.fontSize, 'fontSize', 4, 72);
  checkNumber(args.lineHeight, 'lineHeight', 0.8, 5);
  checkNumber(args.margin, 'margin', 0, 400);
  const pkg = new OfficePackage(file, '.pptx');
  const main = pkg.main('ppt/presentation.xml', 'p:presentation', '.pptx');
  const rels = pkg.rels(main.path);
  const slideSize = child(main.root, 'p:sldSz');
  const size: [number, number] = [(Number(slideSize?.attrs.cx) || 9144000) / EMU_PER_POINT, (Number(slideSize?.attrs.cy) || 6858000) / EMU_PER_POINT];
  if (size[0] - 2 * args.margin < 72 || size[1] - 2 * args.margin < 72) throw new ToolError('"margin" leaves less than one inch of the slide; make it smaller');

  const slidePaths = elements(child(main.root, 'p:sldIdLst'), 'p:sldId').map((entry) => rels.get(entry.attrs['r:id'] ?? '')?.target).filter((path): path is string => path !== undefined);
  if (slidePaths.length === 0) throw new ToolError(`${file.name} has no slides`);

  const doc = await newPdf();
  const style = await makeStyle(doc, args, platform, attempt);
  const counts = { tables: 0, pictures: 0, graphics: 0 };
  const images = { images: 0, imagesNotShown: 0 };
  const report: { slide: number; title: string; pages: number; scale: number; notesPages: number }[] = [];
  let hidden = 0;
  const layouts = new Map<string, { list: ReturnType<typeof placeholders>; masterPath: string | undefined }>();
  const masters = new Map<string, { list: ReturnType<typeof placeholders>; styles: XmlEl | undefined }>();

  for (const [index, path] of slidePaths.entries()) {
    const root = pkg.xml(path);
    if (!root || root.name !== 'p:sld') throw new ToolError(`${file.name}: slide ${index + 1} is missing from the package`);
    if ((root.attrs.show === '0' || root.attrs.show === 'false') && !args.hiddenSlides) { hidden++; continue; }
    const slideRels = pkg.rels(path);
    const layoutPath = relOfType(slideRels, 'slideLayout')?.target;
    if (layoutPath !== undefined && !layouts.has(layoutPath)) {
      layouts.set(layoutPath, { list: placeholders(pkg.xml(layoutPath)), masterPath: relOfType(pkg.rels(layoutPath), 'slideMaster')?.target });
    }
    const layout = layoutPath === undefined ? undefined : layouts.get(layoutPath);
    const masterPath = layout?.masterPath;
    if (masterPath !== undefined && !masters.has(masterPath)) {
      const masterRoot = pkg.xml(masterPath);
      masters.set(masterPath, { list: placeholders(masterRoot), styles: child(masterRoot, 'p:txStyles') });
    }
    const master = masterPath === undefined ? undefined : masters.get(masterPath);
    const items: Item[] = [];
    const tree = descend(root, 'p:cSld', 'p:spTree');
    if (tree) collect(tree, { pkg, rels: slideRels, layout: layout?.list ?? [], master: master?.list ?? [], masterStyles: master?.styles, counts }, items);
    const ordered = readingOrder(items);
    const blocks = ordered.flatMap((item) => item.blocks);
    cleanBlocks(blocks, style.guard);
    await resolveImages(blocks, doc, platform, images);
    const hasText = blocks.some((block) => block.kind === 'text' || block.kind === 'table');
    for (const block of blocks) if (block.kind === 'image' && hasText) block.maxHeightShare = 0.6;

    // Find the largest text size at which the slide fits one page.
    let scale = FIT_STEPS[FIT_STEPS.length - 1]!;
    const scaled = (factor: number): Style => ({ ...style, base: style.base * factor });
    for (const step of FIT_STEPS) {
      const trial = new Renderer(await newPdf(), size, args.margin, scaled(step), { dry: true, imageScale: step });
      trial.render(blocks);
      if (trial.flow.pages === 1) { scale = step; break; }
    }
    const before = doc.getPageCount();
    new Renderer(doc, size, args.margin, scaled(scale), { imageScale: scale }).render(blocks);
    const pages = doc.getPageCount() - before;

    let notesPages = 0;
    if (args.notes) {
      const notesPath = relOfType(slideRels, 'notesSlide')?.target;
      const notesTree = descend(notesPath ? pkg.xml(notesPath) : undefined, 'p:cSld', 'p:spTree');
      const noteBlocks = elements(notesTree, 'p:sp')
        .filter((shape) => readPlaceholder(shape)?.type === 'body')
        .flatMap((shape) => textBlocks(child(shape, 'p:txBody'), [descend(shape, 'p:txBody', 'a:lstStyle')]));
      if (noteBlocks.length > 0) {
        cleanBlocks(noteBlocks, style.guard);
        const start = doc.getPageCount();
        new Renderer(doc, size, args.margin, scaled(0.75)).render([{ kind: 'text', spans: [{ text: `Notes for slide ${index + 1}` }], heading: 3 }, ...noteBlocks]);
        notesPages = doc.getPageCount() - start;
      }
    }
    const titleBlock = ordered.find((item) => item.title)?.blocks[0];
    report.push({ slide: index + 1, title: titleBlock?.kind === 'text' ? spansText(titleBlock.spans).replace(/\s+/g, ' ').trim() : '', pages, scale, notesPages });
  }
  if (report.length === 0) throw new ToolError(`Every slide of ${file.name} is hidden; set "hiddenSlides" to true to include them`);

  const overflowed = report.filter((slide) => slide.pages > 1).length;
  const remarks = [
    hidden ? `${plural(hidden, 'hidden slide')} skipped` : '', counts.graphics ? `${plural(counts.graphics, 'chart or diagram')} dropped` : '',
    images.imagesNotShown ? `${plural(images.imagesNotShown, 'picture')} in a format that could not be decoded` : '',
    overflowed ? `${plural(overflowed, 'slide')} did not fit one page even at half size and run${overflowed === 1 ? 's' : ''} onto more` : '', replacedNote(style.guard),
  ].filter(Boolean);
  const note = `${plural(report.length, 'slide')} on ${Math.round(size[0])} x ${Math.round(size[1])} pt pages, ${plural(images.images, 'picture')}, ${plural(counts.tables, 'table')}`
    + `\nSlide text and pictures in reading order; positions, shapes, themes and backgrounds are not reproduced.${remarks.length ? `\n${remarks.join('; ')}` : ''}`;
  return pdfResult(doc, `${stem(file.name)}.pdf`, {
    slides: report, hiddenSlidesSkipped: hidden, ...images, tables: counts.tables, graphicsDropped: counts.graphics, replacedCharacters: style.guard.replaced,
  }, note);
}

