// Regression tests for the by-hand review of the alias pages (test/manual/batches/aliases-03.json):
// presets the aliases now carry, and the media tools' size units, which the probe cases cannot check.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { size } from '../src/engines/media/core.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { runTool } from '../src/registry.ts';
import { resolveTool } from '../src/tools.ts';

const call = async (id: string, args: Record<string, unknown>) => {
  const found = resolveTool(id);
  assert.ok(found, `${id} resolves`);
  return runTool(found.tool, { ...found.preset, ...args }, await nodePlatform());
};

test('media sizes are in decimal units, as the MB targets and download sizes are', () => {
  assert.equal(size(999), '999 B');
  assert.equal(size(24_364), '24.4 kB');
  // 15,875,781 bytes read "15.14 MB" (MiB) beside a 16 MB (16,000,000-byte) target.
  assert.equal(size(15_875_781), '15.88 MB');
});

test('csv-vlookup matches keys regardless of capitals, as VLOOKUP does', async () => {
  const result = await call('csv-vlookup', { left: 'id,n\na-1,x\n', right: 'id,price\nA-1,10\n', on: 'id' });
  assert.equal(result.text, 'id,n,price\na-1,x,10');
});

test('xml-escape writes numeric references, never HTML names', async () => {
  const result = await call('xml-escape', { input: 'café ©', nonAscii: 'named' });
  assert.equal(result.text, 'caf&#xE9; &#xA9;');
  assert.match(result.note ?? '', /XML does not define/);
  assert.equal((await call('html-entities', { input: 'café ©', nonAscii: 'named' })).text, 'caf&eacute; &copy;');
});

test('yaml-validator says valid YAML is valid', async () => {
  const result = await call('yaml-validator', { input: '{x: 1}' });
  assert.equal(result.note, 'Valid YAML: 1 document.');
});

test('hex-to-decimal reads a colour code and names its channels', async () => {
  const result = await call('hex-to-decimal', { input: '#FF8800' });
  assert.equal(result.text, '16746496');
  assert.match(result.note ?? '', /red 255, green 136, blue 0/);
});
