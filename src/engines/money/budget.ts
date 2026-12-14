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
