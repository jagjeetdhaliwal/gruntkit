// jq runs off the main thread and is stopped when a filter never ends.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JQ_LIMIT_MS } from '../src/platform.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { runTool, ToolError } from '../src/registry.ts';
import { tools } from '../src/tools.ts';

const platform = await nodePlatform();
const jqTool = tools.find((t) => t.id === 'jq-filter')!;

test('jq gives results and data, and the main thread keeps running', async () => {
  const result = await runTool(jqTool, { filter: '.[] | {n: .}', input: '[1, 2]', compact: true }, platform);
  assert.equal(result.text, '{"n":1}\n{"n":2}');
  assert.deepEqual((result.data as { results: unknown[] }).results, [{ n: 1 }, { n: 2 }]);
});

test('a filter that never ends is stopped after the time limit, and the next one still works', { timeout: JQ_LIMIT_MS + 20_000 }, async () => {
  let ticks = 0;
  const timer = setInterval(() => ticks++, 50);
  const started = performance.now();
  await assert.rejects(runTool(jqTool, { filter: 'last(repeat(1))', nullInput: true }, platform), (error: unknown) => error instanceof ToolError && /stopped/.test(error.message));
  clearInterval(timer);
  const took = performance.now() - started;
  assert.ok(took >= JQ_LIMIT_MS - 100 && took < JQ_LIMIT_MS + 5_000, `took ${took.toFixed(0)} ms`);
  assert.ok(ticks > JQ_LIMIT_MS / 100, `the main thread stalled: only ${ticks} ticks`);
  assert.equal((await runTool(jqTool, { filter: '.a', input: '{"a": 3}' }, platform)).text, '3');
});
