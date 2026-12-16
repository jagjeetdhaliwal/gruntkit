// Saving, investing and markets. Money is exact decimal (see fixed.ts); a rate that has to be
// found from prices or payments (an IRR, a yield) is solved numerically in floating point.
import type { Engine } from '../../registry.ts';
import { dayNumber, parseDate } from '../convert/time-core.ts';
import { clean, need, num as numParam, optNum, parseNumbers, roundTo } from '../calc/util.ts';
import {
  ONE, bisect, ceilCents, cents, centsTimes, div, floorDiv, fromCents, fromFloat, fx, fxInt, money, moneyOut, mul, num, pct, perPeriod, pow, powReal,
  rateFx, readAmount, round, roots, share, span, table, times, toCents, toNumber, toPercent, type Cents, type Fx,
} from './fixed.ts';

const FREQUENCY: Record<string, number> = { annually: 1, semiannually: 2, quarterly: 4, monthly: 12, weekly: 52, daily: 365 };
const frequencyParam = (description: string, def: string, values = Object.keys(FREQUENCY)) => ({ type: 'enum' as const, values, default: def, description });

function percentIn(name: string, value: number, low: number, high: number): void {
  need(value > low && value <= high, `"${name}" must be above ${low} and at most ${high}`);
}

// ----- CD and term deposits -----

export const cdCalculator: Engine = {
  id: 'money-cd',
  formula: [
    {
      title: 'From an APY',
      when: { rateType: 'apy' },
      lines: ['M = D × (1 + R ÷ 100)^(m ÷ 12)', 'I = M − D'],
      where: { M: 'the value at maturity', I: 'the interest earned', D: 'the deposit', R: 'the APY in percent', m: 'the term in months' },
      assumes: [
        'An APY already counts the compounding, so the deposit grows by it once for each year of the term.',
        'Given the term in days instead, the power is the days ÷ 365.',
        'Nothing is withdrawn before maturity, and tax is not taken off.',
      ],
      inputs: { D: 'deposit', R: 'ratePercent', m: 'termMonths' },
      results: { M: 'maturityValue', I: 'interestEarned' },
      within: 0.005,
      cases: [{ deposit: 10000, ratePercent: 5, termMonths: 12 }, { deposit: 2500, ratePercent: 4.35, termMonths: 18 }],
      covers: (args) => args.termMonths !== undefined && args.termDays === undefined,
    },
    {
      title: 'From a nominal rate, with interest added daily',
      when: { rateType: 'nominal', compounding: 'daily' },
      lines: ['M = D × (1 + R ÷ 100 ÷ 365)^(365 × m ÷ 12)', 'I = M − D', 'APY = ((1 + R ÷ 100 ÷ 365)^365 − 1) × 100'],
      where: { M: 'the value at maturity', I: 'the interest earned', APY: 'the annual percentage yield, in percent', D: 'the deposit', R: 'the nominal annual rate in percent', m: 'the term in months' },
      assumes: [
        'Interest is added 365 times a year; for another number of times, put it in place of every 365.',
        'Nothing is withdrawn before maturity, and tax is not taken off.',
      ],
      inputs: { D: 'deposit', R: 'ratePercent', m: 'termMonths' },
      results: { M: 'maturityValue', I: 'interestEarned', APY: 'apyPercent' },
      within: { M: 0.005, I: 0.005 },
      cases: [{ deposit: 10000, ratePercent: 4.5, rateType: 'nominal', termMonths: 18 }, { deposit: 2500, ratePercent: 3.9, rateType: 'nominal', termMonths: 6 }],
      covers: (args) => args.termMonths !== undefined && args.termDays === undefined,
    },
  ],
  params: {
    deposit: numParam('Amount deposited at the start.'),
    ratePercent: numParam('The rate in percent, as the bank quotes it.'),
    rateType: { type: 'enum', values: ['apy', 'nominal'], default: 'apy', description: 'apy when the rate already includes compounding (the usual US CD quote); nominal for a rate compounded as set in compounding.' },
    compounding: frequencyParam('With a nominal rate: how often interest is added.', 'daily'),
    termMonths: optNum('Term in months. Give this or termDays.'),
    termDays: optNum('Term in days instead of months, for daily compounding (a year is 365 days); used when both are given.'),
  },
  run({ deposit, ratePercent, rateType, compounding, termMonths, termDays }) {
    const start = cents(deposit, 'deposit');
    need(start > 0n, '"deposit" must be greater than 0');
    percentIn('ratePercent', ratePercent, -100, 100);
    need(termMonths !== undefined || termDays !== undefined, 'Give the term, in months ("termMonths") or in days ("termDays")');
    if (termDays !== undefined) need(Number.isInteger(termDays) && termDays >= 1 && termDays <= 36500, '"termDays" must be a whole number of days');
    else need(Number.isInteger(termMonths) && termMonths! >= 1 && termMonths! <= 1200, '"termMonths" must be a whole number from 1 to 1200');
    const years = termDays !== undefined ? termDays / 365 : termMonths! / 12;
    const rate = pct(ratePercent);
    let factor: Fx;
    let apy: Fx;
    let formula: string;
    if (rateType === 'apy') {
      factor = powReal(ONE + rate, years);
      apy = rate;
      formula = `maturity = deposit × (1 + APY)^years, with years = ${termDays !== undefined ? `${termDays} / 365` : `${termMonths} / 12`}`;
    } else {
      const n = FREQUENCY[compounding]!;
      const periodic = rateFx(perPeriod(rate, n));
      const periods = termDays !== undefined && n === 365 ? termDays : Number((years * n).toPrecision(12));
      factor = powReal(ONE + periodic, periods);
      apy = pow(ONE + periodic, n) - ONE;
      formula = `maturity = deposit × (1 + rate/${n})^(${n} × years), ${clean(periods)} periods`;
    }
    const maturity = toCents(mul(fromCents(start), factor));
    const result = moneyOut({
      maturityValue: maturity,
      interestEarned: maturity - start,
      apyPercent: toPercent(apy),
      termYears: clean(years),
      formula,
      note: 'Before tax, and assumes nothing is withdrawn early (early withdrawal usually costs a penalty).',
    });
    // The text rounds the APY and states the term as given; the data keeps 12 significant digits.
    const term = termDays !== undefined ? `${termDays} day${termDays === 1 ? '' : 's'}` : `${termMonths} month${termMonths === 1 ? '' : 's'}`;
    const text = result.text.replace(/^apyPercent: .*$/m, `apyPercent: ${roundTo(toPercent(apy), 3)}`).replace(/^termYears: .*$/m, `term: ${term} (${roundTo(years, 2)} years)`);
    return { ...result, text };
  },
};

// ----- investment growth with contributions -----

export const investmentCalculator: Engine = {
  id: 'money-investment',
  formula: [
    {
      title: 'Adding every month, at the end of the month',
      when: { contributionFrequency: 'monthly', contributionTiming: 'end' },
      lines: ['FV = P × (1 + i)^n + C × ((1 + i)^n − 1) ÷ i', 'i = R ÷ 100 ÷ 12', 'n = Y × 12'],
      where: { FV: 'the value at the end', P: 'the amount invested at the start', C: 'the amount added each month', i: 'the return for one month, as a fraction', R: 'the yearly return in percent', n: 'the number of months', Y: 'the years invested' },
      assumes: [
        'The return is compounded monthly, at one twelfth of the yearly rate, and is the same every month.',
        'With a yearly raise of the amount added, the balance is worked out month by month instead.',
        'Fees and tax are left out.',
      ],
      inputs: { P: 'initialAmount', C: 'contribution', R: 'annualReturnPercent', Y: 'years' },
      results: { FV: 'finalValue' },
      within: 0.005,
      cases: [{ initialAmount: 1000, contribution: 200, annualReturnPercent: 7, years: 5 }, { initialAmount: 15000, contribution: 350, annualReturnPercent: 5.5, years: 20 }],
      covers: (args) => args.annualReturnPercent !== 0 && args.contributionIncreasePercent === 0,
    },
    {
      title: 'Adding every month, at the start of the month',
      when: { contributionFrequency: 'monthly', contributionTiming: 'start' },
      lines: ['FV = P × (1 + i)^n + C × ((1 + i)^n − 1) ÷ i × (1 + i)', 'i = R ÷ 100 ÷ 12', 'n = Y × 12'],
      where: { FV: 'the value at the end', P: 'the amount invested at the start', C: 'the amount added each month', i: 'the return for one month, as a fraction', R: 'the yearly return in percent', n: 'the number of months', Y: 'the years invested' },
      assumes: ['Each amount added earns the return of the month it goes in.'],
      inputs: { P: 'initialAmount', C: 'contribution', R: 'annualReturnPercent', Y: 'years' },
      results: { FV: 'finalValue' },
      within: 0.005,
      cases: [{ initialAmount: 1000, contribution: 200, annualReturnPercent: 7, years: 5, contributionTiming: 'start' }, { initialAmount: 15000, contribution: 350, annualReturnPercent: 5.5, years: 20, contributionTiming: 'start' }],
      covers: (args) => args.annualReturnPercent !== 0 && args.contributionIncreasePercent === 0,
    },
    {
      title: 'Adding once a year, at the end of the year',
      when: { contributionFrequency: 'yearly', contributionTiming: 'end' },
      lines: ['FV = P × (1 + i)^n + C × ((1 + i)^n − 1) ÷ ((1 + i)^12 − 1)', 'i = R ÷ 100 ÷ 12', 'n = Y × 12'],
      where: { FV: 'the value at the end', P: 'the amount invested at the start', C: 'the amount added each year', i: 'the return for one month, as a fraction', R: 'the yearly return in percent', n: 'the number of months', Y: 'the years invested' },
      assumes: ['The return is still compounded monthly, so a year’s growth is (1 + i)^12.'],
      inputs: { P: 'initialAmount', C: 'contribution', R: 'annualReturnPercent', Y: 'years' },
      results: { FV: 'finalValue' },
      within: 0.005,
      cases: [{ initialAmount: 1000, contribution: 2400, annualReturnPercent: 7, years: 5, contributionFrequency: 'yearly' }, { initialAmount: 15000, contribution: 4000, annualReturnPercent: 5.5, years: 20, contributionFrequency: 'yearly' }],
      covers: (args) => args.annualReturnPercent !== 0 && args.contributionIncreasePercent === 0,
    },
    {
      title: 'Adding once a year, at the start of the year',
      when: { contributionFrequency: 'yearly', contributionTiming: 'start' },
      lines: ['FV = P × (1 + i)^n + C × ((1 + i)^n − 1) ÷ ((1 + i)^12 − 1) × (1 + i)^12', 'i = R ÷ 100 ÷ 12', 'n = Y × 12'],
      where: { FV: 'the value at the end', P: 'the amount invested at the start', C: 'the amount added each year', i: 'the return for one month, as a fraction', R: 'the yearly return in percent', n: 'the number of months', Y: 'the years invested' },
      assumes: ['Each amount added earns the return of the whole year it goes in.'],
      inputs: { P: 'initialAmount', C: 'contribution', R: 'annualReturnPercent', Y: 'years' },
      results: { FV: 'finalValue' },
      within: 0.005,
      cases: [{ initialAmount: 1000, contribution: 2400, annualReturnPercent: 7, years: 5, contributionFrequency: 'yearly', contributionTiming: 'start' }, { initialAmount: 15000, contribution: 4000, annualReturnPercent: 5.5, years: 20, contributionFrequency: 'yearly', contributionTiming: 'start' }],
      covers: (args) => args.annualReturnPercent !== 0 && args.contributionIncreasePercent === 0,
    },
  ],
  params: {
    initialAmount: numParam('Amount invested at the start.', 0),
    contribution: numParam('Amount added each period.', 0),
    contributionFrequency: { type: 'enum', values: ['monthly', 'yearly'], default: 'monthly', description: 'How often the contribution is added.' },
    contributionTiming: { type: 'enum', values: ['end', 'start'], default: 'end', description: 'Whether contributions go in at the start or the end of each period.' },
    annualReturnPercent: numParam('Assumed yearly return in percent, compounded monthly.'),
    years: numParam('Years invested; a whole number.'),
    contributionIncreasePercent: numParam('Raise the contribution by this percent each year.', 0),
  },
  run({ initialAmount, contribution, contributionFrequency, contributionTiming, annualReturnPercent, years, contributionIncreasePercent }) {
    const initial = cents(initialAmount, 'initialAmount');
    let each = cents(contribution, 'contribution');
    percentIn('annualReturnPercent', annualReturnPercent, -100, 100);
    percentIn('contributionIncreasePercent', contributionIncreasePercent, -100, 100);
    need(Number.isInteger(years) && years >= 1 && years <= 100, '"years" must be a whole number from 1 to 100');
    need(initial > 0n || each > 0n, 'Give an initial amount, a contribution, or both');
    const rate = perPeriod(pct(annualReturnPercent), 12);
    const raise = ONE + pct(contributionIncreasePercent);
    const base = each;
    let balance: Fx = fromCents(initial);
    let contributed = initial;
    const rows: (string | number)[][] = [];
    const byYear: { year: number; contributions: number; growth: number; balance: number }[] = [];
    for (let year = 1; year <= years; year++) {
      if (year > 1) each = toCents(mul(fromCents(base), pow(raise, year - 1)));
      const startBalance = balance;
      let added = 0n;
      for (let month = 1; month <= 12; month++) {
        const due = contributionFrequency === 'monthly' || (contributionTiming === 'start' ? month === 1 : month === 12);
        if (due && contributionTiming === 'start') { balance += fromCents(each); added += each; }
        balance += times(balance, rate);
        if (due && contributionTiming === 'end') { balance += fromCents(each); added += each; }
      }
      contributed += added;
      const growth = toCents(balance - startBalance) - added;
      byYear.push({ year, contributions: num(added), growth: num(growth), balance: round(balance, 2) });
      rows.push([year, money(added), money(growth), money(toCents(balance))]);
    }
    const final = toCents(balance);
    const { text, data } = moneyOut({
      finalValue: final,
      totalContributions: contributed,
      totalGrowth: final - contributed,
      byYear,
    });
    return {
      text: `${text.split('\n').filter((line) => !line.startsWith('byYear')).join('\n')}\nassumption: ${annualReturnPercent}% a year compounded monthly (rate / 12 each month); returns are not guaranteed, and fees and tax are left out\n\n${table(['year', 'added', 'growth', 'balance'], rows)}`,
      data,
    };
  },
};

// ----- time value of money -----

const SOLVE = ['presentValue', 'futureValue', 'payment', 'periods', 'ratePercent'] as const;

export const timeValue: Engine = {
  id: 'money-time-value',
  formula: [
    {
      title: 'Present value',
      when: { solveFor: 'presentValue', timing: 'end' },
      lines: ['PV = −(FV + PMT × ((1 + r)^n − 1) ÷ r) ÷ (1 + r)^n', 'r = R ÷ 100'],
      where: { PV: 'the value now', FV: 'the value at the end', PMT: 'the payment each period', r: 'the interest rate for one period, as a fraction', R: 'the interest rate for one period in percent', n: 'the number of periods' },
      assumes: [
        'Money paid out is negative and money received is positive, as in a spreadsheet’s PV and FV.',
        'Payments fall at the end of each period; at the start of it, the PMT term is multiplied by (1 + r).',
        'With no interest (R = 0), PV + PMT × n + FV = 0.',
      ],
      inputs: { FV: 'futureValue', PMT: 'payment', R: 'ratePercent', n: 'periods' },
      results: { PV: 'presentValue' },
      within: 0.005,
      cases: [{ futureValue: 10000, payment: 0, ratePercent: 5, periods: 10 }, { futureValue: 0, payment: -250, ratePercent: 0.5, periods: 60 }, { futureValue: 5000, payment: 120, ratePercent: 1.25, periods: 24 }],
      covers: (args) => args.ratePercent !== 0,
    },
    {
      title: 'Future value',
      when: { solveFor: 'futureValue', timing: 'end' },
      lines: ['FV = −(PV × (1 + r)^n + PMT × ((1 + r)^n − 1) ÷ r)', 'r = R ÷ 100'],
      where: { FV: 'the value at the end', PV: 'the value now', PMT: 'the payment each period', r: 'the interest rate for one period, as a fraction', R: 'the interest rate for one period in percent', n: 'the number of periods' },
      assumes: [
        'Money paid out is negative and money received is positive, as in a spreadsheet’s PV and FV.',
        'Payments fall at the end of each period; at the start of it, the PMT term is multiplied by (1 + r).',
      ],
      inputs: { PV: 'presentValue', PMT: 'payment', R: 'ratePercent', n: 'periods' },
      results: { FV: 'futureValue' },
      within: 0.005,
      cases: [{ solveFor: 'futureValue', presentValue: -1000, payment: 0, ratePercent: 5, periods: 10 }, { solveFor: 'futureValue', presentValue: 0, payment: -100, ratePercent: 1, periods: 12 }, { solveFor: 'futureValue', presentValue: -2500, payment: -150, ratePercent: 0.4, periods: 36 }],
      covers: (args) => args.ratePercent !== 0,
    },
    {
      title: 'Payment',
      when: { solveFor: 'payment', timing: 'end' },
      lines: ['PMT = −(FV + PV × (1 + r)^n) × r ÷ ((1 + r)^n − 1)', 'r = R ÷ 100'],
      where: { PMT: 'the payment each period', PV: 'the value now', FV: 'the value at the end', r: 'the interest rate for one period, as a fraction', R: 'the interest rate for one period in percent', n: 'the number of periods' },
      assumes: [
        'Money paid out is negative and money received is positive, as in a spreadsheet’s PV and FV.',
        'Payments fall at the end of each period; at the start of it, the payment is divided by (1 + r).',
      ],
      inputs: { PV: 'presentValue', FV: 'futureValue', R: 'ratePercent', n: 'periods' },
      results: { PMT: 'payment' },
      within: 0.005,
      cases: [{ solveFor: 'payment', presentValue: 200000, futureValue: 0, ratePercent: 0.5, periods: 360 }, { solveFor: 'payment', presentValue: 0, futureValue: 25000, ratePercent: 0.3, periods: 48 }, { solveFor: 'payment', presentValue: 18000, futureValue: -6000, ratePercent: 0.45, periods: 36 }],
      covers: (args) => args.ratePercent !== 0,
    },
    {
      title: 'Number of periods',
      when: { solveFor: 'periods', timing: 'end' },
      lines: ['n = ln((PMT − FV × r) ÷ (PMT + PV × r)) ÷ ln(1 + r)', 'r = R ÷ 100'],
      where: { n: 'the number of periods', PMT: 'the payment each period', PV: 'the value now', FV: 'the value at the end', r: 'the interest rate for one period, as a fraction', R: 'the interest rate for one period in percent' },
      assumes: [
        'Here ln is the natural logarithm, the one to the base e.',
        'Money paid out is negative and money received is positive, as in a spreadsheet’s PV and FV.',
        'The result is rounded to six decimal places.',
      ],
      inputs: { PV: 'presentValue', FV: 'futureValue', PMT: 'payment', R: 'ratePercent' },
      results: { n: 'periods' },
      within: 0.0000005,
      cases: [{ solveFor: 'periods', presentValue: -1000, futureValue: 2000, payment: 0, ratePercent: 5 }, { solveFor: 'periods', presentValue: 12000, futureValue: 0, payment: -300, ratePercent: 0.75 }, { solveFor: 'periods', presentValue: 0, futureValue: 50000, payment: -400, ratePercent: 0.5 }],
      covers: (args) => args.ratePercent !== 0,
    },
  ],
  params: {
    solveFor: { type: 'enum', values: SOLVE, default: 'presentValue', description: 'The value to find; give the other four.', valueLabels: { presentValue: 'Present value', futureValue: 'Future value', ratePercent: 'Rate (%)' } },
    ratePercent: optNum('Interest rate per period, in percent.'),
    periods: optNum('Number of periods.'),
    payment: optNum('Payment each period (0 for none). Money paid out is negative, money received positive.'),
    presentValue: optNum('Value now. Money paid out is negative, money received positive.'),
    futureValue: optNum('Value at the end. Money paid out is negative, money received positive.'),
    timing: { type: 'enum', values: ['end', 'start'], default: 'end', description: 'Whether payments fall at the end of each period (ordinary annuity) or the start (annuity due).' },
  },
  run(args) {
    const solveFor = args.solveFor as (typeof SOLVE)[number];
    const given = Object.fromEntries(SOLVE.filter((key) => key !== solveFor).map((key) => [key, args[key] ?? (key === 'payment' || key === 'futureValue' || key === 'presentValue' ? 0 : undefined)]));
    for (const key of ['ratePercent', 'periods'] as const) if (key !== solveFor) need(given[key] !== undefined, `Give "${key}" to find ${solveFor}`);
    // With nothing to grow or discount, every answer would be 0.
    const amounts = (['payment', 'presentValue', 'futureValue'] as const).filter((key) => key !== solveFor);
    need(amounts.some((key) => given[key] !== 0), `Give ${amounts.map((key) => `"${key}"`).join(' or ')} (not 0) to find ${solveFor}`);
    // A value typed in the field being found (left from the last run) is ignored, and said so.
    const ignored = args[solveFor] !== undefined ? `The ${solveFor} typed in was ignored: it is the value being found.` : undefined;
    const due = args.timing === 'start' ? 1 : 0;
    const values: Record<string, number> = {};
    if (solveFor === 'ratePercent' || solveFor === 'periods') {
      const pv = given.presentValue as number;
      const pmt = given.payment as number;
      const fv = given.futureValue as number;
      if (solveFor === 'periods') {
        const r = given.ratePercent! / 100;
        need(r > -1, '"ratePercent" must be above -100');
        let n: number;
        if (r === 0) {
          need(pmt !== 0, 'With no interest and no payment, the value never changes');
          n = -(pv + fv) / pmt;
        } else {
          const top = pmt * (1 + r * due) - fv * r;
          const bottom = pmt * (1 + r * due) + pv * r;
          need(bottom !== 0 && top / bottom > 0, 'No number of periods gets from the present value to the future value with these figures; check the signs (money paid out is negative)');
          n = Math.log(top / bottom) / Math.log(1 + r);
        }
        need(Number.isFinite(n) && n >= 0, 'No number of periods gets from the present value to the future value with these figures; check the signs (money paid out is negative)');
        values.periods = Number(n.toFixed(6));
      } else {
        const n = given.periods!;
        need(n > 0, '"periods" must be greater than 0');
        const f = (r: number) => (Math.abs(r) < 1e-12
          ? pv + pmt * n + fv
          : pv * Math.pow(1 + r, n) + pmt * (1 + r * due) * (Math.pow(1 + r, n) - 1) / r + fv);
        const found = roots(f, -0.99, 10, 4000);
        need(found.length > 0, 'No interest rate fits these figures; check the signs (money paid out is negative, money received positive)');
        const r = found.reduce((best, x) => (Math.abs(x) < Math.abs(best) ? x : best));
        values.ratePercent = clean(Number((r * 100).toPrecision(10)));
      }
    } else {
      const r = pct(given.ratePercent!);
      need(r > -ONE, '"ratePercent" must be above -100');
      const n = given.periods!;
      need(n > 0 && n <= 100000, '"periods" must be above 0 and at most 100000');
      const g = powReal(ONE + r, n);
      // Spreadsheet convention: pv × (1+r)^n + pmt × (1 + r × timing) × ((1+r)^n - 1) / r + fv = 0.
      const annuity = r === 0n ? fromFloat(n) : mul(ONE + r * BigInt(due), div(g - ONE, r));
      const pv = given.presentValue === undefined ? 0n : fx(given.presentValue);
      const pmt = given.payment === undefined ? 0n : fx(given.payment);
      const fv = given.futureValue === undefined ? 0n : fx(given.futureValue);
      let result: Fx;
      if (solveFor === 'futureValue') result = -(mul(pv, g) + mul(pmt, annuity));
      else if (solveFor === 'presentValue') result = -div(fv + mul(pmt, annuity), g);
      else result = -div(fv + mul(pv, g), annuity);
      values[solveFor] = round(result, 2);
    }
    const all = { ...given, ...values } as Record<string, number>;
    // Money as 1,234.50 in the text; an amount typed with more than two decimals stays as typed.
    const asMoney = (value: number | undefined) => (value !== undefined && round(fx(value), 2) === value ? toCents(fx(value)) : value);
    const isMoney = (key: string) => key === 'presentValue' || key === 'futureValue' || key === 'payment';
    const result = moneyOut({
      [solveFor]: isMoney(solveFor) ? asMoney(values[solveFor]) : values[solveFor],
      presentValue: asMoney(all.presentValue), futureValue: asMoney(all.futureValue), payment: asMoney(all.payment), periods: all.periods, ratePercent: all.ratePercent,
      timing: args.timing,
      convention: 'pv × (1 + r)^n + pmt × (1 + r × [1 if payments are at the start]) × ((1 + r)^n - 1) / r + fv = 0, as in spreadsheet PV and FV: money paid out is negative, money received positive',
    });
    return ignored ? { ...result, note: ignored } : result;
  },
};

// ----- NPV and IRR -----

export const npvIrr: Engine = {
  id: 'money-npv-irr',
  formula: {
    title: 'Net present value',
    lines: ['NPV = Σ(CF ÷ (1 + r)^t)', 'r = R ÷ 100'],
    where: {
      NPV: 'the net present value: every cash flow in today’s money, added up', CF: 'the cash flows, one for each period, money paid out as a negative number',
      t: 'the period each cash flow falls in: 0 for the first, then 1, 2 and so on', r: 'the discount rate for one period, as a fraction', R: 'the discount rate for one period in percent',
    },
    assumes: [
      'The first cash flow is at period 0, which is now, so it is not discounted.',
      'The NPV is rounded to the cent.',
      'The IRR is the rate at which the NPV is 0; it has no formula, and is found by trying rates between −99% and 1000%.',
    ],
    inputs: { CF: 'cashFlows', t: 'index:cashFlows', R: 'discountRatePercent' },
    results: { NPV: 'npv' },
    within: 0.005,
    cases: [
      { cashFlows: '-1000, 300, 420, 680', discountRatePercent: 8 }, { cashFlows: '-25000 6000 7500 9000 11000', discountRatePercent: 6.5 },
      { cashFlows: '-500, 200, 200, 200', discountRatePercent: 10 }, { cashFlows: '-12000, 4000, 4000, -1500, 9000', discountRatePercent: 4.25 },
    ],
    covers: (args) => args.discountRatePercent !== undefined,
  },
  params: {
    cashFlows: { type: 'text', required: true, description: 'Cash flows one per period, starting with period 0 (usually the negative investment), separated by newlines, commas or spaces; no thousands separators.' },
    discountRatePercent: optNum('Discount rate per period in percent, for NPV, the discounted payback and the profitability index.'),
    financeRatePercent: optNum('Rate paid on money borrowed, for MIRR. Give with reinvestRatePercent.'),
    reinvestRatePercent: optNum('Rate earned on money reinvested, for MIRR.'),
  },
  run({ cashFlows, discountRatePercent, financeRatePercent, reinvestRatePercent }) {
    const flows = parseNumbers(cashFlows);
    need(flows.length >= 2 && flows.length <= 1000, 'Give from 2 to 1000 cash flows');
    const exact = flows.map((value) => fx(value));
    const result: Record<string, unknown> = { periods: flows.length - 1 };
    // IRR: every rate between -99% and 1000% that makes the NPV zero.
    const npvAt = (r: number) => flows.reduce((sum, cf, t) => sum + cf / Math.pow(1 + r, t), 0);
    const hasIn = flows.some((v) => v > 0);
    const hasOut = flows.some((v) => v < 0);
    const irrs = hasIn && hasOut ? roots(npvAt, -0.99, 10, 20000) : [];
    if (irrs.length === 1) result.irrPercent = clean(Number((irrs[0]! * 100).toPrecision(10)));
    else if (irrs.length > 1) {
      result.irrPercent = irrs.map((r) => clean(Number((r * 100).toPrecision(10))));
      result.irrNote = 'The cash flows change sign more than once, so there is more than one IRR; use NPV or MIRR to decide.';
    } else result.irrNote = hasIn && hasOut ? 'No IRR between -99% and 1000%' : 'An IRR needs at least one negative and one positive cash flow';
    // Payback: the period in which the running total last turns non-negative (a later outflow can
    // push it back below zero), interpolated within it; "never" when the total ends negative.
    let dipped = false;
    const payback = (list: Fx[]): number | 'never' | undefined => {
      let running = 0n;
      let found: number | undefined;
      for (let t = 0; t < list.length; t++) {
        const before = running;
        running += list[t]!;
        if (found !== undefined && running < 0n) dipped = true;
        if (t > 0 && running >= 0n && before < 0n) found = Number((t - 1 + toNumber(div(-before, list[t]!))).toFixed(4));
      }
      return running < 0n ? 'never' : found;
    };
    result.paybackPeriods = payback(exact);
    if (discountRatePercent !== undefined) {
      percentIn('discountRatePercent', discountRatePercent, -100, 1000);
      const growth = ONE + pct(discountRatePercent);
      const discounted = exact.map((cf, t) => div(cf, pow(growth, t)));
      const npv = discounted.reduce((a, b) => a + b, 0n);
      result.npv = toCents(npv);
      result.discountedPaybackPeriods = payback(discounted);
      if (exact[0]! < 0n) result.profitabilityIndex = Number(toNumber(div(npv - discounted[0]!, -discounted[0]!)).toFixed(4));
    }
    if (financeRatePercent !== undefined || reinvestRatePercent !== undefined) {
      need(financeRatePercent !== undefined && reinvestRatePercent !== undefined, 'MIRR needs both "financeRatePercent" and "reinvestRatePercent"');
      percentIn('financeRatePercent', financeRatePercent, -100, 1000);
      percentIn('reinvestRatePercent', reinvestRatePercent, -100, 1000);
      const n = flows.length - 1;
      const fin = ONE + pct(financeRatePercent);
      const re = ONE + pct(reinvestRatePercent);
      const negatives = exact.reduce((sum, cf, t) => (cf < 0n ? sum + div(cf, pow(fin, t)) : sum), 0n);
      const positives = exact.reduce((sum, cf, t) => (cf > 0n ? sum + mul(cf, pow(re, n - t)) : sum), 0n);
      need(negatives < 0n && positives > 0n, 'MIRR needs at least one negative and one positive cash flow');
      result.mirrPercent = clean(Number(((Math.pow(toNumber(div(positives, -negatives)), 1 / n) - 1) * 100).toPrecision(10)));
    }
    if (dipped) result.paybackNote = 'The running total turns negative again after first reaching zero; payback is counted to when it last becomes non-negative.';
    result.formula = `NPV = Σ CF_t / (1 + r)^t from t = 0; IRR is the r that makes NPV zero (solved numerically)${result.mirrPercent === undefined ? '' : '; MIRR = (FV of inflows at the reinvestment rate / PV of outflows at the finance rate)^(1/n) - 1'}`;
    return moneyOut(result);
  },
};

// ----- annuity payouts -----

export const annuityCalculator: Engine = {
  id: 'money-annuity',
  formula: [
    {
      title: 'The payment a balance gives',
      when: { solveFor: 'payment', frequency: 'monthly', timing: 'end' },
      lines: ['P = B × i ÷ (1 − (1 + i)^−n)', 'i = R ÷ 100 ÷ 12', 'n = Y × 12'],
      where: { P: 'the payment each month', B: 'the balance at the start', i: 'the return for one month, as a fraction', R: 'the yearly return in percent', n: 'the number of payments', Y: 'the years the payments last' },
      assumes: [
        'Payments are monthly; for another frequency, put its number of payments a year in place of each 12.',
        'Each payment comes at the end of its period; at the start of it, the payment is divided by (1 + i).',
        'The return never changes; the payment is rounded to the cent, and the last one takes whatever is left.',
      ],
      inputs: { B: 'balance', R: 'annualRatePercent', Y: 'years' },
      results: { P: 'payment' },
      within: 0.005,
      cases: [{ balance: 250000, years: 25, annualRatePercent: 5 }, { balance: 80000, years: 12, annualRatePercent: 3.6 }],
      covers: (args) => args.annualRatePercent !== 0,
    },
    {
      title: 'The balance needed for a payment',
      when: { solveFor: 'balance', frequency: 'monthly', timing: 'end' },
      lines: ['B = P × (1 − (1 + i)^−n) ÷ i', 'i = R ÷ 100 ÷ 12', 'n = Y × 12'],
      where: { B: 'the balance needed at the start', P: 'the payment each month', i: 'the return for one month, as a fraction', R: 'the yearly return in percent', n: 'the number of payments', Y: 'the years the payments last' },
      assumes: ['Each payment comes at the end of its period; at the start of it, the balance needed is (1 + i) times as much.'],
      inputs: { P: 'payment', R: 'annualRatePercent', Y: 'years' },
      results: { B: 'balance' },
      within: 0.005,
      cases: [{ solveFor: 'balance', payment: 1500, years: 25, annualRatePercent: 5 }, { solveFor: 'balance', payment: 640, years: 12, annualRatePercent: 3.6 }],
      covers: (args) => args.annualRatePercent !== 0,
    },
  ],
  params: {
    solveFor: { type: 'enum', values: ['payment', 'years', 'balance'], default: 'payment', description: 'payment: the income a balance pays; years: how long it lasts; balance: the sum needed for an income.' },
    balance: optNum('Amount at the start.'),
    payment: optNum('Income taken each period.'),
    years: optNum('How long the payments last, in years.'),
    annualRatePercent: numParam('Yearly return or interest rate in percent, compounded each payment period.'),
    frequency: frequencyParam('How often a payment is made.', 'monthly', ['annually', 'semiannually', 'quarterly', 'monthly']),
    timing: { type: 'enum', values: ['end', 'start'], default: 'end', description: 'Whether each payment comes at the end or the start of its period.' },
  },
  run({ solveFor, balance, payment, years, annualRatePercent, frequency, timing }) {
    percentIn('annualRatePercent', annualRatePercent, -100, 100);
    const f = FREQUENCY[frequency]!;
    const i = rateFx(perPeriod(pct(annualRatePercent), f));
    const due = timing === 'start' ? ONE + i : ONE;
    // Value of one unit paid each period for n periods.
    const factor = (n: number): Fx => mul(due, i === 0n ? fxInt(n) : div(ONE - div(ONE, pow(ONE + i, n)), i));
    const periodsOf = (y: number) => {
      const n = Number((y * f).toPrecision(12));
      need(Number.isInteger(n) && n >= 1 && n <= 12000, '"years" must give a whole number of payments');
      return n;
    };
    // Pay the balance out in whole cents, interest added each period; the payment in period `term`
    // (or the first one the balance cannot cover) takes whatever is left, so the rounding of a level
    // payment never strands or overdraws a few cents.
    const runDown = (start: Cents, each: Cents, term?: number) => {
      let left = start;
      let paid = 0n;
      let last = 0n;
      let k = 0;
      const take = () => {
        last = k === term || left < each ? left : each;
        left -= last;
        paid += last;
      };
      while (left > 0n && k !== term) {
        k++;
        need(k <= 12000, 'The balance lasts more than 1000 years');
        if (timing === 'start') take();
        left += centsTimes(left, i);
        if (timing === 'end') take();
      }
      return { paid, last, periods: k };
    };
    let start: Cents;
    let each: Cents;
    let n: number;
    if (solveFor === 'payment') {
      need(balance !== undefined && years !== undefined, 'Give "balance" and "years" to find the payment');
      start = cents(balance, 'balance');
      n = periodsOf(years);
      each = toCents(div(fromCents(start), factor(n)));
    } else if (solveFor === 'balance') {
      need(payment !== undefined && years !== undefined, 'Give "payment" and "years" to find the balance');
      each = cents(payment, 'payment');
      n = periodsOf(years);
      start = toCents(mul(fromCents(each), factor(n)));
    } else {
      need(balance !== undefined && payment !== undefined, 'Give "balance" and "payment" to find how long it lasts');
      start = cents(balance, 'balance');
      each = cents(payment, 'payment');
      need(each > 0n, '"payment" must be greater than 0');
      const firstInterest = centsTimes(timing === 'start' ? (start > each ? start - each : 0n) : start, i);
      need(firstInterest < each, 'The interest covers every payment, so the balance never runs out');
      n = 0;
    }
    const run = runDown(start, each, solveFor === 'years' ? undefined : n);
    n = run.periods;
    return moneyOut({
      payment: each, balance: start, payments: n, years: clean(n / f),
      duration: span(Math.round((n * 12) / f)),
      lastPayment: run.last !== each ? run.last : undefined,
      totalPaidOut: run.paid, interestEarned: run.paid - start,
      formula: `balance = payment × (1 - (1 + i)^-n) / i${timing === 'start' ? ' × (1 + i)' : ''}, with i = annual rate / ${f}`,
      note: `${run.last !== each ? 'The last payment differs from the others so that the balance is paid out exactly. ' : ''}${solveFor === 'years' ? '' : 'Before tax and fees; an insurer\'s annuity rates also price in life expectancy.'}`.trim(),
    });
  },
};

// ----- bond price and yield -----

export const bondYield: Engine = {
  id: 'money-bond-yield',
  formula: [
    {
      title: 'Price from a yield to maturity',
      when: { frequency: 'semiannually' },
      lines: ['P = C × (1 − (1 + j)^−n) ÷ j + F ÷ (1 + j)^n', 'C = F × c ÷ 100 ÷ 2', 'j = y ÷ 100 ÷ 2', 'n = Y × 2'],
      where: {
        P: 'the price of the bond', C: 'one coupon payment', F: 'the face value repaid at maturity', c: 'the yearly coupon in percent of the face value',
        j: 'the yield for one coupon period, as a fraction', y: 'the yield to maturity in percent a year', n: 'the number of coupons left', Y: 'the years to maturity',
      },
      assumes: [
        'Coupons are paid twice a year; for another frequency, put its number of coupons a year in place of each 2.',
        'The price is for a coupon date, so no interest has built up since the last coupon.',
        'Every coupon and the face value are paid in full.',
      ],
      inputs: { F: 'faceValue', c: 'couponRatePercent', y: 'yieldPercent', Y: 'years' },
      results: { P: 'price', C: 'couponPayment' },
      within: 0.005,
      cases: [{ couponRatePercent: 5, years: 10, yieldPercent: 6 }, { faceValue: 5000, couponRatePercent: 3.75, years: 7.5, yieldPercent: 2.9 }],
      covers: (args) => args.yieldPercent !== undefined && args.yieldPercent !== 0,
    },
    {
      title: 'Current yield, from a price',
      lines: ['CY = F × c ÷ P'],
      where: { CY: 'the current yield in percent: a year of coupons as a share of the price', F: 'the face value', c: 'the yearly coupon in percent of the face value', P: 'the price paid' },
      assumes: ['The result is rounded to six decimal places.'],
      inputs: { F: 'faceValue', c: 'couponRatePercent', P: 'price' },
      results: { CY: 'currentYieldPercent' },
      within: 0.0000005,
      cases: [{ couponRatePercent: 5, years: 10, price: 950 }, { faceValue: 5000, couponRatePercent: 3.75, years: 7.5, price: 5210 }],
      covers: (args) => args.price !== undefined,
    },
  ],
  params: {
    faceValue: numParam('Face (par) value repaid at maturity.', 1000),
    couponRatePercent: numParam('Yearly coupon as a percent of face value.'),
    years: numParam('Years to maturity.'),
    frequency: frequencyParam('Coupons per year.', 'semiannually', ['annually', 'semiannually', 'quarterly', 'monthly']),
    price: optNum('Price paid (clean price, on a coupon date). Give this to find the yield, or give yieldPercent.'),
    yieldPercent: optNum('Yield to maturity in percent, to find the price.'),
  },
  run({ faceValue, couponRatePercent, years, frequency, price, yieldPercent }) {
    const face = fx(faceValue);
    need(face > 0n, '"faceValue" must be greater than 0');
    percentIn('couponRatePercent', couponRatePercent, -0.0001, 100);
    need((price === undefined) !== (yieldPercent === undefined), 'Give exactly one of "price" or "yieldPercent"');
    const f = FREQUENCY[frequency]!;
    const n = Number((years * f).toPrecision(12));
    need(Number.isInteger(n) && n >= 1 && n <= 1200, '"years" must give a whole number of coupon periods (for example 10 or 7.5 with semiannual coupons)');
    const coupon = times(face, perPeriod(pct(couponRatePercent), f));
    const priceAt = (j: Fx): Fx => {
      const growth = pow(ONE + j, n);
      const annuity = j === 0n ? fxInt(n) : div(ONE - div(ONE, growth), j);
      return mul(coupon, annuity) + div(face, growth);
    };
    let j: Fx;
    let value: Fx;
    if (price !== undefined) {
      value = fx(price);
      need(value > 0n, '"price" must be greater than 0');
      const c = toNumber(coupon);
      const fv = toNumber(face);
      const p = toNumber(value);
      const at = (y: number) => (Math.abs(y) < 1e-12 ? c * n + fv : c * (1 - Math.pow(1 + y, -n)) / y + fv * Math.pow(1 + y, -n)) - p;
      const found = bisect(at, -0.99, 10);
      need(found !== undefined, 'No yield between -99% and 1000% gives that price');
      j = fromFloat(found);
    } else {
      percentIn('yieldPercent', yieldPercent!, -100, 1000);
      j = rateFx(perPeriod(pct(yieldPercent!), f));
      value = priceAt(j);
    }
    // Macaulay duration: the present-value-weighted average time to each payment.
    const jf = toNumber(j);
    const c = toNumber(coupon);
    const fv = toNumber(face);
    let weighted = 0;
    let pvSum = 0;
    for (let k = 1; k <= n; k++) {
      const cash = c + (k === n ? fv : 0);
      const pv = cash / Math.pow(1 + jf, k);
      weighted += k * pv;
      pvSum += pv;
    }
    const macaulay = weighted / pvSum / f;
    const annualCoupon = coupon * BigInt(f);
    return moneyOut({
      price: toCents(value),
      yieldToMaturityPercent: Number((toNumber(j * BigInt(f)) * 100).toFixed(6)),
      currentYieldPercent: Number((toNumber(div(annualCoupon, value)) * 100).toFixed(6)),
      couponPayment: toCents(coupon),
      annualCoupon: toCents(annualCoupon),
      payments: n,
      // Compared at the cent the price is shown to, so a price that rounds to the face value is at par.
      tradesAt: toCents(value) > toCents(face) ? 'premium' : toCents(value) < toCents(face) ? 'discount' : 'par',
      macaulayDurationYears: Number(macaulay.toFixed(4)),
      modifiedDuration: Number((macaulay / (1 + jf)).toFixed(4)),
      formula: 'price = C × (1 - (1 + y/f)^-n) / (y/f) + face / (1 + y/f)^n; yield to maturity is the nominal yearly y (bond-equivalent), solved numerically from a price',
      assumption: 'Priced on a coupon date, so there is no accrued interest; no default and coupons paid in full.',
    });
  },
};

// ----- dividend yield and reinvestment -----

export const dividendYield: Engine = {
  id: 'money-dividend-yield',
  formula: {
    lines: ['yield = D ÷ P × 100', 'income = S × D', 'payment = income ÷ k'],
    where: { yield: 'the dividend yield in percent', income: 'the dividends in a year', payment: 'one dividend payment', D: 'the dividends for one share over a year', P: 'the price of one share', S: 'the number of shares held', k: 'the dividend payments in a year' },
    assumes: [
      'Given an amount invested instead of a number of shares, the shares are that amount ÷ P.',
      'The yield is rounded to four decimal places and the amounts to the cent, before tax.',
    ],
    inputs: { D: 'annualDividend', P: 'sharePrice', S: 'shares', k: 'paymentsPerYear' },
    results: { yield: 'dividendYieldPercent', income: 'annualIncome', payment: 'incomePerPayment' },
    within: { yield: 0.00005, income: 0.005, payment: 0.005 },
    cases: [{ sharePrice: 80, annualDividend: 3.2, shares: 150 }, { sharePrice: 46.5, annualDividend: 1.86, shares: 320, paymentsPerYear: 12 }],
    covers: (args) => args.shares !== undefined,
  },
  params: {
    sharePrice: numParam('Price of one share now.'),
    annualDividend: numParam('Dividends per share over a year.'),
    shares: optNum('Shares you hold. Give this or investment.'),
    investment: optNum('Amount invested instead of a share count.'),
    years: numParam('Years to project with reinvestment (DRIP); 0 for the yield only.', 0),
    paymentsPerYear: numParam('Dividend payments per year.', 4),
    dividendGrowthPercent: numParam('Yearly growth of the dividend per share, in percent.', 0),
    priceGrowthPercent: numParam('Yearly change in the share price, in percent.', 0),
    reinvest: { type: 'boolean', default: true, description: 'Buy more shares with each dividend (DRIP), in fractions of a share.' },
  },
  run({ sharePrice, annualDividend, shares, investment, years, paymentsPerYear, dividendGrowthPercent, priceGrowthPercent, reinvest }) {
    const price0 = fx(sharePrice);
    need(price0 > 0n, '"sharePrice" must be greater than 0');
    const dividend0 = fx(annualDividend);
    need(dividend0 >= 0n, '"annualDividend" must be 0 or greater');
    need(!(shares !== undefined && investment !== undefined), 'Give "shares" or "investment", not both');
    need(Number.isInteger(years) && years >= 0 && years <= 100, '"years" must be a whole number from 0 to 100');
    need([1, 2, 4, 12].includes(paymentsPerYear), '"paymentsPerYear" must be 1, 2, 4 or 12');
    percentIn('dividendGrowthPercent', dividendGrowthPercent, -100, 100);
    percentIn('priceGrowthPercent', priceGrowthPercent, -100, 100);
    let held: Fx = shares !== undefined ? fx(shares) : investment !== undefined ? div(fromCents(cents(investment, 'investment')), price0) : ONE;
    const yieldFraction = div(dividend0, price0);
    const result: Record<string, unknown> = {
      dividendYieldPercent: Number((toNumber(yieldFraction) * 100).toFixed(4)),
      shares: Number(toNumber(held).toFixed(6)),
      annualIncome: toCents(mul(held, dividend0)),
      incomePerPayment: toCents(mul(held, dividend0) / BigInt(paymentsPerYear)),
    };
    if (shares === undefined && investment === undefined) result.note = 'No holding given, so the income is for one share; give "shares" or "investment" for yours.';
    let text = '';
    if (years > 0) {
      const rows: (string | number)[][] = [];
      const byYear: { year: number; shares: number; dividends: number; value: number }[] = [];
      let total: Cents = 0n;
      let value: Cents = 0n;
      for (let year = 1; year <= years; year++) {
        // Dividends are reinvested at the price during the year; the year ends at the price after that year's growth.
        const price = mul(price0, pow(ONE + pct(priceGrowthPercent), year - 1));
        const priceAtEnd = mul(price0, pow(ONE + pct(priceGrowthPercent), year));
        const perPayment = mul(dividend0, pow(ONE + pct(dividendGrowthPercent), year - 1)) / BigInt(paymentsPerYear);
        let paid: Cents = 0n;
        for (let k = 0; k < paymentsPerYear; k++) {
          const amount = toCents(mul(held, perPayment));
          paid += amount;
          if (reinvest) held += div(fromCents(amount), price);
        }
        total += paid;
        value = toCents(mul(held, priceAtEnd));
        byYear.push({ year, shares: Number(toNumber(held).toFixed(6)), dividends: num(paid), value: num(value) });
        rows.push([year, toNumber(held).toFixed(4), money(paid), money(value)]);
      }
      Object.assign(result, {
        finalShares: Number(toNumber(held).toFixed(6)), finalValue: value, totalDividends: total, byYear,
        assumption: `Dividends paid ${paymentsPerYear} times a year${reinvest ? ' and reinvested at that year\'s price' : ''}; the price and dividend change once a year, and each year's value is at the price after that year's change; before tax and fees.`,
      });
      text = `\n\n${table(['year', 'shares', 'dividends', 'value'], rows)}`;
    }
    const base = moneyOut(result);
    return { text: base.text.split('\n').filter((line) => !line.startsWith('byYear')).join('\n') + text, data: base.data };
  },
};

// ----- stock return -----

export const stockReturn: Engine = {
  id: 'money-stock-return',
  formula: [
    {
      title: 'Gain and return',
      lines: ['gain = S × n − f₂ + D − cost', 'cost = B × n + f₁', 'return = gain ÷ cost × 100'],
      where: {
        gain: 'the gain, or the loss when negative', cost: 'the cost basis: what the shares cost, fees included', return: 'the return in percent of the cost',
        S: 'the price of one share when sold', B: 'the price of one share when bought', n: 'the number of shares', 'f₁': 'the fees paid to buy', 'f₂': 'the fees paid to sell', D: 'the dividends received while holding',
      },
      assumes: ['Amounts are rounded to the cent and the return to four decimal places, before tax.'],
      inputs: { S: 'sellPrice', B: 'buyPrice', n: 'shares', 'f₁': 'buyFees', 'f₂': 'sellFees', D: 'dividends' },
      results: { gain: 'gain', cost: 'costBasis', return: 'returnPercent' },
      within: { gain: 0.005, cost: 0.005, return: 0.00005 },
      cases: [{ buyPrice: 42.5, sellPrice: 51.2, shares: 100, buyFees: 5, sellFees: 5 }, { buyPrice: 18.75, sellPrice: 16.2, shares: 40, dividends: 12 }],
    },
    {
      title: 'Annualised, when a holding period is given',
      lines: ['annual = (((S × n − f₂ + D) ÷ (B × n + f₁))^(1 ÷ t) − 1) × 100'],
      where: {
        annual: 'the return for one year in percent', S: 'the price of one share when sold', B: 'the price of one share when bought', n: 'the number of shares',
        'f₁': 'the fees paid to buy', 'f₂': 'the fees paid to sell', D: 'the dividends received while holding', t: 'the holding period in years',
      },
      assumes: [
        'The return is compounded once a year, at the same rate every year.',
        'Given two dates instead, the years are the days between them ÷ 365; under 30 days nothing is annualised.',
      ],
      inputs: { S: 'sellPrice', B: 'buyPrice', n: 'shares', 'f₁': 'buyFees', 'f₂': 'sellFees', D: 'dividends', t: 'years' },
      results: { annual: 'annualisedReturnPercent' },
      within: 0.00005,
      cases: [{ buyPrice: 42.5, sellPrice: 51.2, shares: 100, buyFees: 5, sellFees: 5, years: 2.5 }, { buyPrice: 18.75, sellPrice: 16.2, shares: 40, dividends: 12, years: 4 }],
      covers: (args) => args.years !== undefined && args.years * 365 >= 30,
    },
  ],
  params: {
    buyPrice: numParam('Price per share when bought.'),
    sellPrice: numParam('Price per share when sold (or now).'),
    shares: numParam('Number of shares.'),
    buyFees: numParam('Commission and fees paid to buy.', 0),
    sellFees: numParam('Commission and fees paid to sell.', 0),
    dividends: numParam('Dividends received while holding.', 0),
    buyDate: { type: 'string', description: 'Date bought, YYYY-MM-DD, for the annualised return.' },
    sellDate: { type: 'string', description: 'Date sold, YYYY-MM-DD.' },
    years: optNum('Holding period in years, instead of the dates.'),
  },
  run({ buyPrice, sellPrice, shares, buyFees, sellFees, dividends, buyDate, sellDate, years }) {
    const qty = fx(shares);
    need(qty > 0n, '"shares" must be greater than 0');
    const cost = toCents(mul(fx(buyPrice), qty)) + cents(buyFees, 'buyFees');
    need(cost > 0n, '"buyPrice" must be greater than 0');
    const proceeds = toCents(mul(fx(sellPrice), qty)) - cents(sellFees, 'sellFees');
    const income = cents(dividends, 'dividends');
    const gain = proceeds + income - cost;
    let held: number | undefined = years;
    need(!(years !== undefined && (buyDate || sellDate)), 'Give "years" or the two dates, not both');
    need(years === undefined || years > 0, '"years" must be greater than 0');
    if (buyDate || sellDate) {
      need(buyDate && sellDate, 'Give both "buyDate" and "sellDate"');
      const days = dayNumber(parseDate(sellDate, 'sellDate')) - dayNumber(parseDate(buyDate, 'buyDate'));
      need(days > 0, '"sellDate" must be after "buyDate"');
      held = days / 365;
    }
    const ratio = toNumber(div(fromCents(proceeds + income), fromCents(cost)));
    // Compounding a few days' gain over a whole year gives absurd figures (30% in 5 days is 2 x 10^10 %).
    const short = held !== undefined && held * 365 < 30;
    return moneyOut({
      gain,
      returnPercent: round(div(fromCents(gain) * 100n, fromCents(cost)), 4),
      annualisedReturnPercent: held !== undefined && !short && ratio > 0 ? Number(((Math.pow(ratio, 1 / held) - 1) * 100).toFixed(4)) : undefined,
      annualisedNote: short ? 'Not annualised: the holding is under 30 days, and compounding so short a return over a year would be meaningless.' : undefined,
      costBasis: cost,
      proceeds,
      dividends: income > 0n ? income : undefined,
      breakEvenSellPrice: round(div(fromCents(cost + cents(sellFees, 'sellFees') - income), qty), 4),
      holdingYears: held !== undefined ? clean(held) : undefined,
      formula: 'gain = (sell price × shares - sell fees) + dividends - (buy price × shares + buy fees); annualised = (1 + return)^(1 / years) - 1, with years = days / 365',
      note: 'Before tax.',
    });
  },
};

// ----- average cost and averaging down -----

function parseLots(input: string, notes: string[]): { shares: Fx; price: Fx; fees: Cents }[] {
  const lots: { shares: Fx; price: Fx; fees: Cents }[] = [];
  input.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const where = `Purchase line ${index + 1} ("${line.slice(0, 40)}")`;
    // Fields split at @ or "at", at ; tab or |, at a comma followed by a space, or at spaces ("fee" and
    // "+" may introduce the fees). A comma between digits stays in its number: "1,000" or "158,40".
    const fields = line.replace(/[$£€₹¥]/g, '').replace(/\b(?:fees?|commission)\b|\+/gi, ' ')
      .split(/\s*(?:@|\bat\b|[;\t|])\s*|,\s+|\s+/i).map((field) => field.replace(/,$/, '')).filter(Boolean);
    need(fields.length >= 2 && fields.length <= 3 && fields.every((field) => /\d/.test(field)), `${where} must be "shares, price" with optional fees, such as "10 @ 152.30" or "10 @ 152.30, 4.95" (between fields, put @, spaces, or a comma and a space)`);
    const [shares, price, fees = 0] = fields.map((field) => {
      const { value, note } = readAmount(field, where);
      if (note) notes.push(note);
      return value;
    });
    need(shares! > 0 && price! >= 0, `Purchase line ${index + 1}: shares must be above 0 and the price 0 or more`);
    lots.push({ shares: fx(shares!), price: fx(price!), fees: cents(fees, `fees on line ${index + 1}`) });
  });
  need(lots.length > 0, 'List at least one purchase, one per line: shares, price');
  return lots;
}

export const averageCost: Engine = {
  id: 'money-average-cost',
  formula: [
    {
      title: 'Average cost',
      lines: ['average = C ÷ S'],
      where: { average: 'the average cost of one share', C: 'the total paid for every purchase, fees included', S: 'the total number of shares bought' },
      assumes: ['The average is rounded to four decimal places.'],
      inputs: { C: 'data:totalCost', S: 'data:totalShares' },
      results: { average: 'averageCost' },
      within: 0.00005,
      cases: [{ purchases: '10 @ 150\n20 @ 120' }, { purchases: '10 @ 152.30, 4.95\n5 @ 140, 1.50\n12 @ 133.25' }, { purchases: '100 @ 8.4\n250 @ 7.15\n75 @ 6.9' }, { purchases: '3 @ 412.5\n2 @ 388' }],
    },
    {
      title: 'Shares to buy to reach a target average',
      lines: ['x = (C − T × S) ÷ (T − N)'],
      where: { x: 'the number of shares to buy at the next price', C: 'the total paid so far, fees included', S: 'the number of shares held', T: 'the average cost wanted', N: 'the price of the next purchase' },
      assumes: [
        'The target must lie between the next price and the average now.',
        'Part of a share cannot always be bought, so the next whole number of shares is given too.',
      ],
      inputs: { C: 'data:totalCost', S: 'data:totalShares', T: 'targetAverage', N: 'nextPrice' },
      results: { x: 'sharesToBuy' },
      within: 0.0000005,
      cases: [{ purchases: '10 @ 150\n20 @ 120', nextPrice: 100, targetAverage: 115 }, { purchases: '100 @ 8.4\n250 @ 7.15', nextPrice: 6.2, targetAverage: 7 }],
      covers: (args) => args.nextPrice !== undefined && args.targetAverage !== undefined,
    },
  ],
  params: {
    purchases: { type: 'text', required: true, description: 'One purchase per line: shares, price, and optionally fees, such as "10 @ 152.30", "10 @ 152.30, 4.95" or "5, 140, 1.50". A comma between digits belongs to the number (1,000 or a decimal comma, 158,40).' },
    nextPrice: optNum('Price of a planned purchase, to see how many shares bring the average to targetAverage.'),
    targetAverage: optNum('The average cost you want after the planned purchase.'),
  },
  run({ purchases, nextPrice, targetAverage }) {
    const notes: string[] = [];
    const lots = parseLots(purchases, notes);
    const totalShares = lots.reduce((sum, lot) => sum + lot.shares, 0n);
    const totalCost = lots.reduce((sum, lot) => sum + mul(lot.shares, lot.price) + fromCents(lot.fees), 0n);
    const average = div(totalCost, totalShares);
    const result: Record<string, unknown> = {
      totalShares: clean(toNumber(totalShares)),
      totalCost: toCents(totalCost),
      averageCost: round(average, 4),
      formula: 'average = (Σ shares × price + fees) / Σ shares',
    };
    if (nextPrice !== undefined || targetAverage !== undefined) {
      need(nextPrice !== undefined && targetAverage !== undefined, 'Give both "nextPrice" and "targetAverage"');
      const next = fx(nextPrice);
      const target = fx(targetAverage);
      const between = (target < average && target > next) || (target > average && target < next);
      need(between, `"targetAverage" must lie between the next price (${nextPrice}) and the current average (${round(average, 4)})`);
      // (cost + x × next) / (shares + x) = target, so x = (cost - target × shares) / (target - next).
      const exact = div(totalCost - mul(target, totalShares), target - next);
      const whole = floorDiv(exact + ONE - 1n, ONE);
      Object.assign(result, {
        sharesToBuy: Number(toNumber(exact).toFixed(6)),
        wholeSharesToBuy: Number(whole),
        costOfPurchase: toCents(mul(fxInt(whole), next)),
        newAverage: round(div(totalCost + mul(fxInt(whole), next), totalShares + fxInt(whole)), 4),
      });
    }
    const base = moneyOut(result);
    return notes.length ? { ...base, data: { ...(base.data as object), notes }, note: notes.join(' ') } : base;
  },
};

// ----- position size -----

export const positionSize: Engine = {
  id: 'money-position-size',
  formula: [
    {
      title: 'Position size',
      when: { wholeUnits: true },
      lines: ['units = floor(risk ÷ |E − S|)', 'risk = A × r ÷ 100', 'value = units × E'],
      where: { units: 'the number of shares or units to trade', risk: 'the most to lose if the stop is hit', value: 'the value of the position', A: 'the value of the trading account', r: 'the share of the account to risk, in percent', E: 'the entry price', S: 'the stop-loss price' },
      assumes: [
        'The size is rounded down to a whole number of units; with fractions allowed it is kept to six decimal places.',
        'Fees, slippage and a price that jumps past the stop are left out.',
      ],
      inputs: { A: 'accountSize', r: 'riskPercent', E: 'entryPrice', S: 'stopPrice' },
      results: { units: 'units', risk: 'riskAmount', value: 'positionValue' },
      within: { risk: 0.005, value: 0.005 },
      cases: [{ accountSize: 25000, entryPrice: 50, stopPrice: 47.5 }, { accountSize: 10000, riskPercent: 2, entryPrice: 30, stopPrice: 33 }, { accountSize: 48000, riskPercent: 0.75, entryPrice: 112.4, stopPrice: 108.9 }],
    },
    {
      title: 'Reward to risk, when a target is given',
      lines: ['RR = |T − E| ÷ |E − S|'],
      where: { RR: 'the reward-to-risk ratio: the gain at the target for each unit of money risked', T: 'the target price', E: 'the entry price', S: 'the stop-loss price' },
      assumes: ['The ratio is rounded to two decimal places.'],
      inputs: { T: 'targetPrice', E: 'entryPrice', S: 'stopPrice' },
      results: { RR: 'rewardToRisk' },
      within: 0.005,
      cases: [{ accountSize: 25000, entryPrice: 50, stopPrice: 47.5, targetPrice: 57.5 }, { accountSize: 10000, riskPercent: 2, entryPrice: 30, stopPrice: 33, targetPrice: 22.8 }],
      covers: (args) => args.targetPrice !== undefined,
    },
  ],
  params: {
    accountSize: numParam('Value of the trading account.'),
    riskPercent: numParam('Most of the account to lose if the stop is hit, in percent.', 1),
    entryPrice: numParam('Price you plan to buy (or short) at.'),
    stopPrice: numParam('Stop-loss price; below the entry for a long trade, above it for a short.'),
    targetPrice: optNum('Profit target, for the reward-to-risk ratio.'),
    wholeUnits: { type: 'boolean', default: true, description: 'Round the size down to whole shares or units; false allows fractions.' },
  },
  run({ accountSize, riskPercent, entryPrice, stopPrice, targetPrice, wholeUnits }) {
    const account = cents(accountSize, 'accountSize');
    need(account > 0n, '"accountSize" must be greater than 0');
    need(riskPercent > 0 && riskPercent <= 100, '"riskPercent" must be above 0 and at most 100');
    const entry = fx(entryPrice);
    const stop = fx(stopPrice);
    need(entry > 0n && stop >= 0n, 'Prices must be positive');
    need(entry !== stop, '"stopPrice" must differ from "entryPrice"');
    const long = stop < entry;
    const perUnit = long ? entry - stop : stop - entry;
    const risk = centsTimes(account, pct(riskPercent));
    const exact = div(fromCents(risk), perUnit);
    const size = wholeUnits ? (exact / ONE) * ONE : exact;
    need(size > 0n, 'The risk allowed is smaller than the loss on one unit; risk more, or use a closer stop');
    const position = mul(size, entry);
    const result: Record<string, unknown> = {
      direction: long ? 'long' : 'short',
      units: wholeUnits ? Number(size / ONE) : Number(toNumber(size).toFixed(6)),
      riskAmount: risk,
      riskPerUnit: round(perUnit, 4),
      actualRisk: toCents(mul(size, perUnit)),
      positionValue: toCents(position),
      positionPercentOfAccount: round(div(position * 100n, fromCents(account)), 2),
    };
    if (targetPrice !== undefined) {
      const target = fx(targetPrice);
      const reward = long ? target - entry : entry - target;
      need(reward > 0n, `"targetPrice" must be ${long ? 'above' : 'below'} the entry for a ${long ? 'long' : 'short'} trade`);
      result.rewardToRisk = round(div(reward, perUnit), 2);
      result.potentialProfit = toCents(mul(size, reward));
    }
    if (toNumber(position) > toNumber(fromCents(account))) result.warning = 'The position is bigger than the account, so it needs leverage or margin.';
    result.formula = 'units = account × risk% / |entry - stop|';
    result.note = 'Leaves out fees, slippage and price gaps past the stop. A calculator, not trading advice.';
    return moneyOut(result);
  },
};

// ----- options profit at expiry -----

interface Leg { side: 1n | -1n; kind: 'call' | 'put' | 'stock'; strike: Fx; premium: Fx; qty: Fx; text: string }

function parseLegs(input: string, multiplier: Fx, notes: string[]): Leg[] {
  const legs: Leg[] = [];
  input.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim().toLowerCase();
    if (!line || line.startsWith('#')) return;
    // A comma ending a word separates; one between digits belongs to the number ("1,5" is 1.5, read with a note).
    const words = line.replace(/[$@]/g, ' ').split(/\s+/).map((word) => word.replace(/,$/, '')).filter(Boolean);
    const where = `Leg ${index + 1} ("${raw.trim().slice(0, 40)}")`;
    need(words.length >= 3, `${where} must be like "long call 100 2.50" or "short put 95 1.20 2" (side, type, strike, premium, contracts) or "long stock 98 100" (price, shares)`);
    const side = ['long', 'buy', 'bought'].includes(words[0]!) ? 1n : ['short', 'sell', 'sold', 'write', 'wrote'].includes(words[0]!) ? -1n : undefined;
    need(side, `${where}: start with long or short (buy or sell)`);
    const kind = words[1]!.replace(/s$/, '');
    need(kind === 'call' || kind === 'put' || kind === 'stock' || kind === 'share', `${where}: the second word must be call, put or stock`);
    const numbers = words.slice(2).map((word) => {
      need(/^[+-]?[\d.,]+$/.test(word), `${where}: strike, premium and quantity must be plain numbers`);
      const { value, note } = readAmount(word, where);
      if (note) notes.push(note);
      return value;
    });
    need(numbers.every((n) => n >= 0), `${where}: strike, premium and quantity must be plain numbers`);
    if (kind === 'stock' || kind === 'share') {
      need(numbers.length >= 1 && numbers.length <= 2, `${where}: a stock leg is "long stock <price> [shares]"`);
      legs.push({ side, kind: 'stock', strike: fx(numbers[0]!), premium: 0n, qty: fx(numbers[1] ?? 100), text: raw.trim() });
    } else {
      need(numbers.length >= 2 && numbers.length <= 3, `${where}: an option leg is "<side> ${kind} <strike> <premium> [contracts]"`);
      legs.push({ side, kind, strike: fx(numbers[0]!), premium: fx(numbers[1]!), qty: mul(fx(numbers[2] ?? 1), multiplier), text: raw.trim() });
    }
  });
  need(legs.length > 0 && legs.length <= 20, 'Give from 1 to 20 legs, one per line');
  return legs;
}

/** Profit of all legs at expiry if the underlying is at `s`. */
function payoff(legs: Leg[], s: Fx): Fx {
  let total = 0n;
  for (const leg of legs) {
    const intrinsic = leg.kind === 'stock' ? s - leg.strike
      : leg.kind === 'call' ? (s > leg.strike ? s - leg.strike : 0n) : (s < leg.strike ? leg.strike - s : 0n);
    total += leg.side * mul(intrinsic - leg.premium, leg.qty);
  }
  return total;
}

export const optionsProfit: Engine = {
  id: 'money-options-profit',
  params: {
    legs: { type: 'text', required: true, description: 'One leg per line: "long call 100 2.50" (side, call or put, strike, premium per share, contracts, default 1), or "long stock 98 100" (price, shares).' },
    priceAtExpiry: optNum('Underlying price at expiry to price the position at.'),
    multiplier: numParam('Shares per contract.', 100),
  },
  run({ legs: input, priceAtExpiry, multiplier }) {
    need(multiplier > 0, '"multiplier" must be greater than 0');
    const notes: string[] = [];
    const legs = parseLegs(input, fx(multiplier), notes);
    const strikes = [...new Set(legs.map((leg) => leg.strike))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    // The payoff is a straight line between strikes; its slope above the top strike decides "unlimited".
    const top = strikes.at(-1)!;
    const upSlope = payoff(legs, top + ONE) - payoff(legs, top);
    const points = [0n, ...strikes];
    const values = points.map((s) => payoff(legs, s));
    const maxAt = values.reduce((a, b) => (b > a ? b : a));
    const minAt = values.reduce((a, b) => (b < a ? b : a));
    const breakevens: number[] = [];
    for (let k = 0; k < points.length - 1; k++) {
      const [a, b] = [values[k]!, values[k + 1]!];
      if (a === 0n) breakevens.push(round(points[k]!, 4));
      if ((a < 0n && b > 0n) || (a > 0n && b < 0n)) breakevens.push(round(points[k]! + div(mul(-a, points[k + 1]! - points[k]!), b - a), 4));
    }
    const last = values.at(-1)!;
    if (last === 0n) breakevens.push(round(top, 4));
    else if (upSlope !== 0n && (last < 0n) === (upSlope > 0n)) breakevens.push(round(top + div(-last, upSlope), 4));
    const net = legs.reduce((sum, leg) => sum + (leg.kind === 'stock' ? -leg.side * mul(leg.strike, leg.qty) : -leg.side * mul(leg.premium, leg.qty)), 0n);
    const result: Record<string, unknown> = {
      profitAtExpiry: priceAtExpiry === undefined ? undefined : toCents(payoff(legs, fx(priceAtExpiry))),
      maxProfit: upSlope > 0n ? 'unlimited' : toCents(maxAt > last ? maxAt : last),
      maxLoss: upSlope < 0n ? 'unlimited' : toCents(minAt < last ? minAt : last),
      breakevens: [...new Set(breakevens)],
      netCashAtOpen: toCents(net),
      opening: net < 0n ? 'debit (you pay)' : net > 0n ? 'credit (you receive)' : 'even',
    };
    // A small table: zero, each strike, the break-evens, and 20% either side.
    const grid = new Set<string>([...strikes.map((s) => toNumber(s)), ...breakevens, toNumber(strikes[0]!) * 0.8, toNumber(top) * 1.2, ...(priceAtExpiry === undefined ? [] : [priceAtExpiry])].map((v) => v.toFixed(2)));
    const points2 = [...grid].map(Number).sort((a, b) => a - b).map((s) => ({ price: s, profit: round(payoff(legs, fx(s)), 2) }));
    const rows = points2.map((row) => [row.price.toFixed(2), row.profit.toFixed(2)]);
    result.formula = 'at expiry: call = max(S - K, 0), put = max(K - S, 0); profit = side × (value - premium) × contracts × multiplier, summed over legs';
    result.note = 'At expiry only, before fees; early exercise and the value of time before expiry are not modelled. A calculator, not trading advice.';
    const base = moneyOut(result);
    return { text: `${base.text}\n\n${table(['price', 'profit'], rows)}`, data: { ...base.data as object, table: points2, ...(notes.length ? { notes } : {}) }, ...(notes.length ? { note: notes.join(' ') } : {}) };
  },
};

// ----- retirement and FIRE -----

export const retirement: Engine = {
  id: 'money-retirement',
  formula: {
    lines: [
      'target = S ÷ (w ÷ 100)',
      'P = B × (1 + i)^n + C × ((1 + i)^n − 1) ÷ i',
      'needed = max(0, (target − B × (1 + i)^n) × i ÷ ((1 + i)^n − 1))',
      'i = (1 + R ÷ 1200) ÷ (1 + I ÷ 1200) − 1',
      'n = (r − a) × 12',
    ],
    where: {
      target: 'the pot to retire on', P: 'the pot at retirement, in today’s money', needed: 'the amount to add each month to reach the target',
      S: 'the yearly spending wanted in retirement, in today’s money', w: 'the share of the pot spent each year, in percent',
      B: 'the amount saved so far', C: 'the amount added each month', i: 'the return for one month after inflation, as a fraction',
      R: 'the yearly return in percent', I: 'the yearly inflation in percent', n: 'the number of months until retirement', r: 'the retirement age', a: 'the age now',
    },
    assumes: [
      'The target is the yearly spending divided by the withdrawal rate: 25 times the spending at 4%.',
      'Each month’s amount goes in at the end of the month, and the return and inflation never change.',
      'The amount needed each month is rounded up to the cent; tax, fees and pensions are left out.',
    ],
    inputs: { S: 'annualSpending', w: 'withdrawalRatePercent', B: 'currentSavings', C: 'monthlyContribution', R: 'annualReturnPercent', I: 'inflationPercent', r: 'retirementAge', a: 'currentAge' },
    results: { target: 'targetNestEgg', P: 'projectedAtRetirement', needed: 'monthlyContributionNeeded' },
    within: { target: 0.005, P: 0.005, needed: 0.01 },
    cases: [
      { currentAge: 30, retirementAge: 60, currentSavings: 50000, monthlyContribution: 1000, annualSpending: 40000, annualReturnPercent: 7, inflationPercent: 3 },
      { currentAge: 42, retirementAge: 67, currentSavings: 120000, monthlyContribution: 650, annualSpending: 36000, annualReturnPercent: 5.5, inflationPercent: 2.2, withdrawalRatePercent: 3.5 },
    ],
    covers: (args) => args.annualReturnPercent !== args.inflationPercent,
  },
  params: {
    currentAge: numParam('Your age now.'),
    retirementAge: numParam('The age you want to stop working.', 65),
    currentSavings: numParam('Invested for retirement so far.', 0),
    monthlyContribution: numParam('Added each month until retirement.', 0),
    annualSpending: numParam('Yearly spending you want in retirement, in today\'s money.'),
    annualReturnPercent: numParam('Assumed yearly investment return in percent, before inflation.'),
    inflationPercent: numParam('Assumed yearly inflation in percent; results are in today\'s money.', 0),
    withdrawalRatePercent: numParam('Share of the pot you plan to spend each year, in percent (the "4% rule").', 4),
  },
  run({ currentAge, retirementAge, currentSavings, monthlyContribution, annualSpending, annualReturnPercent, inflationPercent, withdrawalRatePercent }) {
    need(Number.isInteger(currentAge) && currentAge >= 0 && currentAge < 120, '"currentAge" must be a whole number of years under 120');
    need(Number.isInteger(retirementAge) && retirementAge > currentAge && retirementAge <= 120, '"retirementAge" must be a whole number above "currentAge" and at most 120');
    percentIn('annualReturnPercent', annualReturnPercent, -100, 100);
    percentIn('inflationPercent', inflationPercent, -100, 100);
    need(withdrawalRatePercent > 0 && withdrawalRatePercent <= 100, '"withdrawalRatePercent" must be above 0 and at most 100');
    const spending = cents(annualSpending, 'annualSpending');
    need(spending > 0n, '"annualSpending" must be greater than 0');
    const saved = cents(currentSavings, 'currentSavings');
    const each = cents(monthlyContribution, 'monthlyContribution');
    // Work in today's money: the monthly real rate is (1 + r/12) / (1 + inflation/12) - 1.
    const real = div(ONE + rateFx(perPeriod(pct(annualReturnPercent), 12)), ONE + rateFx(perPeriod(pct(inflationPercent), 12))) - ONE;
    const target = toCents(div(fromCents(spending), pct(withdrawalRatePercent)));
    const months = (retirementAge - currentAge) * 12;
    let pot: Fx = fromCents(saved);
    let fiMonth: number | undefined = pot >= fromCents(target) ? 0 : undefined;
    let atRetirement: Fx = 0n;
    for (let m = 1; m <= Math.max(months, 1200); m++) {
      pot += mul(pot, real) + fromCents(each);
      if (m === months) atRetirement = pot;
      if (fiMonth === undefined && pot >= fromCents(target)) fiMonth = m;
      if (m >= months && fiMonth !== undefined) break;
    }
    const growth = pow(ONE + real, months);
    const gap = fromCents(target) - mul(fromCents(saved), growth);
    const needed = gap <= 0n ? 0n : ceilCents(real === 0n ? gap / BigInt(months) : div(mul(gap, real), growth - ONE));
    const projected = toCents(atRetirement);
    const horizon = Math.max(months, 1200) / 12;
    const result = moneyOut({
      targetNestEgg: target,
      projectedAtRetirement: projected,
      onTrack: projected >= target,
      surplusOrShortfall: projected - target,
      monthlyContributionNeeded: needed,
      financialIndependenceAge: fiMonth === undefined ? undefined : clean(currentAge + fiMonth / 12),
      yearsToFinancialIndependence: fiMonth === undefined ? `never: the target is not reached within ${horizon} years at these figures` : span(fiMonth),
      sustainableAnnualSpending: centsTimes(projected, pct(withdrawalRatePercent)),
      formula: `target = yearly spending / ${withdrawalRatePercent}%; savings grow at the real rate (1 + ${annualReturnPercent}%/12) / (1 + ${inflationPercent}%/12) - 1 a month with contributions at each month's end`,
      note: `${withdrawalRatePercent === 4 ? 'The 4% rule is a rule of thumb' : `A ${withdrawalRatePercent}% withdrawal rate is a rule of thumb (the "4% rule" comes`} from past US market returns${withdrawalRatePercent === 4 ? '' : ')'}, not a promise. Tax, fees and pensions are left out. A calculator, not financial advice.`,
    });
    // The age reads as years and months in the text (62 years 11 months), not 62.9166666667.
    const age = fiMonth === undefined ? undefined : span(currentAge * 12 + fiMonth);
    return { ...result, text: result.text.replace(/^financialIndependenceAge: .*$/m, `financialIndependenceAge: ${age}`) };
  },
};

// ----- 401(k) and IRA -----

export const retirementAccount: Engine = {
  id: 'money-401k',
  formula: [
    {
      title: 'What you put in over the first year',
      lines: ['own = S × c ÷ 100'],
      where: { own: 'what you put in over the year', S: 'the yearly salary', c: 'your contribution in percent of the salary' },
      assumes: [
        'With a yearly pay rise, each later year is worked out the same way on that year’s salary.',
        'The balance is then built up month by month, each year’s amount going in as twelve equal parts.',
      ],
      inputs: { S: 'salary', c: 'contributionPercent' },
      results: { own: 'byYear.0.yourContribution' },
      within: 0.005,
      cases: [
        { currentAge: 60, retirementAge: 65, salary: 80000, contributionPercent: 10, employerMatchPercent: 50, matchLimitPercent: 6, annualReturnPercent: 6, currentBalance: 100000, salaryIncreasePercent: 2 },
        { currentAge: 34, retirementAge: 67, salary: 61200, contributionPercent: 3, annualReturnPercent: 5.5 },
      ],
      covers: (args) => args.contributionPercent !== undefined && args.contributionLimit === undefined,
    },
    {
      title: 'What the employer adds over the first year',
      unless: { employerMatchPercent: 0 },
      lines: ['match = min(own, S × L ÷ 100) × m ÷ 100', 'own = S × c ÷ 100'],
      where: {
        match: 'what the employer adds over the year', own: 'what you put in over the year', S: 'the yearly salary', c: 'your contribution in percent of the salary',
        L: 'the share of the salary the employer matches up to, in percent', m: 'the employer match in percent of what you put in',
      },
      assumes: ['The employer’s match counts only the part of what you put in that is within L percent of the salary.'],
      inputs: { S: 'salary', c: 'contributionPercent', L: 'matchLimitPercent', m: 'employerMatchPercent' },
      results: { match: 'byYear.0.employerContribution' },
      within: 0.005,
      cases: [
        { currentAge: 60, retirementAge: 65, salary: 80000, contributionPercent: 10, employerMatchPercent: 50, matchLimitPercent: 6, annualReturnPercent: 6, currentBalance: 100000, salaryIncreasePercent: 2 },
        { currentAge: 34, retirementAge: 67, salary: 61200, contributionPercent: 3, employerMatchPercent: 100, matchLimitPercent: 4, annualReturnPercent: 5.5 },
      ],
      covers: (args) => args.contributionPercent !== undefined && args.matchLimitPercent !== undefined && args.contributionLimit === undefined,
    },
  ],
  params: {
    currentAge: numParam('Your age now.'),
    retirementAge: numParam('Age you will stop contributing and retire.', 65),
    currentBalance: numParam('Balance in the account now.', 0),
    salary: optNum('Yearly salary, needed for contributionPercent and an employer match.'),
    contributionPercent: optNum('Your contribution as a percent of salary. Give this or annualContribution.'),
    annualContribution: optNum('Your contribution as a fixed amount per year.'),
    employerMatchPercent: numParam('The employer adds this percent of what you put in (50 means 50 cents per dollar).', 0),
    matchLimitPercent: optNum('The employer matches only up to this percent of your salary (often 6).'),
    contributionLimit: optNum('Most you may contribute in a year (type this year\'s legal limit).'),
    salaryIncreasePercent: numParam('Yearly pay rise in percent; a percent contribution rises with it.', 0),
    annualReturnPercent: numParam('Assumed yearly return in percent, compounded monthly.'),
  },
  run(args) {
    const { currentAge, retirementAge, employerMatchPercent, salaryIncreasePercent, annualReturnPercent, contributionPercent, annualContribution, matchLimitPercent, contributionLimit } = args;
    need(Number.isInteger(currentAge) && currentAge >= 0 && currentAge < 120, '"currentAge" must be a whole number of years under 120');
    need(Number.isInteger(retirementAge) && retirementAge > currentAge && retirementAge <= 120, '"retirementAge" must be a whole number above "currentAge" and at most 120');
    need((contributionPercent === undefined) !== (annualContribution === undefined), 'Give exactly one of "contributionPercent" or "annualContribution"');
    need(contributionPercent === undefined || args.salary !== undefined, '"contributionPercent" needs "salary"');
    need(matchLimitPercent === undefined || args.salary !== undefined, '"matchLimitPercent" needs "salary"');
    if (contributionPercent !== undefined) need(contributionPercent >= 0 && contributionPercent <= 100, '"contributionPercent" must be from 0 to 100');
    need(employerMatchPercent >= 0 && employerMatchPercent <= 1000, '"employerMatchPercent" must be from 0 to 1000');
    percentIn('salaryIncreasePercent', salaryIncreasePercent, -100, 100);
    percentIn('annualReturnPercent', annualReturnPercent, -100, 100);
    const limit = contributionLimit === undefined ? undefined : cents(contributionLimit, 'contributionLimit');
    let salary = args.salary === undefined ? 0n : cents(args.salary, 'salary');
    const rate = perPeriod(pct(annualReturnPercent), 12);
    let balance: Fx = fromCents(cents(args.currentBalance, 'currentBalance'));
    let yours: Cents = 0n;
    let theirs: Cents = 0n;
    const rows: (string | number)[][] = [];
    const byYear: { age: number; salary?: number; yourContribution: number; employerContribution: number; balance: number }[] = [];
    let capped = 0;
    let wanted: Cents = 0n;
    for (let age = currentAge; age < retirementAge; age++) {
      if (age > currentAge) salary = centsTimes(salary, ONE + pct(salaryIncreasePercent));
      let own = contributionPercent !== undefined ? centsTimes(salary, pct(contributionPercent)) : cents(annualContribution, 'annualContribution');
      if (limit !== undefined && own > limit) { capped += 1; if (own > wanted) wanted = own; own = limit; }
      const matchable = matchLimitPercent === undefined ? own : (() => { const cap = centsTimes(salary, pct(matchLimitPercent)); return own < cap ? own : cap; })();
      const match = centsTimes(matchable, pct(employerMatchPercent));
      // Paid in twelve equal monthly parts (to the cent), each at the end of its month.
      const ownParts = share(own, Array(12).fill(ONE));
      const matchParts = share(match, Array(12).fill(ONE));
      for (let m = 0; m < 12; m++) balance += times(balance, rate) + fromCents(ownParts[m]! + matchParts[m]!);
      yours += own;
      theirs += match;
      byYear.push({ age: age + 1, salary: args.salary === undefined ? undefined : num(salary), yourContribution: num(own), employerContribution: num(match), balance: round(balance, 2) });
      rows.push([age + 1, money(own), money(match), money(toCents(balance))]);
    }
    const final = toCents(balance);
    const start = cents(args.currentBalance, 'currentBalance');
    const base = moneyOut({
      balanceAtRetirement: final,
      yourContributions: yours,
      employerContributions: theirs,
      investmentGrowth: final - start - yours - theirs,
      years: retirementAge - currentAge,
      byYear,
      // Say when the limit cut a contribution: the table alone shows the limit with no word why.
      cappedYears: limit === undefined ? undefined : capped,
      note: `${capped ? `Your contribution of up to ${money(wanted)} a year is capped at the ${money(limit!)} contribution limit you gave, in ${capped === retirementAge - currentAge ? 'every year' : `${capped} of ${retirementAge - currentAge} years`}; the IRS limits for 2026 are 7,500 for an IRA and 24,500 for a 401(k), before catch-up contributions. ` : ''}Amounts are not adjusted for inflation; tax, fees and catch-up contributions are left out, and returns are not guaranteed. A calculator, not financial advice.`,
    });
    return { text: `${base.text.split('\n').filter((line) => !line.startsWith('byYear')).join('\n')}\n\n${table(['age', 'you', 'employer', 'balance'], rows)}`, data: base.data };
  },
};

