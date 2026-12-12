// OpenDocument spreadsheets (.ods), as LibreOffice, OpenOffice and Google Sheets save them: reading
// the cell values and the text each cell shows, and writing plain workbooks of values.
import { strToU8, unzipSync, zipSync } from 'fflate';
import { ToolError, type FileData } from '../../registry.ts';
import { formatGeneral, formatNumber, isDateFormat } from './numfmt.ts';
import { boolCell, emptySheet, setCell, textCell } from './sheet-cells.ts';
import { child, elements, isEl, parseXml, type XmlEl } from './xml.ts';
import type { Notes, SheetData, Shown } from './xlsx.ts';
import type { OutCell, OutSheet } from './xlsx-write.ts';
import { sheetNames, xmlText } from './xlsx-write.ts';
import { maxOf } from '../extremes.ts';

export const ODS_MIME = 'application/vnd.oasis.opendocument.spreadsheet';
const MAX_CELLS = 2_000_000;
const MAX_UNPACKED = 512 * 1024 * 1024;

export interface OdsSheet { name: string; hidden: boolean; chart: false; table: XmlEl }
export interface OdsBook { date1904: boolean; listed: OdsSheet[] }

export const isOds = (bytes: Uint8Array): boolean => {
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) return false;
  // The first entry of an OpenDocument package is an uncompressed "mimetype" holding the media type.
  const head = new TextDecoder('latin1').decode(bytes.subarray(30, 140));
  return head.startsWith('mimetype') && head.includes('opendocument.spreadsheet');
};

/** Open an .ods package and list its sheets. */
export function openOds(file: FileData): OdsBook {
  let parts: Record<string, Uint8Array>;
  let total = 0;
  try {
    parts = unzipSync(file.bytes, {
      filter: (entry) => {
        if (entry.name !== 'content.xml' && entry.name !== 'mimetype') return false;
        total += entry.originalSize;
        if (total > MAX_UNPACKED) throw new ToolError(`${file.name} unpacks to more than 512 MB, which is too large to read`);
        return true;
      },
    });
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError(`${file.name} is not an .ods file that can be read: the zip package is damaged`);
  }
  const mime = parts.mimetype ? new TextDecoder().decode(parts.mimetype).trim() : '';
  if (mime && !mime.startsWith(ODS_MIME)) throw new ToolError(`${file.name} is an OpenDocument file of another kind (${mime}), not a spreadsheet`);
  if (!parts['content.xml']) throw new ToolError(`${file.name} is not an .ods file that can be read: it has no content.xml`);
  let root: XmlEl;
  try {
    root = parseXml(new TextDecoder().decode(parts['content.xml']));
  } catch (error) {
    throw new ToolError(`${file.name} cannot be read: content.xml is not well-formed XML (${(error as Error).message})`);
  }
  if (root.name === 'office:document-content' && child(root, 'office:encryption-data')) throw new ToolError(`${file.name} is password-protected; save it without a password first`);
  const spreadsheet = child(child(root, 'office:body'), 'office:spreadsheet');
  if (!spreadsheet) throw new ToolError(`${file.name} is not an .ods file that can be read: it holds no spreadsheet`);
  // Sheets hidden through their table style (table:display="false").
  const hiddenStyles = new Set(elements(child(root, 'office:automatic-styles'), 'style:style')
    .filter((style) => child(style, 'style:table-properties')?.attrs['table:display'] === 'false')
    .map((style) => style.attrs['style:name']));
  const nullDate = child(child(spreadsheet, 'table:calculation-settings'), 'table:null-date')?.attrs['table:date-value'];
  const listed = elements(spreadsheet, 'table:table').map((table, i): OdsSheet => ({
    name: table.attrs['table:name'] || `Sheet${i + 1}`,
    hidden: hiddenStyles.has(table.attrs['table:style-name']),
    chart: false,
    table,
  }));
  if (listed.length === 0) throw new ToolError(`${file.name} has no sheets`);
  return { date1904: nullDate?.startsWith('1904-01-01') === true, listed };
}

/** The text of a cell's paragraphs: text:s spaces, tabs and line breaks kept, runs of white space collapsed. */
function paragraphText(node: XmlEl): string {
  let out = '';
  for (const part of node.children) {
    if (!isEl(part)) { out += part.replace(/[ \t\r\n]+/g, ' '); continue; }
    if (part.name === 'text:s') out += ' '.repeat(Math.max(1, Number(part.attrs['text:c'] ?? 1) || 1));
    else if (part.name === 'text:tab') out += '\t';
    else if (part.name === 'text:line-break') out += '\n';
    else if (part.name !== 'office:annotation' && part.name !== 'text:note') out += paragraphText(part);
  }
  return out;
}

const cellText = (cell: XmlEl) => elements(cell).filter((el) => el.name === 'text:p' || el.name === 'text:h').map(paragraphText).join('\n');

/** An ISO date (and time) as a spreadsheet serial in the 1900 date system, or the 1904 one. */
export function isoToSerial(iso: string, date1904 = false): number | undefined {
  const match = /^(-?\d{4,})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d(?:\.\d+)?))?)?/.exec(iso);
  if (!match) return undefined;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4] ?? 0), Number(match[5] ?? 0)) + Number(match[6] ?? 0) * 1000;
  let serial = (ms - (date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30))) / 86_400_000;
  // The 1900 system counts a 29 February 1900 that never was, so earlier dates are one lower.
  if (!date1904 && serial < 61) serial -= 1;
  return +serial.toFixed(10);
}

/** An ISO 8601 duration such as PT12H30M00S as a fraction of a day. */
function durationDays(value: string): number | undefined {
  const match = /^(-)?P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(value);
  if (!match) return undefined;
  const seconds = Number(match[2] ?? 0) * 86400 + Number(match[3] ?? 0) * 3600 + Number(match[4] ?? 0) * 60 + Number(match[5] ?? 0);
  return +((match[1] ? -1 : 1) * seconds / 86400).toFixed(12);
}

/** A number format matching the decimals and grouping of the text a cell shows. */
function formatFromShown(shown: string, value: number, percent: boolean): string | undefined {
  const match = /(\d[\d,.\s ]*\d|\d)/.exec(shown);
  if (!match) return percent ? '0%' : undefined;
  const digits = match[1]!;
  // The decimals shown are the ones that make the digits equal the value, whatever the separators are.
  const bare = Number(digits.replace(/\D/g, ''));
  const scaled = Math.abs(value) * (percent ? 100 : 1);
  let decimals = 0;
  while (decimals < 10 && Math.round(scaled * 10 ** decimals) !== bare) decimals++;
  if (decimals === 10) return percent ? '0%' : undefined;
  const separators = (digits.match(/[^\d]/g) ?? []).length;
  const grouped = separators > (decimals ? 1 : 0);
  const body = `${grouped ? '#,##0' : '0'}${decimals ? `.${'0'.repeat(decimals)}` : ''}`;
  return percent ? `${body}%` : body;
}

function readCell(cell: XmlEl, date1904: boolean, notes: Notes): Shown | undefined {
  const type = cell.attrs['office:value-type'];
  const shown = cellText(cell);
  const number = (value: number, format: string | undefined): Shown => {
    let text = shown;
    if (!text) {
      const formatted = format ? formatNumber(value, format, { date1904 }) : undefined;
      if (formatted === undefined) notes.storedValues++;
      text = formatted ?? formatGeneral(value);
    }
    return { text, numeric: true, value, kind: 'number', ...(format ? { format } : {}) };
  };
  if (type === 'float' || type === 'percentage' || type === 'currency') {
    const value = Number(cell.attrs['office:value']);
    if (!Number.isFinite(value)) return shown ? textCell(shown) : undefined;
    if (type === 'float') return number(value, shown && shown !== formatGeneral(value) ? formatFromShown(shown, value, false) : undefined);
    return number(value, formatFromShown(shown, value, type === 'percentage'));
  }
  if (type === 'date') {
    const iso = cell.attrs['office:date-value'] ?? '';
    const serial = isoToSerial(iso, date1904);
    if (serial === undefined) return shown ? textCell(shown) : undefined;
    return number(serial, Number.isInteger(serial) ? 'yyyy-mm-dd' : 'yyyy-mm-dd hh:mm:ss');
  }
  if (type === 'time') {
    const days = durationDays(cell.attrs['office:time-value'] ?? '');
    if (days === undefined) return shown ? textCell(shown) : undefined;
    return number(days, days >= 1 || days < 0 ? '[h]:mm:ss' : 'hh:mm:ss');
  }
  if (type === 'boolean') {
    const value = cell.attrs['office:boolean-value'];
    return boolCell(value === 'true' || value === '1');
  }
  if (type === 'string' && cell.attrs['office:string-value'] !== undefined) return textCell(cell.attrs['office:string-value']);
  return shown ? textCell(shown) : undefined;
}

/** Rows of a table, including those inside header-row and row-group wrappers. */
function* tableRows(parent: XmlEl): Generator<XmlEl> {
  for (const node of elements(parent)) {
    if (node.name === 'table:table-row') yield node;
    else if (node.name === 'table:table-header-rows' || node.name === 'table:table-row-group' || node.name === 'table:table-rows') yield* tableRows(node);
  }
}

export function loadOdsSheet(book: OdsBook, entry: OdsSheet, notes: Notes): SheetData {
  const sheet = emptySheet(entry.name);
  let r = 0;
  let cells = 0;
  for (const row of tableRows(entry.table)) {
    const rowRepeat = Math.max(1, Number(row.attrs['table:number-rows-repeated'] ?? 1) || 1);
    const read: [number, Shown][] = [];
    let c = 0;
    for (const cell of elements(row)) {
      if (cell.name !== 'table:table-cell' && cell.name !== 'table:covered-table-cell') continue;
      const repeat = Math.max(1, Number(cell.attrs['table:number-columns-repeated'] ?? 1) || 1);
      if (cell.name === 'table:table-cell' && (Number(cell.attrs['table:number-columns-spanned'] ?? 1) > 1 || Number(cell.attrs['table:number-rows-spanned'] ?? 1) > 1)) sheet.merged++;
      const shown = cell.name === 'table:table-cell' ? readCell(cell, book.date1904, notes) : undefined;
      if (shown && shown.text !== '') {
        if (repeat * rowRepeat + cells > MAX_CELLS) throw new ToolError(`The sheet "${entry.name}" has more than ${MAX_CELLS} filled cells, which is too many to read`);
        for (let k = 0; k < repeat; k++) read.push([c + k, shown]);
        cells += repeat * rowRepeat;
      }
      c += repeat;
    }
    if (read.length) for (let k = 0; k < rowRepeat; k++) for (const [col, shown] of read) setCell(sheet, r + k, col, shown);
    r += rowRepeat;
  }
  return sheet;
}

// ---------------------------------------------------------------------------
// Writing

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" '
  + 'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" '
  + 'xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"';
const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';
const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** Paragraph content with ODF's own markup for repeated spaces and tabs. */
function paragraphs(text: string): string {
  return text.split('\n').map((line) => `<text:p>${xmlText(line)
    .replace(/\t/g, '<text:tab/>')
    .replace(/^ /, '<text:s/>')
    .replace(/ {2,}/g, (run) => ` <text:s text:c="${run.length - 1}"/>`)}</text:p>`).join('');
}

/** A serial as an ISO date-time, in the 1900 date system or the 1904 one. */
function serialToDateValue(serial: number, date1904: boolean): string {
  let days = Math.floor(serial);
  let seconds = Math.round((serial - days) * 86400);
  if (seconds === 86400) { days++; seconds = 0; }
  if (!date1904 && days < 61) days += 1;
  const date = new Date((date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30)) + days * 86_400_000);
  const day = `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  return seconds ? `${day}T${pad(Math.floor(seconds / 3600))}:${pad(Math.floor((seconds % 3600) / 60))}:${pad(seconds % 60)}` : day;
}

/** Write a workbook of values as .ods. Dates, times and percentages keep their kind; other formats show as text. */
export function writeOds(sheets: OutSheet[], options: { date1904?: boolean } = {}): Uint8Array {
  const date1904 = options.date1904 === true;
  const names = sheetNames(sheets.map((sheet) => sheet.name));
  const percentStyles = new Map<number, string>();
  const percentStyle = (decimals: number) => {
    let name = percentStyles.get(decimals);
    if (!name) { name = `ceP${decimals}`; percentStyles.set(decimals, name); }
    return name;
  };
  // Plain number formats: 0, 0.00, #,##0, #,##0.00 and the like (decimal places and a thousands separator).
  const numberStyles = new Map<string, { decimals: number; grouping: boolean; name: string }>();
  const numberStyle = (format: string): string | undefined => {
    const match = /^(#,##)?0(?:\.(0+))?$/.exec(format);
    if (!match) return undefined;
    const grouping = match[1] !== undefined, decimals = match[2]?.length ?? 0;
    const key = `${grouping ? 'G' : ''}${decimals}`;
    let style = numberStyles.get(key);
    if (!style) { style = { decimals, grouping, name: `ceN${key}` }; numberStyles.set(key, style); }
    return style.name;
  };
  const cellXml = (cell: OutCell | undefined): string => {
    if (!cell || cell.value === '') return '<table:table-cell/>';
    const { value } = cell;
    if (cell.kind === 'error') return `<table:table-cell office:value-type="string" office:string-value="${xmlText(String(value))}">${paragraphs(String(value))}</table:table-cell>`;
    if (typeof value === 'boolean') return `<table:table-cell office:value-type="boolean" office:boolean-value="${value}"><text:p>${value ? 'TRUE' : 'FALSE'}</text:p></table:table-cell>`;
    if (typeof value === 'string') return `<table:table-cell office:value-type="string">${paragraphs(value)}</table:table-cell>`;
    if (!Number.isFinite(value)) return '<table:table-cell/>';
    const format = cell.format && cell.format !== 'General' ? cell.format : undefined;
    const shown = (format ? formatNumber(value, format, { date1904 }) : undefined) ?? formatGeneral(value);
    if (format && isDateFormat(format)) {
      const timeOnly = !/[yd]/i.test(format.replace(/"[^"]*"|\[[^\]]*\]/g, ''));
      if (timeOnly) {
        const seconds = Math.round(value * 86400);
        const sign = seconds < 0 ? '-' : '';
        const abs = Math.abs(seconds);
        return `<table:table-cell table:style-name="ceTime" office:value-type="time" office:time-value="${sign}PT${Math.floor(abs / 3600)}H${pad(Math.floor((abs % 3600) / 60))}M${pad(abs % 60)}S"><text:p>${xmlText(shown)}</text:p></table:table-cell>`;
      }
      if (value >= 0) {
        const iso = serialToDateValue(value, date1904);
        return `<table:table-cell table:style-name="${iso.includes('T') ? 'ceDateTime' : 'ceDate'}" office:value-type="date" office:date-value="${iso}"><text:p>${xmlText(shown)}</text:p></table:table-cell>`;
      }
    }
    const percent = format && /%/.test(format.replace(/"[^"]*"/g, '')) ? format : undefined;
    if (percent) {
      const decimals = /\.(0+)%/.exec(percent)?.[1]?.length ?? 0;
      return `<table:table-cell table:style-name="${percentStyle(decimals)}" office:value-type="percentage" office:value="${value}"><text:p>${xmlText(shown)}</text:p></table:table-cell>`;
    }
    const plain = format ? numberStyle(format) : undefined;
    return `<table:table-cell${plain ? ` table:style-name="${plain}"` : ''} office:value-type="float" office:value="${value}"><text:p>${xmlText(shown)}</text:p></table:table-cell>`;
  };
  const tables = sheets.map((sheet, i) => {
    const width = maxOf(sheet.rows.map((row) => row.length), 1);
    const rows = sheet.rows.map((row) => {
      // Trailing empty cells are left out; runs of empty cells are written once with a repeat count.
      let last = row.length - 1;
      while (last >= 0 && (!row[last] || row[last]!.value === '')) last--;
      let out = '';
      let empty = 0;
      for (let c = 0; c <= last; c++) {
        const cell = row[c];
        if (!cell || cell.value === '') { empty++; continue; }
        if (empty) out += empty === 1 ? '<table:table-cell/>' : `<table:table-cell table:number-columns-repeated="${empty}"/>`;
        empty = 0;
        out += cellXml(cell);
      }
      return `<table:table-row>${out || '<table:table-cell/>'}</table:table-row>`;
    }).join('');
    return `<table:table table:name="${xmlText(names[i]!)}"><table:table-column table:number-columns-repeated="${width}"/>${rows || '<table:table-row><table:table-cell/></table:table-row>'}</table:table>`;
  }).join('');
  const dataStyle = (name: string, body: string) => `<number:${name}>${body}</number:${name.split(' ')[0]}>`;
  const styles = dataStyle('date-style style:name="NDate"', '<number:year number:style="long"/><number:text>-</number:text><number:month number:style="long"/><number:text>-</number:text><number:day number:style="long"/>')
    + dataStyle('date-style style:name="NDateTime"', '<number:year number:style="long"/><number:text>-</number:text><number:month number:style="long"/><number:text>-</number:text><number:day number:style="long"/><number:text> </number:text><number:hours number:style="long"/><number:text>:</number:text><number:minutes number:style="long"/><number:text>:</number:text><number:seconds number:style="long"/>')
    + dataStyle('time-style style:name="NTime" number:truncate-on-overflow="false"', '<number:hours/><number:text>:</number:text><number:minutes number:style="long"/><number:text>:</number:text><number:seconds number:style="long"/>')
    + [...numberStyles.values()].map((s) => dataStyle(`number-style style:name="N${s.name.slice(2)}"`, `<number:number number:decimal-places="${s.decimals}" number:min-decimal-places="${s.decimals}" number:min-integer-digits="1"${s.grouping ? ' number:grouping="true"' : ''}/>`)).join('')
    + [...percentStyles].map(([decimals]) => dataStyle(`percentage-style style:name="NP${decimals}"`, `<number:number number:decimal-places="${decimals}" number:min-decimal-places="${decimals}" number:min-integer-digits="1"/><number:text>%</number:text>`)).join('')
    + '<style:style style:name="ceDate" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="NDate"/>'
    + '<style:style style:name="ceDateTime" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="NDateTime"/>'
    + '<style:style style:name="ceTime" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="NTime"/>'
    + [...percentStyles].map(([decimals, name]) => `<style:style style:name="${name}" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="NP${decimals}"/>`).join('')
    + [...numberStyles.values()].map((s) => `<style:style style:name="${s.name}" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N${s.name.slice(2)}"/>`).join('');
  const nullDate = date1904 ? '<table:calculation-settings><table:null-date table:date-value="1904-01-01"/></table:calculation-settings>' : '';
  const content = `${HEAD}<office:document-content ${NS} office:version="1.2"><office:automatic-styles>${styles}</office:automatic-styles>`
    + `<office:body><office:spreadsheet>${nullDate}${tables}</office:spreadsheet></office:body></office:document-content>`;
  const stylesXml = `${HEAD}<office:document-styles ${NS} office:version="1.2"><office:styles><style:style style:name="Default" style:family="table-cell"/></office:styles></office:document-styles>`;
  const manifest = `${HEAD}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">`
    + `<manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="${ODS_MIME}"/>`
    + '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>'
    + '<manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/></manifest:manifest>';
  // "mimetype" comes first and is stored uncompressed, so a program can tell the kind of file from its first bytes.
  return zipSync({
    mimetype: [strToU8(ODS_MIME), { level: 0 }],
    'content.xml': strToU8(content),
    'styles.xml': strToU8(stylesXml),
    'META-INF/manifest.xml': strToU8(manifest),
  }, { level: 6, mtime: new Date(1980, 0, 1) });
}
