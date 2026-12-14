// Split a PDF into runs of pages that each fit under a file size, for upload and email limits.
import { PDFArray, PDFDict, PDFObjectCopier, PDFRef, type PDFDocument } from 'pdf-lib';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { dropUnreachable } from './geometry.ts';
import { appendPages, copyInfo, dictOf, inputPdf, key, loadPdf, nameOf, newPdf, pdfFile, plural, resolve, savePdf, stem } from './util.ts';

/**
 * A size in the decimal units the limit is given in, and in the binary units file managers and the download
 * buttons on this site show (as "KB"), so the two can be matched: "735.1 kB = 717.9 KiB".
 */
const sizeLabel = (bytes: number) => (bytes < 1_000_000
  ? `${+(bytes / 1000).toFixed(1)} kB = ${+(bytes / 1024).toFixed(1)} KiB`
  : `${+(bytes / 1_000_000).toFixed(2)} MB = ${+(bytes / 1024 / 1024).toFixed(2)} MiB`);

/**
 * Gives `part` the source's form, holding just the fields whose widgets are on the part's pages, so they stay
 * fillable. Copied pages bring their widgets and the field dictionaries above them; each field's Kids are cut
 * down to the widgets on these pages, and objects that then hang from nothing are dropped. Returns the number
 * of top-level fields kept.
 */
function carryForm(source: PDFDocument, part: PDFDocument): number {
  const form = dictOf(resolve(source, source.catalog.get(key('AcroForm'))));
  if (!form) return 0;
  const context = part.context;
  const widgets = new Set<string>();
  const roots: PDFRef[] = [];
  for (const page of part.getPages()) {
    const annots = resolve(part, page.node.get(key('Annots')));
    if (!(annots instanceof PDFArray)) continue;
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i);
      const annot = ref instanceof PDFRef ? dictOf(context.lookup(ref)) : undefined;
      if (!annot || nameOf(part, annot.get(key('Subtype'))) !== 'Widget') continue;
      annot.set(key('P'), page.ref);
      widgets.add((ref as PDFRef).tag);
      let top = ref as PDFRef;
      for (let parent = annot.get(key('Parent')), depth = 0; parent instanceof PDFRef && depth < 64; parent = dictOf(context.lookup(parent))?.get(key('Parent')), depth++) top = parent;
      if (!roots.some((root) => root.tag === top.tag)) roots.push(top);
    }
  }
  // A field keeps the kids that are widgets on these pages, or fields with such widgets below them.
  const keep = (ref: PDFRef, depth: number): boolean => {
    if (widgets.has(ref.tag)) return true;
    const field = dictOf(context.lookup(ref));
    const kids = resolve(part, field?.get(key('Kids')));
    if (!field || !(kids instanceof PDFArray) || depth > 64) return false;
    const kept = kids.asArray().filter((kid) => kid instanceof PDFRef && keep(kid, depth + 1));
    field.set(key('Kids'), context.obj(kept));
    return kept.length > 0;
  };
  const fields = roots.filter((root) => keep(root, 0));
  if (fields.length > 0) {
    const copier = PDFObjectCopier.for(source.context, context);
    const acroForm = context.obj({}) as PDFDict;
    for (const name of ['DR', 'DA', 'Q', 'NeedAppearances']) {
      const value = form.get(key(name));
      if (value) acroForm.set(key(name), copier.copy(value));
    }
    acroForm.set(key('Fields'), context.obj(fields));
    part.catalog.set(key('AcroForm'), context.register(acroForm));
  }
  dropUnreachable(part);
  return fields.length;
}

export const pdfSplitBySize: Engine = {
  id: 'pdf-split-by-size',
  outputsFiles: true,
  params: {
    input: inputPdf,
    maxMb: { type: 'number', description: 'Largest size of each part in megabytes (1 MB = 1,000,000 bytes, the smaller of the two common meanings, so a part also fits a 1 MiB limit).', default: 5 },
  },
  async run({ input, maxMb }) {
    const file = input as FileData;
    if (!(maxMb >= 0.001 && maxMb <= 100_000)) throw new ToolError('"maxMb" must be from 0.001 (1,000 bytes) to 100000');
    const limit = Math.floor(maxMb * 1_000_000);
    const doc = await loadPdf(file);
    const count = doc.getPageCount();
    const saved = new Map<string, Uint8Array>();
    const formFields = new Map<string, number>();
    // The size of pages start..end (inclusive) saved on their own, with shared fonts and images stored once.
    const sizeOf = async (start: number, end: number): Promise<number> => {
      const span = `${start}-${end}`;
      let bytes = saved.get(span);
      if (!bytes) {
        const part = await newPdf();
        copyInfo(doc, part);
        await appendPages(part, doc, Array.from({ length: end - start + 1 }, (_, i) => start + i));
        formFields.set(span, carryForm(doc, part));
        bytes = await savePdf(part);
        saved.set(span, bytes);
      }
      return bytes.length;
    };
    const parts: { start: number; end: number; bytes: Uint8Array; over: boolean }[] = [];
    let start = 0;
    while (start < count) {
      if (await sizeOf(start, start) > limit) {
        // One page alone is too big: it becomes a part of its own, reported as over the limit.
        parts.push({ start, end: start, bytes: saved.get(`${start}-${start}`)!, over: true });
        start++;
        continue;
      }
      // Grow the run by doubling while it fits, then narrow down to the longest run that fits.
      let good = start, step = 1, bad = count;
      while (good + step < count) {
        if (await sizeOf(start, good + step) <= limit) { good += step; step *= 2; } else { bad = good + step; break; }
      }
      let lo = good + 1, hi = Math.min(bad, count);
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (await sizeOf(start, mid) <= limit) { good = mid; lo = mid + 1; } else hi = mid;
      }
      parts.push({ start, end: good, bytes: saved.get(`${start}-${good}`)!, over: false });
      start = good + 1;
    }
    const digits = String(parts.length).length;
    const files = parts.map((part, i) => pdfFile(`${stem(file.name)}-part${String(i + 1).padStart(digits, '0')}.pdf`, part.bytes));
    const range = (part: { start: number; end: number }) => (part.start === part.end ? `page ${part.start + 1}` : `pages ${part.start + 1}-${part.end + 1}`);
    const over = parts.filter((part) => part.over);
    const fieldsOf = (part: { start: number; end: number }) => formFields.get(`${part.start}-${part.end}`) ?? 0;
    const lines = parts.map((part, i) => `  ${files[i]!.name}: ${range(part)}, ${sizeLabel(part.bytes.length)} (${part.bytes.length} bytes)${fieldsOf(part) ? `, ${plural(fieldsOf(part), 'form field')}` : ''}${part.over ? ' - OVER THE LIMIT' : ''}`);
    const formNote = parts.some((part) => fieldsOf(part) > 0) ? ['Form fields stay fillable, each in the part that holds its page.'] : [];
    return {
      text: [`Split ${plural(count, 'page')} (${sizeLabel(file.bytes.length)}) into ${plural(files.length, 'part')} of at most ${maxMb} MB:`, ...lines,
        ...(over.length ? [`WARNING: ${plural(over.length, 'page')} (${over.map((part) => part.start + 1).join(', ')}) ${over.length === 1 ? 'is' : 'are'} larger than ${maxMb} MB on ${over.length === 1 ? 'its' : 'their'} own and could not be brought under it by splitting; make it smaller first with Compress PDF (pdf-compress).`] : []), ...formNote].join('\n'),
      data: { sourcePages: count, limitBytes: limit, parts: parts.map((part, i) => ({ file: files[i]!.name, pages: [part.start + 1, part.end + 1], bytes: part.bytes.length, formFields: fieldsOf(part), overLimit: part.over })) },
      files,
    };
  },
};
