import { degrees } from 'pdf-lib';
import type { PDFDocument } from 'pdf-lib';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { appendPages, copyInfo, describeFile, formatPages, inputPdf, loadPdf, newPdf, normalRotation, pageSet, pagesLabel, parsePages, pdfFile, pdfResult, plural, savePdf, stem } from './util.ts';

// Whole-page operations. Except for rotation, each builds a new document from copies of the chosen pages
// and carries over the document information (title, author and so on).

async function rebuild(source: PDFDocument, indices: readonly number[]): Promise<PDFDocument> {
  const target = await newPdf();
  copyInfo(source, target);
  await appendPages(target, source, indices);
  return target;
}

export const pdfSelect: Engine = {
  id: 'pdf-select',
  outputsFiles: true,
  params: {
    input: inputPdf,
    pages: { type: 'string', description: 'Page selection, 1-based: numbers and ranges separated by commas or spaces, such as "1-3,5,8-" ("8-" runs to the last page).', required: true },
    mode: { type: 'enum', values: ['extract', 'delete'], description: 'Keep the selected pages or remove them.', default: 'extract' },
  },
  async run({ input, pages, mode }) {
    const file = input as FileData;
    const doc = await loadPdf(file);
    const count = doc.getPageCount();
    if (mode === 'extract') {
      const indices = parsePages(pages, count);
      const out = await rebuild(doc, indices);
      // Named from the parsed pages, with "_" between parts: "1 3" gives -p1_3, never -p13.
      const label = pagesLabel(indices);
      return pdfResult(out, `${stem(file.name)}-p${label.length <= 40 ? label : `${indices[0]! + 1}-etc`}.pdf`, { selected: indices.map((i) => i + 1), sourcePages: count });
    }
    const removed = new Set(pageSet(pages, count));
    const kept = Array.from({ length: count }, (_, i) => i).filter((i) => !removed.has(i));
    if (kept.length === 0) throw new ToolError(`"pages" selects all ${plural(count, 'page')}; a PDF must keep at least one page`);
    const out = await rebuild(doc, kept);
    return pdfResult(out, `${stem(file.name)}-deleted.pdf`, { removed: [...removed].map((i) => i + 1), sourcePages: count }, `Removed ${plural(removed.size, 'page')}: ${formatPages([...removed])}`);
  },
};

export const pdfParity: Engine = {
  id: 'pdf-parity',
  outputsFiles: true,
  params: {
    input: inputPdf,
    keep: { type: 'enum', values: ['odd', 'even'], description: 'Keep pages 1, 3, 5... (odd) or 2, 4, 6... (even).', required: true },
  },
  async run({ input, keep }) {
    const file = input as FileData;
    const doc = await loadPdf(file);
    const count = doc.getPageCount();
    const indices = Array.from({ length: count }, (_, i) => i).filter((i) => (i % 2 === 0) === (keep === 'odd'));
    if (indices.length === 0) throw new ToolError(`${file.name} has ${plural(count, 'page')}, so it has no ${keep} pages`);
    return pdfResult(await rebuild(doc, indices), `${stem(file.name)}-${keep}.pdf`, { selected: indices.map((i) => i + 1), sourcePages: count });
  },
};

export const pdfReorder: Engine = {
  id: 'pdf-reorder',
  outputsFiles: true,
  params: {
    input: inputPdf,
    order: { type: 'string', description: 'The new page order as 1-based numbers and ranges, such as "3,1,2" or "5-1"; every page must appear exactly once.', required: true },
  },
  async run({ input, order }) {
    const file = input as FileData;
    const doc = await loadPdf(file);
    const count = doc.getPageCount();
    const indices = parsePages(order, count, 'order');
    const seen = new Set<number>();
    for (const index of indices) {
      if (seen.has(index)) throw new ToolError(`"order" lists page ${index + 1} more than once; list every page exactly once (use pdf-duplicate to repeat pages)`);
      seen.add(index);
    }
    if (seen.size !== count) {
      const missing = Array.from({ length: count }, (_, i) => i).filter((i) => !seen.has(i));
      throw new ToolError(`"order" leaves out ${missing.length === 1 ? 'page' : 'pages'} ${formatPages(missing)}; list all ${plural(count, 'page')} (use pdf-delete-pages to drop pages)`);
    }
    return pdfResult(await rebuild(doc, indices), `${stem(file.name)}-reordered.pdf`, { order: indices.map((i) => i + 1) });
  },
};

export const pdfReverse: Engine = {
  id: 'pdf-reverse',
  outputsFiles: true,
  params: { input: inputPdf },
  async run({ input }) {
    const file = input as FileData;
    const doc = await loadPdf(file);
    const indices = Array.from({ length: doc.getPageCount() }, (_, i) => doc.getPageCount() - 1 - i);
    return pdfResult(await rebuild(doc, indices), `${stem(file.name)}-reversed.pdf`);
  },
};

export const pdfDuplicate: Engine = {
  id: 'pdf-duplicate',
  outputsFiles: true,
  params: {
    input: inputPdf,
    pages: { type: 'string', description: 'Pages to duplicate, such as "1-3,5"; empty means every page.', default: '' },
    copies: { type: 'number', description: 'How many times each selected page appears in the result (2 = the page and one copy after it).', default: 2 },
  },
  async run({ input, pages, copies }) {
    const file = input as FileData;
    if (!Number.isInteger(copies) || copies < 2 || copies > 100) throw new ToolError('"copies" must be a whole number from 2 to 100');
    const doc = await loadPdf(file);
    const count = doc.getPageCount();
    const chosen = new Set(pageSet(pages, count));
    const indices: number[] = [];
    for (let i = 0; i < count; i++) for (let n = 0; n < (chosen.has(i) ? copies : 1); n++) indices.push(i);
    if (indices.length > 20_000) throw new ToolError(`The result would have ${indices.length} pages; the limit is 20,000`);
    return pdfResult(await rebuild(doc, indices), `${stem(file.name)}-duplicated.pdf`, { duplicated: [...chosen].map((i) => i + 1), copies, sourcePages: count });
  },
};

export const pdfRotate: Engine = {
  id: 'pdf-rotate',
  outputsFiles: true,
  params: {
    input: inputPdf,
    angle: { type: 'enum', values: ['90', '180', '270'], description: 'Clockwise rotation in degrees, added to each page\'s current rotation.', default: '90' },
    pages: { type: 'string', description: 'Pages to rotate, such as "1-3,5"; empty means every page.', default: '' },
  },
  async run({ input, angle, pages }) {
    const file = input as FileData;
    const doc = await loadPdf(file);
    const indices = pageSet(pages, doc.getPageCount());
    for (const index of indices) {
      const page = doc.getPage(index);
      page.setRotation(degrees((normalRotation(page) + Number(angle)) % 360));
    }
    return pdfResult(doc, `${stem(file.name)}-rotated.pdf`, { rotated: indices.map((i) => i + 1), angle: Number(angle) },
      indices.length ? `Turned ${indices.length === 1 ? 'page' : 'pages'} ${formatPages(indices)} by ${angle}° clockwise.` : '');
  },
};

export const pdfMerge: Engine = {
  id: 'pdf-merge',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, description: 'Two or more PDF files, in the order they should appear.', required: true, accept: ['.pdf'] },
  },
  async run({ inputs }) {
    const files = inputs as FileData[];
    if (files.length < 2) throw new ToolError('Give at least two PDF files to merge');
    const target = await newPdf();
    const sources: { file: string; pages: number }[] = [];
    for (const [i, file] of files.entries()) {
      const doc = await loadPdf(file);
      if (i === 0) copyInfo(doc, target);
      await appendPages(target, doc, doc.getPageIndices());
      sources.push({ file: file.name, pages: doc.getPageCount() });
    }
    return pdfResult(target, `${stem(files[0]!.name)}-merged.pdf`, { sources }, sources.map((s) => `  ${s.file}: ${plural(s.pages, 'page')}`).join('\n'));
  },
};

export const pdfSplit: Engine = {
  id: 'pdf-split',
  outputsFiles: true,
  params: {
    input: inputPdf,
    every: { type: 'number', description: 'Pages per output file when "ranges" is empty; 1 writes one file per page.', default: 1 },
    ranges: { type: 'string', description: 'Optional explicit parts separated by semicolons, each a page selection: "1-3;4-6;7-" writes three files.', default: '' },
  },
  async run({ input, every, ranges }) {
    const file = input as FileData;
    const doc = await loadPdf(file);
    const count = doc.getPageCount();
    const groups: { label: string; indices: number[] }[] = [];
    if (ranges.trim() !== '') {
      for (const part of ranges.split(';')) {
        if (part.trim() === '') continue;
        // Named from the parsed pages, so an open range such as "7-" gives its real last page (p07-10).
        const indices = parsePages(part, count, 'ranges');
        groups.push({ label: pagesLabel(indices), indices });
      }
    } else {
      if (!Number.isInteger(every) || every < 1) throw new ToolError('"every" must be a whole number of pages, 1 or more');
      for (let start = 0; start < count; start += every) {
        const indices = Array.from({ length: Math.min(every, count - start) }, (_, i) => start + i);
        groups.push({ label: formatPages(indices), indices });
      }
    }
    if (groups.length > 2000) throw new ToolError(`This would write ${groups.length} files; the limit is 2,000, so raise "every" or give "ranges"`);
    const digits = String(count).length;
    const pad = (label: string) => label.replace(/\d+/g, (n) => n.padStart(digits, '0'));
    const files: FileData[] = [];
    const parts: { file: string; pages: number[] }[] = [];
    for (const group of groups) {
      const out = pdfFile(`${stem(file.name)}-p${pad(group.label)}.pdf`, await savePdf(await rebuild(doc, group.indices)));
      files.push(out);
      parts.push({ file: out.name, pages: group.indices.map((i) => i + 1) });
    }
    return {
      text: `Split ${plural(count, 'page')} into ${plural(files.length, 'file')}\n${files.map((f, i) => describeFile(f, parts[i]!.pages.length)).join('\n')}`,
      data: { sourcePages: count, parts },
      files,
    };
  },
};

export const pdfInterleave: Engine = {
  id: 'pdf-interleave',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, description: 'Exactly two PDF files: the first holds the front sides, the second the back sides.', required: true, accept: ['.pdf'] },
    reverseBacks: { type: 'boolean', description: 'Read the second file from its last page to its first, for backs scanned by flipping the whole stack.', default: false },
  },
  async run({ inputs, reverseBacks }) {
    const files = inputs as FileData[];
    if (files.length !== 2) throw new ToolError(`Give exactly two PDF files (fronts, then backs); got ${files.length}`);
    const fronts = await loadPdf(files[0]!);
    const backs = await loadPdf(files[1]!);
    const target = await newPdf();
    copyInfo(fronts, target);
    // Copy each source in one pass so shared fonts and images are stored once, then add the pages alternately.
    const a = await target.copyPages(fronts, fronts.getPageIndices());
    const backOrder = reverseBacks ? backs.getPageIndices().reverse() : backs.getPageIndices();
    const b = await target.copyPages(backs, backOrder);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (a[i]) target.addPage(a[i]);
      if (b[i]) target.addPage(b[i]);
    }
    const note = a.length === b.length ? '' : `The files differ in length (${a.length} and ${b.length} pages); the extra pages follow at the end.`;
    return pdfResult(target, `${stem(files[0]!.name)}-interleaved.pdf`, { fronts: a.length, backs: b.length, reverseBacks }, note);
  },
};
