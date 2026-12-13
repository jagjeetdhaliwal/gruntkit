// Regression tests for fix batch 8 of the probe findings (test/probe/cases).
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

// ------------------------------------------------------------ payment payloads

test('payment codes refuse line breaks that would shift their fields', async () => {
  const iban = 'DE89370400440532013000';
  for (const brk of ['\n', '\r', '\u0085', ' ', ' ']) {
    await assert.rejects(call('sepa-qr', { name: `Evil${brk}Corp`, iban, amount: 10 }), /one line/);
    await assert.rejects(call('sepa-qr', { name: 'Shop', iban, text: `a${brk}b` }), /"text" must be on one line/);
    await assert.rejects(call('swiss-qr-bill', { iban: 'CH9300762011623852957', creditorName: `A${brk}B`, creditorPostcode: '8000', creditorTown: 'Z' }), /one line/);
  }
  await assert.rejects(call('swiss-qr-bill', { iban: 'CH9300762011623852957', creditorName: 'Café 😀', creditorPostcode: '8000', creditorTown: 'Z' }), /does not permit/);
  const ok = await data('swiss-qr-bill', { iban: 'CH9300762011623852957', creditorName: 'Ștefan Café €', creditorPostcode: '8000', creditorTown: 'Zürich' });
  assert.match(ok.payload, /\nȘtefan Café €\n/);
});

test('vCard and iCalendar escape every kind of line break, and refuse one in a link', async () => {
  assert.equal(await text('vcard-qr', { input: 'Ada Lovelace', note: 'a\rb c' }), await text('vcard-qr', { input: 'Ada Lovelace', note: 'a\nb\nc' }));
  const ics = await text('ics-event-generator', { title: 'A B\rC', start: '2025-06-01 10:00', stamp: '2025-01-01T00:00:00Z' });
  assert.match(ics, /SUMMARY:A\\nB\\nC\r\n/);
  await assert.rejects(call('ics-event-generator', { title: 'A', start: '2025-06-01 10:00', url: 'https://a.example\nATTENDEE:x' }), /line break/);
});
