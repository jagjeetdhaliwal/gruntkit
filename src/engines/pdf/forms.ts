import { PDFArray, PDFCheckBox, PDFDict, PDFDocument, PDFDropdown, PDFName, PDFNumber, PDFOptionList, PDFRadioGroup, PDFRef, PDFTextField } from 'pdf-lib';
import type { PDFField, PDFForm } from 'pdf-lib';
import { need, type Platform } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { csvCell, readTable, resolveDelimiter } from '../data/csv.ts';
import { pdfDateToIso } from './inspect.ts';
import { unifyRadicals } from './text.ts';
import { appendPages, dictOf, inputPdf, key, loadPdf, lockedPdf, nameOf, newPdf, pageSet, pdfFile, pdfResult, plural, resolve, savePdf, stem, stringOf } from './util.ts';

// Reading what people wrote into a PDF (annotations and form fields) and writing data into PDF forms.

const csvLine = (cells: string[]): string => cells.map((cell) => csvCell(cell, ',')).join(',');

// ---------------------------------------------------------------------------
// Annotations

/** A run of text in page space, with the left edge and width of each of its characters. */
interface TextItem { str: string; x: number; y: number; width: number; height: number; upright: boolean; lefts: number[]; widths: number[] }

/**
 * Text items of the given pages (zero-based) with their positions in page space, from pdf.js. pdf.js gives
 * only a run's total width, so each character's share comes from its glyph's advance width in the page's
 * operator list (which also loads the fonts), scaled to fill the run.
 */
async function pageTextItems(file: FileData, platform: Platform, wanted: Set<number>): Promise<Map<number, TextItem[]>> {
  const pdfjs = await need(platform, 'pdfReader')();
  const task = pdfjs.getDocument({ data: file.bytes.slice(), verbosity: 0, useSystemFonts: false, disableFontFace: true });
  try {
    const doc = await task.promise;
    const pages = new Map<number, TextItem[]>();
    for (const index of [...wanted].sort((a, b) => a - b)) {
      if (index >= doc.numPages) continue;
      const page = await doc.getPage(index + 1);
      // Advance widths (in thousandths of the font size) of each character drawn, per font.
      const advances = new Map<string, Map<string, number>>();
      const ops = await page.getOperatorList();
      let font = '';
      for (let i = 0; i < ops.fnArray.length; i++) {
        if (ops.fnArray[i] === pdfjs.OPS.setFont) font = String(ops.argsArray[i]?.[0] ?? '');
        if (ops.fnArray[i] !== pdfjs.OPS.showText) continue;
        let table = advances.get(font);
        if (!table) advances.set(font, (table = new Map()));
        for (const glyph of (ops.argsArray[i]?.[0] ?? []) as unknown[]) {
          const { unicode, width } = (glyph ?? {}) as { unicode?: unknown; width?: unknown };
          if (typeof unicode !== 'string' || typeof width !== 'number' || unicode === '') continue;
          const chars = [...unicode];
          for (const ch of chars) table.set(ch, width / chars.length);
        }
      }
      const content = await page.getTextContent();
      pages.set(index, (content.items as { str?: string; transform?: number[]; width?: number; height?: number; fontName?: string }[])
        .filter((item) => typeof item.str === 'string' && item.str !== '')
        .map((item) => {
          const [a = 1, b = 0, , d = 1, e = 0, f = 0] = item.transform ?? [];
          const width = item.width ?? 0;
          const str = unifyRadicals(item.str!);
          const chars = [...item.str!];
          const table = advances.get(item.fontName ?? '');
          const known = table ? [...table.values()] : [];
          const fallback = known.length ? known.reduce((sum, w) => sum + w, 0) / known.length : 1;
          const raw = chars.map((ch) => (table?.get(ch) ?? fallback) || fallback);
          const scale = width / (raw.reduce((sum, w) => sum + w, 0) || 1);
          const lefts: number[] = [];
          let at = e;
          for (const w of raw) { lefts.push(at); at += w * scale; }
          return { str, x: e, y: f, width, height: item.height || Math.abs(d) || 1, upright: Math.abs(b) < 1e-6 && a > 0, lefts, widths: raw.map((w) => w * scale) };
        }));
      page.cleanup();
    }
    return pages;
  } catch (error) {
    if ((error as Error)?.name === 'PasswordException') throw lockedPdf(file.name);
    throw new ToolError(`${file.name} could not be read as a PDF; the file is damaged or is not a PDF`);
  } finally {
    await task.destroy();
  }
}

/** The text under a highlight's quadrilaterals: the characters whose centre lies inside each one. */
function textUnder(items: TextItem[], quads: number[]): string {
  const pieces: string[] = [];
  for (let q = 0; q + 7 < quads.length; q += 8) {
    const xs = [quads[q]!, quads[q + 2]!, quads[q + 4]!, quads[q + 6]!];
    const ys = [quads[q + 1]!, quads[q + 3]!, quads[q + 5]!, quads[q + 7]!];
    const [left, right, bottom, top] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    let line = '';
    for (const item of items) {
      if (!item.upright || item.width <= 0) continue;
      const middle = item.y + item.height * 0.35;
      if (middle < bottom || middle > top) continue;
      [...item.str].forEach((ch, i) => {
        const centre = item.lefts[i]! + item.widths[i]! / 2;
        if (centre >= left && centre <= right) line += ch;
      });
    }
    if (line.trim()) pieces.push(line.trim());
  }
  return pieces.join(' ').replace(/\s+/g, ' ').trim();
}

const MARKUP = new Set(['Highlight', 'Underline', 'StrikeOut', 'Squiggly']);
const SKIP = new Set(['Popup', 'Link', 'Widget', 'PrinterMark', 'TrapNet', 'Watermark']);

interface AnnotationRow { page: number; type: string; text: string; comment: string; author: string; date: string; color: string }

const hexColor = (doc: PDFDocument, value: unknown): string => {
  const array = resolve(doc, value as never);
  if (!(array instanceof PDFArray) || array.size() !== 3) return '';
  const parts = [0, 1, 2].map((i) => {
    const n = resolve(doc, array.get(i));
    return n instanceof PDFNumber ? Math.round(Math.max(0, Math.min(1, n.asNumber())) * 255).toString(16).padStart(2, '0') : '00';
  });
  return `#${parts.join('')}`;
};

export const pdfAnnotationsExport: Engine = {
  id: 'pdf-annotations-export',
  outputsFiles: true,
  params: {
    input: inputPdf,
    format: { type: 'enum', values: ['markdown', 'csv', 'json'], description: 'Format of the saved file: Markdown notes grouped by page, a CSV table, or JSON.', default: 'markdown' },
    pages: { type: 'string', description: 'Pages to read, 1-based, such as "1-3"; empty means every page.', default: '' },
  },
  async run({ input, format, pages }, platform) {
    const file = input as FileData;
    const doc = await loadPdf(file);
    const indices = pageSet(pages, doc.getPageCount());
    const rows: AnnotationRow[] = [];
    // Text is read only for the pages that have highlights and the like, all in one pass.
    const marked = new Set(indices.filter((index) => {
      const annots = resolve(doc, doc.getPage(index).node.get(key('Annots')));
      if (!(annots instanceof PDFArray)) return false;
      return Array.from({ length: annots.size() }, (_, i) => dictOf(resolve(doc, annots.get(i)))).some((annot) =>
        annot && MARKUP.has(nameOf(doc, annot.get(key('Subtype'))) ?? '') && resolve(doc, annot.get(key('QuadPoints'))) instanceof PDFArray);
    }));
    const texts = marked.size ? await pageTextItems(file, platform, marked) : new Map<number, TextItem[]>();
    for (const index of indices) {
      const annots = resolve(doc, doc.getPage(index).node.get(key('Annots')));
      if (!(annots instanceof PDFArray)) continue;
      for (let i = 0; i < annots.size(); i++) {
        const annot = dictOf(resolve(doc, annots.get(i)));
        const type = annot ? nameOf(doc, annot.get(key('Subtype'))) : undefined;
        if (!annot || !type || SKIP.has(type)) continue;
        let text = '';
        if (MARKUP.has(type)) {
          const quads = resolve(doc, annot.get(key('QuadPoints')));
          if (quads instanceof PDFArray) {
            const numbers = Array.from({ length: quads.size() }, (_, n) => (resolve(doc, quads.get(n)) as PDFNumber | undefined)?.asNumber?.() ?? 0);
            text = textUnder(texts.get(index) ?? [], numbers);
          }
        }
        const date = stringOf(doc, annot.get(key('M'))) ?? stringOf(doc, annot.get(key('CreationDate'))) ?? '';
        rows.push({
          page: index + 1, type, text,
          comment: (stringOf(doc, annot.get(key('Contents'))) ?? '').replace(/\r\n?/g, '\n').trim(),
          author: stringOf(doc, annot.get(key('T'))) ?? '',
          date: date ? pdfDateToIso(date) ?? date : '',
          color: hexColor(doc, annot.get(key('C'))),
        });
      }
    }
    const base = stem(file.name);
    let body: string;
    let out: FileData;
    if (format === 'csv') {
      body = [csvLine(['page', 'type', 'text', 'comment', 'author', 'date', 'color']), ...rows.map((r) => csvLine([String(r.page), r.type, r.text, r.comment, r.author, r.date, r.color]))].join('\n') + '\n';
      out = { name: `${base}-annotations.csv`, type: 'text/csv', bytes: new TextEncoder().encode(body) };
    } else if (format === 'json') {
      body = `${JSON.stringify(rows, null, 2)}\n`;
      out = { name: `${base}-annotations.json`, type: 'application/json', bytes: new TextEncoder().encode(body) };
    } else {
      const lines = [`# Annotations in ${file.name}`];
      let page = 0;
      for (const r of rows) {
        if (r.page !== page) { lines.push('', `## Page ${r.page}`, ''); page = r.page; }
        const by = [r.author, r.date].filter(Boolean).join(', ');
        const quote = r.text ? ` "${r.text}"` : '';
        const comment = r.comment ? `${quote ? ' -' : ''} ${r.comment.replace(/\n/g, ' ')}` : '';
        lines.push(`- **${r.type}**${quote}${comment}${by ? ` (${by})` : ''}`);
      }
      if (rows.length === 0) lines.push('', 'No highlights or comments.');
      body = `${lines.join('\n')}\n`;
      out = { name: `${base}-annotations.md`, type: 'text/markdown', bytes: new TextEncoder().encode(body) };
    }
    const byType: Record<string, number> = {};
    for (const r of rows) byType[r.type] = (byType[r.type] ?? 0) + 1;
    return { text: body.trimEnd(), data: { file: out.name, count: rows.length, byType, annotations: rows }, files: [out] };
  },
};

// ---------------------------------------------------------------------------
// Form data

/** A field's value; a checkbox's is a boolean (CSV writes it as true or false). */
interface FieldValue { name: string; type: string; value: string | boolean }

/**
 * Whether a check box is checked. Its value is the /V name (ISO 32000-1 12.7.4.2.3): anything but
 * /Off is checked, whether or not the widget has an appearance for it. Only a field without /V
 * falls back to its widgets' appearance state (/AS).
 */
function isChecked(field: PDFCheckBox): boolean {
  const v = field.acroField.V();
  if (v instanceof PDFName) return v.decodeText() !== 'Off';
  return field.acroField.getWidgets().some((widget) => {
    const state = widget.getAppearanceState();
    return state !== undefined && state.decodeText() !== 'Off';
  });
}

function readFields(form: PDFForm): FieldValue[] {
  const out: FieldValue[] = [];
  for (const field of form.getFields()) {
    const name = field.getName();
    if (field instanceof PDFTextField) out.push({ name, type: 'text', value: field.getText() ?? '' });
    else if (field instanceof PDFCheckBox) out.push({ name, type: 'checkbox', value: isChecked(field) });
    else if (field instanceof PDFRadioGroup) out.push({ name, type: 'radio', value: field.getSelected() ?? '' });
    else if (field instanceof PDFDropdown) out.push({ name, type: 'dropdown', value: field.getSelected().join('; ') });
    else if (field instanceof PDFOptionList) out.push({ name, type: 'list', value: field.getSelected().join('; ') });
  }
  return out;
}

/**
 * Refuses a field tree that loops (a field among its own /Kids, or a /Parent chain that comes
 * back on itself): pdf-lib walks both by recursion and would overflow the stack.
 */
function checkFieldTree(doc: PDFDocument, file: FileData): void {
  const acroForm = dictOf(resolve(doc, doc.catalog.get(key('AcroForm'))));
  const fields = acroForm ? resolve(doc, acroForm.get(key('Fields'))) : undefined;
  if (!(fields instanceof PDFArray)) return;
  const loop = (): never => { throw new ToolError(`The form in ${file.name} could not be read; its field tree loops back on itself (a field is listed among its own kids or parents)`); };
  const kidsOf = (dict: PDFDict): PDFDict[] => {
    const kids = resolve(doc, dict.get(key('Kids')));
    if (!(kids instanceof PDFArray)) return [];
    return Array.from({ length: kids.size() }, (_, i) => dictOf(resolve(doc, kids.get(i)))).filter((d): d is PDFDict => d !== undefined);
  };
  // Depth-first, without recursion: a kid that is still open on the current path closes a loop.
  const done = new Set<PDFDict>();
  const open = new Set<PDFDict>();
  const roots = Array.from({ length: fields.size() }, (_, i) => dictOf(resolve(doc, fields.get(i)))).filter((d): d is PDFDict => d !== undefined);
  for (const root of roots) {
    if (done.has(root)) continue;
    const stack: { dict: PDFDict; kids: PDFDict[]; next: number }[] = [{ dict: root, kids: kidsOf(root), next: 0 }];
    open.add(root);
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      const kid = top.kids[top.next++];
      if (!kid) { open.delete(top.dict); done.add(top.dict); stack.pop(); continue; }
      if (open.has(kid)) loop();
      if (done.has(kid)) continue;
      open.add(kid);
      stack.push({ dict: kid, kids: kidsOf(kid), next: 0 });
    }
  }
  // Every /Parent chain must end.
  for (const dict of done) {
    const parents = new Set<PDFDict>([dict]);
    for (let parent = dictOf(resolve(doc, dict.get(key('Parent')))); parent; parent = dictOf(resolve(doc, parent.get(key('Parent'))))) {
      if (parents.has(parent)) loop();
      parents.add(parent);
    }
  }
}

async function openForm(file: FileData): Promise<{ doc: PDFDocument; form: PDFForm }> {
  const doc = await loadPdf(file);
  checkFieldTree(doc, file);
  try {
    return { doc, form: doc.getForm() };
  } catch {
    throw new ToolError(`The form in ${file.name} could not be read; its field structure is damaged`);
  }
}

export const pdfFormExport: Engine = {
  id: 'pdf-form-export',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, description: 'One or more filled-in PDF forms; each becomes one row (CSV) or one record (JSON).', required: true, accept: ['.pdf'] },
    format: { type: 'enum', values: ['csv', 'json'], description: 'CSV has a column per field, in the order fields first appear; JSON has one object per file.', default: 'csv' },
  },
  async run({ inputs, format }) {
    const files = inputs as FileData[];
    if (files.length > 500) throw new ToolError('Give at most 500 files at a time');
    const records: { file: string; fields: Record<string, string | boolean> }[] = [];
    const columns: string[] = [];
    const types: Record<string, string> = {};
    const empty: string[] = [];
    for (const file of files) {
      const { form } = await openForm(file);
      const fields = readFields(form);
      if (fields.length === 0) empty.push(file.name);
      const values: Record<string, string | boolean> = {};
      for (const field of fields) {
        if (!(field.name in types)) { columns.push(field.name); types[field.name] = field.type; }
        values[field.name] = field.value;
      }
      records.push({ file: file.name, fields: values });
    }
    if (columns.length === 0) throw new ToolError(`${files.length === 1 ? files[0]!.name : 'None of the files'} has no fillable form fields`);
    let body: string;
    let out: FileData;
    if (format === 'json') {
      body = `${JSON.stringify(records, null, 2)}\n`;
      out = { name: files.length === 1 ? `${stem(files[0]!.name)}-form.json` : 'form-data.json', type: 'application/json', bytes: new TextEncoder().encode(body) };
    } else {
      body = [csvLine(['file', ...columns]), ...records.map((r) => csvLine([r.file, ...columns.map((c) => String(r.fields[c] ?? ''))]))].join('\n') + '\n';
      out = { name: files.length === 1 ? `${stem(files[0]!.name)}-form.csv` : 'form-data.csv', type: 'text/csv', bytes: new TextEncoder().encode(body) };
    }
    return {
      text: body.trimEnd() + (empty.length ? `\n(no form fields in ${empty.join(', ')})` : ''),
      data: { file: out.name, files: files.length, fields: columns.map((name) => ({ name, type: types[name] })), records },
      files: [out],
    };
  },
};

// ---------------------------------------------------------------------------
// Mail merge

/** pdf-lib's flatten can leave /Annots entries pointing at widgets it deleted; other readers then report a broken file. */
function dropDangling(doc: PDFDocument): void {
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const item = annots.get(i);
      if (item instanceof PDFRef && doc.context.lookup(item) === undefined) annots.remove(i);
    }
    if (annots.size() === 0) page.node.delete(key('Annots'));
  }
}

const TRUE = new Set(['true', 'yes', 'y', '1', 'x', 'on', 'checked']);
const FALSE = new Set(['false', 'no', 'n', '0', '', 'off', 'unchecked']);

function fill(field: PDFField, value: string, row: number): void {
  const name = field.getName();
  const fail = (why: string): never => { throw new ToolError(`Row ${row}, field "${name}": ${why}`); };
  if (field instanceof PDFTextField) {
    const max = field.getMaxLength();
    if (max !== undefined && value.length > max) fail(`"${value}" is longer than the field allows (${max} characters)`);
    field.setText(value === '' ? undefined : value);
  } else if (field instanceof PDFCheckBox) {
    const v = value.trim().toLowerCase();
    if (TRUE.has(v)) field.check();
    else if (FALSE.has(v)) field.uncheck();
    else fail(`"${value}" is not yes or no (use true/false, yes/no, 1/0 or x)`);
  } else if (field instanceof PDFRadioGroup) {
    if (value === '') { field.clear(); return; }
    const options = field.getOptions();
    if (!options.includes(value)) fail(`"${value}" is not one of its choices (${options.join(', ')})`);
    field.select(value);
  } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
    if (value === '') { field.clear(); return; }
    const options = field.getOptions();
    if (!options.includes(value) && !(field instanceof PDFDropdown && field.isEditable())) fail(`"${value}" is not one of its choices (${options.join(', ')})`);
    field.select(value);
  }
}

export const pdfMailMerge: Engine = {
  id: 'pdf-mail-merge',
  outputsFiles: true,
  params: {
    template: { type: 'file', description: 'A PDF with fillable form fields: the letter, certificate or label to repeat.', required: true, accept: ['.pdf'] },
    data: { type: 'text', description: 'CSV with a header row; each column named like a form field fills that field, and each row makes one copy. Export PDF Form Data (pdf-form-data-export) lists the template\'s field names.', required: true },
    delimiter: { type: 'string', description: 'CSV delimiter, one character (\\t for tab).', default: ',' },
    output: { type: 'enum', values: ['one-pdf', 'separate'], description: '"one-pdf" joins all copies into one PDF (fields are flattened so that copies do not share values); "separate" writes one PDF per row.', default: 'one-pdf' },
    flatten: { type: 'boolean', description: 'For separate files: turn the filled fields into ordinary page content so they cannot be edited.', default: true },
    fileName: { type: 'string', description: 'For separate files: a name pattern with {column} placeholders, such as "certificate-{name}"; empty numbers the files.', default: '' },
  },
  async run({ template, data, delimiter, output, flatten, fileName }) {
    const file = template as FileData;
    const table = readTable(String(data), resolveDelimiter(delimiter));
    if (table.rows.length === 0) throw new ToolError('The CSV has a header but no rows');
    if (table.rows.length > 1000) throw new ToolError(`The CSV has ${table.rows.length} rows; the limit is 1,000`);
    const { form } = await openForm(file);
    const names = new Set(form.getFields().map((f) => f.getName()));
    if (names.size === 0) throw new ToolError(`${file.name} has no fillable form fields; add fields to the template (for example in a PDF editor) named after the CSV columns`);
    const used = table.header.filter((column) => names.has(column));
    if (used.length === 0) throw new ToolError(`No CSV column matches a form field. Columns: ${table.header.join(', ')}. Fields: ${[...names].join(', ')}`);
    const unused = table.header.filter((column) => !names.has(column));
    const merged = output === 'one-pdf' ? await newPdf() : undefined;
    const files: FileData[] = [];
    const taken = new Set<string>();
    const digits = String(table.rows.length).length;
    for (const [r, row] of table.rows.entries()) {
      const doc = await PDFDocument.load(file.bytes, { updateMetadata: false });
      const copyForm = doc.getForm();
      for (const column of used) {
        try {
          fill(copyForm.getField(column), row[table.header.indexOf(column)]!, r + 2);
        } catch (error) {
          if (error instanceof ToolError) throw error;
          throw new ToolError(`Row ${r + 2}, field "${column}": ${(error as Error).message}`);
        }
      }
      try {
        if (merged || flatten) {
          copyForm.flatten();
          dropDangling(doc);
        } else {
          copyForm.updateFieldAppearances();
        }
      } catch (error) {
        throw new ToolError(`Row ${r + 2}: the filled form could not be drawn (${(error as Error).message}); the built-in fonts draw only Latin (WinAnsi) text`);
      }
      if (merged) {
        await appendPages(merged, doc, doc.getPageIndices());
        continue;
      }
      let name = String(fileName).trim()
        ? String(fileName).replace(/\{([^}]+)\}/g, (whole, column: string) => (table.header.includes(column) ? row[table.header.indexOf(column)]! : whole))
        : `${stem(file.name)}-${String(r + 1).padStart(digits, '0')}`;
      name = name.replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_').trim().slice(0, 100) || `${stem(file.name)}-${r + 1}`;
      if (taken.has(name.toLowerCase())) name = `${name}-${r + 1}`;
      taken.add(name.toLowerCase());
      files.push(pdfFile(`${name}.pdf`, await savePdf(doc)));
    }
    const notes = [`Filled ${plural(used.length, 'field')} (${used.join(', ')}) for ${plural(table.rows.length, 'row')}`, ...(unused.length ? [`Columns with no matching field, ignored: ${unused.join(', ')}`] : [])];
    if (merged) return pdfResult(merged, `${stem(file.name)}-merged.pdf`, { rows: table.rows.length, fields: used, unusedColumns: unused }, notes.join('\n'));
    return {
      text: [...notes, ...files.map((f) => `  ${f.name} (${f.bytes.length} bytes)`)].join('\n'),
      data: { rows: table.rows.length, fields: used, unusedColumns: unused, files: files.map((f) => f.name) },
      files,
    };
  },
};

