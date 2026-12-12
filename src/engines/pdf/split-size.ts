// Split a PDF into runs of pages that each fit under a file size, for upload and email limits.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { appendPages, copyInfo, inputPdf, loadPdf, newPdf, pdfFile, plural, savePdf, stem } from './util.ts';

const sizeLabel = (bytes: number) => (bytes < 1_000_000 ? `${+(bytes / 1000).toFixed(1)} kB` : `${+(bytes / 1_000_000).toFixed(2)} MB`);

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
    // The size of pages start..end (inclusive) saved on their own, with shared fonts and images stored once.
    const sizeOf = async (start: number, end: number): Promise<number> => {
      const key = `${start}-${end}`;
      let bytes = saved.get(key);
      if (!bytes) {
        const part = await newPdf();
        copyInfo(doc, part);
        await appendPages(part, doc, Array.from({ length: end - start + 1 }, (_, i) => start + i));
        bytes = await savePdf(part);
        saved.set(key, bytes);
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
    const lines = parts.map((part, i) => `  ${files[i]!.name}: ${range(part)}, ${sizeLabel(part.bytes.length)} (${part.bytes.length} bytes)${part.over ? ' - OVER THE LIMIT' : ''}`);
    return {
      text: [`Split ${plural(count, 'page')} (${sizeLabel(file.bytes.length)}) into ${plural(files.length, 'part')} of at most ${maxMb} MB:`, ...lines,
        ...(over.length ? [`WARNING: ${plural(over.length, 'page')} (${over.map((part) => part.start + 1).join(', ')}) ${over.length === 1 ? 'is' : 'are'} larger than ${maxMb} MB on ${over.length === 1 ? 'its' : 'their'} own and could not be brought under it by splitting; compress the PDF first (pdf-compress).`] : [])].join('\n'),
      data: { sourcePages: count, limitBytes: limit, parts: parts.map((part, i) => ({ file: files[i]!.name, pages: [part.start + 1, part.end + 1], bytes: part.bytes.length, overLimit: part.over })) },
      files,
    };
  },
};
