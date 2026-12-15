import { addFixture } from './fixtures.ts';
import type { Examples } from './types.ts';

const text = (name: string, type: string, body: string) => async () => ({ name, type, bytes: new TextEncoder().encode(body) });

// Two contacts: a vCard 2.1 one with a quoted-printable name split over a soft line break, and a
// vCard 3.0 one with a grouped property, a folded line, an escaped comma and a two-line note.
const VCF = [
  'BEGIN:VCARD', 'VERSION:2.1',
  'N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:M=C3=BCller;J=C3=BC=', 'rgen;;;',
  'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:J=C3=BCrgen M=C3=BCller',
  'TEL;CELL;PREF:+49 170 1234567', 'TEL;WORK;VOICE:+49 30 765432', 'EMAIL;INTERNET;HOME:jurgen@example.de',
  'END:VCARD',
  'BEGIN:VCARD', 'VERSION:3.0', 'N:Lovelace;Ada;;Countess;', 'FN:Ada Lovelace', 'ORG:Analytical Engines Ltd;Research', 'TITLE:Mathematician',
  'item1.EMAIL;TYPE=INTERNET,WORK:ada@example.com', 'EMAIL;type=INTERNET;type=HOME;type=pref:ada.home@exam', ' ple.org',
  'ADR;TYPE=HOME:;;12 St James\\, Square;London;;SW1Y 4JH;United Kingdom', 'BDAY:18151210', 'NOTE:First programmer\\nWrote notes',
  'END:VCARD', '',
].join('\r\n');
addFixture('vcf', text('contacts.vcf', 'text/vcard', VCF));
addFixture('csv-north', text('north.csv', 'text/csv', 'name,email\nAda,ada@example.com\nAlan,alan@example.com\n'));
addFixture('csv-south', text('south.csv', 'text/csv', 'email,name,phone\ngrace@example.com,Grace,555-0100\n'));

const SALES = 'region,rep,amount\nNorth,Ada,120\nSouth,Bob,80\nNorth,Cy,95\nEast,Dee,60\nSouth,Eve,30';
const ORDERS = 'order,sku,qty\n1001,A1,2\n1002,B7,1\n1003,Z9,5\n1004,A1,1';
const PRICES = 'SKU,name,price\nA1,Widget,2.50\nB7,Gadget,10.00\nC3,Gizmo,7.25';

// Phone output follows the numbering-plan data bundled with this exact library version;
// a newer version can reclassify a range, so update these together with package.json.
const PHONE_SOURCE = 'libphonenumber-js 1.13.18, max metadata; 020 7946 0xxx is an Ofcom drama range, 07400 123456 is the example GB mobile in that metadata, 555-01xx is reserved for fiction';

export const sheetsExamples: Examples = {
  'phone-number-formatter': [
    {
      title: 'one London number in every format',
      args: { input: '020 7946 0958', country: 'GB' },
      expect: {
        text: '020 7946 0958\n  E.164:         +442079460958\n  International: +44 20 7946 0958\n  National:      020 7946 0958\n  RFC 3966:      tel:+442079460958\n  Country:       GB (United Kingdom)\n  Type:          fixed line\n  Valid:         yes',
        data: { count: 1, valid: 1, numbers: [{ e164: '+442079460958', country: 'GB', callingCode: '44', type: 'fixed line', valid: true, possible: true }] },
      },
      source: PHONE_SOURCE,
    },
    {
      title: 'several lines to E.164; 00 and + numbers ignore the default country',
      args: { input: '07400 123456\n+1 (212) 555-0199\n0049 30 901820\n12', country: 'GB', output: 'e164' },
      expect: { text: '+447400123456\n+12125550199\n+4930901820\ninvalid: too short for United Kingdom', data: { count: 4, valid: 3, invalid: 1 } },
      source: PHONE_SOURCE,
    },
    {
      title: 'check: valid or the reason why not, with the number type',
      args: { input: '+44 20 7946 0958\n+1 555 123 4567\n0800 123 4567\n09098 790123', country: 'GB', output: 'check' },
      expect: {
        text: 'valid     +44 20 7946 0958 (GB, fixed line)\ninvalid   +1 555 123 4567: right length, but not in any number range allocated for +1\nvalid     +44 800 123 4567 (GB, toll free)\nvalid     +44 909 879 0123 (GB, premium rate)',
        data: { valid: 3, invalid: 1 },
      },
      source: PHONE_SOURCE,
    },
    {
      title: 'tel: links, with an extension kept',
      args: { input: 'tel:+1-201-555-0123\n+44 7400 123456 ext. 45', output: 'rfc3966' },
      expect: { text: 'tel:+12015550123\ntel:+447400123456;ext=45', data: { numbers: [{ country: 'US', type: 'fixed line or mobile' }, { country: 'GB', type: 'mobile', extension: '45' }] } },
      source: PHONE_SOURCE,
    },
    { title: 'a national number needs a default country', args: { input: '020 7946 0958', output: 'check' }, expect: { text: 'invalid   020 7946 0958: no country: start with + and the country calling code, or choose a default country' } },
    { title: 'an unknown country code is refused', args: { input: '020 7946 0958', country: 'XY' }, expect: { error: 'Unknown country "XY"' } },
  ],
  'csv-split': [
    {
      title: 'two data rows per file, header repeated',
      args: { input: SALES, rows: 2 },
      expect: { text: 'Split 5 data rows into 3 files:\n  part-1.csv (2 rows)\n  part-2.csv (2 rows)\n  part-3.csv (1 row)', files: { count: 3, type: 'text/csv', contains: ['region,rep,amount\n'] } },
    },
    {
      title: 'one file per region',
      args: { input: SALES, by: 'column', column: 'region', name: 'sales' },
      expect: {
        text: 'Split 5 data rows into 3 files by "region":\n  sales-North.csv (2 rows)\n  sales-South.csv (2 rows)\n  sales-East.csv (1 row)',
        data: { files: [{ file: 'sales-North.csv', rows: 2 }, { file: 'sales-South.csv', rows: 2 }, { file: 'sales-East.csv', rows: 1 }] },
      },
    },
    {
      title: 'packed in one ZIP',
      args: { input: SALES, rows: 3, zip: true },
      expect: { contains: ['packed in parts.zip', 'part-1.csv (3 rows)', 'part-2.csv (2 rows)'], files: { count: 1, type: 'application/zip', contains: ['part-1.csv', 'part-2.csv'] } },
    },
    { title: 'an unknown column is an error', args: { input: SALES, by: 'column', column: 'city' }, expect: { error: 'No column named "city"' } },
  ],
  'csv-combine': [
    {
      title: 'columns lined up by name, with the source file',
      args: { inputs: [{ fixture: 'csv-north' }, { fixture: 'csv-south' }], sourceColumn: 'file' },
      expect: {
        text: 'file,name,email,phone\nnorth.csv,Ada,ada@example.com,\nnorth.csv,Alan,alan@example.com,\nsouth.csv,Grace,grace@example.com,555-0100',
        data: { rows: 3, columns: 4, missingColumns: [{ file: 'north.csv', columns: ['phone'] }] },
        files: { count: 1, type: 'text/csv' },
      },
      source: 'worked by hand',
    },
    {
      title: 'by position the column counts must agree',
      args: { inputs: [{ fixture: 'csv-north' }, { fixture: 'csv-south' }], match: 'position' },
      expect: { error: 'south.csv has 3 columns but north.csv has 2' },
    },
  ],
  'csv-join': [
    {
      title: 'a VLOOKUP-style left join; SKU is named differently in the second CSV',
      args: { left: ORDERS, right: PRICES, on: 'sku', rightOn: 'SKU' },
      expect: {
        text: 'order,sku,qty,name,price\n1001,A1,2,Widget,2.50\n1002,B7,1,Gadget,10.00\n1003,Z9,5,,\n1004,A1,1,Widget,2.50',
        data: { rows: 4, matched: 3, unmatchedLeft: 1, unmatchedRight: 1 },
      },
      source: 'worked by hand; same as SQL LEFT JOIN',
    },
    {
      title: 'an outer join keeps rows from both sides',
      args: { left: ORDERS, right: PRICES, on: 'sku', rightOn: 'SKU', type: 'outer' },
      expect: { text: 'order,sku,qty,name,price\n1001,A1,2,Widget,2.50\n1002,B7,1,Gadget,10.00\n1003,Z9,5,,\n1004,A1,1,Widget,2.50\n,C3,,Gizmo,7.25' },
    },
    {
      title: 'an inner join, ignoring case',
      args: { left: 'id,v\na,1\nB,2', right: 'id,w\nA,x\nb,y', on: 'id', type: 'inner', ignoreCase: true },
      expect: { text: 'id,v,w\na,1,x\nB,2,y' },
    },
  ],
  'vcf-to-csv': [
    {
      title: 'Google Contacts layout',
      args: { input: { fixture: 'vcf' } },
      expect: {
        matches: '^Name,Given Name,Additional Name,Family Name,Name Prefix,Name Suffix,Nickname,Birthday,Notes,Organization 1 - Name,Organization 1 - Title,Organization 1 - Department,E-mail 1 - Type,E-mail 1 - Value,E-mail 2 - Type,E-mail 2 - Value,Phone 1 - Type,Phone 1 - Value,Phone 2 - Type,Phone 2 - Value,Address 1 - Type,',
        contains: [
          '\nJürgen Müller,Jürgen,,Müller,,,,,,,,,Home,jurgen@example.de,,,Mobile,+49 170 1234567,Work,+49 30 765432,',
          '\nAda Lovelace,Ada,,Lovelace,Countess,,,1815-12-10,"First programmer\nWrote notes",Analytical Engines Ltd,Mathematician,Research,Work,ada@example.com,Home,ada.home@example.org,,,,,Home,"12 St James, Square, London, SW1Y 4JH, United Kingdom","12 St James, Square",London,,,SW1Y 4JH,United Kingdom,',
        ],
        data: { contacts: 2 },
        files: { count: 1, type: 'text/csv' },
      },
      source: 'worked by hand from RFC 2426 and the vCard 2.1 specification',
    },
    {
      title: 'Outlook layout',
      args: { input: { fixture: 'vcf' }, layout: 'outlook' },
      expect: {
        contains: [
          'First Name,Middle Name,Last Name,Title,Suffix,Nickname,Company,Department,Job Title,E-mail Address,E-mail 2 Address,E-mail 3 Address,Business Phone,',
          '\nJürgen,,Müller,,,,,,,jurgen@example.de,,,+49 30 765432,,,,+49 170 1234567,',
        ],
      },
    },
    {
      title: 'simple layout',
      args: { input: { fixture: 'vcf' }, layout: 'simple' },
      expect: {
        text: 'Name,First Name,Last Name,Organization,Job Title,Email,Phone,Address,Website,Birthday,Notes\n'
          + 'Jürgen Müller,Jürgen,Müller,,,jurgen@example.de,+49 170 1234567 (Mobile); +49 30 765432 (Work),,,,\n'
          + 'Ada Lovelace,Ada,Lovelace,Analytical Engines Ltd,Mathematician,ada@example.com; ada.home@example.org,,"12 St James, Square, London, SW1Y 4JH, United Kingdom",,1815-12-10,"First programmer\nWrote notes"',
      },
    },
  ],
  'csv-to-vcf': [
    {
      title: 'plain headings to vCard 3.0',
      args: { input: 'Name,Email,Mobile,Company,Job Title\nAda Lovelace,ada@example.com,+44 20 7946 0000,"Engines, Ltd",Mathematician' },
      expect: {
        text: 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Lovelace;Ada;;;\r\nFN:Ada Lovelace\r\nORG:Engines\\, Ltd\r\nTITLE:Mathematician\r\nEMAIL;TYPE=INTERNET:ada@example.com\r\nTEL;TYPE=CELL:+44 20 7946 0000\r\nEND:VCARD\r\n',
        data: { contacts: 1, skippedRows: 0, ignoredColumns: [] },
        files: { count: 1, type: 'text/vcard' },
      },
      source: 'RFC 2426 (escaped comma in ORG, CRLF line ends)',
    },
    {
      title: 'Google headings to vCard 4.0, with an unknown column',
      args: { input: 'Given Name,Family Name,E-mail 1 - Type,E-mail 1 - Value,Phone 1 - Type,Phone 1 - Value,Favourite\nGrace,Hopper,* Work,grace@example.com,Mobile,555-0100 ::: 555-0101,tea', version: '4.0' },
      expect: {
        text: 'BEGIN:VCARD\r\nVERSION:4.0\r\nN:Hopper;Grace;;;\r\nFN:Grace Hopper\r\nEMAIL;TYPE=work:grace@example.com\r\nTEL;TYPE=cell:555-0100\r\nTEL;TYPE=cell:555-0101\r\nEND:VCARD\r\n',
        data: { ignoredColumns: ['Favourite'] },
      },
      source: 'RFC 6350',
    },
    {
      title: 'vCard 2.1 writes non-ASCII names as quoted-printable',
      args: { input: 'First Name,Last Name\nJürgen,Müller', version: '2.1' },
      expect: { text: 'BEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:M=C3=BCller;J=C3=BCrgen;;;\r\nFN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:J=C3=BCrgen M=C3=BCller\r\nEND:VCARD\r\n' },
      source: 'UTF-8 bytes of ü are C3 BC',
    },
  ],
  'excel-merge': [
    {
      title: 'every sheet of two workbooks as sheets of one',
      args: { inputs: [{ fixture: 'xlsx-data' }, { fixture: 'pdf-office-xlsx' }] },
      expect: {
        text: 'merged.xlsx: 3 sheets from 2 workbooks\n  people.xlsx / People: 3 rows -> sheet "people - People"\n  people.xlsx / Totals: 1 row -> sheet "people - Totals"\n  book.xlsx / Budget: 3 rows -> sheet "book"\n'
          + 'Cell values and number formats are kept; formulas become their stored results, and fonts, colours, column widths, merged cells, charts and pictures are not carried over.',
        files: { count: 1, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
      },
    },
    {
      title: 'the first sheet of each, stacked under one header',
      args: { inputs: [{ fixture: 'xlsx-data' }, { fixture: 'pdf-office-xlsx' }], mode: 'stack', sheets: '1', sourceColumn: 'from' },
      expect: { contains: ['merged.xlsx: 2 sheets from 2 workbooks, 5 rows in one sheet', 'people.xlsx / People: 2 rows', 'book.xlsx / Budget: 2 rows'], data: { mode: 'stack', rows: 5 } },
    },
  ],
  'chart-maker': [
    {
      title: 'a bar chart that adds up rows sharing a label',
      args: { data: SALES },
      expect: { text: 'bar chart of sum of amount by region (chart.svg):\n  North: 215\n  South: 110\n  East: 60', files: { count: 1, type: 'image/svg+xml', contains: ['<title>North: 215</title>', 'viewBox="0 0 760 430"'] } },
    },
    {
      title: 'a pie chart of typed numbers',
      args: { data: 'Rent, 1200\nFood, 450\nTravel, 150', kind: 'pie', title: 'Monthly spending' },
      expect: { contains: ['pie chart of column 2 by column 1', 'Rent: 1200', 'Travel: 150'], files: { contains: ['Rent: 1200 (66.7%)', 'Food: 450 (25%)', 'Travel: 150 (8.3%)', 'Monthly spending'] } },
      source: '1200 / 1800 = 66.7%',
    },
    {
      title: 'a histogram of bare numbers in four bins',
      args: { data: '4 8 15 16 23 42 7 9', kind: 'histogram', bins: 4 },
      expect: { text: 'histogram chart of value in 4 bins (chart.svg):\n  4–13.5: 4\n  13.5–23: 2\n  23–32.5: 1\n  32.5–42: 1' },
      source: 'bins of width (42 - 4) / 4 = 9.5; 23 starts the third bin',
    },
    {
      title: 'a PNG',
      args: { data: SALES, kind: 'donut', x: 'rep', y: 'amount', format: 'png', scale: 1 },
      expect: { files: { count: 1, type: 'image/png', image: { width: 760, height: 430 } } },
    },
    {
      title: 'a box plot per group, with an outlier',
      args: { data: 'group,value\nA,1\nA,2\nA,3\nA,4\nA,100\nB,5\nB,6\nB,7', kind: 'box' },
      expect: { text: 'box plot of value by group (chart.svg):\n  A: min 1, Q1 2, median 3, Q3 4, max 100; outliers 100 (5 values)\n  B: min 5, Q1 5.5, median 6, Q3 6.5, max 7 (3 values)', files: { count: 1, type: 'image/svg+xml' } },
      source: 'quartiles as Excel QUARTILE.INC; A: 4 + 1.5 x (4 - 2) = 7, so 100 is an outlier',
    },
    {
      title: 'a box plot of bare numbers',
      args: { data: '4 8 15 16 23 42', kind: 'box' },
      expect: { text: 'box plot of value (chart.svg):\n  value: min 4, Q1 9.75, median 15.5, Q3 21.25, max 42; outliers 42 (6 values)' },
      source: 'Q1 = 8 + 0.25 x 7 = 9.75; upper fence 21.25 + 1.5 x 11.5 = 38.5',
    },
    { title: 'a pie chart refuses negative values', args: { data: 'a,b\nx,5\ny,-2', kind: 'pie' }, expect: { error: 'cannot show negative values' } },
    // One more of each kind, for the pages that open the chart app on that kind (/line-graph-maker): the tool's own page shows the first three above.
    { title: 'a line through the months', args: { data: 'month,visits\nJan,120\nFeb,150\nMar,170\nApr,160', kind: 'line' },
      expect: { text: 'line chart of visits by month (chart.svg):\n  Jan: 120\n  Feb: 150\n  Mar: 170\n  Apr: 160', files: { count: 1, type: 'image/svg+xml' } } },
    { title: 'a scatter plot of two columns of numbers', args: { data: 'height,weight\n150,52\n160,58\n170,66\n180,77\n190,85', kind: 'scatter' },
      expect: { text: 'scatter chart of weight against height (chart.svg):\n  150, 52\n  160, 58\n  170, 66\n  180, 77\n  190, 85', files: { count: 1, type: 'image/svg+xml' } } },
    { title: 'bars of the mean of rows sharing a label', args: { data: 'team,score\nRed,8\nBlue,6\nRed,4\nBlue,10', kind: 'bar', combine: 'mean' },
      expect: { text: 'bar chart of mean of score by team (chart.svg):\n  Red: 6\n  Blue: 8', files: { count: 1, type: 'image/svg+xml' } }, source: 'by hand: (8 + 4) / 2 and (6 + 10) / 2' },
    { title: 'a pie of five shares', args: { data: 'browser,share\nChrome,65\nSafari,19\nEdge,5\nFirefox,3\nOther,8', kind: 'pie' },
      expect: { text: 'pie chart of share by browser (chart.svg):\n  Chrome: 65\n  Safari: 19\n  Edge: 5\n  Firefox: 3\n  Other: 8', files: { count: 1, type: 'image/svg+xml' } } },
    { title: 'a histogram with the number of bins chosen for it', args: { data: 'age\n21\n25\n25\n31\n34\n38\n42\n47\n55\n63', kind: 'histogram' },
      expect: { text: 'histogram chart of age in 5 bins (chart.svg):\n  21–29.4: 3\n  29.4–37.8: 2\n  37.8–46.2: 2\n  46.2–54.6: 1\n  54.6–63: 2', files: { count: 1, type: 'image/svg+xml' } },
      source: 'Sturges\' rule: ceil(log2(10)) + 1 = 5 bins, each (63 - 21) / 5 = 8.4 wide' },
    { title: 'a donut with a heading', args: { data: 'task,hours\nDesign,12\nBuild,30\nTest,18', kind: 'donut', title: 'Hours by task' },
      expect: { text: 'donut chart of hours by task (chart.svg):\n  Design: 12\n  Build: 30\n  Test: 18', files: { count: 1, type: 'image/svg+xml', contains: ['Hours by task'] } } },
  ],
};
