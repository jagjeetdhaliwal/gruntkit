// Excel 97-2003 workbooks (.xls): the BIFF8 record stream inside a compound file, and the older
// BIFF5/7 one (Excel 5 and 95). Cell values, number formats, sheet names and the date system are
// read; formulas give their stored results. The writer makes plain BIFF8 files for tests.
import { ToolError, type FileData } from '../../registry.ts';
import { isCfb, readCfb, writeCfb, type CfbEntry } from '../files/cfb.ts';
import { BUILTIN_FORMATS } from './numfmt.ts';
import { boolCell, emptySheet, errorCell, numberCell, setCell, textCell } from './sheet-cells.ts';
import type { Notes, SheetData } from './xlsx.ts';

const BOF = 0x0809, EOF = 0x000a, CONTINUE = 0x003c, FILEPASS = 0x002f, DATEMODE = 0x0022, CODEPAGE = 0x0042;
const FORMAT = 0x041e, XF = 0x00e0, BOUNDSHEET = 0x0085, SST = 0x00fc;
const NUMBER = 0x0203, RK = 0x027e, MULRK = 0x00bd, LABELSST = 0x00fd, LABEL = 0x0204, RSTRING = 0x00d6;
const BOOLERR = 0x0205, FORMULA = 0x0006, STRING = 0x0207, MERGEDCELLS = 0x00e5;

const ERRORS: Record<number, string> = { 0x00: '#NULL!', 0x07: '#DIV/0!', 0x0f: '#VALUE!', 0x17: '#REF!', 0x1d: '#NAME?', 0x24: '#NUM!', 0x2a: '#N/A', 0x2b: '#GETTING_DATA' };

const CODEPAGES: Record<number, string> = {
  367: 'windows-1252', 437: 'ibm866', 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5',
  1200: 'utf-16le', 1250: 'windows-1250', 1251: 'windows-1251', 1252: 'windows-1252', 1253: 'windows-1253', 1254: 'windows-1254',
  1255: 'windows-1255', 1256: 'windows-1256', 1257: 'windows-1257', 1258: 'windows-1258', 10000: 'macintosh', 32768: 'macintosh', 32769: 'windows-1252', 65001: 'utf-8',
};

interface Record_ { type: number; data: Uint8Array; offset: number; continues: Uint8Array[] }

export interface XlsSheet { name: string; hidden: boolean; chart: boolean; offset: number }
export interface XlsBook { biff: 5 | 8; date1904: boolean; listed: XlsSheet[]; formats: (string | undefined)[]; shared: string[]; records: Record_[]; decode: (bytes: Uint8Array) => string }

const u16 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u32 = (b: Uint8Array, at: number) => (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16)) + b[at + 3]! * 0x1000000;
const f64 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset + at, 8).getFloat64(0, true);

/** Split a BIFF stream into records, with each record's CONTINUE records kept beside it. */
function records(stream: Uint8Array): Record_[] {
  const out: Record_[] = [];
  let at = 0;
  while (at + 4 <= stream.length) {
    const type = u16(stream, at), size = u16(stream, at + 2);
    const data = stream.subarray(at + 4, Math.min(stream.length, at + 4 + size));
    if (type === CONTINUE && out.length) out.at(-1)!.continues.push(data);
    else out.push({ type, data, offset: at, continues: [] });
    at += 4 + size;
  }
  return out;
}

/** UTF-16 or "compressed" (one byte per character, Latin-1) characters. */
const chars = (b: Uint8Array, at: number, count: number, wide: boolean): string => {
  let out = '';
  for (let i = 0; i < count; i++) out += String.fromCharCode(wide ? u16(b, at + i * 2) : b[at + i]!);
  return out;
};

/** A BIFF8 string with its length in `lengthBytes` (1 or 2) bytes, then option flags; returns the text and bytes used. */
function unicodeString(b: Uint8Array, at: number, lengthBytes: 1 | 2): { text: string; size: number } {
  const count = lengthBytes === 1 ? b[at]! : u16(b, at);
  let p = at + lengthBytes;
  const flags = b[p++]!;
  const wide = (flags & 1) !== 0;
  const runs = flags & 8 ? u16(b, p) : 0;
  if (flags & 8) p += 2;
  const ext = flags & 4 ? u32(b, p) : 0;
  if (flags & 4) p += 4;
  const text = chars(b, p, count, wide);
  p += count * (wide ? 2 : 1) + runs * 4 + ext;
  return { text, size: p - at };
}

/** The shared string table, whose strings may be split across CONTINUE records. */
function readSst(record: Record_): string[] {
  const parts = [record.data, ...record.continues];
  let part = 0, at = 8;
  const total = u32(record.data, 4);
  const out: string[] = [];
  // Step into the next record once this one is used up.
  const next = () => {
    while (at >= parts[part]!.length && part < parts.length - 1) { part++; at = 0; }
  };
  const byte = () => { next(); return parts[part]![at++] ?? 0; };
  const word = () => { const lo = byte(); return lo | (byte() << 8); };
  const skip = (n: number) => {
    while (n > 0) {
      next();
      const take = Math.min(n, parts[part]!.length - at);
      if (take <= 0) return;
      at += take; n -= take;
    }
  };
  for (let s = 0; s < total; s++) {
    next();
    if (at >= parts[part]!.length) break;
    const count = word();
    const flags = byte();
    let wide = (flags & 1) !== 0;
    const runs = flags & 8 ? word() : 0;
    const ext = flags & 4 ? word() + byte() * 0x10000 + byte() * 0x1000000 : 0;
    let text = '';
    let left = count;
    while (left > 0) {
      if (at >= parts[part]!.length) {
        // A string continued in the next record starts again with its own flags byte.
        if (part >= parts.length - 1) break;
        part++; at = 0;
        wide = (parts[part]![at++]! & 1) !== 0;
      }
      const room = Math.floor((parts[part]!.length - at) / (wide ? 2 : 1));
      const take = Math.min(left, room);
      if (take <= 0) { at = parts[part]!.length; continue; }
      text += chars(parts[part]!, at, take, wide);
      at += take * (wide ? 2 : 1);
      left -= take;
    }
    skip(runs * 4 + ext);
    out.push(text);
  }
  return out;
}

/** Open an .xls workbook: its globals (sheets, formats, strings) and its records. */
export function openXls(file: FileData): XlsBook {
  if (!isCfb(file.bytes)) throw new ToolError(`${file.name} is not an .xls file that can be read: it is not an Excel 97-2003 (compound) file`);
  const root = readCfb(file.bytes, file.name);
  const find = (name: string) => root.children.find((entry: CfbEntry) => entry.kind === 'stream' && entry.name.toLowerCase() === name);
  const stream = find('workbook') ?? find('book');
  if (!stream) {
    if (root.children.some((entry) => entry.name === 'EncryptedPackage')) throw new ToolError(`${file.name} is a password-protected Excel file; remove the password in Excel first`);
    throw new ToolError(`${file.name} is not an .xls file that can be read: it holds no Workbook stream (it may be a Word or other Office file)`);
  }
  const list = records(stream.read());
  const first = list[0];
  if (!first || (first.type !== BOF && first.type !== 0x0409 && first.type !== 0x0209 && first.type !== 0x0009)) throw new ToolError(`${file.name} is not an .xls file that can be read: the workbook stream does not start with a BOF record`);
  if (first.type !== BOF) throw new ToolError(`${file.name} is an Excel 2, 3 or 4 file, which is too old to read; open it in a spreadsheet program and save it as .xlsx`);
  const version = u16(first.data, 0);
  const biff: 5 | 8 = version === 0x0600 || (version === 0 && stream.name.toLowerCase() === 'workbook') ? 8 : 5;
  let codepage = 'windows-1252';
  const custom = new Map<number, string>();
  const xfs: number[] = [];
  const listed: XlsSheet[] = [];
  let shared: string[] = [];
  let date1904 = false;
  let decoder = new TextDecoder(codepage);
  for (const record of list.slice(1)) {
    const d = record.data;
    if (record.type === EOF) break;
    if (record.type === FILEPASS) throw new ToolError(`${file.name} is password-protected; remove the password in Excel (or save a copy without one) first`);
    if (record.type === DATEMODE) date1904 = u16(d, 0) === 1;
    else if (record.type === CODEPAGE) {
      codepage = CODEPAGES[u16(d, 0)] ?? 'windows-1252';
      try { decoder = new TextDecoder(codepage); } catch { decoder = new TextDecoder('windows-1252'); }
    } else if (record.type === FORMAT) {
      const id = u16(d, 0);
      custom.set(id, biff === 8 ? unicodeString(d, 2, 2).text : decoder.decode(d.subarray(3, 3 + d[2]!)));
    } else if (record.type === XF) xfs.push(u16(d, 2));
    else if (record.type === BOUNDSHEET) {
      const name = biff === 8 ? unicodeString(d, 6, 1).text : decoder.decode(d.subarray(7, 7 + d[6]!));
      listed.push({ name: name || `Sheet${listed.length + 1}`, hidden: (d[4]! & 3) !== 0, chart: d[5] === 2, offset: u32(d, 0) });
    } else if (record.type === SST) shared = readSst(record);
  }
  if (listed.length === 0) throw new ToolError(`${file.name} has no sheets`);
  const formats = xfs.map((id) => custom.get(id) ?? BUILTIN_FORMATS[id]);
  return { biff, date1904, listed, formats, shared, records: list, decode: (bytes) => decoder.decode(bytes) };
}

/** An RK number: a 30-bit integer or the top 30 bits of a double, either one possibly divided by 100. */
function rkValue(rk: number): number {
  let value: number;
  if (rk & 2) value = (rk | 0) >> 2;
  else {
    const bytes = new Uint8Array(8);
    const view = new DataView(bytes.buffer);
    view.setUint32(4, (rk & 0xfffffffc) >>> 0, true);
    value = view.getFloat64(0, true);
  }
  return rk & 1 ? value / 100 : value;
}

/** Read the cells of one listed sheet. */
export function loadXlsSheet(book: XlsBook, entry: XlsSheet, notes: Notes): SheetData {
  const sheet = emptySheet(entry.name);
  let index = book.records.findIndex((record) => record.offset === entry.offset);
  if (index < 0 || book.records[index]!.type !== BOF) return sheet;
  const code = (xf: number) => book.formats[xf] ?? (xf === 0 ? 'General' : undefined);
  const text = (d: Uint8Array, at: number): string => (book.biff === 8 ? unicodeString(d, at, 2).text : book.decode(d.subarray(at + 2, at + 2 + u16(d, at))));
  const num = (row: number, col: number, xf: number, value: number) => setCell(sheet, row, col, numberCell(value, code(xf), book.date1904, notes));
  let pendingString: { row: number; col: number; xf: number } | undefined;
  for (index++; index < book.records.length; index++) {
    const { type, data: d } = book.records[index]!;
    if (type === EOF) break;
    if (type === BOF) {
      // An embedded chart: skip to its own EOF.
      let depth = 1;
      while (depth > 0 && ++index < book.records.length) {
        const t = book.records[index]!.type;
        if (t === BOF) depth++; else if (t === EOF) depth--;
      }
      continue;
    }
    const row = u16(d, 0), col = u16(d, 2), xf = u16(d, 4);
    if (type === NUMBER) num(row, col, xf, f64(d, 6));
    else if (type === RK) num(row, col, xf, rkValue(u32(d, 6)));
    else if (type === MULRK) {
      const count = (d.length - 6) / 6;
      for (let i = 0; i < count; i++) num(row, col + i, u16(d, 4 + i * 6), rkValue(u32(d, 6 + i * 6)));
    } else if (type === LABELSST) setCell(sheet, row, col, textCell(book.shared[u32(d, 6)] ?? '', code(xf)));
    else if (type === LABEL || type === RSTRING) setCell(sheet, row, col, textCell(text(d, 6), code(xf)));
    else if (type === BOOLERR) setCell(sheet, row, col, d[7] ? errorCell(ERRORS[d[6]!] ?? '#VALUE!') : boolCell(d[6] === 1));
    else if (type === FORMULA) {
      if (d[12] === 0xff && d[13] === 0xff) {
        const kind = d[6];
        if (kind === 0) pendingString = { row, col, xf };
        else if (kind === 1) setCell(sheet, row, col, boolCell(d[8] === 1));
        else if (kind === 2) setCell(sheet, row, col, errorCell(ERRORS[d[8]!] ?? '#VALUE!'));
      } else num(row, col, xf, f64(d, 6));
    } else if (type === STRING && pendingString) {
      setCell(sheet, pendingString.row, pendingString.col, textCell(book.biff === 8 ? unicodeString(d, 0, 2).text : book.decode(d.subarray(2, 2 + u16(d, 0))), code(pendingString.xf)));
      pendingString = undefined;
    } else if (type === MERGEDCELLS) sheet.merged += u16(d, 0);
  }
  return sheet;
}

// ---------------------------------------------------------------------------
// Writing plain BIFF8, for test files

export type XlsValue = number | string | boolean | null;

/** A BIFF8 workbook of plain values; `formats` gives a number format per column of the first sheet. */
export function writeXls(sheets: { name: string; rows: XlsValue[][] }[], options: { date1904?: boolean; formats?: (string | undefined)[] } = {}): Uint8Array {
  const record = (type: number, body: number[]) => [type & 255, type >> 8, body.length & 255, body.length >> 8, ...body];
  const le16 = (n: number) => [n & 255, (n >> 8) & 255];
  const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  const str16 = (s: string) => [...le16(s.length), 1, ...Array.from(s).flatMap((ch) => le16(ch.charCodeAt(0)))];
  const strings: string[] = [];
  for (const sheet of sheets) for (const row of sheet.rows) for (const v of row) if (typeof v === 'string' && !strings.includes(v)) strings.push(v);
  const customs = [...new Set((options.formats ?? []).filter((f): f is string => !!f))];
  const formatXf = (format: string | undefined) => (format ? 16 + customs.indexOf(format) : 15);
  const globals = (offsets: number[]) => {
    const out: number[] = [];
    out.push(...record(BOF, [...le16(0x0600), ...le16(5), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    out.push(...record(CODEPAGE, le16(1200)));
    out.push(...record(DATEMODE, le16(options.date1904 ? 1 : 0)));
    customs.forEach((format, i) => out.push(...record(FORMAT, [...le16(164 + i), ...str16(format)])));
    // 16 style XFs, then cell XFs: 15 General, then one per custom format.
    for (let i = 0; i < 16 + customs.length; i++) out.push(...record(XF, [0, 0, ...le16(i >= 16 ? 164 + i - 16 : 0), ...le16(i < 15 ? 0xfff5 : 1), ...Array(14).fill(0)]));
    sheets.forEach((sheet, i) => out.push(...record(BOUNDSHEET, [...le32(offsets[i] ?? 0), 0, 0, sheet.name.length, 1, ...Array.from(sheet.name).flatMap((ch) => le16(ch.charCodeAt(0)))])));
    out.push(...record(SST, [...le32(strings.length), ...le32(strings.length), ...strings.flatMap(str16)]));
    out.push(...record(EOF, []));
    return out;
  };
  const sheetBytes = sheets.map((sheet, s) => {
    const out: number[] = record(BOF, [...le16(0x0600), ...le16(0x10), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    sheet.rows.forEach((row, r) => row.forEach((v, c) => {
      const xf = s === 0 ? formatXf(options.formats?.[c]) : 15;
      if (typeof v === 'number') out.push(...record(NUMBER, [...le16(r), ...le16(c), ...le16(xf), ...new Uint8Array(new Float64Array([v]).buffer)]));
      else if (typeof v === 'string') out.push(...record(LABELSST, [...le16(r), ...le16(c), ...le16(xf), ...le32(strings.indexOf(v))]));
      else if (typeof v === 'boolean') out.push(...record(BOOLERR, [...le16(r), ...le16(c), ...le16(xf), v ? 1 : 0, 0]));
    }));
    out.push(...record(EOF, []));
    return out;
  });
  const head = globals(sheets.map(() => 0)).length;
  const offsets: number[] = [];
  let at = head;
  for (const bytes of sheetBytes) { offsets.push(at); at += bytes.length; }
  return writeCfb({ Workbook: Uint8Array.from([...globals(offsets), ...sheetBytes.flat()]) });
}
