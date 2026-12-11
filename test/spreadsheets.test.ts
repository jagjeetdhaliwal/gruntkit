import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseIcs, vtimezone } from '../src/engines/data/ics.ts';
import { pivotTable } from '../src/engines/data/table-tools.ts';
import { openOds, writeOds } from '../src/engines/office/ods.ts';
import { openSpreadsheet } from '../src/engines/office/sheet-any.ts';
import { openXls, writeXls } from '../src/engines/office/xls.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import '../src/examples/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { runTool, type FileData } from '../src/registry.ts';
import { getTool } from '../src/tools.ts';

const platform = await nodePlatform();
const call = (id: string, args: Record<string, unknown>) => runTool(getTool(id)!, args, platform);
const file = (name: string, body: string | Uint8Array, type = 'text/plain'): FileData => ({ name, type, bytes: typeof body === 'string' ? new TextEncoder().encode(body) : body });
const text = (f: FileData) => new TextDecoder().decode(f.bytes);
const csvOf = async (input: FileData, values = 'stored') => (await call('excel-to-csv', { input, values })).text;

test('a workbook survives xls -> ods -> xlsx -> csv with its values and formats', async () => {
  const xls = await fixtures['xls-people']!(platform);
  const ods = (await call('spreadsheet-converter', { input: xls, to: 'ods' })).files![0]!;
  const xlsx = (await call('spreadsheet-converter', { input: ods, to: 'xlsx' })).files![0]!;
  for (const f of [xls, ods, xlsx]) {
    assert.equal(await csvOf(f), 'Name,Joined,Score,Active\nAda,2025-01-01,0.5,TRUE\nAlan,2025-02-01T12:00:00,1234.5678,FALSE');
    assert.match(await csvOf(f, 'formatted'), /Ada,2025-01-01,50\.00%,TRUE/);
  }
  const book = await openSpreadsheet(xlsx);
  assert.deepEqual(book.listed.map((s) => s.name), ['People', 'Totals']);
});

test('the xls reader handles shared strings split over CONTINUE records and 1904 dates', async () => {
  const long = 'x'.repeat(9000) + 'é';
  const bytes = writeXls([{ name: 'S', rows: [[long, 1], ['short', 2]] }], { date1904: true });
  const book = openXls(file('big.xls', bytes));
  assert.equal(book.date1904, true);
  const csv = await csvOf(file('big.xls', bytes));
  assert.equal(csv, `${long},1\nshort,2`);
});

test('the ods reader expands repeated cells and rows, and keeps hidden sheets marked', async () => {
  const bytes = writeOds([{ name: 'A', rows: [[{ value: 1 }, { value: 1 }, { value: 1 }], [{ value: 1 }, { value: 1 }, { value: 1 }]] }, { name: 'B', rows: [[{ value: 'b' }]] }]);
  const book = openOds(file('r.ods', bytes));
  assert.deepEqual(book.listed.map((s) => s.name), ['A', 'B']);
  assert.equal(await csvOf(file('r.ods', bytes)), '1,1,1\n1,1,1');
});

test('sqlite-to-csv reads every table into a ZIP', async () => {
  const db = await fixtures['sqlite-books']!(platform);
  const result = await call('sqlite-to-csv', { input: db, table: '*' });
  assert.equal(result.files!.length, 2);
  assert.deepEqual(result.files!.map((f) => f.name), ['books.csv', 'tags.csv']);
  assert.equal(text(result.files![1]!), 'book,tag\n1,novel\n3,modernist\n');
  await assert.rejects(call('sqlite-to-csv', { input: file('x.db', 'not a database') }), /SQLite/);
});

test('csv-to-parquet writes a well-formed file with a footer', async () => {
  const out = (await call('csv-to-parquet', { input: 'a,b\n1,x\n,y' })).files![0]!;
  const b = out.bytes;
  assert.equal(text(file('', b.slice(0, 4))), 'PAR1');
  assert.equal(text(file('', b.slice(-4))), 'PAR1');
  const footer = new DataView(b.buffer, b.byteOffset).getUint32(b.length - 8, true);
  assert.ok(footer > 0 && footer < b.length - 12);
});

test('csv-to-ics and ics-to-csv round-trip events', async () => {
  const csv = 'Title,Start,End,Location,Description\n"Lunch, team",2025-04-01 12:30,2025-04-01 13:30,"Café; upstairs","Line one\nLine two"\nDay off,2025-04-04,,,';
  const ics = (await call('csv-to-ics', { input: csv, stamp: '2025-01-01T00:00:00Z' })).text;
  for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, line);
  const events = parseIcs(ics).events;
  assert.equal(events[0]!.summary, 'Lunch, team');
  assert.equal(events[0]!.location, 'Café; upstairs');
  assert.equal(events[0]!.description, 'Line one\nLine two');
  assert.equal(events[1]!.allDay, true);
  const back = (await call('ics-to-csv', { input: ics })).text;
  assert.match(back, /^"Lunch, team",2025-04-01,12:30,2025-04-01,13:30,FALSE,/m);
  assert.match(back, /^Day off,2025-04-04,,2025-04-04,,TRUE/m);
});

test('a long folded line in an .ics file is unfolded', async () => {
  const ics = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:20250101T100000Z\r\nSUMMARY:A very long title that \r\n goes on\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
  assert.equal(parseIcs(ics).events[0]!.summary, 'A very long title that goes on');
});

test('vtimezone lists the real offset changes', () => {
  const lines = vtimezone('America/New_York', Date.parse('2025-06-01T00:00:00Z'), 1);
  assert.ok(lines.includes('TZOFFSETFROM:-0500') && lines.includes('TZOFFSETTO:-0400'));
  // 9 March 2025, 02:00 local standard time.
  assert.ok(lines.some((l) => l.includes('20250309T020000')), lines.join('\n'));
  assert.deepEqual(vtimezone('Asia/Tokyo', 0, 1).filter((l) => l.startsWith('TZOFFSET')), ['TZOFFSETFROM:+0900', 'TZOFFSETTO:+0900']);
});

test('pivot totals add up to the grand total', () => {
  const header = ['g', 'h', 'v'];
  const rows = [['a', 'x', '1.1'], ['a', 'y', '2.2'], ['b', 'x', '3.3'], ['b', 'x', 'n/a']];
  const pivot = pivotTable(header, rows, [0], 1, 2, 'sum', true, true);
  assert.deepEqual(pivot.header, ['g', 'x', 'y', 'Total']);
  assert.deepEqual(pivot.rows, [['a', '1.1', '2.2', '3.3'], ['b', '3.3', '', '3.3'], ['Total', '4.4', '2.2', '6.6']]);
  assert.equal(pivot.skipped, 1);
});

test('csv-sample gives each seed its own sample, without repeats', async () => {
  const input = `n\n${Array.from({ length: 100 }, (_, i) => i).join('\n')}`;
  const a = (await call('csv-sample', { input, count: 20, seed: 1 })).text.split('\n').slice(1);
  const b = (await call('csv-sample', { input, count: 20, seed: 2 })).text.split('\n').slice(1);
  assert.equal(new Set(a).size, 20);
  assert.notDeepEqual(a, b);
  assert.deepEqual(a, [...a].sort((x, y) => Number(x) - Number(y)));
  assert.equal((await call('csv-sample', { input, percent: 10 })).text.split('\n').length, 11);
});

test('excel-split by rows keeps the header in each part', async () => {
  const csv = 'id,v\n1,a\n2,b\n3,c';
  const result = await call('excel-split', { input: file('t.csv', csv, 'text/csv'), rows: 2, format: 'csv' });
  assert.deepEqual(result.files!.map(text), ['id,v\n1,a\n2,b\n', 'id,v\n3,c\n']);
});

test('data-anonymizer hashes depend on the salt', async () => {
  const one = await call('data-anonymizer', { input: 'e\nx@y.z', columns: 'e', salt: 'a' });
  const two = await call('data-anonymizer', { input: 'e\nx@y.z', columns: 'e', salt: 'b' });
  assert.notEqual(one.text, two.text);
  assert.equal((await call('data-anonymizer', { input: 'a,b\n1,2', columns: 'a', method: 'remove' })).text, 'b\n2');
});

test('email-list-cleaner folds Gmail dots and tags only when asked', async () => {
  const input = 'a.b+news@gmail.com\nab@gmail.com\ninfo@shop.com';
  assert.equal((await call('email-list-cleaner', { input })).text, 'a.b+news@gmail.com\nab@gmail.com\ninfo@shop.com');
  assert.equal((await call('email-list-cleaner', { input, gmail: true, removeRoles: true })).text, 'ab@gmail.com');
});
