import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool, ToolError } from '../src/index.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args);
};
const text = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).text;
const data = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).data as Record<string, any>;

// ------------------------------------------------------------------- CSV

test('csv conversion re-quotes for the new delimiter', async () => {
  assert.equal(await text('csv-to-tsv', { input: 'a,b\n"x,y",2\n' }), 'a\tb\nx,y\t2');
  assert.equal(await text('tsv-to-csv', { input: 'a\tb\nx,y\tsay "hi"' , quoting: 'none' }), 'a,b\n"x,y","say ""hi"""');
  assert.equal(await text('tsv-to-csv', { input: 'a\tb\r\n"x\ty"\t2' }), 'a,b\nx\ty,2');
  assert.equal(await text('csv-delimiter-converter', { input: 'a;b\n1;"c;d"', delimiter: ';', outputDelimiter: '|' }), 'a|b\n1|c;d');
  assert.equal(await text('csv-delimiter-converter', { input: 'a,b\n1,2', quoteAll: true }), '"a","b"\n"1","2"');
  await assert.rejects(call('csv-delimiter-converter', { input: 'a,b', outputDelimiter: '||' }), ToolError);
  await assert.rejects(call('csv-delimiter-converter', { input: '' }), ToolError);
});

test('csv-validator reports structure and quoting problems', async () => {
  assert.deepEqual(await data('csv-validator', { input: 'a,b\n1,2\n3,4\n' }), { valid: true, rows: 2, columns: 2, errors: 0, warnings: 0, issues: [] });
  const ragged = await data('csv-validator', { input: 'a,b\n1,2,3\n4,5' });
  assert.equal(ragged.valid, false);
  assert.equal(ragged.errors, 1);
  assert.equal(ragged.issues[0].row, 2);
  const stray = await data('csv-validator', { input: 'a,b\n1,x"y\n"q"z,2' });
  assert.deepEqual(stray.issues.map((issue: any) => [issue.line, issue.column]), [[2, 4], [3, 4]]);
  const open = await data('csv-validator', { input: 'a,b\n1,"never' });
  assert.equal(open.valid, false);
  assert.deepEqual([open.issues[0].line, open.issues[0].column], [2, 3]);
  const warned = await data('csv-validator', { input: 'a,a\n1,2\n\n3,4' });
  assert.deepEqual([warned.valid, warned.warnings, warned.rows], [true, 2, 2]);
});

test('csv-analyzer profiles columns', async () => {
  const result = await data('csv-analyzer', { input: 'name,age,score,ok\nAda,36,1.5,true\nBo,,2.5,FALSE\nAda,36,1.5,true\nCy,41,,true' });
  assert.equal(result.rows, 4);
  assert.equal(result.duplicateRows, 1);
  assert.deepEqual(result.columns, [
    { name: 'name', missing: 0, missingPercent: 0, distinct: 3, type: 'string', minLength: 2, maxLength: 3 },
    { name: 'age', missing: 1, missingPercent: 25, distinct: 2, type: 'integer', min: 36, max: 41, mean: 37.6666666667 },
    { name: 'score', missing: 1, missingPercent: 25, distinct: 2, type: 'number', min: 1.5, max: 2.5, mean: 1.83333333333 },
    { name: 'ok', missing: 0, missingPercent: 0, distinct: 2, type: 'boolean', minLength: 4, maxLength: 5 },
  ]);
  await assert.rejects(call('csv-analyzer', { input: 'a,b\n1,2,3' }), /Row 2 has 3 fields/);
});

test('csv-cleaner trims and drops', async () => {
  const input = ' a , b ,c\n 1 ,x,\n,,\n1,x,\n2, y ,';
  assert.equal(await text('csv-cleaner', { input }), 'a,b,c\n1,x,\n1,x,\n2,y,');
  const full = await call('csv-cleaner', { input, dropDuplicates: true, dropEmptyColumns: true });
  assert.equal(full.text, 'a,b\n1,x\n2,y');
  assert.deepEqual(full.data, { rows: 2, columns: 2, emptyRowsRemoved: 1, duplicatesRemoved: 1, emptyColumnsRemoved: 1 });
});

test('csv-duplicates finds and removes repeats', async () => {
  const input = 'id,email\n1,a@x.io\n2,b@x.io\n3,A@x.io\n1,a@x.io';
  assert.equal(await text('csv-duplicates', { input }), '1 duplicate row in 1 group (row 1 is the header)\nrows 2, 5: 1,a@x.io');
  assert.equal(await text('csv-duplicates', { input, output: 'unique' }), 'id,email\n1,a@x.io\n2,b@x.io\n3,A@x.io');
  assert.equal(await text('csv-duplicates', { input, columns: 'email', ignoreCase: true, output: 'unique' }), 'id,email\n1,a@x.io\n2,b@x.io');
  assert.equal(await text('csv-duplicates', { input, columns: 'email', ignoreCase: true, output: 'duplicates' }), 'id,email\n1,a@x.io\n3,A@x.io\n1,a@x.io');
  assert.equal(await text('csv-duplicates', { input: 'a\n1\n2' }), 'no duplicates in 2 rows');
  await assert.rejects(call('csv-duplicates', { input, columns: 'nope' }), /No column named "nope"/);
});

test('csv column split and merge', async () => {
  const input = 'id,name,city\n1,Ada Lovelace King,London\n2,Bo,Oslo';
  assert.equal(await text('csv-split-column', { input, column: 'name' }), 'id,name_1,name_2,name_3,city\n1,Ada,Lovelace,King,London\n2,Bo,,,Oslo');
  assert.equal(await text('csv-split-column', { input, column: 'name', maxParts: 2, names: 'first,rest' }), 'id,first,rest,city\n1,Ada,Lovelace King,London\n2,Bo,,Oslo');
  assert.equal(await text('csv-split-column', { input, column: 'name', maxParts: 1, keepOriginal: true, names: 'copy' }), 'id,name,copy,city\n1,Ada Lovelace King,Ada Lovelace King,London\n2,Bo,Bo,Oslo');
  await assert.rejects(call('csv-split-column', { input, column: 'name', names: 'first' }), ToolError);
  await assert.rejects(call('csv-split-column', { input, column: 'name', names: 'id,b,c' }), /duplicate/);

  assert.equal(await text('csv-merge-columns', { input: 'first,mid,last,age\nAda,,King,36', columns: 'last,first', separator: ', ', name: 'full' }), 'full,mid,age\n"King, Ada",,36');
  assert.equal(await text('csv-merge-columns', { input: 'first,mid,last\nAda,,King', columns: 'first,mid,last', skipEmpty: true }), 'first_mid_last\nAda King');
  assert.equal(await text('csv-merge-columns', { input: 'a,b\n1,2', columns: 'a,b', separator: '-', keepOriginals: true, name: 'c' }), 'a,b,c\n1,2,1-2');
  await assert.rejects(call('csv-merge-columns', { input: 'a,b\n1,2', columns: 'a' }), ToolError);
});

test('csv-sort-filter filters, then sorts', async () => {
  const input = 'name,qty\npear,10\napple,9\nfig,\nkiwi,100';
  assert.equal(await text('csv-sort-filter', { input, sortBy: 'qty' }), 'name,qty\napple,9\npear,10\nkiwi,100\nfig,');
  assert.equal(await text('csv-sort-filter', { input, sortBy: 'qty', order: 'desc' }), 'name,qty\nkiwi,100\npear,10\napple,9\nfig,');
  assert.equal(await text('csv-sort-filter', { input, sortBy: 'qty', sortAs: 'text' }), 'name,qty\npear,10\nkiwi,100\napple,9\nfig,');
  assert.equal(await text('csv-sort-filter', { input, sortBy: 'name', filterColumn: 'qty', filterOp: 'gte', filterValue: '10' }), 'name,qty\nkiwi,100\npear,10');
  assert.equal(await text('csv-sort-filter', { input, filterColumn: 'name', filterOp: 'contains', filterValue: 'P', ignoreCase: true }), 'name,qty\npear,10\napple,9');
  assert.equal(await text('csv-sort-filter', { input, filterColumn: 'qty', filterOp: 'empty' }), 'name,qty\nfig,');
  await assert.rejects(call('csv-sort-filter', { input }), ToolError);
  await assert.rejects(call('csv-sort-filter', { input: 'a\nx\n1', sortBy: 'a', sortAs: 'number' }), ToolError);
});

// ------------------------------------------------------------------ JSON

test('json flatten and unflatten are exact inverses', async () => {
  const doc = { a: { b: [1, { c: null }], 'odd key': true, e: {}, f: [] }, 'x.y': 'dot', __proto__x: 1 };
  const flat = await text('json-flatten', { input: JSON.stringify(doc), indent: 0 });
  assert.equal(flat, '{"a.b[0]":1,"a.b[1].c":null,"a[\\"odd key\\"]":true,"a.e":{},"a.f":[],"[\\"x.y\\"]":"dot","__proto__x":1}');
  assert.deepEqual(JSON.parse(await text('json-unflatten', { input: flat })), doc);
  assert.equal(await text('json-flatten', { input: '[[1,2],[3]]', indent: 0 }), '{"[0][0]":1,"[0][1]":2,"[1][0]":3}');
  assert.equal(await text('json-unflatten', { input: '{"[0][0]":1,"[0][1]":2,"[1][0]":3}', indent: 0 }), '[[1,2],[3]]');
  // A single value has nothing to flatten.
  await assert.rejects(call('json-flatten', { input: '5' }), /object or array/);
  assert.equal(await text('json-unflatten', { input: '{"":[]}', indent: 0 }), '[]');
  // Keys from other flatteners: any characters between dots, and digit segments as indexes.
  assert.equal(await text('json-unflatten', { input: '{"h.content-type":"x","user name":1,"tags.0":"a","tags.1":"b","n.01":2}', indent: 0 }),
    '{"h":{"content-type":"x"},"user name":1,"tags":["a","b"],"n":{"01":2}}');
  assert.equal(await text('json-unflatten', { input: '{"__proto__.x":1}', indent: 0 }), '{"__proto__":{"x":1}}');
  await assert.rejects(call('json-unflatten', { input: '{"a":1,"a.b":2}' }), /conflicts/);
  await assert.rejects(call('json-unflatten', { input: '{"a[0]":1,"a.b":2}' }), /conflicts/);
  await assert.rejects(call('json-unflatten', { input: '{"a[1]":1}' }), /no index 0/);
  await assert.rejects(call('json-unflatten', { input: '{"a..b":1}' }), ToolError);
  await assert.rejects(call('json-unflatten', { input: '[1]' }), ToolError);
});

test('json escape and unescape', async () => {
  const raw = 'She said "hi"\n\tC:\\dir é \u0001';
  assert.equal(await text('json-escape', { input: raw }), 'She said \\"hi\\"\\n\\tC:\\\\dir é \\u0001');
  assert.equal(await text('json-escape', { input: 'a"b', quotes: true }), '"a\\"b"');
  assert.equal(await text('json-unescape', { input: 'She said \\"hi\\"\\n\\tC:\\\\dir \\u00e9 \\u0001' }), raw);
  assert.equal(await text('json-unescape', { input: '"a\\"b"' }), 'a"b');
  assert.equal(await text('json-unescape', { input: ' padded ' }), ' padded ');
  await assert.rejects(call('json-unescape', { input: 'bad \\q escape' }), ToolError);
  await assert.rejects(call('json-unescape', { input: 'raw " quote' }), ToolError);
});

test('json-path follows RFC 9535', async () => {
  // The example document and results of RFC 9535, section 1.5.
  const input = JSON.stringify({
    store: {
      book: [
        { category: 'reference', author: 'Nigel Rees', title: 'Sayings of the Century', price: 8.95 },
        { category: 'fiction', author: 'Evelyn Waugh', title: 'Sword of Honour', price: 12.99 },
        { category: 'fiction', author: 'Herman Melville', title: 'Moby Dick', isbn: '0-553-21311-3', price: 8.99 },
        { category: 'fiction', author: 'J. R. R. Tolkien', title: 'The Lord of the Rings', isbn: '0-395-19395-8', price: 22.99 },
      ],
      bicycle: { color: 'red', price: 399 },
    },
  });
  const values = async (path: string) => JSON.parse(await text('json-path', { input, path }));
  assert.deepEqual(await values('$.store.book[*].author'), ['Nigel Rees', 'Evelyn Waugh', 'Herman Melville', 'J. R. R. Tolkien']);
  assert.deepEqual(await values('$..author'), ['Nigel Rees', 'Evelyn Waugh', 'Herman Melville', 'J. R. R. Tolkien']);
  assert.deepEqual(await values('$.store..price'), [8.95, 12.99, 8.99, 22.99, 399]);
  assert.deepEqual((await values('$..book[2]')).map((book: any) => book.title), ['Moby Dick']);
  assert.deepEqual(await values('$..book[2].author'), ['Herman Melville']);
  assert.deepEqual(await values('$..book[2].publisher'), []);
  assert.deepEqual((await values('$..book[-1]')).map((book: any) => book.title), ['The Lord of the Rings']);
  assert.deepEqual((await values('$..book[0,1]')).map((book: any) => book.price), [8.95, 12.99]);
  assert.deepEqual((await values('$..book[:2]')).map((book: any) => book.price), [8.95, 12.99]);
  assert.equal((await values('$.store.*')).length, 2);
  assert.equal((await values('$..*')).length, 27);
  assert.deepEqual(await values("$['store']['bicycle'][\"color\"]"), ['red']);
  assert.deepEqual((await data('json-path', { input, path: '$..book[-1].isbn' })).paths, ["$['store']['book'][3]['isbn']"]);

  // Slices: the examples of RFC 9535, section 2.3.4.3.
  const letters = JSON.stringify(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  const slice = async (path: string) => JSON.parse(await text('json-path', { input: letters, path }));
  assert.deepEqual(await slice('$[1:3]'), ['b', 'c']);
  assert.deepEqual(await slice('$[5:]'), ['f', 'g']);
  assert.deepEqual(await slice('$[1:5:2]'), ['b', 'd']);
  assert.deepEqual(await slice('$[5:1:-2]'), ['f', 'd']);
  assert.deepEqual(await slice('$[::-1]'), ['g', 'f', 'e', 'd', 'c', 'b', 'a']);
  assert.deepEqual(await slice('$[-2:]'), ['f', 'g']);
  assert.deepEqual(await slice('$[::0]'), []);
  assert.deepEqual(await slice('$'), [['a', 'b', 'c', 'd', 'e', 'f', 'g']]);

  await assert.rejects(call('json-path', { input, path: '$..book[?@.price<10]' }), /filter selectors/);
  await assert.rejects(call('json-path', { input, path: 'store.book' }), ToolError);
  await assert.rejects(call('json-path', { input, path: '$.store.' }), ToolError);
  await assert.rejects(call('json-path', { input, path: '$[01]' }), ToolError);
  await assert.rejects(call('json-path', { input: '{', path: '$' }), ToolError);
});

test('json-to-typescript merges samples', async () => {
  const input = JSON.stringify({ id: 1, tags: ['a'], owner: { name: 'Ada', 'e-mail': null }, items: [{ sku: 'x', qty: 1 }, { sku: 'y', note: 'n' }], empty: [], mixed: [1, 'a'] });
  assert.equal(await text('json-to-typescript', { input }), [
    'export interface Root {',
    '  id: number;',
    '  tags: string[];',
    '  owner: Owner;',
    '  items: ItemsItem[];',
    '  empty: unknown[];',
    '  mixed: (string | number)[];',
    '}',
    '',
    'export interface Owner {',
    '  name: string;',
    '  "e-mail": null;',
    '}',
    '',
    'export interface ItemsItem {',
    '  sku: string;',
    '  qty?: number;',
    '  note?: string;',
    '}',
  ].join('\n'));
  assert.equal(await text('json-to-typescript', { input: '[{"a":1},{"a":null}]', rootName: 'Rows' }), 'export type Rows = RowsItem[];\n\nexport interface RowsItem {\n  a: number | null;\n}');
  assert.equal(await text('json-to-typescript', { input: '"x"' }), 'export type Root = string;');
  await assert.rejects(call('json-to-typescript', { input: '{}', rootName: 'not valid' }), ToolError);
});

test('json-schema infers a draft 2020-12 schema', async () => {
  const schema = await data('json-schema', { input: '{"id":1,"price":9.5,"tags":["a"],"rows":[{"a":1,"b":"x"},{"a":2.5}],"none":null,"either":[1,"a",null],"empty":[]}' });
  assert.deepEqual(schema, {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: {
      id: { type: 'integer' },
      price: { type: 'number' },
      tags: { type: 'array', items: { type: 'string' } },
      rows: { type: 'array', items: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'string' } }, required: ['a'] } },
      none: { type: 'null' },
      either: { type: 'array', items: { type: ['string', 'integer', 'null'] } },
      empty: { type: 'array' },
    },
    required: ['id', 'price', 'tags', 'rows', 'none', 'either', 'empty'],
  });
  assert.deepEqual(await data('json-schema', { input: '[1,[2]]' }), {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'array',
    items: { anyOf: [{ type: 'array', items: { type: 'integer' } }, { type: 'integer' }] },
  });
  await assert.rejects(call('json-schema', { input: 'nope' }), ToolError);
});

test('json-diff compares structure, not text', async () => {
  const result = await call('json-diff', {
    before: '{"a":1,"b":{"c":[1,2,3],"d":"x"},"gone":true}',
    after: '{"b":{"d":"y","c":[1,5]},"a":1,"new key":null}',
  });
  assert.equal(result.text, '~ $.b.c[1]: 2 -> 5\n- $.b.c[2]: 3\n~ $.b.d: "x" -> "y"\n- $.gone: true\n+ $["new key"]: null');
  assert.deepEqual((result.data as any).added, 1);
  assert.deepEqual((result.data as any).removed, 2);
  assert.deepEqual((result.data as any).changed, 2);
  const same = await call('json-diff', { before: '{"a":[1,{"b":2}],"c":1.0}', after: '{ "c": 1, "a": [1, {"b": 2}] }' });
  assert.equal(same.text, 'identical');
  assert.equal((same.data as any).identical, true);
  assert.equal(await text('json-diff', { before: '[1]', after: '{"0":1}' }), '~ $: [1] -> {"0":1}');
  await assert.rejects(call('json-diff', { before: '{', after: '{}' }), /"before"/);
});

// ------------------------------------------------------------------ YAML

test('yaml-to-json reads the supported subset', async () => {
  const input = [
    '---',
    '# a comment',
    'name: demo   # trailing comment',
    'version: 1.5',
    'count: 42',
    'hex: 0x1F',
    'on: yes',
    'ok: true',
    'nothing: ~',
    'missing:',
    'quoted: "a: b # not a comment\\n\\u00e9"',
    "single: 'it''s'",
    'url: http://example.com/a#b',
    'list:',
    '- one',
    '- "2"',
    '-',
    'nested:',
    '  - id: 1',
    '    tags: [a, "b, c", 3]',
    '  - id: 2',
    '    meta: {x: 1, "y": [true, null], z: }',
    '  - - deep',
    '    - 2',
    'literal: |',
    '  line one',
    '    indented',
    '',
    '  line three',
    '',
    'stripped: |-',
    '  text',
    '',
    'folded: >',
    '  one',
    '  two',
    '',
    '  three',
    'kept: |+',
    '  x',
    '',
    'flow: [1,',
    '  2, # mid comment',
    '  {a: b}]',
    'empty_list: []',
    '...',
  ].join('\n');
  assert.deepEqual(JSON.parse(await text('yaml-to-json', { input })), {
    name: 'demo',
    version: 1.5,
    count: 42,
    hex: 31,
    on: 'yes',
    ok: true,
    nothing: null,
    missing: null,
    quoted: 'a: b # not a comment\né',
    single: "it's",
    url: 'http://example.com/a#b',
    list: ['one', '2', null],
    nested: [
      { id: 1, tags: ['a', 'b, c', 3] },
      { id: 2, meta: { x: 1, y: [true, null], z: null } },
      ['deep', 2],
    ],
    literal: 'line one\n  indented\n\nline three\n',
    stripped: 'text',
    folded: 'one two\nthree\n',
    kept: 'x\n\n',
    flow: [1, 2, { a: 'b' }],
    empty_list: [],
  });
  assert.equal(await text('yaml-to-json', { input: '- a\n- b: 1\n  c: 2\n' }), JSON.stringify(['a', { b: 1, c: 2 }], null, 2));
  assert.equal(await text('yaml-to-json', { input: 'plain text' }), '"plain text"');
  assert.equal(await text('yaml-to-json', { input: '' }), 'null');
  // The folded scalar of YAML 1.2.2 example 8.10.
  const folded = '>\n\n folded\n line\n\n next\n line\n   * bullet\n\n   * list\n   * lines\n\n last\n line\n\n# Comment\n';
  assert.equal(JSON.parse(await text('yaml-to-json', { input: folded })), '\nfolded line\nnext line\n  * bullet\n\n  * list\n  * lines\n\nlast line\n');
});

test('yaml-to-json rejects what it does not support', async () => {
  const cases: [string, RegExp][] = [
    ['&x a: 1', /anchors and aliases on keys/],
    ['a: !!str 1', /tags/],
    ['a: one\n  two: three', /unexpected indentation/],
    ['a: "one" \n  two', /unexpected indentation/],
    ['a: "one\n  two"', /not closed/],
    ['a: 1\na: 2', /duplicate key/],
    ['a: 0755', /starts with a zero/],
    ['a: .inf', /no JSON equivalent/],
    ['a: b: c', /middle of this line/],
    ['a:\n\tb: 1', /tab/],
    ['a: [1, 2', /never closed/],
    ['? a\n: b', /complex keys/],
    ['%YAML 1.2\n---\na: 1', /directives/],
    ['a: |2\n   x', /indentation indicators/],
    ['True: 1', /quote it/],
    ['a: 1\n b: 2', /unexpected indentation/],
    ['- a\nb: 1', /unexpected content/],
  ];
  for (const [input, pattern] of cases) {
    await assert.rejects(call('yaml-to-json', { input }), (error: unknown) => error instanceof ToolError && pattern.test(error.message), input);
  }
  await assert.rejects(call('yaml-to-json', { input: 'a: 1\nb: [' }), /YAML line 2/);
});

test('json-to-yaml quotes whatever could be misread', async () => {
  const doc = {
    name: 'demo app',
    version: '1.0',
    yes: 'no',
    'key: odd': 'a # b',
    empty: '',
    multi: 'a\nb',
    n: [1, -2.5, 1e21, true, null],
    list: [{ a: 1, b: [] }, [1, [2]], {}],
    nested: { deep: { 'x-y': 'path/to.file' } },
  };
  const yamlText = await text('json-to-yaml', { input: JSON.stringify(doc) });
  assert.equal(yamlText, [
    'name: demo app',
    'version: "1.0"',
    '"yes": "no"',
    '"key: odd": "a # b"',
    'empty: ""',
    'multi: "a\\nb"',
    '"n":',
    '  - 1',
    '  - -2.5',
    '  - 1.0e+21',
    '  - true',
    '  - null',
    'list:',
    '  - a: 1',
    '    b: []',
    '  - - 1',
    '    - - 2',
    '  - {}',
    'nested:',
    '  deep:',
    '    x-y: path/to.file',
  ].join('\n'));
  assert.deepEqual(JSON.parse(await text('yaml-to-json', { input: yamlText })), doc);
  assert.equal(await text('json-to-yaml', { input: '[]' }), '[]');
  assert.equal(await text('json-to-yaml', { input: '"true"' }), '"true"');
  await assert.rejects(call('json-to-yaml', { input: '{a: 1}' }), ToolError);
});

test('yaml-formatter normalises layout', async () => {
  assert.equal(await text('yaml-formatter', { input: '# config\na:   {b: [1,2], c: "x"}\nd:\n- "plain"\n- \'1\'\n' }), 'a:\n  b:\n    - 1\n    - 2\n  c: x\nd:\n  - plain\n  - "1"');
});

// ------------------------------------------------------------------- XML

test('xml-formatter indents only where whitespace is insignificant', async () => {
  const input = '<?xml version="1.0" encoding="UTF-8"?><!-- top --><root a="1"   b=\'two\'><item id="1"><name>Ada  Lovelace</name><note>mixed <b>bold</b> text</note></item><empty/><blank></blank>\n<pre xml:space="preserve"><x/> <y/></pre><![CDATA[<raw>]]></root>';
  // The CDATA child makes <root> mixed content, so nothing inside it may move.
  assert.equal(await text('xml-formatter', { input }), '<?xml version="1.0" encoding="UTF-8"?>\n<!-- top -->\n' + input.slice(input.indexOf('<root')).replace('a="1"   b', 'a="1" b'));
  const tidy = '<root><item id="1"><name>Ada  Lovelace</name><note>mixed <b>bold</b> text</note></item>\n  <empty/><blank></blank><!-- c --><pre xml:space="preserve"><x/> <y/></pre><deep><a><b/></a></deep></root>';
  assert.equal(await text('xml-formatter', { input: tidy }), [
    '<root>',
    '  <item id="1">',
    '    <name>Ada  Lovelace</name>',
    '    <note>mixed <b>bold</b> text</note>',
    '  </item>',
    '  <empty/>',
    '  <blank></blank>',
    '  <!-- c -->',
    '  <pre xml:space="preserve"><x/> <y/></pre>',
    '  <deep>',
    '    <a>',
    '      <b/>',
    '    </a>',
    '  </deep>',
    '</root>',
  ].join('\n'));
  assert.equal(await text('xml-formatter', { input: '<a>\n<b>\n<c/>\n</b>\n</a>', indent: 4 }), '<a>\n    <b>\n        <c/>\n    </b>\n</a>');
  await assert.rejects(call('xml-formatter', { input: '<a><b></a>' }), /line 1, column 7/);
});

test('xml-validator checks well-formedness', async () => {
  const valid = ['<a/>', '<a b="1" c=\'2\'>x &amp; y &#169; &#xA9;<![CDATA[ <&> ]]><?pi data?><!-- c --></a>', '<?xml version="1.0"?>\n<!DOCTYPE html>\n<html>&nbsp;</html>\n<!-- end -->', '<é:ñ xmlns:é="u"/>'];
  for (const input of valid) assert.equal(await text('xml-validator', { input }), 'valid', input);
  assert.deepEqual(await data('xml-validator', { input: '<a/>' }), { valid: true, root: 'a' });

  const invalid: [string, RegExp][] = [
    ['<a><b></a></b>', /does not match/],
    ['<a>', /never closed/],
    ['<a/><b/>', /only one root/],
    ['text', /not allowed before the root/],
    ['<a/>text', /not allowed after the root/],
    ['<a b=1/>', /must be in quotes/],
    ['<a b="1" b="2"/>', /appears twice/],
    ['<a b="1"c="2"/>', /expected whitespace/],
    ['<a b="<"/>', /not allowed in an attribute value/],
    ['<a>1 & 2</a>', /must start a reference/],
    ['<a>&nbsp;</a>', /not defined/],
    ['<a>&#0;</a>', /legal XML character/],
    ['<a><!-- a -- b --></a>', /not allowed inside a comment/],
    ['<a>]]></a>', /not allowed in text/],
    ['<1a/>', /expected an element name/],
    [' <?xml version="1.0"?><a/>', /very start/],
    ['<?xml version="1.0" foo="bar"?><a/>', /declaration is malformed/],
    ['<a>\u0001</a>', /not allowed in XML/],
    ['', /no root element/],
    ['<a></a', /expected >/],
  ];
  for (const [input, pattern] of invalid) {
    const result = await call('xml-validator', { input });
    assert.match(result.text, /^invalid: line \d+, column \d+: /, input);
    assert.match(result.text, pattern, input);
  }
  assert.deepEqual(await data('xml-validator', { input: '<a>\n  <b>\n</a>' }), { valid: false, error: '</a> does not match the open <b>', line: 3, column: 1 });
  await assert.rejects(call('xml-validator', { input: '<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>' }), /internal subset/);
});

// ------------------------------------------------------------------- SQL

test('csv-to-sql and json-to-sql quote per dialect', async () => {
  const csv = "id,name,zip,note\n1,O'Brien,01234,\n2,a\\b,-3.50,x";
  assert.equal(await text('csv-to-sql', { input: csv, table: 'users' }),
    'INSERT INTO "users" ("id", "name", "zip", "note") VALUES (1, \'O\'\'Brien\', \'01234\', NULL);\n' +
    'INSERT INTO "users" ("id", "name", "zip", "note") VALUES (2, \'a\\b\', -3.50, \'x\');');
  assert.equal(await text('csv-to-sql', { input: csv, table: 'app.users', dialect: 'mysql', rowsPerStatement: 500, emptyAsNull: false, detectNumbers: false }),
    'INSERT INTO `app`.`users` (`id`, `name`, `zip`, `note`) VALUES\n' +
    "  ('1', 'O''Brien', '01234', ''),\n" +
    "  ('2', 'a\\\\b', '-3.50', 'x');");
  assert.equal(await text('csv-to-sql', { input: 'a]b\né', table: 't', dialect: 'sqlserver' }), "INSERT INTO [t] ([a]]b]) VALUES (N'é');");
  assert.equal(await text('csv-to-sql', { input: 'a\n1', table: 't', quoteIdentifiers: false }), 'INSERT INTO t (a) VALUES (1);');
  await assert.rejects(call('csv-to-sql', { input: 'my col\n1', table: 't', quoteIdentifiers: false }), ToolError);
  await assert.rejects(call('csv-to-sql', { input: 'a,b', table: 't' }), /no data rows/);
  await assert.rejects(call('csv-to-sql', { input: 'a,a\n1,2', table: 't' }), /more than once/);

  const json = '[{"id":1,"name":"Ada","admin":true,"tags":["x"]},{"id":2.5,"name":null,"extra":"1"}]';
  assert.equal(await text('json-to-sql', { input: json, table: 'people' }),
    'INSERT INTO "people" ("id", "name", "admin", "tags", "extra") VALUES (1, \'Ada\', TRUE, \'["x"]\', NULL);\n' +
    'INSERT INTO "people" ("id", "name", "admin", "tags", "extra") VALUES (2.5, NULL, NULL, NULL, \'1\');');
  assert.equal(await text('json-to-sql', { input: '{"ok":false}', table: 't', dialect: 'sqlserver' }), 'INSERT INTO [t] ([ok]) VALUES (0);');
  await assert.rejects(call('json-to-sql', { input: '[1,2]', table: 't' }), ToolError);
  assert.ok(!('delimiter' in getTool('json-to-sql')!.params));
});

test('sql-in-clause', async () => {
  assert.equal(await text('sql-in-clause', { input: '3\n 1 \n\n3\n2' }), 'IN (3, 1, 2)');
  assert.equal(await text('sql-in-clause', { input: "a\nO'Neil\n7", column: 'u.name' }), "u.name IN ('a', 'O''Neil', '7')");
  assert.equal(await text('sql-in-clause', { input: '1\n1', type: 'text', unique: false, negate: true }), "NOT IN ('1', '1')");
  assert.equal(await text('sql-in-clause', { input: 'a\\b', dialect: 'mysql' }), "IN ('a\\\\b')");
  await assert.rejects(call('sql-in-clause', { input: '1\nx', type: 'number' }), ToolError);
  await assert.rejects(call('sql-in-clause', { input: ' \n' }), ToolError);
});

// ------------------------------------------------------------- Mock data

test('mock-data-generator respects its field spec', async () => {
  const fields = 'id:id(100); uid:uuid; name:full-name; mail:email; n:int(-2,2); f:float(1,2,3); ok:boolean; d:date(2024-02-28,2024-03-01); t:datetime(2024-01-01,2024-01-01); w:word; s:sentence; c:enum(red, green)';
  const result = await call('mock-data-generator', { fields, count: 200 });
  const records = JSON.parse(result.text) as Record<string, any>[];
  assert.equal(records.length, 200);
  const days = new Set<string>();
  records.forEach((record, i) => {
    assert.equal(record.id, 100 + i);
    assert.match(record.uid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.match(record.name, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
    assert.match(record.mail, /^[a-z]+\.[a-z]+\d{1,3}@example\.(com|org|net)$/);
    assert.ok(Number.isInteger(record.n) && record.n >= -2 && record.n <= 2);
    assert.ok(record.f >= 1 && record.f <= 2 && Number(record.f.toFixed(3)) === record.f);
    assert.equal(typeof record.ok, 'boolean');
    days.add(record.d);
    assert.match(record.t, /^2024-01-01T\d\d:\d\d:\d\dZ$/);
    assert.match(record.w, /^[a-z]+$/);
    assert.match(record.s, /^[A-Z][a-z]*( [a-z]+){5,11}\.$/);
    assert.ok(['red', 'green'].includes(record.c));
  });
  for (const day of days) assert.ok(['2024-02-28', '2024-02-29', '2024-03-01'].includes(day), day);

  const csv = (await text('mock-data-generator', { format: 'csv', count: 3 })).split('\n');
  assert.equal(csv.length, 4);
  assert.equal(csv[0], 'id,name,email');
  assert.match(csv[3]!, /^3,[A-Za-z]+ [A-Za-z]+,[a-z.0-9]+@example\.(com|org|net)$/);

  await assert.rejects(call('mock-data-generator', { count: 0 }), ToolError);
  await assert.rejects(call('mock-data-generator', { fields: 'a:nope' }), /unknown type/);
  await assert.rejects(call('mock-data-generator', { fields: 'a:int(5,1)' }), ToolError);
  await assert.rejects(call('mock-data-generator', { fields: 'a:date(2024-02-30)' }), /real date/);
  await assert.rejects(call('mock-data-generator', { fields: 'a:id;a:id' }), /twice/);
  await assert.rejects(call('mock-data-generator', { fields: 'no type' }), ToolError);
});

// ------------------------------------------------------------ Statistics

test('statistics-calculator known answers', async () => {
  assert.deepEqual(await data('statistics-calculator', { input: '2, 4, 4, 4, 5, 5, 7, 9' }), {
    count: 8, sum: 40, mean: 5, median: 4.5, mode: [4], min: 2, max: 9, range: 7, q1: 4, q3: 5.5, iqr: 1.5, lowerFence: 1.75, upperFence: 7.75, outliers: [9],
    populationVariance: 4, populationStdDev: 2, sampleVariance: 4.57142857143, sampleStdDev: 2.1380899353,
  });
  const noisy = await data('statistics-calculator', { input: '0.1\n0.2\n0.3' });
  assert.deepEqual([noisy.sum, noisy.mean, noisy.median, noisy.mode], [0.6, 0.2, 0.2, []]);
  const single = await data('statistics-calculator', { input: '7' });
  assert.deepEqual([single.populationStdDev, single.sampleStdDev, single.q1], [0, null, 7]);
  assert.deepEqual((await data('statistics-calculator', { input: '1 1 2 2 3' })).mode, [1, 2]);
  await assert.rejects(call('statistics-calculator', { input: '1, two, 3' }), /"two" is not a number/);
  await assert.rejects(call('statistics-calculator', { input: ' , ' }), ToolError);
});

test('percentile-calculator methods', async () => {
  const input = '15 20 35 40 50';
  assert.equal(await text('percentile-calculator', { input, percentile: 40 }), '29');
  assert.equal(await text('percentile-calculator', { input, percentile: 40, method: 'exclusive' }), '26');
  assert.equal(await text('percentile-calculator', { input, percentile: 40, method: 'nearest-rank' }), '20');
  assert.equal(await text('percentile-calculator', { input, percentile: 0 }), '15');
  assert.equal(await text('percentile-calculator', { input, percentile: 100 }), '50');
  assert.equal(await text('percentile-calculator', { input, percentile: 100, method: 'nearest-rank' }), '50');
  assert.equal(await text('percentile-calculator', { input, percentile: 0, method: 'nearest-rank' }), '15');
  assert.equal(await text('percentile-calculator', { input: '1 2 3 4', percentile: 50, method: 'exclusive' }), '2.5');
  await assert.rejects(call('percentile-calculator', { input, percentile: 5, method: 'exclusive' }), /inclusive method/);
  await assert.rejects(call('percentile-calculator', { input, percentile: 101 }), ToolError);
});

// ------------------------------------------------------- JSON to other languages

test('json-to-* name fields for each language and keep the JSON key reachable', async () => {
  const input = '{"user_id":1,"first name":"Ada","class":"x","type":"t","html_url":null}';
  const go = await text('json-to-go', { input });
  assert.match(go, /\tUserID +int +`json:"user_id"`/);
  assert.match(go, /\tFirstName +string +`json:"first name"`/);
  assert.match(go, /\tHTMLURL +any +`json:"html_url"`/);
  const rust = await text('json-to-rust', { input });
  assert.match(rust, /#\[serde\(rename = "first name"\)\]\n {4}pub first_name: String,/);
  assert.match(rust, /#\[serde\(rename = "type"\)\]\n {4}pub type_: String,/);
  assert.match(await text('json-to-python', { input }), /class_: str {2}# JSON key "class"/);
  assert.match(await text('json-to-pydantic', { input }), /first_name: str = Field\(alias="first name"\)/);
  assert.match(await text('json-to-java', { input }), /@JsonProperty\("class"\) String class_/);
  assert.match(await text('json-to-kotlin', { input }), /@SerialName\("first name"\)\n {4}val firstName: String,/);
  assert.match(await text('json-to-csharp', { input }), /\[JsonPropertyName\("first name"\)\]\n {4}public string FirstName \{ get; set; \}/);
  assert.match(await text('json-to-swift', { input }), /case firstName = "first name"/);
  assert.match(await text('json-to-dart', { input }), /firstName: json\['first name'\] as String,/);
  assert.match(await text('json-to-zod', { input }), /"first name": z\.string\(\),/);
  assert.match(await text('json-to-php', { input }), /firstName: \$data\['first name'\],/);
});

test('json-to-* type names never clash, and nested arrays and nulls are typed', async () => {
  const input = '{"a":{"x":1},"b":[{"a":{"y":2}}],"grid":[[1.5,2]],"maybe":[1,null]}';
  assert.deepEqual((await data('json-to-go', { input })).types, ['Root', 'A', 'BItem', 'A2']);
  const go = await text('json-to-go', { input });
  assert.match(go, /Grid +\[\]\[\]float64/);
  assert.match(go, /Maybe +\[\]\*int/);
  assert.match(await text('json-to-rust', { input }), /pub maybe: Vec<Option<i64>>,/);
  // A type name the output itself uses gets a number rather than shadowing it.
  assert.match(await text('json-to-swift', { input: '{"string":{"a":1}}' }), /let string: String2/);
  await assert.rejects(call('json-to-kotlin', { input: '{}', rootName: 'List' }), /clashes/);
  await assert.rejects(call('json-to-go', { input: '{' }), ToolError);
});

// Each of these failed to compile, or failed to read the sample back, with the real toolchain
// (Kotlin 2.4 + kotlinx.serialization 1.13, .NET 8 System.Text.Json, Pydantic 2.14).
test('json-to-* read 1.0 and 1e3 as floating point, since an integer type rejects them', async () => {
  const input = '{"a":1.0,"b":1e3,"c":1,"d":[2,2.0]}';
  assert.match(await text('json-to-kotlin', { input }), /val a: Double,\n {4}val b: Double,\n {4}val c: Long,\n {4}val d: List<Double>,/);
  assert.match(await text('json-to-csharp', { input }), /public double A \{ get; set; \}[^]*public double B[^]*public long C/);
  assert.match(await text('json-to-pydantic', { input }), /a: float\n {4}b: float\n {4}c: int/);
  assert.match(await text('json-to-go', { input }), /A float64/);
  // JSON Schema keeps 1.0 an integer, as the spec says.
  assert.match(await text('json-schema', { input: '{"a":1.0}' }), /"type": "integer"/);
});

test('json-to-kotlin escapes a dollar sign in a serial name', async () => {
  assert.match(await text('json-to-kotlin', { input: '{"$ref":"x","a$b":1}' }), /@SerialName\("\\\$ref"\)\n {4}val ref: String,\n {4}@SerialName\("a\\\$b"\)/);
});

test('json-to-csharp compiles cleanly under #nullable enable and leaves missing keys out on the way back', async () => {
  const out = await text('json-to-csharp', { input: '{"rows":[{"id":1,"name":"a","toString":"t","jsonIgnore":{"x":1}},{"id":2}]}' });
  assert.match(out, /^#nullable enable\n/);
  assert.match(out, /public List<RowsItem> Rows \{ get; set; \} = default!;/);
  assert.match(out, /public long Id \{ get; set; \}\n/);
  assert.match(out, /\[JsonPropertyName\("name"\)\]\n {4}\[JsonIgnore\(Condition = JsonIgnoreCondition\.WhenWritingNull\)\]\n {4}public string\? Name \{ get; set; \}\n/);
  assert.match(out, /public string\? ToStringValue/);
  assert.match(out, /public JsonIgnore2\? JsonIgnore/);
});

test('json-to-pydantic renames fields that would break or shadow the model', async () => {
  const out = await text('json-to-pydantic', { input: '{"rows":[{"Field":1,"float":1.5,"Address":{"k":1},"model_dump":2,"model_name":"m","none":{"z":1}},{}]}' });
  assert.match(out, /from pydantic import BaseModel, ConfigDict, Field\n/);
  assert.match(out, /Field_: Optional\[int\] = Field\(default=None, alias="Field"\)/);
  assert.match(out, /float_: Optional\[float\] = Field\(default=None, alias="float"\)/);
  assert.match(out, /Address_: Optional\[Address\] = Field\(default=None, alias="Address"\)/);
  assert.match(out, /model_dump_: Optional\[int\] = Field\(default=None, alias="model_dump"\)/);
  assert.match(out, / {4}model_config = ConfigDict\(populate_by_name=True, protected_namespaces=\(\)\)\n\n {4}Field_/);
  assert.match(out, /model_name: Optional\[str\] = None/);
  assert.match(out, /class None2\(BaseModel\)/);
});

test('json-to-pydantic models can be built by field name and say how to dump the original JSON', async () => {
  const out = await text('json-to-pydantic', { input: '{"first name":"Ada","rows":[{"model_x":1,"a b":2}],"plain":{"x":1}}' });
  assert.match(out, /^# Dump with model_dump\(by_alias=True, exclude_unset=True\) to reproduce the original JSON\.\nfrom __future__ import annotations\n/);
  assert.match(out, /class RowsItem\(BaseModel\):\n {4}model_config = ConfigDict\(populate_by_name=True, protected_namespaces=\(\)\)\n\n/);
  assert.match(out, /class Root\(BaseModel\):\n {4}model_config = ConfigDict\(populate_by_name=True\)\n\n/);
  // No alias, nothing to configure.
  assert.match(out, /class Plain\(BaseModel\):\n {4}x: int\n/);
});

test('json-to-python dataclasses read and write the JSON keys, and never rebind a name the annotations use', async () => {
  const out = await text('json-to-python', { input: '{"float":1.5,"Address":{"k":1},"to_dict":2,"tags":[{"n":1},{}],"maybe":null}' });
  assert.match(out, /float_: float {2}# JSON key "float"/);
  assert.match(out, /Address_: Address {2}# JSON key "Address"/);
  assert.match(out, /to_dict_: int {2}# JSON key "to_dict"/);
  assert.match(out, /float_=data\["float"\],\n {12}Address_=Address\.from_dict\(data\["Address"\]\),/);
  assert.match(out, /tags=\[TagsItem\.from_dict\(v\) for v in data\["tags"\]\],/);
  assert.match(out, /"Address": self\.Address_\.to_dict\(\),/);
  // An optional key is read with .get and written only when set.
  assert.match(out, /n=data\.get\("n"\),/);
  assert.match(out, /if self\.n is not None:\n {12}data\["n"\] = self\.n\n/);
  const root = await text('json-to-python', { input: '[{"a":1},null]' });
  assert.match(root, /def root_from_dict\(data: Any\) -> Root:\n {4}return \[None if v is None else RootItem\.from_dict\(v\) for v in data\]/);
  assert.match(root, /def root_to_dict\(value: Root\) -> Any:\n {4}return \[None if v is None else v\.to_dict\(\) for v in value\]/);
});

test('number literals: the tokenizer fallback finds what the reviver source finds', async () => {
  const { numberLiterals, parseWithLiterals, NumberLiteral, observe, empty } = await import('../src/engines/data/json-infer.ts');
  const input = '{"a":1.0,"s":"1.5 [ ] { } , \\" 2e3","b":[1,2.50,{"c":-3E+2,"d\\"]":7}],"a":4,"__proto__":12345678901234567890,"e":[[],[0.0]]}';
  const literals = numberLiterals(input);
  assert.equal(literals.get('["a"]'), '4');
  assert.equal(literals.get('["b",1]'), '2.50');
  assert.equal(literals.get('["b",2,"c"]'), '-3E+2');
  assert.equal(literals.get('["b",2,"d\\"]"]'), '7');
  assert.equal(literals.get('["__proto__"]'), '12345678901234567890');
  assert.equal(literals.get('["e",1,0]'), '0.0');
  assert.equal(literals.size, 7);
  const viaSource = parseWithLiterals(input, { useSource: true });
  const viaScan = parseWithLiterals(input, { useSource: false });
  assert.deepEqual(viaScan, viaSource);
  const shapes = [viaSource, viaScan].map((value) => { const shape = empty(); observe(shape, value); return shape; });
  assert.deepEqual(shapes[0], shapes[1]);
  assert.ok((viaScan as { b: unknown[] }).b[1] instanceof NumberLiteral);
  assert.equal(Object.getPrototypeOf(viaScan), Object.prototype);
  assert.equal(((viaScan as Record<string, InstanceType<typeof NumberLiteral>>)['__proto__'])!.source, '12345678901234567890');
});

test('json-to-* accept numbers a double cannot hold, and type integers beyond 64 bits', async () => {
  const input = '{"id":12345678901234567890,"max":9223372036854775807,"min":-9223372036854775808,"ids":[1,-9223372036854775809],"pi":3.14159265358979323846264338327950288}';
  assert.match(await text('json-to-go', { input }), /^package main\n\nimport "math\/big"\n[^]*ID +\*big\.Int +`json:"id"`\n\tMax +int +[^]*Min +int +[^]*Ids +\[\]\*big\.Int +[^]*Pi +float64/);
  const rust = await text('json-to-rust', { input });
  assert.match(rust, /pub id: i128,\n {4}pub max: i64,\n {4}pub min: i64,\n {4}pub ids: Vec<i128>,\n {4}pub pi: f64,/);
  assert.doesNotMatch(rust, /arbitrary_precision/);
  assert.match(await text('json-to-rust', { input: '{"u":200000000000000000000000000000000000000}' }), /pub u: u128,/);
  assert.match(await text('json-to-rust', { input: '{"h":1234567890123456789012345678901234567890123}' }), /^\/\/ serde_json::Number keeps integers beyond 128 bits exactly only with serde_json's "arbitrary_precision" feature\.\n[^]*pub h: serde_json::Number,/);
  assert.match(await text('json-to-java', { input }), /import java\.math\.BigInteger;[^]*BigInteger id,\n {4}long max,\n {4}long min,\n {4}List<BigInteger> ids,/);
  const kotlin = await text('json-to-kotlin', { input });
  assert.match(kotlin, /^@file:UseSerializers\(BigIntegerSerializer::class\)\n/);
  assert.match(kotlin, /val id: BigInteger,\n {4}val max: Long,\n {4}val min: Long,\n {4}val ids: List<BigInteger>,/);
  assert.match(kotlin, /object BigIntegerSerializer : kotlinx\.serialization\.KSerializer<BigInteger>/);
  // A typealias cannot carry the serializer, so a big-integer root gets one spelled out.
  assert.match(await text('json-to-kotlin', { input: '[1,123456789012345678901234567890,null]' }), /val RootSerializer: kotlinx\.serialization\.KSerializer<Root> = kotlinx\.serialization\.builtins\.ListSerializer\(BigIntegerSerializer\.nullable\)/);
  const csharp = await text('json-to-csharp', { input });
  assert.match(csharp, /using System\.Numerics;/);
  assert.match(csharp, /\[JsonPropertyName\("id"\)\]\n {4}\[JsonConverter\(typeof\(BigIntegerConverter\)\)\]\n {4}public BigInteger Id \{ get; set; \}\n/);
  assert.match(csharp, /public List<BigInteger> Ids \{ get; set; \} = default!;/);
  assert.match(csharp, /\/\/ A BigInteger in a list or at the root also needs new JsonSerializerOptions/);
  assert.doesNotMatch(await text('json-to-csharp', { input: '{"id":12345678901234567890}' }), /also needs/);
  assert.match(await text('json-to-python', { input }), /id: int\n {4}max: int/);
  assert.match(await text('json-to-pydantic', { input }), /ids: list\[int\]/);
  assert.doesNotMatch(await text('json-to-pydantic', { input }), /Note/);
  assert.match(await text('json-to-swift', { input }), /^\/\/ Integers beyond 64 bits in "id", "ids" are kept exact as JSONBigInt: decode with JSONBigInt\.decode\(Root\.self, from: data\) and encode with JSONBigInt\.encode\(value\)\.\n/);
  assert.match(await text('json-to-dart', { input }), /^\/\/ Integers beyond 64 bits in "id", "ids" are kept exact as BigInt: decode with jsonDecodeExact\(text\) and encode with jsonEncodeExact\(value\)\.\n/);
  assert.match(await text('json-to-zod', { input: '[12345678901234567890]' }), /^\/\/ Integers beyond Number\.MAX_SAFE_INTEGER in the root are read exactly as bigint: parse with parseJson\(text\) before validating, and write with stringifyJson\(value\)\.\n/);
  assert.match(await text('json-to-php', { input }), /^<\?php\n\ndeclare\(strict_types=1\);\n\n\/\/ Integers beyond 64 bits in "id", "ids" are kept exact as numeric strings: decode with JsonBigInt::decode\(\$json\) and encode with JsonBigInt::encode\(\$value\)\.\n/);
  // A fraction anywhere makes it a float, however large the integers.
  assert.match(await text('json-to-kotlin', { input: '{"x":[12345678901234567890,1.5]}' }), /val x: List<Double>,/);
  await assert.rejects(call('json-to-kotlin', { input: '{"a":' }), /Invalid JSON/);
});

test('a JSON syntax error is described in the same words in every JavaScript engine', async () => {
  const { describeJsonError } = await import('../src/engines/data/json-tools.ts');
  assert.equal(describeJsonError('{id:2}'), 'expected a property name in double quotes at line 1, column 2, found "i"');
  assert.equal(describeJsonError('[1,\n 2,]'), 'expected a value at line 2, column 4, found "]"');
  assert.equal(describeJsonError('{"a":'), 'unexpected end of input; expected a value');
  assert.equal(describeJsonError('{"a":1} x'), 'expected the end of the input at line 1, column 9, found "x"');
  assert.equal(describeJsonError('"tab\there"'), 'expected a printable character or an escape such as \\n at line 1, column 5, found "\\t"');
  assert.equal(describeJsonError('01'), 'expected the end of the input at line 1, column 2, found "1"');
  // Anything JSON.parse accepts has no error.
  for (const good of ['0', '-1.5e+3', ' {"a":[true,false,null,"\\u00e9\\n"]} ', '[]', '{}']) assert.equal(describeJsonError(good), null, good);
  await assert.rejects(call('jsonl-to-json', { input: '{"id":1}\n{id:2}\n' }), { message: 'Line 2: Invalid JSON: expected a property name in double quotes at line 1, column 2, found "i"' });
});

test('every tool that reads JSON says why it is not JSON in those words, not the engine\'s', async () => {
  // Each of these used to pass JSON.parse's own message on, which V8, SpiderMonkey and JavaScriptCore word differently.
  const bad = '{"a": 1,}';
  const why = 'expected a property name in double quotes at line 1, column 9, found "}"';
  const refusals: [id: string, args: Record<string, unknown>, message: string][] = [
    ['json-to-csv', { input: bad }, `Invalid JSON: ${why}`],
    ['json-to-typescript', { input: bad }, `Invalid JSON: ${why}`],
    ['json-schema', { input: bad }, `Invalid JSON: ${why}`],
    ['json-to-go', { input: bad }, `Invalid JSON: ${why}`],
    ['json-to-markdown-table', { input: bad }, `Invalid JSON: ${why}`],
    ['json-to-excel', { input: bad }, `Invalid JSON: ${why}`],
    ['csp-builder', { input: bad, mode: 'build' }, `input is not valid JSON: ${why}`],
    ['pem-jwk-converter', { input: bad }, `The input looks like JSON but does not parse: ${why}`],
    ['design-tokens-converter', { input: bad }, `The input is not valid JSON: ${why}`],
    ['jq-filter', { input: '{}', filter: '.', variables: bad }, `variables must be a JSON object such as {"min": 3}: ${why}`],
    ['jwt-generator', { input: bad, secret: 'x' }, `input is not valid JSON: ${why}`],
    ['jwt-generator', { input: '{}', header: bad, secret: 'x' }, `header is not valid JSON: ${why}`],
    ['wkt-to-geojson', { input: bad }, `The GeoJSON is not valid JSON: ${why}`],
    ['har-viewer', { input: bad }, `The input is not JSON: ${why}`],
  ];
  for (const [id, args, message] of refusals) await assert.rejects(call(id, args), (error: unknown) => error instanceof ToolError && error.message === message, id);
  // A long number in the text does not move where json-to-excel says the mistake is.
  await assert.rejects(call('json-to-excel', { input: '[{"id": 12345678901234567890, "n": }]' }), { message: 'Invalid JSON: expected a value at line 1, column 36, found "}"' });
  for (const id of ['invoice-generator', 'payslip-generator']) {
    await assert.rejects(call(id, { input: bad }), (error: unknown) => error instanceof ToolError && error.message.startsWith(`"${id === 'payslip-generator' ? 'earnings' : 'input'}" is not valid JSON (${why}); write `), id);
  }
  assert.equal(await text('geojson-validator', { input: bad }), `invalid: not JSON (${why})`);
});

test('json-to-swift, -dart, -zod and -php keep integers beyond 64 bits exact', async () => {
  const input = '{"id":12345678901234567890,"n":1,"ids":[1,-9223372036854775809,null],"rows":[{"big":[[18446744073709551616]],"x":[1.5,12345678901234567890]},{}],"weird\\"key":123456789012345678901234567890}';
  // Swift: the decoder quotes only the integers at the paths the sample had big ones at, so other numbers stay numbers.
  const swift = await text('json-to-swift', { input });
  assert.match(swift, /^\/\/ [^\n]+\n\nimport Foundation\n\nstruct Root: Codable \{\n {4}let id: JSONBigInt\n {4}let n: Int\n {4}let ids: \[JSONBigInt\?\]\n/);
  assert.match(swift, /let big: \[\[JSONBigInt\]\]\?\n {4}let x: \[Double\]\?/);
  assert.match(swift, /static let paths: \[\[String\?\]\] = \[\n {8}\["id"\],\n {8}\["ids", nil\],\n {8}\["rows", nil, "big", nil, nil\],\n {8}\["weird\\"key"\],\n {4}\]/);
  assert.match(swift, /private static func quoteIntegers\(in data: Data, mark: String\) -> Data/);
  assert.match(await text('json-to-swift', { input: '123456789012345678901234567890' }), /typealias Root = JSONBigInt\n[^]*static let paths: \[\[String\?\]\] = \[\n {8}\[\],\n {4}\]/);
  // Dart: BigInt fields, read through a helper that also takes a small int; a big integer among fractions becomes a double.
  const dart = await text('json-to-dart', { input });
  assert.match(dart, /^\/\/ [^\n]+\n\nimport 'dart:convert';\nimport 'dart:math';\n\nclass Root \{\n {2}final BigInt id;\n {2}final int n;\n {2}final List<BigInt\?> ids;/);
  assert.match(dart, /id: _bigIntFromJson\(json\['id'\]\),/);
  assert.match(dart, /ids: \(json\['ids'\] as List<dynamic>\)\.map\(\(v\) => v == null \? null : _bigIntFromJson\(v\)\)\.toList\(\),/);
  assert.match(dart, /x: json\['x'\] == null \? null : \(json\['x'\] as List<dynamic>\)\.map\(\(v\) => _doubleFromJson\(v\)\)\.toList\(\),/);
  assert.match(dart, /\ndynamic jsonDecodeExact\(String source\) \{[^]*\nString jsonEncodeExact\(Object\? value, \{String\? indent\}\) \{[^]*\nBigInt _bigIntFromJson\(Object\? value\)[^]*\ndouble _doubleFromJson\(Object\? value\)/);
  assert.doesNotMatch(await text('json-to-dart', { input: '{"id":12345678901234567890}' }), /_doubleFromJson/);
  // Zod: one shared schema that yields bigint; parseJson and stringifyJson come first.
  const zod = await text('json-to-zod', { input });
  assert.match(zod, /^\/\/ [^\n]+\n\nimport \{ z \} from 'zod';\n\n\/\*\* JSON\.parse, except[^]*export function parseJson\(text: string\): unknown \{[^]*export function stringifyJson\(value: unknown, space\?: string \| number\): string \{[^]*export const JsonBigInt = z\.union\(\[z\.bigint\(\), z\.number\(\)\.int\(\)\.transform\(\(value\) => BigInt\(value\)\)\]\);\n\nexport const RowsItem/);
  assert.match(zod, /big: z\.array\(z\.array\(JsonBigInt\)\)\.optional\(\),\n {2}x: z\.array\(z\.union\(\[z\.number\(\), z\.bigint\(\)\.transform\(Number\)\]\)\)\.optional\(\),/);
  assert.match(zod, /id: JsonBigInt,\n {2}n: z\.number\(\)\.int\(\),\n {2}ids: z\.array\(JsonBigInt\.nullable\(\)\),/);
  assert.match(await text('json-to-zod', { input: '{"v":[1,"a",12345678901234567890]}' }), /v: z\.array\(z\.union\(\[z\.string\(\), JsonBigInt\]\)\),/);
  // PHP: numeric strings, converted on the way in and wrapped on the way out.
  const php = await text('json-to-php', { input });
  assert.match(php, /final class Root implements \\JsonSerializable\n\{\n {4}\/\*\*\n {5}\* @param numeric-string \$id\n {5}\* @param list<numeric-string\|null> \$ids\n/);
  assert.match(php, /public string \$id,\n {8}public int \$n,\n {8}public array \$ids,/);
  assert.match(php, /id: JsonBigInt::read\(\$data\['id'\]\),\n {12}n: \$data\['n'\],\n {12}ids: array_map\(JsonBigInt::read\(\.\.\.\), \$data\['ids'\]\),/);
  assert.match(php, /big: isset\(\$data\['big'\]\) \? array_map\(static fn \(array \$v\): array => array_map\(JsonBigInt::read\(\.\.\.\), \$v\), \$data\['big'\]\) : null,\n {12}x: isset\(\$data\['x'\]\) \? array_map\(JsonBigInt::toFloat\(\.\.\.\), \$data\['x'\]\) : null,/);
  assert.match(php, /\$data = \[\n {12}'id' => JsonBigInt::write\(\$this->id\),\n {12}'n' => \$this->n,\n {12}'ids' => array_map\(JsonBigInt::write\(\.\.\.\), \$this->ids\),\n {12}'rows' => \$this->rows,\n {12}'weird"key' => JsonBigInt::write\(\$this->weirdKey\),\n {8}\];\n {8}return \(object\) \$data;/);
  assert.match(php, /\$data = \[\];\n {8}if \(\$this->big !== null\) \{\n {12}\$data\['big'\] = array_map\(static fn \(array \$v\): array => array_map\(JsonBigInt::write\(\.\.\.\), \$v\), \$this->big\);\n {8}\}/);
  assert.match(php, /public function toJson\(int \$flags = 0\): string\n {4}\{\n {8}return JsonBigInt::encode\(\$this, \$flags\);/);
  assert.match(php, /final class JsonBigInt implements \\JsonSerializable[^]*JSON_BIGINT_AS_STRING[^]*public static function toFloat/);
  assert.doesNotMatch(await text('json-to-php', { input: '{"id":12345678901234567890}' }), /toFloat/);
  // The helper's name is taken only when the output has it.
  assert.match(await text('json-to-swift', { input: '{"JSONBigInt":{"a":12345678901234567890}}' }), /let jsonBigInt: JsonBigInt2\n[^]*struct JsonBigInt2: Codable \{\n {4}let a: JSONBigInt\n/);
  assert.match(await text('json-to-swift', { input: '{"JSONBigInt":{"a":1}}' }), /let jsonBigInt: JsonBigInt\n/);
  await assert.rejects(call('json-to-php', { input: '{"a":12345678901234567890}', rootName: 'JsonBigInt' }), /clashes with JsonBigInt/);
  assert.match(await text('json-to-php', { input: '{"a":1}', rootName: 'JsonBigInt' }), /final class JsonBigInt\n/);
  // Normal-size integers, and big integers only among fractions, change nothing.
  for (const language of ['swift', 'dart', 'php']) {
    assert.doesNotMatch(await text(`json-to-${language}`, { input: '{"max":9223372036854775807,"min":-9223372036854775808,"x":[12345678901234567890,1.5]}' }), /BigInt|bigint|beyond 64 bits/);
  }
});

test('json-to-zod and json-to-typescript take integers beyond Number.MAX_SAFE_INTEGER as bigint', async () => {
  // JavaScript numbers are doubles: 2^53+1, 2^63-1 and -2^63 need bigint even though they fit in 64 bits.
  const input = '{"a":9007199254740993,"b":9223372036854775807,"c":-9223372036854775808,"safe":9007199254740991,"mixed":[1,9007199254740993],"x":[1.5,9007199254740993]}';
  const zod = await text('json-to-zod', { input });
  assert.match(zod, /^\/\/ Integers beyond Number\.MAX_SAFE_INTEGER in "a", "b", "c", "mixed" are read exactly as bigint/);
  assert.match(zod, /a: JsonBigInt,\n {2}b: JsonBigInt,\n {2}c: JsonBigInt,\n {2}safe: z\.number\(\)\.int\(\),\n {2}mixed: z\.array\(JsonBigInt\),\n {2}x: z\.array\(z\.union\(\[z\.number\(\), z\.bigint\(\)\.transform\(Number\)\]\)\),/);
  const ts = await text('json-to-typescript', { input });
  assert.match(ts, /^\/\/ Integers beyond Number\.MAX_SAFE_INTEGER in "a", "b", "c", "mixed", "x" are typed bigint/);
  assert.match(ts, /a: bigint;\n {2}b: bigint;\n {2}c: bigint;\n {2}safe: number;\n {2}mixed: \(number \| bigint\)\[\];\n {2}x: \(number \| bigint\)\[\];/);
  // The reviver and replacer the note gives read and write every digit.
  const reviver = new Function(`return ${/JSON\.parse\(text, (.*)\)\n/.exec(ts)![1]}`)();
  const parsed = JSON.parse(input, reviver);
  assert.equal(parsed.b, 9223372036854775807n);
  assert.equal(parsed.c, -9223372036854775808n);
  assert.equal(parsed.safe, 9007199254740991);
  assert.equal(JSON.stringify(parsed, (_key, item) => (typeof item === 'bigint' ? (JSON as unknown as { rawJSON(text: string): unknown }).rawJSON(item.toString()) : item)), input);
  // Safe integers, 1.0 and fractions print as before; json-schema keeps "integer" and now takes the big ones too.
  assert.equal(await text('json-to-typescript', { input: '{"a":1.0,"b":9007199254740991,"c":-0.5}' }), 'export interface Root {\n  a: number;\n  b: number;\n  c: number;\n}');
  assert.match(await text('json-to-zod', { input: '{"a":9007199254740991,"b":-9007199254740991}' }), /^import \{ z \} from 'zod';\n\nexport const Root = z\.object\(\{\n {2}a: z\.number\(\)\.int\(\),\n {2}b: z\.number\(\)\.int\(\),\n\}\);/);
  assert.match(await text('json-schema', { input: '{"a":9007199254740993,"b":1.0}' }), /"a": \{\n {6}"type": "integer"\n {4}\},\n {4}"b": \{\n {6}"type": "integer"\n {4}\}/);
  await assert.rejects(call('json-to-typescript', { input: '{"a":0.12345678901234567890}' }), /cannot be represented exactly/);
});

test('json-to-kotlin and json-to-csharp keepNulls write optional fields back as null', async () => {
  const input = '{"rows":[{"a":null,"b":1},{"b":2}]}';
  assert.match(await text('json-to-kotlin', { input }), /val a: JsonElement\? = null,/);
  const kotlin = await text('json-to-kotlin', { input, keepNulls: true });
  assert.match(kotlin, /^@file:OptIn\(ExperimentalSerializationApi::class\)\n\nimport kotlinx\.serialization\.EncodeDefault\nimport kotlinx\.serialization\.ExperimentalSerializationApi\n/);
  assert.match(kotlin, / {4}@EncodeDefault\n {4}val a: JsonElement\? = null,\n {4}val b: Long,/);
  assert.match(await text('json-to-csharp', { input }), /WhenWritingNull/);
  assert.doesNotMatch(await text('json-to-csharp', { input, keepNulls: true }), /JsonIgnore/);
  // The other languages do not offer the option.
  assert.ok(!('keepNulls' in getTool('json-to-go')!.params));
  assert.ok('keepNulls' in getTool('json-to-kotlin')!.params);
});

test('json-to-go exports every field and keeps optional values apart from zero values', async () => {
  const out = await text('json-to-go', { input: '{"名前":"n","rows":[{"n":0,"o":{"a":1},"t":["x"]},{}],"😀":1}' });
  assert.match(out, /^package main\n\n\/\/ Note: encoding\/json cannot match the key "😀" by tag, so that field falls back to the Go field name\.\n/);
  assert.match(out, /\tX名前 +string/);
  assert.match(out, /\tN \*int +`json:"n,omitempty"`\n\tO \*O +`json:"o,omitempty"`\n\tT \[\]string `json:"t,omitempty"`/);
});
