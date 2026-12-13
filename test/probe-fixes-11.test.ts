// Regression tests for fix batch 11 of the probe findings (test/probe/cases).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args, await nodePlatform());
};
const text = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).text;
const data = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).data as Record<string, any>;
const refuses = async (id: string, args: Record<string, unknown>, message?: RegExp) => {
  await assert.rejects(call(id, args), (error: Error) => error.name === 'ToolError' && (!message || message.test(error.message)));
};

// ------------------------------------------------------------ slow sums and Infinity

test('drop chance sums thousands of binomial terms quickly', async () => {
  const started = Date.now();
  const d = await data('drop-chance', { chance: '1/2000', tries: 10_000_000, drops: 5000 });
  assert.ok(Date.now() - started < 3000, 'answers in well under the probe time limit');
  // Python, lgamma per term: 0.5018820411887753
  assert.equal(d.chanceOfAtLeast5000, '50.1882%');
});
