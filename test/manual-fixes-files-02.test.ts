// Regression tests for the by-hand review of the file, e-book and CAD tools (test/manual/batches/tools-files-02.json):
// what the probe cases cannot check, such as something being absent from an output file.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unzipSync } from 'fflate';
import { getTool, runTool } from '../src/index.ts';
import '../src/examples/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { readDxf } from '../src/engines/cad/dxf.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args, await nodePlatform());
};
const file = (name: string, bytes: Uint8Array | string, type = 'application/octet-stream') => ({ name, type, bytes: typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes });
const utf8 = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

test('file-splitter by parts gives exactly the parts asked, which join back to the original', async () => {
  for (const [total, parts] of [[10, 6], [7, 7], [1000, 999], [101, 3]] as const) {
    const bytes = Uint8Array.from({ length: total }, (_, i) => (i * 37) & 255);
    const result = await call('file-splitter', { input: file('x.bin', bytes), by: 'parts', parts });
    const pieces = result.files!;
    assert.equal(pieces.length, parts, `${total} bytes in ${parts} parts`);
    const sizes = pieces.map((p) => p.bytes.length);
    assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, 'pieces differ by at most one byte');
    assert.deepEqual(Buffer.concat(pieces.map((p) => p.bytes)), Buffer.from(bytes));
  }
});

test('epub-metadata-editor drops the EPUB 3 refines of the creators it replaces', async () => {
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bid">
 <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:identifier id="bid">urn:uuid:1</dc:identifier>
  <dc:title id="t1">Zoës Reise</dc:title>
  <meta refines="#t1" property="title-type">main</meta>
  <dc:creator id="a1">Jürgen Groß</dc:creator>
  <meta refines="#a1" property="role" scheme="marc:relators">aut</meta>
  <meta refines="#a1" property="file-as">Groß, Jürgen</meta>
  <dc:language>de</dc:language>
  <meta property="dcterms:modified">2024-01-01T00:00:00Z</meta>
 </metadata>
 <manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest>
 <spine><itemref idref="c1"/></spine>
</package>`;
  const { zipSync } = await import('fflate');
  const epub = zipSync({
    mimetype: [new TextEncoder().encode('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': new TextEncoder().encode('<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'content.opf': new TextEncoder().encode(opf),
    'c1.xhtml': new TextEncoder().encode('<html xmlns="http://www.w3.org/1999/xhtml"><body><p>Hallo.</p></body></html>'),
  });
  const result = await call('epub-metadata-editor', { input: file('reise.epub', epub), author: 'Ann Lee' });
  const out = utf8(unzipSync(result.files![0]!.bytes)['content.opf']!);
  assert.match(out, /<dc:creator>Ann Lee<\/dc:creator>/);
  assert.doesNotMatch(out, /refines="#a1"/, 'no refines left pointing at the removed creator');
  assert.match(out, /<meta refines="#t1" property="title-type">main<\/meta>/, 'the title\'s refines stay');
  assert.match(result.text, /author: Ann Lee/);
});

test('txt-to-epub leaves out a picture whose file is not in the book', async () => {
  const result = await call('txt-to-epub', { input: '# Trip\n\n![A photo](photo.png)\n\nText.' });
  const entries = unzipSync(result.files![0]!.bytes);
  const chapters = Object.keys(entries).filter((name) => name.endsWith('.xhtml')).map((name) => utf8(entries[name]!)).join('');
  assert.doesNotMatch(chapters, /<img\b/);
  assert.doesNotMatch(utf8(entries['OEBPS/content.opf']!), /photo\.png/);
  assert.match(chapters, /\[A photo\]/);
});

test('mbox-viewer keeps UTF-8 bytes when it unescapes a >From line, in the .eml export too', async () => {
  const mbox = new TextEncoder().encode('From a@b.c Mon Jan  1 00:00:00 2024\nFrom: a@b.c\nSubject: Hi\nContent-Type: text/plain; charset=utf-8\nContent-Transfer-Encoding: 8bit\n\nGrüße\n>From here\n');
  const result = await call('mbox-viewer', { input: file('u.mbox', mbox), mode: 'eml' });
  assert.match(utf8(result.files![0]!.bytes), /\n\nGrüße\nFrom here\n$/);
});

test('dxf-viewer turns an ellipse with extrusion 0,0,-1 the other way', () => {
  const dxf = ['0', 'SECTION', '2', 'ENTITIES', '0', 'ELLIPSE', '8', '0', '10', '0', '20', '0', '30', '0', '11', '10', '21', '0', '31', '0', '210', '0', '220', '0', '230', '-1', '40', '0.5', '41', '0', '42', String(Math.PI / 2), '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
  const d = readDxf(dxf);
  // From the major axis end (10, 0) a quarter turn reaches (0, -5), not (0, 5).
  assert.deepEqual(d.bounds.map((n) => +n.toFixed(6)), [0, -5, 10, 0]);
});
