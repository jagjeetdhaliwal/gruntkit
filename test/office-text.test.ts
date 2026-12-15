// Word and OpenDocument text out as text, Markdown and HTML (doc-text.ts): list numbering, merged
// cells, tabs and spaces, links and repeated rows, on packages written here by hand.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { getTool, runTool, type FileData } from '../src/index.ts';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function docx(body: string, extra: { numbering?: string; links?: Record<string, string> } = {}): FileData {
  const rels = [
    ...(extra.numbering ? [`<Relationship Id="rIdNum" Type="${REL}/numbering" Target="numbering.xml"/>`] : []),
    ...Object.entries(extra.links ?? {}).map(([id, url]) => `<Relationship Id="${id}" Type="${REL}/hyperlink" Target="${url}" TargetMode="External"/>`),
  ];
  return {
    name: 'test.docx', type: '',
    bytes: zipSync({
      '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
      '_rels/.rels': strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`),
      'word/_rels/document.xml.rels': strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`),
      'word/document.xml': strToU8(`<w:document xmlns:w="${W}" xmlns:r="${REL}"><w:body>${body}</w:body></w:document>`),
      ...(extra.numbering ? { 'word/numbering.xml': strToU8(`<w:numbering xmlns:w="${W}">${extra.numbering}</w:numbering>`) } : {}),
    }),
  };
}

function odt(body: string): FileData {
  const ns = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"';
  return {
    name: 'test.odt', type: '',
    bytes: zipSync({
      mimetype: strToU8('application/vnd.oasis.opendocument.text'),
      'content.xml': strToU8(`<office:document-content ${ns} office:version="1.3"><office:body><office:text>${body}</office:text></office:body></office:document-content>`),
    }),
  };
}

const call = (id: string, args: Record<string, unknown>) => runTool(getTool(id)!, args);
/** The structured part of a result, for the two fields these tests read. */
const dataOf = (result: { data?: unknown }) => result.data as { html: string; markdown: string };
const p = (runs: string, pPr = '') => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${runs}</w:p>`;
const r = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
const item = (text: string, level: number) => p(r(text), `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="1"/></w:numPr>`);
const tc = (text: string, props = '') => `<w:tc>${props ? `<w:tcPr>${props}</w:tcPr>` : ''}${p(r(text))}</w:tc>`;

test('Word lists keep their start number and numbering style', async () => {
  const numbering = '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="5"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>'
    + '<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2)"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>';
  const input = docx(item('first', 0) + item('sub a', 1) + item('sub b', 1) + item('second', 0), { numbering });
  assert.equal((await call('docx-to-text', { input })).text, '5. first\n  a) sub a\n  b) sub b\n6. second');
  assert.equal(dataOf(await call('docx-to-html', { input, fullPage: false })).html,
    '<ol start="5">\n<li>first\n<ol type="a">\n<li>sub a</li>\n<li>sub b</li></ol></li>\n<li>second</li></ol>\n');
  assert.match(dataOf(await call('docx-to-markdown', { input })).markdown, /^5\. first\n/);
});

test('merged table cells keep the cells after them in their own columns', async () => {
  const table = '<w:tbl>'
    + `<w:tr>${tc('AB', '<w:gridSpan w:val="2"/>')}${tc('C')}</w:tr>`
    + `<w:tr>${tc('D', '<w:vMerge w:val="restart"/>')}${tc('E')}${tc('F|G')}</w:tr>`
    + `<w:tr>${tc('', '<w:vMerge/>')}${tc('H')}${tc('I')}</w:tr></w:tbl>`;
  const input = docx(table);
  assert.equal((await call('docx-to-text', { input })).text, 'AB\t\tC\nD\tE\tF|G\n\tH\tI');
  assert.equal(dataOf(await call('docx-to-markdown', { input })).markdown, '| AB |  | C |\n| --- | --- | --- |\n| D | E | F\\|G |\n|  | H | I |\n');
  const cell = (text: string, attrs = '') => `<table:table-cell${attrs}><text:p>${text}</text:p></table:table-cell>`;
  const sheet = odt('<table:table>'
    + `<table:table-row>${cell('AB', ' table:number-columns-spanned="2"')}<table:covered-table-cell/>${cell('C')}</table:table-row>`
    + `<table:table-row table:number-rows-repeated="2">${cell('x')}${cell('y')}${cell('z')}</table:table-row></table:table>`);
  assert.equal((await call('odt-to-text', { input: sheet })).text, 'AB\t\tC\nx\ty\tz\nx\ty\tz');
});

test('tabs and repeated spaces are kept in plain text; links are links in Markdown and HTML', async () => {
  const input = docx(p(`${r('A')}<w:r><w:tab/></w:r>${r('B  C')}`) + p(`${r('See ')}<w:hyperlink r:id="rIdL">${r('the site')}</w:hyperlink>${r(' now.')}`), { links: { rIdL: 'https://example.com/a?b=1&amp;c=2' } });
  assert.equal((await call('docx-to-text', { input })).text, 'A\tB  C\n\nSee the site (https://example.com/a?b=1&c=2) now.');
  assert.equal(dataOf(await call('docx-to-markdown', { input })).markdown, 'A B C\n\nSee [the site](https://example.com/a?b=1&c=2) now.\n');
  assert.match(dataOf(await call('docx-to-html', { input, fullPage: false })).html, /<p>A B {2}C<\/p>\n<p>See <a href="https:\/\/example\.com\/a\?b=1&amp;c=2">the site<\/a> now\.<\/p>/);
  const doc = odt('<text:p>Tab<text:tab/>after\n   spread</text:p><text:p>a<text:s text:c="3"/>b</text:p>');
  assert.equal((await call('odt-to-text', { input: doc })).text, 'Tab\tafter spread\n\na   b');
});
