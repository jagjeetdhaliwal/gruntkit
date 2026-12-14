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

// ------------------------------------------------------------ maths

test('triangles: the right-angled SSA case, a flat 0.1/0.2/0.3 and a needle', async () => {
  const right = await data('triangle-calculator', { a: 4, b: 8, A: 30 });
  assert.equal(right.count, 1);
  assert.equal(right.B, 90);
  await refused('triangle-calculator', { a: 0.1, b: 0.2, c: 0.3 }, /triangle inequality/);
  const needle = await data('triangle-calculator', { a: 1e-10, b: 1, c: 1 });
  assert.equal(needle.A, 5.72957795131e-9);
  assert.match(needle.type, /acute/);
});

test('derivatives refuse a point with no derivative', async () => {
  await refused('derivative-calculator', { expression: 'abs(x)', at: '0' }, /no derivative at x = 0/);
  await refused('derivative-calculator', { expression: 'tan(x)', at: 'pi/2' }, /derivative/);
  assert.equal((await data('derivative-calculator', { expression: 'abs(x)', at: '2' })).decimal, 1);
});

test('rounding that carries into a new digit keeps the figures asked for', async () => {
  assert.equal((await data('significant-figures', { input: '9.996', round: 3 })).rounded, '10.0');
  assert.equal((await data('significant-figures', { input: '0.09996', round: 3 })).rounded, '0.100');
});

test('long sums of whole numbers, whole powers and averages stay exact', async () => {
  const sum = await data('summation-calculator', { expression: 'n^3', to: 1000000 });
  assert.equal(sum.sum, '250000500000250000000000');
  assert.equal(sum.exact, true);
  assert.equal((await data('exponent-calculator', { base: 9007199254740992, exponent: 2 })).result, '81129638414606681695789005144064');
  const avg = await text('average-calculator', { input: '9007199254740993 9007199254740995' });
  assert.match(avg, /mean: 9007199254740994/);
  assert.match(avg, /min: 9007199254740993/);
  assert.match(await text('average-calculator', { input: '0.1\n0.2\n0.3' }), /sum: 0\.6\n/);
  await refused('big-number-calculator', { input: '9^9^9' }, /too large/);
});

test('simplify: exact check for large coefficients, and forms read differently', async () => {
  assert.match(await text('simplify-expression', { expression: '(x+1)^30', operation: 'expand' }), /155117520x\^15/);
  const root = await data('simplify-expression', { expression: 'sqrt(x^2)' });
  assert.equal(root.unchanged, false);
});

test('parallel vectors, polygon surds and quadratic factors', async () => {
  assert.equal((await data('vector-calculator', { a: '1, 2', b: '2, 4' })).angleDegrees, 0);
  assert.equal((await data('vector-calculator', { a: '1, 2', b: '-2, -4' })).angleDegrees, 180);
  assert.equal((await data('area-calculator', { shape: 'regular-polygon', side: 2, sides: 6 })).area.exact, '6√3');
  const quartic = await data('cubic-solver', { input: 'x^4 - 5x^2 + 6' });
  assert.equal(quartic.factored, '(x^2 - 2)(x^2 - 3)');
  assert.deepEqual(quartic.roots.map((r: { exact: string }) => r.exact), ['-√2', '√2', '-√3', '√3']);
  await refused('volume-calculator', { shape: 'sphere', radius: 1, diameter: 2 }, /not both/);
});

// ------------------------------------------------------------ health plausibility

test('health tools refuse impossible bodies and say what is plausible', async () => {
  const build = await data('lean-body-mass', { sex: 'male', weight: 300, height: 120 });
  assert.equal(build.james, undefined);
  assert.ok(Object.values(build.impliedBodyFatPercent as Record<string, number>).every((v) => v > 0 && v < 100));
  assert.equal(typeof (await data('lean-body-mass', { sex: 'male', weight: 80, height: 180 })).james, 'number');
  await refused('lean-body-mass', { sex: 'male', weight: 25, height: 230 }, /BMI/);
  await refused('waist-hip-ratio', { sex: 'male', waist: 500, hip: 50, height: 100 }, /40 to 250 cm/);
  await refused('waist-hip-ratio', { sex: 'male', waist: 200, hip: 60 }, /waist-to-hip ratio/);
  await refused('due-date-calculator', { date: '2031-01-01', asOf: '2026-03-01' }, /after 2026-03-01/);
  await refused('due-date-calculator', { from: 'due-date', date: '2031-01-01', asOf: '2026-03-01' }, /more than 40 weeks/);
  assert.equal((await data('due-date-calculator', { from: 'due-date', date: '2026-10-01', asOf: '2026-03-01' })).dueDate, '2026-10-01');
  await refused('baby-growth-percentile', { sex: 'male', ageMonths: 12, weight: 300 }, /biologically implausible.*5\.3 to 20\.7 kg/);
  await refused('chocolate-toxicity-dog', { dogWeight: 5000, amount: 100 }, /150 kg/);
  await refused('chocolate-toxicity-dog', { dogWeight: 0.001, amount: 100 }, /0\.2 kg/);
  await refused('calories-burned', { minutes: 60, weight: 5000 }, /20 to 300 kg/);
  await refused('vo2-max', { distance: 5000 }, /world-record/);
  await refused('vo2-max', { test: 'heart-rate-ratio', maxHr: 220, restingHr: 30 }, /highest ever measured/);
});
