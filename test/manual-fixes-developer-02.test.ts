// Regression tests for the by-hand review of the developer tools (test/manual/batches/tools-developer-02.json):
// the notes shown on the page, which the probe cases cannot check.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args, await nodePlatform());
};

test('yaml-to-json says several documents became an array', async () => {
  const result = await call('yaml-to-json', { input: 'a: 1\n---\nb: 2\n' });
  assert.deepEqual(JSON.parse(result.text), [{ a: 1 }, { b: 2 }]);
  assert.equal(result.note, '2 YAML documents, written as a JSON array with one item per document.');
  assert.equal((await call('yaml-to-json', { input: 'a: 1\n' })).note, undefined);
});

test('yaml-formatter says anchors were written out', async () => {
  const result = await call('yaml-formatter', { input: 'base: &b {x: 1}\nuse:\n  <<: *b\n  z: 2\n' });
  assert.equal(result.text, 'base:\n  x: 1\nuse:\n  x: 1\n  z: 2');
  assert.match(result.note ?? '', /^Valid YAML: 1 document\. Anchors and aliases are written out in full/);
});

test('yaml-to-json keeps integer-like keys and long integers as written', async () => {
  const result = await call('yaml-to-json', { input: 'b: 1\n10: x\n2: 9007199254740993\n' });
  assert.equal(result.text, '{\n  "b": 1,\n  "10": "x",\n  "2": 9007199254740993\n}');
  assert.deepEqual(result.data, { 2: '9007199254740993', 10: 'x', b: 1 });
});

test('sql-in-clause says how a comma line was read', async () => {
  const split = await call('sql-in-clause', { input: '1,2,3' });
  assert.equal(split.text, 'IN (1, 2, 3)');
  assert.match(split.note ?? '', /^The one line was split at commas into 3 values/);
  const kept = await call('sql-in-clause', { input: 'a,b\nc' });
  assert.equal(kept.text, "IN ('a,b', 'c')");
  assert.match(kept.note ?? '', /^One value contains a comma/);
});

test('byte decoders read bytes that are not UTF-8 as Latin-1, with a note', async () => {
  const ascii = await call('ascii-converter', { input: '233', direction: 'decode' });
  assert.equal(ascii.text, 'é');
  assert.match(ascii.note ?? '', /not valid UTF-8.*é is 195 169/);
  const hex = await call('hex-decoder', { input: 'ff fe' });
  assert.equal(hex.text, '\u00ff\u00fe');
  assert.match(hex.note ?? '', /é is c3 a9/);
  assert.equal((await call('hex-decoder', { input: '4869' })).note, undefined);
});

test('base32-encoder shows a TOTP secret as hex, with a note', async () => {
  const result = await call('base32-encoder', { input: 'JBSWY3DPEHPK3PXP', direction: 'decode' });
  assert.equal(result.text, '48 65 6c 6c 6f 21 de ad be ef');
  assert.match(result.note ?? '', /TOTP/);
});

test('html-decode lists unknown names in the note', async () => {
  const result = await call('html-decode', { input: 'Caf&eacute; &bogus; &check;' });
  assert.equal(result.text, 'Café &bogus; ✓');
  assert.equal(result.note, 'Not decoded, as no HTML character reference has this name: &bogus;.');
});

test('unicode-inspector lays the characters out as a table with names', async () => {
  const lines = (await call('unicode-inspector', { input: 'a\u200b' })).text.split('\n');
  assert.match(lines[0]!, /^Code point +Category +UTF-8 +UTF-16 +HTML +Char +Name$/);
  assert.match(lines[2]!, /^U\+200B +Cf Format +e2 80 8b +200b +&#x200B; +ZERO WIDTH SPACE$/);
  // Columns line up: every row puts UTF-8 under its heading.
  const column = lines[0]!.indexOf('UTF-8');
  assert.equal(lines[1]!.slice(column, column + 3), '61 ');
  assert.equal(lines[2]!.slice(column, column + 8), 'e2 80 8b');
});
