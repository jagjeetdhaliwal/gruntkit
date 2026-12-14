import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fx, labelledAmounts, levelPayment, ONE, pct, repay, share, toCents, fromCents, toNumber } from '../src/engines/money/fixed.ts';
import { getTool, runTool, ToolError } from '../src/index.ts';
import { resolveTool } from '../src/tools.ts';

const data = async (id: string, args: Record<string, unknown>) => {
  const found = resolveTool(id)!;
  return (await runTool(found.tool, { ...found.preset, ...args })).data as Record<string, any>;
};

test('fixed-point decimals read numbers as typed', () => {
  assert.equal(fx(0.1) + fx(0.2), fx(0.3));
  assert.equal(fx(1e21), 10n ** 21n * ONE);
  assert.equal(fx(-2.5), -5n * ONE / 2n);
  assert.equal(pct(6.5), fx(0.065));
  assert.equal(toNumber(fx(1e-7)), 1e-7);
});

test('shares add up to the total exactly', () => {
  for (const total of [0n, 1n, 100n, 432101n, 99999999n]) {
    const parts = share(total, [fx(50), fx(30), fx(20)]);
    assert.equal(parts.reduce((a, b) => a + b, 0n), total);
  }
  assert.deepEqual(share(100n, [ONE, ONE, ONE]), [34n, 33n, 33n]);
});

test('a schedule pays exactly the principal plus the interest', () => {
  const rate = pct(7.25) / 12n;
  const balance = 23456789n;
  const payment = toCents(levelPayment(fromCents(balance), rate, 84));
  const run = repay({ balance, rate, payment: () => payment, term: 84 });
  assert.equal(run.months, 84);
  assert.equal(run.totalPaid, balance + run.totalInterest);
  assert.equal(run.rows.at(-1)!.balance, 0n);
  assert.equal(run.rows.reduce((sum, row) => sum + row.principal, 0n), balance);
});

test('labelled amounts take commas, signs and colons', () => {
  assert.deepEqual(labelledAmounts('House: 350,000\nCar $8,500.25\n# note\n\nISA, 1200', 'Asset').map((item) => [item.label, item.amount]),
    [['House', 35000000n], ['Car', 850025n], ['ISA', 120000n]]);
  assert.throws(() => labelledAmounts('House', 'Asset'), ToolError);
});

test('money aliases give the answer their name promises', async () => {
  assert.equal((await data('future-value-calculator', { presentValue: -1000, ratePercent: 5, periods: 10 })).futureValue, 1628.89);
  assert.equal((await data('debt-snowball-calculator', { debts: 'A, 500, 10, 50\nB, 900, 20, 50', monthlyBudget: 300 })).snowball.payoffOrder[0].name, 'A');
  assert.equal((await data('debt-avalanche-calculator', { debts: 'A, 500, 10, 50\nB, 900, 20, 50', monthlyBudget: 300 })).avalanche.payoffOrder[0].name, 'B');
  assert.equal((await data('debt-avalanche-calculator', { debts: 'A, 500, 10, 50', monthlyBudget: 300 })).snowball, undefined);
  const roth = await data('roth-ira-calculator', { currentAge: 30, retirementAge: 31, annualContribution: 9000, contributionLimit: 7000, annualReturnPercent: 0 });
  assert.equal(roth.yourContributions, 7000);
  assert.equal(roth.employerContributions, 0);
  assert.ok((await data('fire-calculator', { currentAge: 30, annualSpending: 40000, annualReturnPercent: 5 })).targetNestEgg === 1000000);
});

test('money tools refuse impossible inputs', async () => {
  const fails = async (id: string, args: Record<string, unknown>, message: RegExp) => assert.rejects(runTool(getTool(id)!, args), message);
  await fails('credit-card-payoff', { balance: 1000, aprPercent: 20, monthlyPayment: 50, months: 12 }, /exactly one/);
  await fails('car-lease-calculator', { price: 30000, residualPercent: 50, moneyFactor: 0.001, aprPercent: 3 }, /exactly one of "moneyFactor"/);
  await fails('house-affordability', { grossAnnualIncome: 20000, monthlyDebts: 2000, annualRatePercent: 6 }, /nothing left/);
  // The field being solved for is ignored (the page leaves it filled); with nothing else to discount, it is refused.
  await fails('present-value', { solveFor: 'presentValue', presentValue: 100, ratePercent: 5, periods: 2 }, /\(not 0\) to find presentValue/);
  await fails('npv-irr-calculator', { cashFlows: '-100' }, /from 2 to 1000/);
  await fails('position-size', { accountSize: 1000, entryPrice: 10, stopPrice: 10 }, /must differ/);
  await fails('options-profit', { legs: 'long banana 100 5' }, /call, put or stock/);
  await fails('budget-calculator', { monthlyIncome: 3000, expenses: 'Rent, 1200, holidays' }, /must end with needs, wants or savings/);
});

test('overpayments never cost more and the loan still clears', async () => {
  for (const extra of [0, 1, 50, 1000]) {
    const result = await data('extra-mortgage-payment', { balance: 180000, annualRatePercent: 4.75, years: 25, extraMonthly: extra, extraYearly: extra });
    assert.ok(result.interestSaved >= 0);
    assert.ok(result.monthsAfter <= result.monthsBefore);
  }
});

test('the APR is above the rate exactly when there are fees', async () => {
  const plain = await data('apr-calculator', { loanAmount: 20000, annualRatePercent: 7.5, months: 60 });
  const financed = await data('apr-calculator', { loanAmount: 20000, annualRatePercent: 7.5, months: 60, fees: 500, feesFinanced: true });
  assert.equal(plain.aprPercent, 7.5);
  assert.ok(financed.aprPercent > 7.5);
  assert.equal(financed.amountReceived, 20000);
});

test('options payoffs: a long put and an iron condor', async () => {
  const put = await data('options-profit', { legs: 'long put 50 2 3', priceAtExpiry: 40 });
  assert.deepEqual([put.profitAtExpiry, put.maxProfit, put.maxLoss, put.breakevens], [2400, 14400, -600, [48]]);
  const condor = await data('options-profit', { legs: 'buy put 90 1\nsell put 95 2.5\nsell call 105 2.5\nbuy call 110 1' });
  assert.deepEqual([condor.maxProfit, condor.maxLoss, condor.breakevens], [300, -200, [92, 108]]);
});
