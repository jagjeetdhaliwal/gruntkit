// Query playgrounds: SQLite (sql.js) over your own tables, and jq over JSON. Both run the same
// code as the sql-query and jq-filter tools, in this page; nothing is uploaded.
import { cellText, isSqliteFile, openWorkspace, runQuery, schemaOf, type ResultSet } from '../../../src/engines/data/sql-query.ts';
import { jqFlags, jqMessage } from '../../../src/engines/data/jq.ts';
import { writeCsv } from '../../../src/engines/data/csv.ts';
import type { FileData } from '../../../src/registry.ts';
import type { SqlDatabase } from '../../../src/platform.ts';
import { browserPlatform } from '../platform.ts';
import { jqPlaygroundMeta, sqlPlaygroundMeta } from './query-meta.ts';
import type { WebApp } from './types.ts';
import { Scope, button, check, copyButton, field, h, note, row, saveBlob, setStatus, statusLine } from './dom.ts';
import './query.css';

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// ----------------------------------------------------------------------------- SQL

const SAMPLE_DATA = 'id,region,rep,amount\n1,North,Ada,120\n2,South,Bob,80\n3,North,Cy,95\n4,East,Dee,60\n5,South,Eve,45';
const SAMPLE_QUERY = 'SELECT region, count(*) AS deals, sum(amount) AS total\nFROM data\nGROUP BY region\nORDER BY total DESC;';
const SHOW_ROWS = 1000;

const quoteName = (name: string) => `"${name.replace(/"/g, '""')}"`;
const stem = (name: string) => name.replace(/\.[^.]+$/, '') || 'database';

const resultCsv = (set: ResultSet): string => writeCsv([set.columns, ...set.rows.map((r) => r.map((v) => (v === null ? '' : cellText(v))))], ',');

export const sqlPlayground: WebApp = {
  ...sqlPlaygroundMeta,
  mount(root) {
    const scope = new Scope();
    const source = h('textarea', { value: SAMPLE_DATA, spellcheck: false, rows: 7, wrap: 'off' });
    const tableName = h('input', { type: 'text', value: 'data', spellcheck: false, size: 12 });
    const fileInput = h('input', { type: 'file', multiple: true, accept: '.db,.sqlite,.sqlite3,.sql,.csv,.tsv,.txt' });
    const loadStatus = statusLine('');
    const schema = h('ul', { className: 'wa-schema', attrs: { 'aria-label': 'Tables' } });
    const query = h('textarea', { value: SAMPLE_QUERY, spellcheck: false, rows: 6, wrap: 'off' });
    const runStatus = statusLine('');
    const results = h('div', { className: 'wa-results', attrs: { role: 'region', 'aria-label': 'Query results' } });
    let files: FileData[] = [];
    let db: SqlDatabase | undefined;
    let last: ResultSet | undefined;
    let loading = 0;
    // The query last put in the box by the app; while it is unchanged, loading other data replaces it.
    let autoQuery = SAMPLE_QUERY;
    scope.add(() => { db?.close(); db = undefined; });

    const showSchema = () => {
      schema.replaceChildren(...(db ? schemaOf(db) : []).map((t) => h('li', {},
        h('strong', { textContent: t.name }), ` ${t.type === 'view' ? 'view' : `${t.rows} row${t.rows === 1 ? '' : 's'}`}: `, t.columns.join(', '))));
      if (!schema.children.length) schema.append(h('li', { textContent: 'No tables yet.' }));
    };

    const run = () => {
      if (!db) return;
      results.replaceChildren();
      last = undefined;
      let outcome: ReturnType<typeof runQuery>;
      try {
        outcome = runQuery(db, query.value);
      } catch (error) {
        return setStatus(runStatus, errorText(error), 'error');
      }
      showSchema();
      for (const set of outcome.sets) {
        const shown = set.rows.slice(0, SHOW_ROWS);
        const table = h('table', { className: 'wa-table' },
          h('thead', {}, h('tr', {}, ...set.columns.map((c) => h('th', { scope: 'col', textContent: c })))),
          h('tbody', {}, ...shown.map((r) => h('tr', {}, ...r.map((v) => h('td', { className: typeof v === 'number' || typeof v === 'bigint' ? 'num' : v === null ? 'null' : '', textContent: cellText(v) }))))));
        results.append(h('div', { className: 'wa-table-wrap', tabIndex: 0 }, table));
        last = set;
      }
      const sets = outcome.sets;
      if (!sets.length) return setStatus(runStatus, `Done. ${outcome.changed} row${outcome.changed === 1 ? '' : 's'} changed; no statement returned rows.`, 'ok');
      const counts = sets.map((s) => (s.rows.length > SHOW_ROWS ? `${s.rows.length} rows (first ${SHOW_ROWS} shown)` : `${s.rows.length} row${s.rows.length === 1 ? '' : 's'}`));
      setStatus(runStatus, `${sets.length > 1 ? `${sets.length} results: ` : ''}${counts.join(', ')}.`, 'ok');
    };

    const load = async () => {
      const turn = ++loading;
      setStatus(loadStatus, 'Loading SQLite…');
      try {
        // A file named as a database that is not one would otherwise be read as CSV, with a confusing message.
        const fake = files.find((f) => /\.(db|sqlite3?)$/i.test(f.name) && !isSqliteFile(f.bytes));
        if (fake) return setStatus(loadStatus, `${fake.name} is not a SQLite database file.`, 'error');
        const sqlite = await browserPlatform.sqlite!();
        if (scope.done || turn !== loading) return;
        const workspace = openWorkspace(sqlite, { files, data: source.value, tableName: tableName.value });
        db?.close();
        db = workspace.db;
        setStatus(loadStatus, workspace.loaded.length ? `Loaded ${workspace.loaded.join('; ')}.` : 'An empty database: create tables with SQL below.', 'ok');
        if (query.value === autoQuery) {
          const sample = !files.length && source.value === SAMPLE_DATA && tableName.value.trim() === 'data';
          const first = schemaOf(db).sort((a, b) => Number(a.type === 'view') - Number(b.type === 'view'))[0];
          if (sample) autoQuery = SAMPLE_QUERY;
          else if (first) autoQuery = `SELECT * FROM ${quoteName(first.name)} LIMIT 100;`;
          query.value = autoQuery;
        }
        showSchema();
        run();
      } catch (error) {
        if (turn === loading) setStatus(loadStatus, errorText(error), 'error');
      }
    };

    fileInput.addEventListener('change', async () => {
      const picked = [...(fileInput.files ?? [])];
      const read = await Promise.all(picked.map(async (file) => ({ name: file.name, type: file.type || 'application/octet-stream', bytes: new Uint8Array(await file.arrayBuffer()) })));
      if (scope.done) return;
      files = read;
      if (files.length) source.value = '';
      void load();
    });
    scope.on(query, 'keydown', (event: KeyboardEvent) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); run(); }
    });

    root.append(
      h('div', { className: 'wa-cols' },
        h('div', {}, field('Data: CSV or SQL', source, 'CSV becomes a table; SQL (CREATE TABLE, INSERT …) is run as it is.'),
          row(field('Table name for CSV', tableName), field('Or open files (.db, .sqlite, .sql, .csv)', fileInput)),
          row(button('Load data', () => void load(), 'btn-fill')), loadStatus),
        h('div', {}, h('h3', { textContent: 'Tables' }), schema)),
      field('Query', query, 'SQLite syntax. Ctrl+Enter (⌘+Enter) runs it.'),
      row(button('Run query', run, 'btn-fill'),
        copyButton(() => (last ? resultCsv(last) : ''), 'Copy result as CSV'),
        button('Download CSV', () => {
          if (!last) return setStatus(runStatus, 'Run a query that returns rows first.', 'error');
          saveBlob(new Blob([resultCsv(last)], { type: 'text/csv' }), 'query.csv');
        }),
        button('Download database', () => {
          if (!db) return;
          // Named after the database opened, or the one file loaded.
          const from = files.find((f) => isSqliteFile(f.bytes)) ?? (files.length === 1 ? files[0] : undefined);
          saveBlob(new Blob([db.export() as BlobPart], { type: 'application/vnd.sqlite3' }), `${from ? stem(from.name) : 'database'}.sqlite`);
        })),
      runStatus, results,
      note('SQLite runs in this page (sql.js). Changes stay in memory until you download the database; your files are never uploaded or changed.'),
    );
    void load();
    return scope.dispose;
  },
};

// ----------------------------------------------------------------------------- jq

const SAMPLE_JSON = '{\n  "items": [\n    { "name": "tea", "price": 4, "tags": ["hot"] },\n    { "name": "cake", "price": 12, "tags": ["sweet"] },\n    { "name": "pie", "price": 15, "tags": ["sweet", "hot"] }\n  ]\n}';
const SAMPLE_FILTER = '.items[] | select(.price > 10) | {name, price}';

export const jqPlayground: WebApp = {
  ...jqPlaygroundMeta,
  mount(root) {
    const scope = new Scope();
    const filter = h('input', { type: 'text', value: SAMPLE_FILTER, spellcheck: false, className: 'wa-mono' });
    const input = h('textarea', { value: SAMPLE_JSON, spellcheck: false, rows: 14, wrap: 'off' });
    const output = h('pre', { className: 'wa-output', attrs: { role: 'region', 'aria-label': 'jq output', 'aria-live': 'polite' } });
    const status = statusLine('');
    const options = {
      raw: check('Raw strings (-r)'), compact: check('Compact (-c)'), slurp: check('Slurp (-s)'), nullInput: check('Null input (-n)'), sortKeys: check('Sort keys (-S)'),
    };
    const variables = h('input', { type: 'text', value: '', spellcheck: false, placeholder: '{"min": 10}', className: 'wa-mono' });
    const fileInput = h('input', { type: 'file', accept: '.json,.jsonl,.ndjson,.txt,application/json' });
    let turn = 0;

    const run = async () => {
      const mine = ++turn;
      try {
        const flags = jqFlags({ raw: options.raw.input.checked, compact: options.compact.input.checked, slurp: options.slurp.input.checked, nullInput: options.nullInput.input.checked, sortKeys: options.sortKeys.input.checked, variables: variables.value });
        if (!filter.value.trim()) throw new Error('Write a filter; . prints the input unchanged.');
        const result = await browserPlatform.jq!(options.nullInput.input.checked ? 'null' : input.value, filter.value, flags);
        if (scope.done || mine !== turn) return;
        if (result.exitCode !== 0 && result.stderr) {
          output.textContent = '';
          return setStatus(status, jqMessage(result.stderr), 'error');
        }
        output.textContent = result.stdout;
        const lines = result.stdout === '' ? 0 : result.stdout.split('\n').length;
        setStatus(status, `${result.version}: ${lines} line${lines === 1 ? '' : 's'} of output.${result.stderr.trim() ? ` stderr: ${result.stderr.trim()}` : ''}`, 'ok');
      } catch (error) {
        if (mine === turn) { output.textContent = ''; setStatus(status, errorText(error), 'error'); }
      }
    };

    let pending = 0;
    scope.add(() => clearTimeout(pending));
    const schedule = () => { clearTimeout(pending); pending = window.setTimeout(() => void run(), 250); };
    for (const control of [filter, input, variables]) control.addEventListener('input', schedule);
    for (const option of Object.values(options)) option.input.addEventListener('change', schedule);
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      const text = await file.text();
      if (scope.done) return;
      input.value = text;
      schedule();
    });

    root.append(
      field('Filter', filter, 'jq syntax, such as .items[] | .name'),
      row(...Object.values(options).map((o) => o.el)),
      h('div', { className: 'wa-cols wa-jq-cols' },
        h('div', {}, field('JSON input', input, 'One value, or several in a row (JSON Lines).'), field('Or open a JSON file', fileInput), field('Variables as JSON (--argjson)', variables)),
        h('div', {}, h('h3', { textContent: 'Output' }), output, status, row(copyButton(() => output.textContent ?? '', 'Copy output')))),
      note('jq 1.8 compiled to WebAssembly runs in this page; your JSON is never uploaded. It has no access to files or your environment.'),
    );
    void run();
    return scope.dispose;
  },
};
