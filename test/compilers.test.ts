// SCSS, Less and TypeScript compilers, and WOFF2 in and out: the on-demand libraries
// (sass, less, sucrase, wawoff2) behind them.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { LESS_LIBRARY, SASS_LIBRARY } from '../src/engines/cssgen/preprocess.ts';
import { SUCRASE_LIBRARY } from '../src/engines/source/ts-strip.ts';
import { WOFF2_LIBRARY, isWoff2, sfntToWoff2, woff2ToSfnt } from '../src/engines/files/woff2.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import '../src/examples/brand.ts';
import { runTool } from '../src/registry.ts';
import { resolveTool } from '../src/tools.ts';

const run = async (id: string, args: Record<string, unknown>) => {
  const found = resolveTool(id)!;
  return runTool(found.tool, { ...found.preset, ...args });
};
const text = async (id: string, args: Record<string, unknown>) => (await run(id, args)).text;
const file = (name: string, bytes: Uint8Array) => ({ name, type: 'application/octet-stream', bytes });
const src = (name: string, body: string) => file(name, new TextEncoder().encode(body));
const zip = (files: Record<string, string>) => file('project.zip', zipSync(Object.fromEntries(Object.entries(files).map(([path, body]) => [path, strToU8(body)]))));

test('the compiler versions are pinned to the ones the examples were written against', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { dependencies: Record<string, string> };
  for (const label of [SASS_LIBRARY, LESS_LIBRARY, SUCRASE_LIBRARY, WOFF2_LIBRARY]) {
    const [name, version] = label.split(' ') as [string, string];
    assert.equal(pkg.dependencies[name], version, name);
  }
});

test('none of the libraries is imported statically, so none loads at startup', () => {
  for (const path of ['../src/engines/cssgen/preprocess.ts', '../src/engines/source/ts-strip.ts', '../src/engines/files/woff2.ts']) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /^import (?!type )[^;]*from '(sass|less|sucrase|wawoff2)/m, path);
  }
});

test('scss-to-css: nesting, @each over a map, placeholders and @extend', async () => {
  const css = await text('scss-to-css', { input: '%btn { padding: 4px; }\n$c: (ok: green, bad: red);\n@each $k, $v in $c { .msg-#{$k} { @extend %btn; color: $v; } }' });
  assert.equal(css, '.msg-bad, .msg-ok {\n  padding: 4px;\n}\n\n.msg-ok {\n  color: green;\n}\n\n.msg-bad {\n  color: red;\n}');
  // The sass-to-css alias reads the indented syntax.
  assert.equal(await text('sass-to-css', { input: '.a\n  .b\n    color: red' }), '.a .b {\n  color: red;\n}');
  assert.equal(await text('scss-minifier', { input: '.a { .b { color: red; } }' }), '.a .b{color:red}');
  // Minified CSS stays clean: Sass's warnings go in the note, not in a comment after the CSS.
  const warned = await run('scss-minifier', { input: 'a { color: darken(#336699, 10%); }' });
  assert.equal(warned.text, 'a{color:rgb(15%,30%,45%)}');
  assert.match(warned.note ?? '', /^Sass warnings: deprecated: line 1: .*darken\(\) is deprecated/);
  // SCSS pasted on the indented-Sass page is named as SCSS.
  await assert.rejects(run('sass-to-css', { input: 'nav { color: red; }' }), /This looks like SCSS \(braces and semicolons\): set Syntax to scss\./);
});

test('scss-to-css never reads files of its own: a load not among the files given is refused, built-in modules work', async () => {
  for (const rule of ['@use "colors";', '@import "colors";', '@forward "colors";']) {
    await assert.rejects(run('scss-to-css', { input: `${rule}\n.a { b: c }` }), /Can't find "colors" among the files given: looked in the top folder for colors or _colors .*No files were given/, rule);
  }
  // Real files are never reached, whatever the path.
  for (const rule of ['@use "../../etc/passwd";', '@use "/etc/passwd";', '@use "file:///etc/passwd";', '@use "http://example.com/a";']) {
    await assert.rejects(run('scss-to-css', { input: rule, files: [src('_a.scss', '')] }), /climbs out of the project's top folder|is a URL, and this tool never fetches anything/, rule);
  }
  assert.equal(await text('scss-to-css', { input: '@use "sass:list";\n.a { b: list.length(1px 2px 3px); }' }), '.a {\n  b: 3;\n}');
  // A plain CSS import is not a Sass import and passes through.
  assert.equal(await text('scss-to-css', { input: '@import url("https://example.com/a.css");\n.a { b: c }' }), '@import url("https://example.com/a.css");\n.a {\n  b: c;\n}');
  assert.equal(await text('scss-to-css', { input: '@import "https://example.com/a.css";\n.a { b: c }', files: [src('_a.scss', '')] }), '@import "https://example.com/a.css";\n.a {\n  b: c;\n}');
});

test('scss-to-css: Sass\'s rules for finding a file, relative to the importing file', async () => {
  const project = zip({
    'app/main.scss': '@use "a";\n@use "b.scss";\n@use "lib";\n@use "deep/c";\n@use "plain";\n@import "old";',
    'app/_a.scss': '.a { from: partial; }',
    'app/b.scss': '.b { from: explicit-extension; }',
    'app/lib/index.sass': '.lib\n  from: index',
    'app/deep/_c.scss': '@use "../shared/d";\n.c { from: deep; }',
    'app/shared/_d.scss': '.d { from: up-one; }',
    'app/_old.scss': '.old { from: plain; }',
    'app/_old.import.scss': '.old { from: import-only; }',
    'app/plain.css': '.plain { from: css; }',
  });
  const result = await run('scss-to-css', { files: [project], style: 'compressed' });
  assert.equal((result.data as { css: string }).css, '.a{from:partial}.b{from:explicit-extension}.lib{from:index}.d{from:up-one}.c{from:deep}.plain{from:css}.old{from:import-only}');
  assert.deepEqual((result.data as { entry: string }).entry, 'main.scss');
  // Two files that both match are an error, as in Sass.
  await assert.rejects(run('scss-to-css', { input: '@use "x";', files: [src('_x.scss', ''), src('x.scss', '')] }), /It is not clear which file to load: x.scss and _x.scss both match/);
  // A missing file names itself, the folder searched and the file that asked for it.
  await assert.rejects(run('scss-to-css', { files: [zip({ 'main.scss': '@use "parts/btn";', 'parts/_card.scss': '@use "../theme/missing";' })], entry: 'parts/_card.scss' }),
    /Sass error in parts\/_card\.scss on line 1, column 1: Can't find "theme\/missing" among the files given: looked in the folder theme\/ for missing or _missing/);
  // An error inside an imported file names that file.
  await assert.rejects(run('scss-to-css', { input: '@use "broken";', files: [src('_broken.scss', '.a {\n  b: ;\n}')] }), /Sass error in _broken\.scss on line 2, column 6: Expected expression\./);
});

test('scss-to-css: choosing the entry, and reading the files', async () => {
  // A partial is never the default entry, nor a file another file imports.
  const loose = [src('_vars.scss', '$c: red;'), src('helpers.scss', '@use "vars";\n.h { c: vars.$c; }'), src('site.scss', '@use "helpers";\n.s { d: e; }')];
  assert.equal(((await run('scss-to-css', { files: loose })).data as { entry: string }).entry, 'site.scss');
  assert.equal(await text('scss-to-css', { files: loose, entry: 'helpers', style: 'compressed' }), '.h{c:red}');
  await assert.rejects(run('scss-to-css', { files: loose, entry: 'nope' }), /No file is named "nope"\. The files given are: _vars\.scss, helpers\.scss, site\.scss/);
  await assert.rejects(run('scss-to-css', { files: [src('_only.scss', '')] }), /Every file given is a partial/);
  await assert.rejects(run('scss-to-css', { files: loose, entry: 'site', input: '.a { b: c }' }), /Give either pasted text or an entry file name, not both/);
  await assert.rejects(run('scss-to-css', { files: [src('a.scss', ''), src('a.scss', '')] }), /Two files are named a\.scss/);
  await assert.rejects(run('scss-to-css', { files: [src('logo.png', '')] }), /logo\.png is not a stylesheet/);
  await assert.rejects(run('scss-to-css', { files: [zip({ 'a.scss': '' }), src('b.scss', '')] }), /Give either one \.zip of the project folder or the .* files themselves, not both/);
  await assert.rejects(run('scss-to-css', { files: [file('x.zip', new Uint8Array([1, 2, 3]))] }), /x\.zip is not a readable ZIP archive/);
  // In a .zip: one top folder is dropped; hidden files, macOS metadata, other kinds and entries climbing with ".." are left out.
  const result = await run('scss-to-css', { files: [zip({ 'proj/main.scss': '@use "x";', 'proj/_x.scss': '.x { y: z; }', 'proj/.hidden.scss': '!', '__MACOSX/proj/._main.scss': '!', 'proj/notes.txt': '!', 'proj/../evil.scss': '!' })], style: 'compressed' });
  assert.equal(result.text, '.x{y:z}');
  assert.deepEqual((result.data as { loaded: string[] }).loaded, ['_x.scss']);
});

test('the CLI takes files with a repeated --files, and pipes text into input', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gruntkit-scss-'));
  try {
    writeFileSync(join(dir, '_colors.scss'), '$brand: #0a66c2;');
    writeFileSync(join(dir, 'theme.less'), '@ink: #111;');
    const cli = (args: string[], input: string) => {
      try {
        return execFileSync(process.execPath, ['src/cli.ts', ...args], { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (error) {
        return (error as { stdout: string }).stdout;
      }
    };
    assert.equal(cli(['scss-to-css', '--files', join(dir, '_colors.scss'), '--style', 'compressed'], '@use "colors";\na { b: colors.$brand; }'), 'a{b:#0a66c2}\n');
    assert.equal(cli(['less-to-css', '--files', join(dir, 'theme.less'), '--files', join(dir, '_colors.scss'), '--json'], ''), '{"ok":false,"tool":"less-to-css","error":"_colors.scss is not a stylesheet: give .less or .css files, or one .zip of the project folder."}\n');
    assert.equal(cli(['less-to-css', '--files', join(dir, 'theme.less')], '@import "theme";\n.a { color: @ink; }'), '.a {\n  color: #111;\n}\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scss-to-css: @warn and @debug are reported after the CSS as a comment, and in data', async () => {
  const result = await run('scss-to-css', { input: '@warn "check */ this";\n.a { b: c }' });
  assert.equal(result.text, '.a {\n  b: c;\n}\n\n/* Sass warnings:\n * warning: check * / this\n */');
  assert.deepEqual((result.data as { warnings: string[] }).warnings, ['warning: check */ this']);
  await assert.rejects(run('scss-to-css', { input: '   ' }), /Paste a stylesheet/);
});

test('less-to-css: no file or network access beyond the files given, and no JavaScript', async () => {
  await assert.rejects(run('less-to-css', { input: '@import (reference) "mixins.less";' }), /Can't find "mixins\.less" among the files given: looked in the top folder for mixins\.less\. No files were given/);
  await assert.rejects(run('less-to-css', { input: '@import "https://example.com/x.less";' }), /not supported: this tool never fetches anything/);
  for (const path of ['../../etc/passwd', '/etc/passwd', 'sub/../../x']) {
    await assert.rejects(run('less-to-css', { input: `@import "${path}";`, files: [src('a.less', '')] }), /climbs out of the project's top folder/, path);
  }
  await assert.rejects(run('less-to-css', { input: '@plugin "plugin";\n.a { b: c }' }), /@plugin is not supported/);
  await assert.rejects(run('less-to-css', { input: '@plugin "a";', files: [src('a.less', '')] }), /@plugin is not supported/);
  await assert.rejects(run('less-to-css', { input: '@x: `process.exit()`;\n.a { b: @x }' }), /inline JavaScript \(`\.\.\.` in backticks\) is not supported/);
  await assert.rejects(run('less-to-css', { input: '@import "js";', files: [src('js.less', '.a { b: `1 + 1`; }')] }), /Less error in js\.less on line 1, column 9: inline JavaScript \(`\.\.\.` in backticks\) is not supported/);
  // data-uri() would read a file; it never does, even when a file of that name is given.
  assert.equal(await text('less-to-css', { input: '.a { b: data-uri("x.png"); }' }), '.a {\n  b: url("x.png");\n}');
  assert.equal(await text('less-to-css', { input: '.a { b: data-uri("x.css"); }', files: [src('x.css', '.q{}')] }), '.a {\n  b: url("x.css");\n}');
  // A plain CSS import is kept.
  assert.equal(await text('less-to-css', { input: '@import url(a.css);\n.a { b: c }' }), '@import url(a.css);\n.a {\n  b: c;\n}');
});

test('less-to-css: imports from the files given, relative to each file', async () => {
  const project = zip({
    'less/site.less': '@import "base/reset";\n@import (reference) "lib/buttons";\n@import (optional) "missing";\n@import (less) "plain.css";\n.go { .btn(); }',
    'less/base/reset.less': '@import "../lib/vars";\n* { margin: @zero; }',
    'less/lib/vars.less': '@zero: 0;',
    'less/lib/buttons.less': '.btn() { padding: 4px; }\n.unused { a: b; }',
    'less/plain.css': '.plain { c: d; }',
  });
  const result = await run('less-to-css', { files: [project], style: 'compressed' });
  assert.equal(result.text, '*{margin:0}.plain{c:d}.go{padding:4px}');
  assert.deepEqual(result.data, { css: result.text, entry: 'site.less', loaded: ['base/reset.less', 'lib/buttons.less', 'plain.css', 'lib/vars.less'], style: 'compressed', compiler: LESS_LIBRARY });
  // A missing file names itself, the folder searched and the file that asked for it.
  await assert.rejects(run('less-to-css', { files: [zip({ 'main.less': '@import "parts/card";', 'parts/card.less': '.c { d: e; }\n@import "../theme/missing";' })] }),
    /Less error in parts\/card\.less on line 2, column 1: Can't find "\.\.\/theme\/missing" among the files given: looked in the folder theme\/ for missing\.less\./);
  // An error inside an imported file names that file.
  await assert.rejects(run('less-to-css', { input: '@import "bad";', files: [src('bad.less', '.q {\n  c: @nope;\n}')] }), /Less error in bad\.less on line 2, column 6: variable @nope is undefined/);
});

test('less-to-css: maps, each() and math', async () => {
  const css = await text('less-to-css', { input: '@sizes: { sm: 4px; lg: 16px; }\neach(@sizes, { .gap-@{key} { gap: @value; } });\n.half { width: percentage(0.5); height: (10px / 4); }' });
  assert.equal(css, '.gap-sm {\n  gap: 4px;\n}\n.gap-lg {\n  gap: 16px;\n}\n.half {\n  width: 50%;\n  height: 2.5px;\n}');
});

test('ts-to-js: types, generics, satisfies, abstract members and overloads go; runtime code stays', async () => {
  const input = [
    'abstract class Shape<T extends object = {}> {',
    '  abstract area(): number;',
    '  readonly kind: string = "shape";',
    '}',
    'function pick(a: string): string;',
    'function pick(a: number): number;',
    'function pick(a: any) { return a; }',
    'const conf = { retries: 3 } satisfies Record<string, number>;',
    'let n = value as unknown as number;',
    'const el = document.getElementById("x")!;',
    'export type { Shape as S };',
    'declare const VERSION: string;',
  ].join('\n');
  const out = await text('ts-to-js', { input, jsx: 'none' });
  assert.equal(out, [
    'class Shape {',
    '  ',
    '   kind = "shape";',
    '}',
    '',
    '',
    'function pick(a) { return a; }',
    'const conf = { retries: 3 } ;',
    'let n = value ;',
    'const el = document.getElementById("x");',
    ';',
  ].join('\n'));
  // What is left is plain JavaScript.
  assert.doesNotThrow(() => new Function(out.replace(/document\.getElementById\("x"\)/, 'null').replace('value', '1')));
});

test('ts-to-js: namespaces holding only types are removed; declared ones are fine; value namespaces are refused', async () => {
  assert.equal(await text('ts-to-js', { input: 'namespace Api {\n  export interface Req { id: string }\n  export type Res = { ok: boolean };\n}\nexport const x = 1;' }), 'export const x = 1;');
  assert.equal(await text('ts-to-js', { input: 'declare namespace Lib {\n  const v: number;\n}\nexport const y = 2;' }), 'export const y = 2;');
  await assert.rejects(run('ts-to-js', { input: 'const a = 1;\n\nmodule Outer.Inner {\n  export function f() {}\n}' }), /Line 3: a namespace that holds values/);
  await assert.rejects(run('ts-to-js', { input: 'const y = <string>x;' }), /set jsx to none/);
  assert.equal(await text('tsx-to-jsx', { input: 'const A = (p: { n: number }) => <b>{p.n}</b>;' }), 'const A = (p) => <b>{p.n}</b>;');
  assert.equal(await text('jsx-to-js', { input: 'const A = () => <>hi</>;', jsx: 'classic' }), 'const A = () => React.createElement(React.Fragment, null, "hi");');
});

test('WOFF2 round trip: pack a TTF, unpack it, and get the same glyphs back', async () => {
  const ttf = (await fixtures['brand-font']!({} as never)).bytes;
  const packed = await sfntToWoff2(ttf);
  assert.ok(isWoff2(packed));
  // The stored fixture is exactly what the pinned encoder makes.
  assert.deepEqual(packed, (await fixtures['brand-font-woff2']!({} as never)).bytes);
  const back = await woff2ToSfnt(packed);
  const fromTtf = await run('text-to-svg', { input: 'AB', font: file('a.ttf', ttf) });
  const fromBack = await run('text-to-svg', { input: 'AB', font: file('a.ttf', back) });
  assert.equal((fromBack.data as { path: string }).path, (fromTtf.data as { path: string }).path);
  // And WOFF2 -> TTF -> WOFF2 is stable.
  assert.deepEqual(await sfntToWoff2(back), packed);
});

test('WOFF2 errors are plain: truncated, corrupt or not a font', async () => {
  const packed = (await fixtures['brand-font-woff2']!({} as never)).bytes;
  await assert.rejects(run('woff2-to-ttf', { input: file('cut.woff2', packed.subarray(0, 120)) }), /cut\.woff2 could not be decoded: the WOFF2 data is truncated or corrupt/);
  const scrambled = packed.slice();
  scrambled.fill(0x55, 60);
  await assert.rejects(run('woff2-to-ttf', { input: file('bad.woff2', scrambled) }), /could not be decoded/);
  await assert.rejects(run('font-inspector', { input: file('bad.woff2', scrambled) }), /could not be decoded/);
  await assert.rejects(run('ttf-to-woff2', { input: file('a.ttc', new TextEncoder().encode('ttcf\0\x01\0\0\0\0\0\x01\0\0\0\x0c')) }), /font collection/);
  // A bad file must not stop the next good one.
  assert.match(await text('woff2-to-ttf', { input: file('ok.woff2', packed) }), /^ok\.ttf: 7 tables, 336 bytes/);
});
