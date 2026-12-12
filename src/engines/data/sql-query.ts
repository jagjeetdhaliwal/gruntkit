// SQL over your own data with SQLite itself (sql.js: SQLite compiled to WebAssembly, MIT),
// loaded on first use. A database file is opened as it is; CSV files become tables, with
// whole-number and decimal columns stored as numbers (unless a value has a leading zero, like
// the ZIP code 02134, which keeps the column as text); SQL text (a schema and INSERTs, or a
// dump) is run as given. Everything happens in memory: nothing is written back to your files.
import { ToolError, type Engine, type FileData, type ToolResult } from '../../registry.ts';
import { need, type Platform, type SqlDatabase, type SqlJs, type SqlValue } from '../../platform.ts';
import { detectDelimiter } from './chart.ts';
import { readTable, resolveDelimiter, writeCsv } from './csv.ts';
import { maxOf } from '../extremes.ts';

const SQLITE_HEADER = 'SQLite format 3\u0000';
const LOOKS_LIKE_SQL = /^\s*(--|\/\*|create\b|insert\b|begin\b|pragma\b|with\b|select\b|drop\b|alter\b|update\b|delete\b|replace\b)/i;

export const isSqliteFile = (bytes: Uint8Array): boolean => bytes.length >= 100 && new TextDecoder('latin1').decode(bytes.subarray(0, 16)) === SQLITE_HEADER;
export const looksLikeSql = (text: string): boolean => LOOKS_LIKE_SQL.test(text);

/** A table name from a file name: "Sales 2024.csv" becomes sales_2024. */
export function tableNameFor(fileName: string): string {
  const base = fileName.replace(/\.[^.]*$/, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'data';
  return /^[0-9]/.test(base) ? `t_${base}` : base;
}

const quoteName = (name: string): string => `"${name.replaceAll('"', '""')}"`;

const INTEGER = /^[+-]?\d+$/;
const DECIMAL = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
/** A leading zero before another digit (02134, -007.5): an identifier such as a ZIP code, not a number. */
const LEADING_ZERO = /^[+-]?0\d/;
const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;
const isInteger = (v: string): boolean => INTEGER.test(v) && BigInt(v) >= INT64_MIN && BigInt(v) <= INT64_MAX;
const isSafe = (n: bigint): boolean => n >= BigInt(Number.MIN_SAFE_INTEGER) && n <= BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Load CSV text as a table: columns of whole numbers (64-bit) become INTEGER, of other numbers REAL, the rest
 * TEXT; a column with any value written with a leading zero stays TEXT, so codes keep their digits. Empty
 * fields are NULL.
 */
export function loadCsv(db: SqlDatabase, table: string, text: string, delimiter = ''): { table: string; rows: number; columns: string[] } {
  const { header, rows } = readTable(text, delimiter ? resolveDelimiter(delimiter) : detectDelimiter(text));
  const seen = new Map<string, number>();
  const columns = header.map((raw, i) => {
    const name = raw.trim() || `column_${i + 1}`;
    const count = (seen.get(name.toLowerCase()) ?? 0) + 1;
    seen.set(name.toLowerCase(), count);
    return count === 1 ? name : `${name}_${count}`;
  });
  const types = columns.map((_, c) => {
    const values = rows.map((row) => row[c]!.trim()).filter((v) => v !== '');
    if (values.some((v) => LEADING_ZERO.test(v))) return 'TEXT';
    if (values.length && values.every(isInteger)) return 'INTEGER';
    if (values.length && values.every((v) => DECIMAL.test(v))) return 'REAL';
    return 'TEXT';
  });
  db.run(`CREATE TABLE ${quoteName(table)} (${columns.map((name, c) => `${quoteName(name)} ${types[c]}`).join(', ')})`);
  const insert = db.prepare(`INSERT INTO ${quoteName(table)} VALUES (${columns.map(() => '?').join(', ')})`);
  db.run('BEGIN');
  try {
    for (const row of rows) {
      insert.run(row.map((cell, c): SqlValue => {
        const v = cell.trim();
        if (v === '' && types[c] !== 'TEXT') return null;
        if (types[c] === 'INTEGER') { const n = BigInt(v); return isSafe(n) ? Number(n) : n; }
        if (types[c] === 'REAL') return Number(v);
        return cell === '' ? null : cell;
      }));
    }
    db.run('COMMIT');
  } finally {
    insert.free();
  }
  return { table, rows: rows.length, columns };
}

const sqlError = (error: unknown, where: string): ToolError => new ToolError(`${where}: ${error instanceof Error ? error.message : String(error)}`);

export interface Workspace { db: SqlDatabase; loaded: string[] }

/** Open the inputs as one in-memory database: at most one SQLite file, then SQL scripts and CSV files in order. */
export function openWorkspace(sqlite: SqlJs, inputs: { files?: FileData[]; data?: string; tableName?: string; delimiter?: string }): Workspace {
  const files = inputs.files ?? [];
  const databases = files.filter((file) => isSqliteFile(file.bytes));
  if (databases.length > 1) throw new ToolError(`Give at most one SQLite database file; got ${databases.map((f) => f.name).join(', ')}`);
  let db: SqlDatabase;
  try {
    db = new sqlite.Database(databases[0]?.bytes);
    if (databases[0]) db.exec('SELECT count(*) FROM sqlite_master');
  } catch (error) {
    throw sqlError(error, `${databases[0]?.name ?? 'The database'} could not be opened`);
  }
  const loaded = databases.map((f) => `${f.name}: opened as the database`);
  const taken = new Set<string>();
  const load = (name: string, text: string, table: string) => {
    if (looksLikeSql(text)) {
      try { db.exec(text); } catch (error) { throw sqlError(error, `SQL in ${name} failed`); }
      loaded.push(`${name}: ran as SQL`);
      return;
    }
    let unique = table;
    for (let n = 2; taken.has(unique); n++) unique = `${table}_${n}`;
    taken.add(unique);
    try {
      const result = loadCsv(db, unique, text, inputs.delimiter);
      loaded.push(`${name}: table ${unique} (${result.rows} row${result.rows === 1 ? '' : 's'}; ${result.columns.join(', ')})`);
    } catch (error) {
      throw error instanceof ToolError ? new ToolError(`${name}: ${error.message}`) : sqlError(error, `${name} could not be loaded`);
    }
  };
  for (const file of files) {
    if (databases.includes(file)) continue;
    load(file.name, new TextDecoder().decode(file.bytes), tableNameFor(file.name));
  }
  if (inputs.data?.trim()) load('the pasted data', inputs.data, (inputs.tableName ?? '').trim() || 'data');
  return { db, loaded };
}

export interface ResultSet { columns: string[]; rows: SqlValue[][]; total: number; totalCapped: boolean }

/** Most rows counted in one result: an endless query (a recursive CTE with no stop) ends here instead of running out of memory. */
export const COUNT_LIMIT = 1_000_000;

/** An integer read as a bigint: a number when a double holds it exactly, else kept as a bigint. */
const exactInteger = (value: SqlValue): SqlValue => (typeof value === 'bigint' && isSafe(value) ? Number(value) : value);

/**
 * Run one or more statements; every statement that returns rows gives a result set. Integers keep all 64 bits.
 * Each set keeps its first `keep` rows and counts the rest, up to COUNT_LIMIT rows.
 */
export function runQuery(db: SqlDatabase, query: string, keep = COUNT_LIMIT): { sets: ResultSet[]; changed: number } {
  const sets: ResultSet[] = [];
  const statements = db.iterateStatements(query);
  try {
    for (const statement of statements) {
      let set: ResultSet | undefined;
      while (statement.step()) {
        set ??= { columns: statement.getColumnNames(), rows: [], total: 0, totalCapped: false };
        if (set.total === COUNT_LIMIT) { set.totalCapped = true; break; }
        if (set.rows.length < keep) set.rows.push(statement.get(null, { useBigInt: true }).map(exactInteger));
        set.total++;
      }
      if (set) sets.push(set);
    }
    return { sets, changed: db.getRowsModified() };
  } catch (error) {
    statements.return?.();
    throw sqlError(error, 'SQL error');
  }
}

/** A cell as text: NULL, numbers as SQLite prints them, blobs as X'hex'. */
export function cellText(value: SqlValue): string {
  if (value === null) return 'NULL';
  if (value instanceof Uint8Array) return `X'${[...value].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()}'`;
  return String(value);
}

/** A cell for data: blobs as X'hex', integers beyond the safe range as decimal strings (as sqlite-to-csv does). */
const jsonCell = (value: SqlValue): unknown => (value instanceof Uint8Array || typeof value === 'bigint' ? cellText(value) : value);

/** Rows as JSON objects, with integers beyond the safe range written as exact JSON numbers. */
function jsonRows(set: ResultSet): string {
  const marker = '\u0000bigint:';
  const text = JSON.stringify(set.rows.map((row) => Object.fromEntries(set.columns.map((c, i) => {
    const value = row[i]!;
    return [c, typeof value === 'bigint' ? `${marker}${value}` : jsonCell(value)];
  }))), null, 2);
  return text.replace(/"\\u0000bigint:(-?\d+)"/g, '$1');
}

/** A plain text table: numbers right-aligned, everything else left-aligned. */
export function textTable(set: ResultSet): string {
  const cells = [set.columns, ...set.rows.map((row) => row.map(cellText))];
  const numeric = set.columns.map((_, c) => set.rows.length > 0 && set.rows.every((row) => typeof row[c] === 'number' || typeof row[c] === 'bigint' || row[c] === null));
  const widths = set.columns.map((_, c) => maxOf(cells.map((row) => [...row[c]!].length)));
  const line = (row: string[]) => row.map((cell, c) => (numeric[c] ? cell.padStart(widths[c]!) : cell.padEnd(widths[c]!))).join('  ').trimEnd();
  return [line(cells[0]!), widths.map((w) => '-'.repeat(w)).join('  '), ...cells.slice(1).map(line)].join('\n');
}

/** List the tables and views with their columns, for a schema view. */
export function schemaOf(db: SqlDatabase): { name: string; type: string; columns: string[]; rows: number }[] {
  const objects = db.exec("SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name")[0]?.values ?? [];
  return objects.map(([name, type]) => {
    const columns = (db.exec(`PRAGMA table_info(${quoteName(String(name))})`)[0]?.values ?? []).map((row) => String(row[1]));
    const count = Number(db.exec(`SELECT count(*) FROM ${quoteName(String(name))}`)[0]?.values[0]?.[0] ?? 0);
    return { name: String(name), type: String(type), columns, rows: count };
  });
}

export const sqlQuery: Engine = {
  id: 'sql-query',
  params: {
    query: { type: 'text', required: true, description: 'The SQL to run (SQLite syntax), such as SELECT region, sum(amount) FROM data GROUP BY region. Several statements may be separated by semicolons.' },
    data: { type: 'text', default: '', description: 'CSV to query as a table (named by tableName), or SQL text such as CREATE TABLE and INSERT statements to run first.' },
    files: { type: 'file', multiple: true, accept: ['.csv', '.tsv', '.txt', '.sql', '.db', '.sqlite', '.sqlite3'], description: 'Optional files: one SQLite database, and CSV files (each becomes a table named after the file) or .sql scripts.' },
    tableName: { type: 'string', default: 'data', description: 'Table name for CSV given in data.' },
    delimiter: { type: 'string', default: '', description: 'CSV delimiter; empty detects comma, semicolon, tab or bar from the first line.' },
    output: { type: 'enum', values: ['table', 'csv', 'json'], default: 'table', description: 'How to write the rows: an aligned text table, CSV, or JSON objects.' },
    maxRows: { type: 'number', default: 1000, description: 'Most rows to show from each result (1-100000).' },
  },
  async run({ query, data, files, tableName, delimiter, output, maxRows }, platform: Platform): Promise<ToolResult> {
    if (!String(query).trim()) throw new ToolError('The query is empty');
    if (!Number.isInteger(maxRows) || maxRows < 1 || maxRows > 100000) throw new ToolError('maxRows must be a whole number from 1 to 100000');
    const sqlite = await need(platform, 'sqlite')();
    const { db, loaded } = openWorkspace(sqlite, { files: files as FileData[] | undefined, data, tableName, delimiter });
    try {
      const { sets, changed } = runQuery(db, query, maxRows);
      const results = sets.map((set) => ({ ...set, truncated: set.total > set.rows.length }));
      const blocks = results.map((set) => {
        const body = output === 'csv' ? writeCsv([set.columns, ...set.rows.map((row) => row.map((v) => (v === null ? '' : cellText(v))))], ',').replace(/\r?\n$/, '')
          : output === 'json' ? jsonRows(set)
            : textTable(set);
        const total = set.totalCapped ? `more than ${COUNT_LIMIT.toLocaleString('en-US')}` : String(set.total);
        const count = set.truncated ? `(${set.rows.length} of ${total} rows shown${set.totalCapped ? '; counting stopped there' : ''})` : `(${set.total} row${set.total === 1 ? '' : 's'})`;
        return output === 'table' ? `${body}\n${count}` : body;
      });
      const text = blocks.length ? blocks.join('\n\n') : `Done. ${changed} row${changed === 1 ? '' : 's'} changed by the last statement; no statement returned rows.`;
      return {
        text,
        data: {
          results: results.map((set) => ({ columns: set.columns, rows: set.rows.map((row) => row.map(jsonCell)), rowCount: set.total, truncated: set.truncated, ...(set.totalCapped ? { rowCountIsLowerBound: true } : {}) })),
          loaded,
          tables: schemaOf(db).map((t) => t.name),
        },
      };
    } finally {
      db.close();
    }
  },
};
