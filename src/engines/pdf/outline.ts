import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNull, PDFNumber, PDFRef, PDFString } from 'pdf-lib';
import type { PDFDocument, PDFObject } from 'pdf-lib';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { dropUnreachable } from './geometry.ts';
import { appendPages, copyInfo, describeFile, dictOf, inputPdf, key, loadPdf, nameOf, newPdf, pdfFile, pdfResult, plural, resolve, savePdf, stem, stringOf, visibleBox } from './util.ts';

// Bookmarks (the document outline): reading them, writing a new set, and splitting a PDF at them.

export interface Bookmark {
  title: string;
  /** 1-based page the bookmark opens, or undefined when its destination is not a page of this file. */
  page: number | undefined;
  /** 1 for top-level bookmarks. */
  level: number;
}

/** Look a named destination up in the catalog's /Dests or the /Names /Dests name tree. */
function namedDestination(doc: PDFDocument, name: string): PDFObject | undefined {
  const dests = dictOf(resolve(doc, doc.catalog.get(key('Dests'))));
  const direct = dests?.get(key(name));
  if (direct) return direct;
  const names = dictOf(resolve(doc, doc.catalog.get(key('Names'))));
  const search = (node: PDFDict | undefined, depth: number): PDFObject | undefined => {
    if (!node || depth > 32) return undefined;
    const list = resolve(doc, node.get(key('Names')));
    if (list instanceof PDFArray) {
      for (let i = 0; i + 1 < list.size(); i += 2) if (stringOf(doc, list.get(i)) === name) return list.get(i + 1);
    }
    const kids = resolve(doc, node.get(key('Kids')));
    if (kids instanceof PDFArray) {
      for (let i = 0; i < kids.size(); i++) {
        const found = search(dictOf(resolve(doc, kids.get(i))), depth + 1);
        if (found) return found;
      }
    }
    return undefined;
  };
  return search(dictOf(resolve(doc, names?.get(key('Dests')))), 0);
}

/** The page a destination or GoTo action points at, as a 1-based number. */
function destinationPage(doc: PDFDocument, value: PDFObject | undefined, pages: Map<string, number>, depth = 0): number | undefined {
  if (depth > 8) return undefined;
  const resolved = resolve(doc, value);
  if (resolved instanceof PDFArray) {
    const target = resolved.get(0);
    if (target instanceof PDFRef) return pages.get(target.tag);
    if (target instanceof PDFNumber) return target.asNumber() + 1; // Remote-style destinations give a page index.
    return undefined;
  }
  if (resolved instanceof PDFName) return destinationPage(doc, namedDestination(doc, resolved.decodeText()), pages, depth + 1);
  if (resolved instanceof PDFString || resolved instanceof PDFHexString) return destinationPage(doc, namedDestination(doc, resolved.decodeText()), pages, depth + 1);
  const dict = dictOf(resolved);
  if (dict?.has(key('D'))) return destinationPage(doc, dict.get(key('D')), pages, depth + 1);
  return undefined;
}

export function readOutline(doc: PDFDocument): Bookmark[] {
  const pages = new Map(doc.getPages().map((page, i) => [page.ref.tag, i + 1]));
  const out: Bookmark[] = [];
  const seen = new Set<PDFObject>();
  const walk = (first: PDFObject | undefined, level: number): void => {
    let item = first;
    while (item && out.length < 10_000 && level <= 64) {
      const dict = dictOf(resolve(doc, item));
      if (!dict || seen.has(dict)) return;
      seen.add(dict);
      const action = dictOf(resolve(doc, dict.get(key('A'))));
      const page = dict.has(key('Dest')) ? destinationPage(doc, dict.get(key('Dest')), pages)
        : action && nameOf(doc, action.get(key('S'))) === 'GoTo' ? destinationPage(doc, action.get(key('D')), pages) : undefined;
      out.push({ title: (stringOf(doc, dict.get(key('Title'))) ?? '').replace(/[\r\n]+/g, ' ').trim(), page, level });
      walk(dict.get(key('First')), level + 1);
      item = dict.get(key('Next'));
    }
  };
  walk(dictOf(resolve(doc, doc.catalog.get(key('Outlines'))))?.get(key('First')), 1);
  return out;
}

const showOutline = (list: Bookmark[]): string[] => list.map((b) => `${'  '.repeat(b.level - 1)}${b.title} | ${b.page ?? '?'}`);

/** Parse the bookmark list: one per line, "Title | page", indented by two spaces (or a tab) per level. */
export function parseOutline(text: string, pageCount: number): Bookmark[] {
  const out: Bookmark[] = [];
  text.replace(/\r\n?/g, '\n').split('\n').forEach((raw, i) => {
    if (raw.trim() === '') return;
    const indent = /^[ \t]*/.exec(raw)![0].replace(/\t/g, '  ').length;
    const line = raw.trim();
    const match = /^(.*?)\s*(?:\|\s*|\.{2,}\s*|\s)(\d+)$/.exec(line);
    if (!match || match[1]!.trim() === '') throw new ToolError(`Bookmark line ${i + 1} ("${line}") needs a title and a page number, such as "Introduction | 3"`);
    const page = Number(match[2]);
    if (page < 1 || page > pageCount) throw new ToolError(`Bookmark line ${i + 1}: page ${page} is outside this document, which has ${plural(pageCount, 'page')}`);
    let level = Math.floor(indent / 2) + 1;
    const previous = out.at(-1);
    if (!previous) level = 1;
    else if (level > previous.level + 1) level = previous.level + 1;
    out.push({ title: match[1]!.trim(), page, level });
  });
  if (out.length === 0) throw new ToolError('The bookmark list is empty');
  return out;
}

const pdfText = (value: string) => (/^[\x20-\x7e]*$/.test(value) ? PDFString.of(value.replace(/[\\()]/g, '\\$&')) : PDFHexString.fromText(value));

/** Replace the document's outline with `list`; each bookmark opens its page at the top. */
export function writeOutline(doc: PDFDocument, list: Bookmark[], open: boolean): void {
  const context = doc.context;
  const root = context.obj({ Type: 'Outlines' }) as PDFDict;
  const rootRef = context.register(root);
  interface Node { dict: PDFDict; ref: PDFRef; children: Node[]; level: number }
  const top: Node[] = [];
  const stack: Node[] = [];
  for (const bookmark of list) {
    const page = doc.getPage(bookmark.page! - 1);
    const box = visibleBox(page);
    const dict = context.obj({}) as PDFDict;
    dict.set(key('Title'), pdfText(bookmark.title));
    dict.set(key('Dest'), context.obj([page.ref, PDFName.of('XYZ'), PDFNull, PDFNumber.of(box.y + box.height), PDFNull]));
    const node: Node = { dict, ref: context.register(dict), children: [], level: bookmark.level };
    while (stack.length && stack.at(-1)!.level >= bookmark.level) stack.pop();
    (stack.at(-1)?.children ?? top).push(node);
    stack.push(node);
  }
  const link = (parentRef: PDFRef, parent: PDFDict, nodes: Node[]): number => {
    let visible = 0;
    nodes.forEach((node, i) => {
      node.dict.set(key('Parent'), parentRef);
      if (i > 0) node.dict.set(key('Prev'), nodes[i - 1]!.ref);
      if (i < nodes.length - 1) node.dict.set(key('Next'), nodes[i + 1]!.ref);
      visible++;
      if (node.children.length) {
        const inside = link(node.ref, node.dict, node.children);
        // A positive count shows the item expanded, a negative one collapsed.
        node.dict.set(key('Count'), PDFNumber.of(open ? inside : -inside));
        if (open) visible += inside;
      }
    });
    if (nodes.length) {
      parent.set(key('First'), nodes[0]!.ref);
      parent.set(key('Last'), nodes.at(-1)!.ref);
    }
    return visible;
  };
  const shown = link(rootRef, root, top);
  root.set(key('Count'), PDFNumber.of(shown));
  doc.catalog.set(key('Outlines'), rootRef);
  doc.catalog.set(key('PageMode'), PDFName.of('UseOutlines'));
}

export const pdfBookmarks: Engine = {
  id: 'pdf-bookmarks',
  outputsFiles: true,
  params: {
    input: inputPdf,
    bookmarks: { type: 'text', description: 'The new bookmarks, one per line as "Title | page", indented by two spaces per level for sub-bookmarks. They replace any the file has. Empty lists the bookmarks the file has now, as text in this same form, without writing a file.', default: '' },
    expanded: { type: 'boolean', description: 'Show bookmarks with sub-bookmarks opened out when the file is opened.', default: false },
  },
  async run({ input, bookmarks, expanded }) {
    const file = input as FileData;
    const doc = await loadPdf(file);
    const existing = readOutline(doc);
    if (String(bookmarks).trim() === '') {
      return {
        text: existing.length ? showOutline(existing).join('\n') : `${file.name} has no bookmarks`,
        data: { file: file.name, bookmarks: existing },
      };
    }
    const list = parseOutline(bookmarks, doc.getPageCount());
    const old = doc.catalog.get(key('Outlines'));
    doc.catalog.delete(key('Outlines'));
    writeOutline(doc, list, expanded === true);
    if (old) dropUnreachable(doc);
    return pdfResult(doc, `${stem(file.name)}-bookmarks.pdf`, { bookmarks: list, replaced: existing.length },
      `${plural(list.length, 'bookmark')} written${existing.length ? `, replacing ${existing.length}` : ''}:\n${showOutline(list).join('\n')}`);
  },
};

/**
 * A bookmark title as part of a file name: letters and digits of any script are kept (Latin accents are
 * dropped, "résumé" gives "resume"), everything else becomes "-", cut to 40 characters.
 */
const fileSafe = (title: string): string => {
  const plain = title.normalize('NFKD').replace(/([A-Za-z])[̀-ͯ]+/g, '$1').normalize('NFC');
  const name = plain.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  return Array.from(name).slice(0, 40).join('').replace(/-+$/, '').toLowerCase() || 'part';
};

export const pdfSplitByBookmarks: Engine = {
  id: 'pdf-split-by-bookmarks',
  outputsFiles: true,
  params: {
    input: inputPdf,
    level: { type: 'number', description: 'Bookmark level to split at: 1 for top-level bookmarks (chapters), 2 to split at their sub-bookmarks as well, and so on.', default: 1 },
  },
  async run({ input, level }) {
    const file = input as FileData;
    if (!Number.isInteger(level) || level < 1 || level > 10) throw new ToolError('"level" must be a whole number from 1 to 10');
    const doc = await loadPdf(file);
    const count = doc.getPageCount();
    const all = readOutline(doc);
    if (all.length === 0) throw new ToolError(`${file.name} has no bookmarks to split at; use pdf-split to split by page numbers, or pdf-bookmarks to add bookmarks first`);
    const marks = all.filter((b) => b.level <= level && b.page !== undefined);
    if (marks.length === 0) throw new ToolError(`None of the bookmarks at level ${level} or above points at a page of this file`);
    // Start pages in page order; bookmarks on the same page share a part, named after the first of them.
    const starts: { page: number; title: string }[] = [];
    for (const mark of [...marks].sort((a, b) => a.page! - b.page!)) {
      if (starts.at(-1)?.page === mark.page) continue;
      starts.push({ page: mark.page!, title: mark.title });
    }
    if (starts[0]!.page > 1) starts.unshift({ page: 1, title: 'Front matter' });
    const digits = String(starts.length).length;
    const files: FileData[] = [];
    const parts: { file: string; title: string; from: number; to: number }[] = [];
    for (const [i, start] of starts.entries()) {
      const end = (starts[i + 1]?.page ?? count + 1) - 1;
      const target = await newPdf();
      copyInfo(doc, target);
      target.setTitle(start.title);
      await appendPages(target, doc, Array.from({ length: end - start.page + 1 }, (_, n) => start.page - 1 + n));
      const out = pdfFile(`${stem(file.name)}-${String(i + 1).padStart(digits, '0')}-${fileSafe(start.title)}.pdf`, await savePdf(target));
      files.push(out);
      parts.push({ file: out.name, title: start.title, from: start.page, to: end });
    }
    return {
      text: `Split ${plural(count, 'page')} into ${plural(files.length, 'file')}:\n${parts.map((p, i) => `  ${describeFile(files[i]!, p.to - p.from + 1)}: "${p.title}", ${p.from === p.to ? `page ${p.from}` : `pages ${p.from}-${p.to}`}`).join('\n')}`,
      data: { sourcePages: count, parts },
      files,
    };
  },
};
