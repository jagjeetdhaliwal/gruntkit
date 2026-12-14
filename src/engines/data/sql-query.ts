// SQL over your own data with SQLite itself (sql.js: SQLite compiled to WebAssembly, MIT),
// loaded on first use. A database file is opened as it is; CSV files become tables, with
// whole-number and decimal columns stored as numbers (unless a value has a leading zero, like
// the ZIP code 02134, which keeps the column as text), including numbers written with grouping commas
// (1,234.50) or, in a semicolon-separated file, with decimal commas (1,5 or 1.234,5); SQL text (a schema and INSERTs, or a
// dump) is run as given. Everything happens in memory: nothing is written back to your files.
import { ToolError, type Engine, type FileData, type ToolResult } from '../../registry.ts';
import { need, type Platform, type SqlDatabase, type SqlJs, type SqlValue } from '../../platform.ts';
import { detectDelimiter } from './chart.ts';
import { readTable, resolveDelimiter, writeCsv } from './csv.ts';
import { maxOf } from '../extremes.ts';
import { displayWidth } from '../text/shared.ts';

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
/** 1,234 or 1,234.50: commas group thousands, a dot marks decimals. */
const GROUPED = /^[+-]?\d{1,3}(,\d{3})+(\.\d*)?$/;
/** 1,5 or 1.234,5: a comma marks decimals and dots group thousands, as in a semicolon-separated export. */
const DECIMAL_COMMA = /^[+-]?(\d+|\d{1,3}(\.\d{3})+),\d+$/;

/** A number written for people, as plain digits SQLite reads; undefined when it is not one. */
function plainNumber(value: string, decimalComma: boolean): string | undefined {
  if (DECIMAL.test(value)) return value;
  if (!decimalComma && GROUPED.test(value)) return value.replaceAll(',', '');
  if (decimalComma && DECIMAL_COMMA.test(value)) return value.replaceAll('.', '').replace(',', '.');
  return undefined;
}

/**
 * Load CSV text as a table: columns of whole numbers (64-bit) become INTEGER, of other numbers REAL, the rest
 * TEXT; a column with any value written with a leading zero stays TEXT, so codes keep their digits. Numbers
 * written with grouping commas (or decimal commas, when the separator is ;) count as numbers. Empty fields are
 * NULL. `warnings` names text columns holding such formatted numbers, which SQLite arithmetic misreads.
 */
export function loadCsv(db: SqlDatabase, table: string, text: string, delimiter = ''): { table: string; rows: number; columns: string[]; converted: string[]; warnings: string[] } {
  const sep = delimiter ? resolveDelimiter(delimiter) : detectDelimiter(text);
  const decimalComma = sep === ';';
  const { header, rows } = readTable(text, sep);
  const seen = new Map<string, number>();
  const columns = header.map((raw, i) => {
    const name = raw.trim() || `column_${i + 1}`;
    const count = (seen.get(name.toLowerCase()) ?? 0) + 1;
    seen.set(name.toLowerCase(), count);
    return count === 1 ? name : `${name}_${count}`;
  });
  const converted: string[] = [];
  const warnings: string[] = [];
  const plain: (string | undefined)[][] = [];
  const types = columns.map((name, c) => {
    const values = rows.map((row) => row[c]!.trim());
    const numbers = values.map((v) => (v === '' ? '' : plainNumber(v, decimalComma)));
    const filled = numbers.filter((n) => n !== '');
    const formatted = values.findIndex((v, r) => v !== '' && numbers[r] !== undefined && numbers[r] !== v);
    let type = 'TEXT';
    if (!values.some((v) => LEADING_ZERO.test(v)) && filled.length && filled.every((n) => n !== undefined)) {
      type = filled.every((n) => isInteger(n!)) ? 'INTEGER' : filled.every((n) => DECIMAL.test(n!)) ? 'REAL' : 'TEXT';
    }
    if (type !== 'TEXT') {
      plain[c] = numbers;
      if (formatted >= 0) converted.push(`${name} (numbers such as "${values[formatted]}" read as ${numbers[formatted]})`);
    } else if (formatted >= 0) {
      // Kept as text, so sum() and comparisons read "1,234.50" as 1: say so rather than give wrong totals.
      const why = values.findIndex((v, r) => v !== '' && (numbers[r] === undefined || LEADING_ZERO.test(v)));
      warnings.push(`column ${name} is kept as text (because of "${values[why]}", row ${why + 2}), so a number written like "${values[formatted]}" (row ${formatted + 2}) is not read as ${numbers[formatted]} by sum() or comparisons; use ${decimalComma ? `CAST(replace(replace(${quoteName(name)}, '.', ''), ',', '.') AS REAL)` : `CAST(replace(${quoteName(name)}, ',', '') AS REAL)`}`);
    }
    return type;
  });
  db.run(`CREATE TABLE ${quoteName(table)} (${columns.map((name, c) => `${quoteName(name)} ${types[c]}`).join(', ')})`);
  const insert = db.prepare(`INSERT INTO ${quoteName(table)} VALUES (${columns.map(() => '?').join(', ')})`);
  db.run('BEGIN');
  try {
    for (const [r, row] of rows.entries()) {
      insert.run(row.map((cell, c): SqlValue => {
        const v = cell.trim();
        if (v === '' && types[c] !== 'TEXT') return null;
        if (types[c] === 'INTEGER') { const n = BigInt(plain[c]![r]!); return isSafe(n) ? Number(n) : n; }
        if (types[c] === 'REAL') return Number(plain[c]![r]!);
        return cell === '' ? null : cell;
      }));
    }
    db.run('COMMIT');
  } finally {
    insert.free();
  }
  return { table, rows: rows.length, columns, converted, warnings };
}

const sqlError = (error: unknown, where: string): ToolError => new ToolError(`${where}: ${error instanceof Error ? error.message : String(error)}`);

export interface Workspace { db: SqlDatabase; loaded: string[]; warnings: string[] }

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
  const warnings: string[] = [];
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
      loaded.push(`${name}: table ${unique} (${result.rows} row${result.rows === 1 ? '' : 's'}; ${result.columns.join(', ')})${result.converted.length ? `; formatted numbers in ${result.converted.join(', ')}` : ''}`);
      warnings.push(...result.warnings.map((warning) => `${name}: ${warning}`));
    } catch (error) {
      throw error instanceof ToolError ? new ToolError(`${name}: ${error.message}`) : sqlError(error, `${name} could not be loaded`);
    }
  };
  for (const file of files) {
    if (databases.includes(file)) continue;
    load(file.name, new TextDecoder().decode(file.bytes), tableNameFor(file.name));
  }
  if (inputs.data?.trim()) load('the pasted data', inputs.data, (inputs.tableName ?? '').trim() || 'data');
  return { db, loaded, warnings };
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
  const totalChanges = () => Number(db.exec('SELECT total_changes()')[0]?.values[0]?.[0] ?? 0);
  // Counted over the whole query, so rows inserted while loading a CSV are not reported as changed by it.
  const before = totalChanges();
  const statements = db.iterateStatements(query);
  try {
    for (const statement of statements) {
      // A statement with columns gives a result set even when no row matches, so an empty SELECT shows its header.
      const columns = statement.getColumnNames();
      const set: ResultSet | undefined = columns.length ? { columns, rows: [], total: 0, totalCapped: false } : undefined;
      while (statement.step()) {
        if (!set) continue;
        if (set.total === COUNT_LIMIT) { set.totalCapped = true; break; }
        if (set.rows.length < keep) set.rows.push(statement.get(null, { useBigInt: true }).map(exactInteger));
        set.total++;
      }
      if (set) sets.push(set);
    }
    return { sets, changed: totalChanges() - before };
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

/** A cell on one line: line breaks and tabs shown as \n and \t, so a row stays one line. */
const oneLine = (text: string): string => text.replace(/\r\n|\r|\n/g, '\\n').replaceAll('\t', '\\t');

/**
 * A plain text table: numbers right-aligned, everything else left-aligned. Widths are display columns, so CJK
 * text and emoji (two columns each) stay aligned in a monospace font.
 */
export function textTable(set: ResultSet): string {
  const cells = [set.columns, ...set.rows.map((row) => row.map(cellText))].map((row) => row.map(oneLine));
  const numeric = set.columns.map((_, c) => set.rows.length > 0 && set.rows.every((row) => typeof row[c] === 'number' || typeof row[c] === 'bigint' || row[c] === null));
  const widths = set.columns.map((_, c) => maxOf(cells.map((row) => displayWidth(row[c]!))));
  const pad = (cell: string, c: number) => ' '.repeat(widths[c]! - displayWidth(cell));
  const line = (row: string[]) => row.map((cell, c) => (numeric[c] ? pad(cell, c) + cell : cell + pad(cell, c))).join('  ').trimEnd();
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
    const { db, loaded, warnings } = openWorkspace(sqlite, { files: files as FileData[] | undefined, data, tableName, delimiter });
    try {
      let ran: ReturnType<typeof runQuery>;
      try {
        ran = runQuery(db, query, maxRows);
      } catch (error) {
        // Name what is there, since a CSV file's table is named after the file.
        if (error instanceof ToolError && /no such (table|column)/.test(error.message)) {
          const tables = schemaOf(db).map((t) => `${t.name} (${t.rows} row${t.rows === 1 ? '' : 's'}; ${t.columns.join(', ')})`);
          throw new ToolError(`${error.message}. ${tables.length ? `Tables: ${tables.join('; ')}` : 'No tables are loaded: paste CSV or SQL in data, or add a file'}`);
        }
        throw error;
      }
      const { sets, changed } = ran;
      const results = sets.map((set) => ({ ...set, truncated: set.total > set.rows.length }));
      const blocks = results.map((set) => {
        const body = output === 'csv' ? writeCsv([set.columns, ...set.rows.map((row) => row.map((v) => (v === null ? '' : cellText(v))))], ',').replace(/\r?\n$/, '')
          : output === 'json' ? jsonRows(set)
            : textTable(set);
        const total = set.totalCapped ? `more than ${COUNT_LIMIT.toLocaleString('en-US')}` : String(set.total);
        const count = set.truncated ? `(${set.rows.length} of ${total} rows shown${set.totalCapped ? '; counting stopped there' : ''})` : `(${set.total} row${set.total === 1 ? '' : 's'})`;
        return output === 'table' ? `${body}\n${count}` : body;
      });
      const text = blocks.length ? blocks.join('\n\n') : `Done. ${changed} row${changed === 1 ? '' : 's'} changed; no statement returned rows.`;
      return {
        text,
        data: {
          results: results.map((set) => ({ columns: set.columns, rows: set.rows.map((row) => row.map(jsonCell)), rowCount: set.total, truncated: set.truncated, ...(set.totalCapped ? { rowCountIsLowerBound: true } : {}) })),
          loaded,
          tables: schemaOf(db).map((t) => t.name),
          ...(warnings.length ? { warnings } : {}),
        },
        ...(warnings.length ? { note: `Check the numbers: ${warnings.join('; ')}.` } : {}),
      };
    } finally {
      db.close();
    }
  },
};
