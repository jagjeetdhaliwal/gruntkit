// Reading SQLite database files directly from their bytes: the schema table, then each table's
// b-tree of rows, with overflow pages, every record type and the three text encodings.
import { zipSync } from 'fflate';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { writeCsv } from './csv.ts';

export type SqlCell = null | number | bigint | string | Uint8Array;
export interface SqliteTable { name: string; sql: string; root: number; columns: string[]; rowidColumn: number; withoutRowid: boolean }
export interface SqliteDb { tables: SqliteTable[]; views: string[]; rows(table: SqliteTable, limit?: number): SqlCell[][] }

const HEADER = 'SQLite format 3\u0000';

/** Open a database: check the header and read the schema. */
export function openSqlite(file: FileData): SqliteDb {
  const bytes = file.bytes;
  const fail = (why: string): never => { throw new ToolError(`${file.name} cannot be read as a SQLite database: ${why}`); };
  if (bytes.length < 100 || new TextDecoder('latin1').decode(bytes.subarray(0, 16)) !== HEADER) fail('it does not start with "SQLite format 3"');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rawSize = view.getUint16(16);
  const pageSize = rawSize === 1 ? 65536 : rawSize;
  if (pageSize < 512 || (pageSize & (pageSize - 1)) !== 0) fail(`the page size ${pageSize} is not valid`);
  const usable = pageSize - bytes[20]!;
  const encoding = view.getUint32(56);
  const decoder = new TextDecoder(encoding === 2 ? 'utf-16le' : encoding === 3 ? 'utf-16be' : 'utf-8');
  const pageCount = Math.floor(bytes.length / pageSize);
  const page = (n: number): number => {
    if (!(n >= 1 && n <= pageCount)) fail(`page ${n} lies beyond the end of the file (it may be cut short)`);
    return (n - 1) * pageSize;
  };

  const varint = (at: number): [bigint, number] => {
    let value = 0n;
    for (let i = 0; i < 8; i++) {
      const b = bytes[at + i]!;
      value = (value << 7n) | BigInt(b & 0x7f);
      if (b < 0x80) return [value, i + 1];
    }
    return [(value << 8n) | BigInt(bytes[at + 8]!), 9];
  };
  const small = (at: number): [number, number] => { const [v, n] = varint(at); return [Number(v), n]; };

  /** The payload of a cell, following its overflow pages. */
  const payload = (at: number, size: number, index: boolean): Uint8Array => {
    const max = index ? Math.floor(((usable - 12) * 64) / 255) - 23 : usable - 35;
    if (size <= max) return bytes.subarray(at, at + size);
    const min = Math.floor(((usable - 12) * 32) / 255) - 23;
    const k = min + ((size - min) % (usable - 4));
    const local = k <= max ? k : min;
    const out = new Uint8Array(size);
    out.set(bytes.subarray(at, at + local));
    let filled = local;
    let next = view.getUint32(at + local);
    let hops = 0;
    while (filled < size) {
      if (next === 0 || ++hops > pageCount) fail('an overflow chain ends early');
      const start = page(next);
      const take = Math.min(usable - 4, size - filled);
      out.set(bytes.subarray(start + 4, start + 4 + take), filled);
      filled += take;
      next = view.getUint32(start);
    }
    return out;
  };

  const record = (data: Uint8Array): SqlCell[] => {
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const local = (at: number): [number, number] => {
      let value = 0;
      for (let i = 0; i < 9; i++) {
        const b = data[at + i]!;
        if (i === 8) return [value * 256 + b, 9];
        value = value * 128 + (b & 0x7f);
        if (b < 0x80) return [value, i + 1];
      }
      return [value, 9];
    };
    const [headerSize, used] = local(0);
    const types: number[] = [];
    for (let at = used; at < headerSize;) { const [t, n] = local(at); types.push(t); at += n; }
    const out: SqlCell[] = [];
    let at = headerSize;
    const int = (n: number): number | bigint => {
      let v = 0n;
      for (let i = 0; i < n; i++) v = (v << 8n) | BigInt(data[at + i]!);
      if (data[at]! & 0x80) v -= 1n << BigInt(n * 8);
      return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v;
    };
    for (const t of types) {
      if (t === 0) out.push(null);
      else if (t >= 1 && t <= 6) { const n = [0, 1, 2, 3, 4, 6, 8][t]!; out.push(int(n)); at += n; }
      else if (t === 7) { out.push(dv.getFloat64(at)); at += 8; }
      else if (t === 8 || t === 9) out.push(t - 8);
      else if (t >= 12 && t % 2 === 0) { const n = (t - 12) / 2; out.push(data.slice(at, at + n)); at += n; }
      else if (t >= 13) { const n = (t - 13) / 2; out.push(decoder.decode(data.subarray(at, at + n))); at += n; }
      else out.push(null);
    }
    return out;
  };

  /** Walk a table b-tree in rowid order, calling `visit` with each row's rowid and record. */
  const walk = (root: number, visit: (rowid: bigint, values: SqlCell[]) => boolean | void) => {
    const seen = new Set<number>();
    const stack = [root];
    // Depth-first in key order: children are pushed right to left.
    while (stack.length) {
      const n = stack.pop()!;
      if (seen.has(n)) fail('the b-tree loops');
      seen.add(n);
      const base = page(n);
      const head = base + (n === 1 ? 100 : 0);
      const type = bytes[head]!;
      const cells = view.getUint16(head + 3);
      const pointers = head + (type === 5 || type === 2 ? 12 : 8);
      if (type === 13) {
        for (let i = 0; i < cells; i++) {
          let at = base + view.getUint16(pointers + i * 2);
          const [size, a] = small(at); at += a;
          const [rowid, b] = varint(at); at += b;
          if (visit(BigInt.asIntN(64, rowid), record(payload(at, size, false))) === false) return;
        }
      } else if (type === 5) {
        const children: number[] = [];
        for (let i = 0; i < cells; i++) children.push(view.getUint32(base + view.getUint16(pointers + i * 2)));
        children.push(view.getUint32(head + 8));
        for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]!);
      } else fail(`page ${n} is not a table page (type ${type})`);
    }
  };

  const schema: { type: string; name: string; root: number; sql: string }[] = [];
  walk(1, (_, values) => { schema.push({ type: String(values[0]), name: String(values[1]), root: Number(values[3] ?? 0), sql: String(values[4] ?? '') }); });
  const tables = schema.filter((s) => s.type === 'table' && !s.name.startsWith('sqlite_')).map((s): SqliteTable => {
    const { columns, rowidColumn } = parseColumns(s.sql);
    return { name: s.name, sql: s.sql, root: s.root, columns, rowidColumn, withoutRowid: /\)\s*WITHOUT\s+ROWID\s*;?\s*$/i.test(s.sql) };
  });
  return {
    tables,
    views: schema.filter((s) => s.type === 'view').map((s) => s.name),
    rows(table, limit = Infinity) {
      if (table.withoutRowid) throw new ToolError(`"${table.name}" is a WITHOUT ROWID table, which this reader does not support`);
      if (table.root === 0) throw new ToolError(`"${table.name}" is a virtual table, which has no rows stored in the file`);
      const out: SqlCell[][] = [];
      walk(table.root, (rowid, values) => {
        const row = table.columns.map((_, i) => (i < values.length ? values[i]! : null));
        // An INTEGER PRIMARY KEY column is the rowid itself, stored as NULL in the record.
        if (table.rowidColumn >= 0 && row[table.rowidColumn] === null) row[table.rowidColumn] = rowid >= BigInt(Number.MIN_SAFE_INTEGER) && rowid <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(rowid) : rowid;
        out.push(row);
        return out.length < limit;
      });
      return out;
    },
  };
}

/** Column names from a CREATE TABLE statement, and which one (if any) is an INTEGER PRIMARY KEY. */
export function parseColumns(sql: string): { columns: string[]; rowidColumn: number } {
  const open = sql.indexOf('(');
  if (open < 0) return { columns: [], rowidColumn: -1 };
  // Split the body on commas outside brackets and quotes.
  const parts: string[] = [];
  let depth = 0, current = '', quote = '';
  for (let i = open + 1; i < sql.length; i++) {
    const ch = sql[i]!;
    if (quote) { current += ch; if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; current += ch; continue; }
    if (ch === '[') { quote = ']'; current += ch; continue; }
    if (ch === '(') depth++;
    if (ch === ')') { if (depth === 0) { parts.push(current); break; } depth--; }
    if (ch === ',' && depth === 0) { parts.push(current); current = ''; continue; }
    current += ch;
  }
  const columns: string[] = [];
  let rowidColumn = -1;
  let tablePk: string[] | undefined;
  for (const raw of parts) {
    const part = raw.trim().replace(/^--[^\n]*\n/gm, '').trim();
    if (/^(CONSTRAINT|PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY)\b/i.test(part)) {
      const pk = /PRIMARY\s+KEY\s*\(([^)]*)\)/i.exec(part);
      if (pk) tablePk = pk[1]!.split(',').map((c) => unquote(c.trim().split(/\s+/)[0]!));
      continue;
    }
    const match = /^("(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|'[^']*'|[^\s]+)\s*(.*)$/s.exec(part);
    if (!match) continue;
    const name = unquote(match[1]!);
    columns.push(name);
    // Only a column declared exactly INTEGER (not INT) and PRIMARY KEY (not DESC) stands for the rowid.
    const rest = match[2]!.trim();
    if (/^INTEGER\b/i.test(rest) && /\bPRIMARY\s+KEY\b/i.test(rest) && !/\bPRIMARY\s+KEY\s+DESC\b/i.test(rest)) rowidColumn = columns.length - 1;
  }
  if (tablePk && tablePk.length === 1) {
    const at = columns.findIndex((c) => c.toLowerCase() === tablePk![0]!.toLowerCase());
    const decl = parts.find((p) => unquote(p.trim().split(/\s+/)[0] ?? '').toLowerCase() === tablePk![0]!.toLowerCase()) ?? '';
    if (at >= 0 && /^\S+\s+INTEGER\b/i.test(decl.trim())) rowidColumn = at;
  }
  return { columns, rowidColumn };
}

function unquote(name: string): string {
  if (/^".*"$/s.test(name)) return name.slice(1, -1).replace(/""/g, '"');
  if (/^`.*`$/s.test(name) || /^\[.*\]$/s.test(name) || /^'.*'$/s.test(name)) return name.slice(1, -1);
  return name;
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** A cell as CSV text: NULL empty, numbers in full, blobs as 0x hex. */
export function cellText(cell: SqlCell): string {
  if (cell === null) return '';
  if (cell instanceof Uint8Array) return `0x${hex(cell)}`;
  return String(cell);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const jsonValue = (cell: SqlCell): unknown => (cell instanceof Uint8Array ? `0x${hex(cell)}` : typeof cell === 'bigint' ? cell.toString() : cell);

export const sqliteToCsv: Engine = {
  id: 'sqlite-to-csv',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.sqlite', '.sqlite3', '.db', '.db3', '.s3db', '.sl3'], description: 'The SQLite database file. Changes still in a separate -wal file are not seen; close the app that has it open first.' },
    table: { type: 'string', default: '', description: 'The table to export; empty exports the first table, and "*" exports every table (as several files).' },
    output: { type: 'enum', values: ['csv', 'json'], default: 'csv', description: 'csv: a header row of column names, NULL as an empty field and blobs as 0x hex. json: an array of objects, NULL as null.' },
    zip: { type: 'boolean', default: false, description: 'With table "*": return one ZIP archive holding a file per table.' },
  },
  run({ input, table: wanted, output, zip }) {
    const file = input as FileData;
    const db = openSqlite(file);
    if (db.tables.length === 0) throw new ToolError(`${file.name} has no tables${db.views.length ? ` (only views: ${db.views.join(', ')})` : ''}`);
    const want = String(wanted).trim();
    const chosen = want === '*' ? db.tables.filter((t) => !t.withoutRowid && t.root !== 0) : [want ? db.tables.find((t) => t.name === want) ?? db.tables.find((t) => t.name.toLowerCase() === want.toLowerCase()) : db.tables[0]];
    // With "*", the tables this reader cannot export are named, not silently left out.
    const skipped = want === '*' ? db.tables.filter((t) => !chosen.includes(t)).map((t) => ({ table: t.name, reason: t.withoutRowid ? 'a WITHOUT ROWID table, which this reader does not support' : 'a virtual table, whose rows are not stored in the file' })) : [];
    const skippedNote = skipped.length ? `Skipped ${skipped.length === 1 ? '1 table' : `${skipped.length} tables`}: ${skipped.map((s) => `${s.table} (${s.reason})`).join('; ')}` : '';
    if (want === '*' && chosen.length === 0) throw new ToolError(`${file.name} has no table this reader can export. ${skippedNote}`);
    if (!chosen[0]) throw new ToolError(`No table named "${want}"; ${file.name} has ${db.tables.map((t) => t.name).join(', ')}`);
    const encoder = new TextEncoder();
    const files: FileData[] = [];
    const counts: { table: string; rows: number; columns: number }[] = [];
    let text = '';
    for (const t of chosen as SqliteTable[]) {
      const rows = db.rows(t);
      counts.push({ table: t.name, rows: rows.length, columns: t.columns.length });
      const safe = t.name.replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_') || 'table';
      let body: string;
      if (output === 'json') {
        body = JSON.stringify(rows.map((row) => Object.fromEntries(t.columns.map((c, i) => [c, jsonValue(row[i]!)]))), null, 2);
        files.push({ name: `${safe}.json`, type: 'application/json', bytes: encoder.encode(`${body}\n`) });
      } else {
        body = writeCsv([t.columns, ...rows.map((row) => row.map(cellText))], ',');
        files.push({ name: `${safe}.csv`, type: 'text/csv', bytes: encoder.encode(body.endsWith('\n') ? body : `${body}\n`) });
      }
      if (!text) text = body;
    }
    const tables = db.tables.map((t) => t.name);
    if (chosen.length > 1 || skipped.length) {
      text = `${counts.length} table${counts.length === 1 ? '' : 's'} exported:\n${counts.map((c) => `  ${c.table}: ${plural(c.rows, 'row')} x ${plural(c.columns, 'column')}`).join('\n')}${skippedNote ? `\n${skippedNote}` : ''}`;
      if (zip) return { text, data: { tables, exported: counts, skipped }, files: [{ name: `${file.name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'database'}.zip`, type: 'application/zip', bytes: zipSync(Object.fromEntries(files.map((f) => [f.name, f.bytes])), { mtime: new Date(1980, 0, 1) }) }] };
    }
    // One table out of several: name the others so a different one can be picked.
    const note = want !== '*' && tables.length > 1 ? `Tables in ${file.name}: ${tables.join(', ')} (${counts[0]!.table} shown). Set "table" to export another, or * for all.` : '';
    return { text, data: { table: counts[0]!.table, rows: counts[0]!.rows, tables, views: db.views, ...(want === '*' ? { skipped } : {}) }, files, ...(note ? { note } : {}) };
  },
};
