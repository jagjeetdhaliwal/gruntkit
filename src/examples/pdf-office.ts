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
  'pptx-to-pdf': [
    { args: { input: { fixture: 'pdf-office-pptx' } },
      expect: { files: { count: 1, type: 'application/pdf', pdfPages: 2, pdfText: ['Launch Plan', 'Ship the beta', 'Collect feedback', 'Timeline', 'June: release'] } }, source: 'hand-written .pptx, read back with pdf.js' },
  ],
  'html-to-pdf': [
    { args: { input: '<h1>Invoice</h1><p>Total: <b>€42.00</b></p><ul><li>Design<li>Build</ul><table><tr><th>Item<th>Qty<tr><td>Hours<td>6</table>' },
      expect: { files: { count: 1, type: 'application/pdf', pdfPages: 1, pdfText: ['Invoice', 'Total: €42.00', 'Design', 'Build', 'Item', 'Qty', 'Hours', '6'] } }, source: 'read back with pdf.js' },
    { title: 'characters outside the built-in fonts are refused unless replaced', args: { input: '<p>π ≈ 3.14</p>' }, expect: { error: 'U+03C0' } },
  ],
};
