import { PDFArray, PDFDict, PDFHexString, PDFRef, PDFString, StandardFonts } from 'pdf-lib';
import type { PDFDocument, PDFObject, PDFPage } from 'pdf-lib';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { addContent, displayMatrix, dropUnreachable, embedDisplayed, multiply, num, cm, xobjectName, type Matrix } from './geometry.ts';
import { listAttachments } from './inspect.ts';
import { PAPER, appendPages, copyInfo, dictOf, formatPages, inputPdf, key, loadPdf, nameOf, newPdf, pageSet, pageView, pdfResult, plural, resolve, round2, selectionParts, stem, stringOf, visibleBox, walkDicts } from './util.ts';

// Page tools that change a PDF in place: its document information, how its pages are cut or padded,
// and which annotations and active content it carries.

// ---------------------------------------------------------------------------
// Document information

const INFO_FIELDS = [
  ['title', 'Title'], ['author', 'Author'], ['subject', 'Subject'], ['keywords', 'Keywords'], ['creator', 'Creator'], ['producer', 'Producer'],
] as const;

const infoText = (value: string): PDFString | PDFHexString => (/^[\x20-\x7e]*$/.test(value) ? PDFString.of(value.replace(/[\\()]/g, '\\$&')) : PDFHexString.fromText(value));

export const pdfEditMetadata: Engine = {
  id: 'pdf-edit-metadata',
  outputsFiles: true,
  params: {
    input: inputPdf,
    title: { type: 'string', description: 'New title, shown in the reader\'s window and tab; empty keeps the current one.', default: '' },
    author: { type: 'string', description: 'New author; empty keeps the current one.', default: '' },
    subject: { type: 'string', description: 'New subject; empty keeps the current one.', default: '' },
    keywords: { type: 'string', description: 'New keywords, usually separated by commas; empty keeps the current ones.', default: '' },
    creator: { type: 'string', description: 'New creator (the application the document was made in); empty keeps the current one.', default: '' },
    producer: { type: 'string', description: 'New producer (the program that wrote the PDF); empty keeps the current one.', default: '' },
    language: { type: 'string', description: 'Document language as a BCP 47 tag such as en-GB or fr; empty keeps the current one.', default: '' },
    remove: { type: 'string', description: 'Comma-separated fields to delete: title, author, subject, keywords, creator, producer, language, dates; or "all".', default: '' },
    showTitle: { type: 'boolean', description: 'Ask readers to show the title instead of the file name in the window title.', default: true },
  },
  async run(args) {
    const file = args.input as FileData;
    const doc = await loadPdf(file);
    const known = ['title', 'author', 'subject', 'keywords', 'creator', 'producer', 'language', 'dates'];
    const removeList = String(args.remove).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const removing = new Set(removeList.includes('all') ? known : removeList);
    for (const name of removing) if (!known.includes(name)) throw new ToolError(`"remove": unknown field "${name}"; use ${known.join(', ')} or all`);
    let info = resolve(doc, doc.context.trailerInfo.Info);
    if (!(info instanceof PDFDict)) {
      info = doc.context.obj({});
      doc.context.trailerInfo.Info = doc.context.register(info);
    }
    const dict = info as PDFDict;
    const changed: string[] = [];
    const removed: string[] = [];
    for (const [field, pdfKey] of INFO_FIELDS) {
      const value = String(args[field]);
      if (value !== '' && removing.has(field)) throw new ToolError(`"${field}" is both given a value and listed in "remove"`);
      if (/[\r\n]/.test(value)) throw new ToolError(`"${field}" must be a single line`);
      if (value !== '') {
        dict.set(key(pdfKey), infoText(value));
        changed.push(field);
      } else if (removing.has(field) && dict.has(key(pdfKey))) {
        dict.delete(key(pdfKey));
        removed.push(field);
      }
    }
    if (removing.has('dates')) {
      for (const pdfKey of ['CreationDate', 'ModDate']) if (dict.has(key(pdfKey))) { dict.delete(key(pdfKey)); removed.push(pdfKey === 'ModDate' ? 'modificationDate' : 'creationDate'); }
    }
    const language = String(args.language).trim();
    if (language !== '') {
      if (removing.has('language')) throw new ToolError('"language" is both given a value and listed in "remove"');
      if (!/^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(language)) throw new ToolError(`"language" must be a language tag such as en, en-GB or pt-BR; got "${language}"`);
      doc.catalog.set(key('Lang'), PDFString.of(language));
      changed.push('language');
    } else if (removing.has('language') && doc.catalog.has(key('Lang'))) {
      doc.catalog.delete(key('Lang'));
      removed.push('language');
    }
    if (changed.length === 0 && removed.length === 0) throw new ToolError('Nothing to change: give at least one new value or a field to remove');
    if (args.showTitle && changed.includes('title')) {
      const prefs = dictOf(resolve(doc, doc.catalog.get(key('ViewerPreferences'))));
      const target = prefs ?? doc.context.obj({});
      target.set(key('DisplayDocTitle'), doc.context.obj(true));
      if (!prefs) doc.catalog.set(key('ViewerPreferences'), target);
    }
    // Readers prefer the XMP packet over the information dictionary when both exist, so a stale packet would
    // hide the new values. It is removed rather than half-updated.
    const xmp = doc.catalog.get(key('Metadata'));
    const hadXmp = xmp !== undefined;
    if (hadXmp) {
      doc.catalog.delete(key('Metadata'));
      if (xmp instanceof PDFRef) doc.context.delete(xmp);
    }
    if ([...dict.keys()].length === 0) {
      const ref = doc.context.trailerInfo.Info;
      if (ref instanceof PDFRef) doc.context.delete(ref);
      doc.context.trailerInfo.Info = undefined;
    }
    const after: Record<string, string> = {};
    for (const [field, pdfKey] of INFO_FIELDS) {
      const value = stringOf(doc, dict.get(key(pdfKey)));
      if (value !== undefined) after[field] = value;
    }
    const lang = stringOf(doc, doc.catalog.get(key('Lang')));
    if (lang) after.language = lang;
    const note = [
      ...(changed.length ? [`Set: ${changed.join(', ')}`] : []),
      ...(removed.length ? [`Removed: ${removed.join(', ')}`] : []),
      ...(hadXmp ? ['The XMP metadata packet was removed so that readers show the new values.'] : []),
      ...Object.entries(after).map(([field, value]) => `  ${field}: ${value}`),
    ].join('\n');
    return pdfResult(doc, `${stem(file.name)}-metadata.pdf`, { changed, removed, xmpRemoved: hadXmp, metadata: after }, note);
  },
};

// ---------------------------------------------------------------------------
// Splitting two-page spreads

export const pdfSplitSpreads: Engine = {
  id: 'pdf-split-spreads',
  outputsFiles: true,
  params: {
    input: inputPdf,
    direction: { type: 'enum', values: ['vertical', 'horizontal'], description: '"vertical" cuts each page down the middle into a left and a right half; "horizontal" cuts it across into a top and a bottom half.', default: 'vertical' },
    order: { type: 'enum', values: ['normal', 'reversed'], description: '"normal" puts the left (or top) half first; "reversed" puts the right (or bottom) half first, for right-to-left books.', default: 'normal' },
    pages: { type: 'string', description: 'Pages to cut, 1-based, such as "2-9"; other pages (a single-page cover, say) are kept whole. Empty means every page.', default: '' },
    split: { type: 'number', description: 'Where to cut, as a percentage of the width (or height) measured from the left (or top); 50 is the middle.', default: 50 },
  },
  async run({ input, direction, order, pages, split }) {
    const file = input as FileData;
    if (!(split >= 5 && split <= 95)) throw new ToolError('"split" must be between 5 and 95 (percent)');
    const source = await loadPdf(file);
    const count = source.getPageCount();
    const chosen = new Set(pageSet(pages, count));
    const indices: number[] = [];
    for (let i = 0; i < count; i++) indices.push(...(chosen.has(i) ? [i, i] : [i]));
    const target = await newPdf();
    copyInfo(source, target);
    await appendPages(target, source, indices);
    let at = 0;
    for (let i = 0; i < count; i++) {
      if (!chosen.has(i)) { at++; continue; }
      const halves = [target.getPage(at), target.getPage(at + 1)];
      const view = pageView(halves[0]!);
      const cut = (direction === 'vertical' ? view.width : view.height) * split / 100;
      // Rectangles on the displayed page, measured from its bottom-left corner.
      const first = direction === 'vertical' ? [0, 0, cut, view.height] : [0, view.height - cut, view.width, view.height];
      const second = direction === 'vertical' ? [cut, 0, view.width, view.height] : [0, 0, view.width, view.height - cut];
      const parts = order === 'reversed' ? [second, first] : [first, second];
      halves.forEach((page, n) => {
        const [x0, y0, x1, y1] = parts[n]!;
        const a = view.toPage(x0!, y0!);
        const b = view.toPage(x1!, y1!);
        const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
        page.setMediaBox(box.x, box.y, box.width, box.height);
        page.setCropBox(box.x, box.y, box.width, box.height);
        for (const name of ['BleedBox', 'TrimBox', 'ArtBox']) page.node.delete(key(name));
      });
      at += 2;
    }
    return pdfResult(target, `${stem(file.name)}-split.pdf`, { sourcePages: count, cut: [...chosen].map((i) => i + 1), direction, order },
      `Cut ${plural(chosen.size, 'page')} in two; ${plural(count - chosen.size, 'page')} kept whole. The hidden half of each page stays in the file, cropped from view.`);
  },
};

// ---------------------------------------------------------------------------
// Blank pages

export const pdfAddBlankPages: Engine = {
  id: 'pdf-add-blank-pages',
  outputsFiles: true,
  params: {
    input: inputPdf,
    after: { type: 'string', description: 'Insert blank pages after these pages, 1-based, such as "1,3" or "2-"; "0" means before the first page. Empty with "padTo" set inserts none here.', default: '' },
    count: { type: 'number', description: 'Blank pages inserted at each place.', default: 1 },
    padTo: { type: 'number', description: 'Then add blank pages at the end until the page count is a multiple of this (2 for duplex printing, 4 for booklets); 0 or 1 adds none.', default: 0 },
  },
  async run({ input, after, count, padTo }) {
    const file = input as FileData;
    if (!Number.isInteger(count) || count < 1 || count > 100) throw new ToolError('"count" must be a whole number from 1 to 100');
    if (!Number.isInteger(padTo) || padTo < 0 || padTo > 64) throw new ToolError('"padTo" must be a whole number from 0 to 64');
    const doc = await loadPdf(file);
    const source = doc.getPageCount();
    // Blank pages take their size from a page of the file, so a file without pages has nothing to go by.
    if (source === 0) throw new ToolError(`${file.name} has no pages (its page tree is empty), so there is no page to insert blank pages beside or to size them by`);
    const spec = String(after).trim();
    let positions: number[] = [];
    let front = false;
    if (spec !== '') {
      const parts = selectionParts(spec);
      front = parts.includes('0');
      const rest = parts.filter((part) => part !== '0').join(',');
      positions = rest === '' ? [] : pageSet(rest, source, 'after');
    }
    if (!front && positions.length === 0 && padTo < 2) throw new ToolError('Nothing to insert: give "after" (such as "1,3" or "0") or "padTo"');
    // The blank page takes the displayed size of the page it follows (or, at the front, the first page).
    const blankLike = (index: number): [number, number] => {
      const view = pageView(doc.getPage(index));
      return [view.width, view.height];
    };
    let inserted = 0;
    for (const index of [...positions].sort((a, b) => b - a)) {
      const size = blankLike(index);
      for (let n = 0; n < count; n++) doc.insertPage(index + 1, size);
      inserted += count;
    }
    if (front) {
      const size = blankLike(0);
      for (let n = 0; n < count; n++) doc.insertPage(0, size);
      inserted += count;
    }
    let padded = 0;
    if (padTo >= 2) {
      const size = blankLike(doc.getPageCount() - 1);
      while (doc.getPageCount() % padTo !== 0) { doc.addPage(size); padded++; }
    }
    if (doc.getPageCount() > 20_000) throw new ToolError('The result would have more than 20,000 pages');
    const note = `Inserted ${plural(inserted, 'blank page')}${padded ? ` and ${padded} at the end to reach a multiple of ${padTo}` : ''}; ${source} pages became ${doc.getPageCount()}.`;
    return pdfResult(doc, `${stem(file.name)}-blanks.pdf`, { sourcePages: source, inserted, padded }, note);
  },
};

// ---------------------------------------------------------------------------
// Annotations

const annotsOf = (doc: PDFDocument, page: PDFPage): PDFArray | undefined => {
  const value = resolve(doc, page.node.get(key('Annots')));
  return value instanceof PDFArray ? value : undefined;
};

/** Annotation subtypes in plain words, singular and plural. */
const ANNOTATION_WORDS: Record<string, [string, string]> = {
  Text: ['sticky note', 'sticky notes'], FreeText: ['text box', 'text boxes'], Highlight: ['highlight', 'highlights'],
  Underline: ['underline', 'underlines'], Squiggly: ['squiggly underline', 'squiggly underlines'], StrikeOut: ['strikethrough', 'strikethroughs'],
  Ink: ['freehand drawing', 'freehand drawings'], Square: ['rectangle', 'rectangles'], Circle: ['oval', 'ovals'], Line: ['line', 'lines'],
  Polygon: ['polygon', 'polygons'], PolyLine: ['connected line', 'connected lines'], Stamp: ['stamp', 'stamps'], Caret: ['insertion mark', 'insertion marks'],
  FileAttachment: ['attached file', 'attached files'], Sound: ['sound', 'sounds'], Movie: ['movie', 'movies'], Screen: ['media player', 'media players'],
  Link: ['link', 'links'], Widget: ['form field', 'form fields'], Redact: ['redaction mark', 'redaction marks'], Watermark: ['watermark', 'watermarks'],
  Popup: ['pop-up', 'pop-ups'], PrinterMark: ['printer mark', 'printer marks'], TrapNet: ['trap network', 'trap networks'], '3D': ['3D model', '3D models'],
  RichMedia: ['rich media item', 'rich media items'], Projection: ['projection', 'projections'], Unknown: ['unknown annotation', 'unknown annotations'],
};

/** Counts by subtype as "2 sticky notes, 1 text box", most common first; `popups` marks kinds whose pop-ups went with them. */
const annotationWords = (counts: Record<string, number>, popups: Record<string, number> = {}): string => Object.entries(counts)
  .filter(([, n]) => n > 0)
  .map(([subtype, n]) => ({ subtype, n, words: ANNOTATION_WORDS[subtype] ?? [`${subtype} annotation`, `${subtype} annotations`] }))
  .sort((a, b) => b.n - a.n || a.words[0].localeCompare(b.words[0]))
  .map(({ subtype, n, words: [one, many] }) => {
    const extra = popups[subtype] ? ` (${popups[subtype] === 1 ? 'and a pop-up' : `and ${popups[subtype]} pop-ups`})` : '';
    return `${n} ${n === 1 ? one : many}${extra}`;
  }).join(', ');

export const pdfRemoveAnnotations: Engine = {
  id: 'pdf-remove-annotations',
  outputsFiles: true,
  params: {
    input: inputPdf,
    keepLinks: { type: 'boolean', description: 'Keep link annotations (clickable links and table-of-contents jumps).', default: true },
    keepFormFields: { type: 'boolean', description: 'Keep form fields (widget annotations); off removes the fields and the form itself.', default: true },
    pages: { type: 'string', description: 'Pages to clean, 1-based, such as "1-3"; empty means every page.', default: '' },
  },
  async run({ input, keepLinks, keepFormFields, pages }) {
    const file = input as FileData;
    const doc = await loadPdf(file);
    const indices = pageSet(pages, doc.getPageCount());
    const removed: Record<string, number> = {};
    const keptByType: Record<string, number> = {};
    // A pop-up is the window of a note: one whose note goes too is counted with the note, not on its own.
    const removedKinds = new Map<PDFObject, string>();
    const popupParents: PDFObject[] = [];
    let kept = 0;
    for (const index of indices) {
      const page = doc.getPage(index);
      const annots = annotsOf(doc, page);
      if (!annots) continue;
      const keep: PDFObject[] = [];
      for (let i = 0; i < annots.size(); i++) {
        const entry = annots.get(i);
        const annot = dictOf(resolve(doc, entry));
        const subtype = nameOf(doc, annot?.get(key('Subtype'))) ?? 'Unknown';
        if ((subtype === 'Link' && keepLinks) || (subtype === 'Widget' && keepFormFields)) { keep.push(entry); kept++; keptByType[subtype] = (keptByType[subtype] ?? 0) + 1; continue; }
        removed[subtype] = (removed[subtype] ?? 0) + 1;
        removedKinds.set(entry, subtype);
        const parent = annot?.get(key('Parent'));
        if (subtype === 'Popup' && parent) popupParents.push(parent);
      }
      if (keep.length) page.node.set(key('Annots'), doc.context.obj(keep));
      else page.node.delete(key('Annots'));
    }
    if (!keepFormFields && indices.length === doc.getPageCount() && doc.catalog.has(key('AcroForm'))) {
      doc.catalog.delete(key('AcroForm'));
    }
    const total = Object.values(removed).reduce((a, b) => a + b, 0);
    dropUnreachable(doc);
    const popups: Record<string, number> = {};
    for (const parent of popupParents) {
      const kind = removedKinds.get(parent);
      if (kind) popups[kind] = (popups[kind] ?? 0) + 1;
    }
    const folded = Object.values(popups).reduce((a, b) => a + b, 0);
    const shown = { ...removed, Popup: (removed.Popup ?? 0) - folded };
    const keptText = kept ? `; kept ${annotationWords(keptByType)}` : '';
    const note = total
      ? `Removed ${annotationWords(shown, popups)}${keptText}.`
      : `This PDF has no comments or markup to remove${kept ? `; its ${annotationWords(keptByType)} ${kept === 1 ? 'was' : 'were'} kept, as chosen` : ''}.`;
    return pdfResult(doc, `${stem(file.name)}-no-annotations.pdf`, { removed: total, byType: removed, kept }, note);
  },
};

// ---------------------------------------------------------------------------
// Sanitising

const ACTIVE_ANNOTS = new Set(['FileAttachment', 'RichMedia', 'Screen', 'Movie', 'Sound', '3D']);
const ACTION_LABEL: Record<string, string> = {
  JavaScript: 'JavaScript', Launch: 'launch (run a program)', SubmitForm: 'form submission', ImportData: 'data import', GoToR: 'link to another file', GoToE: 'link into an embedded file',
  URI: 'web link', RichMediaExecute: 'rich media', Rendition: 'media rendition', Sound: 'sound', Movie: 'movie', Hide: 'hide fields', ResetForm: 'form reset', Named: 'menu command', SetOCGState: 'layer change', Trans: 'transition', GoTo3DView: '3D view',
};
const MEDIA_LABEL: Record<string, string> = { RichMedia: 'rich media', Screen: 'media player', Movie: 'movie', Sound: 'sound', '3D': '3D model' };
const SAFE_ACTIONS = new Set(['GoTo', 'Thread', 'Named', 'SetOCGState', 'Trans', 'ResetForm', 'Hide']);

export const pdfSanitize: Engine = {
  id: 'pdf-sanitize',
  outputsFiles: true,
  params: {
    input: inputPdf,
    removeLinks: { type: 'boolean', description: 'Remove web links (URI actions) too. Links within the document are always kept.', default: true },
    removeAttachments: { type: 'boolean', description: 'Remove embedded files and file-attachment annotations.', default: true },
    removeForms: { type: 'boolean', description: 'Remove XFA forms (which can carry scripts). Ordinary form fields are kept, without their actions.', default: true },
  },
  async run({ input, removeLinks, removeAttachments, removeForms }) {
    const file = input as FileData;
    const doc = await loadPdf(file);
    const counts: Record<string, number> = {};
    const add = (what: string, n = 1) => { counts[what] = (counts[what] ?? 0) + n; };
    const isDangerous = (action: PDFDict): string | undefined => {
      const type = nameOf(doc, action.get(key('S')));
      if (!type) return undefined;
      if (type === 'URI') return removeLinks ? type : undefined;
      return SAFE_ACTIONS.has(type) ? undefined : type;
    };
    // An action chain: drop the whole entry when any action in it is dangerous.
    const chainDanger = (value: PDFObject | undefined, depth = 0): string | undefined => {
      if (depth > 32) return undefined;
      const resolved = resolve(doc, value);
      if (resolved instanceof PDFArray) {
        for (let i = 0; i < resolved.size(); i++) { const found = chainDanger(resolved.get(i), depth + 1); if (found) return found; }
        return undefined;
      }
      const action = dictOf(resolved);
      if (!action || !action.has(key('S'))) return undefined;
      return isDangerous(action) ?? chainDanger(action.get(key('Next')), depth + 1);
    };

    // Document-level scripts, files and forms. Attached files are counted one by one, wherever they are listed.
    const files = removeAttachments ? listAttachments(doc, { associated: true }).map((file) => file.name) : [];
    let attachmentNotes = 0;
    const names = dictOf(resolve(doc, doc.catalog.get(key('Names'))));
    if (names?.has(key('JavaScript'))) { names.delete(key('JavaScript')); add('JavaScript'); }
    if (removeAttachments && names?.has(key('EmbeddedFiles'))) names.delete(key('EmbeddedFiles'));
    if (removeAttachments && doc.catalog.has(key('Collection'))) { doc.catalog.delete(key('Collection')); add('portfolio'); }
    if (removeAttachments && doc.catalog.has(key('AF'))) doc.catalog.delete(key('AF'));
    const form = dictOf(resolve(doc, doc.catalog.get(key('AcroForm'))));
    if (removeForms && form?.has(key('XFA'))) { form.delete(key('XFA')); add('XFA form'); }

    // Annotations that play media or carry files, and links whose action is dropped.
    for (const page of doc.getPages()) {
      const annots = annotsOf(doc, page);
      if (!annots) continue;
      const keep: PDFObject[] = [];
      for (let i = 0; i < annots.size(); i++) {
        const entry = annots.get(i);
        const annot = dictOf(resolve(doc, entry));
        const subtype = nameOf(doc, annot?.get(key('Subtype')));
        if (subtype === 'FileAttachment' && removeAttachments) { attachmentNotes++; continue; }
        if (subtype && ACTIVE_ANNOTS.has(subtype) && subtype !== 'FileAttachment') { add(`${MEDIA_LABEL[subtype] ?? subtype} annotation`); continue; }
        if (subtype === 'Link' && annot && chainDanger(annot.get(key('A')))) {
          const type = chainDanger(annot.get(key('A')))!;
          add(ACTION_LABEL[type] ?? type);
          continue;
        }
        keep.push(entry);
      }
      if (keep.length !== annots.size()) {
        if (keep.length) page.node.set(key('Annots'), doc.context.obj(keep));
        else page.node.delete(key('Annots'));
      }
    }

    if (files.length) add('attached files', files.length);
    else if (attachmentNotes) add('file attachment icons', attachmentNotes);

    // Everywhere else: automatic actions (AA), open actions and other action entries. Objects cut loose above are
    // deleted first so that they are not counted twice.
    let unreachable = dropUnreachable(doc);
    walkDicts(doc, (dict) => {
      if (dict.has(key('AA'))) { dict.delete(key('AA')); add('automatic action'); }
      for (const name of ['A', 'OpenAction', 'PA']) {
        const value = dict.get(key(name));
        if (!value) continue;
        const type = chainDanger(value);
        if (type) { dict.delete(key(name)); add(ACTION_LABEL[type] ?? type); }
      }
      // A JavaScript action can also sit directly as a value under JS.
      if (nameOf(doc, dict.get(key('S'))) === 'JavaScript' && dict.has(key('JS'))) { dict.delete(key('JS')); }
    });
    unreachable += dropUnreachable(doc);
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const list = Object.entries(counts).sort(([a], [b]) => a.localeCompare(b));
    const note = total
      ? `Removed ${plural(total, 'item')}:\n${list.map(([what, n]) => `  ${what}: ${n}${what === 'attached files' ? ` (${files.join(', ')})` : ''}`).join('\n')}\n${plural(unreachable, 'object')} no longer used were deleted from the file.`
      : 'Found no JavaScript, actions, links, attachments or media to remove; the file was re-saved.';
    return pdfResult(doc, `${stem(file.name)}-sanitized.pdf`, { removed: total, items: Object.fromEntries(list), ...(files.length ? { attachedFiles: files } : {}), objectsDeleted: unreachable }, note);
  },
};

// ---------------------------------------------------------------------------
// Background and overlay pages

const FIT = ['stretch', 'contain', 'original'] as const;

/** Where a source box of w x h goes on a page box of W x H. */
function placement(fit: string, w: number, h: number, W: number, H: number): Matrix {
  if (fit === 'stretch') return [W / w, 0, 0, H / h, 0, 0];
  if (fit === 'contain') {
    const s = Math.min(W / w, H / h);
    return [s, 0, 0, s, (W - w * s) / 2, (H - h * s) / 2];
  }
  return [1, 0, 0, 1, 0, H - h]; // Original size, aligned to the top-left corner.
}

export const pdfOverlay: Engine = {
  id: 'pdf-overlay',
  outputsFiles: true,
  params: {
    input: inputPdf,
    background: { type: 'file', description: 'The PDF to place, such as a letterhead or a stationery page.', required: true, accept: ['.pdf'] },
    layer: { type: 'enum', values: ['under', 'over'], description: '"under" puts it behind each page\'s content (a letterhead); "over" draws it on top (a stamp or a frame).', default: 'under' },
    use: { type: 'enum', values: ['first', 'first-then-second', 'matching', 'cycle'], description: 'Which of its pages to use: its first page everywhere; its first page on page 1 and its second on the rest (letterhead and continuation sheet); page n on page n (its last page after that); or its pages in turn.', default: 'first' },
    fit: { type: 'enum', values: FIT, description: '"stretch" fills each page exactly; "contain" scales it to fit inside, centred, keeping its shape; "original" keeps its size, aligned to the top-left corner.', default: 'stretch' },
    pages: { type: 'string', description: 'Pages to apply it to, 1-based, such as "1" or "2-"; empty means every page.', default: '' },
  },
  async run({ input, background, layer, use, fit, pages }) {
    const file = input as FileData;
    const doc = await loadPdf(file);
    const backFile = background as FileData;
    const back = await loadPdf(backFile);
    const backCount = back.getPageCount();
    if (use === 'first-then-second' && backCount < 2) throw new ToolError(`${backFile.name} has 1 page; "first-then-second" needs two (the first page and the continuation page)`);
    const indices = pageSet(pages, doc.getPageCount());
    const embeds = new Map<number, Awaited<ReturnType<typeof embedDisplayed>>>();
    const pick = (n: number): number => {
      if (use === 'first') return 0;
      if (use === 'first-then-second') return n === 0 ? 0 : 1;
      if (use === 'matching') return Math.min(n, backCount - 1);
      return n % backCount;
    };
    const used = new Set<number>();
    for (const index of indices) {
      const which = pick(index);
      used.add(which + 1);
      if (!embeds.has(which)) embeds.set(which, await embedDisplayed(doc, back.getPage(which)));
      const { embedded, width, height, toDisplay } = embeds.get(which)!;
      const page = doc.getPage(index);
      const view = pageView(page);
      const matrix = multiply(multiply(toDisplay, placement(fit, width, height, view.width, view.height)), displayMatrix(page));
      const name = xobjectName(page, embedded, 'Bg');
      addContent(doc, page, `${cm(matrix)} /${name} Do`, layer as 'under' | 'over');
    }
    return pdfResult(doc, `${stem(file.name)}-${layer === 'under' ? 'background' : 'overlay'}.pdf`,
      { applied: indices.map((i) => i + 1), backgroundPagesUsed: [...used].sort((a, b) => a - b) },
      `Placed ${backFile.name} ${layer} ${plural(indices.length, 'page')} (its page${used.size === 1 ? '' : 's'} ${formatPages([...used].map((n) => n - 1).sort((a, b) => a - b))}).`);
  },
};

// ---------------------------------------------------------------------------
// Poster printing

export const pdfPoster: Engine = {
  id: 'pdf-poster',
  outputsFiles: true,
  params: {
    input: inputPdf,
    paper: { type: 'enum', values: ['a4', 'letter', 'a3', 'legal', 'a5', 'tabloid'], description: 'The paper you will print on.', default: 'a4' },
    orientation: { type: 'enum', values: ['auto', 'portrait', 'landscape'], description: 'Sheet orientation; "auto" picks the one that needs fewer sheets.', default: 'auto' },
    scale: { type: 'number', description: 'Enlargement in percent: 100 prints at the page\'s own size, 200 at twice its width and height. Ignored when "across" is set.', default: 100 },
    across: { type: 'number', description: 'Make the poster exactly this many sheets wide (0 uses "scale").', default: 0 },
    overlap: { type: 'number', description: 'How much neighbouring sheets repeat, in millimetres, to glue or tape them together.', default: 10 },
    margin: { type: 'number', description: 'Blank border on each sheet, in millimetres, for printers that cannot print to the edge.', default: 8 },
    marks: { type: 'boolean', description: 'Draw thin cut lines at the edge of each tile and label each sheet with its row and column.', default: true },
    pages: { type: 'string', description: 'Pages to print as posters, 1-based; empty means every page.', default: '1' },
  },
  async run({ input, paper, orientation, scale, across, overlap, margin, marks, pages }) {
    const file = input as FileData;
    const mm = 72 / 25.4;
    if (!(overlap >= 0 && overlap <= 50)) throw new ToolError('"overlap" must be between 0 and 50 mm');
    if (!(margin >= 0 && margin <= 30)) throw new ToolError('"margin" must be between 0 and 30 mm');
    if (!Number.isInteger(across) || across < 0 || across > 20) throw new ToolError('"across" must be a whole number from 0 to 20');
    if (across === 0 && !(scale >= 10 && scale <= 2000)) throw new ToolError('"scale" must be between 10 and 2000 percent');
    const source = await loadPdf(file);
    const target = await newPdf();
    copyInfo(source, target);
    const font = target.embedStandardFont(StandardFonts.Helvetica);
    const [short, long] = PAPER[paper]!;
    const lap = overlap * mm;
    const edge = margin * mm;
    const posters: { page: number; columns: number; rows: number; sheets: number; widthMm: number; heightMm: number; scale: number }[] = [];
    for (const index of pageSet(pages, source.getPageCount())) {
      const { embedded, width, height, toDisplay } = await embedDisplayed(target, source.getPage(index));
      const plan = (sheetW: number, sheetH: number) => {
        const areaW = sheetW - 2 * edge;
        const areaH = sheetH - 2 * edge;
        if (areaW - lap < 36 || areaH - lap < 36) throw new ToolError('"margin" and "overlap" leave too little of each sheet; make them smaller');
        const s = across > 0 ? (across * areaW - (across - 1) * lap) / width : scale / 100;
        const w = width * s;
        const h = height * s;
        const tiles = (size: number, area: number) => (size <= area + 0.01 ? 1 : Math.ceil((size - lap) / (area - lap) - 1e-9));
        const columns = tiles(w, areaW);
        const rows = tiles(h, areaH);
        return { sheetW, sheetH, areaW, areaH, s, w, h, columns, rows };
      };
      const options = orientation === 'portrait' ? [plan(short, long)] : orientation === 'landscape' ? [plan(long, short)] : [plan(short, long), plan(long, short)];
      const best = options.reduce((a, b) => (b.columns * b.rows < a.columns * a.rows ? b : a));
      const { sheetW, sheetH, areaW, areaH, s, w, h, columns, rows } = best;
      if (columns * rows > 400) throw new ToolError(`Page ${index + 1} would need ${columns * rows} sheets; the limit is 400, so lower "scale" or "across"`);
      // The poster is centred over the whole grid of printable areas.
      const gridW = columns * areaW - (columns - 1) * lap;
      const gridH = rows * areaH - (rows - 1) * lap;
      const offsetX = (gridW - w) / 2;
      const offsetY = (gridH - h) / 2;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < columns; c++) {
          const sheet = target.addPage([sheetW, sheetH]);
          const name = xobjectName(sheet, embedded, 'Poster');
          // The tile's printable area starts at this point of the grid, measured from the grid's top-left.
          const left = c * (areaW - lap);
          const top = r * (areaH - lap);
          // Grid point (gx, gy from top) maps to sheet (edge + gx - left, sheetH - edge - (gy - top)).
          const place: Matrix = [s, 0, 0, s, edge - left + offsetX, sheetH - edge + top - (offsetY + h)];
          const matrix = multiply(toDisplay, place);
          const ops = [`q ${num(edge)} ${num(edge)} ${num(areaW)} ${num(areaH)} re W n`, `${cm(matrix)} /${name} Do`, 'Q'];
          if (marks) {
            ops.push(`q 0.5 g 0.5 G 0.3 w [3 3] 0 d ${num(edge)} ${num(edge)} ${num(areaW)} ${num(areaH)} re S Q`);
            if (lap > 0) {
              // Dotted lines where the next sheet's picture begins, to cut along when gluing.
              if (c < columns - 1) ops.push(`q 0.6 G 0.3 w [1 2] 0 d ${num(edge + areaW - lap)} ${num(edge)} m ${num(edge + areaW - lap)} ${num(edge + areaH)} l S Q`);
              if (r < rows - 1) ops.push(`q 0.6 G 0.3 w [1 2] 0 d ${num(edge)} ${num(edge + lap)} m ${num(edge + areaW)} ${num(edge + lap)} l S Q`);
            }
          }
          addContent(target, sheet, ops.join('\n'), 'over');
          if (marks && edge >= 8) {
            const label = `Page ${index + 1}  row ${r + 1} of ${rows}, column ${c + 1} of ${columns}`;
            sheet.drawText(label, { x: edge, y: Math.max(2, edge / 2 - 3), size: 6, font });
          }
        }
      }
      posters.push({ page: index + 1, columns, rows, sheets: columns * rows, widthMm: round2(w / mm), heightMm: round2(h / mm), scale: round2(s * 100) });
    }
    const note = posters.map((p) => `Page ${p.page}: ${p.columns} x ${p.rows} sheets (${p.sheets}), printed ${p.widthMm} x ${p.heightMm} mm at ${p.scale}%`).join('\n')
      + '\nPrint at 100% (actual size), not "fit to page".';
    return pdfResult(target, `${stem(file.name)}-poster.pdf`, { paper, posters }, note);
  },
};

// ---------------------------------------------------------------------------
// Inverted colours

export const pdfInvert: Engine = {
  id: 'pdf-invert',
  outputsFiles: true,
  params: {
    input: inputPdf,
    pages: { type: 'string', description: 'Pages to invert, 1-based, such as "1-3"; empty means every page.', default: '' },
  },
  async run({ input, pages }) {
    const file = input as FileData;
    const doc = await loadPdf(file);
    const indices = pageSet(pages, doc.getPageCount());
    // A white layer behind the page and a white layer in "Difference" blend mode over it: every colour c becomes 1 - c,
    // and the page stays vector, with selectable text.
    const blend = doc.context.register(doc.context.obj({ Type: 'ExtGState', BM: 'Difference', ca: 1, CA: 1 }));
    for (const index of indices) {
      const page = doc.getPage(index);
      const box = visibleBox(page);
      const rect = `${num(box.x)} ${num(box.y)} ${num(box.width)} ${num(box.height)} re f`;
      addContent(doc, page, `1 g ${rect}`, 'under');
      const name = page.node.newExtGState('Invert', blend).asString();
      addContent(doc, page, `/${name} gs 1 g ${rect}`, 'over');
    }
    return pdfResult(doc, `${stem(file.name)}-inverted.pdf`, { inverted: indices.map((i) => i + 1) },
      `Inverted the colours of ${plural(indices.length, 'page')}; text stays selectable. Readers draw the inversion with a blend mode, which some very old viewers ignore.`);
  },
};

