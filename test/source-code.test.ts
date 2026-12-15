import assert from 'node:assert/strict';
import test from 'node:test';
import { parseToml, toToml } from '../src/engines/config/toml.ts';
import { hclToJson } from '../src/engines/config/hcl.ts';
import { json5ToJson } from '../src/engines/config/formats.ts';
import { lexJs } from '../src/engines/source/js-lexer.ts';
import { formatJs } from '../src/engines/source/js-format.ts';
import { minifyJs } from '../src/engines/source/js-minify.ts';
import { validateSchema } from '../src/engines/source/json-schema.ts';
import { formatGraphql, lexGraphql } from '../src/engines/source/graphql.ts';
import { robotsTest } from '../src/engines/site/files.ts';
import { nodePlatform } from '../src/node/platform.ts';

const tokens = (src: string) => lexJs(src).filter((t) => t.type !== 'line-comment' && t.type !== 'block-comment').map((t) => t.text);

const tricky = [
  'const re = /[/]+/g, half = a / 2 / b;',
  'let s = `a ${b ? `x${c}` : "}"} d`;',
  'x = y\n++z',
  'return\n42',
  'a = b\n(c || d).e()',
  'const v = d! / 2; if (d! === x) {}',
  'obj = { get a() { return 1 }, [k]: async () => {}, };',
  'label: for (const x of xs) { if (x) continue label; else break label }',
  'i = 1 .toString() + a-- - -b + +c',
  'class A extends B { #p = 1; static { init() } m() { return this.#p } }',
];

test('the JavaScript formatter and minifier keep every token', () => {
  for (const src of tricky) {
    const formatted = formatJs(src, { indent: '  ', typescript: true });
    assert.deepEqual(tokens(formatted), tokens(src), src);
    assert.equal(formatJs(formatted, { indent: '  ', typescript: true }), formatted, `formatting is stable: ${src}`);
    assert.deepEqual(tokens(minifyJs(src, false)), tokens(src), src);
  }
});

test('the minifier keeps line breaks that end a statement', () => {
  assert.equal(minifyJs('return\n42', false), 'return\n42');
  assert.equal(minifyJs('x = y\n++z', false), 'x=y\n++z');
  assert.equal(minifyJs('a = [1,\n2]\n// c\nb()', false), 'a=[1,2]\nb()');
});

test('TOML round-trips through JSON', () => {
  const doc = 'title = "T"\nn = 1\nf = 1.5\nok = true\nlist = [1, 2]\n\n[a.b]\nc = "d"\n\n[[e]]\nx = 1\n';
  const value = parseToml(doc);
  assert.deepEqual(parseToml(toToml(value)), value);
  assert.throws(() => parseToml('[a]\n[a]'), /defined twice|already/);
  // TOML 1.0 integers are 64-bit: beyond 2^53 they are kept exactly as BigInt, beyond 2^63 refused.
  assert.equal(parseToml('big = 9007199254740993').big, 9007199254740993n);
  assert.throws(() => parseToml('big = 9223372036854775808'), /64-bit|too large|range/);
});

test('JSON5 numbers are copied exactly', () => {
  assert.equal(json5ToJson('{a: 0x10, b: 12345678901234567890, c: .5, d: +1,}', 0), '{"a":16,"b":12345678901234567890,"c":0.5,"d":1}');
});

test('HCL expressions become Terraform template strings', () => {
  assert.deepEqual(hclToJson('x = upper(var.a)\ny = -3\nz = [for s in var.l : s]\n'), { x: '${upper(var.a)}', y: -3, z: '${[for s in var.l : s]}' });
});

test('JSON Schema keywords from several drafts', () => {
  const errs = (schema: unknown, value: unknown) => validateSchema(schema as Parameters<typeof validateSchema>[0], value, { formats: true }).length;
  assert.equal(errs({ $defs: { n: { type: 'integer' } }, items: { $ref: '#/$defs/n' } }, [1, 2]), 0);
  assert.equal(errs({ $defs: { n: { type: 'integer' } }, items: { $ref: '#/$defs/n' } }, [1, 'x']), 1);
  assert.equal(errs({ prefixItems: [{ const: 1 }], items: false }, [1, 2]), 1);
  assert.equal(errs({ properties: { a: true }, unevaluatedProperties: false }, { a: 1, b: 2 }), 1);
  assert.equal(errs({ oneOf: [{ type: 'number' }, { type: 'integer' }] }, 1), 1);
  assert.equal(errs({ dependentRequired: { a: ['b'] } }, { a: 1 }), 1);
});

test('GraphQL formatting keeps the tokens', () => {
  const src = 'query($id:ID!){user(id:$id){...F @skip(if:false) friends(first:2){edges{node{id}}}}} fragment F on User{name}';
  const out = formatGraphql(src, '  ');
  assert.deepEqual(lexGraphql(out).map((t) => t.text), lexGraphql(src).map((t) => t.text));
});

test('robots.txt: the longest match wins, and Allow wins a tie', async () => {
  const robots = 'User-agent: *\nDisallow: /a\nAllow: /a$\nDisallow: /*.pdf$\nAllow: /b/\nDisallow: /b/\n';
  const platform = await nodePlatform();
  const run = async (url: string) => (await robotsTest.run({ robots, url, userAgent: 'x' }, platform)).text.split(':')[0];
  assert.equal(await run('/a'), 'ALLOWED');
  assert.equal(await run('/ab'), 'BLOCKED');
  assert.equal(await run('/x/doc.pdf'), 'BLOCKED');
  assert.equal(await run('/x/doc.pdf?v=1'), 'ALLOWED');
  assert.equal(await run('/b/c'), 'ALLOWED');
});
