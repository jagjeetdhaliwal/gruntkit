import { strToU8, zipSync } from 'fflate';
import { encodePng } from '../engines/images/animation.ts';
import { newRaster } from '../engines/images/pixels.ts';
import { addFixture } from './fixtures.ts';
import type { Examples } from './types.ts';

// A hand-written Word file with a heading, mixed emphasis, a bulleted list with a nested
// item, a numbered list, a table with a header row and a 2 x 2 PNG picture.
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const rels = (entries: [string, string, string][]) =>
  `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`;
const run = (text: string, props = '') => `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const para = (runs: string, pPr = '') => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${runs}</w:p>`;
const item = (text: string, numId: number, level = 0) => para(run(text), `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${numId}"/></w:numPr>`);
const cell = (text: string) => `<w:tc>${para(run(text))}</w:tc>`;
const picture = '<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="190500" cy="190500"/>'
  + `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData><a:blip xmlns:r="${REL}" r:embed="rId9"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;

addFixture('docx-lists', async () => {
  const dot = newRaster(2, 2);
  dot.data.fill(255);
  return {
    name: 'packing.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    bytes: zipSync({
      '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
      '_rels/.rels': strToU8(rels([['rId1', 'officeDocument', 'word/document.xml']])),
      'word/_rels/document.xml.rels': strToU8(rels([['rId1', 'styles', 'styles.xml'], ['rId2', 'numbering', 'numbering.xml'], ['rId9', 'image', 'media/image1.png']])),
      'word/styles.xml': strToU8(`<w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style></w:styles>`),
      'word/numbering.xml': strToU8(`<w:numbering xmlns:w="${W}">`
        + '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="o"/></w:lvl></w:abstractNum>'
        + '<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>'
        + '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>'),
      'word/media/image1.png': encodePng(dot),
      'word/document.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}"><w:body>`
        + para(run('Packing list'), '<w:pStyle w:val="Heading1"/>')
        + para(run('Pack ') + run('light', '<w:b/>') + run(' and ') + run('early', '<w:i/>') + run('.'))
        + item('Clothes', 1) + item('Socks', 1, 1) + item('Toothbrush', 1)
        + item('Lock the door', 2) + item('Water the plants', 2)
        + `<w:tbl><w:tr><w:trPr><w:tblHeader/></w:trPr>${cell('Bag')}${cell('Weight')}</w:tr><w:tr>${cell('Rucksack')}${cell('7 kg')}</w:tr></w:tbl>`
        + para(picture)
        + '<w:sectPr/></w:body></w:document>'),
    }, { mtime: new Date(1980, 0, 1) }),
  };
});

const DOCX = { fixture: 'docx-lists' };

export const officeTextExamples: Examples = {
  'docx-to-text': [
    { args: { input: DOCX }, expect: { text: 'Packing list\n\nPack light and early.\n\n- Clothes\n  - Socks\n- Toothbrush\n\n1. Lock the door\n2. Water the plants\n\nBag\tWeight\nRucksack\t7 kg' } },
    { title: 'a table row by row', args: { input: { fixture: 'pdf-office-docx' } }, expect: { text: 'Quarterly Report\n\nSales grew by 12% – a record.\n\nRegion\tTotal\nNorth\t1,250\n\nAppendix' } },
    { title: 'not a Word file', args: { input: { fixture: 'txt' } }, expect: { error: 'docx' } },
  ],
  'docx-to-html': [
    { title: 'body only, picture embedded', args: { input: DOCX, fullPage: false },
      expect: { files: { count: 1, type: 'text/html', contains: ['<h1>Packing list</h1>', '<p>Pack <strong>light</strong> and <em>early</em>.</p>', '<ul>\n<li>Clothes\n<ul>\n<li>Socks</li></ul></li>\n<li>Toothbrush</li></ul>', '<ol>\n<li>Lock the door</li>\n<li>Water the plants</li></ol>', '<thead><tr><th>Bag</th><th>Weight</th></tr></thead>', '<img src="data:image/png;base64,'] }, data: { name: 'packing.html', images: 0 } } },
    { title: 'pictures as separate files', args: { input: DOCX, images: 'files' }, expect: { files: { count: 2 }, data: { images: 1 }, contains: ['1 image saved as separate files under images/'] } },
  ],
  'docx-to-markdown': [
    { args: { input: DOCX, images: 'drop' }, expect: { data: { name: 'packing.md', images: 0, markdown: '# Packing list\n\nPack **light** and *early*.\n\n- Clothes\n  - Socks\n- Toothbrush\n\n1. Lock the door\n2. Water the plants\n\n| Bag | Weight |\n| --- | --- |\n| Rucksack | 7 kg |\n' }, files: { count: 1, type: 'text/markdown' }, contains: ['1 image left out'] } },
    { title: 'pictures saved beside the Markdown', args: { input: DOCX }, expect: { files: { count: 2 }, contains: ['![](images/image1.png)'] } },
  ],
  'odt-to-text': [
    { args: { input: { fixture: 'odt' } }, expect: { text: 'Meeting notes\n\nWe agreed on a new plan.[1]\n\n1. Book the room\n2. Send invites\n\nOwner\tAda\n\nNotes\n\n[1] See the minutes.' } },
  ],
};
