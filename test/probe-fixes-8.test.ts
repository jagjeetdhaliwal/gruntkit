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

// ------------------------------------------------------------ exact money

test('pricing calculators keep every cent, and commission plus remainder is the sale', async () => {
  assert.equal((await data('revenue-calculator', { unitsSold: 1000003, pricePerUnit: 19999.99 })).revenue, 20000049999.97);
  assert.deepEqual(await data('commission-calculator', { sales: 10.05, ratePercent: 10 }), { commission: 1.01, salesAfterCommission: 9.04 });
  assert.match(await text('break-even-calculator', { fixedCosts: 100, pricePerUnit: 3, variableCostPerUnit: 0 }), /breakEvenRevenue: 100\n/);
  assert.equal((await data('vat-calculator', { amount: 9999999999.99, ratePercent: 20 })).gross, 11999999999.99);
  assert.match(await text('late-fee-calculator', { amount: 9999999999999.99, dueDate: '2016-01-01', paidDate: '2025-12-29', annualRatePercent: 100 }), /totalClaim: 109999999999999\.89\n/);
  assert.equal((await data('late-fee-calculator', { amount: 10000, dueDate: '2026-01-01', paidDate: '2026-01-01', rule: 'eu-directive', referenceRatePercent: 2.15 })).totalClaim, 10000);
  await assert.rejects(call('cash-counter', { counts: '0.005 x 100' }), /whole number of cents/);
});

// ------------------------------------------------------------ payroll and stock

test('payroll columns follow the deduction lines, and labels must differ', async () => {
  const run = await call('gross-to-net-pay', { deductions: 'Income tax, 20%\nPension, 5%, pre-tax', employees: 'Ann, 1000' });
  assert.match(run.text, /employee +gross +Income tax +Pension +net\nAnn +1,000\.00 +190\.00 +50\.00/);
  assert.deepEqual((run.data as any).totals.deductions, { 'Income tax': 190, Pension: 50 });
  await assert.rejects(call('gross-to-net-pay', { deductions: 'Tax, 10%\nTax, 5%', employees: 'Ann, 1000' }), /listed twice/);
  assert.equal((await data('burn-runway', { cash: 0, monthlyExpenses: 5000, monthlyRevenue: 5000 })).runwayMonths, null);
  await assert.rejects(call('sku-generator', { base: 'X', options: 'A: One=A, Two=AB\nB: Three=BC, Four=C', separator: '' }), /same SKU XABC/);
  await assert.rejects(call('sku-generator', { base: 'MUG', options: 'Colour: Red\nColour: Blue' }), /listed twice/);
});
