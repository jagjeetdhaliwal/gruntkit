// Two apps on DuckDB-wasm (see duckdb.ts): SQL over CSV files, and a Parquet viewer. Files are
// read into DuckDB's in-memory file system in this tab; nothing is uploaded.
import type { Table } from 'apache-arrow';
import { Scope, button, field, filePicker, formatBytes, h, note, row, saveBlob, select, setStatus, statusLine } from './dom.ts';
import { FILES, cellText, ident, literal, openDuck, type Duck } from './duckdb.ts';
import { csvSqlQueryMeta, parquetViewerMeta } from './meta.ts';
import type { WebApp } from './types.ts';

const SHOW_ROWS = 500;

/** A result table of at most SHOW_ROWS rows, numbers right-aligned. Rows are numbered from first + 1. */
function tableOf(result: Table, first = 0): HTMLElement {
  const names = result.schema.fields.map((f) => f.name);
  const types = result.schema.fields.map((f) => String(f.type));
  const numeric = types.map((type) => /^(Int|Uint|Float|Decimal)/.test(type));
  const rows = result.toArray().slice(0, SHOW_ROWS) as Record<string, unknown>[];
  return h('div', { className: 'wa-table-wrap', tabIndex: 0, attrs: { role: 'region', 'aria-label': 'Result rows' } },
    h('table', { className: 'wa-table' },
      h('thead', {}, h('tr', {}, h('th', { textContent: '#' }), ...names.map((name) => h('th', { textContent: name, attrs: { scope: 'col' } })))),
      h('tbody', {}, ...rows.map((r, i) => h('tr', {}, h('th', { textContent: String(first + i + 1), attrs: { scope: 'row' } }),
        ...names.map((name, c) => h('td', { textContent: cellText((r as Record<string, unknown>)[name], types[c]), className: numeric[c] ? 'num' : '' })))))));
}

/** Run `sql` and write the whole result to CSV through DuckDB's own writer. */
async function resultCsv({ db, conn }: Duck, sql: string): Promise<Uint8Array> {
  const out = `${FILES}result-${crypto.randomUUID()}.csv`;
  await conn.query(`COPY (${sql.trim().replace(/;\s*$/, '')}) TO ${literal(out)} (FORMAT csv, HEADER true)`);
  try {
    return await db.copyFileToBuffer(out);
  } finally {
    await db.dropFile(out).catch(() => undefined);
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error: /, '');

/** A query error with DuckDB's "LINE n: … ^" pointer said once, not twice. */
const queryMessage = (error: unknown) => message(error).replace(/(LINE \d+:[^\n]*\n *\^)(?:\s*\1)+/g, '$1');

/** Why an added file could not be loaded, without DuckDB's internal file path and option dump. */
function addMessage(fileName: string, error: unknown): string {
  const text = message(error);
  if (/sniff/i.test(text)) return `${fileName} could not be read as CSV: no consistent delimiter or columns were found. Check that it is a text CSV or TSV file.`;
  return `${fileName} could not be loaded: ${text.split('\n')[0]!.replace(new RegExp(`"?${FILES}[^"\\s]*"?`, 'g'), fileName)}`;
}

/** Why a file could not be opened as Parquet, without DuckDB's internal file path and SQL. */
function parquetMessage(fileName: string, error: unknown): string {
  const text = message(error);
  if (/magic bytes|too small/i.test(text)) return `${fileName} is not a Parquet file (it has no Parquet footer). If it is a CSV, open it in Query CSV with SQL.`;
  const first = text.split('\n')[0]!.replace(new RegExp(`'?"?${FILES}[^'"\\s]*'?"?`, 'g'), fileName);
  return `${fileName} could not be read as Parquet: ${first}`;
}

const SAMPLE = `city,country,population,area_km2
London,GB,8866180,1572
Paris,FR,2102650,105
Berlin,DE,3878100,891
Madrid,ES,3332035,604
Rome,IT,2746984,1285
Lisbon,PT,567131,100
Dublin,IE,592713,118
`;

/** A table name from a file name: letters, digits and underscores, not starting with a digit. */
const tableName = (file: string, taken: Set<string>) => {
  let base = file.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'data';
  if (/^\d/.test(base)) base = `t_${base}`;
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}_${n}`;
  return name;
};

export const csvSqlQuery: WebApp = {
  ...csvSqlQueryMeta,
  mount(root) {
    const scope = new Scope();
    const status = statusLine('Add CSV files, or use the sample table "cities", then run a query.');
    // Keep the line breaks of a SQL error, so the ^ under "LINE 1:" points at the right place.
    status.style.whiteSpace = 'pre-wrap';
    const sql = h('textarea', { rows: 6, spellcheck: false, autocapitalize: 'off', autocomplete: 'off', value: 'SELECT country, city, population\nFROM cities\nWHERE population > 2000000\nORDER BY population DESC;' });
    const tablesList = h('ul', { className: 'wa-sql-tables' });
    const output = h('div');
    const tables = new Map<string, { file: string; columns: string }>();
    let duck: Duck | undefined;
    const say = (text: string) => setStatus(status, text);

    const ready = async () => (duck ??= await openDuck(say));

    const addTable = async (fileName: string, bytes: Uint8Array) => {
      const d = await ready();
      const name = tableName(fileName, new Set(tables.keys()));
      const stored = `${FILES}${name}-${crypto.randomUUID()}${/\.tsv$/i.test(fileName) ? '.tsv' : '.csv'}`;
      await d.db.registerFileBuffer(stored, bytes);
      await d.conn.query(`CREATE OR REPLACE TABLE ${ident(name)} AS SELECT * FROM read_csv(${literal(stored)}, auto_detect = true, sample_size = -1)`);
      const columns = (await d.conn.query(`DESCRIBE ${ident(name)}`)).toArray().map((r) => `${cellText((r as { column_name: unknown }).column_name)} ${cellText((r as { column_type: unknown }).column_type)}`).join(', ');
      const count = cellText((await d.conn.query(`SELECT count(*) AS n FROM ${ident(name)}`)).toArray()[0]?.n);
      await d.db.dropFile(stored).catch(() => undefined);
      tables.set(name, { file: fileName, columns });
      tablesList.replaceChildren(...[...tables].map(([t, info]) => h('li', {}, h('code', { textContent: t }), ` (${info.file}): ${info.columns}`)));
      say(`Loaded ${fileName} as table ${name}: ${count} rows.`);
    };

    // Files are added one at a time, in the order they were chosen.
    let queue: Promise<unknown> = Promise.resolve();
    const add = (file: File) => {
      queue = queue.then(async () => addTable(file.name, new Uint8Array(await file.arrayBuffer()))).catch((error: unknown) => setStatus(status, addMessage(file.name, error), 'error'));
    };

    let lastSql = '';
    const run = async () => {
      const query = sql.value.trim();
      if (!query) return;
      await queue;
      try {
        if (tables.size === 0) await addTable('cities.csv', new TextEncoder().encode(SAMPLE));
        const d = await ready();
        say('Running…');
        const started = performance.now();
        const result = await d.conn.query(query);
        const ms = Math.round(performance.now() - started);
        lastSql = query;
        download.disabled = result.numCols === 0;
        output.replaceChildren(result.numCols ? tableOf(result) : '');
        setStatus(status, `${result.numRows.toLocaleString('en-GB')} row${result.numRows === 1 ? '' : 's'} in ${ms} ms${result.numRows > SHOW_ROWS ? `; the first ${SHOW_ROWS} are shown, the CSV download has them all` : ''}.`, 'ok');
      } catch (error) {
        output.replaceChildren();
        download.disabled = true;
        setStatus(status, queryMessage(error), 'error');
      }
    };

    const download = button('Download result as CSV', async () => {
      if (!duck || !lastSql) return;
      try {
        saveBlob(new Blob([await resultCsv(duck, lastSql) as BlobPart], { type: 'text/csv' }), 'query-result.csv');
      } catch (error) {
        setStatus(status, message(error), 'error');
      }
    });
    download.disabled = true;

    const picker = filePicker('Add CSV or TSV files (each becomes a table named after the file)', '.csv,.tsv,.txt,text/csv', add);
    const input = picker.querySelector('input');
    if (input) input.multiple = true;
    scope.on(input ?? picker, 'change', () => {
      // filePicker hands over the first file; the others are added here.
      for (const file of [...(input?.files ?? [])].slice(1)) add(file);
    });
    sql.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void run(); }
    });

    root.append(
      picker,
      h('h3', { textContent: 'Tables' }), tablesList,
      h('div', { className: 'wa-editor' }, field('SQL (DuckDB dialect)', sql)),
      row(button('Run query', () => void run(), 'primary'), download),
      status, output,
      note('Queries run in DuckDB compiled to WebAssembly, in this tab. Your files are read here and never uploaded. DuckDB (about 8 MB) is downloaded once, the first time you run a query. Ctrl+Enter (or ⌘+Enter) runs the query.'),
    );
    return scope.dispose;
  },
};

export const parquetViewer: WebApp = {
  ...parquetViewerMeta,
  mount(root) {
    const scope = new Scope();
    const status = statusLine('Open a Parquet file to see its columns and rows.');
    const schema = h('div');
    const output = h('div');
    const pageSize = select([['50', '50 rows'], ['100', '100 rows'], ['500', '500 rows']], '100');
    let duck: Duck | undefined;
    let source = '';
    let fileName = '';
    let total = 0;
    let offset = 0;

    const prev = button('Previous', () => void show(offset - Number(pageSize.value)));
    const next = button('Next', () => void show(offset + Number(pageSize.value)));
    const csv = button('Download as CSV', async () => {
      if (!duck || !source) return;
      try {
        setStatus(status, 'Writing CSV…');
        const bytes = await resultCsv(duck, `SELECT * FROM read_parquet(${literal(source)})`);
        saveBlob(new Blob([bytes as BlobPart], { type: 'text/csv' }), `${fileName.replace(/\.parquet$/i, '') || 'data'}.csv`);
        setStatus(status, `Saved ${total.toLocaleString('en-GB')} rows as CSV (${formatBytes(bytes.length)}).`, 'ok');
      } catch (error) {
        setStatus(status, message(error), 'error');
      }
    });
    for (const b of [prev, next, csv]) b.disabled = true;

    async function show(from: number) {
      if (!duck || !source) return;
      const size = Number(pageSize.value);
      offset = Math.max(0, Math.min(from, Math.max(0, total - 1)));
      const result = await duck.conn.query(`SELECT * FROM read_parquet(${literal(source)}) LIMIT ${size} OFFSET ${offset}`);
      output.replaceChildren(tableOf(result, offset));
      prev.disabled = offset === 0;
      next.disabled = offset + size >= total;
      setStatus(status, total === 0 ? 'The file has no rows.' : `Rows ${(offset + 1).toLocaleString('en-GB')} to ${Math.min(total, offset + size).toLocaleString('en-GB')} of ${total.toLocaleString('en-GB')}.`, 'ok');
    }
    scope.on(pageSize, 'change', () => void show(0));

    const open = async (file: File) => {
      try {
        duck ??= await openDuck((text) => setStatus(status, text));
        if (source) await duck.db.dropFile(source).catch(() => undefined);
        fileName = file.name;
        source = `${FILES}${crypto.randomUUID()}.parquet`;
        await duck.db.registerFileBuffer(source, new Uint8Array(await file.arrayBuffer()));
        const columns = (await duck.conn.query(`DESCRIBE SELECT * FROM read_parquet(${literal(source)})`)).toArray() as { column_name: unknown; column_type: unknown }[];
        total = Number((await duck.conn.query(`SELECT count(*) AS n FROM read_parquet(${literal(source)})`)).toArray()[0]?.n ?? 0);
        schema.replaceChildren(
          h('p', {}, h('strong', { textContent: file.name }), ` · ${formatBytes(file.size)} · ${total.toLocaleString('en-GB')} rows · ${columns.length} columns`),
          h('details', {}, h('summary', { textContent: 'Columns and types' }),
            h('ul', { className: 'wa-sql-tables' }, ...columns.map((c) => h('li', {}, h('code', { textContent: cellText(c.column_name) }), ` ${cellText(c.column_type)}`)))));
        csv.disabled = false;
        await show(0);
      } catch (error) {
        // The file that would not open is let go, so its bytes do not stay in DuckDB's memory for the rest of the tab.
        if (duck && source) await duck.db.dropFile(source).catch(() => undefined);
        source = '';
        schema.replaceChildren();
        output.replaceChildren();
        for (const b of [prev, next, csv]) b.disabled = true;
        setStatus(status, parquetMessage(file.name, error), 'error');
      }
    };

    root.append(
      filePicker('Open a Parquet file', '.parquet,.parq,application/vnd.apache.parquet', (file) => void open(file)),
      schema,
      row(prev, next, field('Page size', pageSize), csv),
      status, output,
      note('The file is read by DuckDB compiled to WebAssembly, in this tab, and never uploaded. DuckDB (about 8 MB) is downloaded once, the first time you open a file.'),
    );
    return scope.dispose;
  },
};
