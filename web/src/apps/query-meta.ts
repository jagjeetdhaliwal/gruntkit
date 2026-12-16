// Names and descriptions of the query playgrounds, kept apart from their code (see index.ts).
import type { AppMeta } from './types.ts';

export const sqlPlaygroundMeta: AppMeta = {
  id: 'sql-playground',
  name: 'SQL Playground',
  description: 'Run SQLite queries in your browser: paste CSV or SQL, or open a .db, .sqlite, .sql or .csv file, see the tables, query them and save the results as CSV or the database as a file.',
  category: 'data',
  keywords: ['sql playground', 'sqlite online', 'run sql in browser', 'sql editor', 'query csv', 'sqlite browser', 'sql.js', 'practice sql'],
  features: [
    'SQLite (sql.js) running in the page',
    'Paste CSV to make a table, or paste SQL to run as it is',
    'Open several .db, .sqlite, .sql or .csv files at once',
    'Lists every table and view with its columns and row count',
    'Shows the first 1000 rows of each result',
    'Copy a result as CSV',
  ],
  keys: [{ on: ['Enter'], does: 'with Ctrl or Cmd: run the query' }],
  opens: ['.db,.sqlite,.sqlite3,.sql,.csv,.tsv,.txt'],
  saves: ['CSV', 'SQLite'],
};

export const jqPlaygroundMeta: AppMeta = {
  id: 'jq-playground',
  name: 'jq Playground',
  description: 'Try jq filters on JSON in your browser with jq 1.8 itself: paste or open JSON, write a filter, and see the output as you type, with -r, -c, -s, -n and -S.',
  category: 'developer',
  keywords: ['jq playground', 'jq online', 'jqplay', 'jq tester', 'jq filter', 'json query', 'test jq'],
  features: [
    'Runs jq 1.8 compiled to WebAssembly',
    'Output updates as you type',
    'Raw (-r), compact (-c), slurp (-s), null input (-n) and sort keys (-S) options',
    'Variables passed as JSON (--argjson)',
    "Shows jq's own error messages",
    'Copy the output',
  ],
  opens: ['.json,.jsonl,.ndjson,.txt,application/json'],
};
