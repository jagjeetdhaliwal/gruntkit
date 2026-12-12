import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertJsonDepth, jsonDepth, jsonTextDepth, stringifyJson } from '../src/engines/json-deep.ts';
import { locateJsonError } from '../src/engines/data/json-tools.ts';
import { maxOf, minOf } from '../src/engines/extremes.ts';
import { ToolError } from '../src/index.ts';

test('stringifyJson writes what JSON.stringify writes, at every indent', () => {
  const docs = [
    null, true, 0, -1.5e-7, 'a "quoted"\n  string', [], {}, [[]], { a: {} },
    { b: [1, { c: null, '': 'empty key', '10': 'ten', '9': 'nine', __proto__x: 1 }], a: 'x', 'é': [true, false, [[], {}]] },
    JSON.parse('{"__proto__": {"x": 1}, "z": [1, 2, 3]}'),
  ];
  for (const doc of docs) {
    for (const indent of [0, 1, 2, 4, 10]) assert.equal(stringifyJson(doc, indent), JSON.stringify(doc, null, indent));
  }
});

test('stringifyJson sorts keys as sorting into a new object did', () => {
  const doc = { b: 1, a: { d: [{ z: 1, y: 2 }], c: 2 }, '10': 0, '9': 0 };
  const sorted = (value: unknown): unknown => Array.isArray(value) ? value.map(sorted)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted((value as Record<string, unknown>)[key])])) : value;
  assert.equal(stringifyJson(doc, 2, true), JSON.stringify(sorted(doc), null, 2));
});

test('deep nesting is written, measured and refused without overflowing the stack', () => {
  const depth = 200_000;
  const text = '['.repeat(depth) + ']'.repeat(depth);
  const value = JSON.parse(text);
  assert.equal(stringifyJson(value), text);
  assert.equal(jsonDepth(value), depth);
  assert.equal(jsonTextDepth(text), depth);
  assert.equal(jsonTextDepth('{"a": "[[[[", "b": ["\\"[["]}'), 2);
  assert.throws(() => assertJsonDepth(value), (error: unknown) => error instanceof ToolError && /nested 200,000 levels deep; this tool handles at most 1,000/.test(error.message));
  assert.equal(locateJsonError(text), null);
  assert.equal(locateJsonError(text.slice(0, -1))?.message, 'unexpected end of input; expected "," or "]"');
});

test('locateJsonError gives the offset, line and column', () => {
  assert.deepEqual(locateJsonError('{"a":1,\n"b":}'), { message: 'expected a value at line 2, column 5, found "}"', position: 12, line: 2, column: 5 });
  assert.deepEqual(locateJsonError('{"a": [1, 2'), { message: 'unexpected end of input; expected "," or "]"', position: 11, line: 1, column: 12 });
  assert.equal(locateJsonError('{"a": [1, {"b": 2}], "c": "d"}'), null);
});

test('maxOf and minOf take any number of values', () => {
  const many = Array.from({ length: 500_000 }, (_, i) => (i * 7919) % 500_000);
  assert.equal(maxOf(many), 499_999);
  assert.equal(minOf(many), 0);
  assert.equal(maxOf([], 1), 1);
  assert.equal(maxOf([]), -Infinity);
  assert.equal(minOf([3, 1], 2), 1);
  assert.ok(Number.isNaN(maxOf([1, NaN])));
});
