// Regression tests for fix batch 10a of the probe findings (test/probe/cases): money, maths and health.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { ToolError } from '../src/registry.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args, await nodePlatform());
};
const text = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).text;
const data = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).data as Record<string, any>;
const refused = async (id: string, args: Record<string, unknown>, pattern: RegExp) => {
  await assert.rejects(call(id, args), (error: unknown) => error instanceof ToolError && pattern.test(error.message));
};

// ------------------------------------------------------------ money

test('a monthly rate is kept exact, so half a cent of interest rounds up', async () => {
  // 234,570 × 7% / 12 = 1,368.325 exactly.
  const one = await data('amortization-schedule', { principal: 234570, annualRatePercent: 7, months: 1 });
  assert.equal(one.totalInterest, 1368.33);
  assert.equal(one.monthlyPayment, 235938.33);
  assert.equal((await data('refinance-calculator', { balance: 250000, currentRatePercent: 7, monthsLeft: 300, newRatePercent: 5.5, newMonths: 300, closingCosts: 4000 })).currentInterestLeft, 280083.5);
  // PPF year 2 interest is exactly 13,462.665.
  assert.match(await text('ppf-calculator', { yearlyDeposit: 120000, depositTiming: 'monthly-by-5th' }), /13,462\.67/);
});

test('an APR above 100% a month is found, not reported as 0', async () => {
  assert.equal((await data('apr-calculator', { loanAmount: 100, annualRatePercent: 0, months: 1, fees: 60 })).aprPercent, 1800);
  const compared = await data('loan-comparison', { amount: 1000, rateA: 0, monthsA: 1, feesA: 600, rateB: 0, monthsB: 1, feesB: 0 });
  assert.equal(compared.a.aprPercent, 1800);
  assert.equal(compared.b.aprPercent, 0);
});

test('VAT parts add up to the gross', async () => {
  assert.deepEqual(await data('vat-calculator', { amount: 10.05, ratePercent: 20, amountIncludesTax: true }), { net: 8.38, tax: 1.67, gross: 10.05 });
  assert.deepEqual(await data('vat-calculator', { amount: 0.125, ratePercent: 20 }), { net: 0.13, tax: 0.02, gross: 0.15 });
});

test('a currency conversion of exactly half a cent rounds up', async () => {
  const rates = JSON.stringify({ base: 'EUR', date: '2026-01-02', rates: { USD: 0.5 } });
  assert.match(await text('currency-converter', { amount: 2.03, from: 'EUR', to: 'USD', rates }), /2\.03 EUR = 1\.02 USD/);
  const series = JSON.stringify({ base: 'EUR', dates: ['2026-01-01', '2026-02-01', '2026-03-01'], rates: { USD: [1.1, 1.12, 1.08] } });
  assert.match(await text('currency-chart', { from: 'EUR', to: 'USD', rates: series }), /3 monthly points/);
});

test('compound interest is exact for large amounts', async () => {
  assert.equal((await data('compound-interest', { principal: 1e12, annualRatePercent: 5, years: 30 })).finalAmount, 4467744314006.13);
});

test('bonds at par, a satoshi of crypto and a put breaking even at 0', async () => {
  assert.equal((await data('bond-yield', { couponRatePercent: 6, years: 5, yieldPercent: 6 })).tradesAt, 'par');
  const tiny = await data('crypto-profit', { buyPrice: 60000, sellPrice: 70000, quantity: 1e-8 });
  assert.equal(tiny.totalCost, 0);
  assert.equal(tiny.roiPercent, undefined);
  assert.deepEqual((await data('options-profit', { legs: 'long put 10 10' })).breakevens, [0]);
});

test('loan and mortgage totals agree with the rounded payment', async () => {
  const loan = await data('loan-calculator', { principal: 1000, annualRatePercent: 0, months: 3 });
  assert.equal(loan.monthlyPayment, 333.33);
  assert.equal(loan.finalPayment, 333.34);
  assert.equal(loan.totalPaid, 1000);
  const mortgage = await data('mortgage-calculator', { homePrice: 400000, downPayment: 80000, annualRatePercent: 6.5 });
  assert.equal(mortgage.totalPaid, Math.round((359 * mortgage.monthlyPayment + mortgage.finalPayment) * 100) / 100);
  await refused('loan-calculator', { principal: 1000, annualRatePercent: 5, months: 1e7 }, /at most 1200/);
});
