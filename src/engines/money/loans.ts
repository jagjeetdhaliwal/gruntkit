// Loans, debt and homes. Every schedule runs month by month in whole cents (see fixed.ts):
// each month's interest is the balance times the monthly rate, rounded to the cent.
import type { Engine, ToolResult } from '../../registry.ts';
import { need, num as numParam, optNum } from '../calc/util.ts';
import {
  NOT_ADVICE, ONE, ceilCents, cents, centsTimes, div, floorCents, floorDiv, levelFactor, rateRatio, fromCents, fx, fxInt, levelPayment, money, moneyOut, monthsOf, mul, num,
  pct, perPeriod, pow, rateFromPayments, rateFx, repay, round, span, table, toCents, yearly, type Cents, type Fx, type Rate, type Run,
} from './fixed.ts';

const monthlyRate = (annualPercent: number): Rate => perPeriod(pct(annualPercent), 12);

function ratePercent(name: string, value: number): void {
  need(value >= 0 && value <= 100, `"${name}" must be between 0 and 100`);
}

function wholeMonths(name: string, value: number): void {
  need(Number.isInteger(value) && value >= 1 && value <= 1200, `"${name}" must be a whole number of months from 1 to 1200`);
}

/** The level monthly payment, rounded to the cent, for a balance over a term. */
const paymentFor = (balance: Cents, rate: Rate, months: number): Cents => toCents(levelPayment(fromCents(balance), rate, months));

/** A fixed-term loan at its level payment; the last payment absorbs the rounding. */
const termLoan = (balance: Cents, rate: Rate, months: number): { payment: Cents; run: Run } => {
  const payment = paymentFor(balance, rate, months);
  return { payment, run: repay({ balance, rate, payment: () => payment, term: months }) };
};

const withTable = (result: ToolResult, title: string, body: string): ToolResult => ({ ...result, text: `${result.text}\n\n${title}\n${body}` });

const yearTable = (run: Run): string => table(['year', 'paid', 'interest', 'principal', 'balance'],
  yearly(run.rows).map((y) => [y.year, y.paid.toFixed(2), y.interest.toFixed(2), y.principal.toFixed(2), y.balance.toFixed(2)]));

// ----- amortisation schedule -----

export const amortizationSchedule: Engine = {
  id: 'money-amortization-schedule',
  formula: {
    lines: ['M = P × r ÷ (1 − (1 + r)^−n)', 'I₁ = P × r', 'r = R ÷ 100 ÷ 12'],
    where: {
      M: 'the monthly payment', 'I₁': 'the interest in the first month', P: 'the amount borrowed',
      r: 'the interest rate for one month, as a fraction', R: 'the annual interest rate in percent', n: 'the number of monthly payments',
    },
    assumes: [
      'Each month’s interest is the balance left times r, rounded to the cent; the rest of the payment comes off the balance.',
      'Every payment is the same, rounded to the cent, and the last one clears whatever is left.',
      'With no interest (R = 0) the payment is P ÷ n.',
    ],
    inputs: { P: 'principal', R: 'annualRatePercent', n: 'months' },
    results: { M: 'monthlyPayment', 'I₁': 'schedule.0.interest' },
    within: 0.005,
    cases: [{ principal: 200000, annualRatePercent: 6, months: 360 }, { principal: 18500, annualRatePercent: 7.4, months: 48 }],
    covers: (args) => args.annualRatePercent > 0,
  },
  outputsFiles: true,
  params: {
    principal: numParam('Amount borrowed.'),
    annualRatePercent: numParam('Nominal annual interest rate in percent; each month is charged a twelfth of it.'),
    months: numParam('Number of monthly payments, such as 360 for 30 years.'),
    extraMonthly: numParam('Extra paid off the principal with every payment.', 0),
    firstPayment: { type: 'string', default: '', description: 'Month of the first payment as YYYY-MM, to date each row; empty numbers the rows only.' },
  },
  run({ principal, annualRatePercent, months, extraMonthly, firstPayment }) {
    const owed = cents(principal, 'principal');
    need(owed > 0n, '"principal" must be greater than 0');
    ratePercent('annualRatePercent', annualRatePercent);
    wholeMonths('months', months);
    const extra = cents(extraMonthly, 'extraMonthly');
    const start = String(firstPayment).trim();
    const match = /^(\d{4})-(\d{2})$/.exec(start);
    need(start === '' || (match && Number(match[2]) >= 1 && Number(match[2]) <= 12), '"firstPayment" must be a month written as YYYY-MM, such as 2026-01');
    const rate = monthlyRate(annualRatePercent);
    const payment = paymentFor(owed, rate, months);
    // The last scheduled payment absorbs the rounding of the level payment; extra payments end it sooner.
    const run = repay({ balance: owed, rate, payment: () => payment + extra, term: months });
    const label = (month: number): string => {
      if (!match) return String(month);
      const index = Number(match[1]) * 12 + Number(match[2]) - 1 + month - 1;
      return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
    };
    const rows = run.rows.map((row) => ({
      ...(match ? { date: label(row.month) } : {}), month: row.month,
      payment: num(row.payment), interest: num(row.interest), principal: num(row.principal), balance: num(row.balance),
    }));
    const header = [...(match ? ['date'] : []), 'month', 'payment', 'interest', 'principal', 'balance'];
    const cells = rows.map((r) => [...(match ? [r.date!] : []), r.month, r.payment.toFixed(2), r.interest.toFixed(2), r.principal.toFixed(2), r.balance.toFixed(2)]);
    const csv = [header, ...cells].map((r) => r.join(',')).join('\n') + '\n';
    const summary = [
      `monthly payment: ${money(payment)}${extra > 0n ? ` + ${money(extra)} extra` : ''}`,
      `payments: ${run.months} (${span(run.months)})${run.months < months ? `, ${months - run.months} fewer than the ${months} scheduled` : ''}`,
      run.finalPayment === payment + extra ? undefined : `final payment: ${money(run.finalPayment)}`,
      `total paid: ${money(run.totalPaid)}`,
      `total interest: ${money(run.totalInterest)}`,
    ].filter(Boolean).join('\n');
    return {
      text: `${summary}\n\n${table(header, cells)}\n\nEach month's interest is the balance times the monthly rate, rounded to the cent.`,
      data: {
        monthlyPayment: num(payment), payments: run.months, finalPayment: num(run.finalPayment), totalPaid: num(run.totalPaid), totalInterest: num(run.totalInterest), schedule: rows,
      },
      files: [{ name: 'amortization-schedule.csv', type: 'text/csv', bytes: new TextEncoder().encode(csv) }],
    };
  },
};

// ----- APR with fees -----

export const aprCalculator: Engine = {
  id: 'money-apr',
  params: {
    loanAmount: numParam('Amount borrowed, before fees.'),
    annualRatePercent: numParam('The quoted (nominal) annual interest rate in percent.'),
    months: numParam('Number of monthly payments.'),
    fees: numParam('Up-front fees and charges: arrangement, origination, broker and similar.', 0),
    feesFinanced: { type: 'boolean', default: false, description: 'True when the fees are added to the loan; false when they are paid at the start (or taken off the money you receive).' },
  },
  run({ loanAmount, annualRatePercent, months, fees, feesFinanced }) {
    const amount = cents(loanAmount, 'loanAmount');
    const feeCents = cents(fees, 'fees');
    need(amount > 0n, '"loanAmount" must be greater than 0');
    ratePercent('annualRatePercent', annualRatePercent);
    wholeMonths('months', months);
    const principal = feesFinanced ? amount + feeCents : amount;
    const received = feesFinanced ? amount : amount - feeCents;
    need(received > 0n, '"fees" must be less than "loanAmount"');
    const { payment, run } = termLoan(principal, monthlyRate(annualRatePercent), months);
    const payments = run.rows.map((row) => Number(row.payment) / 100);
    const target = Number(received) / 100;
    // The APR is 12 x the monthly rate at which the payments are worth exactly what you received.
    const monthly = rateFromPayments(payments, target);
    need(monthly !== undefined, 'No monthly rate makes these payments worth the amount received; check the fees and the loan amount');
    const totalCost = run.totalPaid - received;
    return moneyOut({
      aprPercent: Number((monthly * 1200).toFixed(3)),
      effectiveAprPercent: Number(((Math.pow(1 + monthly, 12) - 1) * 100).toFixed(3)),
      quotedRatePercent: annualRatePercent,
      monthlyPayment: payment,
      finalPayment: run.finalPayment === payment ? undefined : run.finalPayment,
      amountReceived: received,
      totalPaid: run.totalPaid,
      totalInterest: run.totalInterest,
      fees: feeCents,
      totalCostOfCredit: totalCost,
      method: 'APR = 12 × the monthly rate at which the payments are worth the amount received (actuarial method, as US Regulation Z); effective APR = (1 + monthly rate)^12 - 1, the annualised form used for the UK and EU APRC',
    });
  },
};

// ----- credit card payoff -----

export const creditCardPayoff: Engine = {
  id: 'money-credit-card-payoff',
  formula: {
    title: 'The payment that clears the card in a set number of months',
    lines: ['M = B × r ÷ (1 − (1 + r)^−n)', 'r = APR ÷ 100 ÷ 12'],
    where: { M: 'the payment each month', B: 'the balance owed now', r: 'the interest rate for one month, as a fraction', APR: 'the card’s APR in percent', n: 'the number of months' },
    assumes: [
      'Interest is added every month at one twelfth of the APR, and nothing more is spent on the card.',
      'The payment is rounded up to the cent, so the card is clear within the months asked for.',
    ],
    inputs: { B: 'balance', APR: 'aprPercent', n: 'months' },
    results: { M: 'monthlyPayment' },
    within: 0.01,
    cases: [{ balance: 5000, aprPercent: 19.99, months: 24 }, { balance: 1840, aprPercent: 24.9, months: 10 }],
    covers: (args) => args.months !== undefined && args.aprPercent > 0,
  },
  params: {
    balance: numParam('Balance owed on the card now.'),
    aprPercent: numParam('The card\'s purchase APR in percent.'),
    monthlyPayment: optNum('A fixed amount you pay each month. Give this, months, or minimumPercent.'),
    months: optNum('Clear the card in this many months instead: the payment needed is worked out.'),
    minimumPercent: optNum('Pay only the minimum each month: this percent of the balance after interest (for example 2 or 3).'),
    minimumFloor: numParam('With minimumPercent: the smallest minimum payment the card asks for.', 25),
  },
  run({ balance, aprPercent, monthlyPayment, months, minimumPercent, minimumFloor }) {
    const start = cents(balance, 'balance');
    need(start > 0n, '"balance" must be greater than 0');
    ratePercent('aprPercent', aprPercent);
    const given = [monthlyPayment, months, minimumPercent].filter((v) => v !== undefined).length;
    need(given === 1, 'Give exactly one of "monthlyPayment", "months" or "minimumPercent"');
    const rate = monthlyRate(aprPercent);
    let run: Run;
    let payment: Cents | undefined;
    let mode: string;
    if (months !== undefined) {
      wholeMonths('months', months);
      // Round up so the card is clear within the months asked for.
      payment = ceilCents(levelPayment(fromCents(start), rate, months));
      run = repay({ balance: start, rate, payment: () => payment! });
      mode = `fixed payment to clear it in ${months} months`;
    } else if (monthlyPayment !== undefined) {
      payment = cents(monthlyPayment, 'monthlyPayment');
      need(payment > 0n, '"monthlyPayment" must be greater than 0');
      run = repay({ balance: start, rate, payment: () => payment! });
      mode = 'fixed payment';
    } else {
      need(minimumPercent! > 0 && minimumPercent! <= 100, '"minimumPercent" must be above 0 and at most 100');
      const floor = cents(minimumFloor, 'minimumFloor');
      const share = pct(minimumPercent!);
      run = repay({ balance: start, rate, payment: (_, owing) => {
        const owed = owing + centsTimes(owing, rate);
        const minimum = centsTimes(owed, share);
        return minimum > floor ? minimum : floor;
      } });
      mode = `minimum payment of ${minimumPercent}% of the balance (at least ${money(floor)})`;
    }
    const result = moneyOut({
      monthsToPayOff: run.months,
      timeToPayOff: span(run.months),
      monthlyPayment: payment,
      firstPayment: payment === undefined ? run.rows[0]!.payment : undefined,
      finalPayment: run.finalPayment,
      totalInterest: run.totalInterest,
      totalPaid: run.totalPaid,
      mode,
      assumption: 'Each month, interest of balance × APR / 12 (rounded to the cent) is added, then the payment is made; no new spending. Cards that charge daily interest on the average balance will differ slightly.',
    });
    return withTable(result, 'By year:', yearTable(run));
  },
};

// ----- debt snowball and avalanche -----

interface Debt { name: string; balance: Cents; rate: Rate; apr: number; minimum: Cents }

const DEBT_FORMAT = 'name, balance, APR %, minimum payment, such as "Visa, 4200, 22.9, 120"';

/**
 * The parts of a debt line. With semicolons, tabs or bars between the parts, a comma inside a number
 * is a decimal comma ("22,9") or groups thousands ("4,200.50"). With commas between the parts, a
 * comma straight between digit groups ("$4,200") groups thousands when that leaves exactly 4 parts.
 */
function debtParts(line: string, at: number): string[] {
  if (/[;\t|]/.test(line)) return line.split(/\s*[;\t|]\s*/);
  const parts = line.split(/\s*,\s*/);
  if (parts.length <= 4) return parts;
  const merged = line.replace(/(\d),(?=\d{3}(?!\d))/g, '$1').split(/\s*,\s*/);
  need(merged.length === 4, `Debt line ${at} ("${line.slice(0, 40)}") has ${parts.length} comma-separated parts; it needs 4: ${DEBT_FORMAT}. Write decimals with a dot (22.9), or put semicolons between the parts ("Visa; 4200; 22,9; 120")`);
  return merged;
}

/** A number from a debt line: currency signs, % and spaces dropped; commas read as debtParts explains. */
function debtNumber(text: string, what: string, at: number, semicolons: boolean): number {
  let t = text.replace(/[$£€₹¥%\s]/g, '');
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) && (!semicolons || t.includes('.'))) t = t.replace(/,/g, '');
  else if (semicolons && /^-?\d{1,3}(\.\d{3})+,\d+$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else if (semicolons && /^-?\d+,\d+$/.test(t)) {
    // "4,200" could be four thousand two hundred or 4.2.
    need(!/^-?\d{1,3},\d{3}$/.test(t), `Debt line ${at}: the ${what} "${text.trim()}" could be ${t.replace(',', '')} or ${t.replace(',', '.')}; write it without the comma, or with a dot for decimals`);
    t = t.replace(',', '.');
  }
  const value = /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
  need(Number.isFinite(value), `Debt line ${at}: the ${what} "${text.trim().slice(0, 20)}" is not a number; write it like 4200, 22.9 or 120`);
  return value;
}

function parseDebts(input: string): Debt[] {
  const debts: Debt[] = [];
  input.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const parts = debtParts(line, index + 1);
    need(parts.length === 4, `Debt line ${index + 1} ("${line.slice(0, 40)}") has ${parts.length} part${parts.length === 1 ? '' : 's'}; it needs 4: ${DEBT_FORMAT}`);
    const [name, ...numbers] = parts as [string, string, string, string];
    const semicolons = /[;\t|]/.test(line);
    const values = numbers.map((text, i) => debtNumber(text, ['balance', 'APR', 'minimum payment'][i]!, index + 1, semicolons));
    const [balance, apr, minimum] = values as [number, number, number];
    ratePercent(`APR on line ${index + 1}`, apr);
    debts.push({ name: name || `debt ${debts.length + 1}`, balance: cents(balance, `balance on line ${index + 1}`), rate: monthlyRate(apr), apr, minimum: cents(minimum, `minimum on line ${index + 1}`) });
  });
  need(debts.length > 0, 'List at least one debt, one per line: name, balance, APR %, minimum payment');
  need(debts.length <= 50, 'At most 50 debts');
  return debts;
}

interface Plan { months: number; totalInterest: Cents; totalPaid: Cents; order: { name: string; paidOffMonth: number }[] }

function plan(debts: Debt[], budget: Cents, order: number[]): Plan {
  const balances = debts.map((debt) => debt.balance);
  const done: { name: string; paidOffMonth: number }[] = [];
  const cleared = new Set<number>(balances.flatMap((b, i) => (b === 0n ? [i] : [])));
  let totalInterest = 0n;
  let totalPaid = 0n;
  let month = 0;
  while (cleared.size < debts.length) {
    month++;
    need(month <= 1200, 'The debts are not paid off within 100 years at this budget; raise the monthly budget');
    let left = budget;
    const owed = balances.map((balance, i) => {
      if (balance === 0n) return 0n;
      const interest = centsTimes(balance, debts[i]!.rate);
      totalInterest += interest;
      return balance + interest;
    });
    // Minimums first, then everything left goes to the first debt in the order.
    owed.forEach((amount, i) => {
      const pay = amount < debts[i]!.minimum ? amount : debts[i]!.minimum;
      owed[i] = amount - pay;
      left -= pay;
    });
    for (const i of order) {
      if (left <= 0n) break;
      const pay = owed[i]! < left ? owed[i]! : left;
      owed[i] = owed[i]! - pay;
      left -= pay;
    }
    totalPaid += budget - left;
    owed.forEach((amount, i) => {
      balances[i] = amount;
      if (amount === 0n && !cleared.has(i)) {
        cleared.add(i);
        done.push({ name: debts[i]!.name, paidOffMonth: month });
      }
    });
  }
  return { months: month, totalInterest, totalPaid, order: done };
}

export const debtPayoff: Engine = {
  id: 'money-debt-payoff',
  params: {
    debts: { type: 'text', required: true, description: 'One debt per line: name, balance, APR %, minimum monthly payment. For example "Visa, 4200, 22.9, 120".' },
    monthlyBudget: numParam('Total you can pay towards all the debts each month; must cover every minimum.'),
    strategy: { type: 'enum', values: ['compare', 'avalanche', 'snowball'], default: 'compare', description: 'Avalanche puts extra money on the highest APR first; snowball on the smallest balance first; compare shows both.' },
  },
  run({ debts: input, monthlyBudget, strategy }) {
    const debts = parseDebts(input);
    const budget = cents(monthlyBudget, 'monthlyBudget');
    const minimums = debts.reduce((sum, debt) => sum + debt.minimum, 0n);
    need(budget >= minimums, `"monthlyBudget" (${money(budget)}) must cover the minimum payments, which add up to ${money(minimums)}`);
    const indexes = debts.map((_, i) => i);
    const avalancheOrder = [...indexes].sort((a, b) => debts[b]!.apr - debts[a]!.apr || Number(debts[a]!.balance - debts[b]!.balance) || a - b);
    const snowballOrder = [...indexes].sort((a, b) => Number(debts[a]!.balance - debts[b]!.balance) || debts[b]!.apr - debts[a]!.apr || a - b);
    const shown = strategy === 'compare' ? ['avalanche', 'snowball'] : [strategy];
    const plans: Record<string, Plan> = {};
    for (const name of shown) plans[name] = plan(debts, budget, name === 'avalanche' ? avalancheOrder : snowballOrder);
    const summary = (p: Plan) => ({ months: p.months, time: span(p.months), totalInterest: num(p.totalInterest), totalPaid: num(p.totalPaid), payoffOrder: p.order });
    const data: Record<string, unknown> = {
      totalDebt: num(debts.reduce((sum, debt) => sum + debt.balance, 0n)),
      minimumPayments: num(minimums),
      extraEachMonth: num(budget - minimums),
    };
    for (const name of shown) data[name] = summary(plans[name]!);
    const lines = [`total debt: ${money(debts.reduce((sum, debt) => sum + debt.balance, 0n))}`, `minimum payments: ${money(minimums)} a month, extra: ${money(budget - minimums)}`];
    for (const name of shown) {
      const p = plans[name]!;
      lines.push('', `${name}: debt-free in ${span(p.months)} (${p.months} months), interest ${money(p.totalInterest)}, total paid ${money(p.totalPaid)}`);
      for (const step of p.order) lines.push(`  month ${step.paidOffMonth}: ${step.name} paid off`);
    }
    if (strategy === 'compare') {
      const saved = plans.snowball!.totalInterest - plans.avalanche!.totalInterest;
      data.avalancheSaves = num(saved);
      lines.push('', saved > 0n ? `The avalanche saves ${money(saved)} in interest; the snowball clears single debts sooner, which some people find easier to keep up.` : saved < 0n ? `The snowball costs ${money(-saved)} less in interest here.` : 'Both orders cost the same interest here.');
    }
    data.assumption = 'Interest is added monthly at APR / 12 on each balance (rounded to the cent); minimums are paid first, the rest of the budget goes to one debt at a time, and money freed by a cleared debt rolls on to the next.';
    lines.push(`assumption: ${data.assumption}`);
    return { text: lines.join('\n'), data };
  },
};

// ----- debt-to-income -----

export const debtToIncome: Engine = {
  id: 'money-debt-to-income',
  formula: {
    lines: ['DTI = (H + D) ÷ I × 100', 'front = H ÷ I × 100', 'room = I × T ÷ 100 − (H + D)'],
    where: {
      DTI: 'the debt-to-income ratio in percent', front: 'the housing (front-end) ratio in percent', room: 'what is left each month under the limit, or over it when negative',
      H: 'the monthly housing cost', D: 'the monthly payments on other debts', I: 'the income before tax for a month', T: 'the limit to compare with, in percent',
    },
    assumes: [
      'Both ratios are rounded to two decimal places.',
      'The total is compared with the limit given (36% unless another is set), and housing alone with 28%.',
    ],
    inputs: { H: 'housingPayment', D: 'monthlyDebtPayments', I: 'grossMonthlyIncome', T: 'targetPercent' },
    results: { DTI: 'debtToIncomePercent', front: 'housingRatioPercent', room: 'roomAtTarget' },
    within: 0.005,
    cases: [{ grossMonthlyIncome: 6000, monthlyDebtPayments: 450, housingPayment: 1500 }, { grossMonthlyIncome: 4350, monthlyDebtPayments: 620, housingPayment: 1180, targetPercent: 43 }],
    covers: (args) => args.housingPayment > 0,
  },
  params: {
    grossMonthlyIncome: numParam('Income before tax per month.'),
    monthlyDebtPayments: numParam('Monthly payments on other debts: cards, car, student and personal loans, support. Leave out rent or the mortgage; put that in housingPayment.'),
    housingPayment: numParam('Monthly housing cost: rent, or the mortgage with property tax, insurance and HOA.', 0),
    targetPercent: numParam('A debt-to-income limit to compare with, in percent.', 36),
  },
  run({ grossMonthlyIncome, monthlyDebtPayments, housingPayment, targetPercent }) {
    const income = cents(grossMonthlyIncome, 'grossMonthlyIncome');
    need(income > 0n, '"grossMonthlyIncome" must be greater than 0');
    const debts = cents(monthlyDebtPayments, 'monthlyDebtPayments');
    const housing = cents(housingPayment, 'housingPayment');
    need(targetPercent > 0 && targetPercent <= 100, '"targetPercent" must be above 0 and at most 100');
    const total = debts + housing;
    const ratio = (part: Cents) => round(div(fromCents(part) * 100n, fromCents(income)), 2);
    const limit = centsTimes(income, pct(targetPercent));
    const dti = ratio(total);
    const housingRatio = housing > 0n ? ratio(housing) : undefined;
    const verdict = [
      total <= limit
        ? `${dti}% is within your ${targetPercent}% limit (${money(limit - total)} a month to spare)`
        : `${dti}% is above your ${targetPercent}% limit (${money(total - limit)} a month over)`,
      // The front-end (housing alone) reference point, 28%, is judged as well as the overall limit.
      housingRatio === undefined ? undefined : `housing alone is ${housingRatio}%, ${housing * 100n <= income * 28n ? 'within' : 'above'} the common 28% for housing`,
    ].filter(Boolean).join('; ');
    const result = moneyOut({
      debtToIncomePercent: dti,
      housingRatioPercent: housingRatio,
      totalMonthlyDebt: total,
      withinTarget: total <= limit,
      housingWithin28Percent: housingRatio === undefined ? undefined : housing * 100n <= income * 28n,
      roomAtTarget: limit - total,
      formula: 'DTI = (housing + other debt payments) / gross monthly income × 100; the housing (front-end) ratio is housing alone / income',
      note: 'Lenders set their own limits; 28% for housing and 36% overall are common reference points, and some allow 43% or more.',
    });
    // The verdict in words leads; the yes/no fields stay in the data only.
    const lines = result.text.split('\n').filter((line) => !/^(withinTarget|housingWithin28Percent): /.test(line));
    return { ...result, text: [`${verdict}.`, ...lines].join('\n') };
  },
};

// ----- car lease -----

export const carLease: Engine = {
  id: 'money-car-lease',
  formula: [
    {
      title: 'Monthly payment before tax',
      lines: ['base = dep + rent', 'dep = (C − V) ÷ n', 'rent = (C + V) × MF', 'C = price + fees − down − trade'],
      where: {
        base: 'the monthly payment before sales tax', dep: 'the depreciation part: the value the car loses, spread over the term', rent: 'the rent charge: the finance cost for a month',
        C: 'the adjusted capitalised cost', V: 'the residual value: what the car is worth at the end of the lease', MF: 'the money factor', n: 'the lease term in months',
        price: 'the agreed price of the car', fees: 'the fees added to the cost', down: 'the cash paid at the start', trade: 'the trade-in equity',
      },
      assumes: [
        'A residual given in percent is that share of the list price (MSRP).',
        'Given an APR instead of a money factor, the money factor is the APR in percent ÷ 2400.',
        'Each amount is rounded to the cent.',
      ],
      inputs: { V: 'data:residualValue', MF: 'moneyFactor', n: 'months', price: 'price', fees: 'fees', down: 'downPayment', trade: 'tradeIn' },
      results: { base: 'basePayment', dep: 'depreciationPart', rent: 'rentChargePart', C: 'adjustedCapitalizedCost' },
      within: { base: 0.005, dep: 0.005, rent: 0.005 },
      cases: [
        { price: 32000, msrp: 35000, residualPercent: 58, months: 36, moneyFactor: 0.00125, downPayment: 2000, fees: 895 },
        { price: 27450, residualValue: 15900, months: 48, moneyFactor: 0.0021, tradeIn: 1500 },
      ],
      covers: (args) => args.moneyFactor !== undefined,
    },
    {
      title: 'Sales tax on the payment',
      lines: ['payment = base + tax', 'tax = base × t ÷ 100'],
      where: { payment: 'the monthly payment', tax: 'the sales tax on one payment', base: 'the monthly payment before sales tax, from the formula above', t: 'the sales tax in percent' },
      assumes: ['The tax is charged on each payment, not on the price of the car, and is rounded to the cent.'],
      inputs: { base: 'data:basePayment', t: 'salesTaxPercent' },
      results: { payment: 'monthlyPayment', tax: 'monthlyTax' },
      within: 0.005,
      cases: [
        { price: 32000, msrp: 35000, residualPercent: 58, months: 36, moneyFactor: 0.00125, downPayment: 2000, fees: 895, salesTaxPercent: 7 },
        { price: 27450, residualValue: 15900, months: 48, aprPercent: 4.8, salesTaxPercent: 8.25 },
      ],
      covers: (args) => args.salesTaxPercent > 0,
    },
  ],
  params: {
    price: numParam('Agreed price of the car (the capitalised cost before fees and reductions).'),
    msrp: optNum('List price (MSRP) the residual percent is taken from; defaults to price.'),
    residualPercent: optNum('Residual value as a percent of the list price, from the leasing company. Give this or residualValue.'),
    residualValue: optNum('Residual value as an amount. Give this or residualPercent.'),
    months: numParam('Lease term in months.', 36),
    moneyFactor: optNum('The lease rate as a money factor, such as 0.00125. Give this or aprPercent.'),
    aprPercent: optNum('The lease rate as an APR in percent; money factor = APR / 2400.'),
    downPayment: numParam('Cash paid at the start to lower the capitalised cost.', 0),
    tradeIn: numParam('Trade-in equity that lowers the capitalised cost.', 0),
    fees: numParam('Fees added to the capitalised cost, such as an acquisition fee.', 0),
    salesTaxPercent: numParam('Sales tax on each monthly payment, in percent.', 0),
  },
  run({ price, msrp, residualPercent, residualValue, months, moneyFactor, aprPercent, downPayment, tradeIn, fees, salesTaxPercent }) {
    const cap = cents(price, 'price');
    need(cap > 0n, '"price" must be greater than 0');
    wholeMonths('months', months);
    need((residualPercent === undefined) !== (residualValue === undefined), 'Give exactly one of "residualPercent" or "residualValue"');
    need((moneyFactor === undefined) !== (aprPercent === undefined), 'Give exactly one of "moneyFactor" or "aprPercent"');
    const list = msrp === undefined ? cap : cents(msrp, 'msrp');
    let residual: Cents;
    if (residualPercent !== undefined) {
      need(residualPercent > 0 && residualPercent < 100, '"residualPercent" must be between 0 and 100');
      residual = centsTimes(list, pct(residualPercent));
    } else residual = cents(residualValue!, 'residualValue');
    let factor: Fx;
    if (moneyFactor !== undefined) {
      need(moneyFactor >= 0 && moneyFactor < 1, '"moneyFactor" must be from 0 to 1, such as 0.00125');
      factor = fx(moneyFactor);
    } else {
      ratePercent('aprPercent', aprPercent!);
      factor = div(fx(aprPercent!), fxInt(2400));
    }
    ratePercent('salesTaxPercent', salesTaxPercent);
    const gross = cap + cents(fees, 'fees');
    const reduction = cents(downPayment, 'downPayment') + cents(tradeIn, 'tradeIn');
    const adjusted = gross - reduction;
    need(adjusted > residual, 'The capitalised cost after the down payment and trade-in must be more than the residual value');
    const n = BigInt(months);
    // Depreciation spreads the lost value over the term; the rent charge is (cap + residual) × money factor.
    const depreciation = div(fromCents(adjusted - residual), fxInt(n));
    const rent = mul(fromCents(adjusted + residual), factor);
    const base = toCents(depreciation + rent);
    const tax = centsTimes(base, pct(salesTaxPercent));
    const monthly = base + tax;
    const payments = monthly * n;
    return moneyOut({
      monthlyPayment: monthly,
      basePayment: base,
      monthlyTax: tax,
      depreciationPart: toCents(depreciation),
      rentChargePart: toCents(rent),
      grossCapitalizedCost: gross,
      adjustedCapitalizedCost: adjusted,
      residualValue: residual,
      moneyFactor: Number(round(factor, 8)),
      equivalentAprPercent: round(factor * 2400n, 4),
      totalOfPayments: payments,
      totalLeaseCost: payments + reduction,
      formula: 'payment = (adjusted cap cost - residual) / months + (adjusted cap cost + residual) × money factor, plus sales tax on the payment',
    });
  },
};

// ----- refinance -----

export const refinance: Engine = {
  id: 'money-refinance',
  formula: [
    {
      title: 'The monthly payment of each loan',
      when: { financeCosts: false },
      lines: ['new = B × j ÷ (1 − (1 + j)^−m)', 'old = B × i ÷ (1 − (1 + i)^−n)', 'i = R₁ ÷ 100 ÷ 12', 'j = R₂ ÷ 100 ÷ 12'],
      where: {
        new: 'the monthly payment of the new loan', old: 'the monthly payment of the current loan', B: 'the balance still owed',
        i: 'the monthly rate of the current loan, as a fraction', j: 'the monthly rate of the new loan, as a fraction',
        'R₁': 'the rate of the current loan in percent a year', 'R₂': 'the rate of the new loan in percent a year',
        n: 'the monthly payments left on the current loan', m: 'the term of the new loan in months',
      },
      assumes: [
        'Each payment is rounded to the cent.',
        'With the closing costs added to the new loan, the new payment is worked out on B plus those costs.',
        'Given your current payment, that figure is used in place of the one worked out.',
      ],
      inputs: { B: 'balance', 'R₁': 'currentRatePercent', 'R₂': 'newRatePercent', n: 'monthsLeft', m: 'newMonths' },
      results: { new: 'newPayment', old: 'currentPayment' },
      within: 0.005,
      cases: [{ balance: 250000, currentRatePercent: 7, monthsLeft: 336, newRatePercent: 6, newMonths: 360, closingCosts: 4000 }, { balance: 118500, currentRatePercent: 5.4, monthsLeft: 204, newRatePercent: 4.6, newMonths: 180 }],
      covers: (args) => args.currentPayment === undefined && args.currentRatePercent > 0 && args.newRatePercent > 0,
    },
    {
      title: 'Months to break even',
      lines: ['months = ceil(C ÷ S)'],
      where: { months: 'the months until the monthly saving has covered the closing costs', C: 'the closing costs', S: 'the monthly saving: the current payment less the new one' },
      assumes: ['Part of a month counts as a whole month.'],
      inputs: { C: 'closingCosts', S: 'data:monthlySaving' },
      results: { months: 'breakEvenMonths' },
      cases: [{ balance: 250000, currentRatePercent: 7, monthsLeft: 336, newRatePercent: 6, newMonths: 360, closingCosts: 4000 }, { balance: 118500, currentRatePercent: 5.4, monthsLeft: 204, newRatePercent: 4.6, newMonths: 204, closingCosts: 2150 }],
      covers: (args) => args.closingCosts > 0,
    },
  ],
  params: {
    balance: numParam('What you still owe on the current loan.'),
    currentRatePercent: numParam('Interest rate on the current loan, in percent.'),
    monthsLeft: numParam('Monthly payments left on the current loan.'),
    newRatePercent: numParam('Interest rate on the new loan, in percent.'),
    newMonths: numParam('Term of the new loan in months (360 for 30 years).'),
    closingCosts: numParam('Fees and costs of refinancing.', 0),
    financeCosts: { type: 'boolean', default: false, description: 'True to add the closing costs to the new loan instead of paying them up front.' },
    currentPayment: optNum('Your current monthly principal-and-interest payment, if you know it; otherwise it is worked out.'),
  },
  run({ balance, currentRatePercent, monthsLeft, newRatePercent, newMonths, closingCosts, financeCosts, currentPayment }) {
    const owed = cents(balance, 'balance');
    need(owed > 0n, '"balance" must be greater than 0');
    ratePercent('currentRatePercent', currentRatePercent);
    ratePercent('newRatePercent', newRatePercent);
    wholeMonths('monthsLeft', monthsLeft);
    wholeMonths('newMonths', newMonths);
    const costs = cents(closingCosts, 'closingCosts');
    const oldRate = monthlyRate(currentRatePercent);
    let oldPayment: Cents;
    let oldRun: Run;
    if (currentPayment !== undefined) {
      oldPayment = cents(currentPayment, 'currentPayment');
      oldRun = repay({ balance: owed, rate: oldRate, payment: () => oldPayment });
    } else ({ payment: oldPayment, run: oldRun } = termLoan(owed, oldRate, monthsLeft));
    const { payment: newPayment, run: newRun } = termLoan(financeCosts ? owed + costs : owed, monthlyRate(newRatePercent), newMonths);
    const saving = oldPayment - newPayment;
    const newTotal = newRun.totalPaid + (financeCosts ? 0n : costs);
    const lifetime = oldRun.totalPaid - newTotal;
    const breakEven = saving > 0n && costs > 0n ? Number((costs + saving - 1n) / saving) : saving > 0n ? 0 : undefined;
    // The monthly saving lasts only while both loans are still being paid.
    const savingMonths = Math.min(oldRun.months, newRun.months);
    const recovered = breakEven === undefined ? undefined : breakEven <= savingMonths;
    const extraInterest = newRun.totalInterest - oldRun.totalInterest;
    let verdict: string;
    if (lifetime > 0n) {
      verdict = `Refinancing costs ${money(lifetime)} less over the life of the loans${breakEven && recovered ? `, and the monthly saving covers the costs after ${breakEven} months` : ''}.`;
    } else if (lifetime === 0n) {
      verdict = 'Refinancing costs the same in total as keeping the current loan.';
    } else {
      // Say why it loses: more interest (a longer term or a higher rate), or closing costs that outweigh the interest saved.
      let why: string;
      if (extraInterest <= 0n) why = `the closing costs (${money(costs)}) are more than the ${money(-extraInterest)} of interest saved`;
      else {
        const causes = [
          newRun.months > oldRun.months ? `a longer term (${newRun.months} months against ${oldRun.months} left)` : '',
          newRatePercent > currentRatePercent ? `a higher rate (${newRatePercent}% against ${currentRatePercent}%)` : '',
          financeCosts && costs > 0n && !(newRun.months > oldRun.months) && !(newRatePercent > currentRatePercent) ? 'interest charged on the closing costs added to the loan' : '',
        ].filter(Boolean);
        why = `the new loan charges ${money(extraInterest)} more interest${causes.length ? `, from ${causes.join(' and ')}` : ''}${costs > 0n ? `, on top of ${money(costs)} of closing costs` : ''}`;
      }
      verdict = `Refinancing costs ${money(-lifetime)} more in total${saving > 0n ? ', even though the monthly payment is lower' : ''}: ${why}.`;
    }
    if (recovered === false) verdict += ` The monthly saving of ${money(saving)} never covers the ${money(costs)} of closing costs within the loan: that would take ${breakEven} months, and the saving lasts ${savingMonths}.`;
    const result = moneyOut({
      currentPayment: oldPayment,
      newPayment,
      monthlySaving: saving,
      breakEvenMonths: breakEven,
      costsRecovered: recovered,
      currentRemainingCost: oldRun.totalPaid,
      newTotalCost: newTotal,
      lifetimeSaving: lifetime,
      currentInterestLeft: oldRun.totalInterest,
      newInterest: newRun.totalInterest,
      verdict,
      formula: 'break-even months = closing costs / monthly saving, rounded up; total cost = every remaining payment, plus closing costs when paid up front',
      note: NOT_ADVICE,
    });
    // A break-even month past the end of the loan is never reached: the text says so instead of giving the month.
    const lines = result.text.split('\n').filter((line) => !line.startsWith('costsRecovered: '))
      .map((line) => (recovered === false && line.startsWith('breakEvenMonths: ') ? 'breakEvenMonths: never (the costs are not recovered before the loan ends)' : line));
    return { ...result, text: lines.join('\n') };
  },
};

// ----- house affordability -----

export const houseAffordability: Engine = {
  id: 'money-house-affordability',
  formula: {
    lines: [
      'price = (room + D × f) ÷ (f + T ÷ 1200)',
      'room = budget − S ÷ 12 − A',
      'budget = min(I ÷ 12 × h ÷ 100, I ÷ 12 × d ÷ 100 − O)',
      'f = r ÷ (1 − (1 + r)^−n)',
      'r = R ÷ 100 ÷ 12',
      'n = Y × 12',
    ],
    where: {
      price: 'the most expensive home the budget allows', room: 'what is left of the budget each month for the mortgage and property tax',
      budget: 'the most to spend on housing each month', f: 'the monthly payment for each unit of money borrowed',
      I: 'the household income before tax, for a year', h: 'the housing ratio in percent', d: 'the debt ratio in percent', O: 'the monthly payments on other debts',
      D: 'the down payment', T: 'the property tax for a year, in percent of the price', S: 'the home insurance for a year', A: 'the HOA or service fees for a month',
      r: 'the mortgage rate for one month, as a fraction', R: 'the mortgage rate in percent a year', n: 'the number of monthly payments', Y: 'the mortgage term in years',
    },
    assumes: [
      'Housing means principal, interest, property tax, insurance and fees, and it must fit both ratios.',
      'The price is rounded down to the cent, so the costs stay within the budget.',
      'The mortgage has a fixed rate, charged monthly at one twelfth of the annual rate.',
    ],
    inputs: { I: 'grossAnnualIncome', h: 'housingRatioPercent', d: 'debtRatioPercent', O: 'monthlyDebts', D: 'downPayment', T: 'propertyTaxPercent', S: 'insurancePerYear', A: 'hoaPerMonth', R: 'annualRatePercent', Y: 'years' },
    results: { price: 'maxHomePrice', budget: 'maxHousingBudget' },
    within: { price: 0.01, budget: 0.005 },
    cases: [
      { grossAnnualIncome: 100000, monthlyDebts: 500, downPayment: 60000, annualRatePercent: 6.5, propertyTaxPercent: 1.2, insurancePerYear: 1500 },
      { grossAnnualIncome: 72000, monthlyDebts: 900, downPayment: 25000, annualRatePercent: 5.8, years: 25, hoaPerMonth: 120 },
    ],
    covers: (args) => args.annualRatePercent > 0,
  },
  params: {
    grossAnnualIncome: numParam('Household income before tax, per year.'),
    monthlyDebts: numParam('Monthly payments on other debts (cards, car, student loans).', 0),
    downPayment: numParam('Cash you will put down.', 0),
    annualRatePercent: numParam('Mortgage interest rate in percent.'),
    years: numParam('Mortgage term in years.', 30),
    propertyTaxPercent: numParam('Property tax per year as a percent of the price.', 0),
    insurancePerYear: numParam('Home insurance per year.', 0),
    hoaPerMonth: numParam('HOA, service or strata fees per month.', 0),
    housingRatioPercent: numParam('Most of gross monthly income to spend on housing, in percent (the front-end ratio).', 28),
    debtRatioPercent: numParam('Most of gross monthly income for housing plus other debts, in percent (the back-end ratio).', 36),
  },
  run({ grossAnnualIncome, monthlyDebts, downPayment, annualRatePercent, years, propertyTaxPercent, insurancePerYear, hoaPerMonth, housingRatioPercent, debtRatioPercent }) {
    const income = cents(grossAnnualIncome, 'grossAnnualIncome');
    need(income > 0n, '"grossAnnualIncome" must be greater than 0');
    ratePercent('annualRatePercent', annualRatePercent);
    ratePercent('propertyTaxPercent', propertyTaxPercent);
    need(housingRatioPercent > 0 && housingRatioPercent <= 100, '"housingRatioPercent" must be above 0 and at most 100');
    need(debtRatioPercent > 0 && debtRatioPercent <= 100, '"debtRatioPercent" must be above 0 and at most 100');
    const months = monthsOf(years);
    const monthlyIncome = div(fromCents(income), fxInt(12));
    const byHousing = mul(monthlyIncome, pct(housingRatioPercent));
    const byDebt = mul(monthlyIncome, pct(debtRatioPercent)) - fromCents(cents(monthlyDebts, 'monthlyDebts'));
    const budget = byHousing < byDebt ? byHousing : byDebt;
    const fixedCosts = div(fromCents(cents(insurancePerYear, 'insurancePerYear')), fxInt(12)) + fromCents(cents(hoaPerMonth, 'hoaPerMonth'));
    const room = budget - fixedCosts;
    need(room > 0n, 'At these ratios, income, debts and fees there is nothing left for a mortgage payment');
    const down = fromCents(cents(downPayment, 'downPayment'));
    const taxRate = perPeriod(pct(propertyTaxPercent), 12);
    // budget = (price - down) × perUnit + price × taxRate + fixed costs, solved for price, with
    // perUnit = pn / pd and taxRate = tn / td exact fractions so the cents are not cut short.
    const { num: pn, den: pd } = levelFactor(monthlyRate(annualRatePercent), months);
    const { num: tn, den: td } = rateRatio(taxRate);
    let maxPrice = floorDiv(room * pd * td + down * pn * td, (pn * td + tn * pd) * fromCents(1n));
    if (fromCents(maxPrice) < down) maxPrice = tn > 0n ? floorDiv(room * td, tn * fromCents(1n)) : floorCents(down);
    const loan = maxPrice - cents(downPayment, 'downPayment') > 0n ? maxPrice - cents(downPayment, 'downPayment') : 0n;
    const principalInterest = toCents(levelPayment(fromCents(loan), monthlyRate(annualRatePercent), months));
    const tax = centsTimes(maxPrice, taxRate);
    const insurance = toCents(div(fromCents(cents(insurancePerYear, 'insurancePerYear')), fxInt(12)));
    const hoa = cents(hoaPerMonth, 'hoaPerMonth');
    return moneyOut({
      maxHomePrice: maxPrice,
      loanAmount: loan,
      downPayment: cents(downPayment, 'downPayment'),
      monthlyPrincipalInterest: principalInterest,
      monthlyPropertyTax: tax,
      monthlyInsurance: insurance,
      monthlyHoa: hoa,
      monthlyHousingTotal: principalInterest + tax + insurance + hoa,
      maxHousingBudget: toCents(budget),
      limitedBy: byHousing < byDebt ? `housing ratio (${housingRatioPercent}%)` : `debt ratio (${debtRatioPercent}%)`,
      rule: `Housing (principal, interest, tax, insurance and fees) at most ${housingRatioPercent}% of gross monthly income, and housing plus other debts at most ${debtRatioPercent}%`,
      note: NOT_ADVICE,
    });
  },
};

// ----- rent vs buy -----

export const rentVsBuy: Engine = {
  id: 'money-rent-vs-buy',
  params: {
    homePrice: numParam('Price of the home.'),
    downPayment: numParam('Cash put down.'),
    annualRatePercent: numParam('Mortgage interest rate in percent.'),
    loanYears: numParam('Mortgage term in years.', 30),
    years: numParam('How many years you expect to stay; a whole number.', 10),
    monthlyRent: numParam('Rent now for a comparable home, per month.'),
    rentIncreasePercent: numParam('Yearly rent increase in percent.', 3),
    homeGrowthPercent: numParam('Yearly change in the home\'s value in percent.', 3),
    propertyTaxPercent: numParam('Property tax per year, as a percent of the home\'s value.', 1),
    maintenancePercent: numParam('Upkeep per year, as a percent of the home\'s value.', 1),
    insurancePerYear: numParam('Home insurance per year (renter\'s insurance is left out).', 0),
    buyingCostsPercent: numParam('Costs of buying (closing costs, taxes, fees), as a percent of the price.', 3),
    sellingCostsPercent: numParam('Costs of selling at the end, as a percent of the sale price.', 6),
    investmentReturnPercent: numParam('Yearly return on money not tied up in the home, in percent.', 5),
  },
  run(args) {
    const price = cents(args.homePrice, 'homePrice');
    const down = cents(args.downPayment, 'downPayment');
    need(price > 0n, '"homePrice" must be greater than 0');
    need(down <= price, '"downPayment" must not be more than "homePrice"');
    for (const key of ['annualRatePercent', 'propertyTaxPercent', 'maintenancePercent', 'buyingCostsPercent', 'sellingCostsPercent']) ratePercent(key, args[key]);
    for (const key of ['rentIncreasePercent', 'homeGrowthPercent', 'investmentReturnPercent']) need(args[key] > -50 && args[key] <= 100, `"${key}" must be above -50 and at most 100`);
    need(Number.isInteger(args.years) && args.years >= 1 && args.years <= 50, '"years" must be a whole number from 1 to 50');
    const loanMonths = monthsOf(args.loanYears, 'loanYears');
    const months = args.years * 12;
    const loan = price - down;
    const mortgage = loan > 0n ? termLoan(loan, monthlyRate(args.annualRatePercent), loanMonths) : undefined;
    const buyingCosts = centsTimes(price, pct(args.buyingCostsPercent));
    const growth = ONE + pct(args.homeGrowthPercent);
    const rentGrowth = ONE + pct(args.rentIncreasePercent);
    const invest = monthlyRate(args.investmentReturnPercent);
    const insurance = toCents(div(fromCents(cents(args.insurancePerYear, 'insurancePerYear')), fxInt(12)));
    const rent0 = cents(args.monthlyRent, 'monthlyRent');
    // Each side starts with the same cash. The renter invests what the buyer spends up front; after
    // that, whoever pays less in a month invests the difference.
    let renterPot = down + buyingCosts;
    let buyerPot = 0n;
    let paidBuying = down + buyingCosts;
    let paidRenting = 0n;
    let value: Cents = price;
    let rent: Cents = rent0;
    for (let m = 1; m <= months; m++) {
      const year = Math.floor((m - 1) / 12);
      if ((m - 1) % 12 === 0) {
        value = toCents(mul(fromCents(price), pow(growth, year)));
        rent = toCents(mul(fromCents(rent0), pow(rentGrowth, year)));
      }
      const mortgagePayment = mortgage?.run.rows[m - 1]?.payment ?? 0n;
      const owning = mortgagePayment + centsTimes(value, perPeriod(pct(args.propertyTaxPercent), 12)) + centsTimes(value, perPeriod(pct(args.maintenancePercent), 12)) + insurance;
      renterPot += centsTimes(renterPot, invest);
      buyerPot += centsTimes(buyerPot, invest);
      if (owning > rent) renterPot += owning - rent;
      else buyerPot += rent - owning;
      paidBuying += owning;
      paidRenting += rent;
    }
    const saleValue = toCents(mul(fromCents(price), pow(growth, args.years)));
    const sellingCosts = centsTimes(saleValue, pct(args.sellingCostsPercent));
    const loanLeft = mortgage && months < mortgage.run.rows.length ? mortgage.run.rows[months - 1]!.balance : 0n;
    const equity = saleValue - sellingCosts - loanLeft;
    const buyerWorth = equity + buyerPot;
    const difference = buyerWorth - renterPot;
    const after = `after ${args.years} year${args.years === 1 ? '' : 's'}`;
    const summary = difference > 0n ? `Buying leaves you ${money(difference)} better off ${after}.`
      : difference < 0n ? `Renting leaves you ${money(-difference)} better off ${after}.` : `Buying and renting come out the same ${after}.`;
    const result = moneyOut({
      better: difference > 0n ? 'buying' : difference < 0n ? 'renting' : 'neither',
      advantage: difference < 0n ? -difference : difference,
      buyerNetWorth: buyerWorth,
      renterNetWorth: renterPot,
      homeValueAtEnd: saleValue,
      loanBalanceAtEnd: loanLeft,
      equityAfterSale: equity,
      buyerInvestments: buyerPot,
      totalSpentBuying: paidBuying,
      totalRentPaid: paidRenting,
      monthlyMortgagePayment: mortgage ? mortgage.payment : 0n,
      method: `Over ${args.years} years: the buyer pays the down payment, buying costs, mortgage, property tax, upkeep and insurance, then sells; the renter invests the up-front cash, and each month whoever pays less invests the difference at ${args.investmentReturnPercent}% a year (compounded monthly). Values and rent change once a year. Tax effects are left out.`,
      note: NOT_ADVICE,
    });
    // The answer as a sentence leads, in place of the better / advantage lines.
    return { ...result, text: [summary, ...result.text.split('\n').filter((line) => !/^(better|advantage): /.test(line))].join('\n') };
  },
};

// ----- extra mortgage payments -----

export const extraPayment: Engine = {
  id: 'money-extra-payment',
  formula: {
    title: 'The normal monthly payment',
    lines: ['M = B × r ÷ (1 − (1 + r)^−n)', 'W = M + E', 'r = R ÷ 100 ÷ 12', 'n = Y × 12'],
    where: {
      M: 'the normal monthly payment', W: 'the payment with the monthly extra', B: 'the balance owed now', E: 'the extra paid every month',
      r: 'the interest rate for one month, as a fraction', R: 'the interest rate in percent a year', n: 'the number of monthly payments left', Y: 'the years left on the mortgage',
    },
    assumes: [
      'Every normal payment is the same, rounded to the cent.',
      'Given your own payment, that figure is used in place of the one worked out.',
    ],
    inputs: { B: 'balance', E: 'extraMonthly', R: 'annualRatePercent', Y: 'years' },
    results: { M: 'normalPayment', W: 'paymentWithExtra' },
    within: 0.005,
    cases: [{ balance: 300000, annualRatePercent: 6, years: 30, extraMonthly: 200 }, { balance: 142000, annualRatePercent: 4.75, years: 17.5, extraMonthly: 150 }],
    covers: (args) => args.payment === undefined && args.annualRatePercent > 0,
  },
  params: {
    balance: numParam('What you owe on the mortgage now.'),
    annualRatePercent: numParam('Interest rate in percent.'),
    years: numParam('Years left on the mortgage (12.5 is 150 months).'),
    extraMonthly: numParam('Extra paid every month on top of the normal payment.', 0),
    extraYearly: numParam('Extra paid once a year, every 12th payment.', 0),
    lumpSum: numParam('One-off overpayment made now.', 0),
    payment: optNum('Your normal monthly payment, if you know it; otherwise it is worked out from the balance, rate and years left.'),
  },
  run({ balance, annualRatePercent, years, extraMonthly, extraYearly, lumpSum, payment }) {
    const owed = cents(balance, 'balance');
    need(owed > 0n, '"balance" must be greater than 0');
    ratePercent('annualRatePercent', annualRatePercent);
    const months = monthsOf(years);
    const rate = monthlyRate(annualRatePercent);
    const normal = payment === undefined ? paymentFor(owed, rate, months) : cents(payment, 'payment');
    const before = payment === undefined ? termLoan(owed, rate, months).run : repay({ balance: owed, rate, payment: () => normal });
    const lump = cents(lumpSum, 'lumpSum');
    const monthly = cents(extraMonthly, 'extraMonthly');
    const yearlyExtra = cents(extraYearly, 'extraYearly');
    const remaining = owed > lump ? owed - lump : 0n;
    const after = remaining === 0n
      ? { months: 0, totalPaid: 0n, totalInterest: 0n, finalPayment: 0n, rows: [] }
      // On the original term, the last payment absorbs the rounding of the normal payment, as before.
      : repay({ balance: remaining, rate, payment: (m) => normal + monthly + (m % 12 === 0 ? yearlyExtra : 0n), term: payment === undefined ? months : undefined });
    const saved = before.months - after.months;
    // A payment that does not fit the years left: say which one the figures follow.
    const mismatch = payment !== undefined && Math.abs(before.months - months) > 1
      ? `At ${money(normal)} a month the loan ends after ${span(before.months)} (${before.months} months), not the ${span(months)} given; the figures use your payment (${money(paymentFor(owed, rate, months))} a month fits ${span(months)})`
      : undefined;
    return moneyOut({
      paymentCheck: mismatch,
      normalPayment: normal,
      paymentWithExtra: normal + monthly,
      monthsBefore: before.months,
      monthsAfter: after.months,
      monthsSaved: saved,
      timeSaved: span(saved),
      payoffTimeAfter: span(after.months),
      interestBefore: before.totalInterest,
      interestAfter: after.totalInterest,
      interestSaved: before.totalInterest - after.totalInterest,
      totalPaidAfter: after.totalPaid + (owed > lump ? lump : owed),
      note: 'Overpayments go straight to the principal. Check your lender\'s limits and any early-repayment charges.',
    });
  },
};

// ----- down payment -----

export const downPaymentCalc: Engine = {
  id: 'money-down-payment',
  formula: [
    {
      title: 'Cash needed',
      lines: ['cash = down + closing', 'down = P × d ÷ 100', 'closing = P × c ÷ 100', 'loan = P − down', 'left = max(0, cash − S)'],
      where: {
        cash: 'the cash needed to buy', down: 'the down payment', closing: 'the buying costs', loan: 'the amount to borrow', left: 'what is still to be saved',
        P: 'the price of the home', d: 'the down payment in percent of the price', c: 'the buying costs in percent of the price', S: 'the amount saved already',
      },
      assumes: ['The down payment and the buying costs are each rounded to the cent.'],
      inputs: { P: 'homePrice', d: 'downPaymentPercent', c: 'closingCostsPercent', S: 'currentSavings' },
      results: { cash: 'cashNeeded', down: 'downPayment', closing: 'closingCosts', loan: 'loanAmount', left: 'stillToSave' },
      within: 0.005,
      cases: [{ homePrice: 350000, downPaymentPercent: 10, closingCostsPercent: 3, currentSavings: 20000 }, { homePrice: 268000, closingCostsPercent: 2.5, currentSavings: 12400 }],
    },
    {
      title: 'Saving needed each month, given the months',
      lines: ['save = (cash − S × (1 + i)^n) × i ÷ ((1 + i)^n − 1)', 'cash = P × (d + c) ÷ 100', 'i = R ÷ 100 ÷ 12'],
      where: {
        save: 'the amount to save each month', cash: 'the cash needed to buy', S: 'the amount saved already', i: 'the interest rate for one month, as a fraction',
        R: 'the interest on the savings in percent a year', n: 'the number of months', P: 'the price of the home',
        d: 'the down payment in percent of the price', c: 'the buying costs in percent of the price',
      },
      assumes: [
        'Each amount saved goes in at the end of its month, and interest is compounded monthly.',
        'The amount is rounded up to the cent, so the cash is there in time.',
        'With no interest (R = 0) the amount is (cash − S) ÷ n.',
      ],
      inputs: { P: 'homePrice', d: 'downPaymentPercent', c: 'closingCostsPercent', S: 'currentSavings', R: 'annualRatePercent', n: 'months' },
      results: { save: 'monthlySavingNeeded' },
      within: 0.01,
      cases: [{ homePrice: 350000, downPaymentPercent: 10, closingCostsPercent: 3, months: 36, annualRatePercent: 4 }, { homePrice: 268000, closingCostsPercent: 2.5, currentSavings: 12400, months: 60, annualRatePercent: 3.2 }],
      covers: (args) => args.months !== undefined && args.annualRatePercent > 0
        && args.currentSavings * (1 + args.annualRatePercent / 1200) ** args.months < (args.homePrice * (args.downPaymentPercent + args.closingCostsPercent)) / 100,
    },
  ],
  params: {
    homePrice: numParam('Price of the home you are saving for.'),
    downPaymentPercent: numParam('Down payment as a percent of the price.', 20),
    closingCostsPercent: numParam('Buying costs to save for as well, as a percent of the price.', 0),
    currentSavings: numParam('What you have saved already.', 0),
    monthlySaving: optNum('What you can save each month; gives the months it takes. Or give months.'),
    months: optNum('When you want to buy, in months; gives the monthly saving needed.'),
    annualRatePercent: numParam('Interest on your savings in percent, compounded monthly.', 0),
  },
  run({ homePrice, downPaymentPercent, closingCostsPercent, currentSavings, monthlySaving, months, annualRatePercent }) {
    const price = cents(homePrice, 'homePrice');
    need(price > 0n, '"homePrice" must be greater than 0');
    need(downPaymentPercent >= 0 && downPaymentPercent <= 100, '"downPaymentPercent" must be from 0 to 100');
    ratePercent('closingCostsPercent', closingCostsPercent);
    ratePercent('annualRatePercent', annualRatePercent);
    need(monthlySaving === undefined || months === undefined, 'Give "monthlySaving" or "months", not both');
    const down = centsTimes(price, pct(downPaymentPercent));
    const closing = centsTimes(price, pct(closingCostsPercent));
    const needed = down + closing;
    const saved = cents(currentSavings, 'currentSavings');
    const rate = monthlyRate(annualRatePercent);
    const rateValue = rateFx(rate);
    const result: Record<string, unknown> = {
      downPayment: down, closingCosts: closing, cashNeeded: needed, loanAmount: price - down,
      stillToSave: needed > saved ? needed - saved : 0n,
    };
    if (saved >= needed) result.status = `You already have enough saved: ${money(saved)} covers the ${money(needed)} needed.`;
    if (monthlySaving !== undefined && saved < needed) {
      const each = cents(monthlySaving, 'monthlySaving');
      need(each > 0n || rateValue > 0n, '"monthlySaving" must be greater than 0');
      let pot = saved;
      let m = 0;
      while (pot < needed) {
        m++;
        need(m <= 1200, 'The target is not reached within 100 years at this rate of saving');
        pot += centsTimes(pot, rate) + each;
      }
      Object.assign(result, { monthsToSave: m, timeToSave: span(m), interestEarned: pot - saved - each * BigInt(m) });
    }
    if (months !== undefined && saved < needed) {
      wholeMonths('months', months);
      const growth = pow(ONE + rateValue, months);
      const gap = fromCents(needed) - mul(fromCents(saved), growth);
      const each = gap <= 0n ? 0n : ceilCents(rateValue === 0n ? gap / BigInt(months) : div(mul(gap, rateValue), growth - ONE));
      Object.assign(result, { monthlySavingNeeded: each });
    }
    if (downPaymentPercent < 20) result.note = 'With less than 20% down, many lenders add mortgage insurance or charge a higher rate.';
    return moneyOut(result);
  },
};

// ----- student loan -----

export const studentLoan: Engine = {
  id: 'money-student-loan',
  formula: {
    lines: ['M = L × r ÷ (1 − (1 + r)^−n) + E', 'r = R ÷ 100 ÷ 12', 'n = Y × 12'],
    where: {
      M: 'the monthly payment', L: 'the balance when repayment starts: the amount owed plus the interest of any grace period', E: 'the extra paid each month',
      r: 'the interest rate for one month, as a fraction', R: 'the interest rate in percent a year', n: 'the number of monthly payments', Y: 'the repayment term in years',
    },
    assumes: [
      'In a grace period each month adds the amount owed times r, rounded to the cent, and the total joins the balance.',
      'This is a standard plan with one fixed payment, rounded to the cent; income-driven plans are not worked out.',
    ],
    inputs: { L: 'data:balanceAtRepayment', E: 'extraMonthly', R: 'annualRatePercent', Y: 'years' },
    results: { M: 'monthlyPayment' },
    within: 0.005,
    cases: [{ balance: 30000, annualRatePercent: 5.5, graceMonths: 6, extraMonthly: 100 }, { balance: 20000, annualRatePercent: 6 }, { balance: 46800, annualRatePercent: 4.45, years: 15 }],
    covers: (args) => args.annualRatePercent > 0,
  },
  params: {
    balance: numParam('Amount owed.'),
    annualRatePercent: numParam('Interest rate in percent.'),
    years: numParam('Repayment term in years.', 10),
    graceMonths: numParam('Months before repayment starts, during which interest builds up and is then added to the balance.', 0),
    extraMonthly: numParam('Extra paid each month on top of the standard payment.', 0),
  },
  run({ balance, annualRatePercent, years, graceMonths, extraMonthly }) {
    const owed = cents(balance, 'balance');
    need(owed > 0n, '"balance" must be greater than 0');
    ratePercent('annualRatePercent', annualRatePercent);
    need(Number.isInteger(graceMonths) && graceMonths >= 0 && graceMonths <= 120, '"graceMonths" must be a whole number from 0 to 120');
    const months = monthsOf(years);
    const rate = monthlyRate(annualRatePercent);
    // Simple interest during the grace period, capitalised when repayment starts.
    const graceInterest = centsTimes(owed, rate) * BigInt(graceMonths);
    const start = owed + graceInterest;
    const { payment, run: standard } = termLoan(start, rate, months);
    const extra = cents(extraMonthly, 'extraMonthly');
    const faster = extra > 0n ? repay({ balance: start, rate, payment: () => payment + extra }) : undefined;
    const used = faster ?? standard;
    return moneyOut({
      monthlyPayment: payment + extra,
      standardPayment: extra > 0n ? payment : undefined,
      interestDuringGrace: graceMonths ? graceInterest : undefined,
      balanceAtRepayment: start,
      months: used.months,
      payoffTime: span(used.months),
      totalInterest: used.totalInterest + graceInterest,
      totalPaid: used.totalPaid,
      monthsSaved: faster ? standard.months - faster.months : undefined,
      interestSaved: faster ? standard.totalInterest - faster.totalInterest : undefined,
      note: 'A standard fixed-payment plan. Income-driven plans, subsidies, forgiveness and rate changes are not modelled.',
    });
  },
};

export { yearTable };
