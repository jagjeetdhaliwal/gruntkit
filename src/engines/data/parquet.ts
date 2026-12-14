// Writing Apache Parquet files from CSV: one row group, one uncompressed PLAIN-encoded data page per
// column, with the file metadata in Thrift's compact protocol. Column types are worked out from the
// values (whole numbers, decimals, true/false, text); empty fields become nulls.
import { ToolError, type Engine } from '../../registry.ts';
import { readTable, resolveDelimiter } from './csv.ts';
import { pushAll } from '../extremes.ts';

// ---------------------------------------------------------------- Thrift compact protocol

class Thrift {
  bytes: number[] = [];
  private last: number[] = [0];
  private varint(n: bigint): void {
    let v = n;
    while (v >= 0x80n) { this.bytes.push(Number(v & 0x7fn) | 0x80); v >>= 7n; }
    this.bytes.push(Number(v));
  }
  private zigzag(n: bigint | number): void {
    const v = BigInt(n);
    this.varint(v >= 0n ? v << 1n : (-v << 1n) - 1n);
  }
  private header(id: number, type: number): void {
    const delta = id - this.last.at(-1)!;
    if (delta > 0 && delta <= 15) this.bytes.push((delta << 4) | type);
    else { this.bytes.push(type); this.zigzag(id); }
    this.last[this.last.length - 1] = id;
  }
  i32(id: number, v: number): this { this.header(id, 5); this.zigzag(v); return this; }
  i64(id: number, v: number | bigint): this { this.header(id, 6); this.zigzag(v); return this; }
  string(id: number, s: string): this {
    this.header(id, 8);
    const b = new TextEncoder().encode(s);
    this.varint(BigInt(b.length));
    pushAll(this.bytes, b);
    return this;
  }
  struct(id: number, body: (t: this) => void): this { this.header(id, 12); this.last.push(0); body(this); this.bytes.push(0); this.last.pop(); return this; }
  /** A list of i32 (type 5), strings (8) or structs (12). */
  list<T>(id: number, type: 5 | 8 | 12, items: T[], write: (t: this, item: T) => void): this {
    this.header(id, 9);
    if (items.length < 15) this.bytes.push((items.length << 4) | type);
    else { this.bytes.push(0xf0 | type); this.varint(BigInt(items.length)); }
    for (const item of items) {
      if (type === 5) this.zigzag(item as number);
      else if (type === 8) { const b = new TextEncoder().encode(item as string); this.varint(BigInt(b.length)); pushAll(this.bytes, b); }
      else { this.last.push(0); write(this, item); this.bytes.push(0); this.last.pop(); }
    }
    return this;
  }
  end(): Uint8Array { this.bytes.push(0); return Uint8Array.from(this.bytes); }
}

// ---------------------------------------------------------------- columns

type Kind = 'int64' | 'double' | 'boolean' | 'string';
const PHYSICAL: Record<Kind, number> = { boolean: 0, int64: 2, double: 5, string: 6 };
const INT = /^[+-]?\d+$/;
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** A decimal number as sign, digits without outer zeros and exponent, so equal values give equal keys. */
function decimalKey(text: string): string {
  const m = /^([+-]?)(\d*)\.?(\d*)(?:[eE]([+-]?\d+))?$/.exec(text.trim());
  if (!m) return text;
  let digits = `${m[2]}${m[3]}`;
  let exp = Number(m[4] ?? 0) - m[3]!.length;
  digits = digits.replace(/^0+/, '');
  const trailing = digits.length - digits.replace(/0+$/, '').length;
  digits = digits.slice(0, digits.length - trailing);
  exp += trailing;
  return digits === '' ? '0' : `${m[1] === '-' ? '-' : ''}${digits}e${exp}`;
}

/** True when a DOUBLE holds the number exactly as written (no digits lost, as 99999999999999999999 would be). */
const fitsDouble = (text: string) => (INT.test(text) ? BigInt(Number(text)) === BigInt(text) : decimalKey(text) === decimalKey(String(Number(text))));

/** The narrowest type every non-empty value of a column fits, and a value too precise for a number type if that kept it as text. */
function kindOf(values: string[]): { kind: Kind; tooPrecise?: string } {
  const filled = values.map((v) => v.trim()).filter((v) => v !== '');
  if (filled.length === 0) return { kind: 'string' };
  // Leading zeros (codes, phone numbers) keep a column as text.
  const zeroLed = filled.some((v) => /^[+-]?0\d/.test(v));
  if (!zeroLed && filled.every((v) => INT.test(v) && BigInt(v) >= -(2n ** 63n) && BigInt(v) < 2n ** 63n)) return { kind: 'int64' };
  if (!zeroLed && filled.every((v) => DECIMAL.test(v) && Number.isFinite(Number(v)))) {
    // Numbers with more digits than a DOUBLE keeps (long IDs, account numbers) stay text rather than being rounded.
    const tooPrecise = filled.find((v) => !fitsDouble(v));
    return tooPrecise === undefined ? { kind: 'double' } : { kind: 'string', tooPrecise };
  }
  if (filled.every((v) => /^(true|false)$/i.test(v))) return { kind: 'boolean' };
  return { kind: 'string' };
}

class Bytes {
  parts: number[] = [];
  u32(n: number) { this.parts.push(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255); }
  add(b: ArrayLike<number>) { for (let i = 0; i < b.length; i++) this.parts.push(b[i]!); }
}

/** A column's page body: definition levels (for an optional column), then the non-null values. */
function pageBody(values: (string | null)[], kind: Kind, optional: boolean): Uint8Array {
  const out = new Bytes();
  if (optional) {
    // Definition levels as one bit-packed run of the RLE/bit-packing hybrid, width 1, after a 4-byte length.
    const groups = Math.ceil(values.length / 8);
    const levels: number[] = [];
    let header = groups * 2 + 1;
    while (header >= 0x80) { levels.push((header & 0x7f) | 0x80); header >>>= 7; }
    levels.push(header);
    for (let g = 0; g < groups; g++) {
      let byte = 0;
      for (let b = 0; b < 8; b++) if (values[g * 8 + b] != null) byte |= 1 << b;
      levels.push(byte);
    }
    out.u32(levels.length);
    out.add(levels);
  }
  const present = values.filter((v): v is string => v !== null);
  if (kind === 'boolean') {
    for (let i = 0; i < present.length; i += 8) {
      let byte = 0;
      for (let b = 0; b < 8 && i + b < present.length; b++) if (/^true$/i.test(present[i + b]!.trim())) byte |= 1 << b;
      out.parts.push(byte);
    }
  } else if (kind === 'int64') {
    const view = new DataView(new ArrayBuffer(8));
    for (const v of present) { view.setBigInt64(0, BigInt(v.trim()), true); out.add(new Uint8Array(view.buffer)); }
  } else if (kind === 'double') {
    const view = new DataView(new ArrayBuffer(8));
    for (const v of present) { view.setFloat64(0, Number(v.trim()), true); out.add(new Uint8Array(view.buffer)); }
  } else {
    const encoder = new TextEncoder();
    for (const v of present) { const b = encoder.encode(v); out.u32(b.length); out.add(b); }
  }
  return Uint8Array.from(out.parts);
}

export function writeParquet(header: string[], rows: string[][], options: { emptyAsNull: boolean; types: 'auto' | 'string' }): { bytes: Uint8Array; kinds: Kind[]; tooPrecise: (string | undefined)[] } {
  const found = header.map((_, c) => (options.types === 'string' ? { kind: 'string' as Kind } : kindOf(rows.map((r) => r[c]!))));
  const kinds = found.map((f) => f.kind);
  const file = new Bytes();
  file.add([0x50, 0x41, 0x52, 0x31]);
  const chunks: { offset: number; size: number; kind: Kind; name: string; optional: boolean }[] = [];
  header.forEach((name, c) => {
    const kind = kinds[c]!;
    const values = rows.map((r) => (r[c]!.trim() === '' && (kind !== 'string' || options.emptyAsNull) ? null : r[c]!));
    const optional = values.some((v) => v === null);
    const body = pageBody(values, kind, optional);
    const page = new Thrift()
      .i32(1, 0).i32(2, body.length).i32(3, body.length)
      .struct(5, (t) => t.i32(1, rows.length).i32(2, 0).i32(3, 3).i32(4, 3))
      .end();
    const offset = file.parts.length;
    file.add(page);
    file.add(body);
    chunks.push({ offset, size: page.length + body.length, kind, name, optional });
  });
  const total = chunks.reduce((sum, ch) => sum + ch.size, 0);
  const meta = new Thrift()
    .i32(1, 1)
    .list(2, 12, [undefined, ...chunks], (t, ch) => {
      if (!ch) { t.string(4, 'schema').i32(5, chunks.length); return; }
      t.i32(1, PHYSICAL[ch.kind]).i32(3, ch.optional ? 1 : 0).string(4, ch.name);
      if (ch.kind === 'string') t.i32(6, 0).struct(10, (u) => u.struct(1, () => undefined));
    })
    .i64(3, rows.length)
    .list(4, 12, [0], (t) => {
      t.list(1, 12, chunks, (u, ch) => {
        u.i64(2, ch.offset).struct(3, (m) => m
          .i32(1, PHYSICAL[ch.kind]).list(2, 5, [0, 3], () => undefined).list(3, 8, [ch.name], () => undefined)
          .i32(4, 0).i64(5, rows.length).i64(6, ch.size).i64(7, ch.size).i64(9, ch.offset));
      });
      t.i64(2, total).i64(3, rows.length);
    })
    .string(6, 'gruntkit')
    .end();
  file.add(meta);
  file.u32(meta.length);
  file.add([0x50, 0x41, 0x52, 0x31]);
  return { bytes: Uint8Array.from(file.parts), kinds, tooPrecise: found.map((f) => f.tooPrecise) };
}

export const csvToParquet: Engine = {
  id: 'csv-to-parquet',
  outputsFiles: true,
  params: {
    input: { type: 'text', required: true, description: 'The CSV text; the first row is the header and gives the column names.' },
    delimiter: { type: 'string', default: ',', description: 'Field separator, one character (use \\t for tab).' },
    types: { type: 'enum', values: ['auto', 'string'], default: 'auto', description: 'auto: a column of whole numbers becomes INT64, of numbers DOUBLE, of true/false BOOLEAN, and anything else UTF-8 text (codes with leading zeros, and numbers too long for a DOUBLE to hold exactly, stay text). string: every column is text.' },
    emptyAsNull: { type: 'boolean', default: true, description: 'Write an empty text field as null; off keeps it as an empty string. Empty fields in number and true/false columns are always null.' },
    name: { type: 'string', default: 'data', description: 'Name of the .parquet file, without the extension.' },
  },
  run({ input, delimiter, types, emptyAsNull, name }) {
    const { header, rows } = readTable(String(input), resolveDelimiter(delimiter));
    const seen = new Set<string>();
    for (const h of header) {
      if (h.trim() === '') throw new ToolError('A column has an empty name; every Parquet column needs one');
      if (seen.has(h)) throw new ToolError(`The column name "${h}" appears twice; Parquet column names must be unique`);
      seen.add(h);
    }
    const { bytes, kinds, tooPrecise } = writeParquet(header, rows, { emptyAsNull, types: types as 'auto' | 'string' });
    const kept = header.flatMap((h, i) => (tooPrecise[i] === undefined ? [] : [`${h} (${tooPrecise[i]})`]));
    const note = kept.length ? `Kept as text so no digits are lost: ${kept.join(', ')} ${kept.length === 1 ? 'has' : 'have'} more digits than a DOUBLE holds exactly.` : '';
    const fileName = `${String(name).replace(/^.*[\\/]/, '').replace(/\.parquet$/i, '').replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim() || 'data'}.parquet`;
    const label: Record<Kind, string> = { int64: 'INT64', double: 'DOUBLE', boolean: 'BOOLEAN', string: 'STRING (UTF-8)' };
    return {
      text: [`${fileName}: ${rows.length} row${rows.length === 1 ? '' : 's'}, ${header.length} column${header.length === 1 ? '' : 's'}, uncompressed`, ...header.map((h, i) => `  ${h}: ${label[kinds[i]!]}`)].join('\n'),
      data: { file: fileName, rows: rows.length, columns: header.map((h, i) => ({ name: h, type: label[kinds[i]!] })) },
      files: [{ name: fileName, type: 'application/vnd.apache.parquet', bytes }],
      ...(note ? { note } : {}),
    };
  },
};
