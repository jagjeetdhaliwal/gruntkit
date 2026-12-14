import { PDFArray, PDFDict, PDFName, PDFRawStream, PDFRef, decodePDFRawStream } from 'pdf-lib';
import type { PDFDocument, PDFPageLeaf } from 'pdf-lib';
import { need } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { checkDpi, cssHex, dpiParam, fontWarning, openPdfRenderer, renderSize, type PageRect, type PageSize, type TextRun } from './render.ts';
import { checkNumber, copyInfo, formatPages, inputPdf, loadPdf, newPdf, pageSet, pdfResult, plural, round2, stem } from './util.ts';

// True redaction. A page with anything to hide is rendered to pixels, the regions are painted over in the
// pixels, and the page is rebuilt as that one picture. Nothing of the original page object is carried into
// the output, so the hidden content cannot be selected, searched or recovered from the file. Pages without
// redactions are copied as they are.

interface Region extends PageRect { page: number }

const REGION_HELP = 'give one region per line as "page x y width height" in points, such as "1 72 700 200 14"';

/** Parse the regions text into rectangles measured from the top-left of the displayed page. */
function parseRegions(text: string, origin: string, sizes: (index: number) => Promise<PageSize>, pageCount: number): Promise<Region[]> {
  const rows: number[][] = [];
  const trimmed = text.trim();
  if (trimmed.startsWith('[')) {
    let parsed: unknown;
    try { parsed = JSON.parse(trimmed); } catch { throw new ToolError(`"regions" starts with "[" but is not valid JSON; use [{"page":1,"x":72,"y":700,"width":200,"height":14}] or ${REGION_HELP}`); }
    if (!Array.isArray(parsed)) throw new ToolError(`"regions" must be a JSON array; ${REGION_HELP}`);
    parsed.forEach((entry, i) => {
      const e = entry as Record<string, unknown> | null;
      const row = ['page', 'x', 'y', 'width', 'height'].map((k) => (e && typeof e === 'object' ? e[k] : undefined));
      if (!row.every((v) => typeof v === 'number')) throw new ToolError(`"regions" entry ${i + 1} needs numeric page, x, y, width and height`);
      rows.push(row as number[]);
    });
  } else {
    trimmed.split('\n').forEach((raw, i) => {
      const line = raw.replace(/#.*$/, '').trim();
      if (line === '') return;
      const parts = line.split(/[\s,;:]+/).filter((part) => part !== '');
      const row = parts.map(Number);
      if (parts.length !== 5 || !row.every(Number.isFinite)) throw new ToolError(`"regions" line ${i + 1} ("${raw.trim()}") is not five numbers; ${REGION_HELP}`);
      rows.push(row);
    });
  }
  return Promise.all(rows.map(async ([page, x, y, width, height], i) => {
    const label = `"regions" entry ${i + 1}`;
    if (!Number.isInteger(page) || page! < 1 || page! > pageCount) throw new ToolError(`${label}: page ${page} is outside this document, which has ${plural(pageCount, 'page')}`);
    if (![x, y, width, height].every(Number.isFinite)) throw new ToolError(`${label}: x, y, width and height must be finite numbers`);
    if (!(width! > 0 && height! > 0)) throw new ToolError(`${label}: width and height must be greater than 0`);
    const size = await sizes(page! - 1);
    const top = origin === 'top-left' ? y! : size.height - y! - height!;
    if (x! >= size.width || x! + width! <= 0 || top >= size.height || top + height! <= 0) {
      throw new ToolError(`${label} lies entirely outside page ${page}, which is ${round2(size.width)} x ${round2(size.height)} points as displayed; check the coordinates and the "origin" setting`);
    }
    return { page: page!, x: x!, y: top, width: width!, height: height! };
  }));
}

// Matching ignores differences in whitespace and Unicode compatibility forms (ligatures, full-width letters).
const fold = (text: string, matchCase: boolean): string => {
  const normal = text.normalize('NFKC');
  return matchCase ? normal : normal.toLowerCase();
};

interface Haystack { text: string; owner: number[] }

/** The page's text as one string, with the run each character came from. Whitespace runs collapse to one space. */
function haystack(runs: TextRun[], matchCase: boolean): Haystack {
  let text = '';
  const owner: number[] = [];
  const space = () => {
    if (text !== '' && !text.endsWith(' ')) { text += ' '; owner.push(-1); }
  };
  runs.forEach((run, index) => {
    for (const ch of run.text) {
      if (/\s/u.test(ch)) { space(); continue; }
      for (const unit of fold(ch, matchCase)) {
        if (/\s/u.test(unit)) { space(); continue; }
        text += unit;
        for (let k = 0; k < unit.length; k++) owner.push(index);
      }
    }
    if (run.endsLine) space();
  });
  return { text, owner };
}

/** Run indices touched by each occurrence of `needle`. */
function findRuns(hay: Haystack, needle: string): number[][] {
  const matches: number[][] = [];
  for (let at = hay.text.indexOf(needle); at !== -1; at = hay.text.indexOf(needle, at + needle.length)) {
    const runs = new Set<number>();
    for (let k = at; k < at + needle.length; k++) if (hay.owner[k]! >= 0) runs.add(hay.owner[k]!);
    matches.push([...runs]);
  }
  return matches;
}

// ---------------------------------------------------------------------------
// Keeping redacted content out of the pages that are copied

const NAME = (name: string): PDFName => PDFName.of(name);

function xobjects(doc: PDFDocument, node: PDFPageLeaf): { resources: PDFDict; dict: PDFDict } | undefined {
  const resources = node.Resources();
  const dict = resources?.lookupMaybe(NAME('XObject'), PDFDict);
  return resources && dict ? { resources, dict } : undefined;
}

/** Every name written in a page's content streams, or undefined when a stream cannot be decoded. */
function namesInContent(doc: PDFDocument, node: PDFPageLeaf): Set<string> | undefined {
  const contents = doc.context.lookup(node.get(NAME('Contents')));
  const streams = contents instanceof PDFArray ? contents.asArray().map((item) => doc.context.lookup(item)) : contents ? [contents] : [];
  const names = new Set<string>();
  for (const stream of streams) {
    if (!(stream instanceof PDFRawStream)) return undefined;
    let bytes: Uint8Array;
    try { bytes = decodePDFRawStream(stream).decode(); } catch { return undefined; }
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    for (const match of text.matchAll(/\/([^\s/[\]<>(){}%]*)/g)) {
      names.add(match[1]!.replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))));
    }
  }
  return names;
}

/**
 * Pages often share one resource dictionary, so a copied page can carry an image or form that only a
 * redacted page draws. Remove from each kept page the XObjects it shares with a redacted page and never
 * names in its own content. Then empty the redacted page objects, so a link or thread on a kept page that
 * points at one cannot pull its content into the output.
 */
function isolateRedacted(doc: PDFDocument, redacted: Set<number>): void {
  const nodes = doc.getPages().map((page) => page.node);
  const secret = new Set<PDFRef>();
  for (const index of redacted) {
    for (const value of xobjects(doc, nodes[index]!)?.dict.values() ?? []) if (value instanceof PDFRef) secret.add(value);
  }
  nodes.forEach((node, index) => {
    if (redacted.has(index) || secret.size === 0) return;
    const found = xobjects(doc, node);
    if (!found) return;
    const shared = found.dict.entries().filter(([, value]) => value instanceof PDFRef && secret.has(value));
    if (shared.length === 0) return;
    const used = namesInContent(doc, node);
    if (!used) {
      throw new ToolError(`Page ${index + 1} shares images or forms with a redacted page and its content stream cannot be decoded to tell which ones it draws, so the redacted content cannot be guaranteed gone; split the redacted pages into their own file first, then redact that file`);
    }
    const drop = shared.filter(([name]) => !used.has(name.decodeText()));
    if (drop.length === 0) return;
    const ownResources = found.resources.clone(doc.context);
    const ownXObjects = found.dict.clone(doc.context);
    for (const [name] of drop) ownXObjects.delete(name);
    ownResources.set(NAME('XObject'), ownXObjects);
    node.set(NAME('Resources'), ownResources);
  });
  for (const index of redacted) {
    const node = nodes[index]!;
    for (const [name] of node.entries()) {
      if (name !== NAME('Type') && name !== NAME('Parent') && name !== NAME('MediaBox')) node.delete(name);
    }
  }
}

// ---------------------------------------------------------------------------

export const pdfRedact: Engine = {
  id: 'pdf-redact',
  outputsFiles: true,
  params: {
    input: inputPdf,
    regions: {
      type: 'text', default: '',
      description: 'Rectangles to black out, one per line as "page x y width height" (1-based page, the rest in points of 1/72 inch), or a JSON array of {page, x, y, width, height}. Coordinates are on the page as displayed: after its /Rotate is applied and relative to its visible (crop) box. x and y locate the corner of the rectangle nearest the origin.',
    },
    origin: { type: 'enum', values: ['bottom-left', 'top-left'], default: 'bottom-left', description: 'Corner of the displayed page that region coordinates are measured from: bottom-left with y pointing up (the PDF convention), or top-left with y pointing down.' },
    search: { type: 'text', default: '', description: 'Text to find and black out, one term per line. Every text run that an occurrence touches is covered in full, which is usually the rest of its line as well, and a form field that shows it is covered whole. Only real text is found: text inside pictures or scans is not.' },
    matchCase: { type: 'boolean', default: false, description: 'Make "search" case-sensitive.' },
    pages: { type: 'string', default: '', description: 'Pages to search, 1-based, such as "1-3,5,8-"; empty means every page. Does not affect "regions".' },
    padding: { type: 'number', default: 1, description: 'Points added on every side of each box found by "search", 0 to 72.' },
    color: { type: 'string', default: '#000000', description: 'Hex colour of the painted boxes.' },
    dpi: dpiParam(150, 'Resolution at which redacted pages are turned into images'),
    imageFormat: { type: 'enum', values: ['jpeg', 'png'], default: 'jpeg', description: 'How the image of a redacted page is stored: jpeg (smaller) or png (lossless, larger).' },
    quality: { type: 'number', default: 90, description: 'JPEG quality 1-100; ignored for png.' },
  },
  async run({ input, regions, origin, search, matchCase, pages, padding, color, dpi, imageFormat, quality }, platform) {
    const file = input as FileData;
    const graphics = need(platform, 'graphics');
    checkDpi(dpi);
    checkNumber(quality, 'quality', 1, 100);
    checkNumber(padding, 'padding', 0, 72);
    const paint = cssHex(color, 'color');
    const terms = [...new Set((search as string).split('\n').map((line) => line.trim()).filter((line) => line !== ''))];
    if ((regions as string).trim() === '' && terms.length === 0) throw new ToolError(`Nothing to redact: give "regions" (${REGION_HELP}) or "search" text`);

    const source = await loadPdf(file);
    const renderer = await openPdfRenderer(file, platform);
    try {
      const pageCount = renderer.pageCount;
      if (source.getPageCount() !== pageCount) throw new ToolError(`${file.name} has a damaged page tree (the page count is ambiguous) and cannot be redacted safely`);

      const boxes = new Map<number, PageRect[]>(); // zero-based page -> rectangles from the top-left, in points
      const add = (index: number, rect: PageRect) => boxes.set(index, [...(boxes.get(index) ?? []), rect]);
      const given = await parseRegions(regions, origin, (index) => renderer.size(index), pageCount);
      for (const region of given) add(region.page - 1, region);

      const searched: { term: string; matches: number; pages: number[] }[] = terms.map((term) => ({ term, matches: 0, pages: [] }));
      let runsCovered = 0;
      let fieldsCovered = 0;
      if (terms.length > 0) {
        const needles = terms.map((term) => fold(term, matchCase).split(/\s+/u).filter((part) => part !== '').join(' '));
        for (const index of pageSet(pages, pageCount)) {
          const runs = await renderer.text(index);
          const hay = haystack(runs, matchCase);
          // Text shown in form fields is not in the page's text; a field that shows a match is covered whole.
          const fields = (await renderer.fields(index)).map((field) => ({ ...field, folded: fold(field.text, matchCase).split(/\s+/u).filter((part) => part !== '').join(' ') }));
          const covered = new Set<number>();
          const coveredFields = new Set<number>();
          needles.forEach((needle, t) => {
            if (needle === '') return;
            const found = findRuns(hay, needle);
            let inFields = 0;
            fields.forEach((field, f) => {
              const count = field.folded.split(needle).length - 1;
              if (count > 0) { inFields += count; coveredFields.add(f); }
            });
            if (found.length + inFields === 0) return;
            searched[t]!.matches += found.length + inFields;
            searched[t]!.pages.push(index + 1);
            for (const runsOfMatch of found) for (const run of runsOfMatch) covered.add(run);
          });
          for (const f of coveredFields) {
            const { box } = fields[f]!;
            add(index, { x: box.x - padding, y: box.y - padding, width: box.width + 2 * padding, height: box.height + 2 * padding });
          }
          fieldsCovered += coveredFields.size;
          for (const run of covered) {
            const { box, vertical } = runs[run]!;
            if (vertical) throw new ToolError(`Page ${index + 1} has a match in vertically written text, whose position cannot be located reliably; redact it with "regions" instead`);
            add(index, { x: box.x - padding, y: box.y - padding, width: box.width + 2 * padding, height: box.height + 2 * padding });
          }
          runsCovered += covered.size;
        }
      }

      const redactedPages = [...boxes.keys()].sort((a, b) => a - b);
      if (redactedPages.length === 0) {
        throw new ToolError(`No occurrence of ${terms.map((term) => `"${term}"`).join(', ')} was found in the text of ${file.name}, so nothing was redacted and no file was written; the text may be part of a picture or scan (use "regions"), or be spelled or split differently`);
      }
      for (const index of redactedPages) renderSize(await renderer.size(index), dpi / 72, `Page ${index + 1}`);

      // Render and paint before touching the document, then build the output from clean parts only.
      const images = new Map<number, { bytes: Uint8Array; size: PageSize; pixels: [number, number] }>();
      let missingFonts: string[] = [];
      for (const index of redactedPages) {
        const rendered = await renderer.render(index, { dpi, background: '#ffffff' });
        missingFonts = rendered.missingFonts;
        const { width, height } = rendered.surface;
        // Paint on a fresh surface, whose context is certain to have no clip, transform or blend mode left on it.
        const flat = graphics.create(width, height);
        const ctx = flat.context;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(rendered.surface.source, 0, 0);
        ctx.fillStyle = paint;
        for (const box of boxes.get(index)!) {
          // Grow each box outwards to whole pixels so that no partly covered pixel keeps a trace of the content.
          const left = Math.max(0, Math.floor(box.x * rendered.scaleX));
          const top = Math.max(0, Math.floor(box.y * rendered.scaleY));
          const right = Math.min(width, Math.ceil((box.x + box.width) * rendered.scaleX));
          const bottom = Math.min(height, Math.ceil((box.y + box.height) * rendered.scaleY));
          if (right > left && bottom > top) ctx.fillRect(left, top, right - left, bottom - top);
        }
        const bytes = await graphics.encode(flat, imageFormat === 'png' ? 'png' : 'jpeg', quality / 100);
        images.set(index, { bytes, size: { width: rendered.width, height: rendered.height, rotation: rendered.rotation }, pixels: [width, height] });
      }

      isolateRedacted(source, new Set(redactedPages));
      const out = await newPdf();
      copyInfo(source, out);
      const kept = Array.from({ length: pageCount }, (_, i) => i).filter((i) => !images.has(i));
      const copies = await out.copyPages(source, kept);
      const copyOf = new Map(kept.map((index, i) => [index, copies[i]!]));
      for (let index = 0; index < pageCount; index++) {
        const image = images.get(index);
        if (!image) { out.addPage(copyOf.get(index)!); continue; }
        const page = out.addPage([image.size.width, image.size.height]);
        const embedded = imageFormat === 'png' ? await out.embedPng(image.bytes) : await out.embedJpg(image.bytes);
        page.drawImage(embedded, { x: 0, y: 0, width: image.size.width, height: image.size.height });
      }

      const regionCount = given.length;
      const matchCount = searched.reduce((total, row) => total + row.matches, 0);
      const missing = searched.filter((row) => row.matches === 0);
      const info = [source.getTitle(), source.getAuthor(), source.getSubject(), source.getKeywords()].map((value) => fold(value ?? '', matchCase).split(/\s+/u).join(' ')).join('\n');
      const inInfo = terms.filter((term) => info.includes(fold(term, matchCase).split(/\s+/u).filter((part) => part !== '').join(' ')));
      const notes = [
        `Redacted ${plural(redactedPages.length, 'page')} (${formatPages(redactedPages)}), now ${dpi} DPI images with no selectable text. ${plural(pageCount - redactedPages.length, 'other page')} copied unchanged.`,
        ...(regionCount ? [`Regions painted: ${regionCount}`] : []),
        ...searched.map((row) => `"${row.term}": ${`${row.matches} match${row.matches === 1 ? '' : 'es'}`}${row.matches ? ` on page${row.pages.length === 1 ? '' : 's'} ${formatPages(row.pages.map((p) => p - 1))}` : ''}`),
        ...(terms.length ? [`Text runs covered by search: ${runsCovered}`] : []),
        ...(fieldsCovered ? [`Form fields covered by search: ${fieldsCovered}`] : []),
        ...(missing.length ? [`WARNING: no match for ${missing.map((row) => `"${row.term}"`).join(', ')}; if that text is visible it is in a picture or split differently, and is NOT redacted.`] : []),
        ...(inInfo.length ? [`WARNING: ${inInfo.map((term) => `"${term}"`).join(', ')} also appears in the document information (title, author, subject or keywords), which is kept; remove it with a metadata tool.`] : []),
        ...fontWarning(missingFonts),
        'Document metadata, bookmarks and attachments are not searched; bookmarks, form fields and attachments are not carried into the output, document information (title, author) is.',
      ];
      return pdfResult(out, `${stem(file.name)}-redacted.pdf`, {
        redactedPages: redactedPages.map((i) => i + 1),
        regions: regionCount,
        search: searched,
        matches: matchCount,
        termsInDocumentInfo: inInfo,
        missingFonts,
        textRunsCovered: runsCovered,
        formFieldsCovered: fieldsCovered,
        boxes: redactedPages.map((i) => ({
          page: i + 1,
          imagePixels: images.get(i)!.pixels,
          // Reported from the top-left of the displayed page, in points.
          rectangles: boxes.get(i)!.map((box) => ({ x: round2(box.x), y: round2(box.y), width: round2(box.width), height: round2(box.height) })),
        })),
        dpi,
      }, notes.join('\n'));
    } finally {
      await renderer.close();
    }
  },
};
