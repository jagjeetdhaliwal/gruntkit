// Examples for the spreadsheet, table, contact and calendar tools added in the second data wave.
import { writeOds } from '../engines/office/ods.ts';
import { writeXls } from '../engines/office/xls.ts';
import { writeXlsx } from '../engines/office/xlsx-write.ts';
import { addFixture } from './fixtures.ts';
import type { Examples } from './types.ts';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const file = (name: string, type: string, bytes: Uint8Array) => async () => ({ name, type, bytes });
const text = (name: string, type: string, body: string) => file(name, type, new TextEncoder().encode(body));

// The same small table three ways: Excel 97-2003, OpenDocument, and a newer copy with changes.
addFixture('xls-people', file('people.xls', 'application/vnd.ms-excel', writeXls([
  { name: 'People', rows: [['Name', 'Joined', 'Score', 'Active'], ['Ada', 45658, 0.5, true], ['Alan', 45689.5, 1234.5678, false]] },
  { name: 'Totals', rows: [['Total', 2]] },
], { formats: [undefined, 'yyyy-mm-dd', '0.00%'] })));
addFixture('ods-people', file('people.ods', 'application/vnd.oasis.opendocument.spreadsheet', writeOds([
  { name: 'People', rows: [[{ value: 'Name' }, { value: 'Joined' }, { value: 'Score' }], [{ value: 'Ada' }, { value: 45658, format: 'yyyy-mm-dd' }, { value: 0.5, format: '0%' }], [{ value: 'Grace' }, { value: 45700, format: 'yyyy-mm-dd' }, { value: 0.875, format: '0%' }]] },
])));
const SALES_ROWS = [['id', 'region', 'rep', 'amount'], [1, 'North', 'Ada', 120], [2, 'South', 'Bob', 80], [3, 'North', 'Cy', 95], [4, 'East', 'Dee', 60]];
const cells = (rows: (string | number)[][]) => rows.map((r) => r.map((value) => ({ value })));
addFixture('xlsx-sales', file('sales.xlsx', XLSX, writeXlsx([{ name: 'Sales', rows: cells(SALES_ROWS) }])));
addFixture('xlsx-sales-new', file('sales-new.xlsx', XLSX, writeXlsx([{ name: 'Sales', rows: cells([['id', 'region', 'rep', 'amount'], [1, 'North', 'Ada', 125], [3, 'North', 'Cy', 95], [4, 'West', 'Dee', 60], [5, 'South', 'Eve', 30]]) }])));

// A SQLite database made with the sqlite3 command-line program (page size 512):
// CREATE TABLE books(id INTEGER PRIMARY KEY, title TEXT NOT NULL, year INT, price REAL); three books;
// CREATE TABLE tags(book INT, tag TEXT); two tags; CREATE VIEW recent AS SELECT * FROM books WHERE year > 1900.
const SQLITE = 'U1FMaXRlIGZvcm1hdCAzAAIAAQEMQCAgAAAABgAAAAMAAAAAAAAAAAAAAAQAAAAEAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAG'
  + 'AC6N+A0AAAADAPcAAYYBSwD3AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
  + 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFIDBxUZGQiBA3ZpZXdyZWNlbnRyZWNlbnRDUkVBVEUgVklFVyByZWNl'
  + 'bnQgQVMgU0VMRUNUICogRlJPTSBib29rcyBXSEVSRSB5ZWFyID4gMTkwMDkCBhcVFQFXdGFibGV0YWdzdGFncwNDUkVBVEUgVEFCTEUgdGFncyhib29rIElOVCwgdGFn'
  + 'IFRFWFQpbAEHFxcXAYE3dGFibGVib29rc2Jvb2tzAkNSRUFURSBUQUJMRSBib29rcyhpZCBJTlRFR0VSIFBSSU1BUlkgS0VZLCB0aXRsZSBURVhUIE5PVCBOVUxMLCB5'
  + 'ZWFyIElOVCwgcHJpY2UgUkVBTCkAAAAAAAAAAAAAAAANAAAAAwGqAAHfAcIBqgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
  + 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
  + 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
  + 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
  + 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWAwUAGwIHVWx5c3NlcweCQCkAAAAA'
  + 'AAAbAgUANQIATWlkZGxlbWFyY2gsIGEgc3R1ZHkHTxMBBQAVAgdFbW1hBxdAIfrhR64UewAAAAAAAAAAAAAAAA0AAAACAdsAAeoB2wAAAAAAAAAAAAAAAAAAAAAAAAAA'
  + 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
  + 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
  + 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
  + 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
  + 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAANAgMBHwNtb2Rlcm5pc3QIAQMJF25vdmVsAAAAAAAAAAAAAAAA';
addFixture('sqlite-books', file('books.db', 'application/vnd.sqlite3', Uint8Array.from(atob(SQLITE), (ch) => ch.charCodeAt(0))));

// Two contact files sharing one person (the same email address, written in another case).
addFixture('vcf-one', text('phone.vcf', 'text/vcard', 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ada Lovelace\r\nN:Lovelace;Ada;;;\r\nEMAIL:ada@example.com\r\nTEL;TYPE=CELL:+44 20 7946 0000\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:3.0\r\nFN:Alan Turing\r\nN:Turing;Alan;;;\r\nEMAIL:alan@example.com\r\nEND:VCARD\r\n'));
addFixture('vcf-two', text('laptop.vcf', 'text/vcard', 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ada King\r\nN:King;Ada;;;\r\nEMAIL:ADA@example.com\r\nTEL;TYPE=WORK:020 7946 1111\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:3.0\r\nFN:Grace Hopper\r\nN:Hopper;Grace;;;\r\nEMAIL:grace@example.com\r\nEND:VCARD\r\n'));

const SALES = 'region,rep,month,amount\nNorth,Ada,Jan,120\nSouth,Bob,Jan,80\nNorth,Cy,Feb,95\nEast,Dee,Feb,60\nSouth,Eve,Feb,30';

const ICS = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Example//EN', 'X-WR-CALNAME:Team', 'METHOD:REQUEST',
  'BEGIN:VEVENT', 'UID:standup-1@example.com', 'DTSTAMP:20250301T120000Z', 'DTSTART;TZID=Europe/London:20250314T093000', 'DTEND;TZID=Europe/London:20250314T094500',
  'SUMMARY:Stand-up', 'LOCATION:Room 4\\, second floor', 'RRULE:FREQ=WEEKLY;BYDAY=MO,FR;COUNT=10', 'ORGANIZER;CN=Ada Lovelace:mailto:ada@example.com',
  'ATTENDEE;CN=Alan Turing:mailto:alan@example.com', 'DESCRIPTION:Quick round of updates.\\nBring notes.', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:offsite@example.com', 'DTSTAMP:20250301T120000Z', 'DTSTART;VALUE=DATE:20250402', 'DTEND;VALUE=DATE:20250404', 'SUMMARY:Team offsite', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:call@example.com', 'DTSTAMP:20250301T120000Z', 'DTSTART:20250320T150000Z', 'DURATION:PT30M', 'SUMMARY:Call with New York', 'END:VEVENT',
  'END:VCALENDAR', '',
].join('\r\n');

const VIEW_XLS = `people.xls (Excel 97-2003 workbook): 2 sheets
  1. People: A1:D3, 3 rows x 4 columns
  2. Totals: A1:B1, 1 row x 2 columns

Sheet "People" (A1:D3):
  | A    | B          | C          | D
--+------+------------+------------+-------
1 | Name | Joined     | Score      | Active
2 | Ada  | 2025-01-01 | 50.00%     | TRUE
3 | Alan | 2025-02-01 | 123456.78% | FALSE`;

export const spreadsheetExamples: Examples = {
  'json-to-excel': [
    {
      title: 'nested keys become a.b columns, lists are joined, and a 20-digit id stays whole',
      args: { input: '[{"name":"Ada","born":1815,"address":{"city":"London"},"langs":["en","fr"]},{"name":"Alan","born":1912,"id":12345678901234567890}]' },
      expect: { text: 'data.xlsx: 1 sheet\n  Sheet1: 2 rows x 5 columns\n    columns: name, born, address.city, langs, id', data: { sheets: [{ name: 'Sheet1', rows: 2, columns: ['name', 'born', 'address.city', 'langs', 'id'] }] }, files: { count: 1, type: XLSX } },
    },
    { title: 'an OpenDocument file', args: { input: '[{"a":1}]', format: 'ods' }, expect: { files: { count: 1, type: 'application/vnd.oasis.opendocument.spreadsheet' } } },
    { args: { input: '{"a": }' }, expect: { error: 'JSON' } },
    {
      title: 'a repeated key is reported, and members that are not arrays get their own sheet',
      args: { input: '{"orders":[{"id":1,"id":2}],"meta":{"v":1}}' },
      expect: { contains: ['orders: 1 row x 1 column', 'Other fields: 1 row x 1 column', 'columns: meta.v', '"id" (lines 1, 1)'], data: { sheets: [{ name: 'orders', rows: 1, columns: ['id'] }, { name: 'Other fields', rows: 1, columns: ['meta.v'] }] } },
    },
    { title: 'JSON with a mistake in it is an error that says where', args: { input: '{"a": 1,}' }, expect: { error: 'Invalid JSON: expected a property name in double quotes at line 1, column 9, found "}"' } },
  ],
  'xml-to-excel': [
    {
      title: 'the repeating element becomes the rows, attributes @-columns',
      args: { input: '<catalog><book id="b1"><title>Emma</title><price currency="GBP">8.99</price></book><book id="b2"><title>Ulysses</title><price currency="EUR">12.50</price></book></catalog>' },
      expect: { text: 'data.xlsx: 1 sheet\n  Sheet1: 2 rows x 4 columns\n    columns: @id, title, price@currency, price', data: { sheets: [{ rows: 2, columns: ['@id', 'title', 'price@currency', 'price'] }] }, files: { count: 1, type: XLSX } },
    },
    { title: 'a closing tag that does not match is refused, with its line', args: { input: '<a>\n<b>1</b>\n<b>2</c>\n</a>' }, expect: { error: 'line 3: the closing tag </c> does not match <b>, opened on line 3' } },
  ],
  'spreadsheet-converter': [
    {
      title: 'an Excel 97-2003 .xls to .xlsx',
      args: { input: { fixture: 'xls-people' } },
      expect: { contains: ['people.xls (Excel 97-2003 workbook) -> people.xlsx', 'People: 3 rows', 'Totals: 1 row'], data: { from: 'xls', to: 'xlsx' }, files: { count: 1, type: XLSX } },
    },
    {
      title: 'an .ods to CSV, dates as ISO 8601',
      args: { input: { fixture: 'ods-people' }, to: 'csv' },
      expect: { data: { from: 'ods', to: 'csv', file: 'people.csv' }, files: { count: 1, type: 'text/csv', contains: ['Name,Joined,Score\nAda,2025-01-01,0.5\nGrace,2025-02-12,0.875'] } },
      source: 'serial 45658 = 2025-01-01',
    },
    { title: 'an .xlsx to .ods', args: { input: { fixture: 'xlsx-sales' }, to: 'ods' }, expect: { data: { from: 'xlsx', to: 'ods', sheets: [{ name: 'Sales', rows: 5, columns: 4 }] }, files: { count: 1, type: 'application/vnd.oasis.opendocument.spreadsheet' } } },
    { title: 'an .ods to .xlsx', args: { input: { fixture: 'ods-people' } }, expect: { data: { from: 'ods', to: 'xlsx' }, files: { count: 1, type: XLSX } } },
    { title: 'one sheet of an .xlsx to CSV', args: { input: { fixture: 'xlsx-sales' }, to: 'csv' }, expect: { data: { from: 'xlsx', to: 'csv' }, files: { count: 1, type: 'text/csv' } } },
  ],
  'excel-viewer': [
    { title: 'an .xls with its date and percentage formats', args: { input: { fixture: 'xls-people' } }, expect: { text: VIEW_XLS } },
    {
      title: 'values as stored',
      args: { input: { fixture: 'ods-people' }, values: 'stored' },
      expect: { contains: ['1. People: A1:C3, 3 rows x 3 columns', '2 | Ada   | 2025-01-01 | 0.5'], data: { format: 'ods' } },
    },
    { args: { input: { fixture: 'xls-people' }, sheet: 'Nope' }, expect: { error: 'Nope' } },
  ],
  'excel-split': [
    {
      title: 'one workbook per region',
      args: { input: { fixture: 'xlsx-sales' }, by: 'column', column: 'region' },
      expect: { text: 'Split 4 data rows into 3 files by "region":\n  sales-North.xlsx (2 rows)\n  sales-South.xlsx (1 row)\n  sales-East.xlsx (1 row)', files: { count: 3, type: XLSX } },
    },
    {
      title: 'one CSV per sheet',
      args: { input: { fixture: 'xls-people' }, by: 'sheets', format: 'csv' },
      expect: { data: { files: [{ file: 'people-People.csv', rows: 3 }, { file: 'people-Totals.csv', rows: 1 }] }, files: { count: 2, type: 'text/csv' } },
    },
    { title: 'every 2 rows, in one ZIP', args: { input: { fixture: 'xlsx-sales' }, rows: 2, zip: true }, expect: { files: { count: 1, type: 'application/zip' } } },
  ],
  'excel-compare': [
    {
      title: 'rows matched by an id column',
      args: { before: { fixture: 'xlsx-sales' }, after: { fixture: 'xlsx-sales-new' }, key: 'id' },
      expect: { text: 'Compared sales.xlsx with sales-new.xlsx: 4 differences\nSheet "Sales": 2 cells changed, 1 row added, 1 row removed\n  row id="2" removed (was row 3)\n  id="1", amount (D2): "120" -> "125"\n  id="4", region (B4): "East" -> "West"\n  row id="5" added (row 5)' },
    },
    {
      title: 'cell by cell, a deleted row shifts everything below it',
      args: { before: { fixture: 'xlsx-sales' }, after: { fixture: 'xlsx-sales-new' } },
      expect: { contains: ['13 differences', 'D2: "120" -> "125"', 'B3: "South" -> "North"'], data: { identical: false } },
    },
    { title: 'a file against itself', args: { before: { fixture: 'xls-people' }, after: { fixture: 'xls-people' } }, expect: { data: { identical: true } } },
  ],
  'csv-transpose': [
    { args: { input: 'name,Ada,Alan\nborn,1815,1912\nfield,maths,computing' }, expect: { text: 'name,born,field\nAda,1815,maths\nAlan,1912,computing', data: { rows: 3, columns: 3 } } },
    { title: 'short rows are padded', args: { input: 'a,b,c\n1' }, expect: { text: 'a,1\nb,\nc,' } },
  ],
  'csv-sample': [
    { title: 'two rows, the same every time with seed 7', args: { input: SALES, count: 2, seed: 7 }, expect: { text: 'region,rep,month,amount\nNorth,Cy,Feb,95\nEast,Dee,Feb,60', data: { rows: 2, from: 5, picked: [4, 5] } } },
    { title: 'asking for more rows than there are returns them all', args: { input: SALES, count: 50 }, expect: { data: { rows: 5, from: 5 } } },
  ],
  'csv-pivot': [
    {
      title: 'sum of amount by region and month, with totals',
      args: { input: SALES, rows: 'region', columns: 'month', values: 'amount' },
      expect: { text: 'region,Feb,Jan,Total\nEast,60,,60\nNorth,95,120,215\nSouth,30,80,110\nTotal,185,200,385' },
      source: 'North: 120 + 95 = 215',
    },
    { title: 'rows per region', args: { input: SALES, rows: 'region', aggregate: 'count', totals: false }, expect: { text: 'region,count\nEast,1\nNorth,2\nSouth,2' } },
    { args: { input: SALES, rows: 'nope' }, expect: { error: 'nope' } },
  ],
  'json-to-markdown-table': [
    {
      title: 'numbers right-aligned and pipes escaped',
      args: { input: '[{"name":"Ada","born":1815,"note":"a|b"},{"name":"Alan","born":1912}]' },
      expect: { text: '| name | born | note |\n| :--- | ---: | :--- |\n| Ada  | 1815 | a\\|b |\n| Alan | 1912 |      |' },
    },
    { title: 'from CSV', args: { input: 'x,y\n1,2', from: 'csv', align: 'none', pad: false }, expect: { text: '| x | y |\n| --- | --- |\n| 1 | 2 |' } },
    { title: 'rows of arrays, the first one the header, centred', args: { input: '[["city","rain"],["Bergen",2250],["Cairo",25]]', align: 'center' }, expect: { text: '|  city  | rain |\n| :----: | :--: |\n| Bergen | 2250 |\n| Cairo  |  25  |' } },
    { title: 'true, false and empty values', args: { input: '[{"task":"Write","done":true},{"task":"Test","done":false},{"task":"Ship"}]', pad: false }, expect: { text: '| task | done |\n| :-- | :-- |\n| Write | true |\n| Test | false |\n| Ship |  |' } },
    { title: 'JSON with a mistake in it is an error that says where', args: { input: '{"a": 1,}' }, expect: { error: 'Invalid JSON: expected a property name in double quotes at line 1, column 9, found "}"' } },
  ],
  'json-to-html-table': [
    {
      title: 'values are escaped',
      args: { input: '[{"name":"Ada & co","born":1815},{"name":"<Alan>","born":1912}]' },
      expect: { text: '<table>\n  <thead>\n    <tr><th scope="col">name</th><th scope="col">born</th></tr>\n  </thead>\n  <tbody>\n    <tr><td>Ada &amp; co</td><td class="num">1815</td></tr>\n    <tr><td>&lt;Alan&gt;</td><td class="num">1912</td></tr>\n  </tbody>\n</table>' },
    },
    { title: 'a whole page', args: { input: 'a\n1', from: 'csv', document: true }, expect: { contains: ['<!doctype html>', '<td class="num">1</td>'] } },
    { title: 'with a class and a caption', args: { input: '[{"city":"Bergen","rain":2250},{"city":"Cairo","rain":25}]', className: 'data', caption: 'Rain a year, mm' }, expect: { contains: ['<table class="data">', '<caption>Rain a year, mm</caption>', '<td class="num">2250</td>'] } },
    { title: 'rows of arrays, the first one the header', args: { input: '[["x","y"],[1,2]]' }, expect: { contains: ['<th scope="col">x</th><th scope="col">y</th>', '<td class="num">1</td><td class="num">2</td>'] } },
  ],
  'html-table-to-csv': [
    {
      title: 'spanned cells are repeated and entities decoded',
      args: { input: '<table><tr><th>Name</th><th colspan="2">Score</th></tr><tr><td rowspan="2">Ada</td><td>1</td><td>2</td></tr><tr><td>3</td><td>4 &amp; 5</td></tr></table>' },
      expect: { text: 'Name,Score,Score\nAda,1,2\nAda,3,4 & 5', data: { rows: 3, columns: 3 } },
    },
    { args: { input: '<p>no tables here</p>' }, expect: { error: 'table' } },
  ],
  'sql-insert-to-csv': [
    {
      title: 'a mysqldump with doubled quotes, an escaped newline and NULL',
      args: { input: "-- dump\nINSERT INTO `users` (`id`, `name`, `note`) VALUES (1, 'O''Brien', NULL), (2, 'Ann\\nLee', 'x, y');\nINSERT INTO orders VALUES (10, 1);" },
      expect: { text: 'id,name,note\n1,O\'Brien,\n2,"Ann\nLee","x, y"', data: { table: 'users', rows: 2, tables: ['users', 'orders'] } },
    },
    { title: 'another table, with no column list', args: { input: 'INSERT INTO orders VALUES (10, 1), (11, 2);', delimiter: ';' }, expect: { text: 'column1;column2\n10;1\n11;2' } },
  ],
  'sqlite-to-csv': [
    {
      title: 'the first table; an INTEGER PRIMARY KEY is the row id',
      args: { input: { fixture: 'sqlite-books' } },
      expect: { text: 'id,title,year,price\n1,Emma,1815,8.99\n2,"Middlemarch, a study",1871,\n3,Ulysses,1922,12.5', data: { tables: ['books', 'tags'], views: ['recent'] }, files: { count: 1, type: 'text/csv' } },
      source: 'sqlite3 -csv -header books.db "SELECT * FROM books"',
    },
    { title: 'another table as JSON', args: { input: { fixture: 'sqlite-books' }, table: 'tags', output: 'json' }, expect: { data: { table: 'tags', rows: 2 }, files: { count: 1, type: 'application/json', contains: ['"tag": "modernist"'] } } },
    { args: { input: { fixture: 'sqlite-books' }, table: 'recent' }, expect: { error: 'recent' } },
  ],
  'csv-to-parquet': [
    {
      title: 'types are worked out and empty fields become nulls',
      args: { input: 'id,name,score\n1,Ada,9.5\n2,Alan,\n3,,7' },
      expect: { text: 'data.parquet: 3 rows, 3 columns, uncompressed\n  id: INT64\n  name: STRING (UTF-8)\n  score: DOUBLE', files: { count: 1, type: 'application/vnd.apache.parquet', contains: ['PAR1'] } },
      source: 'read back with DuckDB: BIGINT, VARCHAR, DOUBLE',
    },
    { title: 'every column as text', args: { input: 'zip\n02134', types: 'string' }, expect: { contains: ['zip: STRING (UTF-8)'] } },
  ],
  'data-anonymizer': [
    {
      title: 'salted hashes: the same person gets the same hash',
      args: { input: 'name,email,city\nAda,ada@example.com,London\nAlan,alan@example.com,Wilmslow\nAda,ada@example.com,London', columns: 'name,email', salt: 'pepper' },
      expect: { text: 'name,email,city\na361fc0516894a29,f3de2501fc91c4a9,London\n16a65b5b7de092eb,eae80ae0b352b190,Wilmslow\na361fc0516894a29,f3de2501fc91c4a9,London', data: { changed: 6 } },
      source: "printf 'pepperAda' | shasum -a 256",
    },
    { title: 'masking keeps the last 4 characters and the email domain', args: { input: 'name,email,phone\nAda,ada@example.com,07700 900123', columns: 'email,phone', method: 'mask' }, expect: { text: 'name,email,phone\nAda,a**@example.com,***** **0123' } },
    { title: 'pseudonyms', args: { input: 'name,city\nAda,London\nAlan,Leeds\nAda,York', columns: 'name', method: 'pseudonym' }, expect: { text: 'name,city\nname 1,London\nname 2,Leeds\nname 1,York' } },
    { args: { input: 'a,b\n1,2', columns: 'c' }, expect: { error: '"c"' } },
    { title: 'removing every column is refused', args: { input: 'n,p\nAda,1', columns: 'n,p', method: 'remove' }, expect: { error: 'Removing every column would leave no data' } },
  ],
  'email-list-cleaner': [
    {
      title: 'names stripped, duplicates and invalid entries dropped, a typo fixed',
      args: { input: 'Ada <Ada@Example.com>, alan@example.com; ada@example.com\nnot-an-email\ngrace@gmial.com', fixTypos: true },
      expect: { text: 'ada@example.com\nalan@example.com\ngrace@gmail.com', data: { kept: 3, duplicates: ['ada@example.com'], invalid: [{ value: 'not-an-email', reason: 'no @' }] } },
    },
    {
      title: 'display names holding a comma',
      args: { input: 'Doe, John <john@x.com>; "Smith, Ann" <ann@y.com>, bob@z.com Bob <bob2@z.com>\nnot-an-email' },
      expect: { text: 'john@x.com\nann@y.com\nbob@z.com\nbob2@z.com', data: { invalid: [{ value: 'not-an-email', reason: 'no @' }] } },
      source: 'RFC 5322 quoted display names; Outlook writes "Last, First <address>"',
    },
  ],
  'vcf-merge-split': [
    {
      title: 'two files merged; the same email in another case is a duplicate',
      args: { inputs: [{ fixture: 'vcf-one' }, { fixture: 'vcf-two' }] },
      expect: { contains: ['4 contacts read from 2 files; 1 duplicate removed; 3 contacts in contacts.vcf'], files: { count: 1, type: 'text/vcard', contains: ['FN:Grace Hopper', 'TEL;TYPE=CELL:+44 20 7946 0000'] } },
    },
    {
      title: 'duplicates combined into one card',
      args: { inputs: [{ fixture: 'vcf-one' }, { fixture: 'vcf-two' }], duplicates: 'combine' },
      expect: { files: { count: 1, contains: ['TEL;TYPE=CELL:+44 20 7946 0000\r\nTEL;TYPE=WORK:020 7946 1111'] } },
    },
    { title: 'one file per contact', args: { inputs: [{ fixture: 'vcf-one' }], output: 'split', dedupe: 'none' }, expect: { data: { files: ['Ada Lovelace.vcf', 'Alan Turing.vcf'] }, files: { count: 2, type: 'text/vcard' } } },
  ],
  'ics-to-csv': [
    {
      title: 'times in each event\'s own zone; the repeat rule in words',
      args: { input: ICS },
      expect: { contains: ['Summary,Start Date,Start Time,End Date,End Time,All Day,Time Zone', 'Stand-up,2025-03-14,09:30,2025-03-14,09:45,FALSE,Europe/London,"Room 4, second floor"', '"every week on Monday and Friday, 10 times"', 'Team offsite,2025-04-02,,2025-04-03,,TRUE', 'Call with New York,2025-03-20,15:00,2025-03-20,15:30,FALSE,UTC'], data: { events: 3, repeating: 1, calendar: 'Team' } },
      source: 'an all-day DTEND is exclusive, so 2-4 April ends on the 3rd',
    },
    {
      title: 'Google Calendar columns, in New York time',
      args: { input: ICS, layout: 'google', timezone: 'America/New_York' },
      expect: { contains: ['Subject,Start Date,Start Time,End Date,End Time,All Day Event,Description,Location,Private', 'Stand-up,03/14/2025,5:30 AM,03/14/2025,5:45 AM,False', 'Call with New York,03/20/2025,11:00 AM'] },
      source: 'London is UTC+0 and New York UTC-4 on 14 March 2025',
    },
  ],
  'ics-viewer': [
    {
      args: { input: ICS },
      expect: { contains: ['Calendar: Team\nAn invitation (METHOD:REQUEST)\n3 events', 'When: Fri 14 Mar 2025 09:30–09:45 (Europe/London)', 'Repeats: every week on Monday and Friday, 10 times', 'Where: Room 4, second floor', 'Organiser: Ada Lovelace <ada@example.com>', 'When: Wed 2 Apr 2025 to Thu 3 Apr 2025, all day'] },
    },
    { title: 'in Tokyo time', args: { input: ICS, timezone: 'Asia/Tokyo' }, expect: { contains: ['When: Fri 14 Mar 2025 18:30–18:45 (Asia/Tokyo)', 'When: Fri 21 Mar 2025 00:00–00:30 (Asia/Tokyo)'] }, source: 'Tokyo is UTC+9' },
    { args: { input: 'hello' }, expect: { error: 'VCALENDAR' } },
  ],
  'csv-to-ics': [
    {
      title: 'Outlook-style columns, European dates, an all-day row',
      args: { input: 'Subject,Start Date,Start Time,End Time,Location\nDentist,14/03/2025,9:30 AM,10:15 AM,"High St, 4"\nHoliday,20/03/2025,,,', stamp: '2025-01-01T00:00:00Z' },
      expect: { contains: ['DTSTART:20250314T093000\r\nDTEND:20250314T101500\r\nSUMMARY:Dentist\r\nLOCATION:High St\\, 4', 'DTSTART;VALUE=DATE:20250320\r\nDTEND;VALUE=DATE:20250321\r\nSUMMARY:Holiday'], data: { events: 2, dateOrder: 'dmy' }, files: { count: 1, type: 'text/calendar' } },
      source: '14 cannot be a month, so dates are day first',
    },
    {
      title: 'times in Paris, written in UTC',
      args: { input: 'Title,Start,End\nLaunch,2025-06-01 18:00,2025-06-01 20:00', timezone: 'Europe/Paris', stamp: '2025-01-01T00:00:00Z' },
      expect: { contains: ['DTSTART:20250601T160000Z', 'DTEND:20250601T180000Z'], data: { dateOrder: 'ymd' } },
      source: 'Paris is UTC+2 in June',
    },
  ],
  'ics-event-generator': [
    {
      title: 'a monthly event that stays at 19:00 London time, with a reminder',
      args: { title: 'Book club', start: '2025-05-07 19:00', end: '20:30', timezone: 'Europe/London', location: 'The Library; room 2', reminder: 30, repeat: 'monthly', count: 6, stamp: '2025-01-01T00:00:00Z' },
      expect: { contains: ['BEGIN:VTIMEZONE\r\nTZID:Europe/London', 'DTSTART:20250330T010000\r\nTZOFFSETFROM:+0000\r\nTZOFFSETTO:+0100', 'DTSTART;TZID=Europe/London:20250507T190000', 'DTEND;TZID=Europe/London:20250507T203000', 'LOCATION:The Library\\; room 2', 'RRULE:FREQ=MONTHLY;COUNT=6', 'TRIGGER:-PT30M'], data: { repeats: 'every month, 6 times' }, files: { count: 1, type: 'text/calendar' } },
      source: 'UK clocks went forward at 01:00 UTC on 30 March 2025',
    },
    {
      title: 'a single timed event, in UTC',
      args: { title: 'Call', start: '2025-03-20 10:00', duration: 45, timezone: 'America/New_York', stamp: '2025-01-01T00:00:00Z' },
      expect: { contains: ['DTSTART:20250320T140000Z', 'DTEND:20250320T144500Z'] },
      source: 'New York is UTC-4 on 20 March 2025',
    },
    {
      title: 'an all-day stretch; the end day is included',
      args: { title: 'Away', start: '2025-08-11', end: '2025-08-15', stamp: '2025-01-01T00:00:00Z' },
      expect: { contains: ['DTSTART;VALUE=DATE:20250811\r\nDTEND;VALUE=DATE:20250816\r\nSUMMARY:Away'], data: { allDay: true } },
    },
    { args: { title: 'x', start: 'soon' }, expect: { error: 'start' } },
  ],
};

