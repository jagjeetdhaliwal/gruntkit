import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { extractText } from '../src/engines/pdf/text.ts';
import { formatNumber } from '../src/engines/office/numfmt.ts';
import { parseColor, parseDocument } from '../src/engines/office/html.ts';
import { need } from '../src/platform.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { ToolError, runTool, type FileData } from '../src/registry.ts';
import { pdfOfficeTools } from '../src/tools/pdf-office.ts';

const platform = await nodePlatform();

const call = async (id: string, args: Record<string, unknown>) => {
  const tool = pdfOfficeTools.find((t) => t.id === id);
  assert.ok(tool, `tool ${id} is exported`);
  return runTool(tool, args, platform);
};
const rejects = (id: string, args: Record<string, unknown>, pattern: RegExp) =>
  assert.rejects(call(id, args), (error: unknown) => error instanceof ToolError && pattern.test(error.message));

/** Convert and return the result, the PDF and the text of each page. */
async function convert(id: string, args: Record<string, unknown>) {
  const result = await call(id, args);
  assert.equal(result.files?.length, 1);
  const pdf = result.files![0]!;
  assert.equal(pdf.type, 'application/pdf');
  const pages = (await extractText(pdf, platform)).map((page) => page.text);
  const doc = await PDFDocument.load(pdf.bytes);
  return { result, data: result.data as Record<string, any>, pdf, pages, all: pages.join('\n'), doc };
}

/** Assert that the strings occur in the text in this order. */
function inOrder(text: string, parts: string[]): void {
  let from = 0;
  for (const part of parts) {
    const at = text.indexOf(part, from);
    assert.ok(at !== -1, `"${part}" should follow position ${from} in:\n${text}`);
    from = at + part.length;
  }
}

const zip = (name: string, parts: Record<string, string | Uint8Array>): FileData => ({
  name, type: 'application/zip',
  bytes: zipSync(Object.fromEntries(Object.entries(parts).map(([path, body]) => [path, typeof body === 'string' ? strToU8(body) : body]))),
});

async function png(width: number, height: number): Promise<Uint8Array> {
  const graphics = platform.graphics!;
  const surface = graphics.create(width, height);
  surface.context.fillStyle = '#c00';
  surface.context.fillRect(0, 0, width, height);
  return graphics.encode(surface, 'png');
}

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const rels = (entries: [id: string, type: string, target: string, external?: boolean][]) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${PKG_REL}">${entries.map(([id, type, target, external]) =>
    `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;

// ---------------------------------------------------------------------------
// Word

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const para = (body: string, props = '') => `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${body}</w:p>`;
const run = (text: string, props = '') => `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const listItem = (text: string, numId: number, level = 0) => para(run(text), `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${numId}"/></w:numPr>`);
const cell = (text: string) => `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>${para(run(text))}</w:tc>`;

async function docx(body: string, extra: Record<string, string | Uint8Array> = {}): Promise<FileData> {
  const styles = `<w:styles xmlns:w="${W}">
    <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
    <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>
    <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/></w:style>
  </w:styles>`;
  const numbering = `<w:numbering xmlns:w="${W}">
    <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val=""/></w:lvl></w:abstractNum>
    <w:abstractNum w:abstractNumId="1">
      <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>
      <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%1.%2)"/></w:lvl>
    </w:abstractNum>
    <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
    <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
  </w:numbering>`;
  return zip('report.docx', {
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    '_rels/.rels': rels([['rId1', 'officeDocument', 'word/document.xml']]),
    'word/_rels/document.xml.rels': rels([
      ['rId1', 'styles', 'styles.xml'], ['rId2', 'numbering', 'numbering.xml'], ['rId3', 'hyperlink', 'https://example.com/docs', true], ['rId4', 'image', 'media/image1.png'],
    ]),
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}" xmlns:r="${REL}"
      xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
      xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}<w:sectPr/></w:body></w:document>`,
    'word/styles.xml': styles,
    'word/numbering.xml': numbering,
    ...extra,
  });
}

const drawing = (id: string) => `<w:r><w:drawing><wp:inline><wp:extent cx="1270000" cy="635000"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="${id}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;

test('docx-to-pdf: headings, runs, lists, tables, links, tracked changes, page breaks and images', async () => {
  const body = [
    para(run('Quarterly Report'), '<w:pStyle w:val="Heading1"/>'),
    para(run('Plain, ') + run('bold', '<w:b/>') + run(' and ') + run('italic', '<w:i/>') + run(' and ') + run('underlined', '<w:u w:val="single"/>') + run(' text.')),
    para(run('Typography: “quoted” – dash — … €5 •')),
    listItem('First bullet', 1), listItem('Second bullet', 1),
    listItem('Step one', 2), listItem('Detail', 2, 1), listItem('Step two', 2),
    para(`<w:hyperlink r:id="rId3">${run('the docs')}</w:hyperlink>${run(' are online.')}`),
    para(`${run('Kept ')}<w:ins w:id="1" w:author="A">${run('inserted ')}</w:ins><w:del w:id="2" w:author="A"><w:r><w:delText>REMOVED </w:delText></w:r></w:del>${run('end.')}`),
    `<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid><w:tr>${cell('Region')}${cell('Sales')}</w:tr><w:tr>${cell('North')}${cell('1,200')}</w:tr><w:tr>${cell('South')}${cell('950')}</w:tr></w:tbl>`,
    para(run('Before break') + '<w:r><w:br w:type="page"/></w:r>' + run('After break')),
    para(run('Second section'), '<w:pStyle w:val="Heading2"/>'),
    para(drawing('rId4')),
  ].join('');
  const file = await docx(body, { 'word/media/image1.png': await png(40, 20) });
  const { pages, all, data, doc } = await convert('docx-to-pdf', { input: file });

  assert.equal(pages.length, 2, 'the page break starts a second page');
  assert.equal(doc.getPage(0).getSize().width, 595.28, 'A4 by default');
  inOrder(pages[0]!, ['Quarterly Report', 'Plain, bold and italic and underlined text.', '“quoted” – dash — … €5 •',
    '• First bullet', '• Second bullet', '1. Step one', '1.a) Detail', '2. Step two',
    'the docs (https://example.com/docs) are online.', 'Kept inserted end.', 'Region', 'Sales', 'North', '1,200', 'South', '950', 'Before break']);
  assert.ok(!all.includes('REMOVED'), 'deleted text is left out');
  inOrder(pages[1]!, ['After break', 'Second section']);
  assert.equal(data.images, 1);
  assert.equal(data.tables, 1);
  assert.equal(data.listItems, 5);
  assert.equal(data.headings, 2);
  assert.equal(data.deletedRuns, 1);
  assert.equal(data.pages, 2);
});

test('docx-to-pdf: Greek letters and arrows are drawn with the embedded font; emoji are rejected or replaced and counted', async () => {
  assert.ok((await convert('docx-to-pdf', { input: await docx(para(run('Alpha α and omega ω → end'))) })).all.includes('Alpha α and omega ω → end'));
  const file = await docx(para(run('Alpha α and smile 😀 ✓ end')));
  await rejects('docx-to-pdf', { input: file }, /"😀" \(U\+1F600\)/);
  const { all, data } = await convert('docx-to-pdf', { input: file, replaceUnsupported: true });
  assert.ok(all.includes('Alpha α and smile ? ? end'), all);
  assert.equal(data.replacedCharacters, 2);
});

test('docx-to-pdf: wrong inputs', async () => {
  await rejects('docx-to-pdf', { input: { name: 'x.docx', type: '', bytes: strToU8('hello') } }, /is not a Word document \(\.docx\): it holds plain text/);
  await rejects('docx-to-pdf', { input: { name: 'old.doc', type: '', bytes: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]) } }, /^old\.doc is in the older Word format \(\.doc\), which this tool cannot read\. Open it in Word, LibreOffice or Google Docs and save it as \.docx; that copy can be read here\.$/);
  await rejects('docx-to-pdf', { input: zip('x.docx', { 'readme.txt': 'hi' }) }, /no document\.xml part/);
});

// ---------------------------------------------------------------------------
// Excel

const X = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

function xlsx(sheets: { name: string; xml: string; state?: string }[], shared: string[], numFmts: [number, string][], xfs: number[]): FileData {
  const parts: Record<string, string> = {
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    '_rels/.rels': rels([['rId1', 'officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml': `<workbook xmlns="${X}" xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"${s.state ? ` state="${s.state}"` : ''}/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': rels([...sheets.map((_, i): [string, string, string] => [`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`]), ['rS', 'sharedStrings', 'sharedStrings.xml'], ['rT', 'styles', 'styles.xml']]),
    'xl/sharedStrings.xml': `<sst xmlns="${X}">${shared.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`,
    'xl/styles.xml': `<styleSheet xmlns="${X}"><numFmts>${numFmts.map(([id, code]) => `<numFmt numFmtId="${id}" formatCode="${code.replace(/"/g, '&quot;')}"/>`).join('')}</numFmts>`
      + `<cellXfs>${xfs.map((id) => `<xf numFmtId="${id}"/>`).join('')}</cellXfs></styleSheet>`,
  };
  sheets.forEach((s, i) => { parts[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet xmlns="${X}"><sheetData>${s.xml}</sheetData>${s.name === 'Data' ? '<mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells>' : ''}</worksheet>`; });
  return zip('book.xlsx', parts);
}

test('xlsx-to-pdf: values, number formats, dates, booleans, formulas and sheet headings', async () => {
  // Styles: 0 General, 1 "0.00", 2 "#,##0", 3 "0%", 4 built-in date 14, 5 custom date, 6 custom text date, 7 fraction (not supported), 8 currency
  const xfs = [0, 2, 3, 9, 14, 164, 165, 12, 166];
  const fmts: [number, string][] = [[164, 'dd/mm/yyyy'], [165, 'mmm d, yyyy'], [166, '"€"#,##0.00']];
  const shared = ['Item', 'Amount', 'Widget', 'Gadget'];
  const rows = `
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>When</t></is></c><c r="D1" t="inlineStr"><is><t>Ok</t></is></c></row>
    <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" s="1"><v>3.14159</v></c><c r="C2" s="4"><v>45000</v></c><c r="D2" t="b"><v>1</v></c></row>
    <row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3" s="2"><v>1234567.4</v></c><c r="C3" s="5"><v>45000</v></c><c r="D3" t="b"><v>0</v></c></row>
    <row r="4"><c r="A4" t="str"><f>"Sum"</f><v>Total</v></c><c r="B4" s="3"><f>B2/B3</f><v>0.256</v></c><c r="C4" s="6"><v>45000.75</v></c><c r="D4" s="8"><v>-1234.5</v></c></row>
    <row r="5"><c r="A5" s="7"><v>0.5</v></c><c r="B5"><v>0.1</v></c><c r="C5"><f>NOW()</f></c></row>`;
  const second = '<row r="2"><c r="B2" t="inlineStr"><is><t>Only cell</t></is></c></row>';
  const file = xlsx([{ name: 'Data', xml: rows }, { name: 'Notes', xml: second }, { name: 'Secret', xml: second, state: 'hidden' }], shared, fmts, xfs);
  const { pages, data } = await convert('xlsx-to-pdf', { input: file });

  assert.equal(pages.length, 2, 'one page per sheet');
  inOrder(pages[0]!, ['Data', 'Item', 'Amount', 'When', 'Ok',
    'Widget', '3.14', '2023-03-15', 'TRUE',
    'Gadget', '1,234,567', '15/03/2023', 'FALSE',
    'Total', '26%', 'Mar 15, 2023', '-€1,234.50',
    '0.5', '0.1']);
  inOrder(pages[1]!, ['Notes', 'Only cell']);
  assert.ok(!pages.join('\n').includes('Secret'), 'hidden sheets are skipped');
  assert.equal(data.storedValues, 1, 'the fraction format shows the stored value');
  assert.equal(data.uncachedFormulas, 1);
  assert.equal(data.mergedRanges, 1);
  assert.equal(data.hiddenSheetsSkipped, 1);
  assert.deepEqual(data.sheets.map((s: any) => [s.sheet, s.rows, s.columns]), [['Data', 5, 4], ['Notes', 1, 1]]);

  const only = await convert('xlsx-to-pdf', { input: file, sheets: 'Secret' });
  assert.equal(only.pages.length, 1);
  assert.ok(only.pages[0]!.includes('Only cell'));
  await rejects('xlsx-to-pdf', { input: file, sheets: 'Nope' }, /no sheet "Nope".*1: Data/);
});

test('xlsx-to-pdf: a long sheet runs over pages with the header row repeated', async () => {
  let xml = '<row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c><c r="B1" t="inlineStr"><is><t>Value</t></is></c></row>';
  for (let r = 2; r <= 301; r++) xml += `<row r="${r}"><c r="A${r}" t="inlineStr"><is><t>row${r - 1}</t></is></c><c r="B${r}"><v>${r * 10}</v></c></row>`;
  const { pages, data } = await convert('xlsx-to-pdf', { input: xlsx([{ name: 'Long', xml }], [], [], [0]) });
  assert.ok(pages.length >= 3, `300 rows take several pages, got ${pages.length}`);
  for (const page of pages) assert.match(page, /^(Long\n)?Name Value\n/, 'every page starts with the header row');
  const body = pages.join('\n');
  inOrder(body, ['row1 20', 'row2 30', 'row150 1510', 'row300 3010']);
  assert.equal((body.match(/row\d+ /g) ?? []).length, 300, 'no row is lost or repeated');
  assert.equal(data.sheets[0].pages, pages.length);
});

test('xlsx-to-pdf: a wide sheet goes landscape', async () => {
  let row = '';
  for (let c = 0; c < 12; c++) row += `<c r="${String.fromCharCode(65 + c)}1" t="inlineStr"><is><t>Column heading ${c + 1}</t></is></c>`;
  const { doc, data } = await convert('xlsx-to-pdf', { input: xlsx([{ name: 'Wide', xml: `<row r="1">${row}</row><row r="2"><c r="A2"><v>1</v></c></row>` }], [], [], [0]) });
  const { width, height } = doc.getPage(0).getSize();
  assert.ok(width > height);
  assert.equal(data.sheets[0].orientation, 'landscape');
});

test('number formats: known answers', () => {
  const cases: [number, string, string][] = [
    [1234.5, '#,##0.00', '1,234.50'], [0.256, '0.0%', '25.6%'], [-1234.5, '#,##0.00;(#,##0.00)', '(1,234.50)'], [12345.678, '0.00E+00', '1.23E+04'],
    [0, '0.00;-0.00;"zero"', 'zero'], [-2, '0.00', '-2.00'], [2.5, '0', '3'], [1234567, '#,##0,', '1,235'], [0.05, '0.0#', '0.05'], [7, '000', '007'],
    [45000, 'yyyy-mm-dd', '2023-03-15'], [45000, 'd-mmm-yy', '15-Mar-23'], [45000, 'dddd, mmmm d', 'Wednesday, March 15'],
    [60, 'yyyy-mm-dd', '1900-02-29'], [61, 'yyyy-mm-dd', '1900-03-01'], [1, 'yyyy-mm-dd', '1900-01-01'],
    [0.5, 'h:mm AM/PM', '12:00 PM'], [0.75, 'h:mm:ss', '18:00:00'], [1.5, '[h]:mm:ss', '36:00:00'], [45000.5, 'yyyy-mm-dd hh:mm', '2023-03-15 12:00'],
    [0.000011574, 'mm:ss.0', '00:01.0'],
  ];
  for (const [value, code, expected] of cases) assert.equal(formatNumber(value, code), expected, `${value} as ${code}`);
  assert.equal(formatNumber(0, 'yyyy-mm-dd', { date1904: true }), '1904-01-01');
  assert.equal(formatNumber(0.5, '# ?/?'), undefined, 'fractions are not applied');
  assert.equal(formatNumber(5, '[>100]0;0'), undefined, 'conditions are not applied');
});

// ---------------------------------------------------------------------------
// PowerPoint

const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const xfrm = (x: number, y: number, w: number, h: number) => `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>`;
const shape = (id: number, text: string, options: { ph?: string; box?: [number, number, number, number] } = {}) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="s${id}"/><p:cNvSpPr/><p:nvPr>${options.ph ? `<p:ph ${options.ph}/>` : ''}</p:nvPr></p:nvSpPr>`
  + `<p:spPr>${options.box ? xfrm(...options.box) : ''}</p:spPr><p:txBody><a:bodyPr/>${text}</p:txBody></p:sp>`;
const ap = (text: string, lvl?: number, extra = '') => `<a:p>${lvl !== undefined || extra ? `<a:pPr${lvl ? ` lvl="${lvl}"` : ''}>${extra}</a:pPr>` : ''}<a:r><a:rPr lang="en-US"/><a:t>${text}</a:t></a:r></a:p>`;
const slideXml = (tree: string) => `<p:sld xmlns:p="${P}" xmlns:a="${A}" xmlns:r="${REL}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${tree}</p:spTree></p:cSld></p:sld>`;

async function pptx(): Promise<FileData> {
  const master = `<p:sldMaster xmlns:p="${P}" xmlns:a="${A}"><p:cSld><p:spTree>
      ${shape(2, '', { ph: 'type="title"', box: [457200, 274638, 8229600, 1143000] })}
      ${shape(3, '', { ph: 'type="body" idx="1"', box: [457200, 1600200, 8229600, 4525963] })}
    </p:spTree></p:cSld><p:txStyles><p:titleStyle/><p:bodyStyle>
      <a:lvl1pPr><a:buChar char="•"/></a:lvl1pPr><a:lvl2pPr><a:buChar char="–"/></a:lvl2pPr>
    </p:bodyStyle><p:otherStyle/></p:txStyles></p:sldMaster>`;
  const layout = `<p:sldLayout xmlns:p="${P}" xmlns:a="${A}"><p:cSld><p:spTree></p:spTree></p:cSld></p:sldLayout>`;
  // Slide 1: shapes stored out of reading order; the right-hand box is stored before the left-hand one.
  const slide1 = slideXml([
    shape(5, ap('Bottom note'), { box: [457200, 6000000, 8000000, 400000] }),
    shape(4, ap('Right column'), { box: [5000000, 1600200, 3000000, 1000000] }),
    shape(3, ap('Main point') + ap('Sub point', 1) + ap('Second point'), { ph: 'type="body" idx="1"' }),
    shape(2, ap('Launch Plan'), { ph: 'type="title"' }),
    `<p:pic><p:nvPicPr><p:cNvPr id="6" name="Logo"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId9"/></p:blipFill><p:spPr>${xfrm(457200, 5000000, 1270000, 635000)}</p:spPr></p:pic>`,
  ].join(''));
  const slide2 = slideXml(shape(2, ap('Numbers'), { ph: 'type="title"' }) + shape(3, ap('One', 0, '<a:buAutoNum type="arabicPeriod"/>') + ap('Two', 0, '<a:buAutoNum type="arabicPeriod"/>'), { ph: 'type="body" idx="1"' }));
  const notes = `<p:notes xmlns:p="${P}" xmlns:a="${A}"><p:cSld><p:spTree>${shape(2, ap('Remember the budget'), { ph: 'type="body" idx="1"' })}</p:spTree></p:cSld></p:notes>`;
  return zip('deck.pptx', {
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    '_rels/.rels': rels([['rId1', 'officeDocument', 'ppt/presentation.xml']]),
    'ppt/presentation.xml': `<p:presentation xmlns:p="${P}" xmlns:r="${REL}"><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels([['rId2', 'slide', 'slides/slide1.xml'], ['rId3', 'slide', 'slides/slide2.xml']]),
    'ppt/slides/slide1.xml': slide1,
    'ppt/slides/slide2.xml': slide2,
    'ppt/slides/_rels/slide1.xml.rels': rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId9', 'image', '../media/image1.png'], ['rId8', 'notesSlide', '../notesSlides/notesSlide1.xml']]),
    'ppt/slides/_rels/slide2.xml.rels': rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']]),
    'ppt/slideLayouts/slideLayout1.xml': layout,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]),
    'ppt/slideMasters/slideMaster1.xml': master,
    'ppt/notesSlides/notesSlide1.xml': notes,
    'ppt/media/image1.png': await png(40, 20),
  });
}

test('pptx-to-pdf: one landscape page per slide, text in reading order, bullet levels, pictures and notes', async () => {
  const file = await pptx();
  const { pages, doc, data } = await convert('pptx-to-pdf', { input: file });
  assert.equal(pages.length, 2);
  const { width, height } = doc.getPage(0).getSize();
  assert.deepEqual([width, height], [720, 540]);
  inOrder(pages[0]!, ['Launch Plan', '• Main point', '• Sub point', '• Second point', 'Right column', 'Bottom note']);
  inOrder(pages[1]!, ['Numbers', '1. One', '2. Two']);
  assert.equal(data.images, 1);
  assert.deepEqual(data.slides.map((s: any) => s.title), ['Launch Plan', 'Numbers']);

  const withNotes = await convert('pptx-to-pdf', { input: file, notes: true });
  assert.equal(withNotes.pages.length, 3);
  inOrder(withNotes.pages[1]!, ['Notes for slide 1', 'Remember the budget']);
});

// ---------------------------------------------------------------------------
// HTML

test('html tokenizer: implied end tags, void elements, raw text and attributes', () => {
  const root = parseDocument('<P class=x>One<p>Two<ul><li>a<li>b<ol><li>x</ol></ul><table><tr><td>1<td>2<tr><td>3</table><br/><img src="a.png" alt="A &amp; B"><script>if (a < b) {}</script>');
  const shape = (node: any): any => (typeof node === 'string' ? node : [node.name, ...node.children.map(shape)]);
  assert.deepEqual(root.children.map(shape), [
    ['p', 'One'], ['p', 'Two'], ['ul', ['li', 'a'], ['li', 'b', ['ol', ['li', 'x']]]],
    ['table', ['tr', ['td', '1'], ['td', '2']], ['tr', ['td', '3']]], ['br'], ['img'], ['script', 'if (a < b) {}'],
  ]);
  const img = root.children[5] as any;
  assert.equal(img.attrs.alt, 'A & B');
  assert.equal((root.children[0] as any).attrs.class, 'x');
});

test('html-to-pdf: the stated subset', async () => {
  const image = `data:image/png;base64,${Buffer.from(await png(30, 30)).toString('base64')}`;
  const html = `<!DOCTYPE html><html><head><title>Guide &amp; Notes</title><style>p { color: red }</style><script>document.write("NO")</script></head><body>
    <h1>Main &ndash; Title</h1>
    <p>Para with <b>bold</b>, <i>italic</i> and <code>code()</code> &hellip; &euro;5 &ldquo;q&rdquo; &#8217;s&nbsp;end
    <p>See <a href="https://example.org/a?x=1&amp;y=2">the site</a>.
    <ul><li>one<li>two<ul><li>two-a</ul><li>three</ul>
    <ol start="3"><li>third<li>fourth</ol>
    <blockquote>Quoted words</blockquote>
    <pre>  indented
    code</pre>
    <hr>
    <table><tr><th>Name<th>Qty<tr><td>Apple<td>4<tr><td>Pear<td>7</table>
    <custom-thing>Unknown element text</custom-thing>
    <img src="${image}" alt="dot"><img src="https://example.com/x.png" alt="remote">
  </body></html>`;
  const { all, data, doc } = await convert('html-to-pdf', { input: html });
  inOrder(all, ['Main – Title', 'Para with bold, italic and code() … €5 “q” ’s end',
    'See the site (https://example.org/a?x=1&y=2).', '• one', '• two', '• two-a', '• three', '3. third', '4. fourth',
    'Quoted words', 'indented', 'code', 'Name Qty', 'Apple 4', 'Pear 7', 'Unknown element text', '[image: remote]']);
  assert.ok(!all.includes('color') && !all.includes('NO'), 'style and script are ignored');
  assert.equal(data.images, 1);
  assert.equal(data.externalImages, 1);
  assert.equal(data.tables, 1);
  assert.equal(doc.getTitle(), 'Guide & Notes');
});

/** Each text item of each page: its text, left x, size and font family (from pdf.js). */
async function items(pdf: FileData): Promise<{ str: string; x: number; y: number; width: number; size: number; family: string }[][]> {
  const pdfjs = await need(platform, 'pdfReader')();
  const task = pdfjs.getDocument({ data: pdf.bytes.slice(), verbosity: 0, useSystemFonts: false, disableFontFace: true });
  const doc = await task.promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const content = await (await doc.getPage(n)).getTextContent();
    const styles = content.styles as Record<string, { fontFamily: string }>;
    pages.push((content.items as { str: string; transform: number[]; width: number; fontName: string }[])
      .filter((item) => item.str.trim() !== '')
      .map((item) => ({ str: item.str, x: item.transform[4]!, y: item.transform[5]!, width: item.width, size: Math.hypot(item.transform[2]!, item.transform[3]!), family: styles[item.fontName]?.fontFamily ?? '' })));
  }
  await task.destroy();
  return pages;
}

test('html-to-pdf: inline styles for alignment, size, family, colour, table widths and centring, and page breaks', async () => {
  const html = `<p style="text-align:center">Mid</p><p style="text-align:right">Right</p><p>Left</p>
    <p><span style="font-size:22pt">Big</span> <span style="font-family:'Times New Roman',serif">Serif</span> <span style="color:#c00000;background:url(http://example.com/x)">Red</span></p>
    <p style="text-align:justify">${'word '.repeat(60)}end</p>
    <table style="margin-left:auto;margin-right:auto"><colgroup><col style="width:100pt"><col style="width:50pt"></colgroup>
    <tr><td colspan="2" style="background-color:#ddebf7">Wide</td></tr><tr><td>Cola</td><td>Colb</td></tr></table>
    <hr style="page-break-after:always"><p>Next page</p>`;
  const { pdf, pages, data } = await convert('html-to-pdf', { input: html });
  assert.equal(pages.length, 2, 'the page break starts a new page');
  assert.equal(pages[1], 'Next page');
  assert.equal(data.tables, 1);
  const [page] = await items(pdf);
  const find = (str: string) => page!.find((item) => item.str.startsWith(str))!;
  const width = 595.28, margin = 54;
  const mid = find('Mid');
  assert.ok(Math.abs(mid.x + mid.width / 2 - width / 2) < 1, `centred: ${mid.x}`);
  const right = find('Right');
  assert.ok(Math.abs(right.x + right.width - (width - margin)) < 1, `right-aligned: ${right.x + right.width}`);
  assert.ok(Math.abs(find('Left').x - margin) < 0.5);
  assert.ok(Math.abs(find('Big').size - 22) < 0.1, `22pt: ${find('Big').size}`);
  assert.ok(Math.abs(find('Red').size - 11) < 0.1);
  assert.match(find('Serif').family, /serif/i);
  assert.doesNotMatch(find('Red').family, /^serif$/i);
  // Justified: the first line of the long paragraph reaches the right margin; its last line does not.
  const lines = page!.filter((item) => item.str.startsWith('word'));
  assert.ok(lines.length >= 3);
  for (const line of lines.slice(0, -1)) assert.ok(Math.abs(line.x + line.width - (width - margin)) < 1.5, `justified line ends at ${line.x + line.width}`);
  const end = lines.at(-1)!;
  assert.ok(end.str.endsWith('end') && end.x + end.width < width - margin - 20);
  // The table is 150pt wide and centred, with the given column widths.
  const cola = find('Cola'), colb = find('Colb');
  assert.ok(Math.abs(colb.x - cola.x - 100) < 1, `col widths: ${colb.x - cola.x}`);
  assert.ok(Math.abs(cola.x - (width - 150) / 2) < 8, `centred table starts near ${(width - 150) / 2}: ${cola.x}`);
});

test('html-to-pdf: colours are read from a fixed set of forms only', () => {
  assert.deepEqual(parseColor('#c00000'), [192 / 255, 0, 0]);
  assert.deepEqual(parseColor('#0f0'), [0, 1, 0]);
  assert.deepEqual(parseColor('rgb(255, 0, 0)'), [1, 0, 0]);
  assert.deepEqual(parseColor('Red'), [1, 0, 0]);
  for (const bad of ['url(http://example.com/x)', 'expression(alert(1))', '#12345', 'rgb(1,2)', 'var(--x)', '', undefined]) assert.equal(parseColor(bad), undefined, String(bad));
});

test('html-to-pdf: unsupported characters', async () => {
  await rejects('html-to-pdf', { input: '<p>Pi is &pi; and 中</p>' }, /"中" \(U\+4E2D\)/);
  const { all, data } = await convert('html-to-pdf', { input: '<p>Pi is &pi; and 中</p>', replaceUnsupported: true });
  assert.ok(all.includes('Pi is π and ?'), all);
  assert.equal(data.replacedCharacters, 1);
  await rejects('html-to-pdf', { input: '   ' }, /empty/);
});

test('descriptions say what is not reproduced', () => {
  assert.deepEqual(pdfOfficeTools.map((t) => t.id), ['docx-to-pdf', 'xlsx-to-pdf', 'pptx-to-pdf', 'html-to-pdf', 'csv-to-pdf', 'rtf-to-pdf', 'odt-to-pdf', 'ods-to-pdf', 'xps-to-pdf']);
  for (const tool of pdfOfficeTools) assert.equal(tool.category, 'pdf');
  for (const tool of pdfOfficeTools.slice(0, 4)) {
    assert.match(tool.description, /not (a page-faithful|a copy|a picture|a browser)|does not copy/);
    // The full list of what is kept and what is dropped sits with the input, not in the intro.
    assert.match(tool.params.input!.description, /Dropped|Ignored|not drawn|left out/);
  }
});

test('Excel date serials become ISO 8601 in both date systems, with the 1900 leap-year bug', async () => {
  const { serialToIso } = await import('../src/engines/office/xlsx-data.ts');
  assert.equal(serialToIso(1, false), '1900-01-01');
  assert.equal(serialToIso(59, false), '1900-02-28');
  assert.equal(serialToIso(60, false), undefined); // 29 February 1900, which Excel counts but never was.
  assert.equal(serialToIso(61, false), '1900-03-01');
  assert.equal(serialToIso(45658, false), '2025-01-01');
  assert.equal(serialToIso(0.75, false), '18:00:00');
  assert.equal(serialToIso(45658.999999, false), '2025-01-02');
  assert.equal(serialToIso(0, true), '1904-01-01');
  assert.equal(serialToIso(44196, true), '2025-01-01'); // 1462 days fewer than the 1900 system.
});
