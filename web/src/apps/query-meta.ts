// Names and descriptions of the query playgrounds, kept apart from their code (see index.ts).
import type { AppMeta } from './types.ts';

export const sqlPlaygroundMeta: AppMeta = {
  id: 'sql-playground',
  name: 'SQL Playground',
  description: 'Run SQLite queries in your browser: paste CSV or SQL, or open a .db, .sqlite, .sql or .csv file, see the tables, query them and save the results as CSV or the database as a file.',
  category: 'data',
  keywords: ['sql playground', 'sqlite online', 'run sql in browser', 'sql editor', 'query csv', 'sqlite browser', 'sql.js', 'practice sql'],
};

export const jqPlaygroundMeta: AppMeta = {
  id: 'jq-playground',
  name: 'jq Playground',
  description: 'Try jq filters on JSON in your browser with jq 1.8 itself: paste or open JSON, write a filter, and see the output as you type, with -r, -c, -s, -n and -S.',
  category: 'developer',
  keywords: ['jq playground', 'jq online', 'jqplay', 'jq tester', 'jq filter', 'json query', 'test jq'],
};
