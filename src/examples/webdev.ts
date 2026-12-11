import type { Examples } from './types.ts';

// XPath results were checked with xmllint --xpath and XSLT output with xsltproc
// (libxslt); semver ranges with npm's own semver package; the rest were worked
// out by hand from the relevant specification (RFC 6068 for mailto:, WCAG 2.2
// for the accessibility rules).

const BOOKS = '<library><book id="b1" year="1951"><title>Foundation</title><price>8.50</price></book><book id="b2" year="1965"><title>Dune</title><price>9.99</price></book><book id="b3" year="1969"><title>Ubik</title><price>7.25</price></book></library>';

const SORT_XSL = '<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:output method="text"/><xsl:template match="/"><xsl:for-each select="library/book"><xsl:sort select="price" data-type="number"/><xsl:value-of select="concat(title, \' (\', @year, \'): \', format-number(price, \'0.00\'))"/><xsl:text>&#10;</xsl:text></xsl:for-each><xsl:value-of select="concat(\'Total: \', format-number(sum(//price), \'#,##0.00\'))"/></xsl:template></xsl:stylesheet>';

const XML_XSL = '<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:output method="xml" indent="yes"/><xsl:template match="/library"><catalogue count="{count(book)}"><xsl:apply-templates select="book[@year &gt; 1960]"/></catalogue></xsl:template><xsl:template match="book"><item ref="{@id}"><xsl:value-of select="title"/></item></xsl:template></xsl:stylesheet>';

const PATCH = [
  'diff --git a/src/app.js b/src/app.js',
  'index 3b18e51..a9c3f1d 100644',
  '--- a/src/app.js',
  '+++ b/src/app.js',
  '@@ -1,4 +1,5 @@',
  ' const a = 1;',
  '-const b = 2;',
  '+const b = 3;',
  '+const c = 4;',
  ' console.log(a);',
  ' console.log(b);',
  'diff --git a/old.txt b/new.txt',
  'similarity index 90%',
  'rename from old.txt',
  'rename to new.txt',
  'diff --git a/gone.md b/gone.md',
  'deleted file mode 100644',
  'index 1111111..0000000',
  '--- a/gone.md',
  '+++ /dev/null',
  '@@ -1,2 +0,0 @@',
  '-# Gone',
  '-bye',
  '\\ No newline at end of file',
].join('\n');

export const webdevExamples: Examples = {
  'xpath-tester': [
    {
      title: 'select elements with a predicate',
      args: { input: BOOKS, xpath: '//book[price > 8]/title' },
      expect: { text: '2 nodes matched\n\n<title>Foundation</title>\n<title>Dune</title>', data: { type: 'node-set', count: 2 } },
      source: 'xmllint --xpath',
    },
    { title: 'a number', args: { input: BOOKS, xpath: 'count(//book[@year > 1960])' }, expect: { text: '2', data: { type: 'number', value: 2 } }, source: 'xmllint --xpath' },
    { title: 'a string', args: { input: BOOKS, xpath: 'string(//book[last()]/@id)' }, expect: { text: 'b3' }, source: 'xmllint --xpath' },
    { title: 'attributes', args: { input: BOOKS, xpath: '//book[@year < 1960 or title="Ubik"]/@id' }, expect: { contains: ['2 nodes matched', 'id="b1"', 'id="b3"'] }, source: 'xmllint --xpath' },
    { title: 'a syntax error', args: { input: BOOKS, xpath: '//book[' }, expect: { error: 'expected a step at the end' } },
  ],
  'xslt-transformer': [
    {
      title: 'sort and format as text',
      args: { input: BOOKS, stylesheet: SORT_XSL },
      expect: { text: 'Ubik (1969): 7.25\nFoundation (1951): 8.50\nDune (1965): 9.99\nTotal: 25.74', data: { method: 'text' } },
      source: 'xsltproc (libxslt 1.1)',
    },
    {
      title: 'templates and attribute value templates',
      args: { input: BOOKS, stylesheet: XML_XSL },
      expect: { text: '<?xml version="1.0" encoding="UTF-8"?>\n<catalogue count="3">\n  <item ref="b2">Dune</item>\n  <item ref="b3">Ubik</item>\n</catalogue>' },
      source: 'xsltproc, which writes the same apart from leaving out encoding="UTF-8"',
    },
    { title: 'not a stylesheet', args: { input: BOOKS, stylesheet: '<x/>' }, expect: { error: 'does not declare the XSLT namespace' } },
  ],
  'git-diff-viewer': [
    {
      title: 'a modified, a renamed and a deleted file',
      args: { input: PATCH, output: 'summary' },
      expect: {
        text: '3 files changed, +2 -3\n  modified +2    -1    src/app.js\n  renamed  +0    -0    old.txt → new.txt\n  deleted  +0    -2    gone.md',
        data: { added: 2, removed: 3, files: [{ path: 'src/app.js', status: 'modified', added: 2, removed: 1, hunks: 1 }, { path: 'old.txt → new.txt', status: 'renamed' }, { path: 'gone.md', status: 'deleted', removed: 2 }] },
      },
      source: 'git diff --stat on the same change: 3 files changed, 2 insertions(+), 3 deletions(-)',
    },
    {
      title: 'line numbers',
      args: { input: PATCH },
      expect: { contains: ['@@ -1,4 +1,5 @@\n1 1  const a = 1;\n2   -const b = 2;\n  2 +const b = 3;\n  3 +const c = 4;\n3 4  console.log(a);'] },
    },
    { title: 'as an HTML page', args: { input: PATCH, output: 'html', layout: 'split' }, expect: { files: { count: 1, type: 'text/html', contains: ['<td class="d">const b = 2;</td>', '<td class="a">const b = 3;</td>'] } } },
    { title: 'not a diff', args: { input: 'hello' }, expect: { error: 'No changes found' } },
  ],
  'license-generator': [
    {
      args: { license: 'MIT', holder: 'Ada Lovelace', year: '2024' },
      expect: { contains: ['MIT License\n\nCopyright (c) 2024 Ada Lovelace\n\nPermission is hereby granted, free of charge,', 'THE SOFTWARE IS PROVIDED "AS IS"'], files: { count: 1, type: 'text/plain' } },
      source: 'the MIT text on spdx.org/licenses/MIT',
    },
    {
      title: 'a source file header',
      args: { license: 'BSD-3-Clause', holder: 'Example Ltd', year: '2019-2024', output: 'header', comment: 'hash' },
      expect: { text: '# Copyright (c) 2019-2024 Example Ltd\n# SPDX-License-Identifier: BSD-3-Clause' },
    },
    { title: 'holder missing', args: { license: 'ISC', holder: '', year: '2024' }, expect: { error: 'fill in holder' } },
  ],
  'badge-generator': [
    {
      args: { label: 'build', message: 'passing' },
      expect: {
        matches: '^<svg xmlns="http://www.w3.org/2000/svg" width="\\d+" height="20" role="img" aria-label="build: passing">',
        data: { height: 20, markdown: '![build: passing](badge.svg)' },
        files: { count: 1, type: 'image/svg+xml', contains: ['fill="#44cc11"', '>passing</text>'] },
      },
    },
    {
      title: 'large style, with a link',
      args: { label: 'licence', message: 'MIT', color: 'blue', style: 'for-the-badge', link: 'https://example.com/LICENSE' },
      expect: { contains: ['height="28"', '>LICENCE</text>', 'fill="#007ec6"'], data: { markdown: '[![LICENCE: MIT](badge.svg)](https://example.com/LICENSE)' } },
    },
    { title: 'unknown colour', args: { message: 'ok', color: 'teal-ish' }, expect: { error: 'color must be a colour name' } },
  ],
  'semver-range-checker': [
    {
      args: { range: '^1.2', versions: '1.1.9 1.2.0 1.9.0 2.0.0 1.5.0-beta.1' },
      expect: {
        text: 'range: ^1.2\nmeans: >=1.2.0 <2.0.0-0\n\nno   1.1.9\nyes  1.2.0\nyes  1.9.0\nno   2.0.0\nno   1.5.0-beta.1\n\nhighest match: 1.9.0\nlowest match: 1.2.0',
        data: { normalised: '>=1.2.0 <2.0.0-0', max: '1.9.0', min: '1.2.0' },
      },
      source: 'npm semver 7: new Range("^1.2").range and satisfies()',
    },
    {
      title: 'tilde, hyphen and a prerelease bound',
      args: { range: '~0.2.3 || 1.2.3 - 2.3 || >=3 <3.1.0-beta.2', versions: '0.2.9, 0.3.0, 2.3.5, 2.4.0, 3.0.5, 3.1.0-beta.1' },
      expect: { data: { normalised: '>=0.2.3 <0.3.0-0 || >=1.2.3 <2.4.0-0 || >=3.0.0 <3.1.0-beta.2', results: [{ satisfies: true }, { satisfies: false }, { satisfies: true }, { satisfies: false }, { satisfies: true }, { satisfies: true }] } },
      source: 'npm semver 7',
    },
    { title: 'zero major', args: { range: '^0.0.3' }, expect: { contains: ['means: >=0.0.3 <0.0.4-0'] }, source: 'npm semver 7' },
    { title: 'prereleases allowed everywhere', args: { range: '^1.2', versions: '1.5.0-beta.1', includePrerelease: true }, expect: { contains: ['yes  1.5.0-beta.1'] }, source: 'npm semver 7 with includePrerelease' },
  ],
  'html-table-generator': [
    {
      args: { input: 'Name\tAge\nAda\t36', align: 'left,right', caption: 'People' },
      expect: { text: '<table>\n  <caption>People</caption>\n  <thead>\n    <tr>\n      <th scope="col" style="text-align: left">Name</th>\n      <th scope="col" style="text-align: right">Age</th>\n    </tr>\n  </thead>\n  <tbody>\n    <tr>\n      <td style="text-align: left">Ada</td>\n      <td style="text-align: right">36</td>\n    </tr>\n  </tbody>\n</table>' },
    },
    { title: 'a blank grid', args: { rows: 2, columns: 3 }, expect: { contains: ['<th scope="col">Header 3</th>'], data: { rows: 2, columns: 3 } } },
  ],
  'markdown-table-generator': [
    {
      title: 'from CSV, with quoted commas',
      args: { input: 'Name,Age\nAda,36\n"Turing, Alan",41', align: 'left,right' },
      expect: { text: '| Name         | Age |\n| :----------- | --: |\n| Ada          | 36  |\n| Turing, Alan | 41  |' },
    },
    { title: 'pipes in cells are escaped', args: { input: 'a\tb\nx|y\tz', header: true }, expect: { contains: ['| x\\|y | z   |'] } },
  ],
  'mailto-generator': [
    {
      args: { to: 'a@example.com, b@example.com', cc: 'c@example.com', subject: 'Hello & welcome', body: 'Line one\nLine two' },
      expect: {
        data: { url: 'mailto:a@example.com,b@example.com?cc=c@example.com&subject=Hello%20%26%20welcome&body=Line%20one%0D%0ALine%20two' },
        contains: ['<a href="mailto:a@example.com,b@example.com?cc=c@example.com&amp;subject=Hello%20%26%20welcome&amp;body=Line%20one%0D%0ALine%20two">a@example.com</a>'],
      },
      source: 'RFC 6068 section 2 and 5: line breaks as %0D%0A, & in a value as %26',
    },
    { title: 'a bad address', args: { to: 'not-an-address' }, expect: { error: '"not-an-address" is not an email address' } },
  ],
  'youtube-embed-generator': [
    {
      title: 'short link with a start time, looped, ending at 1:30',
      args: { input: 'https://youtu.be/dQw4w9WgXcQ?t=43', loop: true, end: '1:30' },
      expect: { data: { id: 'dQw4w9WgXcQ', start: 43, end: 90, src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=43&end=90&loop=1&playlist=dQw4w9WgXcQ&rel=0' } },
    },
    {
      title: 'fixed size, autoplay',
      args: { input: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', privacy: false, autoplay: true, responsive: false, start: '1m5s' },
      expect: { matches: '^<iframe width="560" height="315" style="border: 0" src="https://www\\.youtube\\.com/embed/dQw4w9WgXcQ\\?start=65&amp;autoplay=1&amp;mute=1&amp;rel=0"' },
    },
    { title: 'not a video link', args: { input: 'https://example.com/video' }, expect: { error: 'No video ID found' } },
  ],
  'html-accessibility-check': [
    {
      title: 'a page with several problems',
      args: { input: '<!doctype html><html><head><meta name="viewport" content="width=device-width, user-scalable=no"></head><body><h1>Shop</h1><h3>Deals</h3><img src="a.png"><a href="/x">click here</a><form><input type="text" placeholder="Email"><button></button></form><iframe src="/m"></iframe></body></html>' },
      expect: {
        contains: ['7 errors, 2 warnings, 1 notice', 'ERROR [html-lang, WCAG 3.1.1]', 'ERROR [zoom, WCAG 1.4.4]', 'ERROR [img-alt, WCAG 1.1.1]', 'Form field has only a placeholder', 'WARNING [link-purpose, WCAG 2.4.4] Link text "click here"', 'Heading level jumps from h1 to h3'],
        data: { errors: 7, warnings: 2, notices: 1 },
      },
    },
    {
      title: 'a clean fragment',
      args: { input: '<label for="e">Email</label><input id="e" type="email"><button type="submit">Send</button><img src="logo.png" alt="Example Ltd">' },
      expect: { data: { errors: 0, warnings: 0, notices: 0 } },
    },
  ],
};
