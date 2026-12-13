import { PDFArray, PDFDict, PDFName, PDFRef, PDFStream } from 'pdf-lib';
import type { PDFDocument, PDFEmbeddedPage, PDFObject, PDFPage } from 'pdf-lib';
import { ToolError } from '../../registry.ts';
import { normalRotation, visibleBox, type Box } from './util.ts';

// Matrices, raw content streams and object-graph housekeeping shared by the page tools that draw
// underneath or on top of existing pages, place one page inside another, or remove objects.

/** A PDF transformation matrix [a b c d e f]: x' = a x + c y + e, y' = b x + d y + f. */
export type Matrix = readonly [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** The matrix that applies `first`, then `second`. */
export function multiply(first: Matrix, second: Matrix): Matrix {
  const [a, b, c, d, e, f] = first;
  const [A, B, C, D, E, F] = second;
  return [a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F];
}

export function invert(m: Matrix): Matrix {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export const apply = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/**
 * Maps a point measured from the bottom-left corner of the page as displayed (after /Rotate) to the
 * page's own coordinates, so content drawn under this matrix appears upright.
 */
export function displayMatrix(page: PDFPage): Matrix {
  const box = visibleBox(page);
  switch (normalRotation(page)) {
    case 90: return [0, 1, -1, 0, box.x + box.width, box.y];
    case 180: return [-1, 0, 0, -1, box.x + box.width, box.y + box.height];
    case 270: return [0, -1, 1, 0, box.x, box.y + box.height];
    default: return [1, 0, 0, 1, box.x, box.y];
  }
}

/** A number for a content stream: at most four decimals, no trailing zeros. */
export const num = (n: number): string => {
  if (!Number.isFinite(n)) throw new ToolError('A size or position works out too large (or not a number) for a PDF; check that the inputs are in a sensible range');
  const text = (Math.round(n * 10000) / 10000).toFixed(4).replace(/\.?0+$/, '');
  return text === '-0' ? '0' : text;
};

export const cm = (m: Matrix): string => `${m.map(num).join(' ')} cm`;

/** Register a content stream made of PDF operators. */
export const contentStream = (doc: PDFDocument, operators: string): PDFRef =>
  doc.context.register(doc.context.flateStream(new TextEncoder().encode(operators)));

/** Add a content stream before (`under`) or after the page's own content; the page's content is wrapped in q ... Q first. */
export function addContent(doc: PDFDocument, page: PDFPage, operators: string, where: 'under' | 'over'): void {
  page.node.normalize();
  page.node.wrapContentStreams(doc.context.getPushGraphicsStateContentStream(), doc.context.getPopGraphicsStateContentStream());
  const contents = page.node.Contents();
  const ref = contentStream(doc, `q\n${operators}\nQ`);
  if (!(contents instanceof PDFArray)) page.node.set(PDFName.of('Contents'), doc.context.obj([ref]));
  else if (where === 'under') contents.insert(0, ref);
  else contents.push(ref);
}

/**
 * Embed a page as a form XObject whose space is the page as displayed: its visible area runs from (0, 0)
 * to (width, height), upright, whatever the page's /Rotate entry. Returns the XObject and that size.
 */
export async function embedDisplayed(target: PDFDocument, page: PDFPage): Promise<{ embedded: PDFEmbeddedPage; width: number; height: number; toDisplay: Matrix }> {
  const box: Box = visibleBox(page);
  const embedded = await target.embedPage(page, { left: box.x, bottom: box.y, right: box.x + box.width, top: box.y + box.height });
  const rotation = normalRotation(page);
  const turned = rotation === 90 || rotation === 270;
  const width = turned ? box.height : box.width;
  const height = turned ? box.width : box.height;
  // The embedded form's space has the crop box at the origin, unrotated; turn it upright.
  const atOrigin: Matrix = rotation === 90 ? [0, 1, -1, 0, box.width, 0] : rotation === 180 ? [-1, 0, 0, -1, box.width, box.height] : rotation === 270 ? [0, -1, 1, 0, 0, box.height] : IDENTITY;
  return { embedded, width, height, toDisplay: invert(atOrigin) };
}

/** The resource name under which an embedded page is drawn on `page`. */
export const xobjectName = (page: PDFPage, embedded: PDFEmbeddedPage, tag = 'Pg'): string => page.node.newXObject(tag, embedded.ref).asString();

// ---------------------------------------------------------------------------
// Object graph

/** Delete every indirect object that can no longer be reached from the trailer (Root and Info). */
export function dropUnreachable(doc: PDFDocument): number {
  const reached = new Set<string>();
  const stack: PDFObject[] = [];
  const { Root, Info } = doc.context.trailerInfo;
  for (const start of [Root, Info]) if (start) stack.push(start);
  while (stack.length) {
    const object = stack.pop()!;
    if (object instanceof PDFRef) {
      const tag = object.tag;
      if (reached.has(tag)) continue;
      reached.add(tag);
      const target = doc.context.lookup(object);
      if (target) stack.push(target);
    } else if (object instanceof PDFDict) {
      for (const value of object.values()) stack.push(value);
    } else if (object instanceof PDFStream) {
      for (const value of object.dict.values()) stack.push(value);
    } else if (object instanceof PDFArray) {
      for (let i = 0; i < object.size(); i++) stack.push(object.get(i));
    }
  }
  let removed = 0;
  for (const [ref] of doc.context.enumerateIndirectObjects()) {
    if (!reached.has(ref.tag)) {
      doc.context.delete(ref);
      removed++;
    }
  }
  return removed;
}
