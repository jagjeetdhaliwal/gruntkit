import { strToU8, zipSync } from 'fflate';
import { addFixture } from './fixtures.ts';
import type { Examples } from './types.ts';

// Expected text was produced by pandoc 3.14 (the pandoc.wasm the website serves) and
// read through by hand. Word, ODT and EPUB results are zip packages: the examples
// check that the part holding the text is there and says what it should. Without
// pandoc these examples skip, as the media examples do without FFmpeg.

// An OpenDocument text written by hand from the ODF 1.3 specification: a heading,
// a paragraph with bold, a bulleted list and a table.
const ODF = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" office:version="1.3"';
addFixture('odt-minutes', async () => ({
  name: 'minutes.odt', type: 'application/vnd.oasis.opendocument.text',
  bytes: zipSync({
    mimetype: [strToU8('application/vnd.oasis.opendocument.text'), { level: 0 }],
    'META-INF/manifest.xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3">'
      + '<manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/>'
      + '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/></manifest:manifest>'),
    'styles.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?><office:document-styles ${ODF}><office:styles>`
      + '<style:style style:name="Heading_20_1" style:display-name="Heading 1" style:family="paragraph" style:default-outline-level="1"/></office:styles></office:document-styles>'),
    'content.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?><office:document-content ${ODF}>`
      + '<office:automatic-styles><style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style></office:automatic-styles>'
      + '<office:body><office:text>'
      + '<text:h text:style-name="Heading_20_1" text:outline-level="1">Team minutes</text:h>'
      + '<text:p>We agreed to <text:span text:style-name="T1">ship</text:span> on Friday.</text:p>'
      + '<text:list><text:list-item><text:p>Update the docs</text:p></text:list-item><text:list-item><text:p>Tag the release</text:p></text:list-item></text:list>'
      + '<table:table table:name="Owners"><table:table-column table:number-columns-repeated="2"/>'
      + '<table:table-row><table:table-cell><text:p>Task</text:p></table:table-cell><table:table-cell><text:p>Owner</text:p></table:table-cell></table:table-row>'
      + '<table:table-row><table:table-cell><text:p>Docs</text:p></table:table-cell><table:table-cell><text:p>Ada</text:p></table:table-cell></table:table-row></table:table>'
      + '</office:text></office:body></office:document-content>'),
  }, { mtime: new Date(1980, 0, 1) }),
}));

const DOCX = { fixture: 'docx-lists' };
const ODT = { fixture: 'odt-minutes' };
const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const NOTES = '# Trip notes\n\nPack **light** and *early*.\n\n- Passport\n- Charger\n\n| Day | Place |\n|-----|-------|\n| 1 | Lyon |\n';
// One Markdown text for the Markdown to rst, AsciiDoc and Typst examples: a heading, emphasis, code, a list and a link.
const SETUP = '# Install\n\nRun the *setup* script:\n\n```sh\n./setup.sh --fast\n```\n\n- one\n- two\n\nSee [the docs](https://example.com/docs).\n';

export const docConvertExamples: Examples = {
  'document-converter': [
    { title: 'Markdown to reStructuredText', args: { input: '# Title\n\nSome **bold** text.\n', to: 'rst' }, expect: { text: 'Title\n=====\n\nSome **bold** text.\n', data: { from: 'markdown', to: 'rst', name: 'document.rst' } } },
    { title: 'HTML (recognised from the text) to GitHub Markdown', args: { input: '<h2>Plan</h2><p>Ship <em>Friday</em>.</p><ul><li>Tests</li><li>Docs</li></ul>', to: 'gfm' }, expect: { text: '## Plan\n\nShip *Friday*.\n\n- Tests\n- Docs\n', data: { from: 'html' } } },
    { title: 'a Word file to GitHub Markdown', args: { file: DOCX, to: 'gfm' },
      expect: { text: '# Packing list\n\nPack **light** and *early*.\n\n- Clothes\n\n  - Socks\n\n- Toothbrush\n\n1.  Lock the door\n\n2.  Water the plants\n\n| Bag      | Weight |\n|----------|--------|\n| Rucksack | 7 kg   |\n', data: { from: 'docx', name: 'packing.md', images: 0 } } },
    { title: 'an EPUB to plain text', args: { file: { fixture: 'epub' }, to: 'plain' }, expect: { contains: ['1. The Storm\n\nThe wind rose at dusk.'], data: { from: 'epub', to: 'plain', name: 'lighthouse.txt', images: 1 }, files: { count: 1 } } },
    { title: 'an EPUB to GitHub Markdown, its cover linked by the name it is saved under', args: { file: { fixture: 'epub' }, from: 'epub', to: 'gfm' },
      expect: { contains: ['![](./cover.png)\n', '## 1. The Storm\n\nThe wind rose at dusk.'], data: { from: 'epub', to: 'gfm', name: 'lighthouse.md', images: 1 }, files: { count: 1 } } },
    { title: 'Markdown to OpenDocument', args: { input: NOTES, from: 'markdown', to: 'odt' },
      expect: { matches: '^Markdown \\(Pandoc\\) to OpenDocument text: document\\.odt, \\d+ bytes', files: { count: 1, type: 'application/vnd.oasis.opendocument.text', zip: { mimetype: ['application/vnd.oasis.opendocument.text'], 'content.xml': ['Trip notes', 'Passport', 'Lyon'] } } } },
    { title: 'a whole HTML page with a title and contents', args: { input: '# Intro\n\nHello.\n\n# Usage\n\nRun it.\n', to: 'html', standalone: true, toc: true, title: 'Guide' },
      expect: { contains: ['<title>Guide</title>', '<nav id="TOC" role="doc-toc">', '<a href="#usage" id="toc-usage">Usage</a>', '<h1 id="intro">Intro</h1>'] } },
    // One example for each format pair an alias page presets (latex-to-markdown and the rest), with "from" and
    // "to" set as the preset sets them, so each of those pages shows its own job.
    { title: 'LaTeX to GitHub Markdown', args: { input: '\\section{Results}\nWe measured \\emph{three} samples; see \\href{https://example.com/data}{the data}.\n\\begin{itemize}\n\\item The mean is $\\bar{x} = 4.2$\n\\item The spread is \\textbf{small}\n\\end{itemize}\n', from: 'latex', to: 'gfm' },
      expect: { text: '# Results\n\nWe measured *three* samples; see [the data](https://example.com/data).\n\n- The mean is $`\\bar{x} = 4.2`$\n\n- The spread is **small**\n', data: { name: 'document.md', warnings: [] } } },
    { title: 'HTML to LaTeX', args: { input: '<h2>Plan</h2>\n<p>Ship on <em>Friday</em>, after <a href="https://example.com/notes">the review</a>.</p>\n<ul>\n<li>Tests</li>\n<li>Docs</li>\n</ul>\n', from: 'html', to: 'latex' },
      expect: { text: '\\subsection{Plan}\\label{plan}\n\nShip on \\emph{Friday}, after \\href{https://example.com/notes}{the review}.\n\n\\begin{itemize}\n\\tightlist\n\\item\n  Tests\n\\item\n  Docs\n\\end{itemize}\n', data: { name: 'document.tex' } } },
    { title: 'AsciiDoc to GitHub Markdown (*bold* in AsciiDoc is **bold** in Markdown)', args: { input: '== Install\n\nRun the *setup* script:\n\n[source,sh]\n----\n./setup.sh --fast\n----\n\n* one\n* two\n\nSee https://example.com/docs[the docs].\n', from: 'asciidoc', to: 'gfm' },
      expect: { text: '# Install\n\nRun the **setup** script:\n\n``` sh\n./setup.sh --fast\n```\n\n- one\n\n- two\n\nSee [the docs](https://example.com/docs).\n' } },
    { title: 'Markdown to reStructuredText, with code and a link', args: { input: SETUP, from: 'markdown', to: 'rst' },
      expect: { text: 'Install\n=======\n\nRun the *setup* script:\n\n.. code:: sh\n\n   ./setup.sh --fast\n\n- one\n- two\n\nSee `the docs <https://example.com/docs>`__.\n' } },
    { title: 'Markdown to AsciiDoc', args: { input: SETUP, from: 'markdown', to: 'asciidoc' },
      expect: { text: '== Install\n\nRun the _setup_ script:\n\n[source,sh]\n----\n./setup.sh --fast\n----\n\n* one\n* two\n\nSee https://example.com/docs[the docs].\n', data: { name: 'document.adoc' } } },
    { title: 'Markdown to Typst', args: { input: SETUP, from: 'markdown', to: 'typst' },
      expect: { text: '= Install\n<install>\nRun the #emph[setup] script:\n\n```sh\n./setup.sh --fast\n```\n\n- one\n- two\n\nSee #link("https://example.com/docs")[the docs].\n', data: { name: 'document.typ' } } },
    { title: 'a Word file to an EPUB e-book, with a chapter for its top-level heading', args: { file: DOCX, from: 'docx', to: 'epub' },
      expect: { matches: '^Word to EPUB: packing\\.epub, \\d+ bytes', data: { from: 'docx', to: 'epub', name: 'packing.epub' },
        files: { count: 1, type: 'application/epub+zip', zip: { mimetype: ['application/epub+zip'], 'EPUB/nav.xhtml': ['Packing list'], 'EPUB/text/ch001.xhtml': ['<h1>Packing list</h1>', '<li><p>Socks</p></li>', '<li><p>Lock the door</p></li>', '<td>Rucksack</td>'] } } },
      source: 'unzip: mimetype is the first entry and is stored, not compressed; EPUB/text/ch001.xhtml holds the heading, both lists and the table' },
    { title: 'Word must be given as a file', args: { input: 'Hello', from: 'docx', to: 'html' }, expect: { error: 'must be given as a file' } },
    { title: 'LaTeX that is not finished', args: { input: '\\begin{itemize}\n\\item one\n', from: 'latex', to: 'html' }, expect: { error: 'expecting \\end{itemize}' } },
  ],
  'markdown-to-docx': [
    { args: { input: NOTES },
      expect: { matches: '^Markdown \\(Pandoc\\) to Word: document\\.docx, \\d+ bytes', data: { from: 'markdown', to: 'docx', name: 'document.docx' },
        files: { count: 1, type: WORD, zip: { 'word/document.xml': ['<w:pStyle w:val="Heading1" />', 'Trip notes', '<w:b />', 'Passport', '<w:tbl>', 'Lyon'], 'word/styles.xml': ['Heading 1'] } } } },
    { title: 'from a .md file', args: { file: { fixture: 'md' } }, expect: { data: { name: 'doc.docx' }, files: { count: 1, zip: { 'word/document.xml': ['Title', 'bold', 'two'] } } } },
  ],
  'latex-to-docx': [
    { title: 'a section, a list and an equation', args: { input: '\\section{Method}\nWe solve \\(x^2 = 4\\) for \\(x\\).\n\\begin{itemize}\n\\item Measure\n\\item Repeat\n\\end{itemize}\n' },
      expect: { files: { count: 1, type: WORD, zip: { 'word/document.xml': ['Method', '<m:oMath>', 'Measure', 'Repeat'] } }, data: { from: 'latex', warnings: [] } } },
  ],
  'html-to-docx': [
    { args: { input: '<h1>Menu</h1><p>Soup of the <strong>day</strong>.</p><table><tr><th>Dish</th><th>Price</th></tr><tr><td>Soup</td><td>4.50</td></tr></table>' },
      expect: { files: { count: 1, type: WORD, zip: { 'word/document.xml': ['Menu', '<w:b />', '<w:tbl>', '4.50'] } }, data: { from: 'html', name: 'document.docx' } } },
  ],
  'odt-to-docx': [
    { args: { file: ODT }, expect: { matches: '^OpenDocument text to Word: minutes\\.docx', files: { count: 1, type: WORD, zip: { 'word/document.xml': ['Team minutes', 'ship', 'Tag the release', '<w:tbl>', 'Ada'] } } } },
  ],
  'docx-to-odt': [
    { args: { file: DOCX }, expect: { matches: '^Word to OpenDocument text: packing\\.odt', files: { count: 1, type: 'application/vnd.oasis.opendocument.text', zip: { 'content.xml': ['Packing list', 'Socks', 'Water the plants', 'Rucksack'] } } } },
  ],
  'docx-to-latex': [
    { args: { file: DOCX },
      expect: { text: '\\section{Packing list}\\label{packing-list}\n\nPack \\textbf{light} and \\emph{early}.\n\n\\begin{itemize}\n\\item\n  Clothes\n\n  \\begin{itemize}\n  \\item\n    Socks\n  \\end{itemize}\n\\item\n  Toothbrush\n\\end{itemize}\n\n\\begin{enumerate}\n\\def\\labelenumi{\\arabic{enumi}.}\n\\item\n  Lock the door\n\\item\n  Water the plants\n\\end{enumerate}\n\n{\\def\\LTcaptype{none} % do not increment counter\n\\begin{longtable}[]{@{}ll@{}}\n\\toprule\\noalign{}\nBag & Weight \\\\\n\\midrule\\noalign{}\n\\endhead\n\\bottomrule\\noalign{}\n\\endlastfoot\nRucksack & 7 kg \\\\\n\\end{longtable}\n}\n',
        data: { name: 'packing.tex' } } },
    { title: 'not a Word file', args: { file: { fixture: 'txt' } }, expect: { error: 'not a Word file' } },
  ],
  'rst-to-markdown': [
    { args: { input: 'Install\n=======\n\nRun the *setup* script:\n\n.. code-block:: sh\n\n   ./setup.sh --fast\n\n- one\n- two\n\nSee `the docs <https://example.com/docs>`_.\n' },
      expect: { text: '# Install\n\nRun the *setup* script:\n\n``` sh\n./setup.sh --fast\n```\n\n- one\n- two\n\nSee [the docs](https://example.com/docs).\n' } },
  ],
  'org-to-markdown': [
    { args: { input: '* Shopping\n- [ ] milk\n- [X] bread\n\n| item | qty |\n|------+-----|\n| eggs |  12 |\n\n/Buy/ it *today*, see [[https://example.com][the shop]].\n' },
      expect: { text: '# Shopping\n\n- [ ] milk\n- [x] bread\n\n| item | qty |\n|------|-----|\n| eggs | 12  |\n\n*Buy* it **today**, see [the shop](https://example.com).\n' } },
  ],
  'mediawiki-to-markdown': [
    { args: { input: "== History ==\nThe ''town'' was '''founded''' in 1850.<ref>Parish records.</ref>\n\n* [https://example.com Town site]\n* Museum\n\n{| class=\"wikitable\"\n! Year !! People\n|-\n| 1850 || 300\n|}\n" },
      expect: { text: '## History\n\nThe *town* was **founded** in 1850.[^1]\n\n- [Town site](https://example.com)\n- Museum\n\n| Year | People |\n|------|--------|\n| 1850 | 300    |\n\n[^1]: Parish records.\n' } },
  ],
  'markdown-to-latex': [
    { args: { input: '# Results\n\nThe mean is $\\bar{x} = 4.2$[^1].\n\n1. First\n2. Second\n\n[^1]: Rounded.\n' },
      expect: { text: '\\section{Results}\\label{results}\n\nThe mean is \\(\\bar{x} = 4.2\\)\\footnote{Rounded.}.\n\n\\begin{enumerate}\n\\def\\labelenumi{\\arabic{enumi}.}\n\\tightlist\n\\item\n  First\n\\item\n  Second\n\\end{enumerate}\n' } },
    { title: 'a whole document, saved as a file', args: { input: 'Hello *world*.\n', standalone: true, title: 'Note', save: true },
      expect: { contains: ['\\documentclass[\n]{article}', '\\title{Note}', '\\begin{document}\n\\maketitle\n\nHello \\emph{world}.\n\n\\end{document}\n'], files: { count: 1, type: 'application/x-tex', contains: ['\\title{Note}'] } } },
  ],
  'markdown-to-epub': [
    { args: { input: '# Arrival\n\nThe train was late.\n\n# Departure\n\nThe boat was early.\n', title: 'Two Journeys' },
      expect: { matches: '^Markdown \\(Pandoc\\) to EPUB: Two Journeys\\.epub, \\d+ bytes', files: { count: 1, type: 'application/epub+zip',
        zip: { mimetype: ['application/epub+zip'], 'EPUB/content.opf': ['<dc:title id="epub-title-1">Two Journeys</dc:title>'], 'EPUB/nav.xhtml': ['Arrival', 'Departure'], 'EPUB/text/ch001.xhtml': ['<h1>Arrival</h1>', 'The train was late.'], 'EPUB/text/ch002.xhtml': ['The boat was early.'] } } } },
  ],
};
