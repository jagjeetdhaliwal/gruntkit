import type { Engine, ToolResult } from '../../registry.ts';
import { ceilUp, clean, integer, money, need, nonNegative, num, optNum, out, positive, rounded, roundTo, sharesText, splitCents } from './util.ts';
import { ceilDiv, centsTimes, div, exact, fx, levelFactor, mul, num as numCents, ONE, pct, perPeriod, powReal, rateFx, round, toCents, type Fx } from '../money/fixed.ts';

/**
 * A number as typed, as an exact fixed-point decimal (so 0.1 is one tenth and 19999.99 has its
 * cents), after checking that the plain floating-point result is finite (so 1e308 x 1e10 is refused
 * as before rather than carried as a huge exact number).
 */
function exactIn(value: number, ...checks: number[]): Fx {
  need(checks.every(Number.isFinite), 'The result is not a finite number; check that the inputs are in a sensible range');
  return fx(value);
}
/** An exact amount rounded half away from zero to the cent, as a number. */
const cent = (a: Fx): number => round(a, 2);
/** Round an exact amount to the cent, keeping it exact. */
const toCent = (a: Fx): Fx => fx(round(a, 2));
/** Cents with two decimals, for text: 119910n is "1199.10". */
const cents2 = (c: bigint): string => `${c < 0n ? '-' : ''}${(c < 0n ? -c : c) / 100n}.${((c < 0n ? -c : c) % 100n).toString().padStart(2, '0')}`;

/** A result whose text shows the money amounts named in `amounts` with two decimals (1199.10); the data keeps plain numbers. */
function moneyText(record: Record<string, unknown>, amounts: string[]): ToolResult {
  const result = out(record);
  const shown = Object.fromEntries(Object.entries(record).map(([key, value]) =>
    [key, typeof value === 'number' && amounts.includes(key) && Math.abs(value) < 1e15 ? value.toFixed(2) : value]));
  return { ...result, text: out(shown).text };
}

/**
 * The level monthly payment, worked out exactly and rounded up to the cent (as lenders do, so the
 * payments always clear the loan in time), and the totals of paying it: each month's interest is the
 * balance times rate / 12, rounded to the cent, and the last payment is whatever clears the balance.
 * So the totals agree with the payment shown. Rounding to the nearest cent could leave a payment
 * below what is needed, and then most of the principal would fall due in the last month.
 */
function amortised(principal: Fx, annualRatePercent: number, months: number) {
  need(months <= 1200, '"months" must be at most 1200 (100 years)');
  const owed = toCents(principal);
  need(owed > 0n, 'The loan amount must be at least 0.01');
  const rate = perPeriod(pct(annualRatePercent), 12);
  const { num: factorNum, den: factorDen } = levelFactor(rate, months);
  // The payment is the level payment to the nearest cent, as lenders quote it, with the last payment adjusted to
  // clear the balance. When rounding down would pile a large remainder onto that last payment (a long loan whose
  // payment barely covers the interest), it is rounded up instead, which can pay the loan off a few months early.
  const schedule = (monthly: bigint) => {
    let balance = owed;
    let total = 0n;
    let last = 0n;
    let paid = 0;
    while (balance > 0n) {
      paid++;
      balance += centsTimes(balance, rate);
      last = paid === months || balance <= monthly ? balance : monthly;
      balance -= last;
      total += last;
    }
    return { monthly, total, last, paid };
  };
  const nearest = schedule((2n * owed * factorNum + factorDen) / (2n * factorDen));
  const roundedUp = nearest.last * 2n > nearest.monthly * 3n;
  const { monthly, total, last, paid } = roundedUp ? schedule(ceilDiv(owed * factorNum, factorDen)) : nearest;
  return {
    monthlyPayment: numCents(monthly), finalPayment: last === monthly ? undefined : numCents(last),
    paymentsMade: paid < months ? paid : undefined, totalPaid: numCents(total), totalInterest: numCents(total - owed),
    basis: `totalPaid = the payment rounded ${roundedUp ? 'up to the cent' : 'to the nearest cent'} each month, with the last one adjusted to clear the balance (${paid === 1 ? `one payment of ${cents2(last)}` : `${paid - 1} × ${cents2(monthly)} + ${cents2(last)}`}${paid < months ? `, paid off after ${paid} of ${months} months` : ''}); interest is charged monthly at rate / 12 and rounded to the cent`,
  };
}

const LOAN_AMOUNTS = ['monthlyPayment', 'finalPayment', 'totalPaid', 'totalInterest', 'principal'];

export const loan: Engine = {
  id: 'calc-loan',
  formula: {
    lines: ['M = P × r ÷ (1 − (1 + r)^−n)', 'r = R ÷ 100 ÷ 12'],
    where: { M: 'the monthly payment', P: 'the amount borrowed', r: 'the interest rate for one month, as a fraction', R: 'the annual interest rate in percent', n: 'the number of monthly payments' },
    assumes: [
      'Interest is charged every month, at one twelfth of the annual rate.',
      'Every payment is the same, rounded to the cent, and the last one clears whatever is left.',
      'With no interest (R = 0) the payment is P ÷ n.',
    ],
    inputs: { P: 'principal', R: 'annualRatePercent', n: 'months' },
    results: { M: 'monthlyPayment' },
    within: 0.01,
    cases: [{ principal: 20000, annualRatePercent: 6.5, months: 60 }, { principal: 250000, annualRatePercent: 4.2, months: 360 }],
    covers: (args) => args.annualRatePercent > 0,
  },
  params: {
    principal: num('Amount borrowed.'),
    annualRatePercent: num('Nominal annual interest rate in percent (for example 6.5).'),
    months: num('Number of monthly payments.'),
  },
  run({ principal, annualRatePercent, months }) {
    positive('principal', principal);
    nonNegative('annualRatePercent', annualRatePercent);
    integer('months', months);
    positive('months', months);
    return moneyText({ ...amortised(exactIn(principal), annualRatePercent, months), principal, months }, LOAN_AMOUNTS);
  },
};

export const mortgage: Engine = {
  id: 'calc-mortgage',
  formula: {
    lines: ['M = L × r ÷ (1 − (1 + r)^−n)', 'L = H − D', 'r = R ÷ 100 ÷ 12', 'n = Y × 12'],
    where: {
      M: 'the monthly payment of principal and interest', L: 'the amount borrowed', H: 'the home price', D: 'the down payment',
      r: 'the interest rate for one month, as a fraction', R: 'the annual interest rate in percent', n: 'the number of monthly payments', Y: 'the loan term in years',
    },
    assumes: [
      'The payment covers principal and interest only: property tax, insurance and fees are not in it.',
      'Interest is charged every month, at one twelfth of the annual rate, and the rate never changes.',
      'Every payment is the same, rounded to the cent, and the last one clears whatever is left.',
    ],
    inputs: { H: 'homePrice', D: 'downPayment', R: 'annualRatePercent', Y: 'years' },
    results: { M: 'monthlyPayment', L: 'loanAmount' },
    within: 0.01,
    cases: [{ homePrice: 400000, downPayment: 80000, annualRatePercent: 6.5, years: 30 }, { homePrice: 250000, downPayment: 25000, annualRatePercent: 3.9, years: 15 }],
    covers: (args) => args.annualRatePercent > 0,
  },
  params: {
    homePrice: num('Purchase price of the property.'),
    downPayment: num('Amount paid up front.', 0),
    annualRatePercent: num('Nominal annual interest rate in percent.'),
    years: num('Loan term in years.', 30),
  },
  run({ homePrice, downPayment, annualRatePercent, years }) {
    positive('homePrice', homePrice);
    nonNegative('downPayment', downPayment);
    need(downPayment < homePrice, '"downPayment" must be less than "homePrice"');
    nonNegative('annualRatePercent', annualRatePercent);
    const months = years * 12;
    need(Number.isInteger(months) && months > 0, '"years" must give a whole number of months greater than 0 (for example 15, 30 or 12.5)');
    const principal = exactIn(homePrice) - fx(downPayment);
    return moneyText({
      ...amortised(principal, annualRatePercent, months),
      loanAmount: exact(principal), downPaymentPercent: clean((downPayment / homePrice) * 100), months,
    }, [...LOAN_AMOUNTS, 'loanAmount']);
  },
};

export const compoundInterest: Engine = {
  id: 'calc-compound-interest',
  formula: {
    lines: ['A = P × (1 + i)^N + C × ((1 + i)^N − 1) ÷ i', 'i = R ÷ 100 ÷ m', 'N = m × t'],
    where: {
      A: 'the final amount', P: 'the starting amount', C: 'the amount added at the end of every compounding period',
      i: 'the interest rate for one compounding period, as a fraction', R: 'the annual interest rate in percent',
      m: 'the number of times interest is compounded in a year', N: 'the number of compounding periods', t: 'the time in years',
    },
    assumes: [
      'Interest is added m times a year, each time at one m-th of the annual rate.',
      'The rate stays the same for the whole time.',
      'Each added amount goes in at the end of a compounding period, so it earns nothing in that period.',
    ],
    inputs: { P: 'principal', C: 'contribution', R: 'annualRatePercent', m: 'compoundsPerYear', t: 'years' },
    results: { A: 'finalAmount' },
    within: 0.005,
    cases: [{ principal: 1000, annualRatePercent: 5, years: 10 }, { principal: 5000, annualRatePercent: 4, years: 3, compoundsPerYear: 4, contribution: 250 }, { principal: 2500, annualRatePercent: 7.5, years: 20, compoundsPerYear: 1 }],
    covers: (args) => args.annualRatePercent !== 0,
  },
  params: {
    principal: num('Starting amount.'),
    annualRatePercent: num('Nominal annual interest rate in percent.'),
    years: num('How long the money is invested, in years.'),
    compoundsPerYear: num('Compounding periods per year (1 yearly, 4 quarterly, 12 monthly, 365 daily).', 12),
    contribution: num('Amount added at the end of every compounding period.', 0),
  },
  run({ principal, annualRatePercent, years, compoundsPerYear, contribution }) {
    nonNegative('principal', principal);
    nonNegative('years', years);
    nonNegative('contribution', contribution);
    integer('compoundsPerYear', compoundsPerYear);
    positive('compoundsPerYear', compoundsPerYear);
    need(annualRatePercent > -100 * compoundsPerYear, '"annualRatePercent" is too negative: the rate per period must be above -100%');
    const i = annualRatePercent / 100 / compoundsPerYear;
    const periods = clean(years * compoundsPerYear);
    need(contribution === 0 || Number.isInteger(periods), 'With a contribution, "years" times "compoundsPerYear" must be a whole number of periods');
    // The floating-point result only checks the size; the amounts are exact decimals (the whole
    // periods by repeated squaring at 30 places), so large amounts keep their cents.
    const growthFloat = Math.pow(1 + i, periods);
    exactIn(principal, principal * growthFloat, contribution * growthFloat * periods);
    const rate = rateFx(perPeriod(pct(annualRatePercent), compoundsPerYear));
    const growth = powReal(ONE + rate, periods);
    const p = fx(principal);
    const c = fx(contribution);
    const fromContributions = rate === 0n ? c * BigInt(periods) : div(mul(c, growth - ONE), rate);
    const finalAmount = mul(p, growth) + fromContributions;
    const totalContributions = Number.isInteger(periods) ? c * BigInt(periods) : 0n;
    const final = fx(round(finalAmount, 2));
    return moneyText({
      finalAmount: cent(final), interestEarned: cent(final - p - totalContributions),
      totalContributions: cent(totalContributions), effectiveAnnualRatePercent: clean((Math.pow(1 + i, compoundsPerYear) - 1) * 100),
    }, ['finalAmount', 'interestEarned', 'totalContributions']);
  },
};

export const simpleInterest: Engine = {
  id: 'calc-simple-interest',
  formula: {
    lines: ['I = P × R × t ÷ 100', 'A = P + I'],
    where: { I: 'the interest', A: 'the amount with its interest', P: 'the starting amount', R: 'the annual interest rate in percent', t: 'the time in years' },
    assumes: ['Interest is worked out on the starting amount only: it is never added to it, so there is no compounding.'],
    inputs: { P: 'principal', R: 'annualRatePercent', t: 'years' },
    results: { I: 'interest', A: 'total' },
    within: 0.005,
    cases: [{ principal: 1000, annualRatePercent: 5, years: 3 }, { principal: 7500, annualRatePercent: 3.25, years: 1.5 }],
  },
  params: { principal: num('Starting amount.'), annualRatePercent: num('Annual interest rate in percent.'), years: num('Time in years.') },
  run({ principal, annualRatePercent, years }) {
    nonNegative('years', years);
    const interest = (principal * annualRatePercent * years) / 100;
    return moneyText({ interest: money(interest), total: money(principal + interest) }, ['interest', 'total']);
  },
};

export const cagr: Engine = {
  id: 'calc-cagr',
  formula: {
    lines: ['CAGR = ((E ÷ S)^(1 ÷ t) − 1) × 100', 'G = (E ÷ S − 1) × 100'],
    where: { CAGR: 'the compound annual growth rate in percent', G: 'the growth over the whole time in percent', E: 'the value at the end', S: 'the value at the start', t: 'the number of years' },
    assumes: ['The rate is the one steady yearly rate that turns the start value into the end value: the ups and downs in between do not count.'],
    inputs: { E: 'endValue', S: 'startValue', t: 'years' },
    results: { CAGR: 'cagrPercent', G: 'totalGrowthPercent' },
    cases: [{ startValue: 1000, endValue: 2000, years: 5 }, { startValue: 12500, endValue: 9800, years: 3 }],
  },
  params: { startValue: num('Value at the start; must be greater than 0.'), endValue: num('Value at the end; 0 or greater.'), years: num('Number of years between the two values.') },
  run({ startValue, endValue, years }) {
    positive('startValue', startValue);
    nonNegative('endValue', endValue);
    positive('years', years);
    return out({
      cagrPercent: clean((Math.pow(endValue / startValue, 1 / years) - 1) * 100),
      totalGrowthPercent: clean((endValue / startValue - 1) * 100),
    });
  },
};

export const sip: Engine = {
  id: 'calc-sip',
  formula: {
    lines: ['FV = P × ((1 + i)^n − 1) ÷ i × (1 + i)', 'i = R ÷ 100 ÷ 12', 'n = Y × 12'],
    where: { FV: 'the value at the end', P: 'the amount invested every month', i: 'the return for one month, as a fraction', R: 'the expected annual return in percent', n: 'the number of monthly instalments', Y: 'the investment period in years' },
    assumes: [
      'Each instalment is paid at the start of its month.',
      'The return is the same every month, one twelfth of the annual rate, and is compounded monthly.',
    ],
    inputs: { P: 'monthlyInvestment', R: 'annualRatePercent', Y: 'years' },
    results: { FV: 'futureValue' },
    within: 0.005,
    cases: [{ monthlyInvestment: 5000, annualRatePercent: 12, years: 10 }, { monthlyInvestment: 250, annualRatePercent: 7, years: 25 }],
    covers: (args) => args.annualRatePercent > 0,
  },
  params: {
    monthlyInvestment: num('Amount invested at the start of every month.'),
    annualRatePercent: num('Expected annual return in percent.'),
    years: num('Investment period in years.'),
  },
  run({ monthlyInvestment, annualRatePercent, years }) {
    positive('monthlyInvestment', monthlyInvestment);
    nonNegative('annualRatePercent', annualRatePercent);
    const months = years * 12;
    need(Number.isInteger(months) && months > 0, '"years" must give a whole number of months greater than 0');
    const i = annualRatePercent / 1200;
    const futureValue = i === 0 ? monthlyInvestment * months : monthlyInvestment * ((Math.pow(1 + i, months) - 1) / i) * (1 + i);
    const invested = monthlyInvestment * months;
    return moneyText({ futureValue: money(futureValue), totalInvested: money(invested), estimatedReturns: money(futureValue - invested), months }, ['futureValue', 'totalInvested', 'estimatedReturns']);
  },
};

export const savingsGoal: Engine = {
  id: 'calc-savings-goal',
  formula: {
    lines: ['D = (G − S × (1 + i)^n) × i ÷ ((1 + i)^n − 1)', 'i = R ÷ 100 ÷ 12'],
    where: { D: 'the amount to save each month', G: 'the goal', S: 'the amount already saved', i: 'the interest rate for one month, as a fraction', R: 'the annual interest rate in percent', n: 'the number of months' },
    assumes: [
      'Each deposit is made at the end of its month, and interest is compounded monthly.',
      'The deposit is rounded up to the cent, so the goal is reached.',
      'With no interest (R = 0) the deposit is (G − S) ÷ n.',
    ],
    inputs: { G: 'goal', S: 'currentSavings', R: 'annualRatePercent', n: 'months' },
    results: { D: 'monthlyContribution' },
    within: 0.01,
    cases: [{ goal: 10000, months: 24, currentSavings: 1500, annualRatePercent: 4 }, { goal: 50000, months: 60, annualRatePercent: 3.5 }],
    covers: (args) => args.annualRatePercent > 0 && args.goal > args.currentSavings * (1 + args.annualRatePercent / 1200) ** args.months,
  },
  params: {
    goal: num('Target amount.'),
    months: num('Number of months to reach it.'),
    currentSavings: num('Amount already saved.', 0),
    annualRatePercent: num('Annual interest rate in percent, compounded monthly.', 0),
  },
  run({ goal, months, currentSavings, annualRatePercent }) {
    positive('goal', goal);
    integer('months', months);
    positive('months', months);
    nonNegative('currentSavings', currentSavings);
    nonNegative('annualRatePercent', annualRatePercent);
    const i = annualRatePercent / 1200;
    const growth = Math.pow(1 + i, months);
    const shortfall = goal - currentSavings * growth;
    const exactMonthly = shortfall <= 0 ? 0 : i === 0 ? shortfall / months : (shortfall * i) / (growth - 1);
    // Round the deposit up to the cent, so paying it reaches the goal, then work every total from that deposit.
    const monthly = ceilUp(exactMonthly * 100) / 100 + 0;
    const deposits = monthly * months;
    const finalBalance = currentSavings * growth + (i === 0 ? deposits : (monthly * (growth - 1)) / i);
    return moneyText({
      monthlyContribution: monthly, totalContributions: money(deposits),
      interestEarned: money(finalBalance - currentSavings - deposits), finalBalance: money(finalBalance),
      alreadyOnTrack: shortfall <= 0,
    }, ['monthlyContribution', 'totalContributions', 'interestEarned', 'finalBalance']);
  },
};

export const inflation: Engine = {
  id: 'calc-inflation',
  formula: {
    lines: ['F = A × (1 + R ÷ 100)^t', 'V = A ÷ (1 + R ÷ 100)^t'],
    where: { F: 'what the same goods cost after t years', V: 'what the amount buys after t years, in today’s money', A: 'the amount of money today', R: 'the annual inflation rate in percent', t: 'the number of years' },
    assumes: ['Inflation is the same every year.'],
    inputs: { A: 'amount', R: 'annualRatePercent', t: 'years' },
    results: { F: 'futureCost', V: 'purchasingPower' },
    within: 0.005,
    cases: [{ amount: 1000, annualRatePercent: 3, years: 10 }, { amount: 45000, annualRatePercent: 2.4, years: 25 }],
  },
  params: { amount: num('Amount of money today.'), annualRatePercent: num('Assumed constant annual inflation rate in percent.'), years: num('Number of years.') },
  run({ amount, annualRatePercent, years }) {
    nonNegative('amount', amount);
    need(annualRatePercent > -100, '"annualRatePercent" must be greater than -100');
    nonNegative('years', years);
    const factor = Math.pow(1 + annualRatePercent / 100, years);
    return rounded({ futureCost: money(amount * factor), purchasingPower: money(amount / factor), cumulativeInflationPercent: clean((factor - 1) * 100) }, { cumulativeInflationPercent: 2 });
  },
};

export const discount: Engine = {
  id: 'calc-discount',
  formula: {
    lines: ['saved = price × discount ÷ 100', 'final = price − saved'],
    where: { saved: 'the amount taken off', final: 'the price you pay', price: 'the original price', discount: 'the discount in percent' },
    assumes: ['The amount taken off is rounded to the cent.'],
    inputs: { price: 'price', discount: 'discountPercent' },
    results: { saved: 'saved', final: 'finalPrice' },
    within: 0.01,
    cases: [{ price: 80, discountPercent: 25 }, { price: 249.99, discountPercent: 15 }],
  },
  params: { price: num('Original price.'), discountPercent: num('Discount in percent, 0 to 100.') },
  run({ price, discountPercent }) {
    nonNegative('price', price);
    need(discountPercent >= 0 && discountPercent <= 100, '"discountPercent" must be between 0 and 100');
    const p = exactIn(price, price * discountPercent);
    const saved = toCent(mul(p, pct(discountPercent)));
    return out({ finalPrice: cent(p - saved), saved: cent(saved) });
  },
};

export const vat: Engine = {
  id: 'calc-vat',
  formula: [
    {
      title: 'Adding tax to a price',
      when: { amountIncludesTax: false },
      lines: ['gross = net × (1 + rate ÷ 100)', 'tax = gross − net'],
      where: { gross: 'the price with tax', tax: 'the tax', net: 'the price before tax', rate: 'the tax rate in percent' },
      assumes: ['Net and gross are rounded to the cent, and the tax is the difference between them.'],
      inputs: { net: 'amount', rate: 'ratePercent' },
      results: { gross: 'gross', tax: 'tax' },
      within: 0.01,
      cases: [{ amount: 100, ratePercent: 20 }, { amount: 49.99, ratePercent: 7.5 }],
    },
    {
      title: 'Taking the tax out of a price that includes it',
      when: { amountIncludesTax: true },
      lines: ['net = gross ÷ (1 + rate ÷ 100)', 'tax = gross − net'],
      where: { net: 'the price before tax', tax: 'the tax', gross: 'the price with tax', rate: 'the tax rate in percent' },
      assumes: ['Net and gross are rounded to the cent, and the tax is the difference between them.'],
      inputs: { gross: 'amount', rate: 'ratePercent' },
      results: { net: 'net', tax: 'tax' },
      within: 0.01,
      cases: [{ amount: 120, ratePercent: 20, amountIncludesTax: true }, { amount: 53.74, ratePercent: 7.5, amountIncludesTax: true }],
    },
  ],
  params: {
    amount: num('The price.'),
    ratePercent: num('Tax rate in percent (for example 20).'),
    amountIncludesTax: { type: 'boolean', default: false, description: 'True when amount is the gross price and the tax should be extracted.' },
  },
  run({ amount, ratePercent, amountIncludesTax }) {
    nonNegative('ratePercent', ratePercent);
    const a = exactIn(amount, amount * (1 + ratePercent / 100));
    const factor = ONE + pct(ratePercent);
    const net = amountIncludesTax ? div(a, factor) : a;
    const gross = amountIncludesTax ? a : mul(a, factor);
    // Net and gross are rounded to the cent; the tax is the difference, so the parts add up.
    const netCents = toCent(net);
    const grossCents = toCent(gross);
    return out({ net: cent(netCents), tax: cent(grossCents - netCents), gross: cent(grossCents) });
  },
};

export const tip: Engine = {
  id: 'calc-tip',
  formula: {
    lines: ['tip = bill × rate ÷ 100', 'total = bill + tip', 'each = total ÷ people'],
    where: { tip: 'the tip', total: 'the bill with the tip', each: 'what each person pays', bill: 'the bill before the tip', rate: 'the tip in percent', people: 'the number of people sharing the total' },
    assumes: [
      'The tip is worked out on the bill as you enter it, whether or not that includes tax.',
      'Amounts are rounded to the cent; when the total does not divide evenly, some people pay one cent more.',
    ],
    inputs: { bill: 'bill', rate: 'tipPercent', people: 'people' },
    results: { tip: 'tip', total: 'total', each: 'perPerson' },
    within: 0.01,
    cases: [{ bill: 80, tipPercent: 15, people: 4 }, { bill: 54.5, tipPercent: 20, people: 2 }, { bill: 120, tipPercent: 18, people: 3 }, { bill: 36.4, tipPercent: 12.5 }],
  },
  params: { bill: num('Bill amount before the tip.'), tipPercent: num('Tip in percent.', 15), people: num('Number of people sharing the total.', 1) },
  run({ bill, tipPercent, people }) {
    nonNegative('bill', bill);
    nonNegative('tipPercent', tipPercent);
    need(Number.isInteger(people) && people >= 1 && people <= 10000, '"people" must be a whole number from 1 to 10000');
    const tipAmount = money((bill * tipPercent) / 100);
    const total = money(bill + tipAmount);
    const shares = splitCents(total, people, 'bill');
    const perPerson = shares.length === 1 ? shares[0]!.amount : undefined;
    const record = { tip: tipAmount, total, perPerson, shares: people > 1 ? shares : undefined };
    const { text, data } = moneyText({ ...record, shares: undefined }, ['tip', 'total', 'perPerson']);
    // The text gives an uneven split in words; the data keeps the shares array.
    return { text: perPerson === undefined ? `${text}\nsplit: ${sharesText(shares)}` : text, data: out(record).data };
  },
};

// Business formulas.

/** Refuse more hours in a week, or weeks in a year, than there are. */
function realWeek(hoursName: string, hours: number, weeksName: string, weeks: number): void {
  need(hours <= 168, `"${hoursName}" must be at most 168, the hours in a week`);
  need(weeks <= 52.18, `"${weeksName}" must be at most 52.18, the weeks in a year`);
}

export const breakEven: Engine = {
  id: 'calc-break-even',
  formula: {
    lines: ['Q = F ÷ (P − V)', 'S = Q × P'],
    where: { Q: 'the number of units to sell to break even', S: 'the sales at break-even', F: 'the fixed costs for the period', P: 'the selling price of one unit', V: 'the variable cost of one unit' },
    assumes: [
      'Every unit sells at the same price and costs the same to make.',
      'Fixed costs stay the same however many units are sold.',
      'Part of a unit cannot be sold, so the next whole number of units is given too.',
    ],
    inputs: { F: 'fixedCosts', P: 'pricePerUnit', V: 'variableCostPerUnit' },
    results: { Q: 'breakEvenUnits', S: 'breakEvenRevenue' },
    cases: [{ fixedCosts: 10000, pricePerUnit: 50, variableCostPerUnit: 30 }, { fixedCosts: 2750, pricePerUnit: 19.99, variableCostPerUnit: 7.4 }],
  },
  params: { fixedCosts: num('Total fixed costs for the period.'), pricePerUnit: num('Selling price per unit.'), variableCostPerUnit: num('Variable cost per unit.') },
  run({ fixedCosts, pricePerUnit, variableCostPerUnit }) {
    nonNegative('fixedCosts', fixedCosts);
    nonNegative('variableCostPerUnit', variableCostPerUnit);
    need(pricePerUnit > variableCostPerUnit, '"pricePerUnit" must be greater than "variableCostPerUnit", otherwise no volume breaks even');
    const margin = pricePerUnit - variableCostPerUnit;
    // Exact decimals throughout, rounded only for display: revenue is fixed x price / margin, not
    // the rounded unit count times the price.
    const fixedX = exactIn(fixedCosts, fixedCosts / margin, (fixedCosts / margin) * pricePerUnit);
    const marginX = fx(pricePerUnit) - fx(variableCostPerUnit);
    const unitsX = div(fixedX, marginX);
    const whole = unitsX / ONE + (unitsX % ONE > 0n ? 1n : 0n);
    return rounded({
      breakEvenUnits: exact(unitsX), wholeUnits: Number(whole), breakEvenRevenue: exact(div(mul(fixedX, fx(pricePerUnit)), marginX)),
      contributionMargin: exact(marginX), contributionMarginPercent: exact(div(marginX * 100n, fx(pricePerUnit))),
    }, { breakEvenUnits: 2, breakEvenRevenue: 2, contributionMargin: 2, contributionMarginPercent: 2 });
  },
};

export const commission: Engine = {
  id: 'calc-commission',
  formula: {
    lines: ['commission = sales × rate ÷ 100', 'rest = sales − commission'],
    where: { commission: 'the commission', rest: 'what is left of the sales after the commission', sales: 'the sales the commission is paid on', rate: 'the commission rate in percent' },
    assumes: ['One rate applies to all of the sales, and the commission is rounded to the cent.'],
    inputs: { sales: 'sales', rate: 'ratePercent' },
    results: { commission: 'commission', rest: 'salesAfterCommission' },
    within: 0.005,
    cases: [{ sales: 12000, ratePercent: 5 }, { sales: 3499.5, ratePercent: 7.25 }],
  },
  params: { sales: num('Sales amount the commission is paid on; 0 or more.'), ratePercent: num('Commission rate in percent, 0 to 100.') },
  run({ sales, ratePercent }) {
    nonNegative('sales', sales);
    need(ratePercent >= 0 && ratePercent <= 100, '"ratePercent" must be between 0 and 100');
    // The commission is rounded to the cent; what remains is the sale minus that commission, so the two add up to the sale.
    const s = exactIn(sales, (sales * ratePercent) / 100);
    const paid = toCent(mul(s, pct(ratePercent)));
    return out({ commission: cent(paid), salesAfterCommission: cent(s - paid) });
  },
};

/** top / bottom x scale, shown to 2 decimals; `share` marks a part of a whole, so a rate above 100% is refused. */
const rate = (id: string, top: string, bottom: string, topHelp: string, bottomHelp: string, key: string, scale: number, share = false): Engine => ({
  id,
  params: { [top]: num(topHelp), [bottom]: num(bottomHelp) },
  run(args) {
    nonNegative(top, args[top]);
    positive(bottom, args[bottom]);
    if (share) need(args[top] <= args[bottom], `"${top}" cannot be more than "${bottom}" (that would be a rate above 100%); check the two numbers`);
    return rounded({ [key]: clean((args[top] / args[bottom]) * scale) }, { [key]: 2 });
  },
});

export const conversionRate: Engine = {
  ...rate('calc-conversion-rate', 'conversions', 'visitors', 'Number of conversions; at most the number of visitors.', 'Number of visitors or sessions.', 'conversionRatePercent', 100, true),
  formula: {
    lines: ['rate = conversions ÷ visitors × 100'],
    where: { rate: 'the conversion rate in percent', conversions: 'the number of conversions', visitors: 'the number of visitors or sessions' },
    inputs: { conversions: 'conversions', visitors: 'visitors' },
    results: { rate: 'conversionRatePercent' },
    cases: [{ conversions: 50, visitors: 2000 }, { conversions: 37, visitors: 1260 }],
  },
};
export const cpc: Engine = {
  ...rate('calc-cpc', 'cost', 'clicks', 'Total ad spend.', 'Number of clicks.', 'cpc', 1),
  formula: {
    lines: ['CPC = cost ÷ clicks'],
    where: { CPC: 'the cost of one click', cost: 'the total ad spend', clicks: 'the number of clicks' },
    inputs: { cost: 'cost', clicks: 'clicks' },
    results: { CPC: 'cpc' },
    cases: [{ cost: 250, clicks: 400 }, { cost: 86.4, clicks: 135 }],
  },
};
export const cpm: Engine = {
  ...rate('calc-cpm', 'cost', 'impressions', 'Total ad spend.', 'Number of impressions.', 'cpm', 1000),
  formula: {
    lines: ['CPM = cost ÷ impressions × 1000'],
    where: { CPM: 'the cost of a thousand impressions', cost: 'the total ad spend', impressions: 'the number of impressions' },
    inputs: { cost: 'cost', impressions: 'impressions' },
    results: { CPM: 'cpm' },
    cases: [{ cost: 500, impressions: 125000 }, { cost: 86.4, impressions: 31000 }],
  },
};
export const ctr: Engine = {
  ...rate('calc-ctr', 'clicks', 'impressions', 'Number of clicks; at most the number of impressions.', 'Number of impressions.', 'ctrPercent', 100, true),
  formula: {
    lines: ['CTR = clicks ÷ impressions × 100'],
    where: { CTR: 'the click-through rate in percent', clicks: 'the number of clicks', impressions: 'the number of impressions' },
    inputs: { clicks: 'clicks', impressions: 'impressions' },
    results: { CTR: 'ctrPercent' },
    cases: [{ clicks: 240, impressions: 12000 }, { clicks: 37, impressions: 5400 }],
  },
};

export const roas: Engine = {
  id: 'calc-roas',
  formula: {
    lines: ['ROAS = revenue ÷ spend'],
    where: { ROAS: 'the return on ad spend: the revenue for each unit of money spent', revenue: 'the revenue that came from the ads', spend: 'the amount spent on the ads' },
    assumes: ['Only the ad spend counts as cost: the cost of the goods sold is not taken off.'],
    inputs: { revenue: 'revenue', spend: 'adSpend' },
    results: { ROAS: 'roas' },
    cases: [{ revenue: 5000, adSpend: 1250 }, { revenue: 1820, adSpend: 700 }],
  },
  params: { revenue: num('Revenue attributed to the ads; 0 or more.'), adSpend: num('Amount spent on the ads.') },
  run({ revenue, adSpend }) {
    nonNegative('revenue', revenue);
    positive('adSpend', adSpend);
    const value = clean(revenue / adSpend);
    // The ratio is text to read, so it is built from the value rounded to 2 decimals.
    return rounded({ roas: value, roasPercent: clean((revenue / adSpend) * 100), ratio: `${roundTo(value, 2)}:1` }, { roas: 2, roasPercent: 2 });
  },
};

export const roi: Engine = {
  id: 'calc-roi',
  formula: [
    {
      title: 'Return on investment',
      lines: ['ROI = (returned − invested) ÷ invested × 100', 'profit = returned − invested'],
      where: { ROI: 'the return on investment in percent', profit: 'the net profit', returned: 'the final value received back, the original amount included', invested: 'the amount invested' },
      inputs: { returned: 'returned', invested: 'invested' },
      results: { ROI: 'roiPercent', profit: 'netProfit' },
      cases: [{ invested: 1000, returned: 1250 }, { invested: 6400, returned: 5100 }],
    },
    {
      title: 'Annualised, when a holding period is given',
      lines: ['annual = ((returned ÷ invested)^(1 ÷ years) − 1) × 100'],
      where: { annual: 'the return for one year in percent', returned: 'the final value received back, the original amount included', invested: 'the amount invested', years: 'the holding period in years' },
      assumes: ['The return is compounded once a year, at the same rate every year.'],
      inputs: { returned: 'returned', invested: 'invested', years: 'years' },
      results: { annual: 'annualisedRoiPercent' },
      cases: [{ invested: 1000, returned: 1500, years: 3 }, { invested: 6400, returned: 5100, years: 2.5 }],
      covers: (args) => args.years !== undefined,
    },
  ],
  params: {
    invested: num('Amount invested (the cost).'),
    returned: num('Final value received back, including the original amount; 0 or more.'),
    years: optNum('Holding period in years; when given, the annualised ROI is also returned.'),
  },
  run({ invested, returned, years }) {
    positive('invested', invested);
    // Checked with or without years, so the same amounts are never valid in one case and refused in the other.
    nonNegative('returned', returned);
    const net = exactIn(returned, invested) - fx(invested);
    const result: Record<string, unknown> = { roiPercent: exact(div(net * 100n, fx(invested))), netProfit: exact(net) };
    if (years !== undefined) {
      positive('years', years);
      result.annualisedRoiPercent = clean((Math.pow(returned / invested, 1 / years) - 1) * 100);
    }
    return rounded(result, { roiPercent: 2, netProfit: 2, annualisedRoiPercent: 2 });
  },
};

export const revenue: Engine = {
  id: 'calc-revenue',
  formula: {
    lines: ['revenue = units × price'],
    where: { revenue: 'the revenue', units: 'the number of units sold', price: 'the selling price of one unit' },
    assumes: ['Every unit sells at the same price, with no discounts or returns.'],
    inputs: { units: 'unitsSold', price: 'pricePerUnit' },
    results: { revenue: 'revenue' },
    cases: [{ unitsSold: 150, pricePerUnit: 24.99 }, { unitsSold: 1200, pricePerUnit: 3.5 }],
  },
  params: { unitsSold: num('Number of units sold.'), pricePerUnit: num('Selling price per unit; 0 or more.') },
  run({ unitsSold, pricePerUnit }) {
    nonNegative('unitsSold', unitsSold);
    nonNegative('pricePerUnit', pricePerUnit);
    return rounded({ revenue: exact(mul(exactIn(unitsSold, unitsSold * pricePerUnit), fx(pricePerUnit))) }, { revenue: 2 });
  },
};

export const markup: Engine = {
  id: 'calc-markup',
  formula: [
    {
      title: 'From a markup',
      lines: ['price = cost × (1 + markup ÷ 100)', 'profit = price − cost', 'margin = profit ÷ price × 100'],
      where: { price: 'the selling price', profit: 'the profit on one item', margin: 'the profit as a percentage of the selling price', cost: 'the cost of the item', markup: 'the markup on cost in percent' },
      inputs: { cost: 'cost', markup: 'markupPercent' },
      results: { price: 'sellingPrice', profit: 'profit', margin: 'marginPercent' },
      cases: [{ cost: 40, markupPercent: 50 }, { cost: 12.8, markupPercent: 35 }],
      covers: (args) => args.markupPercent !== undefined && args.markupPercent > -100,
    },
    {
      title: 'From a selling price',
      lines: ['markup = (price − cost) ÷ cost × 100', 'margin = (price − cost) ÷ price × 100'],
      where: { markup: 'the profit as a percentage of the cost', margin: 'the profit as a percentage of the selling price', price: 'the selling price', cost: 'the cost of the item' },
      inputs: { cost: 'cost', price: 'sellingPrice' },
      results: { markup: 'markupPercent', margin: 'marginPercent' },
      cases: [{ cost: 40, sellingPrice: 60 }, { cost: 12.8, sellingPrice: 19.95 }],
      covers: (args) => args.sellingPrice !== undefined && args.sellingPrice > 0,
    },
  ],
  params: {
    cost: num('Cost of the item; must be greater than 0.'),
    markupPercent: optNum('Markup on cost in percent, -100 or more. Give this or sellingPrice.'),
    sellingPrice: optNum('Selling price, 0 or more. Give this or markupPercent.'),
  },
  run({ cost, markupPercent, sellingPrice }) {
    positive('cost', cost);
    need((markupPercent === undefined) !== (sellingPrice === undefined), 'Give exactly one of "markupPercent" or "sellingPrice"');
    // Below -100% the price would be negative, and a negative price turns the margin upside down.
    if (markupPercent !== undefined) need(markupPercent >= -100, '"markupPercent" must be -100 or more (a 100% markdown makes the price 0)');
    if (sellingPrice !== undefined) nonNegative('sellingPrice', sellingPrice);
    const c = exactIn(cost, sellingPrice ?? cost * (1 + markupPercent / 100));
    const price = sellingPrice !== undefined ? fx(sellingPrice) : mul(c, ONE + pct(markupPercent));
    const profit = price - c;
    return rounded({
      sellingPrice: exact(price), profit: exact(profit), markupPercent: exact(div(profit * 100n, c)),
      marginPercent: price !== 0n ? exact(div(profit * 100n, price)) : undefined,
    }, { sellingPrice: 2, profit: 2, markupPercent: 2, marginPercent: 2 });
  },
};

export const profitMargin: Engine = {
  id: 'calc-profit-margin',
  formula: {
    lines: ['margin = (revenue − cost) ÷ revenue × 100', 'markup = (revenue − cost) ÷ cost × 100', 'profit = revenue − cost'],
    where: { margin: 'the profit as a percentage of the revenue', markup: 'the profit as a percentage of the cost', profit: 'the profit', revenue: 'the revenue, or the selling price', cost: 'the total cost' },
    assumes: ['Margin is measured against the revenue and markup against the cost, so the same profit gives two different percentages.'],
    inputs: { revenue: 'revenue', cost: 'cost' },
    results: { margin: 'marginPercent', markup: 'markupPercent', profit: 'profit' },
    cases: [{ cost: 60, revenue: 100 }, { cost: 1340, revenue: 1675.5 }],
    covers: (args) => args.cost > 0,
  },
  params: { cost: num('Total cost.'), revenue: num('Revenue (selling price); must be greater than 0.') },
  run({ cost, revenue: income }) {
    nonNegative('cost', cost);
    positive('revenue', income);
    const c = exactIn(cost, income);
    const r = fx(income);
    const profit = r - c;
    return rounded({
      profit: exact(profit), marginPercent: exact(div(profit * 100n, r)),
      markupPercent: cost > 0 ? exact(div(profit * 100n, c)) : undefined,
    }, { profit: 2, marginPercent: 2, markupPercent: 2 });
  },
};

const PERIODS = ['hourly', 'daily', 'weekly', 'monthly', 'annual'] as const;

export const salary: Engine = {
  id: 'calc-salary',
  formula: [
    {
      title: 'From an hourly wage',
      when: { period: 'hourly' },
      lines: ['annual = hourly × hours × weeks', 'monthly = annual ÷ 12', 'weekly = annual ÷ weeks', 'daily = annual ÷ (days × weeks)'],
      where: { annual: 'the pay for a year', monthly: 'the pay for a month', weekly: 'the pay for a week', daily: 'the pay for a day', hourly: 'the pay for an hour', hours: 'the hours worked in a week', weeks: 'the paid weeks in a year', days: 'the days worked in a week' },
      assumes: ['Every week has the same hours and every paid week counts, with no overtime, tax or deductions.', 'A month is one twelfth of a year.'],
      inputs: { hourly: 'amount', hours: 'hoursPerWeek', weeks: 'weeksPerYear', days: 'daysPerWeek' },
      results: { annual: 'annual', monthly: 'monthly', weekly: 'weekly', daily: 'daily' },
      within: 0.005,
      cases: [{ amount: 25, period: 'hourly' }, { amount: 18.5, period: 'hourly', hoursPerWeek: 37.5, weeksPerYear: 48, daysPerWeek: 4 }],
    },
    {
      title: 'From a yearly salary',
      when: { period: 'annual' },
      lines: ['hourly = annual ÷ (hours × weeks)', 'monthly = annual ÷ 12', 'weekly = annual ÷ weeks', 'daily = annual ÷ (days × weeks)'],
      where: { hourly: 'the pay for an hour', monthly: 'the pay for a month', weekly: 'the pay for a week', daily: 'the pay for a day', annual: 'the pay for a year', hours: 'the hours worked in a week', weeks: 'the paid weeks in a year', days: 'the days worked in a week' },
      assumes: ['Every week has the same hours and every paid week counts, with no overtime, tax or deductions.', 'A month is one twelfth of a year.'],
      inputs: { annual: 'amount', hours: 'hoursPerWeek', weeks: 'weeksPerYear', days: 'daysPerWeek' },
      results: { hourly: 'hourly', monthly: 'monthly', weekly: 'weekly', daily: 'daily' },
      within: 0.005,
      cases: [{ amount: 52000, period: 'annual' }, { amount: 38500, period: 'annual', hoursPerWeek: 37.5, weeksPerYear: 48, daysPerWeek: 4 }],
    },
  ],
  params: {
    amount: num('The pay amount; 0 or more.'),
    period: { type: 'enum', values: PERIODS, required: true, description: 'The period that amount is paid for.' },
    hoursPerWeek: num('Hours worked per week, up to 168.', 40),
    weeksPerYear: num('Paid weeks per year, up to 52.18.', 52),
    daysPerWeek: num('Days worked per week, up to 7.', 5),
  },
  run({ amount, period, hoursPerWeek, weeksPerYear, daysPerWeek }) {
    nonNegative('amount', amount);
    positive('hoursPerWeek', hoursPerWeek);
    positive('weeksPerYear', weeksPerYear);
    positive('daysPerWeek', daysPerWeek);
    realWeek('hoursPerWeek', hoursPerWeek, 'weeksPerYear', weeksPerYear);
    need(daysPerWeek <= 7, '"daysPerWeek" must be at most 7');
    const perYear: Record<string, number> = {
      hourly: hoursPerWeek * weeksPerYear, daily: daysPerWeek * weeksPerYear, weekly: weeksPerYear, monthly: 12, annual: 1,
    };
    const annual = amount * perYear[period]!;
    return out(Object.fromEntries(PERIODS.map((p) => [p, money(annual / perYear[p]!)])));
  },
};

export const freelanceRate: Engine = {
  id: 'calc-freelance-rate',
  formula: {
    lines: ['rate = (income + costs) ÷ (hours × weeks)', 'day = rate × 8'],
    where: { rate: 'the hourly rate to charge', day: 'the rate for a day of 8 hours', income: 'the income you want to keep in a year', costs: 'the business costs in a year', hours: 'the hours a week you can bill to clients', weeks: 'the weeks worked in a year' },
    assumes: ['Every billable hour is paid for, and tax is not taken off.'],
    inputs: { income: 'targetIncome', costs: 'annualExpenses', hours: 'billableHoursPerWeek', weeks: 'weeksPerYear' },
    results: { rate: 'hourlyRate', day: 'dayRate8h' },
    within: 0.01,
    cases: [{ targetIncome: 60000, annualExpenses: 8000, billableHoursPerWeek: 25 }, { targetIncome: 42000, billableHoursPerWeek: 30, weeksPerYear: 44 }],
  },
  params: {
    targetIncome: num('Income you want to keep per year.'),
    annualExpenses: num('Business costs per year.', 0),
    billableHoursPerWeek: num('Hours per week you can bill to clients, up to 168.'),
    weeksPerYear: num('Weeks worked per year, up to 52.18.', 48),
  },
  run({ targetIncome, annualExpenses, billableHoursPerWeek, weeksPerYear }) {
    nonNegative('targetIncome', targetIncome);
    nonNegative('annualExpenses', annualExpenses);
    positive('billableHoursPerWeek', billableHoursPerWeek);
    positive('weeksPerYear', weeksPerYear);
    realWeek('billableHoursPerWeek', billableHoursPerWeek, 'weeksPerYear', weeksPerYear);
    const hours = billableHoursPerWeek * weeksPerYear;
    const required = targetIncome + annualExpenses;
    return out({ hourlyRate: money(required / hours), dayRate8h: money((required / hours) * 8), billableHoursPerYear: clean(hours), requiredRevenue: money(required) });
  },
};
