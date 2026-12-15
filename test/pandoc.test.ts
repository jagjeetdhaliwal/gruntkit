// The document converters (pandoc): how formats are recognised, that every way of
// running pandoc keeps its sandbox on, how a missing pandoc is reported, a pandoc
// program on PATH (a stand-in script here), and the real pandoc.wasm run both with
// node:wasi and with the in-memory WASI layer the website uses. Tests that need
// pandoc.wasm are skipped, not failed, when it has not been fetched.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { formatOfName, formatOfText, FORMATS, INPUT_FORMATS, OUTPUT_FORMATS } from '../src/engines/pandoc/formats.ts';
import { PANDOC_VERSION, PANDOC_WASM_ZIP } from '../src/engines/pandoc/version.ts';
import { mediaFiles, relinkMedia } from '../src/engines/pandoc/convert.ts';
import { jobOptions, programArgs } from '../src/engines/pandoc/wasm.ts';
import { examples } from '../src/examples/index.ts';
import { findPandoc, pandocCacheDir, resetPandoc } from '../src/node/pandoc.ts';
import { nodePlatform } from '../src/node/platform.ts';
import type { PandocJob, Platform } from '../src/platform.ts';
import { runTool, ToolError, UnsupportedError, type FileData } from '../src/registry.ts';
import { selftest } from '../src/selftest.ts';
import { docConvertTools } from '../src/tools/doc-convert.ts';
import { shimPandoc } from '../web/src/pandoc-core.ts';

const platform = await nodePlatform();
const tool = (id: string) => docConvertTools.find((t) => t.id === id)!;
const file = (name: string, text: string): FileData => ({ name, type: 'application/octet-stream', bytes: new TextEncoder().encode(text) });

/** Runs `work` with these environment variables set, then puts them back. */
async function withEnv<T>(vars: Record<string, string | undefined>, work: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(vars)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try {
    return await work();
  } finally {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    resetPandoc();
  }
}

// pandoc.wasm, if it is where Node looks for it (scripts/fetch-pandoc.ts puts it in vendor-build/).
const found = (() => { try { return findPandoc({}); } catch { return undefined; } })();
const wasmPath = found?.kind === 'wasm' ? found.path : undefined;
const NO_WASM = wasmPath ? false : `pandoc.wasm was not found (node scripts/fetch-pandoc.ts fetches it into vendor-build/pandoc/${PANDOC_VERSION}/)`;

const scratch = mkdtempSync(join(tmpdir(), 'gruntkit-pandoc-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

test('formats are recognised from file names and pasted text', () => {
  assert.equal(formatOfName('notes.MD'), 'markdown');
  assert.equal(formatOfName('paper.tex'), 'latex');
  assert.equal(formatOfName('guide.rst'), 'rst');
  assert.equal(formatOfName('todo.org'), 'org');
  assert.equal(formatOfName('report.docx'), 'docx');
  assert.equal(formatOfName('book.epub'), 'epub');
  assert.equal(formatOfName('readme.txt'), 'markdown');
  assert.equal(formatOfName('README'), undefined);
  assert.equal(formatOfName('data.bin'), undefined);
  assert.equal(formatOfText('<!DOCTYPE html><p>x</p>'), 'html');
  assert.equal(formatOfText('  <h1>Hi</h1>'), 'html');
  assert.equal(formatOfText('\\documentclass{article}'), 'latex');
  assert.equal(formatOfText('\\section{Intro} text'), 'latex');
  assert.equal(formatOfText('# Title\n\n<b>bold</b> inline'), 'markdown');
  for (const id of [...INPUT_FORMATS, ...OUTPUT_FORMATS]) assert.ok(FORMATS[id], id);
});

test('every way of running pandoc keeps its sandbox on, and caller text never becomes an option', () => {
  const job: PandocJob = { from: 'markdown', to: 'docx', input: { name: 'input.md', bytes: new Uint8Array() }, output: 'output.docx', standalone: true, toc: true, wrap: 'none', title: '--lua-filter=x.lua' };
  assert.deepEqual(jobOptions(job, 'input.md'), {
    from: 'markdown', to: 'docx', 'input-files': ['input.md'], 'output-file': 'output.docx', standalone: true, 'table-of-contents': true, wrap: 'none', sandbox: true, metadata: { title: '--lua-filter=x.lua' },
  });
  const args = programArgs(job, 'input.md');
  assert.ok(args.includes('--sandbox'));
  // The title is one argument, the value of --metadata, and the input comes after "--".
  assert.ok(args.includes('--metadata=title:--lua-filter=x.lua'));
  assert.deepEqual(args.slice(-2), ['--', 'input.md']);
  assert.ok(!args.includes('--lua-filter=x.lua'));
});

test('without pandoc, the converters say how to get it, and their examples skip', async () => {
  await withEnv({ GRUNTKIT_PANDOC: '/nonexistent/gruntkit-test/pandoc', GRUNTKIT_PANDOC_WASM: undefined }, async () => {
    await assert.rejects(runTool(tool('markdown-to-latex'), { input: '# Hi' }, platform),
      (error: unknown) => error instanceof UnsupportedError && error.message.includes('needs pandoc') && error.message.includes('brew install pandoc')
        && error.message.includes(PANDOC_WASM_ZIP) && error.message.includes(pandocCacheDir()) && error.message.includes('GRUNTKIT_PANDOC_WASM'));
    const results = await selftest([tool('rst-to-markdown')], platform);
    assert.ok(results.every((r) => !r.ok && r.problem?.startsWith('skipped:') && r.problem.includes('needs pandoc')), JSON.stringify(results));
  });
  await withEnv({ GRUNTKIT_PANDOC_WASM: '/nonexistent/gruntkit-test/pandoc.wasm' }, async () => {
    await assert.rejects(runTool(tool('markdown-to-latex'), { input: '# Hi' }, platform), (error: unknown) => error instanceof UnsupportedError && /GRUNTKIT_PANDOC_WASM names .*does not exist/.test(error.message));
  });
});

test('input mistakes are caught before pandoc runs', async () => {
  const none: Platform = {}; // No pandoc at all: these must fail on the input, not on the missing engine.
  const hub = tool('document-converter');
  await assert.rejects(runTool(hub, { to: 'html' }, none), /Paste the document as text, or give it as a file/);
  await assert.rejects(runTool(hub, { input: '# x', file: file('a.md', '# y'), to: 'html' }, none), /not both/);
  await assert.rejects(runTool(hub, { input: 'x', from: 'odt', to: 'html' }, none), /must be given as a file \(\.odt\)/);
  await assert.rejects(runTool(hub, { file: file('a.docx', 'plain text'), to: 'html' }, none), /a\.docx is not a Word file/);
  await assert.rejects(runTool(hub, { file: { name: 'mystery', type: '', bytes: new Uint8Array([0x50, 0x4b, 3, 4, 0]) }, to: 'html' }, none), /not clear from its name: set "from"/);
  await assert.rejects(runTool(tool('docx-to-odt'), {}, none), /missing required parameter "file"/);
  await assert.rejects(runTool(hub, { input: '# x', to: 'html' }, none), (error: unknown) => error instanceof UnsupportedError && /"pandoc"/.test(error.message));
  // The wrong kind of zip is named, not left to pandoc's "couldn't parse docx file".
  const xlsx = { name: 'sheet.docx', type: '', bytes: zipSync({ '[Content_Types].xml': strToU8('<Types><Override ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>'), 'xl/workbook.xml': strToU8('<workbook/>') }) };
  await assert.rejects(runTool(tool('docx-to-latex'), { file: xlsx }, none), /sheet\.docx is an Excel workbook \(\.xlsx\), not a Word file \(\.docx\): this converter reads only Word files; use Document Converter/);
  const ods = { name: 'calc.odt', type: '', bytes: zipSync({ mimetype: strToU8('application/vnd.oasis.opendocument.spreadsheet'), 'content.xml': strToU8('<x/>') }) };
  await assert.rejects(runTool(tool('odt-to-docx'), { file: ods }, none), /calc\.odt is an OpenDocument spreadsheet \(\.ods\), not an OpenDocument text file/);
  // On the general converter, the hint is to set "from".
  await assert.rejects(runTool(hub, { file: xlsx, from: 'docx', to: 'html' }, none), /not a Word file \(\.docx\): set "from" to xlsx/);
  await assert.rejects(runTool(hub, { file: { name: 'photos.docx', type: '', bytes: zipSync({ 'a.jpg': new Uint8Array(4) }) }, to: 'html' }, none), /photos\.docx is a zip archive that is not a document/);
  // Input that would make pandoc's parsers take minutes is refused first.
  await assert.rejects(runTool(tool('mediawiki-to-markdown'), { input: '{{a|'.repeat(20) }, none), /leaves 20 templates \(\{\{\) or links \(\[\[\) unclosed/);
  await assert.rejects(runTool(tool('mediawiki-to-markdown'), { input: '[[a|'.repeat(16) }, none), /leaves 16 templates/);
  const deep = Array.from({ length: 60 }, (_, i) => `${' '.repeat(2 * i)}x`).join('\n\n');
  await assert.rejects(runTool(tool('rst-to-markdown'), { input: deep }, none), /indented 60 levels deep/);
  // Nesting that is closed, or shallow, goes on to pandoc.
  await assert.rejects(runTool(tool('mediawiki-to-markdown'), { input: `${'{{a|'.repeat(30)}x${'}}'.repeat(30)}` }, none), UnsupportedError);
  await assert.rejects(runTool(tool('rst-to-markdown'), { input: deep.split('\n\n').slice(0, 40).join('\n\n') }, none), UnsupportedError);
});

test('Word hidden text is left out, and an ODT without styles.xml converts', { skip: NO_WASM }, async () => {
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const docx = zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8(`<w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>Shown</w:t></w:r><w:r><w:rPr><w:vanish/></w:rPr><w:t xml:space="preserve"> secret</w:t></w:r><w:r><w:rPr><w:vanish w:val="0"/></w:rPr><w:t xml:space="preserve"> visible</w:t></w:r></w:p></w:body></w:document>`),
  });
  const latex = await runTool(tool('docx-to-latex'), { file: { name: 'h.docx', type: '', bytes: docx } }, platform);
  assert.equal(latex.text.trim(), 'Shown visible');
  assert.deepEqual((latex.data as any).warnings, ['1 run of hidden text in word/document.xml left out']);
  const odt = zipSync({
    mimetype: strToU8('application/vnd.oasis.opendocument.text'),
    'content.xml': strToU8('<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.3"><office:body><office:text><text:p>Hello</text:p></office:text></office:body></office:document-content>'),
  });
  const word = await runTool(tool('odt-to-docx'), { file: { name: 'n.odt', type: '', bytes: odt } }, platform);
  assert.ok(new TextDecoder().decode(unzipSync(word.files![0]!.bytes)['word/document.xml']).includes('Hello'));
});

test('a pandoc program on PATH is run with --sandbox in a private folder, and its output and warnings come back', async () => {
  // A stand-in for pandoc: it answers --version, records its arguments, and writes the output file and a JSON log.
  const fake = join(scratch, 'fake-pandoc');
  writeFileSync(fake, `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('pandoc 3.1.9\\nFeatures: +server'); process.exit(0); }
if (args.some((a) => a.includes('bad'))) { console.error('Unknown input format bad'); process.exit(21); }
const out = args.find((a) => a.startsWith('--output='));
const log = args.find((a) => a.startsWith('--log='));
if (log) fs.writeFileSync(log.slice(6), JSON.stringify([{ verbosity: 'WARNING', pretty: 'Could not fetch resource x.png' }, { verbosity: 'INFO', pretty: 'Loaded' }]));
if (out) fs.writeFileSync(out.slice(9), 'PK\\u0003\\u0004 fake docx');
else process.stdout.write(JSON.stringify({ args, cwd: process.cwd(), input: fs.readFileSync(args.at(-1), 'utf8') }));
`);
  chmodSync(fake, 0o755);
  await withEnv({ GRUNTKIT_PANDOC: fake, GRUNTKIT_PANDOC_WASM: undefined }, async () => {
    const text = await runTool(tool('rst-to-markdown'), { input: 'Title\n=====\n' }, platform);
    const seen = JSON.parse(text.text) as { args: string[]; cwd: string; input: string };
    assert.deepEqual(seen.args, ['--from=rst', '--to=gfm', '--wrap=none', '--sandbox', '--log=warnings.json', '--quiet', '--', 'input.rst']);
    assert.equal(seen.input, 'Title\n=====\n');
    assert.ok(seen.cwd.includes('gruntkit-pandoc-'), seen.cwd);
    assert.deepEqual(text.data, { from: 'rst', to: 'gfm', name: 'document.md', pandoc: '3.1.9', warnings: ['Could not fetch resource x.png'], characters: text.text.length, images: 0 });

    const docx = await runTool(tool('markdown-to-docx'), { file: file('notes.md', '# Notes') }, platform);
    assert.equal(docx.files?.[0]?.name, 'notes.docx');
    assert.equal(new TextDecoder().decode(docx.files?.[0]?.bytes), 'PK\u0003\u0004 fake docx');
    assert.match(docx.text, /^Markdown \(Pandoc\) to Word: notes\.docx, 14 bytes\nWarning: Could not fetch resource x\.png$/);
  });
});

test('pandoc.wasm passes every converter example under node:wasi', { skip: NO_WASM }, async () => {
  await withEnv({ GRUNTKIT_PANDOC_WASM: wasmPath, GRUNTKIT_PANDOC: undefined }, async () => {
    const results = await selftest(docConvertTools, platform);
    assert.deepEqual(results.filter((r) => !r.ok).map((r) => `${r.tool}#${r.index}: ${r.problem}`), []);
    assert.ok(results.length >= docConvertTools.length);
  });
});

test('the in-memory WASI layer the website uses gives the same results as node:wasi', { skip: NO_WASM }, async () => {
  const bytes = readFileSync(wasmPath!);
  const module = await WebAssembly.compile(wasmPath!.endsWith('.gz') ? gunzipSync(bytes) : bytes);
  const shim: Platform = { ...platform, pandoc: await shimPandoc(module) };
  const results = await selftest(docConvertTools, shim);
  assert.deepEqual(results.filter((r) => !r.ok).map((r) => `${r.tool}#${r.index}: ${r.problem}`), []);
  assert.equal(results.length, docConvertTools.reduce((sum, t) => sum + (examples[t.id]?.length ?? 0), 0));
});

test('a Word file with a picture round-trips, and the picture comes back beside the Markdown', { skip: NO_WASM }, async () => {
  await withEnv({ GRUNTKIT_PANDOC_WASM: wasmPath }, async () => {
    const dot = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const docx = await runTool(tool('markdown-to-docx'), { input: `# Map\n\n![A dot](data:image/png;base64,${dot})\n\nThe end.\n` }, platform);
    const parts = unzipSync(docx.files![0]!.bytes);
    assert.ok(Object.keys(parts).some((name) => name.startsWith('word/media/')), Object.keys(parts).join(', '));
    const back = await runTool(tool('document-converter'), { file: { ...docx.files![0]!, name: 'map.docx' }, to: 'gfm' }, platform);
    // The picture is saved by its bare name (the CLI and browsers drop folders), and the link says that name.
    assert.match(back.text, /^# Map\n\n<figure>\n<img src="\.\/[^"/]+\.png" alt="A dot" \/>/);
    assert.equal(back.files?.length, 1);
    assert.match(back.files![0]!.name, /^[^/]+\.png$/);
    assert.ok(back.text.includes(`./${back.files![0]!.name}"`));
    assert.deepEqual([...back.files![0]!.bytes.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
    // Pandoc's own errors come back as ToolErrors, and the next conversion still works.
    await assert.rejects(runTool(tool('document-converter'), { input: '\\begin{x}', from: 'latex', to: 'html' }, platform), (error: unknown) => error instanceof ToolError && !(error instanceof UnsupportedError));
    assert.equal((await runTool(tool('document-converter'), { input: '*x*', to: 'html' }, platform)).text, '<p><em>x</em></p>\n');
  });
});

test('a long pandoc.wasm conversion runs on its own thread and never stalls the main one', { skip: NO_WASM }, async () => {
  await withEnv({ GRUNTKIT_PANDOC_WASM: wasmPath, GRUNTKIT_PANDOC: undefined }, async () => {
    await runTool(tool('markdown-to-latex'), { input: '# Warm up\n' }, platform); // Starts the thread and pandoc.
    const long = Array.from({ length: 20_000 }, (_, i) => `## Part ${i}\n\nSome *text* with a [link](https://example.com/${i}) and \`code\`.\n`).join('\n');
    let ticks = 0;
    let worstGap = 0;
    let last = performance.now();
    const timer = setInterval(() => { const now = performance.now(); worstGap = Math.max(worstGap, now - last); last = now; ticks++; }, 5);
    const started = performance.now();
    // The timer is stopped whatever happens: left running after a failed conversion, it keeps this file's process
    // alive for ever, and the whole test run waits on it instead of reporting the failure.
    const result = await runTool(tool('markdown-to-latex'), { input: long }, platform).finally(() => clearInterval(timer));
    const took = performance.now() - started;
    assert.match(result.text, /\\subsection\{Part 19999\}/);
    // The conversion takes a while, and timers kept firing on the main thread the whole time.
    assert.ok(took > 200, `the conversion took only ${took.toFixed(0)} ms, too short to show anything`);
    assert.ok(ticks > took / 50, `only ${ticks} timer ticks in ${took.toFixed(0)} ms`);
    assert.ok(worstGap < 150, `the main thread stalled for ${worstGap.toFixed(0)} ms`);
  });
});

// A real pandoc program: the one GRUNTKIT_TEST_PANDOC names, or else pandoc on PATH.
const realProgram = (() => {
  const named = process.env.GRUNTKIT_TEST_PANDOC;
  if (named) return named;
  try { return execFileSync('pandoc', ['--version'], { encoding: 'utf8' }).startsWith('pandoc') ? 'pandoc' : undefined; } catch { return undefined; }
})();
const programVersion = realProgram ? /pandoc(?:\.exe)?\s+([\d.]+)/.exec(execFileSync(realProgram, ['--version'], { encoding: 'utf8' }))?.[1] : undefined;
const NO_PROGRAM = !realProgram ? 'no pandoc program (set GRUNTKIT_TEST_PANDOC, or put pandoc on PATH)'
  : programVersion !== PANDOC_VERSION ? `pandoc ${programVersion} is installed; the worked examples are written for ${PANDOC_VERSION}` : false;

test('a real pandoc program passes every converter example', { skip: NO_PROGRAM }, async () => {
  await withEnv({ GRUNTKIT_PANDOC_WASM: undefined, GRUNTKIT_PANDOC: realProgram }, async () => {
    const results = await selftest(docConvertTools, platform);
    assert.deepEqual(results.filter((r) => !r.ok).map((r) => `${r.tool}#${r.index}: ${r.problem}`), []);
    assert.ok(results.length >= docConvertTools.length);
    // A Word file with a picture round-trips through the program too.
    const dot = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const docx = await runTool(tool('markdown-to-docx'), { input: `# Map\n\n![A dot](data:image/png;base64,${dot})\n` }, platform);
    const back = await runTool(tool('document-converter'), { file: { ...docx.files![0]!, name: 'map.docx' }, to: 'gfm' }, platform);
    assert.match(back.files![0]!.name, /^[^/]+\.png$/);
  });
});

test('extracted pictures are saved by their bare names, and the links point at those names', () => {
  // As pandoc extracts an EPUB's pictures: each keeps its folder inside the book.
  const zip = zipSync({ 'Images/cover.png': strToU8('a'), 'Images/map.png': strToU8('b'), 'Art/map.png': strToU8('c'), 'Images/my cover.jpg': strToU8('d') });
  const media = mediaFiles(zip);
  assert.deepEqual(media.map((file) => [file.path, file.name]), [['Art/map.png', 'Art-map.png'], ['Images/cover.png', 'cover.png'], ['Images/map.png', 'Images-map.png'], ['Images/my cover.jpg', 'my cover.jpg']]);
  const markdown = '![](./Images/cover.png)\n\n![](./Art/map.png) ![](./Images/map.png)\n\n<img src="./Images/my%20cover.jpg" />\n\nSee Images/cover.png.\n';
  assert.equal(relinkMedia(markdown, media), '![](./cover.png)\n\n![](./Art-map.png) ![](./Images-map.png)\n\n<img src="./my%20cover.jpg" />\n\nSee Images/cover.png.\n');
});
