// Runs every tool's worked examples (src/examples/) on the Node platform.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { examples } from '../src/examples/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { selftest } from '../src/selftest.ts';
import { getTool, tools } from '../src/tools.ts';

test('every example names a registered tool', () => {
  assert.deepEqual(Object.keys(examples).filter((id) => !getTool(id)), []);
});

test('every example passes', async () => {
  const withExamples = tools.filter((tool) => examples[tool.id]?.length);
  const failed = (await selftest(withExamples, await nodePlatform())).filter((result) => !result.ok);
  assert.deepEqual(failed.map((result) => `${result.tool}#${result.index}: ${result.problem}`), []);
});

test('every tool has an example', () => {
  assert.deepEqual(tools.filter((tool) => !examples[tool.id]?.length).map((tool) => tool.id), []);
});
