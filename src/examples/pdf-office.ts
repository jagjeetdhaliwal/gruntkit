import { strToU8, zipSync } from 'fflate';
import { addFixture } from './fixtures.ts';
import type { Examples } from './types.ts';

// Small hand-written Office files. Outputs are checked by reading the PDF text back with pdf.js.
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = (entries: [string, string, string][]) =>
  `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`;
const TYPES = '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>';
const pack = (name: string, type: string, parts: Record<string, string>) => async () =>
  ({ name, type, bytes: zipSync(Object.fromEntries(Object.entries(parts).map(([path, body]) => [path, strToU8(body)])), { mtime: new Date(1980, 0, 1) }) });

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const p = (text: string, style = '') => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const tc = (text: string) => `<w:tc>${p(text)}</w:tc>`;
addFixture('pdf-office-docx', pack('report.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', {
  '[Content_Types].xml': TYPES,
  '_rels/.rels': rels([['rId1', 'officeDocument', 'word/document.xml']]),
  'word/_rels/document.xml.rels': rels([['rId1', 'styles', 'styles.xml']]),
  'word/styles.xml': `<w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style></w:styles>`,
  'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}"><w:body>${p('Quarterly Report', 'Heading1')}${p('Sales grew by 12% – a record.')}`
    + `<w:tbl><w:tr>${tc('Region')}${tc('Total')}</w:tr><w:tr>${tc('North')}${tc('1,250')}</w:tr></w:tbl>`
    + `<w:p><w:r><w:br w:type="page"/></w:r></w:p>${p('Appendix')}<w:sectPr/></w:body></w:document>`,
}));

const X = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const cell = (ref: string, value: string | number, style?: number) =>
  typeof value === 'number' ? `<c r="${ref}"${style ? ` s="${style}"` : ''}><v>${value}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
addFixture('pdf-office-xlsx', pack('book.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', {
  '[Content_Types].xml': TYPES,
  '_rels/.rels': rels([['rId1', 'officeDocument', 'xl/workbook.xml']]),
  'xl/workbook.xml': `<workbook xmlns="${X}" xmlns:r="${REL}"><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': rels([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'styles', 'styles.xml']]),
  // Style 1 is built-in format 4 ("#,##0.00"); style 2 is built-in format 10 ("0.00%").
  'xl/styles.xml': `<styleSheet xmlns="${X}"><cellXfs><xf numFmtId="0"/><xf numFmtId="4"/><xf numFmtId="10"/></cellXfs></styleSheet>`,
  'xl/worksheets/sheet1.xml': `<worksheet xmlns="${X}"><sheetData>`
    + `<row r="1">${cell('A1', 'Item')}${cell('B1', 'Cost')}${cell('C1', 'Share')}</row>`
    + `<row r="2">${cell('A2', 'Rent')}${cell('B2', 1234.5, 1)}${cell('C2', 0.625, 2)}</row>`
    + `<row r="3">${cell('A3', 'Food')}${cell('B3', 740.25, 1)}${cell('C3', 0.375, 2)}</row>`
    + `</sheetData></worksheet>`,
}));

// Two sheets. Style 1 is built-in format 14 (a short date), 2 is 22 (date and time), 3 is 10 ("0.00%").
addFixture('xlsx-data', pack('people.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', {
  '[Content_Types].xml': TYPES,
  '_rels/.rels': rels([['rId1', 'officeDocument', 'xl/workbook.xml']]),
  'xl/workbook.xml': `<workbook xmlns="${X}" xmlns:r="${REL}"><sheets><sheet name="People" sheetId="1" r:id="rId1"/><sheet name="Totals" sheetId="2" r:id="rId3"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': rels([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'styles', 'styles.xml'], ['rId3', 'worksheet', 'worksheets/sheet2.xml']]),
  'xl/styles.xml': `<styleSheet xmlns="${X}"><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="22"/><xf numFmtId="10"/></cellXfs></styleSheet>`,
  'xl/worksheets/sheet1.xml': `<worksheet xmlns="${X}"><sheetData>`
    + `<row r="1">${cell('A1', 'Name')}${cell('B1', 'Joined')}${cell('C1', 'Score')}${cell('D1', 'Active')}</row>`
    + `<row r="2">${cell('A2', 'Lovelace, Ada')}${cell('B2', 45658, 1)}${cell('C2', 0.5, 3)}<c r="D2" t="b"><v>1</v></c></row>`
    + `<row r="3">${cell('A3', 'Alan')}${cell('B3', 45689.5, 2)}${cell('C3', 1234.5678)}<c r="D3" t="b"><v>0</v></c></row>`
    + `</sheetData></worksheet>`,
  'xl/worksheets/sheet2.xml': `<worksheet xmlns="${X}"><sheetData><row r="1">${cell('A1', 'Total')}${cell('B1', 99)}</row></sheetData></worksheet>`,
}));

const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const sp = (id: number, ph: string, paras: string[]) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="s${id}"/><p:cNvSpPr/><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/>${paras.map((t) => `<a:p><a:r><a:t>${t}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp>`;
const slide = (title: string, body: string[]) =>
  `<p:sld xmlns:p="${P}" xmlns:a="${A}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${sp(2, 'type="title"', [title])}${sp(3, 'type="body" idx="1"', body)}</p:spTree></p:cSld></p:sld>`;
addFixture('pdf-office-pptx', pack('deck.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', {
  '[Content_Types].xml': TYPES,
  '_rels/.rels': rels([['rId1', 'officeDocument', 'ppt/presentation.xml']]),
  'ppt/presentation.xml': `<p:presentation xmlns:p="${P}" xmlns:r="${REL}"><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/></p:presentation>`,
  'ppt/_rels/presentation.xml.rels': rels([['rId2', 'slide', 'slides/slide1.xml'], ['rId3', 'slide', 'slides/slide2.xml']]),
  'ppt/slides/slide1.xml': slide('Launch Plan', ['Ship the beta', 'Collect feedback']),
  'ppt/slides/slide2.xml': slide('Timeline', ['March: beta', 'June: release']),
}));

export const pdfOfficeExamples: Examples = {
  'docx-to-pdf': [
    { args: { input: { fixture: 'pdf-office-docx' } },
      expect: { files: { count: 1, type: 'application/pdf', pdfPages: 2, pdfText: ['Quarterly Report', 'Sales grew by 12% – a record.', 'Region', 'North', '1,250', 'Appendix'] } }, source: 'hand-written .docx, read back with pdf.js' },
  ],
  'xlsx-to-pdf': [
    { args: { input: { fixture: 'pdf-office-xlsx' } },
      expect: { files: { count: 1, type: 'application/pdf', pdfPages: 1, pdfText: ['Budget', 'Item', 'Cost', 'Rent', '1,234.50', '62.50%', 'Food', '740.25', '37.50%'] } }, source: 'Excel built-in formats 4 and 10, applied by hand' },
  ],
  'excel-to-csv': [
    { args: { input: { fixture: 'xlsx-data' } },
      expect: { text: 'Name,Joined,Score,Active\n"Lovelace, Ada",2025-01-01,0.5,TRUE\nAlan,2025-02-01T12:00:00,1234.5678,FALSE', data: { sheet: 'People', rows: 3, columns: 4, range: 'A1:D3' }, files: { count: 1, type: 'text/csv', contains: ['"Lovelace, Ada"'] } },
      source: 'Excel date serials: DATE(2025,1,1) = 45658 and DATE(2025,2,1) = 45689 in the 1900 date system; .5 of a day is 12:00' },
    { title: 'the text Excel shows instead of the stored values', args: { input: { fixture: 'xlsx-data' }, values: 'formatted' },
      expect: { text: 'Name,Joined,Score,Active\n"Lovelace, Ada",2025-01-01,50.00%,TRUE\nAlan,2025-02-01 12:00,1234.5678,FALSE' }, source: 'built-in format 10 is 0.00%; formats 14 and 22 are written yyyy-mm-dd as in xlsx-to-pdf' },
    { title: 'another sheet, by name, with a semicolon', args: { input: { fixture: 'xlsx-data' }, sheet: 'Totals', delimiter: ';' }, expect: { text: 'Total;99', data: { sheet: 'Totals' } } },
    { title: 'a sheet that does not exist', args: { input: { fixture: 'xlsx-data' }, sheet: 'Costs' }, expect: { error: 'there is no sheet "Costs"; this workbook has 1: People, 2: Totals' } },
  ],
  'excel-to-json': [
    { args: { input: { fixture: 'xlsx-data' } },
      expect: { text: JSON.stringify([{ Name: 'Lovelace, Ada', Joined: '2025-01-01', Score: 0.5, Active: true }, { Name: 'Alan', Joined: '2025-02-01T12:00:00', Score: 1234.5678, Active: false }], null, 2), files: { count: 1, type: 'application/json' } },
      source: 'as for excel-to-csv: serials 45658 and 45689.5 in the 1900 date system' },
    { title: 'rows as arrays, the second sheet by position', args: { input: { fixture: 'xlsx-data' }, sheet: '2', headerRow: false }, expect: { text: JSON.stringify([['Total', 99]], null, 2) } },
  ],
  'pptx-to-pdf': [
    { args: { input: { fixture: 'pdf-office-pptx' } },
      expect: { files: { count: 1, type: 'application/pdf', pdfPages: 2, pdfText: ['Launch Plan', 'Ship the beta', 'Collect feedback', 'Timeline', 'June: release'] } }, source: 'hand-written .pptx, read back with pdf.js' },
  ],
  'html-to-pdf': [
    { args: { input: '<h1>Invoice</h1><p>Total: <b>€42.00</b></p><ul><li>Design<li>Build</ul><table><tr><th>Item<th>Qty<tr><td>Hours<td>6</table>' },
      expect: { files: { count: 1, type: 'application/pdf', pdfPages: 1, pdfText: ['Invoice', 'Total: €42.00', 'Design', 'Build', 'Item', 'Qty', 'Hours', '6'] } }, source: 'read back with pdf.js' },
    {
      title: 'table borders as CSS gives them: a double frame, dashed inner lines and a red line under one row, collapsed onto shared lines',
      args: {
        input: '<table style="border-collapse:collapse;border:4px double #000"><tr><th style="border:1px dashed #888">Item<th style="border:1px dashed #888">Qty</tr>'
          + '<tr><td style="border:1px dashed #888;border-bottom:3px solid #c00000">Pears<td style="border:1px dashed #888;border-bottom:3px solid #c00000">5</tr>'
          + '<tr><td style="border:1px dashed #888">Total<td style="border:1px dashed #888">5</tr></table>',
      },
      expect: { files: { count: 1, type: 'application/pdf', pdfPages: 1, pdfText: ['Item', 'Qty', 'Pears', '5', 'Total'] } },
      source: 'CSS 2.1 section 17.6.2: on a shared line the wider border wins (the 3px red line over the 1px dashed one), double before solid, dashed and dotted; the strokes are checked in test/table-borders.test.ts',
    },
    {
      title: 'tables nested three deep, with colspan and rowspan at each level',
      args: {
        input: '<table border=1 style="border-collapse:collapse"><tr><th colspan=2>Plan</th></tr><tr><td rowspan=2>Q1</td><td>Teams:'
          + '<table style="border-collapse:collapse;border:2px solid #336"><tr><td colspan=2 style="border:1px solid #336">Platform</td></tr>'
          + '<tr><td style="border:1px solid #336">Ada</td><td style="border:1px solid #336">Tasks:<table border=1 cellspacing=0><tr><td rowspan=2>Login</td><td>design</td></tr><tr><td>build</td></tr></table></td></tr></table>'
          + '</td></tr><tr><td>Budget agreed</td></tr></table>',
      },
      expect: { files: { count: 1, type: 'application/pdf', pdfPages: 1, pdfText: ['Plan', 'Q1', 'Teams:', 'Platform', 'Ada', 'Tasks:', 'Login', 'design', 'build', 'Budget agreed'] } },
      source: 'each inner table is laid out in the width of its cell and the row grows to hold it; positions are checked in test/table-borders.test.ts',
    },
    {
      title: 'cell padding, a table half the page wide with a 30% column, and table, row and cell backgrounds',
      args: {
        input: '<table width="50%" cellpadding=8 border=1 cellspacing=0 bgcolor="#eef2ff"><tr style="background-color:#dde4ff"><th>Item</th><th width="30%">Qty</th></tr>'
          + '<tr><td style="padding-left:20px">Pears</td><td style="background:#fff3c0">5</td></tr></table>',
      },
      expect: { files: { count: 1, type: 'application/pdf', pdfPages: 1, pdfText: ['Item', 'Qty', 'Pears', '5'] } },
      source: 'HTML 4.01 cellpadding and width; CSS 2.1 sections 10.2, 14.2 and 17.5.1 (table, then row, then cell backgrounds); positions are checked in test/table-layout.test.ts',
    },
    {
      title: 'a cell across three rows laid out over them and centred vertically, with groove and inset borders drawn in two tones',
      args: {
        input: '<table style="border:6px groove #888"><tr><td rowspan=3 style="vertical-align:middle;border:3px inset #08c">Spans three rows</td><td>one</td></tr>'
          + '<tr><td>two</td></tr><tr><td valign=bottom>three</td></tr></table>',
      },
      expect: { files: { count: 1, type: 'application/pdf', pdfPages: 1, pdfText: ['Spans three rows', 'one', 'two', 'three'] } },
      source: 'CSS 2.1 sections 17.5.3 (vertical-align in cells) and 17.6.3 (border styles); the two tones follow the darkening browsers use; checked in test/table-layout.test.ts',
    },
    {
      title: 'a nested table that runs onto a second page repeats its header there',
      args: {
        input: `<table border=1 style="border-collapse:collapse"><tr><th>Group</th><th>Detail</th></tr><tr><td>Fruit</td><td>Stock:<table border=1 style="border-collapse:collapse"><thead><tr><th>Item</th><th>Count</th></tr></thead><tbody>${
          Array.from({ length: 60 }, (_, i) => `<tr><td>item ${i + 1}</td><td>${(i + 1) * 3}</td></tr>`).join('')}</tbody></table></td></tr></table>`,
      },
      expect: { files: { count: 1, type: 'application/pdf', pdfPages: 2, pdfText: ['Group', 'Item', 'Count', 'item 1', 'item 60', '180'] } },
      source: 'CSS 2.1 section 17.2 (table-header-group repeated on each page); the header position on page 2 is checked in test/table-layout.test.ts',
    },
    { title: 'Greek letters and maths symbols drawn with the embedded font', args: { input: '<p>π ≈ 3.14, Ωμέγα → Łódź</p>' }, expect: { data: { replacedCharacters: 0 }, files: { count: 1, pdfText: ['π ≈ 3.14, Ωμέγα → Łódź'] } } },
    { title: 'an emoji is refused unless replaced', args: { input: '<p>Thanks 😀</p>' }, expect: { error: 'U+1F600' } },
  ],
};
