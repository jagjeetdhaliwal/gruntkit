// Which tools the hosted MCP server runs (src/remote.ts), checked against what happens when they run there.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { HEAVY } from '../src/heavy-tools.ts';
import { localOnlyReason, LOCAL_ENGINES, runsRemotely } from '../src/remote.ts';
import { takesFiles } from '../src/registry.ts';
import { tools } from '../src/tools.ts';

test('LOCAL_ENGINES is exactly the engines whose examples fail on the Worker platform, where code from strings is refused', { timeout: 10 * 60_000 }, async () => {
  const script = fileURLToPath(new URL('./remote-run.ts', import.meta.url));
  const { stdout } = await promisify(execFile)(process.execPath, ['--disallow-code-generation-from-strings', script], { maxBuffer: 64 * 1024 * 1024 });
  const { examples, failed } = JSON.parse(stdout) as { tools: number; examples: number; failed: Record<string, string[]> };
  assert.ok(examples > 2000, `${examples} examples ran`);
  assert.deepEqual(Object.keys(failed).sort(), Object.keys(LOCAL_ENGINES).sort(), JSON.stringify(failed, null, 2));
});

test('a tool runs remotely unless it takes or writes files, needs a program, is slow, or its engine is listed', () => {
  for (const tool of tools) {
    const local = takesFiles(tool) || tool.engine.outputsFiles === true || tool.needs !== undefined || HEAVY.has(tool.id) || Object.hasOwn(LOCAL_ENGINES, tool.engine.id);
    assert.equal(runsRemotely(tool), !local, tool.id);
    if (local) assert.match(localOnlyReason(tool)!, /^it|^a run|^its/);
  }
  // Every listed engine is one a tool uses, so the list holds no names left over.
  const engines = new Set(tools.map((tool) => tool.engine.id));
  assert.deepEqual(Object.keys(LOCAL_ENGINES).filter((id) => !engines.has(id)), []);
  // README.md says "over 700" of them run remotely.
  assert.ok(tools.filter(runsRemotely).length > 700);
});
