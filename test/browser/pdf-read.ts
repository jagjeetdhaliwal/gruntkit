// Reading back the PDFs the apps save, with pdf.js in Node (pdf-lib, used for
// page sizes and turns, cannot extract text or follow drawing operators).
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

async function open(bytes: Buffer) {
  return getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
}

/** The text of each page, with runs joined by single spaces. */
export async function pdfText(bytes: Buffer): Promise<string[]> {
  const doc = await open(bytes);
  try {
    const out: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      out.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' ').replace(/\s+/g, ' ').trim());
    }
    return out;
  } finally {
    await doc.loadingTask.destroy();
  }
}

/** The stroke and fill colours each page sets, as lower-case #rrggbb. */
export async function pdfColours(bytes: Buffer): Promise<{ stroke: string[]; fill: string[] }[]> {
  const doc = await open(bytes);
  try {
    const out: { stroke: string[]; fill: string[] }[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const list = await (await doc.getPage(n)).getOperatorList();
      const stroke = new Set<string>(), fill = new Set<string>();
      list.fnArray.forEach((fn, i) => {
        const value = String(list.argsArray[i]?.[0] ?? '').toLowerCase();
        if (fn === OPS.setStrokeRGBColor) stroke.add(value);
        if (fn === OPS.setFillRGBColor) fill.add(value);
      });
      out.push({ stroke: [...stroke], fill: [...fill] });
    }
    return out;
  } finally {
    await doc.loadingTask.destroy();
  }
}
