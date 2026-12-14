import { PDFArray, PDFBool, PDFRawStream, PDFRef, PDFStream, decodePDFRawStream } from 'pdf-lib';
import type { PDFDocument, PDFObject } from 'pdf-lib';
import type { Engine, FileData } from '../../registry.ts';
import { readOutline } from './outline.ts';
import { dictOf, inputPdf, key, loadPdf, nameOf, plural, resolve, stringOf, walkDicts } from './util.ts';

// An automatic accessibility check of the things a machine can see in a PDF's structure: tags, language,
// title, text, fonts, alternative text, headings, table headers, form field and link descriptions, tab
// order and bookmarks. It cannot judge whether alternative text is meaningful or the reading order is
// right; that needs a person, so a clean result is a good start, not a certificate.

type Status = 'pass' | 'fail' | 'warn' | 'info';
interface Check { id: string; label: string; status: Status; detail: string }

function xmpText(doc: PDFDocument): string {
  const stream = resolve(doc, doc.catalog.get(key('Metadata')));
  if (!(stream instanceof PDFStream)) return '';
  try {
    const bytes = stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getContents();
    return new TextDecoder().decode(bytes);
  } catch {
    return '';
  }
}

interface Element { type: string; alt: boolean; actualText: boolean; page: number | undefined }

/** Every structure element, with its standard type after the role map. */
function structure(doc: PDFDocument): Element[] {
  const root = dictOf(resolve(doc, doc.catalog.get(key('StructTreeRoot'))));
  if (!root) return [];
  const roles = dictOf(resolve(doc, root.get(key('RoleMap'))));
  const pages = new Map(doc.getPages().map((page, i) => [page.ref.tag, i + 1]));
  const standard = (type: string): string => {
    let current = type;
    for (let i = 0; i < 8; i++) {
      const mapped = roles ? nameOf(doc, roles.get(key(current))) : undefined;
      if (!mapped || mapped === current) break;
      current = mapped;
    }
    return current;
  };
  const out: Element[] = [];
  const seen = new Set<PDFObject>();
  const visit = (object: PDFObject | undefined, depth: number): void => {
    if (depth > 200 || out.length > 200_000) return;
    const resolved = resolve(doc, object);
    if (resolved instanceof PDFArray) { for (let i = 0; i < resolved.size(); i++) visit(resolved.get(i), depth + 1); return; }
    const dict = dictOf(resolved);
    if (!dict || seen.has(dict)) return;
    seen.add(dict);
    const type = nameOf(doc, dict.get(key('S')));
    if (type) {
      const pg = dict.get(key('Pg'));
      out.push({
        type: standard(type), alt: (stringOf(doc, dict.get(key('Alt'))) ?? '').trim() !== '', actualText: (stringOf(doc, dict.get(key('ActualText'))) ?? '').trim() !== '',
        page: pg instanceof PDFRef ? pages.get(pg.tag) : undefined,
      });
    }
    visit(dict.get(key('K')), depth + 1);
  };
  visit(root.get(key('K')), 0);
  return out;
}

/** "page 3" or "pages 1, 4", at most ten. */
const pageList = (pages: number[]): string => `${pages.length === 1 ? 'page' : 'pages'} ${pages.slice(0, 10).join(', ')}${pages.length > 10 ? ' ...' : ''}`;

/** "the figure has" for one, "all 3 figures have" for more. */
const every = (n: number, word: string): string => (n === 1 ? `the ${word} has` : `all ${n} ${word}s have`);

export const pdfAccessibility: Engine = {
  id: 'pdf-accessibility',
  params: { input: inputPdf },
  async run({ input }) {
    const file = input as FileData;
    const doc = await loadPdf(file);
    const checks: Check[] = [];
    const add = (id: string, label: string, status: Status, detail: string) => checks.push({ id, label, status, detail });
    const pageCount = doc.getPageCount();
    const xmp = xmpText(doc);

    // Tags
    const markInfo = dictOf(resolve(doc, doc.catalog.get(key('MarkInfo'))));
    const marked = resolve(doc, markInfo?.get(key('Marked')));
    const tagged = marked instanceof PDFBool && marked.asBoolean() && doc.catalog.has(key('StructTreeRoot'));
    const elements = tagged ? structure(doc) : [];
    add('tagged', 'Tagged PDF', tagged ? 'pass' : 'fail', tagged ? `structure tree with ${plural(elements.length, 'element')}` : 'no structure tree (tags), so screen readers must guess the reading order and cannot tell headings, lists or tables apart');
    const suspects = resolve(doc, markInfo?.get(key('Suspects')));
    if (suspects instanceof PDFBool && suspects.asBoolean()) add('suspects', 'Tag quality', 'warn', 'the file marks its own tags as suspect (MarkInfo /Suspects true)');

    // Language and title
    const lang = stringOf(doc, doc.catalog.get(key('Lang')))?.trim();
    add('language', 'Document language', lang ? 'pass' : 'fail', lang ? `set to "${lang}"` : 'no /Lang entry, so screen readers may read the text with the wrong voice and pronunciation');
    const info = dictOf(resolve(doc, doc.context.trailerInfo.Info));
    const title = (stringOf(doc, info?.get(key('Title'))) ?? '').trim() || (/<dc:title>[\s\S]*?<rdf:li[^>]*>([^<]+)</.exec(xmp)?.[1] ?? '').trim();
    add('title', 'Document title', title ? 'pass' : 'fail', title ? `"${title}"` : 'no title in the document information or XMP metadata');
    const prefs = dictOf(resolve(doc, doc.catalog.get(key('ViewerPreferences'))));
    const display = resolve(doc, prefs?.get(key('DisplayDocTitle')));
    const showsTitle = display instanceof PDFBool && display.asBoolean();
    add('display-title', 'Title shown in the window', showsTitle ? 'pass' : 'warn', showsTitle ? 'DisplayDocTitle is on' : 'readers show the file name instead of the title (DisplayDocTitle is off)');

    // Text and fonts
    let pagesWithoutFonts = 0;
    for (const page of doc.getPages()) {
      const resources = dictOf(resolve(doc, page.node.Resources()));
      const fonts = dictOf(resolve(doc, resources?.get(key('Font'))));
      const xobjects = dictOf(resolve(doc, resources?.get(key('XObject'))));
      // Text may also sit in form XObjects; count a page as having text if any of its forms has fonts.
      let found = !!fonts && fonts.keys().length > 0;
      if (!found && xobjects) {
        for (const value of xobjects.values()) {
          const form = dictOf(resolve(doc, value));
          const formFonts = dictOf(resolve(doc, dictOf(resolve(doc, form?.get(key('Resources'))))?.get(key('Font'))));
          if (formFonts && formFonts.keys().length > 0) { found = true; break; }
        }
      }
      if (!found) pagesWithoutFonts++;
    }
    add('text', 'Real text', pagesWithoutFonts === 0 ? 'pass' : pagesWithoutFonts === pageCount ? 'fail' : 'warn',
      pagesWithoutFonts === 0 ? 'every page uses fonts, so it has a text layer' : `${plural(pagesWithoutFonts, 'page')} of ${pageCount} ${pagesWithoutFonts === 1 ? 'uses' : 'use'} no fonts: probably scanned images with no text a screen reader can read (they need OCR)`);
    let fonts = 0;
    const notEmbedded = new Set<string>();
    walkDicts(doc, (dict) => {
      if (nameOf(doc, dict.get(key('Type'))) !== 'Font') return;
      const subtype = nameOf(doc, dict.get(key('Subtype')));
      if (!subtype || subtype === 'Type0' || subtype === 'Type3') return;
      fonts++;
      const descriptor = dictOf(resolve(doc, dict.get(key('FontDescriptor'))));
      if (!descriptor || !['FontFile', 'FontFile2', 'FontFile3'].some((name) => descriptor.has(key(name)))) notEmbedded.add(nameOf(doc, dict.get(key('BaseFont'))) ?? '(unnamed)');
    });
    if (fonts) add('fonts', 'Fonts embedded', notEmbedded.size ? 'warn' : 'pass', notEmbedded.size ? `not embedded: ${[...notEmbedded].sort().join(', ')} (PDF/UA requires every font to be embedded)` : `${fonts === 1 ? 'the one font is' : `all ${fonts} fonts are`} embedded`);

    // Structure
    if (tagged) {
      const count = (test: (e: Element) => boolean) => elements.filter(test).length;
      const figures = elements.filter((e) => e.type === 'Figure');
      const missingAlt = figures.filter((e) => !e.alt && !e.actualText);
      add('alt-text', 'Alternative text for figures', figures.length === 0 ? 'info' : missingAlt.length ? 'fail' : 'pass',
        figures.length === 0 ? 'no Figure tags' : missingAlt.length ? `${missingAlt.length} of ${plural(figures.length, 'figure')} ${missingAlt.length === 1 ? 'has' : 'have'} no alternative text${missingAlt.some((e) => e.page) ? ` (${pageList([...new Set(missingAlt.map((e) => e.page).filter(Boolean))] as number[])})` : ''}` : `${every(figures.length, 'figure')} alternative text`);
      const headings = count((e) => /^H[1-6]?$/.test(e.type));
      add('headings', 'Headings', headings ? 'pass' : pageCount > 1 ? 'warn' : 'info', headings ? `${plural(headings, 'heading tag')}` : 'no heading tags, so readers cannot jump between sections');
      const tables = count((e) => e.type === 'Table');
      const headers = count((e) => e.type === 'TH');
      if (tables) add('table-headers', 'Table header cells', headers ? 'pass' : 'fail', headers ? `${plural(tables, 'table')} with ${plural(headers, 'header cell')}` : `${plural(tables, 'table')} but no TH header cells, so cells are read without their column or row names`);
      const lists = count((e) => e.type === 'L');
      if (lists) add('lists', 'Lists', count((e) => e.type === 'LI') ? 'pass' : 'warn', `${plural(lists, 'list')} tagged`);
    }

    // Annotations: links, form fields and tab order
    let links = 0; let linksNoText = 0; let fields = 0; let fieldsNoName = 0; let pagesNoTabs = 0;
    for (const page of doc.getPages()) {
      const annots = resolve(doc, page.node.get(key('Annots')));
      if (!(annots instanceof PDFArray) || annots.size() === 0) continue;
      if (nameOf(doc, page.node.get(key('Tabs'))) !== 'S') pagesNoTabs++;
      for (let i = 0; i < annots.size(); i++) {
        const annot = dictOf(resolve(doc, annots.get(i)));
        const subtype = nameOf(doc, annot?.get(key('Subtype')));
        if (subtype === 'Link') {
          links++;
          if (!(stringOf(doc, annot!.get(key('Contents'))) ?? '').trim()) linksNoText++;
        } else if (subtype === 'Widget') {
          fields++;
          const parent = dictOf(resolve(doc, annot!.get(key('Parent'))));
          const tooltip = stringOf(doc, annot!.get(key('TU'))) ?? stringOf(doc, parent?.get(key('TU')));
          if (!(tooltip ?? '').trim()) fieldsNoName++;
        }
      }
    }
    if (links) add('links', 'Link descriptions', linksNoText ? 'warn' : 'pass', linksNoText ? `${linksNoText} of ${plural(links, 'link')} ${linksNoText === 1 ? 'has' : 'have'} no description (Contents)` : `${every(links, 'link')} a description`);
    if (fields) add('form-fields', 'Form field descriptions', fieldsNoName ? 'fail' : 'pass', fieldsNoName ? `${fieldsNoName} of ${plural(fields, 'form field')} ${fieldsNoName === 1 ? 'has' : 'have'} no tooltip (TU), which screen readers announce as the field's name` : `${every(fields, 'form field')} a tooltip`);
    if (links || fields) add('tab-order', 'Tab order', pagesNoTabs ? 'warn' : 'pass', pagesNoTabs ? `${plural(pagesNoTabs, 'page')} with links or fields ${pagesNoTabs === 1 ? 'does' : 'do'} not set the tab order to follow the structure (/Tabs /S)` : 'pages with links or fields follow the structure order');

    // Navigation and conformance claim
    const bookmarks = readOutline(doc).length;
    add('bookmarks', 'Bookmarks', bookmarks ? 'pass' : pageCount >= 10 ? 'warn' : 'info', bookmarks ? `${plural(bookmarks, 'bookmark')}` : pageCount >= 10 ? `no bookmarks in a ${pageCount}-page document` : 'no bookmarks (not needed for a short document)');
    const ua = /pdfuaid:part\s*(?:=\s*["'](\d)["']|>\s*(\d)\s*<)/.exec(xmp);
    add('pdf-ua', 'PDF/UA identifier', ua ? 'pass' : 'info', ua ? `claims PDF/UA-${ua[1] ?? ua[2]} (a claim in the metadata, not verified here)` : 'no PDF/UA claim in the XMP metadata');

    const tally = { pass: 0, fail: 0, warn: 0, info: 0 } as Record<Status, number>;
    for (const check of checks) tally[check.status]++;
    const word: Record<Status, string> = { pass: 'PASS', fail: 'FAIL', warn: 'WARN', info: 'INFO' };
    const lines = [
      `${file.name}: ${tally.fail} failed, ${plural(tally.warn, 'warning')}, ${tally.pass} passed`,
      ...checks.map((c) => `${word[c.status].padEnd(5)}${c.label}: ${c.detail}`),
      'This is an automatic check of the file\'s structure. Whether alternative text is meaningful and the reading order is right still needs a person (or a full PDF/UA checker).',
    ];
    return { text: lines.join('\n'), data: { file: file.name, pages: pageCount, ...tally, checks } };
  },
};
