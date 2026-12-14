// Regression tests for the by-hand review of the alias pages (test/manual/batches/aliases-05.json):
// alias presets and file names, which the probe cases (run on the main tool) do not see.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aliases } from '../src/aliases.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { runTool } from '../src/registry.ts';
import { resolveTool } from '../src/tools.ts';

const call = async (id: string, args: Record<string, unknown>) => {
  const found = resolveTool(id);
  assert.ok(found, `${id} resolves`);
  return runTool(found.tool, { ...found.preset, ...args }, await nodePlatform());
};

test('social resizer aliases with their own size are named by that size, not instagram-post', async () => {
  const sized = aliases.filter((alias) => alias.target === 'social-image-resizer' && alias.preset?.width);
  assert.ok(sized.length >= 8);
  for (const alias of sized) assert.equal(alias.preset!.platform, 'custom', alias.id);
  // A 1x1 red PNG.
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'), (c) => c.charCodeAt(0));
  const result = await call('facebook-cover-image', { input: { name: 'photo.png', type: 'image/png', bytes: png } });
  assert.equal(result.files![0]!.name, 'photo-851x315.png');
  assert.match(result.text, /^Fitted 1x1 to 851x315 \(custom 851x315, cover\)\./);
});

test('business aliases save under the name of their own heading', async () => {
  const names: [string, Record<string, unknown>, string][] = [
    ['estimate-generator', { input: 'Paint, 1, 10' }, 'estimate.pdf'],
    ['cash-memo', { input: 'Rice, 1, 10' }, 'cash-memo.pdf'],
    ['delivery-note', { input: '[{"description": "Chair", "quantity": 2}]' }, 'delivery-note.pdf'],
    ['donation-receipt', { input: 'Gift, 1, 50' }, 'donation-receipt.pdf'],
    ['salary-slip', { input: 'Basic, 1000' }, 'salary-slip.pdf'],
    ['quote-generator', { input: 'Paint, 1, 10' }, 'quote.pdf'],
  ];
  for (const [id, args, name] of names) assert.equal((await call(id, args)).files![0]!.name, name, id);
});

test('the pay stub is US-shaped and the GST invoice is in rupees', () => {
  assert.deepEqual(resolveTool('pay-stub-generator')!.preset, { title: 'PAY STUB', currency: 'USD', numberFormat: '1,234.56', pageSize: 'letter' });
  assert.equal(resolveTool('gst-invoice')!.preset.currency, 'INR');
});

test('the ringtone maker has no fixed end, and tap tempo opens the metronome, which can tap', () => {
  assert.equal(resolveTool('ringtone-maker')!.preset.end, undefined);
  const tap = aliases.find((alias) => alias.id === 'tap-tempo')!;
  assert.deepEqual([tap.target, tap.app], ['metronome', true]);
});
