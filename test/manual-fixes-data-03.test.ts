// Regression tests for the by-hand review of the data and statistics tools (test/manual/batches/tools-data-03.json):
// the notes shown on the page, which the probe cases cannot check.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import '../src/examples/index.ts';
import { fixtures } from '../src/examples/fixtures.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args, await nodePlatform());
};

test('sql-insert-to-csv says when positional rows were lined up with named columns', async () => {
  const result = await call('sql-insert-to-csv', { input: 'INSERT INTO t VALUES (1,2,3); INSERT INTO t (a) VALUES (4);' });
  assert.equal(result.text, 'a,column2,column3\n1,2,3\n4,,');
  assert.match(result.note ?? '', /placed by position/);
  // With a CREATE TABLE the names are known, so there is nothing to warn about.
  const named = await call('sql-insert-to-csv', { input: 'CREATE TABLE t (a int, b int); INSERT INTO t VALUES (1,2); INSERT INTO t (b) VALUES (3);' });
  assert.equal(named.text, 'a,b\n1,2\n,3');
  assert.equal(named.note, undefined);
});

test('sqlite-to-csv names the other tables when one is exported', async () => {
  const result = await call('sqlite-to-csv', { input: await fixtures['sqlite-books']!(await nodePlatform()) });
  assert.match(result.note ?? '', /^Tables in books\.db: books, tags \(books shown\)/);
});

test('csv-to-parquet says which column was kept as text to keep its digits', async () => {
  const result = await call('csv-to-parquet', { input: 'order,qty\n99999999999999999999,1' });
  assert.match(result.note ?? '', /order \(99999999999999999999\) has more digits than a DOUBLE holds/);
});

test('email-list-cleaner shows what it dropped and corrected', async () => {
  const result = await call('email-list-cleaner', { input: 'jane@gmial.com\nnot-an-email\n"quoted local"@example.com', fixTypos: true });
  assert.equal(result.text, 'jane@gmail.com\n"quoted local"@example.com');
  assert.match(result.note ?? '', /1 invalid entry removed: not-an-email \(no @\)/);
  assert.match(result.note ?? '', /Typos fixed: jane@gmial\.com -> jane@gmail\.com/);
});

test('ics-to-csv warns that Google and Outlook CSV keep only the first of a repeating event', async () => {
  const ics = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:r\r\nDTSTART:20250610T100000Z\r\nRRULE:FREQ=MONTHLY\r\nSUMMARY:Board\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
  const result = await call('ics-to-csv', { input: ics, layout: 'outlook' });
  assert.match(result.note ?? '', /^1 repeating event was written as the first occurrence only: Outlook CSV import cannot hold repeats/);
});

test('ics-event-generator sums up the event above the file text', async () => {
  const result = await call('ics-event-generator', { title: 'Book club', start: '2025-05-07 19:00', end: '20:30', timezone: 'Europe/London', reminder: 30, repeat: 'monthly', count: 6, stamp: '2025-01-01T00:00:00Z' });
  assert.equal(result.note, 'Book club: Wed 7 May 2025 19:00–20:30 (Europe/London), every month, 6 times, reminder 30 minutes before');
  assert.match(result.text, /^BEGIN:VCALENDAR\r\n/);
});
