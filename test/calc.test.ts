import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { getTool, runTool, ToolError } from '../src/index.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => runTool(getTool(id)!, args);
const data = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).data as Record<string, any>;
const calc = async (input: string, angle?: string) => (await call('scientific-calculator', angle ? { input, angle } : { input })).text;

test('parity file points at tools that exist', () => {
  const parity = JSON.parse(readFileSync(new URL('../parity/calc.json', import.meta.url), 'utf8')) as { ref: string; status: string; tool?: string; reason?: string }[];
  assert.equal(parity.length, 57);
  for (const entry of parity) {
    if (entry.status === 'skipped') assert.ok(entry.reason, entry.ref);
    else assert.ok(getTool(entry.tool!), `${entry.ref} -> ${entry.tool}`);
  }
});

test('scientific-calculator: precedence, associativity and unary minus', async () => {
  assert.equal(await calc('1 + 2 * 3'), '7');
  assert.equal(await calc('(1 + 2) * 3'), '9');
  assert.equal(await calc('-2^2'), '-4');
  assert.equal(await calc('(-2)^2'), '4');
  assert.equal(await calc('2^3^2'), '512');
  assert.equal(await calc('2^-2'), '0.25');
  assert.equal(await calc('10 - 4 - 3'), '3');
  assert.equal(await calc('100 / 10 / 5'), '2');
  assert.equal(await calc('--3'), '3');
  assert.equal(await calc('2 * -3'), '-6');
  assert.equal(await calc('3! + 4!'), '30');
  assert.equal(await calc('2^3!'), '64');
  assert.equal(await calc('.5 + 1.5e1'), '15.5');
  assert.equal(await calc('2 ** 10'), '1024');
  assert.equal(await calc('6 × 7 ÷ 2'), '21');
  assert.equal(await calc('0.1 + 0.2'), '0.3');
});

test('scientific-calculator: functions and constants', async () => {
  assert.equal(await calc('sqrt(16) + cbrt(27) + abs(-2)'), '9');
  assert.equal(await calc('log(1000) + log(8, 2) + ln(e) + log2(8)'), '10');
  assert.equal(await calc('max(1, 5, 3) - min(4, 2)'), '3');
  assert.equal(await calc('mod(17, 5) + hypot(3, 4)'), '7');
  assert.equal(await calc('root(-27, 3)'), '-3');
  assert.equal(await calc('floor(2.7) + ceil(2.1) + round(2.5) + trunc(-2.7)'), '6');
  assert.equal(await calc('PI'), '3.14159265358979');
  assert.equal(await calc('cos(0) + sin(0)'), '1');
  assert.equal(await calc('sin(30) + cos(60) + tan(45)', 'deg'), '2');
  assert.equal(await calc('sin(180) + cos(90)', 'deg'), '0');
  assert.equal(await calc('asin(1) + atan2(1, 1)', 'deg'), '135');
});

test('scientific-calculator: errors', async () => {
  for (const input of ['', '1 +', '(1 + 2', '1 + 2)', '2 pi', '2(3)', '1 / 0', 'sqrt(-1)', 'foo(1)', 'x + 1', 'sin', 'sqrt()', 'log(1, 2, 3)',
    '5 % 2', '1.5!', '171!', '10^400', 'alert(1)', 'a.b', '1,2', '"x"']) {
    await assert.rejects(calc(input), ToolError, input);
  }
  await assert.rejects(calc('tan(90)', 'deg'), ToolError);
  await assert.rejects(calc('('.repeat(500) + '1' + ')'.repeat(500)), ToolError);
});

test('percentages, ratios and proportions', async () => {
  assert.deepEqual(await data('percentage-calculator', { operation: 'percent-of', x: 15, y: 200 }), { result: 30 });
  assert.deepEqual(await data('percentage-calculator', { operation: 'what-percent', x: 30, y: 200 }), { percent: 15 });
  assert.deepEqual(await data('percentage-calculator', { operation: 'increase', x: 10, y: 50 }), { result: 55, change: 5 });
  assert.deepEqual(await data('percentage-calculator', { operation: 'decrease', x: 10, y: 50 }), { result: 45, change: -5 });
  await assert.rejects(call('percentage-calculator', { operation: 'what-percent', x: 1, y: 0 }), ToolError);
  assert.deepEqual(await data('percentage-change', { from: 80, to: 100 }), { percentChange: 25, difference: 20, direction: 'increase' });
  assert.equal((await data('percentage-change', { from: -50, to: -25 })).percentChange, 50);
  await assert.rejects(call('percentage-change', { from: 0, to: 5 }), ToolError);
  assert.equal((await data('ratio-calculator', { input: '1920:1080' })).simplified, '16:9');
  assert.equal((await data('ratio-calculator', { input: '1.5 : 4.5 : 6' })).simplified, '1:3:4');
  assert.equal((await data('ratio-calculator', { input: '600000000000000000000:400000000000000000000' })).simplified, '3:2');
  await assert.rejects(call('ratio-calculator', { input: '5' }), ToolError);
  await assert.rejects(call('ratio-calculator', { input: '5:0' }), ToolError);
  await assert.rejects(call('ratio-calculator', { input: '5:-2' }), ToolError);
  assert.equal((await data('proportion-calculator', { a: 2, b: 3, c: 10 })).x, 15);
  await assert.rejects(call('proportion-calculator', { a: 0, b: 3, c: 10 }), ToolError);
});

test('averages', async () => {
  assert.deepEqual(await data('average-calculator', { input: '1, 2, 2, 3, 10' }),
    { count: 5, sum: 18, mean: 3.6, median: 2, mode: [2], min: 1, max: 10, range: 9 });
  const even = await data('average-calculator', { input: '4\n1\n3\n2' });
  assert.equal(even.median, 2.5);
  assert.equal(even.mode, 'none');
  await assert.rejects(call('average-calculator', { input: '1, two' }), ToolError);
  await assert.rejects(call('average-calculator', { input: '  ' }), ToolError);
  assert.equal((await data('weighted-average', { input: '90, 0.3\n80, 0.7' })).weightedAverage, 83);
  assert.equal((await data('weighted-average', { input: '4 3\n2 1' })).weightedAverage, 3.5);
  await assert.rejects(call('weighted-average', { input: '90' }), ToolError);
  await assert.rejects(call('weighted-average', { input: '90, 0' }), ToolError);
});

test('exact integer tools', async () => {
  assert.equal((await call('factorial-calculator', { n: 0 })).text, '0! has 1 digit\n1');
  assert.equal((await call('factorial-calculator', { n: 20 })).text, '20! has 19 digits\n2432902008176640000');
  assert.equal((await call('factorial-calculator', { n: 25 })).text, '25! has 26 digits\n15511210043330985984000000');
  assert.equal((await data('factorial-calculator', { n: 100 })).digits, 158);
  await assert.rejects(call('factorial-calculator', { n: -1 }), ToolError);
  await assert.rejects(call('factorial-calculator', { n: 2.5 }), ToolError);
  await assert.rejects(call('factorial-calculator', { n: 10001 }), ToolError);

  assert.deepEqual(await data('gcd-lcm', { input: '12 18' }), { gcd: 6, lcm: 36 });
  assert.deepEqual(await data('gcd-lcm', { input: '12, 18, 24' }), { gcd: 6, lcm: 72 });
  assert.deepEqual(await data('gcd-lcm', { input: '-4 6' }), { gcd: 2, lcm: 12 });
  assert.deepEqual(await data('gcd-lcm', { input: '100000000000000000000 150000000000000000000' }),
    { gcd: '50000000000000000000', lcm: '300000000000000000000' });
  await assert.rejects(call('gcd-lcm', { input: '12' }), ToolError);
  await assert.rejects(call('gcd-lcm', { input: '12 1.5' }), ToolError);

  for (const p of ['2', '3', '97', '7919', '1000000007', '2305843009213693951', '18446744073709551557']) {
    assert.equal((await data('prime-checker', { input: p })).isPrime, true, p);
  }
  // Includes Carmichael numbers and the square and product of large primes.
  for (const c of ['-7', '0', '1', '4', '561', '1729', '3215031751', '147573952589676412927', '1000000014000000049', '1000000016000000063']) {
    assert.equal((await data('prime-checker', { input: c })).isPrime, false, c);
  }
  assert.equal((await data('prime-checker', { input: '561' })).smallestFactor, 3);
  // 999983 * 1000003; 999983 is the largest prime below the trial-division limit.
  assert.equal((await data('prime-checker', { input: '999985999949' })).smallestFactor, 999983);
  assert.equal('smallestFactor' in (await data('prime-checker', { input: '1000000016000000063' })), false);
  await assert.rejects(call('prime-checker', { input: '12.5' }), ToolError);
  await assert.rejects(call('prime-checker', { input: '9'.repeat(30) }), ToolError);

  assert.deepEqual(await data('modulo-calculator', { a: '-7', b: '3' }),
    { remainder: -1, flooredRemainder: 2, euclideanRemainder: 2, quotient: -2, exact: true });
  assert.deepEqual(await data('modulo-calculator', { a: '7', b: '-3' }),
    { remainder: 1, flooredRemainder: -2, euclideanRemainder: 1, quotient: -2, exact: true });
  assert.equal((await data('modulo-calculator', { a: '100000000000000000000000000000007', b: '10' })).remainder, 7);
  assert.equal((await data('modulo-calculator', { a: '7.5', b: '2' })).remainder, 1.5);
  // Decimals written in digits are exact: in floating point 0.3 % 0.1 is 0.0999... and the quotient 2.
  assert.deepEqual(await data('modulo-calculator', { a: '0.3', b: '0.1' }),
    { remainder: 0, flooredRemainder: 0, euclideanRemainder: 0, quotient: 3, exact: true });
  assert.deepEqual(await data('modulo-calculator', { a: '-5.5', b: '2' }),
    { remainder: -1.5, flooredRemainder: 0.5, euclideanRemainder: 0.5, quotient: -2, exact: true });
  assert.equal((await data('modulo-calculator', { a: '0.07', b: '0.02' })).remainder, 0.01);
  assert.equal((await data('modulo-calculator', { a: '1e3', b: '7' })).exact, false);
  await assert.rejects(call('modulo-calculator', { a: '7', b: '0' }), ToolError);
  await assert.rejects(call('modulo-calculator', { a: 'seven', b: '2' }), ToolError);

  assert.deepEqual(await data('exponent-calculator', { base: 2, exponent: 10 }), { result: 1024, exact: true });
  assert.deepEqual(await data('exponent-calculator', { base: 2, exponent: 100 }), { result: '1267650600228229401496703205376', exact: true });
  assert.deepEqual(await data('exponent-calculator', { base: -3, exponent: 3 }), { result: -27, exact: true });
  assert.deepEqual(await data('exponent-calculator', { base: 2, exponent: -2 }), { result: 0.25, exact: true });
  assert.deepEqual(await data('exponent-calculator', { base: 81, exponent: 4, operation: 'root' }), { result: 3, exact: true });
  assert.deepEqual(await data('exponent-calculator', { base: -27, exponent: 3, operation: 'root' }), { result: -3, exact: true });
  assert.equal((await data('exponent-calculator', { base: 2, exponent: 2, operation: 'root' })).exact, false);
  await assert.rejects(call('exponent-calculator', { base: -4, exponent: 2, operation: 'root' }), ToolError);
  await assert.rejects(call('exponent-calculator', { base: -4, exponent: 0.5 }), ToolError);
  await assert.rejects(call('exponent-calculator', { base: 0, exponent: -1 }), ToolError);
});

test('fractions are exact', async () => {
  const sum = await data('fraction-calculator', { a: '1/2', operation: 'add', b: '1/3' });
  assert.equal(sum.fraction, '5/6');
  assert.equal((await data('fraction-calculator', { a: '1 1/2', operation: 'add', b: '2/3' })).mixed, '2 1/6');
  assert.equal((await data('fraction-calculator', { a: '3/4', operation: 'subtract', b: '1' })).fraction, '-1/4');
  assert.equal((await data('fraction-calculator', { a: '2/3', operation: 'multiply', b: '3/4' })).fraction, '1/2');
  assert.equal((await data('fraction-calculator', { a: '1/2', operation: 'divide', b: '-1/4' })).fraction, '-2');
  assert.equal((await data('fraction-calculator', { a: '0.75', operation: 'simplify' })).fraction, '3/4');
  assert.equal((await data('fraction-calculator', { a: '-7/2', operation: 'simplify' })).mixed, '-3 1/2');
  assert.equal((await data('fraction-calculator', { a: '1/3', operation: 'add', b: '1/6' })).decimal, 0.5);
  assert.equal((await data('fraction-calculator', { a: '1/100000000000000000000', operation: 'add', b: '1/100000000000000000000' })).fraction, '1/50000000000000000000');
  await assert.rejects(call('fraction-calculator', { a: '1/0', operation: 'simplify' }), ToolError);
  await assert.rejects(call('fraction-calculator', { a: '1/2', operation: 'divide', b: '0' }), ToolError);
  await assert.rejects(call('fraction-calculator', { a: '1/2', operation: 'add' }), ToolError);
  await assert.rejects(call('fraction-calculator', { a: 'half', operation: 'simplify' }), ToolError);
});

test('logarithm, quadratic and rule of 72', async () => {
  assert.equal((await data('logarithm-calculator', { value: 1000 })).result, 3);
  assert.equal((await data('logarithm-calculator', { value: 8, base: 2 })).result, 3);
  assert.equal((await data('logarithm-calculator', { value: 81, base: 3 })).result, 4);
  await assert.rejects(call('logarithm-calculator', { value: 0 }), ToolError);
  await assert.rejects(call('logarithm-calculator', { value: 5, base: 1 }), ToolError);
  const two = await data('quadratic-solver', { a: 1, b: -3, c: 2 });
  assert.deepEqual(two.roots, [1, 2]);
  assert.deepEqual(two.vertex, { x: 1.5, y: -0.25 });
  assert.deepEqual((await data('quadratic-solver', { a: 1, b: 2, c: 1 })).roots, [-1]);
  assert.deepEqual((await data('quadratic-solver', { a: 1, b: 2, c: 5 })).roots, ['-1 - 2i', '-1 + 2i']);
  assert.deepEqual((await data('quadratic-solver', { a: 2, b: 0, c: -8 })).roots, [-2, 2]);
  await assert.rejects(call('quadratic-solver', { a: 0, b: 2, c: 1 }), ToolError);
  assert.equal((await data('rule-of-72', { ratePercent: 6 })).periodsRuleOf72, 12);
  assert.equal((await data('rule-of-72', { ratePercent: 100 })).periodsExact, 1);
  await assert.rejects(call('rule-of-72', { ratePercent: 0 }), ToolError);
});

test('interest and growth', async () => {
  // 1000 * 1.05^10 = 1628.894627...
  assert.equal((await data('compound-interest', { principal: 1000, annualRatePercent: 5, years: 10, compoundsPerYear: 1 })).finalAmount, 1628.89);
  assert.equal((await data('compound-interest', { principal: 1000, annualRatePercent: 10, years: 2, compoundsPerYear: 1 })).finalAmount, 1210);
  // 100 at the end of each of two yearly periods at 10%: 100 * 1.1 + 100.
  assert.deepEqual(await data('compound-interest', { principal: 0, annualRatePercent: 10, years: 2, compoundsPerYear: 1, contribution: 100 }),
    { finalAmount: 210, interestEarned: 10, totalContributions: 200, effectiveAnnualRatePercent: 10 });
  assert.equal((await data('compound-interest', { principal: 500, annualRatePercent: 0, years: 3, contribution: 10 })).finalAmount, 860);
  await assert.rejects(call('compound-interest', { principal: 1, annualRatePercent: 5, years: 1.03, contribution: 5 }), ToolError);
  assert.deepEqual(await data('simple-interest', { principal: 1000, annualRatePercent: 5, years: 3 }), { interest: 150, total: 1150 });
  assert.deepEqual(await data('cagr-calculator', { startValue: 100, endValue: 121, years: 2 }), { cagrPercent: 10, totalGrowthPercent: 21 });
  await assert.rejects(call('cagr-calculator', { startValue: 0, endValue: 121, years: 2 }), ToolError);
  assert.deepEqual(await data('inflation-calculator', { amount: 100, annualRatePercent: 10, years: 2 }),
    { futureCost: 121, purchasingPower: 82.64, cumulativeInflationPercent: 21 });
});

test('loans, mortgage, SIP and savings goal', async () => {
  const loan = await data('loan-calculator', { principal: 200000, annualRatePercent: 6, months: 360 });
  // The payment is rounded to the nearest cent (1199.1010...), as lenders quote it; the total is what a
  // cent-by-cent schedule pays: 359 payments of 1,199.10 and a last one of 1,200.14 (checked month by month in Python).
  assert.equal(loan.monthlyPayment, 1199.1);
  assert.equal(loan.finalPayment, 1200.14);
  assert.equal(loan.totalPaid, 431677.04);
  assert.equal(loan.totalInterest, 231677.04);
  const { basis, ...zero } = await data('loan-calculator', { principal: 1200, annualRatePercent: 0, months: 12 });
  assert.match(String(basis), /rounded to the nearest cent/);
  assert.deepEqual(zero, { monthlyPayment: 100, totalPaid: 1200, totalInterest: 0, principal: 1200, months: 12 });
  await assert.rejects(call('loan-calculator', { principal: 1000, annualRatePercent: 5, months: 0 }), ToolError);
  await assert.rejects(call('loan-calculator', { principal: 1000, annualRatePercent: 5, months: 1.5 }), ToolError);
  await assert.rejects(call('loan-calculator', { principal: -5, annualRatePercent: 5, months: 12 }), ToolError);
  const mortgage = await data('mortgage-calculator', { homePrice: 250000, downPayment: 50000, annualRatePercent: 6, years: 30 });
  assert.equal(mortgage.monthlyPayment, 1199.1);
  assert.equal(mortgage.downPaymentPercent, 20);
  await assert.rejects(call('mortgage-calculator', { homePrice: 100, downPayment: 100, annualRatePercent: 6 }), ToolError);
  // Two deposits of 100 at the start of each month at 1% a month: 100 * 1.01^2 + 100 * 1.01 = 203.01.
  assert.deepEqual(await data('sip-calculator', { monthlyInvestment: 100, annualRatePercent: 12, years: 1 / 6 }),
    { futureValue: 203.01, totalInvested: 200, estimatedReturns: 3.01, months: 2 });
  assert.equal((await data('sip-calculator', { monthlyInvestment: 1000, annualRatePercent: 0, years: 1 })).futureValue, 12000);
  assert.equal((await data('savings-goal', { goal: 12000, months: 12 })).monthlyContribution, 1000);
  // Two end-of-month deposits at 1% a month reach 201 with deposits of 100: 100 * 1.01 + 100.
  assert.equal((await data('savings-goal', { goal: 201, months: 2, annualRatePercent: 12 })).monthlyContribution, 100);
  const onTrack = await data('savings-goal', { goal: 100, months: 12, currentSavings: 500 });
  assert.equal(onTrack.monthlyContribution, 0);
  assert.equal(onTrack.alreadyOnTrack, true);
});

test('prices: discount, tax, tip and unit price', async () => {
  assert.deepEqual(await data('discount-calculator', { price: 80, discountPercent: 25 }), { finalPrice: 60, saved: 20 });
  await assert.rejects(call('discount-calculator', { price: 80, discountPercent: 120 }), ToolError);
  assert.deepEqual(await data('vat-calculator', { amount: 100, ratePercent: 20 }), { net: 100, tax: 20, gross: 120 });
  assert.deepEqual(await data('vat-calculator', { amount: 120, ratePercent: 20, amountIncludesTax: true }), { net: 100, tax: 20, gross: 120 });
  assert.deepEqual(await data('tip-calculator', { bill: 50, tipPercent: 20 }), { tip: 10, total: 60, perPerson: 60 });
  assert.deepEqual(await data('tip-calculator', { bill: 90, tipPercent: 10, people: 3 }),
    { tip: 9, total: 99, perPerson: 33, shares: [{ people: 3, amount: 33 }] });
  assert.deepEqual(await data('tip-calculator', { bill: 100, tipPercent: 0, people: 3 }),
    { tip: 0, total: 100, shares: [{ people: 1, amount: 33.34 }, { people: 2, amount: 33.33 }] });
  await assert.rejects(call('tip-calculator', { bill: 100, people: 0 }), ToolError);
  const offers = await data('unit-price', { input: 'Small, 2.50, 250\nLarge, 4.50, 500' });
  assert.deepEqual(offers.cheapest, ['Large']);
  assert.equal(offers.items[0].unitPrice, 0.01);
  assert.equal(offers.items[1].unitPrice, 0.009);
  await assert.rejects(call('unit-price', { input: 'Small, 2.50' + ', 1'.repeat(3) }), ToolError);
  await assert.rejects(call('unit-price', { input: 'Small, 2.50, 0' }), ToolError);
});

test('business formulas', async () => {
  const breakEven = await data('break-even-calculator', { fixedCosts: 10000, pricePerUnit: 50, variableCostPerUnit: 30 });
  assert.equal(breakEven.breakEvenUnits, 500);
  assert.equal(breakEven.breakEvenRevenue, 25000);
  assert.equal((await data('break-even-calculator', { fixedCosts: 100, pricePerUnit: 5, variableCostPerUnit: 2 })).wholeUnits, 34);
  await assert.rejects(call('break-even-calculator', { fixedCosts: 100, pricePerUnit: 5, variableCostPerUnit: 5 }), ToolError);
  assert.equal((await data('commission-calculator', { sales: 2500, ratePercent: 4 })).commission, 100);
  assert.deepEqual(await data('conversion-rate', { conversions: 50, visitors: 2000 }), { conversionRatePercent: 2.5 });
  assert.deepEqual(await data('cpc-calculator', { cost: 250, clicks: 500 }), { cpc: 0.5 });
  assert.deepEqual(await data('cpm-calculator', { cost: 50, impressions: 20000 }), { cpm: 2.5 });
  assert.deepEqual(await data('ctr-calculator', { clicks: 30, impressions: 1500 }), { ctrPercent: 2 });
  await assert.rejects(call('ctr-calculator', { clicks: 30, impressions: 0 }), ToolError);
  assert.deepEqual(await data('roas-calculator', { revenue: 5000, adSpend: 1000 }), { roas: 5, roasPercent: 500, ratio: '5:1' });
  assert.deepEqual(await data('roi-calculator', { invested: 1000, returned: 1210 }), { roiPercent: 21, netProfit: 210 });
  assert.equal((await data('roi-calculator', { invested: 1000, returned: 1210, years: 2 })).annualisedRoiPercent, 10);
  assert.deepEqual(await data('revenue-calculator', { unitsSold: 120, pricePerUnit: 9.99 }), { revenue: 1198.8 });
  assert.deepEqual(await data('markup-calculator', { cost: 50, markupPercent: 50 }),
    { sellingPrice: 75, profit: 25, markupPercent: 50, marginPercent: 33.3333333333 });
  assert.equal((await data('markup-calculator', { cost: 50, sellingPrice: 100 })).markupPercent, 100);
  await assert.rejects(call('markup-calculator', { cost: 50 }), ToolError);
  await assert.rejects(call('markup-calculator', { cost: 50, markupPercent: 10, sellingPrice: 60 }), ToolError);
  assert.deepEqual(await data('profit-margin', { cost: 60, revenue: 100 }), { profit: 40, marginPercent: 40, markupPercent: 66.6666666667 });
  assert.deepEqual(await data('salary-calculator', { amount: 25, period: 'hourly' }),
    { hourly: 25, daily: 200, weekly: 1000, monthly: 4333.33, annual: 52000 });
  assert.equal((await data('salary-calculator', { amount: 52000, period: 'annual' })).hourly, 25);
  assert.equal((await data('freelance-rate-calculator', { targetIncome: 80000, annualExpenses: 16000, billableHoursPerWeek: 25 })).hourlyRate, 80);
});

test('age uses UTC calendar dates', async () => {
  const age = await data('age-calculator', { birthDate: '1990-05-15', asOf: '2024-05-14' });
  assert.deepEqual([age.years, age.months, age.days], [33, 11, 29]);
  assert.equal(age.nextBirthday, '2024-05-15');
  const birthday = await data('age-calculator', { birthDate: '1990-05-15', asOf: '2024-05-15' });
  assert.deepEqual([birthday.years, birthday.months, birthday.days], [34, 0, 0]);
  // 2000 was a leap year: 366 days to 2001-01-01.
  assert.equal((await data('age-calculator', { birthDate: '2000-01-01', asOf: '2001-01-01' })).totalDays, 366);
  const leap = await data('age-calculator', { birthDate: '2000-02-29', asOf: '2001-02-28' });
  assert.deepEqual([leap.years, leap.months, leap.days], [1, 0, 0]);
  const monthEnd = await data('age-calculator', { birthDate: '2024-01-31', asOf: '2024-03-01' });
  assert.deepEqual([monthEnd.years, monthEnd.months, monthEnd.days], [0, 1, 1]);
  assert.equal((await data('age-calculator', { birthDate: '2000-01-01', asOf: '2000-01-02T23:30:00-02:00' })).totalDays, 2);
  assert.match((await call('age-calculator', { birthDate: '2000-01-01', asOf: '2001-02-02' })).text, /^1 year, 1 month, 1 day\n/);
  assert.equal(typeof (await data('age-calculator', { birthDate: '2000-01-01' })).years, 'number');
  for (const bad of ['2023-02-29', '15/05/1990', '1990-13-01', 'yesterday']) {
    await assert.rejects(call('age-calculator', { birthDate: bad, asOf: '2024-01-01' }), ToolError, bad);
  }
  await assert.rejects(call('age-calculator', { birthDate: '2024-01-02', asOf: '2024-01-01' }), ToolError);
});

test('health, pace, fuel and electricity', async () => {
  const bmi = await data('bmi-calculator', { weight: 81, height: 180 });
  assert.equal(bmi.bmi, 25);
  assert.equal(bmi.category, 'overweight');
  assert.equal((await data('bmi-calculator', { weight: 50, height: 180 })).category, 'underweight');
  assert.equal((await data('bmi-calculator', { weight: 70, height: 175 })).bmi, 22.8571428571);
  await assert.rejects(call('bmi-calculator', { weight: 70, height: 0 }), ToolError);
  // Mifflin-St Jeor: 10*70 + 6.25*175 - 5*30 + 5 = 1648.75, x 1.55 = 2555.5625, given in whole kcal; women: -161 instead of +5.
  assert.deepEqual(await data('calorie-calculator', { sex: 'male', weightKg: 70, heightCm: 175, age: 30, activity: 'moderate' }),
    { bmr: 1649, tdee: 2556, activityFactor: 1.55 });
  assert.equal((await data('calorie-calculator', { sex: 'female', weightKg: 70, heightCm: 175, age: 30 })).bmr, 1483);
  // The equation is for adults.
  await assert.rejects(call('calorie-calculator', { sex: 'male', weightKg: 40, heightCm: 150, age: 12 }), /18 or more/);
  const pace = await data('pace-calculator', { distance: 10, time: '50:00' });
  assert.equal(pace.pacePerKm, '5:00');
  assert.equal(pace.pacePerMile, '8:03');
  assert.equal(pace.speedKmh, 12);
  assert.equal((await data('pace-calculator', { distance: 26.2, time: '3:29:36', unit: 'mi' })).pacePerMile, '8:00');
  await assert.rejects(call('pace-calculator', { distance: 10, time: '50' }), ToolError);
  await assert.rejects(call('pace-calculator', { distance: 10, time: '1:75:00' }), ToolError);
  await assert.rejects(call('pace-calculator', { distance: 0, time: '50:00' }), ToolError);
  assert.equal((await data('fuel-cost-calculator', { distance: 500, efficiency: 6, fuelPrice: 1.8 })).cost, 54);
  assert.equal((await data('fuel-cost-calculator', { distance: 300, efficiency: 30, fuelPrice: 4, efficiencyUnit: 'mpg' })).cost, 40);
  assert.equal((await data('fuel-cost-calculator', { distance: 300, efficiency: 15, fuelPrice: 2, efficiencyUnit: 'km-per-l' })).fuelUsed, 20);
  assert.deepEqual(await data('electricity-cost-calculator', { powerWatts: 1000, hoursPerDay: 2, pricePerKwh: 0.25 }),
    { cost: 15, energyKwh: 60, costPerDay: 0.5, costPerYear: 182.5 });
  await assert.rejects(call('electricity-cost-calculator', { powerWatts: 1000, hoursPerDay: 25, pricePerKwh: 0.25 }), ToolError);
});

test('screen, print and layout', async () => {
  const ratio = await data('aspect-ratio', { width: 1920, height: 1080, targetWidth: 1280 });
  assert.equal(ratio.ratio, '16:9');
  assert.equal(ratio.heightForTargetWidth, 720);
  assert.equal((await data('aspect-ratio', { width: 2.5, height: 1 })).ratio, '5:2');
  await assert.rejects(call('aspect-ratio', { width: 0, height: 1080 }), ToolError);
  const print = await data('dpi-calculator', { widthPx: 3000, heightPx: 2400 });
  assert.deepEqual([print.widthIn, print.heightIn, print.widthCm, print.megapixels], [10, 8, 25.4, 7.2]);
  const pixels = await data('resolution-calculator', { width: 8, height: 10 });
  assert.deepEqual([pixels.widthPx, pixels.heightPx], [2400, 3000]);
  const a4 = await data('resolution-calculator', { width: 210, height: 297, unit: 'mm' });
  assert.deepEqual([a4.widthPx, a4.heightPx], [2480, 3508]);
  assert.equal((await data('golden-ratio', { value: 100 })).larger, 161.803398875);
  assert.deepEqual(await data('grid-calculator', { value: 30 }), { nearest: 32, down: 24, up: 32, onGrid: false, steps: 4, base: 8 });
  assert.deepEqual(await data('grid-calculator', { value: 20 }), { nearest: 24, down: 16, up: 24, onGrid: false, steps: 3, base: 8 });
  assert.equal((await data('grid-calculator', { value: 48 })).onGrid, true);
  assert.deepEqual(await data('px-to-rem', { value: 24 }), { px: 24, rem: 1.5, em: 1.5, base: 16 });
  assert.deepEqual(await data('px-to-rem', { value: 2, from: 'rem', base: 10 }), { px: 20, rem: 2, em: 2, base: 10 });
  assert.deepEqual(await data('viewport-calculator', { value: 50, from: 'vw' }),
    { px: 960, vw: 50, vh: 88.8888888889, vmin: 88.8888888889, vmax: 50 });
  assert.equal((await data('viewport-calculator', { value: 540, viewportWidth: 1080, viewportHeight: 1920 })).vmin, 50);
});

test('concrete-calculator: the note gives the bag yield that the bag count uses', async () => {
  const cube = await data('concrete-calculator', { length: 1, width: 1, thickness: 100, wastePercent: 0 });
  assert.equal(cube.cubicMetres, 1);
  // An 80 lb bag makes 0.6 cubic feet, so 25 kg makes 0.0117 m³ and a cubic metre takes 86 bags.
  const stated = Number(/\(([\d.]+) m³ per 25 kg\)/.exec(cube.note)![1]);
  assert.equal(stated, 0.0117);
  assert.equal(cube.bags['25kg'], 86);
  assert.equal(Math.ceil(1 / stated), cube.bags['25kg']);
});
