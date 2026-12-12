import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool, ToolError } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';

const platform = await nodePlatform();
const call = async (id: string, args: Record<string, unknown>) => runTool(getTool(id)!, args, platform);

test('pgp-key-generator refuses a user ID longer than OpenPGP.js reads back', async () => {
  // "name <email>" of 5,120 characters is the most OpenPGP.js accepts.
  const email = 'a@example.com';
  const fits = 'n'.repeat(5120 - email.length - 3);
  assert.equal(((await call('pgp-key-generator', { name: fits, email })).data as { userId: string }).userId.length, 5120);
  await assert.rejects(call('pgp-key-generator', { name: `${fits}n`, email }),
    (e: unknown) => e instanceof ToolError && e.message === 'The user ID "name <email>" would be 5,121 characters; the limit is 5,120, so shorten the name or the email address');
  await assert.rejects(call('pgp-key-generator', { name: 'a'.repeat(100_000) }), ToolError);
});
