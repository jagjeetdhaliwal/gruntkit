// Budgets, net worth, savings buffers and pay, in exact cents.
import type { Engine } from '../../registry.ts';
import { clean, need, num as numParam, optNum } from '../calc/util.ts';
import {
  ONE, cents, centsTimes, div, fromCents, fx, labelledAmount, labelledAmounts, money, moneyOut, mul, num, pct, perPeriod, round, share, span, table, toCents, toNumber, type Cents,
} from './fixed.ts';

// ----- 50/30/20 budget -----

const BUCKETS = ['needs', 'wants', 'savings'] as const;
type Bucket = (typeof BUCKETS)[number];

const BUCKET_WORDS: Record<string, Bucket> = {
  need: 'needs', needs: 'needs', essential: 'needs', essentials: 'needs',
  want: 'wants', wants: 'wants', lifestyle: 'wants',
  saving: 'savings', savings: 'savings', save: 'savings', debt: 'savings', invest: 'savings', investing: 'savings',
};

export const budgetCalculator: Engine = {
  id: 'money-budget',
  formula: {
    lines: ['needs = I × n ÷ 100', 'wants = I × w ÷ 100', 'savings = I × s ÷ 100'],
    where: {
      needs: 'the amount for needs', wants: 'the amount for wants', savings: 'the amount for saving and paying debt off',
      I: 'the income for a month after tax', n: 'the share for needs in percent', w: 'the share for wants in percent', s: 'the share for savings in percent',
    },
    assumes: [
      'The three shares add up to 100; the usual split is 50, 30 and 20.',
      'Each amount is in whole cents and the three add up to the income, so one of them can be a cent off its share.',
    ],
    inputs: { I: 'monthlyIncome', n: 'needsPercent', w: 'wantsPercent', s: 'savingsPercent' },
    results: { needs: 'needs', wants: 'wants', savings: 'savings' },
    within: 0.01,
    cases: [{ monthlyIncome: 4321.01 }, { monthlyIncome: 2875.4, needsPercent: 60, wantsPercent: 25, savingsPercent: 15 }, { monthlyIncome: 6150 }, { monthlyIncome: 3499.99, needsPercent: 55, wantsPercent: 30, savingsPercent: 15 }],
  },
  params: {
    monthlyIncome: numParam('Take-home (after-tax) income per month.'),
    needsPercent: numParam('Share for needs: housing, bills, groceries, transport, minimum debt payments.', 50),
    wantsPercent: numParam('Share for wants: eating out, hobbies, holidays, subscriptions.', 30),
    savingsPercent: numParam('Share for saving and paying debt off faster.', 20),
    expenses: { type: 'text', description: 'Optional spending to check against the plan, one per line: "label, amount, needs|wants|savings", such as "Rent, 1200, needs".' },
  },
  run({ monthlyIncome, needsPercent, wantsPercent, savingsPercent, expenses }) {
    const income = cents(monthlyIncome, 'monthlyIncome');
    need(income > 0n, '"monthlyIncome" must be greater than 0');
    const shares = [needsPercent, wantsPercent, savingsPercent].map((p, k) => {
      need(p >= 0 && p <= 100, `"${BUCKETS[k]}Percent" must be from 0 to 100`);
      return fx(p);
    });
    need(shares.reduce((a, b) => a + b, 0n) === 100n * ONE, `The three percentages must add up to 100 (they add up to ${clean(needsPercent + wantsPercent + savingsPercent)})`);
    // Split in whole cents so the three parts add up to the income exactly.
    const plan = share(income, shares);
    const data: Record<string, unknown> = { needs: num(plan[0]!), wants: num(plan[1]!), savings: num(plan[2]!) };
    const lines = BUCKETS.map((bucket, k) => `${bucket} (${clean([needsPercent, wantsPercent, savingsPercent][k]!)}%): ${money(plan[k]!)}`);
    if (expenses && expenses.trim()) {
      const actual: Record<Bucket, Cents> = { needs: 0n, wants: 0n, savings: 0n };
      const notes: string[] = [];
      expenses.split(/\r?\n/).forEach((raw: string, index: number) => {
        const line = raw.trim();
        if (!line || line.startsWith('#')) return;
        const match = /^(.*?)[\s,;:|]+(needs?|wants?|savings?|save|essentials?|lifestyle|debt|invest(?:ing)?)$/i.exec(line);
        need(match, `Expense line ${index + 1} ("${line.slice(0, 40)}") must end with needs, wants or savings, such as "Rent, 1200, needs"`);
        const bucket = BUCKET_WORDS[match[2]!.toLowerCase()]!;
        const item = labelledAmount(match[1]!, `Expense line ${index + 1}`);
        if (item.note) notes.push(item.note);
        actual[bucket] += item.amount;
      });
      const spent = actual.needs + actual.wants + actual.savings;
      data.actual = { needs: num(actual.needs), wants: num(actual.wants), savings: num(actual.savings) };
      data.leftOver = num(income - spent);
      lines.push('', table(['bucket', 'plan', 'actual', 'difference'], BUCKETS.map((bucket, k) => [bucket, money(plan[k]!), money(actual[bucket]), money(plan[k]! - actual[bucket])])));
      lines.push('', `${income - spent >= 0n ? 'not yet assigned' : 'over income by'}: ${money(income - spent >= 0n ? income - spent : spent - income)}`);
      if (notes.length) {
        data.notes = notes;
        return { text: lines.join('\n'), data, note: notes.join(' ') };
      }
    }
    return { text: lines.join('\n'), data };
  },
};

// ----- net worth -----

export const netWorth: Engine = {
  id: 'money-net-worth',
  formula: {
    lines: ['net = A − L', 'A = Σ(a)', 'L = Σ(l)', 'ratio = L ÷ A × 100'],
    where: {
      net: 'the net worth', A: 'the total of what you own', L: 'the total of what you owe', ratio: 'the debt as a percent of the assets',
      a: 'the value of each thing you own', l: 'the amount of each debt',
    },
    assumes: ['The ratio is rounded to two decimal places, and is left out when the assets are 0.'],
    inputs: { a: 'data:assets.*.amount', l: 'data:liabilities.*.amount' },
    results: { net: 'netWorth', A: 'totalAssets', L: 'totalLiabilities', ratio: 'debtToAssetPercent' },
    within: 0.005,
    cases: [
      { assets: 'House: 350,000\nSavings, 12000\nCar 8,500', liabilities: 'Mortgage, 210000\nCard, 1200.50' },
      { assets: 'Flat, 182000\nPension, 46300.25', liabilities: 'Mortgage, 121400\nStudent loan, 18250' },
      { assets: 'Savings, 9400\nCar, 6200', liabilities: 'Car loan, 7800.40\nCard, 2150' },
      { assets: 'Shares, 15250.75\nCash, 820', liabilities: 'Overdraft, 310.20' },
    ],
  },
  params: {
    assets: { type: 'text', required: true, description: 'What you own, one per line: "label, value", such as "Savings, 12000" or "House: 350,000".' },
    liabilities: { type: 'text', default: '', description: 'What you owe, one per line: "label, amount", such as "Mortgage, 210000".' },
  },
  run({ assets, liabilities }) {
    const owned = labelledAmounts(assets, 'Asset');
    const owed = labelledAmounts(liabilities ?? '', 'Liability');
    need(owned.length + owed.length > 0, 'List at least one asset or liability');
    const totalAssets = owned.reduce((sum, item) => sum + item.amount, 0n);
    const totalLiabilities = owed.reduce((sum, item) => sum + item.amount, 0n);
    const worth = totalAssets - totalLiabilities;
    const base = moneyOut({
      netWorth: worth,
      totalAssets,
      totalLiabilities,
      debtToAssetPercent: totalAssets > 0n ? round(div(fromCents(totalLiabilities) * 100n, fromCents(totalAssets)), 2) : undefined,
    });
    const rows = [...owned.map((item) => [item.label, money(item.amount)]), ...owed.map((item) => [item.label, `-${money(item.amount)}`])];
    // How a European-style amount was read (1.250,00 or 12,50), so a misreading cannot pass unseen.
    const notes = [...owned, ...owed].flatMap((item) => (item.note ? [item.note] : []));
    return {
      text: `${base.text}\n\n${table(['item', 'amount'], rows)}`,
      data: { ...(base.data as object), assets: owned.map((item) => ({ label: item.label, amount: num(item.amount) })), liabilities: owed.map((item) => ({ label: item.label, amount: num(item.amount) })), ...(notes.length ? { notes } : {}) },
      ...(notes.length ? { note: notes.join(' ') } : {}),
    };
  },
};

// ----- emergency fund -----

export const emergencyFund: Engine = {
  id: 'money-emergency-fund',
  formula: {
    lines: ['target = E × m', 'covered = S ÷ E', 'left = max(0, target − S)'],
    where: {
      target: 'the size of the fund to aim for', covered: 'the months of expenses the savings cover now', left: 'what is still to be saved',
      E: 'the essential spending for a month', m: 'the months of expenses to keep in reserve', S: 'the amount set aside already',
    },
    assumes: ['The months covered are rounded to one decimal place.'],
    inputs: { E: 'monthlyExpenses', m: 'months', S: 'currentSavings' },
    results: { target: 'target', covered: 'monthsCoveredNow', left: 'stillToSave' },
    within: { target: 0.005, covered: 0.05, left: 0.005 },
    cases: [{ monthlyExpenses: 2500, currentSavings: 4000 }, { monthlyExpenses: 1840, months: 4, currentSavings: 9200 }, { monthlyExpenses: 3125, months: 3 }],
  },
  params: {
    monthlyExpenses: numParam('Essential spending per month: housing, bills, food, transport, insurance, minimum debt payments.'),
    months: numParam('Months of expenses to keep in reserve; 3 to 6 is the usual advice.', 6),
    currentSavings: numParam('Already set aside.', 0),
    monthlySaving: optNum('What you can add each month, to see when you reach the target.'),
    annualRatePercent: numParam('Interest on the savings in percent, compounded monthly.', 0),
  },
  run({ monthlyExpenses, months, currentSavings, monthlySaving, annualRatePercent }) {
    const expenses = cents(monthlyExpenses, 'monthlyExpenses');
    need(expenses > 0n, '"monthlyExpenses" must be greater than 0');
    need(months > 0 && months <= 120, '"months" must be above 0 and at most 120');
    need(annualRatePercent >= 0 && annualRatePercent <= 100, '"annualRatePercent" must be from 0 to 100');
    const target = toCents(mul(fromCents(expenses), fx(months)));
    const saved = cents(currentSavings, 'currentSavings');
    const result: Record<string, unknown> = {
      target,
      monthsCoveredNow: round(div(fromCents(saved), fromCents(expenses)), 1),
      stillToSave: target > saved ? target - saved : 0n,
      funded: saved >= target,
    };
    if (monthlySaving !== undefined && saved < target) {
      const each = cents(monthlySaving, 'monthlySaving');
      need(each > 0n, '"monthlySaving" must be greater than 0');
      const rate = perPeriod(pct(annualRatePercent), 12);
      let pot = saved;
      let m = 0;
      while (pot < target) {
        m++;
        need(m <= 1200, 'The target is not reached within 100 years');
        pot += centsTimes(pot, rate) + each;
      }
      Object.assign(result, { monthsToTarget: m, timeToTarget: span(m) });
    }
    return moneyOut(result);
  },
};

// ----- pay raise -----

const PAY_PERIODS = ['hourly', 'weekly', 'monthly', 'annual'] as const;

export const payRaise: Engine = {
  id: 'money-pay-raise',
  formula: [
    {
      title: 'From a raise in percent',
      lines: ['N = P × (1 + r ÷ 100)', 'increase = N − P'],
      where: { N: 'the new pay', increase: 'the increase in pay', P: 'the pay now', r: 'the raise in percent' },
      assumes: ['The new pay is rounded to the cent, and is for the same period as the pay now.'],
      inputs: { P: 'currentPay', r: 'raisePercent' },
      results: { N: 'newPay', increase: 'increase' },
      within: 0.005,
      cases: [{ currentPay: 60000, raisePercent: 4 }, { currentPay: 18.4, period: 'hourly', raisePercent: 6.5 }, { currentPay: 3150, period: 'monthly', raisePercent: 2.8 }],
      covers: (args) => args.raisePercent !== undefined,
    },
    {
      title: 'From the new pay',
      lines: ['r = (N − P) ÷ P × 100', 'increase = N − P'],
      where: { r: 'the raise in percent', increase: 'the increase in pay', N: 'the new pay', P: 'the pay now' },
      assumes: ['The percent is rounded to four decimal places.'],
      inputs: { N: 'newPay', P: 'currentPay' },
      results: { r: 'raisePercent', increase: 'increase' },
      within: { r: 0.00005, increase: 0.005 },
      cases: [{ currentPay: 25, period: 'hourly', newPay: 27 }, { currentPay: 48500, newPay: 51250 }, { currentPay: 3150, period: 'monthly', newPay: 3090 }],
      covers: (args) => args.newPay !== undefined,
    },
    {
      title: 'In real terms, when inflation is given',
      lines: ['real = (N ÷ P ÷ (1 + i ÷ 100) − 1) × 100'],
      where: { real: 'the raise after inflation, in percent', N: 'the new pay', P: 'the pay now', i: 'the inflation over the year in percent' },
      assumes: ['A real raise below 0 means the new pay buys less than the old pay did.'],
      inputs: { N: 'data:newPay', P: 'currentPay', i: 'inflationPercent' },
      results: { real: 'realRaisePercent' },
      within: 0.00005,
      cases: [{ currentPay: 60000, raisePercent: 4, inflationPercent: 3 }, { currentPay: 48500, newPay: 51250, inflationPercent: 2.4 }, { currentPay: 3150, period: 'monthly', raisePercent: 1.5, inflationPercent: 3.8 }],
      covers: (args) => args.inflationPercent !== undefined,
    },
  ],
  params: {
    currentPay: numParam('Pay now, for the period below.'),
    period: { type: 'enum', values: PAY_PERIODS, default: 'annual', description: 'The period that pay is for.' },
    raisePercent: optNum('The raise in percent. Give this or newPay.'),
    newPay: optNum('The new pay for the same period, to find the raise in percent.'),
    hoursPerWeek: numParam('Hours worked per week, to convert between periods.', 40),
    weeksPerYear: numParam('Paid weeks per year.', 52),
    inflationPercent: optNum('Yearly inflation in percent, to see the raise in real terms.'),
  },
  run({ currentPay, period, raisePercent, newPay, hoursPerWeek, weeksPerYear, inflationPercent }) {
    const old = cents(currentPay, 'currentPay');
    need(old > 0n, '"currentPay" must be greater than 0');
    need((raisePercent === undefined) !== (newPay === undefined), 'Give exactly one of "raisePercent" or "newPay"');
    need(hoursPerWeek > 0 && hoursPerWeek <= 168, '"hoursPerWeek" must be above 0 and at most 168');
    need(weeksPerYear > 0 && weeksPerYear <= 53, '"weeksPerYear" must be above 0 and at most 53');
    let next: Cents;
    if (raisePercent !== undefined) {
      need(raisePercent > -100 && raisePercent <= 1000, '"raisePercent" must be above -100 and at most 1000');
      next = centsTimes(old, ONE + pct(raisePercent));
    } else next = cents(newPay!, 'newPay');
    const perYear: Record<string, bigint> = {
      hourly: mul(fx(hoursPerWeek), fx(weeksPerYear)), weekly: fx(weeksPerYear), monthly: 12n * ONE, annual: ONE,
    };
    const annualOf = (c: Cents) => mul(fromCents(c), perYear[period]!);
    const inPeriodCents = (c: Cents) => PAY_PERIODS.map((p) => toCents(div(annualOf(c), perYear[p]!)));
    const inPeriod = (c: Cents) => Object.fromEntries(PAY_PERIODS.map((p, k) => [p, num(inPeriodCents(c)[k]!)]));
    const raise = div(fromCents(next - old) * 100n, fromCents(old));
    const result: Record<string, unknown> = {
      newPay: next,
      increase: next - old,
      raisePercent: round(raise, 4),
      annualIncrease: toCents(annualOf(next - old)),
    };
    if (inflationPercent !== undefined) {
      need(inflationPercent > -100 && inflationPercent <= 1000, '"inflationPercent" must be above -100 and at most 1000');
      result.realRaisePercent = round(div(ONE + div(raise, 100n * ONE), ONE + pct(inflationPercent)) * 100n - 100n * ONE, 4);
      result.realRaiseFormula = '(1 + raise) / (1 + inflation) - 1';
    }
    const base = moneyOut(result);
    // Before and after for every period as a table; the data keeps them as objects.
    const [was, now] = [inPeriodCents(old), inPeriodCents(next)];
    const rows = PAY_PERIODS.map((p, k) => [p, money(was[k]!), money(now[k]!), money(now[k]! - was[k]!)]);
    const hours = `${clean(hoursPerWeek)} hours a week × ${clean(weeksPerYear)} weeks = ${toNumber(perYear.hourly!).toLocaleString('en-US', { maximumFractionDigits: 6 })} hours a year`;
    return {
      text: `${base.text}\n\n${table(['period', 'before', 'after', 'change'], rows)}\n\nhourly and weekly pay assume ${hours} (change hoursPerWeek and weeksPerYear to match yours)`,
      data: { ...(base.data as object), before: inPeriod(old), after: inPeriod(next), hoursPerYear: toNumber(perYear.hourly!) },
    };
  },
};

// ----- overtime -----

export const overtime: Engine = {
  id: 'money-overtime',
  formula: [
    {
      lines: ['pay = regular + overtime', 'regular = r × H', 'overtime = r × m × O', 'H = min(h, a)', 'O = max(0, h − a)'],
      where: {
        pay: 'the total pay for the period', regular: 'the pay for the regular hours', overtime: 'the pay for the overtime hours',
        H: 'the hours at the normal rate', O: 'the overtime hours', r: 'the normal pay for an hour', m: 'the overtime rate as a multiple of the normal rate',
        h: 'the hours worked', a: 'the hours after which overtime starts',
      },
      assumes: [
        'Time and a half is m = 1.5.',
        'Each part of the pay is rounded to the cent.',
      ],
      inputs: { r: 'hourlyRate', m: 'overtimeMultiplier', h: 'hoursWorked', a: 'overtimeAfter' },
      results: { pay: 'totalPay', regular: 'regularPay', overtime: 'overtimePay', H: 'regularHours', O: 'overtimeHours' },
      within: { pay: 0.005, regular: 0.005, overtime: 0.005 },
      cases: [{ hourlyRate: 20, hoursWorked: 48 }, { hourlyRate: 17.5, hoursWorked: 44, overtimeAfter: 37.5 }, { hourlyRate: 31, hoursWorked: 36 }],
      covers: (args) => args.doubleTimeAfter === undefined,
    },
    {
      title: 'With double time',
      lines: ['pay = r × H + r × m × O + r × k × D', 'H = min(h, a)', 'D = max(0, h − d)', 'O = h − H − D'],
      where: {
        pay: 'the total pay for the period', H: 'the hours at the normal rate', O: 'the overtime hours', D: 'the double-time hours',
        r: 'the normal pay for an hour', m: 'the overtime rate as a multiple of the normal rate', k: 'the double-time rate as a multiple of the normal rate',
        h: 'the hours worked', a: 'the hours after which overtime starts', d: 'the hours after which double time starts',
      },
      assumes: ['Each of the three parts of the pay is rounded to the cent.'],
      inputs: { r: 'hourlyRate', m: 'overtimeMultiplier', k: 'doubleTimeMultiplier', h: 'hoursWorked', a: 'overtimeAfter', d: 'doubleTimeAfter' },
      results: { pay: 'totalPay', H: 'regularHours', O: 'overtimeHours', D: 'doubleTimeHours' },
      within: { pay: 0.005 },
      cases: [{ hourlyRate: 22.5, hoursWorked: 62, doubleTimeAfter: 60 }, { hourlyRate: 19, hoursWorked: 55, overtimeAfter: 38, doubleTimeAfter: 50 }, { hourlyRate: 26, hoursWorked: 46, doubleTimeAfter: 48 }],
      covers: (args) => args.doubleTimeAfter !== undefined,
    },
  ],
  params: {
    hourlyRate: numParam('Normal pay per hour.'),
    hoursWorked: numParam('Total hours worked in the pay period (usually a week).'),
    overtimeAfter: numParam('Hours paid at the normal rate before overtime starts.', 40),
    overtimeMultiplier: numParam('Overtime rate as a multiple of the normal rate (1.5 is time-and-a-half).', 1.5),
    doubleTimeAfter: optNum('Hours after which the double-time rate applies instead, if your job has one.'),
    doubleTimeMultiplier: numParam('Double-time rate as a multiple of the normal rate.', 2),
  },
  run({ hourlyRate, hoursWorked, overtimeAfter, overtimeMultiplier, doubleTimeAfter, doubleTimeMultiplier }) {
    const rate = fx(hourlyRate);
    need(rate > 0n, '"hourlyRate" must be greater than 0');
    need(hoursWorked >= 0 && hoursWorked <= 744, '"hoursWorked" must be from 0 to 744');
    need(overtimeAfter >= 0, '"overtimeAfter" must be 0 or greater');
    need(overtimeMultiplier >= 1 && doubleTimeMultiplier >= 1, 'Multipliers must be 1 or more');
    if (doubleTimeAfter !== undefined) need(doubleTimeAfter >= overtimeAfter, '"doubleTimeAfter" must be at least "overtimeAfter"');
    const hours = fx(hoursWorked);
    const otStart = fx(overtimeAfter);
    const dtStart = doubleTimeAfter === undefined ? undefined : fx(doubleTimeAfter);
    const min = (a: bigint, b: bigint) => (a < b ? a : b);
    const regular = min(hours, otStart);
    const double = dtStart !== undefined && hours > dtStart ? hours - dtStart : 0n;
    const over = hours - regular - double;
    const otRate = mul(rate, fx(overtimeMultiplier));
    const dtRate = mul(rate, fx(doubleTimeMultiplier));
    const regularPay = toCents(mul(regular, rate));
    const overtimePay = toCents(mul(over, otRate));
    const doublePay = toCents(mul(double, dtRate));
    const total = regularPay + overtimePay + doublePay;
    return moneyOut({
      totalPay: total,
      regularHours: clean(Number(regular) / Number(ONE)), regularPay,
      overtimeHours: clean(Number(over) / Number(ONE)), overtimeRate: round(otRate, 4), overtimePay,
      doubleTimeHours: dtStart === undefined ? undefined : clean(Number(double) / Number(ONE)),
      doubleTimeRate: dtStart === undefined ? undefined : round(dtRate, 4),
      doubleTimePay: dtStart === undefined ? undefined : doublePay,
      averageHourly: hours > 0n ? round(div(fromCents(total), hours), 4) : undefined,
      note: 'Who gets overtime, and at what rate, depends on the law where you work and your contract.',
    });
  },
};
