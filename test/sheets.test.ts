import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unzipSync, strFromU8, zipSync } from 'fflate';
import { chartSvg, readChartData } from '../src/engines/data/chart.ts';
import { parseVcards } from '../src/engines/data/vcard.ts';
import { sheetNames, writeXlsx } from '../src/engines/office/xlsx-write.ts';
import { parseXml } from '../src/engines/office/xml.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import '../src/examples/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { ToolError, runTool, type FileData } from '../src/registry.ts';
import { getTool } from '../src/tools.ts';

const platform = await nodePlatform();
const call = (id: string, args: Record<string, unknown>) => runTool(getTool(id)!, args, platform);
const file = (name: string, body: string | Uint8Array, type = 'text/plain'): FileData => ({ name, type, bytes: typeof body === 'string' ? new TextEncoder().encode(body) : body });
const text = (f: FileData) => new TextDecoder().decode(f.bytes);

test('excel-merge keeps values and number formats, and the result reads back', async () => {
  const people = await fixtures['xlsx-data']!(platform);
  const budget = await fixtures['pdf-office-xlsx']!(platform);
  const merged = (await call('excel-merge', { inputs: [people, budget] })).files![0]!;
  const sheet = async (name: string, values = 'stored') => (await call('excel-to-csv', { input: merged, sheet: name, values })).text;
  const first = await call('excel-to-csv', { input: merged });
  assert.deepEqual((first.data as { sheets: string[] }).sheets, ['people - People', 'people - Totals', 'book']);
  assert.equal(await sheet('people - People'), (await call('excel-to-csv', { input: people })).text);
  assert.equal(await sheet('book', 'formatted'), 'Item,Cost,Share\nRent,"1,234.50",62.50%\nFood,740.25,37.50%');
  assert.equal(await sheet('people - People', 'formatted'), (await call('excel-to-csv', { input: people, values: 'formatted' })).text);

  const stacked = (await call('excel-merge', { inputs: [people, budget], mode: 'stack', sheets: '1', sourceColumn: 'from' })).files![0]!;
  assert.equal((await call('excel-to-csv', { input: stacked })).text,
    'from,Name,Joined,Score,Active,Item,Cost,Share\n'
    + 'people.xlsx / People,"Lovelace, Ada",2025-01-01,0.5,TRUE,,,\n'
    + 'people.xlsx / People,Alan,2025-02-01T12:00:00,1234.5678,FALSE,,,\n'
    + 'book.xlsx / Budget,,,,,Rent,1234.5,0.625\n'
    + 'book.xlsx / Budget,,,,,Food,740.25,0.375');
  await assert.rejects(call('excel-merge', { inputs: [people] }), /two or more workbooks/);
  await assert.rejects(call('excel-merge', { inputs: [people, budget], sheets: 'Nope' }), /people\.xlsx: "sheets": there is no sheet "Nope"/);
});

test('the xlsx writer escapes text and makes sheet names valid', async () => {
  const bytes = writeXlsx([{ name: 'A/B', rows: [[{ value: ' lead' }, { value: 'tab\there' }, { value: 'x_x0041_y' }, { value: '#N/A', kind: 'error' }, { value: true }]] }]);
  const parts = unzipSync(bytes);
  assert.ok(parseXml(strFromU8(parts['xl/sharedStrings.xml']!)));
  const back = await call('excel-to-json', { input: file('t.xlsx', bytes), headerRow: false });
  assert.deepEqual(JSON.parse(back.text), [[' lead', 'tab\there', 'x_x0041_y', '#N/A', true]]);
  assert.deepEqual(sheetNames(['Data', 'data', 'x'.repeat(40), 'a:b?c']), ['Data', 'data (2)', 'x'.repeat(31), 'a_b_c']);
});

test('one value at XFD1048576: whole-sheet conversions refuse, the viewer shows a bounded corner', async () => {
  const parts = unzipSync(writeXlsx([{ name: 'Far', rows: [[{ value: 1 }]] }]));
  const sheetPath = Object.keys(parts).find((name) => /worksheets\/sheet1\.xml$/.test(name))!;
  parts[sheetPath] = new TextEncoder().encode('<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
    + '<row r="1"><c r="A1"><v>1</v></c></row><row r="1048576"><c r="XFD1048576"><v>2</v></c></row></sheetData></worksheet>');
  const far = file('far.xlsx', zipSync(parts));
  const started = Date.now();
  await assert.rejects(call('excel-to-csv', { input: far }), /A1:XFD1048576, 1,048,576 rows x 16,384 columns.*over the limit of 5,000,000/);
  await assert.rejects(call('excel-to-json', { input: far }), /over the limit/);
  const view = await call('excel-viewer', { input: far });
  assert.match(view.text, /1048476 more rows not shown/);
  assert.match(view.text, /14384 more columns not shown \(at most 200,000 cells/);
  assert.ok(Date.now() - started < 5000);
});

test('csv-join renames clashing columns and repeats rows for repeated keys', async () => {
  const result = await call('csv-join', { left: 'id,name\n1,a\n2,b', right: 'id,name\n1,x\n1,y', on: 'id' });
  assert.equal(result.text, 'id,name,name_right\n1,a,x\n1,a,y\n2,b,');
  assert.equal((result.data as { multipleMatches: number }).multipleMatches, 1);
  await assert.rejects(call('csv-join', { left: 'a,b\n1,2', right: 'c\n1', on: 'a,b', rightOn: 'c' }), /names 2 columns but "rightOn" names 1/);
});

test('csv-split names files safely and keeps clashing names apart', async () => {
  const result = await call('csv-split', { input: 'k,v\na/b,1\na:b,2\n,3', by: 'column', column: 'k', header: false });
  assert.deepEqual(result.files!.map((f) => f.name), ['part-a_b.csv', 'part-a_b-2.csv', 'part-blank.csv']);
  assert.equal(text(result.files![0]!), 'a/b,1\n');
});

test('vCard reading: 4.0 tel URIs, nested AGENT cards, UTF-16 files', async () => {
  const contacts = parseVcards('BEGIN:VCARD\nVERSION:4.0\nFN:Ada\nTEL;VALUE=uri;TYPE="voice,cell":tel:+1-555-0100\nAGENT:BEGIN:VCARD\nBEGIN:VCARD\nFN:Inner\nEND:VCARD\nEMAIL:ada@example.com\nEND:VCARD\n');
  assert.equal(contacts.length, 1);
  assert.deepEqual(contacts[0]!.phones, [{ type: 'Mobile', value: '+1-555-0100' }]);
  assert.deepEqual(contacts[0]!.emails, [{ type: '', value: 'ada@example.com' }]);
  const utf16 = new Uint8Array([0xff, 0xfe, ...Array.from('BEGIN:VCARD\r\nFN:Zoë\r\nEND:VCARD\r\n').flatMap((ch) => [ch.charCodeAt(0) & 0xff, ch.charCodeAt(0) >> 8])]);
  const csv = await call('vcf-to-csv', { input: file('u.vcf', utf16), layout: 'simple' });
  assert.match(csv.text, /\nZoë,/);
  await assert.rejects(call('vcf-to-csv', { input: file('x.vcf', 'hello') }), (e: unknown) => e instanceof ToolError && /holds no vCard/.test(e.message));
});

test('csv-to-vcf folds long lines at 75 bytes and the result reads back the same', async () => {
  const note = 'Ünïcödé '.repeat(30).trim();
  const vcf = (await call('csv-to-vcf', { input: `Name,Notes,Home Street,Home City,Home Country/Region\nAda Lovelace,${note},1 Long Road,London,UK` })).text;
  for (const line of vcf.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, line);
  const [contact] = parseVcards(vcf);
  assert.equal(contact!.note, note);
  assert.deepEqual(contact!.addresses, [{ type: 'Home', poBox: '', extended: '', street: '1 Long Road', city: 'London', region: '', postalCode: '', country: 'UK' }]);
  // Google CSV back to vCard and to CSV again gives the same table.
  const vcfFile = await fixtures.vcf!(platform);
  const google = (await call('vcf-to-csv', { input: vcfFile })).text;
  const again = (await call('csv-to-vcf', { input: google })).files![0]!;
  assert.equal((await call('vcf-to-csv', { input: again })).text, google);
});

test('charts are well-formed SVG with escaped labels', () => {
  const svg = chartSvg({ kind: 'bar', xLabel: 'a & b', yLabel: '<y>', labels: ['<one>', 'two'], ys: [1, -2] });
  const root = parseXml(svg);
  assert.equal(root.attrs.viewBox, '0 0 760 430');
  assert.ok(svg.includes('&lt;one&gt;: 1'));
  for (const kind of ['pie', 'donut'] as const) assert.ok(parseXml(chartSvg({ kind, xLabel: 'x', yLabel: 'y', labels: ['only'], ys: [5] })));
  assert.deepEqual(readChartData('3, 5, 9', 'auto').rows, [['1', '3'], ['2', '5'], ['3', '9']]);
  assert.deepEqual(readChartData('x;y\n1;2\n3;4', 'auto'), { header: ['x', 'y'], rows: [['1', '2'], ['3', '4']], decimalComma: true, noHeader: false });
  assert.deepEqual(readChartData('1,2\n3,4', 'auto').header, ['column 1', 'column 2']);
});

test('chart-maker draws a scatter plot and checks its columns', async () => {
  const result = await call('chart-maker', { data: 'h,w\n1.5,60\n1.8,80', kind: 'scatter' });
  assert.equal(result.text, 'scatter chart of w against h (chart.svg):\n  1.5, 60\n  1.8, 80');
  await assert.rejects(call('chart-maker', { data: 'a,b\nx,1', y: 'c' }), /there is no column "c"/);
});

test('CSV files keep a byte order mark when the input had one, so Excel still reads them as UTF-8', async () => {
  const bom = [0xef, 0xbb, 0xbf];
  const starts = (f: FileData, bytes: number[]) => bytes.every((b, i) => f.bytes[i] === b);
  const parts = (await call('csv-split', { input: '﻿Stadt,n\nKöln,1\nOslo,2', rows: 1 })).files!;
  assert.equal(parts.length, 2);
  for (const part of parts) assert.ok(starts(part, bom), part.name);
  assert.ok(!starts((await call('csv-split', { input: 'a\n1', rows: 1 })).files![0]!, bom));
  const combined = (await call('csv-combine', { inputs: [file('a.csv', '﻿Name\nKöln'), file('b.csv', 'name\nOslo')] })).files![0]!;
  assert.ok(starts(combined, bom));
  assert.equal(text(combined), 'Name\nKöln\nOslo\n');
  // Outlook's and Excel's CSV import read a file without one in the local code page.
  const vcf = file('c.vcf', 'BEGIN:VCARD\nVERSION:3.0\nFN:José Núñez\nEND:VCARD\n');
  for (const layout of ['outlook', 'google', 'simple']) assert.ok(starts((await call('vcf-to-csv', { input: vcf, layout })).files![0]!, bom), layout);
});
