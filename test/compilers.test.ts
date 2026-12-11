// SCSS, Less and TypeScript compilers, and WOFF2 in and out: the on-demand libraries
// (sass, less, sucrase, wawoff2) behind them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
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
});

test('scss-to-css never reads files: @use, @import and @forward of a file are refused, built-in modules work', async () => {
  for (const rule of ['@use "colors";', '@import "colors";', '@forward "colors";', '@use "../../etc/passwd";']) {
    await assert.rejects(run('scss-to-css', { input: `${rule}\n.a { b: c }` }), /other files are not supported/, rule);
  }
  assert.equal(await text('scss-to-css', { input: '@use "sass:list";\n.a { b: list.length(1px 2px 3px); }' }), '.a {\n  b: 3;\n}');
  // A plain CSS import is not a Sass import and passes through.
  assert.equal(await text('scss-to-css', { input: '@import url("https://example.com/a.css");\n.a { b: c }' }), '@import url("https://example.com/a.css");\n.a {\n  b: c;\n}');
});

test('scss-to-css: @warn and @debug are reported after the CSS as a comment, and in data', async () => {
  const result = await run('scss-to-css', { input: '@warn "check */ this";\n.a { b: c }' });
  assert.equal(result.text, '.a {\n  b: c;\n}\n\n/* Sass warnings:\n * warning: check * / this\n */');
  assert.deepEqual((result.data as { warnings: string[] }).warnings, ['warning: check */ this']);
  await assert.rejects(run('scss-to-css', { input: '   ' }), /Paste a stylesheet/);
});

test('less-to-css: no file or network access, and no JavaScript', async () => {
  await assert.rejects(run('less-to-css', { input: '@import (reference) "mixins.less";' }), /@import of other \.less files is not supported/);
  await assert.rejects(run('less-to-css', { input: '@import "https://example.com/x.less";' }), /not supported/);
  await assert.rejects(run('less-to-css', { input: '@plugin "plugin";\n.a { b: c }' }), /@plugin is not supported/);
  await assert.rejects(run('less-to-css', { input: '@x: `process.exit()`;\n.a { b: @x }' }), /Inline JavaScript is not enabled/);
  // data-uri() would read a file; with no file manager the url is left as written.
  assert.equal(await text('less-to-css', { input: '.a { b: data-uri("x.png"); }' }), '.a {\n  b: url("x.png");\n}');
  // A plain CSS import is kept.
  assert.equal(await text('less-to-css', { input: '@import url(a.css);\n.a { b: c }' }), '@import url(a.css);\n.a {\n  b: c;\n}');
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
