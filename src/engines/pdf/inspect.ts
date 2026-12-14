import { zlibSync } from 'fflate';
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFRawStream, PDFRef, PDFStream, PDFString, decodePDFRawStream } from 'pdf-lib';
import type { PDFDocument, PDFForm, PDFObject } from 'pdf-lib';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { PAPER, describeFile, dictOf, inputPdf, key, loadPdf, nameOf, normalRotation, numberOf, pageView, pdfFile, pdfResult, plural, resolve, round2, savePdf, stem, stringOf, walkDicts } from './util.ts';

// Tools that read a PDF's structure, and the few that rewrite it without touching page content.

// ---------------------------------------------------------------------------
// Version and document information

/** The version in the file header and the one in the catalog, which overrides the header when it is later. */
function versions(doc: PDFDocument, bytes: Uint8Array) {
  let head = '';
  for (let i = 0; i < Math.min(bytes.length, 1100); i++) head += String.fromCharCode(bytes[i]!);
  const header = /%PDF-(\d+\.\d+)/.exec(head)?.[1];
  const catalog = nameOf(doc, doc.catalog.get(key('Version')));
  const number = (v: string | undefined) => (v && /^\d+\.\d+$/.test(v) ? Number(v.split('.')[0]) * 100 + Number(v.split('.')[1]) : -1);
  const effective = number(catalog) > number(header) ? catalog : header;
  return { header, catalog, effective };
}

/**
 * Turn a PDF date string (D:YYYYMMDDHHmmSS+HH'mm') into ISO 8601; undefined when it does not follow the format.
 * Later parts may be left out, and the zone may be Z, Z00'00' (as macOS writes it), +HH'mm', +HH'mm, +HHmm or +HH.
 */
export function pdfDateToIso(raw: string): string | undefined {
  const match = /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?\s*(?:(Z)(?:\d{2}'?(?:\d{2})?'?)?|([+-])(\d{2})'?(\d{2})?'?)?$/.exec(raw.trim());
  if (!match) return undefined;
  const [, year, month = '01', day = '01', hour = '00', minute = '00', second = '00', zulu, sign, offsetHour, offsetMinute = '00'] = match;
  const zone = zulu ? 'Z' : sign ? `${sign}${offsetHour}:${offsetMinute}` : '';
  return `${year}-${month}-${day}T${hour}:${minute}:${second}${zone}`;
}

const INFO_LABELS: Record<string, string> = {
  Title: 'title', Author: 'author', Subject: 'subject', Keywords: 'keywords', Creator: 'creator', Producer: 'producer',
  CreationDate: 'creationDate', ModDate: 'modificationDate', Trapped: 'trapped',
};

/** The document information entries: the standard ones in the order of INFO_LABELS, then any others as stored. */
function readInfo(doc: PDFDocument): Record<string, string> {
  const info = resolve(doc, doc.context.trailerInfo.Info);
  const found: Record<string, string> = {};
  if (!(info instanceof PDFDict)) return found;
  for (const [name, value] of info.entries()) {
    const label = INFO_LABELS[name.decodeText()] ?? name.decodeText();
    const text = stringOf(doc, value) ?? nameOf(doc, value);
    if (text === undefined) continue;
    found[label] = /Date$/i.test(label) ? pdfDateToIso(text) ?? text : text;
  }
  const standard = Object.values(INFO_LABELS).filter((label) => label in found);
  return Object.fromEntries([...standard, ...Object.keys(found).filter((label) => !standard.includes(label))].map((label) => [label, found[label]!]));
}

export const pdfMetadata: Engine = {
  id: 'pdf-metadata',
  params: { input: inputPdf },
  async run({ input }) {
    const file = input as FileData;
    const doc = await loadPdf(file, { allowNoPages: true });
    const info = readInfo(doc);
    const version = versions(doc, file.bytes).effective;
    const xmp = resolve(doc, doc.catalog.get(key('Metadata')));
    const xmpBytes = xmp instanceof PDFStream ? xmp.getContentsSize() : 0;
    const language = stringOf(doc, doc.catalog.get(key('Lang')));
    const data = { file: file.name, bytes: file.bytes.length, pages: doc.getPageCount(), version, language, info, xmpMetadataBytes: xmpBytes };
    const lines = [
      `file: ${file.name}`, `size: ${file.bytes.length} bytes`, `pages: ${doc.getPageCount()}`, `version: ${version ?? 'unknown'}`,
      ...(language ? [`language: ${language}`] : []),
      ...Object.entries(info).map(([label, value]) => `${label}: ${value}`),
      ...(Object.keys(info).length === 0 ? ['(no document information entries)'] : []),
      `XMP metadata: ${xmpBytes ? `${xmpBytes} bytes` : 'none'}`,
    ];
    return { text: lines.join('\n'), data };
  },
};

const entries = (n: number, what: string): string => `${n} ${what} ${n === 1 ? 'entry' : 'entries'}`;

export const pdfStripMetadata: Engine = {
  id: 'pdf-strip-metadata',
  outputsFiles: true,
  params: { input: inputPdf },
  async run({ input }) {
    const file = input as FileData;
    const doc = await loadPdf(file);
    const removedInfo = Object.keys(readInfo(doc));
    const infoRef = doc.context.trailerInfo.Info;
    if (infoRef instanceof PDFRef) doc.context.delete(infoRef);
    doc.context.trailerInfo.Info = undefined;

    // XMP packets and private application data can hang off any object, not only the catalog.
    const doomed = new Set<PDFRef>();
    let xmp = 0;
    let pieceInfo = 0;
    walkDicts(doc, (dict) => {
      const metadata = dict.get(key('Metadata'));
      if (metadata) {
        if (metadata instanceof PDFRef) doomed.add(metadata);
        dict.delete(key('Metadata'));
        xmp++;
      }
      if (dict.has(key('PieceInfo'))) {
        dict.delete(key('PieceInfo'));
        pieceInfo++;
      }
    });
    for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
      if (nameOf(doc, dictOf(object)?.get(key('Type'))) === 'Metadata' && object instanceof PDFStream) doomed.add(ref);
    }
    for (const ref of doomed) doc.context.delete(ref);

    // Other things that can identify people, which this tool does not touch: say what stays.
    const authors = new Set<string>();
    // A field saved twice (as macOS Preview does) is counted once, by name.
    const filledNames = new Set<string>();
    let filledUnnamed = 0;
    walkDicts(doc, (dict) => {
      const subtype = nameOf(doc, dict.get(key('Subtype')));
      if (nameOf(doc, dict.get(key('Type'))) === 'Annot' || subtype) {
        const author = subtype && subtype !== 'Widget' && subtype !== 'Link' ? stringOf(doc, dict.get(key('T')))?.trim() : undefined;
        if (author) authors.add(author);
      }
      const value = resolve(doc, dict.get(key('V')));
      const field = dict.has(key('FT')) || dict.has(key('T')) || dict.has(key('Parent'));
      const text = value instanceof PDFName ? (value.decodeText() === 'Off' ? '' : value.decodeText()) : stringOf(doc, value) ?? '';
      if (!field || subtype === 'Text' || text.trim() === '') return;
      const name = stringOf(doc, dict.get(key('T')));
      if (name === undefined) filledUnnamed++;
      else filledNames.add(name);
    });
    const filled = filledNames.size + filledUnnamed;
    const attached = listAttachments(doc, { associated: true }).map((attachment) => attachment.name);
    const left = [
      ...(authors.size ? [`comments by ${[...authors].map((name) => `"${name}"`).join(', ')} (Remove PDF Comments, pdf-remove-annotations, takes them out)`] : []),
      ...(attached.length ? [`${plural(attached.length, 'attached file')} (${attached.join(', ')}; Sanitise PDF, pdf-sanitize, removes them)`] : []),
      ...(filled ? [`${plural(filled, 'filled-in form field')}, whose values are part of the document (Flatten PDF Form, pdf-flatten, fixes them into the page)`] : []),
    ];
    return pdfResult(doc, `${stem(file.name)}-clean.pdf`, { removedInfo, xmpStreamsRemoved: doomed.size, pieceInfoRemoved: pieceInfo, commentAuthors: [...authors], attachedFiles: attached, filledFormFields: filled },
      `Removed ${entries(removedInfo.length, 'document information')}${removedInfo.length ? ` (${removedInfo.join(', ')})` : ''}, ${plural(Math.max(xmp, doomed.size), 'XMP metadata stream')} and ${entries(pieceInfo, 'private application data')}${left.length ? `\nStill in the file, and not metadata: ${left.join('; ')}.` : ''}`);
  },
};

// ---------------------------------------------------------------------------
// Fonts, images, attachments

interface FontRow { name: string; type: string; encoding: string | undefined; embedded: boolean; subset: boolean; object: number | undefined }

function listFonts(doc: PDFDocument): FontRow[] {
  const embeddedIn = (descriptor: PDFObject | undefined): boolean => {
    const dict = dictOf(resolve(doc, descriptor));
    return !!dict && ['FontFile', 'FontFile2', 'FontFile3'].some((name) => dict.has(key(name)));
  };
  const rows: FontRow[] = [];
  walkDicts(doc, (dict, _owner, ref) => {
    if (nameOf(doc, dict.get(key('Type'))) !== 'Font') return;
    const type = nameOf(doc, dict.get(key('Subtype'))) ?? 'unknown';
    if (type === 'CIDFontType0' || type === 'CIDFontType2') return; // Reported through the Type0 font that uses it.
    let embedded = type === 'Type3' || embeddedIn(dict.get(key('FontDescriptor')));
    if (type === 'Type0') {
      const descendants = resolve(doc, dict.get(key('DescendantFonts')));
      const first = descendants instanceof PDFArray ? dictOf(resolve(doc, descendants.get(0))) : undefined;
      embedded = embeddedIn(first?.get(key('FontDescriptor')));
    }
    const base = nameOf(doc, dict.get(key('BaseFont'))) ?? nameOf(doc, dict.get(key('Name'))) ?? '(unnamed)';
    const subset = /^[A-Z]{6}\+/.test(base);
    const encodingObject = resolve(doc, dict.get(key('Encoding')));
    const encoding = encodingObject instanceof PDFName ? encodingObject.decodeText()
      : encodingObject instanceof PDFDict ? `custom${nameOf(doc, encodingObject.get(key('BaseEncoding'))) ? ` (${nameOf(doc, encodingObject.get(key('BaseEncoding')))})` : ''}`
      : undefined;
    rows.push({ name: subset ? base.slice(7) : base, type, encoding, embedded, subset, object: ref?.objectNumber });
  });
  return rows;
}

interface ImageRow {
  object: number; width: number; height: number; bitsPerComponent: number | undefined; colorSpace: string; components: number | undefined;
  filter: string; bytes: number; mask: boolean; softMask: boolean;
  /** True when the object only serves as another image's mask. */
  usedAsMask: boolean;
}

export function colorSpaceOf(doc: PDFDocument, object: PDFObject | undefined): { name: string; components: number | undefined } {
  const value = resolve(doc, object);
  if (value instanceof PDFName) {
    const name = value.decodeText();
    return { name, components: ({ DeviceGray: 1, CalGray: 1, G: 1, DeviceRGB: 3, CalRGB: 3, RGB: 3, DeviceCMYK: 4, CMYK: 4, Lab: 3 } as Record<string, number>)[name] };
  }
  if (value instanceof PDFArray && value.size() > 0) {
    const family = nameOf(doc, value.get(0)) ?? 'unknown';
    if (family === 'ICCBased') {
      const n = numberOf(doc, dictOf(resolve(doc, value.get(1)))?.get(key('N')));
      return { name: `ICCBased (${n ?? '?'} components)`, components: n };
    }
    if (family === 'Indexed' || family === 'I') return { name: `Indexed (${colorSpaceOf(doc, value.get(1)).name})`, components: 1 };
    if (family === 'Separation') return { name: `Separation (${nameOf(doc, value.get(1)) ?? '?'})`, components: 1 };
    if (family === 'DeviceN') {
      const names = resolve(doc, value.get(1));
      return { name: 'DeviceN', components: names instanceof PDFArray ? names.size() : undefined };
    }
    return { name: family, components: ({ CalGray: 1, CalRGB: 3, Lab: 3, Pattern: undefined } as Record<string, number | undefined>)[family] };
  }
  return { name: 'none', components: undefined };
}

export const filtersOf = (doc: PDFDocument, dict: PDFDict): string[] => {
  const filter = resolve(doc, dict.get(key('Filter')));
  if (filter instanceof PDFName) return [filter.decodeText()];
  if (filter instanceof PDFArray) return Array.from({ length: filter.size() }, (_, i) => nameOf(doc, filter.get(i)) ?? '?');
  return [];
};

const isImage = (doc: PDFDocument, object: PDFObject): object is PDFStream =>
  object instanceof PDFStream && nameOf(doc, object.dict.get(key('Subtype'))) === 'Image';

function listImages(doc: PDFDocument): { row: ImageRow; ref: PDFRef; stream: PDFStream }[] {
  const out: { row: ImageRow; ref: PDFRef; stream: PDFStream }[] = [];
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    if (!isImage(doc, object)) continue;
    const dict = object.dict;
    const mask = resolve(doc, dict.get(key('ImageMask')))?.toString() === 'true';
    const space = mask ? { name: 'stencil mask', components: 1 } : colorSpaceOf(doc, dict.get(key('ColorSpace')));
    out.push({
      ref, stream: object,
      row: {
        object: ref.objectNumber,
        width: numberOf(doc, dict.get(key('Width'))) ?? 0,
        height: numberOf(doc, dict.get(key('Height'))) ?? 0,
        bitsPerComponent: mask ? 1 : numberOf(doc, dict.get(key('BitsPerComponent'))),
        colorSpace: space.name, components: space.components,
        filter: filtersOf(doc, dict).join('+') || 'none',
        bytes: object.getContentsSize(),
        mask, softMask: dict.has(key('SMask')), usedAsMask: false,
      },
    });
  }
  const masks = new Set<PDFRef>();
  for (const { stream } of out) {
    for (const name of ['SMask', 'Mask']) {
      const ref = stream.dict.get(key(name));
      if (ref instanceof PDFRef) masks.add(ref);
    }
  }
  for (const entry of out) entry.row.usedAsMask = masks.has(entry.ref);
  return out;
}

interface Attachment { name: string; description: string | undefined; type: string | undefined; stream: PDFStream | undefined }

/** Files attached to the document (its EmbeddedFiles name tree, and its /AF list when `associated` is set) or to a page as an annotation, each once. */
export function listAttachments(doc: PDFDocument, { associated = false } = {}): Attachment[] {
  const found: Attachment[] = [];
  const seen = new Set<PDFObject>();
  const addSpec = (object: PDFObject | undefined, fallback: string): void => {
    const spec = resolve(doc, object);
    if (!(spec instanceof PDFDict) || seen.has(spec)) return;
    const files = resolve(doc, spec.get(key('EF')));
    if (!(files instanceof PDFDict)) return;
    seen.add(spec);
    const stream = resolve(doc, files.get(key('UF')) ?? files.get(key('F')));
    const name = stringOf(doc, spec.get(key('UF'))) ?? stringOf(doc, spec.get(key('F'))) ?? fallback;
    found.push({
      name, description: stringOf(doc, spec.get(key('Desc'))),
      type: stream instanceof PDFStream ? nameOf(doc, stream.dict.get(key('Subtype'))) : undefined,
      stream: stream instanceof PDFStream ? stream : undefined,
    });
  };
  const walkTree = (object: PDFObject | undefined, depth: number): void => {
    const node = resolve(doc, object);
    if (!(node instanceof PDFDict) || depth > 32) return;
    const names = resolve(doc, node.get(key('Names')));
    if (names instanceof PDFArray) {
      for (let i = 0; i + 1 < names.size(); i += 2) addSpec(names.get(i + 1), stringOf(doc, names.get(i)) ?? `attachment-${found.length + 1}`);
    }
    const kids = resolve(doc, node.get(key('Kids')));
    if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) walkTree(kids.get(i), depth + 1);
  };
  const nameTrees = resolve(doc, doc.catalog.get(key('Names')));
  if (nameTrees instanceof PDFDict) walkTree(nameTrees.get(key('EmbeddedFiles')), 0);
  const af = resolve(doc, doc.catalog.get(key('AF')));
  if (associated && af instanceof PDFArray) for (let i = 0; i < af.size(); i++) addSpec(af.get(i), `attachment-${found.length + 1}`);
  // Files attached to a page as an annotation rather than to the document.
  walkDicts(doc, (dict) => {
    if (nameOf(doc, dict.get(key('Subtype'))) === 'FileAttachment') addSpec(dict.get(key('FS')), `attachment-${found.length + 1}`);
  });
  return found;
}

// ---------------------------------------------------------------------------
// Report views

const NAMED_SIZES: [string, number, number][] = [
  ['A3', ...PAPER.a3!], ['A4', ...PAPER.a4!], ['A5', ...PAPER.a5!], ['Letter', ...PAPER.letter!], ['Legal', ...PAPER.legal!], ['Tabloid', ...PAPER.tabloid!],
];

function pageRows(doc: PDFDocument) {
  return doc.getPages().map((page, i) => {
    const view = pageView(page);
    const short = Math.min(view.width, view.height);
    const long = Math.max(view.width, view.height);
    // A named size matches when both sides are within 1 pt (0.35 mm).
    const named = NAMED_SIZES.find(([, w, h]) => Math.abs(short - w) <= 1 && Math.abs(long - h) <= 1)?.[0];
    return {
      page: i + 1,
      width: round2(view.width), height: round2(view.height),
      widthMm: Math.round((view.width / 72) * 254) / 10, heightMm: Math.round((view.height / 72) * 254) / 10,
      widthIn: round2(view.width / 72), heightIn: round2(view.height / 72),
      rotation: normalRotation(page),
      orientation: view.width === view.height ? 'square' : view.width > view.height ? 'landscape' : 'portrait',
      size: named,
    };
  });
}

const VIEWS = ['overview', 'count', 'version', 'pages', 'fonts', 'images'] as const;

export const pdfReport: Engine = {
  id: 'pdf-report',
  params: {
    input: inputPdf,
    view: { type: 'enum', values: VIEWS, description: 'Which report to produce.', default: 'overview' },
  },
  async run({ input, view }) {
    const file = input as FileData;
    const doc = await loadPdf(file, { allowNoPages: true });
    const count = doc.getPageCount();

    if (view === 'count') return { text: String(count), data: { file: file.name, pages: count } };

    if (view === 'version') {
      const v = versions(doc, file.bytes);
      const lines = [`PDF ${v.effective ?? 'unknown'}`, `header: ${v.header ?? 'missing'}`, `catalog /Version: ${v.catalog ?? 'not set'}`];
      return { text: lines.join('\n'), data: { file: file.name, version: v.effective, headerVersion: v.header, catalogVersion: v.catalog } };
    }

    if (view === 'pages') {
      const rows = pageRows(doc);
      const groups = new Map<string, number[]>();
      for (const row of rows) {
        const label = `${row.width} x ${row.height} pt (${row.widthMm} x ${row.heightMm} mm, ${row.widthIn} x ${row.heightIn} in), ${row.orientation}${row.size ? `, ${row.size}` : ''}${row.rotation ? `, rotated ${row.rotation}` : ''}`;
        groups.set(label, [...(groups.get(label) ?? []), row.page]);
      }
      const lines = [...groups].map(([label, pages]) => `${pages.length === count ? 'all pages' : `page ${compress(pages)}`}: ${label}`);
      return { text: [`${plural(count, 'page')}, sizes as displayed`, ...lines].join('\n'), data: { file: file.name, pages: rows } };
    }

    if (view === 'fonts') {
      const fonts = listFonts(doc);
      // Separate font objects that read the same (a form's default font beside the page's, say) share one line.
      const groups = new Map<string, { count: number; objects: number[] }>();
      for (const f of fonts) {
        const line = `${f.name}: ${f.type}${f.encoding ? `, ${f.encoding}` : ''}, ${f.embedded ? (f.subset ? 'embedded subset' : 'embedded') : 'not embedded'}`;
        const group = groups.get(line) ?? { count: 0, objects: [] };
        group.count++;
        if (f.object !== undefined) group.objects.push(f.object);
        groups.set(line, group);
      }
      const lines = [...groups].map(([line, { count, objects }]) =>
        count > 1 ? `${line} (${count} font objects${objects.length === count ? `: ${objects.join(', ')}` : ''})` : line);
      const head = groups.size < fonts.length ? `${plural(groups.size, 'font')} (${fonts.length} font objects)` : plural(fonts.length, 'font');
      return { text: fonts.length ? [head, ...lines].join('\n') : 'No fonts', data: { file: file.name, fonts } };
    }

    if (view === 'images') {
      const images = listImages(doc).map((entry) => entry.row);
      const lines = images.map((m) => `object ${m.object}: ${m.width} x ${m.height} px, ${m.colorSpace}, ${m.bitsPerComponent ?? '?'} bits per component, ${m.filter}, ${m.bytes} bytes${m.softMask ? ', has soft mask' : ''}${m.usedAsMask ? ', used as a mask' : ''}`);
      const spaces: Record<string, number> = {};
      const pictures = images.filter((m) => !m.usedAsMask);
      for (const m of pictures) spaces[m.colorSpace] = (spaces[m.colorSpace] ?? 0) + 1;
      const summary = Object.entries(spaces).map(([name, n]) => `${name}: ${n}`).join(', ');
      return {
        text: images.length ? [`${plural(pictures.length, 'image')} (${summary})${images.length > pictures.length ? `, plus ${plural(images.length - pictures.length, 'mask')}` : ''}; inline images inside page content are not listed`, ...lines].join('\n') : 'No image objects',
        data: { file: file.name, images, colorSpaces: spaces },
      };
    }

    const v = versions(doc, file.bytes);
    const objects = doc.context.enumerateIndirectObjects();
    const fonts = listFonts(doc);
    const images = listImages(doc).filter((entry) => !entry.row.usedAsMask);
    const attachments = listAttachments(doc);
    const catalog = doc.catalog;
    const acroForm = resolve(doc, catalog.get(key('AcroForm')));
    let formFields = 0;
    if (acroForm instanceof PDFDict) {
      try { formFields = doc.getForm().getFields().length; } catch { formFields = 0; }
    }
    const markInfo = resolve(doc, catalog.get(key('MarkInfo')));
    const names = resolve(doc, catalog.get(key('Names')));
    let annotations = 0;
    for (const page of doc.getPages()) annotations += page.node.Annots()?.size() ?? 0;
    const sizes = new Set(pageRows(doc).map((row) => `${row.width} x ${row.height}`));
    const data = {
      file: file.name, bytes: file.bytes.length, version: v.effective, pages: count,
      pageSizes: [...sizes],
      objects: objects.length,
      streams: objects.filter(([, object]) => object instanceof PDFStream).length,
      fonts: fonts.length, images: images.length, attachments: attachments.length,
      annotations, formFields,
      outline: catalog.has(key('Outlines')),
      tagged: markInfo instanceof PDFDict && resolve(doc, markInfo.get(key('Marked')))?.toString() === 'true',
      pageLabels: catalog.has(key('PageLabels')),
      javascript: (names instanceof PDFDict && names.has(key('JavaScript'))) || nameOf(doc, dictOf(resolve(doc, catalog.get(key('OpenAction'))))?.get(key('S'))) === 'JavaScript',
      xmpMetadata: catalog.has(key('Metadata')),
    };
    const yes = (flag: boolean) => (flag ? 'yes' : 'no');
    const lines = [
      `file: ${data.file}`, `size: ${data.bytes} bytes`, `version: ${data.version ?? 'unknown'}`, `pages: ${count}`,
      `page sizes (pt): ${data.pageSizes.join('; ')}`,
      `objects: ${data.objects} (${data.streams} streams)`,
      `fonts: ${data.fonts}`, `images: ${data.images}`, `attachments: ${data.attachments}`,
      `annotations: ${data.annotations}`, `form fields: ${data.formFields}`,
      `outline (bookmarks): ${yes(data.outline)}`, `tagged: ${yes(data.tagged)}`, `page labels: ${yes(data.pageLabels)}`,
      `JavaScript: ${yes(data.javascript)}`, `XMP metadata: ${yes(data.xmpMetadata)}`,
    ];
    return { text: lines.join('\n'), data };
  },
};

function compress(pages: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    const start = pages[i]!;
    let end = start;
    while (pages[i + 1] === end + 1) end = pages[++i]!;
    parts.push(start === end ? `${start}` : `${start}-${end}`);
  }
  return parts.join(',');
}

// ---------------------------------------------------------------------------
// Size breakdown

export const pdfSize: Engine = {
  id: 'pdf-size',
  params: { input: inputPdf },
  async run({ input }) {
    const file = input as FileData;
    const doc = await loadPdf(file, { allowNoPages: true });
    const fontFiles = new Set<PDFRef>();
    const contents = new Set<PDFRef>();
    walkDicts(doc, (dict) => {
      for (const name of ['FontFile', 'FontFile2', 'FontFile3']) {
        const ref = dict.get(key(name));
        if (ref instanceof PDFRef) fontFiles.add(ref);
      }
      // A Type 3 font draws its glyphs with content streams of its own (CharProcs): font data too.
      const charProcs = nameOf(doc, dict.get(key('Subtype'))) === 'Type3' ? dictOf(resolve(doc, dict.get(key('CharProcs')))) : undefined;
      for (const value of charProcs?.values() ?? []) if (value instanceof PDFRef) fontFiles.add(value);
    });
    for (const page of doc.getPages()) {
      const raw = page.node.get(key('Contents'));
      if (raw instanceof PDFRef) contents.add(raw);
      const list = resolve(doc, raw);
      if (list instanceof PDFArray) for (let i = 0; i < list.size(); i++) { const item = list.get(i); if (item instanceof PDFRef) contents.add(item); }
    }
    const order = ['images', 'fonts', 'page content', 'attachments', 'metadata', 'other streams'] as const;
    const totals: Record<string, { bytes: number; count: number }> = Object.fromEntries(order.map((name) => [name, { bytes: 0, count: 0 }]));
    const largest: { object: number; kind: string; bytes: number }[] = [];
    for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
      if (!(object instanceof PDFStream)) continue;
      const type = nameOf(doc, object.dict.get(key('Type')));
      const subtype = nameOf(doc, object.dict.get(key('Subtype')));
      const kind = subtype === 'Image' ? 'images'
        : fontFiles.has(ref) ? 'fonts'
        : contents.has(ref) || subtype === 'Form' ? 'page content'
        : type === 'EmbeddedFile' ? 'attachments'
        : type === 'Metadata' ? 'metadata'
        : 'other streams';
      const bytes = object.getContentsSize();
      totals[kind]!.bytes += bytes;
      totals[kind]!.count++;
      largest.push({ object: ref.objectNumber, kind, bytes });
    }
    largest.sort((a, b) => b.bytes - a.bytes || a.object - b.object);
    const streamBytes = order.reduce((sum, name) => sum + totals[name]!.bytes, 0);
    const total = file.bytes.length;
    const rest = total - streamBytes;
    const percent = (bytes: number) => `${(Math.round((bytes / total) * 1000) / 10).toFixed(1)}%`;
    const rows = [...order.map((name) => ({ kind: name as string, ...totals[name]! })), { kind: 'everything else (object dictionaries, cross-reference data, unused space)', bytes: rest, count: undefined }];
    const lines = [
      `${file.name}: ${total} bytes, ${plural(doc.getPageCount(), 'page')}`,
      'Stream data as stored (compressed), by kind:',
      ...rows.map((row) => `  ${row.kind}: ${row.bytes} bytes (${percent(row.bytes)})${row.count === undefined ? '' : `, ${plural(row.count, 'stream')}`}`),
      ...(largest.length ? ['Largest streams:', ...largest.slice(0, 5).map((s) => `  object ${s.object} (${s.kind}): ${s.bytes} bytes`)] : []),
    ];
    return { text: lines.join('\n'), data: { file: file.name, bytes: total, pages: doc.getPageCount(), breakdown: rows, largest: largest.slice(0, 5) } };
  },
};

// ---------------------------------------------------------------------------
// Attachments

function decodeStream(stream: PDFStream): Uint8Array {
  if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode();
  return stream.getContents();
}

const safeName = (name: string, fallback: string): string => {
  const base = name.replace(/^.*[\\/]/, '').replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim();
  return base === '' || base === '.' || base === '..' ? fallback : base;
};

export const pdfAttachments: Engine = {
  id: 'pdf-attachments',
  outputsFiles: true,
  params: { input: inputPdf },
  async run({ input }) {
    const file = input as FileData;
    const doc = await loadPdf(file, { allowNoPages: true });
    const attachments = listAttachments(doc);
    const files: FileData[] = [];
    const rows: { name: string; bytes: number | undefined; type: string | undefined; description: string | undefined; extracted: boolean }[] = [];
    attachments.forEach((attachment, i) => {
      let bytes: Uint8Array | undefined;
      try {
        bytes = attachment.stream ? decodeStream(attachment.stream) : undefined;
      } catch {
        bytes = undefined;
      }
      const name = safeName(attachment.name, `attachment-${i + 1}`);
      if (bytes) files.push({ name, type: attachment.type && attachment.type.includes('/') ? attachment.type : 'application/octet-stream', bytes });
      rows.push({ name, bytes: bytes?.length, type: attachment.type, description: attachment.description, extracted: !!bytes });
    });
    const text = rows.length === 0 ? `${file.name} has no attachments`
      : [`${plural(rows.length, 'attachment')}`, ...rows.map((r) => `${r.name}: ${r.extracted ? `${r.bytes} bytes` : 'could not be decoded (unsupported stream filter or missing data)'}${r.description ? `, ${r.description}` : ''}`)].join('\n');
    return { text, data: { file: file.name, attachments: rows }, files };
  },
};

// ---------------------------------------------------------------------------
// Image extraction

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < 8 + data.length; i++) crc = CRC_TABLE[(crc ^ out[i]!) & 0xff]! ^ (crc >>> 8);
  view.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0);
  return out;
}

interface PngSpec { width: number; height: number; bitDepth: number; colorType: 0 | 2 | 3 | 4 | 6; rows: Uint8Array; rowBytes: number; palette?: Uint8Array; icc?: Uint8Array }

/** Write a PNG from unfiltered sample rows (already packed as PNG expects them). */
function encodePng(spec: PngSpec): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, spec.width);
  view.setUint32(4, spec.height);
  header[8] = spec.bitDepth;
  header[9] = spec.colorType;
  const raw = new Uint8Array((spec.rowBytes + 1) * spec.height);
  for (let y = 0; y < spec.height; y++) raw.set(spec.rows.subarray(y * spec.rowBytes, (y + 1) * spec.rowBytes), y * (spec.rowBytes + 1) + 1);
  const chunks = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), pngChunk('IHDR', header)];
  if (spec.icc) {
    const packed = zlibSync(spec.icc);
    const body = new Uint8Array(5 + packed.length);
    body.set([0x49, 0x43, 0x43, 0, 0]); // Profile name "ICC", terminator, compression method 0.
    body.set(packed, 5);
    chunks.push(pngChunk('iCCP', body));
  }
  if (spec.palette) chunks.push(pngChunk('PLTE', spec.palette));
  chunks.push(pngChunk('IDAT', zlibSync(raw)), pngChunk('IEND', new Uint8Array(0)));
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
  return out;
}

/** Undo the PNG row filters that a Flate or LZW stream with /Predictor 10-15 carries. */
export function unpredict(data: Uint8Array, rowBytes: number, bytesPerPixel: number, height: number): Uint8Array | undefined {
  if (data.length < (rowBytes + 1) * height) return undefined;
  const out = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const filter = data[y * (rowBytes + 1)]!;
    const row = y * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const value = data[y * (rowBytes + 1) + 1 + x]!;
      const left = x >= bytesPerPixel ? out[row + x - bytesPerPixel]! : 0;
      const up = y > 0 ? out[row - rowBytes + x]! : 0;
      const upLeft = y > 0 && x >= bytesPerPixel ? out[row - rowBytes + x - bytesPerPixel]! : 0;
      let predicted = 0;
      if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft);
        predicted = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      } else if (filter !== 0) return undefined;
      out[row + x] = (value + predicted) & 0xff;
    }
  }
  return out;
}

/** Decoded, unpredicted sample rows of an image stream, or the reason they cannot be produced. */
function sampleRows(doc: PDFDocument, stream: PDFStream, rowBytes: number, bytesPerPixel: number, height: number): Uint8Array | string {
  let data: Uint8Array;
  try {
    data = decodeStream(stream);
  } catch {
    return `stream filter ${filtersOf(doc, stream.dict).join('+')} is not supported`;
  }
  let parms = resolve(doc, stream.dict.get(key('DecodeParms')));
  if (parms instanceof PDFArray) parms = parms.size() > 0 ? resolve(doc, parms.get(parms.size() - 1)) : undefined;
  const predictor = parms instanceof PDFDict ? numberOf(doc, parms.get(key('Predictor'))) ?? 1 : 1;
  if (predictor >= 10) {
    const rows = unpredict(data, rowBytes, bytesPerPixel, height);
    return rows ?? 'predictor data is damaged';
  }
  if (predictor !== 1) return `predictor ${predictor} is not supported`;
  return data.length >= rowBytes * height ? data.subarray(0, rowBytes * height) : 'image data is shorter than its dimensions require';
}

export function isDefaultDecode(doc: PDFDocument, dict: PDFDict, components: number, indexed: boolean, bits: number): boolean {
  const decode = resolve(doc, dict.get(key('Decode')));
  if (!(decode instanceof PDFArray)) return true;
  for (let i = 0; i < components; i++) {
    const low = numberOf(doc, decode.get(2 * i));
    const high = numberOf(doc, decode.get(2 * i + 1));
    if (low !== 0 || high !== (indexed ? 2 ** bits - 1 : 1)) return false;
  }
  return true;
}

function extractImage(doc: PDFDocument, stream: PDFStream): { bytes: Uint8Array; extension: string; type: string; alpha?: string } | string {
  const dict = stream.dict;
  const filters = filtersOf(doc, dict);
  if (filters.length === 1 && (filters[0] === 'DCTDecode' || filters[0] === 'DCT')) return { bytes: stream.getContents(), extension: 'jpg', type: 'image/jpeg' };
  if (filters.length === 1 && filters[0] === 'JPXDecode') return { bytes: stream.getContents(), extension: 'jp2', type: 'image/jp2' };
  if (resolve(doc, dict.get(key('ImageMask')))?.toString() === 'true') return 'stencil masks carry no colour of their own';

  const width = numberOf(doc, dict.get(key('Width'))) ?? 0;
  const height = numberOf(doc, dict.get(key('Height'))) ?? 0;
  const bits = numberOf(doc, dict.get(key('BitsPerComponent'))) ?? 0;
  if (!(width > 0 && height > 0)) return 'image has no size';

  const space = resolve(doc, dict.get(key('ColorSpace')));
  const base = (object: PDFObject | undefined): { components: number; icc?: Uint8Array } | undefined => {
    const value = resolve(doc, object);
    const name = value instanceof PDFName ? value.decodeText() : undefined;
    if (name === 'DeviceGray' || name === 'G') return { components: 1 };
    if (name === 'DeviceRGB' || name === 'RGB') return { components: 3 };
    if (value instanceof PDFArray && nameOf(doc, value.get(0)) === 'ICCBased') {
      const profile = resolve(doc, value.get(1));
      const n = profile instanceof PDFStream ? numberOf(doc, profile.dict.get(key('N'))) : undefined;
      if (profile instanceof PDFStream && (n === 1 || n === 3)) {
        try { return { components: n, icc: decodeStream(profile) }; } catch { return undefined; }
      }
    }
    return undefined;
  };

  // Indexed colour: a palette of RGB entries.
  if (space instanceof PDFArray && ['Indexed', 'I'].includes(nameOf(doc, space.get(0)) ?? '')) {
    const inner = base(space.get(1));
    if (!inner || inner.components !== 3) return `colour space ${colorSpaceOf(doc, space).name} cannot be written as PNG`;
    if (![1, 2, 4, 8].includes(bits)) return `${bits} bits per component is not valid for an indexed image`;
    if (!isDefaultDecode(doc, dict, 1, true, bits)) return 'a non-default /Decode array is not supported';
    const lookup = resolve(doc, space.get(3));
    let palette: Uint8Array;
    try {
      palette = lookup instanceof PDFStream ? decodeStream(lookup) : lookup instanceof PDFString || lookup instanceof PDFHexString ? lookup.asBytes() : new Uint8Array(0);
    } catch {
      return 'palette could not be decoded';
    }
    const entries = Math.min(Math.floor(palette.length / 3), 2 ** bits);
    if (entries === 0) return 'palette is empty';
    const rowBytes = Math.ceil((width * bits) / 8);
    const rows = sampleRows(doc, stream, rowBytes, 1, height);
    if (typeof rows === 'string') return rows;
    // PNG rejects pixels that point past the palette, so pad it to the full range of the bit depth.
    const full = new Uint8Array(2 ** bits * 3);
    full.set(palette.subarray(0, entries * 3));
    return { bytes: encodePng({ width, height, bitDepth: bits, colorType: 3, rows, rowBytes, palette: full, icc: inner.icc }), extension: 'png', type: 'image/png' };
  }

  const direct = base(space);
  if (!direct) return `colour space ${colorSpaceOf(doc, space).name} cannot be written as PNG`;
  const { components, icc } = direct;
  if (!(components === 1 ? [1, 2, 4, 8, 16] : [8, 16]).includes(bits)) return `${bits} bits per component cannot be written as PNG`;
  if (!isDefaultDecode(doc, dict, components, false, bits)) return 'a non-default /Decode array is not supported';
  const rowBytes = Math.ceil((width * components * bits) / 8);
  const rows = sampleRows(doc, stream, rowBytes, Math.max(1, (components * bits) / 8), height);
  if (typeof rows === 'string') return rows;

  // Fold an 8-bit soft mask of the same size into an alpha channel.
  const mask = resolve(doc, dict.get(key('SMask')));
  if (mask instanceof PDFStream) {
    const sameSize = numberOf(doc, mask.dict.get(key('Width'))) === width && numberOf(doc, mask.dict.get(key('Height'))) === height;
    const plain = numberOf(doc, mask.dict.get(key('BitsPerComponent'))) === 8 && !mask.dict.has(key('Matte')) && isDefaultDecode(doc, mask.dict, 1, false, 8)
      && !['DCTDecode', 'JPXDecode'].some((f) => filtersOf(doc, mask.dict).includes(f));
    const alpha = sameSize && plain && bits === 8 ? sampleRows(doc, mask, width, 1, height) : 'unsupported';
    if (typeof alpha === 'string') return { bytes: encodePng({ width, height, bitDepth: bits, colorType: components === 1 ? 0 : 2, rows, rowBytes, icc }), extension: 'png', type: 'image/png', alpha: 'soft mask not applied' };
    const merged = new Uint8Array(width * height * (components + 1));
    for (let i = 0, o = 0; i < width * height; i++) {
      for (let c = 0; c < components; c++) merged[o++] = rows[i * components + c]!;
      merged[o++] = alpha[i]!;
    }
    return { bytes: encodePng({ width, height, bitDepth: 8, colorType: components === 1 ? 4 : 6, rows: merged, rowBytes: width * (components + 1), icc }), extension: 'png', type: 'image/png', alpha: 'soft mask applied' };
  }
  return { bytes: encodePng({ width, height, bitDepth: bits, colorType: components === 1 ? 0 : 2, rows, rowBytes, icc }), extension: 'png', type: 'image/png' };
}

export const pdfImages: Engine = {
  id: 'pdf-images',
  outputsFiles: true,
  params: { input: inputPdf },
  async run({ input }) {
    const file = input as FileData;
    const doc = await loadPdf(file, { allowNoPages: true });
    const images = listImages(doc);
    const files: FileData[] = [];
    const rows: Record<string, unknown>[] = [];
    const lines: string[] = [];
    let n = 0;
    for (const { stream, row } of images) {
      if (row.usedAsMask) continue; // A mask is not a picture in its own right.
      n++;
      const result = extractImage(doc, stream);
      if (typeof result === 'string') {
        rows.push({ object: row.object, width: row.width, height: row.height, extracted: false, reason: result });
        lines.push(`object ${row.object} (${row.width} x ${row.height} px): not extracted, ${result}`);
        continue;
      }
      const out: FileData = { name: `${stem(file.name)}-image-${String(n).padStart(3, '0')}.${result.extension}`, type: result.type, bytes: result.bytes };
      files.push(out);
      rows.push({ object: row.object, width: row.width, height: row.height, extracted: true, file: out.name, bytes: out.bytes.length, ...(result.alpha ? { alpha: result.alpha } : {}) });
      lines.push(`${out.name}: ${row.width} x ${row.height} px, ${out.bytes.length} bytes${result.alpha ? `, ${result.alpha}` : ''}`);
    }
    const text = n === 0 ? `${file.name} has no image objects` : [`Extracted ${files.length} of ${plural(n, 'image')}`, ...lines].join('\n');
    return { text, data: { file: file.name, images: rows }, files };
  },
};

// ---------------------------------------------------------------------------
// Flatten and re-save

/**
 * Make a form's field list match what is on the pages, so pdf-lib can flatten it. macOS Preview and PDFKit
 * write new widgets (each its own field) onto the pages when they save a form, and leave the old field objects
 * in /AcroForm /Fields, on no page. Widgets on no page are deleted, a field left with none is removed from the
 * form, and a field drawn on a page but missing from the list is added to it. Returns the names of both kinds.
 */
export function matchFormToPages(doc: PDFDocument, form: PDFForm): { dropped: string[]; added: string[] } {
  const pageRefs = new Set(doc.getPages().map((page) => page.ref));
  const onPage = new Set<PDFRef>();
  const widgetsOnPages: PDFRef[] = [];
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i++) {
      const ref = annots!.get(i);
      if (!(ref instanceof PDFRef)) continue;
      onPage.add(ref);
      const annot = doc.context.lookup(ref);
      if (annot instanceof PDFDict && annot.lookup(key('Subtype')) === key('Widget')) widgetsOnPages.push(ref);
    }
  }
  const dropped: string[] = [];
  for (const field of form.getFields()) {
    const kids = field.acroField.Kids();
    const stray = field.acroField.getWidgets().map((widget) => ({ widget, ref: doc.context.getObjectRef(widget.dict) }))
      .filter(({ widget, ref }) => !(ref && onPage.has(ref)) && !pageRefs.has(widget.P() as PDFRef));
    if (stray.length === 0) continue;
    if (stray.length < field.acroField.getWidgets().length && kids) {
      for (const { ref } of stray) {
        const at = ref ? kids.indexOf(ref) : undefined;
        if (at !== undefined && at >= 0) kids.remove(at);
        if (ref) doc.context.delete(ref);
      }
      continue;
    }
    dropped.push(field.getName());
    form.acroForm.removeField(field.acroField);
    for (const { ref } of stray) if (ref) doc.context.delete(ref);
    doc.context.delete(field.ref);
  }
  // Fields reachable from the list, then the top of each widget's field tree that is not among them.
  const listed = new Set(form.acroForm.getAllFields().map(([, ref]) => ref));
  const added: string[] = [];
  for (const ref of widgetsOnPages) {
    let top = ref;
    let dict = doc.context.lookup(ref, PDFDict);
    let type = dict.lookup(key('FT'));
    for (let depth = 0; depth < 32 && !listed.has(top); depth++) {
      const parent = dict.get(key('Parent'));
      if (!(parent instanceof PDFRef)) break;
      const next = doc.context.lookup(parent);
      if (!(next instanceof PDFDict)) break;
      top = parent;
      dict = next;
      type ??= dict.lookup(key('FT'));
    }
    if (listed.has(top) || !(type instanceof PDFName)) continue;
    form.acroForm.normalizedEntries().Fields.push(top);
    listed.add(top);
    added.push(stringOf(doc, dict.get(key('T'))) ?? '(unnamed)');
  }
  return { dropped, added };
}

/**
 * pdf-lib draws a check box's state appearance only when /AP /N is a dictionary written in place; when /N refers
 * to that dictionary (as Preview writes it) it draws the dictionary itself, which readers reject. Put it in place.
 */
function inlineStateAppearances(form: PDFForm): void {
  for (const field of form.getFields()) {
    for (const widget of field.acroField.getWidgets()) {
      const ap = widget.AP();
      for (const state of ['N', 'R', 'D']) {
        const entry = ap?.get(key(state));
        if (entry instanceof PDFRef && widget.dict.context.lookup(entry) instanceof PDFDict) ap!.set(key(state), widget.dict.context.lookup(entry, PDFDict).clone());
      }
    }
  }
}

export const pdfFlatten: Engine = {
  id: 'pdf-flatten',
  outputsFiles: true,
  params: { input: inputPdf },
  async run({ input }) {
    const file = input as FileData;
    const doc = await loadPdf(file);
    if (!doc.catalog.has(key('AcroForm'))) throw new ToolError(`${file.name} has no form, so there is nothing to flatten`);
    let fields: string[];
    let dropped: string[];
    try {
      const form = doc.getForm();
      ({ dropped } = matchFormToPages(doc, form));
      inlineStateAppearances(form);
      fields = form.getFields().map((field) => field.getName());
      if (fields.length === 0) throw new ToolError(`${file.name} has a form with no fields, so there is nothing to flatten`);
      form.flatten();
      // pdf-lib deletes a field's widget objects but, for widgets that are separate from their field, removes
      // the appearance stream's reference from /Annots instead of the widget's, leaving references to deleted
      // objects that other readers report as a broken cross-reference table. Drop those references.
      for (const page of doc.getPages()) {
        const annots = page.node.Annots();
        if (!annots) continue;
        for (let i = annots.size() - 1; i >= 0; i--) {
          const item = annots.get(i);
          if (item instanceof PDFRef && doc.context.lookup(item) === undefined) annots.remove(i);
        }
        if (annots.size() === 0) page.node.delete(key('Annots'));
      }
    } catch (error) {
      if (error instanceof ToolError) throw error;
      throw new ToolError(`The form in ${file.name} could not be flattened: ${(error as Error).message}`);
    }
    const out = pdfFile(`${stem(file.name)}-flattened.pdf`, await doc.save({ useObjectStreams: true }));
    return {
      text: [`${describeFile(out, doc.getPageCount())}`, `Flattened ${plural(fields.length, 'form field')} into page content`,
        ...(dropped.length ? [`Removed ${plural(dropped.length, 'old field')} that ${dropped.length === 1 ? 'is' : 'are'} on no page and never shown (${dropped.join(', ')}); apps such as macOS Preview leave these behind when they save a form`] : [])].join('\n'),
      data: { file: out.name, pages: doc.getPageCount(), bytes: out.bytes.length, fields, ...(dropped.length ? { removedHiddenFields: dropped } : {}) },
      files: [out],
    };
  },
};

export const pdfResave: Engine = {
  id: 'pdf-resave',
  outputsFiles: true,
  params: { input: inputPdf },
  async run({ input }) {
    const file = input as FileData;
    const doc = await loadPdf(file);
    const packed = await savePdf(doc);
    const smaller = packed.length < file.bytes.length;
    const out = pdfFile(`${stem(file.name)}-repacked.pdf`, smaller ? packed : file.bytes);
    const saved = file.bytes.length - out.bytes.length;
    const percent = Math.round((saved / file.bytes.length) * 1000) / 10;
    return {
      text: smaller
        ? `${describeFile(out, doc.getPageCount())}\n${file.bytes.length} -> ${out.bytes.length} bytes (${percent}% smaller)`
        : `${describeFile(out, doc.getPageCount())}\nRe-saving did not make the file smaller (${packed.length} bytes against ${file.bytes.length}), so the original bytes are returned unchanged`,
      data: { file: out.name, pages: doc.getPageCount(), originalBytes: file.bytes.length, bytes: out.bytes.length, savedBytes: saved, savedPercent: percent, changed: smaller },
      files: [out],
    };
  },
};
