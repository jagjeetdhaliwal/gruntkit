// Business metrics: SaaS unit economics, runway, cap tables, stock and cash cycles, survey scores, team costs.
import type { Engine } from '../../registry.ts';
import { normalQuantile } from '../calc/probability.ts';
import { clean, need, num as numParam, optNum, out, roundTo } from '../calc/util.ts';
import {
  ONE, cents, div, fromCents, fx, money, mul, num, round, roundDiv, share, table, toCents,
} from '../money/fixed.ts';
import { amountText, fields, lines } from './shared.ts';

const r2 = (x: number) => roundTo(x, 2);

// ----- LTV and CAC -----

export const ltvCac: Engine = {
  id: 'business-ltv-cac',
  formula: {
    lines: ['LTV = G ÷ (c ÷ 100)', 'G = A × m ÷ 100', 'ratio = LTV ÷ CAC', 'payback = CAC ÷ G', 'lifetime = 100 ÷ c'],
    where: {
      LTV: 'the lifetime value: the gross profit one customer brings before leaving', G: 'the gross profit from one customer in a month',
      ratio: 'the LTV to CAC ratio', payback: 'the months it takes a customer to pay back the cost of winning them', lifetime: 'the average time a customer stays, in months',
      A: 'the average revenue from one customer in a month', m: 'the gross margin in percent', c: 'the share of customers lost each month, in percent', CAC: 'the cost of winning one customer',
    },
    assumes: [
      'Customers leave at the same rate every month, and the revenue from each stays the same.',
      'A ratio of 3 or more is the usual sign of a healthy business.',
      'Each result is rounded to two decimal places.',
    ],
    inputs: { A: 'monthlyRevenuePerCustomer', m: 'grossMarginPercent', c: 'monthlyChurnPercent', CAC: 'cac' },
    results: { LTV: 'ltv', G: 'grossProfitPerMonth', ratio: 'ltvToCac', payback: 'cacPaybackMonths', lifetime: 'customerLifetimeMonths' },
    within: 0.005,
    cases: [{ monthlyRevenuePerCustomer: 100, grossMarginPercent: 80, monthlyChurnPercent: 2, cac: 1200 }, { monthlyRevenuePerCustomer: 49, grossMarginPercent: 72, monthlyChurnPercent: 3.5, cac: 310 }],
    covers: (args) => args.cac > 0,
  },
  params: {
    monthlyRevenuePerCustomer: numParam('Average revenue per customer (or account) per month (ARPA).'),
    grossMarginPercent: numParam('Gross margin in percent: the share of revenue left after the cost of serving the customer.', 100),
    monthlyChurnPercent: numParam('Share of customers lost each month, in percent.'),
    cac: numParam('Customer acquisition cost: sales and marketing spend divided by new customers won.'),
  },
  run({ monthlyRevenuePerCustomer, grossMarginPercent, monthlyChurnPercent, cac }) {
    need(monthlyRevenuePerCustomer > 0, '"monthlyRevenuePerCustomer" must be greater than 0');
    need(grossMarginPercent > 0 && grossMarginPercent <= 100, '"grossMarginPercent" must be above 0 and at most 100');
    need(monthlyChurnPercent > 0 && monthlyChurnPercent <= 100, '"monthlyChurnPercent" must be above 0 and at most 100');
    need(cac >= 0, '"cac" must be 0 or greater');
    const margin = fx(monthlyRevenuePerCustomer) * fx(grossMarginPercent) / (100n * ONE);
    const churn = fx(monthlyChurnPercent) / 100n;
    const ltv = div(margin, churn);
    const exactRatio = cac > 0 ? div(ltv, fx(cac)) : undefined;
    const ratio = exactRatio === undefined ? undefined : round(exactRatio, 2);
    const result = out({
      customerLifetimeMonths: round(div(ONE, churn), 2),
      grossProfitPerMonth: round(margin, 2),
      ltv: round(ltv, 2),
      ltvToCac: ratio,
      cacPaybackMonths: round(div(fx(cac), margin), 2),
      // The verdict compares the exact ratio: 2.999 shows as 3 but is still below 3 times CAC.
      verdict: exactRatio === undefined ? undefined : exactRatio >= 3n * ONE ? 'healthy: LTV is at least 3 times CAC' : exactRatio >= ONE ? 'thin: LTV is below 3 times CAC' : 'losing money: each customer costs more to win than they bring in',
    });
    // The text says each figure in words; the data keeps the field names.
    const d = result.data as Record<string, number | string | undefined>;
    const text = [
      `customer lifetime: ${d.customerLifetimeMonths} months`,
      `gross profit per customer a month: ${d.grossProfitPerMonth}`,
      `lifetime value (LTV): ${d.ltv}`,
      ...(d.ltvToCac === undefined ? ['LTV to CAC: no CAC given'] : [`LTV to CAC: ${d.ltvToCac} : 1`]),
      `CAC payback: ${d.cacPaybackMonths} months`,
      ...(d.verdict === undefined ? [] : [`verdict: ${d.verdict}`]),
    ].join('\n');
    return { text, data: result.data };
  },
};

// ----- churn and retention -----

export const churnRate: Engine = {
  id: 'business-churn',
  formula: [
    {
      title: 'Customer churn',
      lines: ['churn = L ÷ S × 100', 'retention = 100 − churn', 'annual = (1 − (1 − L ÷ S)^(12 ÷ m)) × 100', 'lifetime = 1 ÷ (1 − (1 − L ÷ S)^(1 ÷ m))'],
      where: {
        churn: 'the churn rate for the period, in percent', retention: 'the share of customers kept, in percent', annual: 'the churn over a year at the same rate, in percent',
        lifetime: 'the average time a customer stays, in months', L: 'the customers who left in the period', S: 'the customers at the start of the period', m: 'the length of the period in months',
      },
      assumes: [
        'Given the customers at the end instead, those who left are S plus the customers won less the customers at the end.',
        'Customers are taken to leave at the same rate every month.',
        'Each result is rounded to two decimal places.',
      ],
      inputs: { L: 'data:customersLost', S: 'customersAtStart', m: 'periodMonths' },
      results: { churn: 'churnPercent', retention: 'retentionPercent', annual: 'annualChurnPercent', lifetime: 'averageLifetimeMonths' },
      within: 0.005,
      cases: [{ customersAtStart: 1000, customersLost: 150, periodMonths: 6 }, { customersAtStart: 500, customersAtEnd: 520, newCustomers: 60 }, { customersAtStart: 2400, customersLost: 84, periodMonths: 3 }],
    },
    {
      title: 'Revenue retention',
      lines: ['GRR = (M − d − c) ÷ M × 100', 'NRR = (M − d − c + e) ÷ M × 100'],
      where: {
        GRR: 'the gross revenue retention in percent', NRR: 'the net revenue retention in percent', M: 'the recurring revenue at the start of the period',
        d: 'the recurring revenue lost to downgrades', c: 'the recurring revenue lost to customers who left', e: 'the recurring revenue added by customers who upgraded',
      },
      assumes: ['Revenue from customers won in the period is not counted.'],
      inputs: { M: 'startingMrr', d: 'contractionMrr', c: 'churnedMrr', e: 'expansionMrr' },
      results: { GRR: 'grossRevenueRetentionPercent', NRR: 'netRevenueRetentionPercent' },
      within: 0.005,
      cases: [
        { customersAtStart: 500, customersAtEnd: 520, newCustomers: 60, startingMrr: 50000, expansionMrr: 4000, contractionMrr: 1000, churnedMrr: 2500 },
        { customersAtStart: 240, customersLost: 9, startingMrr: 18600, expansionMrr: 450, contractionMrr: 320, churnedMrr: 1140 },
      ],
      covers: (args) => args.startingMrr !== undefined,
    },
  ],
  params: {
    customersAtStart: numParam('Customers at the start of the period.'),
    customersLost: optNum('Customers who left during the period. Give this, or customersAtEnd and newCustomers.'),
    customersAtEnd: optNum('Customers at the end of the period.'),
    newCustomers: numParam('Customers won during the period (used with customersAtEnd).', 0),
    periodMonths: numParam('Length of the period in months, to convert to a monthly and a yearly rate.', 1),
    startingMrr: optNum('Recurring revenue at the start of the period, for revenue retention.'),
    expansionMrr: numParam('Recurring revenue added by existing customers (upgrades).', 0),
    contractionMrr: numParam('Recurring revenue lost to downgrades.', 0),
    churnedMrr: numParam('Recurring revenue lost to customers who left.', 0),
  },
  run({ customersAtStart, customersLost, customersAtEnd, newCustomers, periodMonths, startingMrr, expansionMrr, contractionMrr, churnedMrr }) {
    need(Number.isInteger(customersAtStart) && customersAtStart > 0, '"customersAtStart" must be a whole number above 0');
    need(Number.isInteger(periodMonths) && periodMonths >= 1 && periodMonths <= 120, '"periodMonths" must be a whole number from 1 to 120');
    let lost = customersLost;
    if (lost === undefined) {
      need(customersAtEnd !== undefined, 'Give customersLost, or customersAtEnd (with newCustomers)');
      lost = customersAtStart + newCustomers - customersAtEnd;
      // Say it in terms of what was typed, not as a negative number of lost customers.
      need(lost >= 0, `Customers at end (${customersAtEnd}) is more than customers at start plus new customers (${customersAtStart} + ${newCustomers}); fill in the new customers won in the period`);
    } else if (customersAtEnd !== undefined) {
      const implied = customersAtStart + newCustomers - customersAtEnd;
      need(implied === lost, `customersLost (${lost}) disagrees with customersAtStart + newCustomers - customersAtEnd (${implied}); give one or make them agree`);
    }
    need(Number.isInteger(lost) && lost >= 0 && lost <= customersAtStart, `Customers lost (${lost}) must be a whole number from 0 to customersAtStart`);
    const rate = lost / customersAtStart;
    const monthly = periodMonths === 1 ? rate : 1 - Math.pow(1 - rate, 1 / periodMonths);
    const result: Record<string, unknown> = {
      customersLost: lost,
      churnPercent: r2(rate * 100),
      retentionPercent: r2(100 - rate * 100),
      monthlyChurnPercent: periodMonths === 1 ? undefined : r2(monthly * 100),
      annualChurnPercent: r2((1 - Math.pow(1 - monthly, 12)) * 100),
      averageLifetimeMonths: monthly > 0 ? r2(1 / monthly) : undefined,
    };
    if (startingMrr !== undefined) {
      const start = cents(startingMrr, 'startingMrr');
      need(start > 0n, '"startingMrr" must be greater than 0');
      const kept = start - cents(contractionMrr, 'contractionMrr') - cents(churnedMrr, 'churnedMrr');
      need(kept >= 0n, 'Contraction and churned revenue cannot be more than startingMrr');
      const net = kept + cents(expansionMrr, 'expansionMrr');
      Object.assign(result, {
        grossRevenueRetentionPercent: round(div(fromCents(kept) * 100n, fromCents(start)), 2),
        netRevenueRetentionPercent: round(div(fromCents(net) * 100n, fromCents(start)), 2),
        endingMrrFromExisting: num(net),
      });
    }
    return out(result);
  },
};

// ----- MRR and ARR -----

const INTERVALS: Record<string, number> = { weekly: 52, monthly: 12, month: 12, quarterly: 4, quarter: 4, 'half-yearly': 2, annual: 1, annually: 1, yearly: 1, year: 1 };

export const mrrArr: Engine = {
  id: 'business-mrr',
  formula: {
    lines: ['MRR = ARR ÷ 12', 'ARPA = ARR ÷ (12 × N)', 'ARR = Σ(a)', 'N = Σ(c)'],
    where: {
      MRR: 'the monthly recurring revenue', ARPA: 'the average revenue from one customer in a month', ARR: 'the annual recurring revenue',
      N: 'the number of customers', a: 'the revenue of each plan for a year: its price × its payments in a year × its customers', c: 'the customers on each plan',
    },
    assumes: [
      'A year has 52 weekly, 12 monthly, 4 quarterly or 2 half-yearly payments.',
      'One-off fees and usage charges are not recurring revenue and are left out.',
    ],
    inputs: { a: 'data:plans.*.arr', c: 'data:plans.*.customers' },
    results: { MRR: 'mrr', ARPA: 'arpa', ARR: 'arr', N: 'customers' },
    within: 0.005,
    cases: [
      { subscriptions: 'Basic, 10, monthly, 120\nPro, 290, annual, 40\nTeam, 75, quarterly, 8' },
      { subscriptions: 'Starter, 19, monthly, 310\nBusiness, 990, annual, 22' },
      { subscriptions: 'Solo, 8.50, monthly, 64' },
      { subscriptions: 'Weekly box, 12, weekly, 35\nClub, 180, half-yearly, 15' },
    ],
  },
  params: {
    subscriptions: { type: 'text', required: true, description: 'One plan per line: "name, price, billing interval, customers", such as "Pro, 290, annual, 40". Intervals: weekly, monthly, quarterly, half-yearly, annual. Customers defaults to 1.' },
  },
  run({ subscriptions }) {
    const rows = lines(subscriptions);
    need(rows.length > 0, 'List at least one plan, such as "Basic, 10, monthly, 120"');
    let annual = 0n;
    let count = 0;
    const body: string[][] = [];
    const plans = rows.map(({ line, at }) => {
      let parts = fields(line);
      // "Pro, 1,000, monthly, 3": a thousands comma splits a number in two; read it as one when that makes the line fit.
      const fits = (p: string[]) => p.length >= 3 && p.length <= 4 && !/^[\d.]+$/.test(p[2]!);
      const grouped = line.replace(/(\d),(?=\d{3}\b)/g, '$1');
      if (!fits(parts) && grouped !== line && fits(fields(grouped))) parts = fields(grouped);
      const hint = /\d,\d{3}/.test(line) ? '; write prices without thousands separators (1000, not 1,000)' : '';
      need(parts.length >= 3 && parts.length <= 4, `Line ${at} ("${line.slice(0, 40)}") must be "name, price, interval, customers"${hint}`);
      const price = cents(amountText(parts[1]!, `Line ${at} price`), `Line ${at} price`);
      const per = INTERVALS[parts[2]!.toLowerCase()];
      need(per, `Line ${at}: the interval must be weekly, monthly, quarterly, half-yearly or annual (got "${parts[2]}")${hint}`);
      const customers = parts[3] === undefined ? 1 : amountText(parts[3], `Line ${at} customers`);
      need(Number.isInteger(customers) && customers >= 0, `Line ${at}: customers must be a whole number`);
      need(Number.isSafeInteger(customers), `Line ${at}: ${parts[3]?.trim()} customers is more than can be counted exactly (at most ${Number.MAX_SAFE_INTEGER})`);
      const yearly = price * BigInt(per) * BigInt(customers);
      annual += yearly;
      count += customers;
      const mrr = toCents(fromCents(yearly) / 12n);
      body.push([parts[0]!, String(customers), money(mrr), money(yearly)]);
      return { name: parts[0]!, customers, mrr: num(mrr), arr: num(yearly) };
    });
    const mrr = toCents(fromCents(annual) / 12n);
    const arpa = count ? toCents(fromCents(annual) / BigInt(12 * count)) : undefined;
    const head = [`MRR: ${money(mrr)}`, `ARR: ${money(annual)}`, `customers: ${count}`, ...(arpa === undefined ? [] : [`ARPA per month: ${money(arpa)}`])];
    return {
      text: [...head, '', table(['plan', 'customers', 'MRR', 'ARR'], body)].join('\n'),
      data: { mrr: num(mrr), arr: num(annual), customers: count, arpa: arpa === undefined ? undefined : num(arpa), plans },
    };
  },
};

// ----- burn and runway -----

function addMonths(start: string, months: number): string {
  const [y, m] = start.split('-').map(Number) as [number, number];
  const index = y * 12 + (m - 1) + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

export const burnRunway: Engine = {
  id: 'business-runway',
  formula: {
    lines: ['runway = C ÷ burn', 'burn = E − R'],
    where: { runway: 'the months until the cash runs out', burn: 'the net burn: the cash lost each month', C: 'the cash in the bank now', E: 'the spending for a month', R: 'the revenue collected in a month' },
    assumes: [
      'Spending and revenue stay the same every month; with growth, the cash is followed month by month instead.',
      'The runway is cut to two decimal places.',
    ],
    inputs: { C: 'cash', E: 'monthlyExpenses', R: 'monthlyRevenue' },
    results: { runway: 'runwayMonths', burn: 'netBurnFirstMonth' },
    within: { runway: 0.01, burn: 0.005 },
    cases: [{ cash: 600000, monthlyExpenses: 80000, monthlyRevenue: 30000 }, { cash: 185000, monthlyExpenses: 42500, monthlyRevenue: 11300 }, { cash: 96000, monthlyExpenses: 17250 }],
    covers: (args) => args.revenueGrowthPercent === 0 && args.expenseGrowthPercent === 0 && args.monthlyExpenses > args.monthlyRevenue,
  },
  params: {
    cash: numParam('Cash in the bank now.'),
    monthlyExpenses: numParam('Spending per month: payroll, rent, tools and everything else.'),
    monthlyRevenue: numParam('Revenue collected per month.', 0),
    revenueGrowthPercent: numParam('Monthly growth of revenue in percent.', 0),
    expenseGrowthPercent: numParam('Monthly growth of spending in percent.', 0),
    startMonth: { type: 'string', description: 'The first month of the forecast, YYYY-MM, to name the month the cash runs out.', default: '' },
  },
  run({ cash, monthlyExpenses, monthlyRevenue, revenueGrowthPercent, expenseGrowthPercent, startMonth }) {
    let balance = cents(cash, 'cash');
    let spend = fromCents(cents(monthlyExpenses, 'monthlyExpenses'));
    let income = fromCents(cents(monthlyRevenue, 'monthlyRevenue'));
    const start = String(startMonth ?? '').trim();
    need(!start || /^\d{4}-(0[1-9]|1[0-2])$/.test(start), '"startMonth" must be YYYY-MM, such as 2027-01');
    need(Math.abs(revenueGrowthPercent) <= 100 && Math.abs(expenseGrowthPercent) <= 100, 'Growth rates must be from -100 to 100 percent');
    const firstBurn = toCents(spend - income);
    const growRevenue = ONE + fx(revenueGrowthPercent) / 100n;
    const growSpend = ONE + fx(expenseGrowthPercent) / 100n;
    const result: Record<string, unknown> = { netBurnFirstMonth: num(firstBurn), grossBurnFirstMonth: num(toCents(spend)) };
    let months = 0;
    let runway: number | undefined;
    while (months < 600) {
      const net = toCents(income - spend);
      if (balance + net < 0n) {
        // Part of this month is covered.
        runway = months + Number(balance * 100n / -net) / 100;
        break;
      }
      balance += net;
      months++;
      // Spending the last of the cash runs out; a balance that is 0 and stays 0 (break-even) does not.
      if (balance === 0n && net < 0n) { runway = months; break; }
      income = mul(income, growRevenue);
      spend = mul(spend, growSpend);
    }
    if (runway === undefined) {
      Object.assign(result, { runwayMonths: null, outlook: 'The cash does not run out within 50 years at these figures.' });
    } else {
      Object.assign(result, {
        runwayMonths: runway,
        fullMonthsCovered: Math.floor(runway),
        lastFundedMonth: start && runway >= 1 ? addMonths(start, Math.floor(runway) - 1) : undefined,
        cashRunsOutIn: start ? addMonths(start, Math.floor(runway)) : undefined,
      });
    }
    return out(result);
  },
};

// ----- cap table -----

interface Holder { name: string; shares: bigint }

const pctOf = (part: bigint, whole: bigint): number => round(div(BigInt(part) * 100n * ONE, BigInt(whole) * ONE), 4);

export const capTable: Engine = {
  id: 'business-cap-table',
  params: {
    holders: { type: 'text', required: true, description: 'Shareholders now, one per line: "name, shares", such as "Asha, 6000000". Include an existing option pool under the pool name.' },
    rounds: { type: 'text', default: '', description: 'Priced rounds in order, one per line: "name, investment, pre-money valuation, option pool %", such as "Seed, 1000000, 4000000, 10". The pool % is the target share of the post-money total, topped up before the round (it dilutes existing holders only); leave it out to add no pool.' },
    poolName: { type: 'string', description: 'The holder line that is the option pool.', default: 'Option pool' },
  },
  run({ holders, rounds, poolName }) {
    const pool = String(poolName).trim() || 'Option pool';
    const cap: Holder[] = [];
    for (const { line, at } of lines(holders)) {
      const parts = fields(line);
      need(parts.length === 2, `Holder line ${at} ("${line.slice(0, 40)}") must be "name, shares"`);
      const shares = amountText(parts[1]!, `Holder line ${at} shares`);
      need(Number.isSafeInteger(shares) && shares >= 0, `Holder line ${at}: shares must be a whole number`);
      need(!cap.some((h) => h.name === parts[0]), `Holder "${parts[0]}" is listed twice`);
      cap.push({ name: parts[0]!, shares: BigInt(shares) });
    }
    need(cap.length > 0, 'List at least one shareholder, such as "Founder, 1000000"');
    const total = () => cap.reduce((sum, h) => sum + h.shares, 0n);
    need(total() > 0n, 'The shareholders must hold at least one share');
    const history: Record<string, unknown>[] = [];
    const text: string[] = [];
    const snapshot = () => cap.map((h) => ({ name: h.name, shares: Number(h.shares), percent: pctOf(h.shares, total()) }));
    const show = (title: string) => {
      const t = total();
      text.push(title, table(['holder', 'shares', 'percent'], [...cap.map((h) => [h.name, h.shares.toLocaleString('en-US'), pctOf(h.shares, t).toFixed(4)]), ['total', t.toLocaleString('en-US'), '100.0000']]), '');
    };
    show('Before any round');
    for (const { line, at } of lines(rounds)) {
      const parts = fields(line);
      need(parts.length === 3 || parts.length === 4, `Round line ${at} ("${line.slice(0, 40)}") must be "name, investment, pre-money, pool %"`);
      const invest = cents(amountText(parts[1]!, `Round line ${at} investment`), 'investment');
      const pre = cents(amountText(parts[2]!, `Round line ${at} pre-money`), 'pre-money');
      need(invest > 0n && pre > 0n, `Round line ${at}: investment and pre-money must be above 0`);
      const poolPercent = parts[3] === undefined ? undefined : amountText(parts[3].replace(/%$/, ''), `Round line ${at} pool %`);
      const before = total();
      let poolRow = cap.find((h) => h.name === pool);
      let added = 0n;
      let poolNote = '';
      if (poolPercent !== undefined && !poolRow) {
        // A pool under another common name would otherwise be left alone and a second pool created beside it.
        const lookalike = cap.find((h) => /pool|esop|option/i.test(h.name));
        need(!lookalike, `Round line ${at}: is "${lookalike?.name}" your option pool? Set the pool name to "${lookalike?.name}" to top it up, or rename that holder`);
      }
      if (poolPercent !== undefined) {
        // Investor share f = I / (pre + I). New pool X makes (P + X) / post = p, where post = (S + X) / (1 - f):
        // X = (p S - P (1 - f)) / (1 - f - p), in exact rationals and rounded up to whole shares.
        const p = fx(poolPercent) / 100n;
        const keep = div(fromCents(pre), fromCents(pre + invest));
        need(p >= 0n && p < keep, `Round line ${at}: the pool % must be below the share left after the round (${round(keep * 100n, 2)}%)`);
        const held = poolRow?.shares ?? 0n;
        const numer = mul(p, before * ONE) - mul(keep, held * ONE);
        if (numer > 0n) {
          const denom = keep - p;
          added = (numer + denom - 1n) / denom;
          if (!poolRow) { poolRow = { name: pool, shares: 0n }; cap.push(poolRow); poolNote = `, a new "${pool}" holder of ${added.toLocaleString('en-US')} shares created first`; }
          else poolNote = `, ${added.toLocaleString('en-US')} pool shares added first`;
          poolRow.shares += added;
        }
      }
      const fullyDiluted = total();
      // Price = pre-money / fully diluted shares before the money; investor shares rounded down.
      const bought = (invest * fullyDiluted) / pre;
      const name = parts[0]!;
      const investor = cap.find((h) => h.name === name);
      if (investor) investor.shares += bought; else cap.push({ name, shares: bought });
      const price = round(div(fromCents(pre), fullyDiluted * ONE), 6);
      history.push({ round: name, pricePerShare: price, newShares: Number(bought), poolSharesAdded: Number(added), postMoney: num(pre + invest), sharesAfter: Number(total()) });
      // Say when the pool asked for is already reached, so the request is seen to be used.
      if (poolPercent !== undefined && !added) poolNote = `, pool already ${(poolRow ? pctOf(poolRow.shares, total()) : 0).toFixed(2)}% after the round; no shares added`;
      show(`After ${name}: ${money(invest)} at ${money(pre)} pre-money, ${price} a share${poolNote}`);
    }
    return { text: text.join('\n').trimEnd(), data: { rounds: history, holders: snapshot(), totalShares: Number(total()) } };
  },
};

// ----- founder equity split -----

export const equitySplit: Engine = {
  id: 'business-equity-split',
  params: {
    factors: { type: 'text', required: true, description: 'What counts, one per line with its weight: "factor, weight", such as "Full-time commitment, 40". Weights are relative.' },
    scores: { type: 'text', required: true, description: 'One founder per line: "name: score, score, ..." with one score (0-10) per factor, in the order of the factors. Each factor\'s weight is shared between founders in proportion to their scores (8 and 2 split it 80/20).' },
  },
  run({ factors, scores }) {
    const list = lines(factors).map(({ line, at }) => {
      const parts = fields(line);
      need(parts.length === 2, `Factor line ${at} ("${line.slice(0, 40)}") must be "factor, weight"`);
      const weight = amountText(parts[1]!, `Factor line ${at} weight`);
      need(weight >= 0, `Factor line ${at}: the weight must be 0 or more`);
      return { name: parts[0]!, weight: fx(weight) };
    });
    need(list.length > 0, 'List at least one factor');
    const founders = lines(scores).map(({ line, at }) => {
      const match = /^(.+?)\s*[:=]\s*(.+)$/.exec(line);
      need(match, `Score line ${at} ("${line.slice(0, 40)}") must be "name: score, score, ..."`);
      const values = match[2]!.split(/[\s,;]+/).filter(Boolean).map((v) => amountText(v, `Score line ${at}`));
      need(values.length === list.length, `Score line ${at} has ${values.length} score${values.length === 1 ? '' : 's'}; give one for each of the ${list.length} factors`);
      need(values.every((v) => v >= 0 && v <= 10), `Score line ${at}: scores must be from 0 to 10`);
      return { name: match[1]!.trim(), scores: values.map(fx) };
    });
    need(founders.length >= 2, 'List at least two founders');
    const seen = new Set<string>();
    for (const f of founders) {
      need(!seen.has(f.name), `Founder "${f.name}" is listed twice`);
      seen.add(f.name);
    }
    const weights = founders.map(() => 0n);
    // Each founder's part of each factor's weight, kept for the breakdown.
    const pieces = founders.map(() => list.map(() => 0n));
    list.forEach((factor, k) => {
      const sum = founders.reduce((acc, f) => acc + f.scores[k]!, 0n);
      if (sum === 0n) return;
      founders.forEach((f, i) => {
        const piece = div(mul(factor.weight, f.scores[k]!), sum);
        pieces[i]![k] = piece;
        weights[i]! += piece;
      });
    });
    need(list.some((f) => f.weight > 0n), 'Every factor weight is 0; give at least one factor a weight above 0');
    need(weights.some((w) => w > 0n), 'Every factor with a weight has all scores 0; nothing to split');
    // Basis points that add up to exactly 100.00%.
    const parts = share(10000n, weights);
    const result = founders.map((f, i) => ({ name: f.name, percent: Number(parts[i]!) / 100 }));
    // Points of 100 each founder gets from each factor; they add up to the percent (before rounding).
    const totalWeight = weights.reduce((a, b) => a + b, 0n);
    const points = pieces.map((row) => row.map((piece) => round(div(piece * 100n, totalWeight), 2)));
    return {
      text: [
        table(['founder', ...list.map((f) => f.name), 'percent'], result.map((r, i) => [r.name, ...points[i]!.map((p) => p.toFixed(2)), r.percent.toFixed(2)])),
        '',
        'Each factor\'s weight is shared in proportion to the scores; the factor columns are points out of 100.',
      ].join('\n'),
      // points[k] is the founder's points from factors[k].
      data: { split: result.map((r, i) => ({ ...r, points: points[i]! })), factors: list.map((f) => f.name) },
    };
  },
};

// ----- inventory turnover -----

export const inventoryTurnover: Engine = {
  id: 'business-inventory-turnover',
  formula: {
    lines: ['turnover = COGS ÷ average', 'average = (start + end) ÷ 2', 'days = period ÷ turnover'],
    where: {
      turnover: 'how many times the stock was sold and replaced in the period', average: 'the average stock, at cost',
      days: 'the days a unit of stock sits before it is sold', COGS: 'the cost of goods sold in the period',
      start: 'the stock at the start of the period, at cost', end: 'the stock at the end', period: 'the days in the period',
    },
    assumes: ['The period is a year of 365 days unless another is given.', 'The turnover and the days are rounded to two decimal places.'],
    inputs: { COGS: 'costOfGoodsSold', start: 'beginningInventory', end: 'endingInventory', period: 'periodDays' },
    results: { turnover: 'inventoryTurnover', average: 'averageInventory', days: 'daysInventoryOutstanding' },
    within: 0.005,
    cases: [{ costOfGoodsSold: 500000, beginningInventory: 80000, endingInventory: 120000 }, { costOfGoodsSold: 73000, beginningInventory: 9500, endingInventory: 14200, periodDays: 90 }],
    covers: (args) => args.averageInventory === undefined,
  },
  params: {
    costOfGoodsSold: numParam('Cost of goods sold over the period.'),
    beginningInventory: optNum('Stock value at the start of the period (at cost).'),
    endingInventory: optNum('Stock value at the end of the period (at cost).'),
    averageInventory: optNum('Average stock value, instead of the start and end values.'),
    periodDays: numParam('Days in the period.', 365),
  },
  run({ costOfGoodsSold, beginningInventory, endingInventory, averageInventory, periodDays }) {
    need(costOfGoodsSold > 0, '"costOfGoodsSold" must be greater than 0');
    need(periodDays > 0, '"periodDays" must be greater than 0');
    let average = averageInventory;
    let note: string | undefined;
    if (average === undefined) {
      need(beginningInventory !== undefined && endingInventory !== undefined, 'Give beginningInventory and endingInventory, or averageInventory');
      need(beginningInventory >= 0 && endingInventory >= 0, 'beginningInventory and endingInventory must be 0 or more');
      average = (beginningInventory + endingInventory) / 2;
    } else if (beginningInventory !== undefined && endingInventory !== undefined) {
      // Both ways of giving the average: they must agree, rather than one being ignored without a word.
      const implied = clean((beginningInventory + endingInventory) / 2);
      need(implied === clean(average), `averageInventory (${average}) disagrees with the average of beginningInventory and endingInventory (${implied}); give one or make them agree`);
    } else if (beginningInventory !== undefined || endingInventory !== undefined) {
      note = `averageInventory used; ${beginningInventory !== undefined ? 'beginningInventory' : 'endingInventory'} not used (it needs the other end of the period too).`;
    }
    need(average > 0, 'The average inventory must be greater than 0');
    const turns = costOfGoodsSold / average;
    return out({ averageInventory: clean(average), inventoryTurnover: r2(turns), daysInventoryOutstanding: r2(periodDays / turns), note });
  },
};

// ----- reorder point and EOQ -----

export const reorderPoint: Engine = {
  id: 'business-reorder-point',
  formula: [
    {
      lines: ['ROP = D + S', 'D = d × L'],
      where: { ROP: 'the reorder point: the stock level at which to order again', D: 'the units used during the lead time', S: 'the safety stock', d: 'the units sold or used in a day', L: 'the lead time in days' },
      assumes: ['Demand is steady, and an order always arrives after the lead time.'],
      inputs: { S: 'safetyStock', d: 'dailyDemand', L: 'leadTimeDays' },
      results: { ROP: 'reorderPoint', D: 'leadTimeDemand' },
      cases: [{ dailyDemand: 40, leadTimeDays: 7, safetyStock: 60 }, { dailyDemand: 12.5, leadTimeDays: 21, safetyStock: 90 }],
      covers: (args) => args.safetyStock !== undefined,
    },
    {
      title: 'Safety stock from the spread of demand',
      lines: ['S = ceil(z × σ × √(L))'],
      where: { S: 'the safety stock, in whole units', z: 'the z-score of the service level, which the result names', 'σ': 'the standard deviation of the demand in a day', L: 'the lead time in days' },
      assumes: [
        'Demand in a day follows a normal distribution and one day does not affect the next.',
        'The z-score is 1.6449 for a service level of 95% and 2.3263 for 99%.',
        'The safety stock is rounded up to a whole unit.',
      ],
      inputs: { z: 'data:zScore', 'σ': 'demandStdDev', L: 'leadTimeDays' },
      results: { S: 'safetyStock' },
      cases: [{ dailyDemand: 20, leadTimeDays: 9, demandStdDev: 8, serviceLevelPercent: 95 }, { dailyDemand: 55, leadTimeDays: 14, demandStdDev: 12.5, serviceLevelPercent: 99 }],
      covers: (args) => args.safetyStock === undefined && args.demandStdDev !== undefined,
    },
    {
      title: 'Economic order quantity',
      lines: ['EOQ = √(2 × A × K ÷ H)'],
      where: { EOQ: 'the order size that costs least over a year', A: 'the units needed in a year', K: 'the fixed cost of placing one order', H: 'the cost of holding one unit for a year' },
      assumes: [
        'Demand is steady through the year, and the cost of an order does not depend on its size.',
        'The result is rounded to two decimal places; the quantity to order is the nearest whole unit.',
      ],
      inputs: { A: 'annualDemand', K: 'orderCost', H: 'holdingCostPerUnit' },
      results: { EOQ: 'economicOrderQuantity' },
      within: 0.005,
      cases: [{ dailyDemand: 40, leadTimeDays: 7, safetyStock: 60, annualDemand: 14600, orderCost: 50, holdingCostPerUnit: 2 }, { dailyDemand: 9, leadTimeDays: 10, annualDemand: 3200, orderCost: 35, holdingCostPerUnit: 4.2 }],
      covers: (args) => args.annualDemand !== undefined && args.orderCost !== undefined && args.holdingCostPerUnit !== undefined,
    },
  ],
  params: {
    dailyDemand: numParam('Average units sold or used per day.'),
    leadTimeDays: numParam('Days from placing an order to having the stock.'),
    safetyStock: optNum('Extra units kept for surprises. Leave out to work it out from demandStdDev and serviceLevelPercent.'),
    demandStdDev: optNum('Standard deviation of daily demand, in units.'),
    serviceLevelPercent: numParam('Chance of not running out during the lead time, in percent.', 95),
    annualDemand: optNum('Units needed per year, for the economic order quantity (EOQ).'),
    orderCost: optNum('Fixed cost of placing one order, for EOQ.'),
    holdingCostPerUnit: optNum('Cost of holding one unit for a year, for EOQ.'),
  },
  run({ dailyDemand, leadTimeDays, safetyStock, demandStdDev, serviceLevelPercent, annualDemand, orderCost, holdingCostPerUnit }) {
    need(dailyDemand >= 0 && leadTimeDays >= 0, 'Demand and lead time must be 0 or more');
    let safety = safetyStock ?? 0;
    let z: number | undefined;
    if (safetyStock === undefined && demandStdDev !== undefined) {
      need(demandStdDev >= 0, '"demandStdDev" must be 0 or more');
      need(serviceLevelPercent > 50 && serviceLevelPercent < 100, '"serviceLevelPercent" must be above 50 and below 100');
      z = normalQuantile(serviceLevelPercent / 100);
      safety = Math.ceil(clean(z * demandStdDev * Math.sqrt(leadTimeDays)));
    }
    need(safety >= 0, '"safetyStock" must be 0 or more');
    const leadDemand = clean(dailyDemand * leadTimeDays);
    // Say which inputs were not used, since the service level always has a value on the form.
    const note = safetyStock === undefined && demandStdDev === undefined
      ? `No safety stock: give safetyStock, or demandStdDev to work it out for the ${serviceLevelPercent}% service level.`
      : safetyStock !== undefined && demandStdDev !== undefined ? 'safetyStock typed, so demandStdDev and serviceLevelPercent are not used.' : undefined;
    const result: Record<string, unknown> = {
      leadTimeDemand: leadDemand, safetyStock: safety, reorderPoint: clean(leadDemand + safety),
      zScore: z === undefined ? undefined : roundTo(z, 4), note,
    };
    if (annualDemand !== undefined || orderCost !== undefined || holdingCostPerUnit !== undefined) {
      need(annualDemand !== undefined && orderCost !== undefined && holdingCostPerUnit !== undefined, 'For EOQ give annualDemand, orderCost and holdingCostPerUnit');
      need(annualDemand > 0 && orderCost > 0 && holdingCostPerUnit > 0, 'annualDemand, orderCost and holdingCostPerUnit must be above 0');
      const eoq = Math.sqrt((2 * annualDemand * orderCost) / holdingCostPerUnit);
      const units = Math.max(1, Math.round(eoq));
      Object.assign(result, {
        economicOrderQuantity: r2(eoq), orderQuantity: units, ordersPerYear: r2(annualDemand / units),
        yearlyOrderingAndHoldingCost: r2((annualDemand / units) * orderCost + (units / 2) * holdingCostPerUnit),
      });
    }
    return out(result);
  },
};

// ----- DSO and the cash conversion cycle -----

export const dso: Engine = {
  id: 'business-dso',
  formula: {
    lines: ['DSO = AR ÷ sales × days'],
    where: { DSO: 'days sales outstanding: the days it takes, on average, to be paid', AR: 'the money customers owe at the end of the period', sales: 'the sales made on credit in the period', days: 'the days in the period' },
    assumes: ['The period is a year of 365 days unless another is given.', 'The result is rounded to two decimal places.'],
    inputs: { AR: 'accountsReceivable', sales: 'creditSales', days: 'periodDays' },
    results: { DSO: 'dsoDays' },
    within: 0.005,
    cases: [{ accountsReceivable: 45000, creditSales: 400000 }, { accountsReceivable: 12800, creditSales: 96000, periodDays: 90 }],
  },
  params: {
    accountsReceivable: numParam('Money customers owe you at the end of the period.'),
    creditSales: numParam('Sales made on credit during the period.'),
    periodDays: numParam('Days in the period.', 365),
    inventory: optNum('Stock at cost, for days inventory outstanding (DIO).'),
    accountsPayable: optNum('Money you owe suppliers, for days payable outstanding (DPO).'),
    costOfGoodsSold: optNum('Cost of goods sold in the period, for DIO and DPO.'),
  },
  run({ accountsReceivable, creditSales, periodDays, inventory, accountsPayable, costOfGoodsSold }) {
    need(creditSales > 0, '"creditSales" must be greater than 0');
    need(accountsReceivable >= 0 && periodDays > 0, 'Receivables must be 0 or more and periodDays above 0');
    const days = (accountsReceivable / creditSales) * periodDays;
    const result: Record<string, unknown> = { dsoDays: r2(days), receivablesTurnover: r2(creditSales / accountsReceivable || 0) };
    if (accountsReceivable === 0) delete result.receivablesTurnover;
    if (inventory !== undefined || accountsPayable !== undefined) {
      need(costOfGoodsSold !== undefined && costOfGoodsSold > 0, 'Give costOfGoodsSold (above 0) with inventory or accountsPayable');
      need((inventory ?? 0) >= 0 && (accountsPayable ?? 0) >= 0, 'inventory and accountsPayable must be 0 or more');
      const dio = inventory === undefined ? undefined : (inventory / costOfGoodsSold) * periodDays;
      const dpo = accountsPayable === undefined ? undefined : (accountsPayable / costOfGoodsSold) * periodDays;
      Object.assign(result, {
        dioDays: dio === undefined ? undefined : r2(dio),
        dpoDays: dpo === undefined ? undefined : r2(dpo),
        cashConversionCycleDays: dio !== undefined && dpo !== undefined ? r2(days + dio - dpo) : undefined,
      });
    }
    return out(result);
  },
};

// ----- Net Promoter Score -----

export const nps: Engine = {
  id: 'business-nps',
  formula: {
    lines: ['NPS = (p − d) ÷ n × 100', 'n = p + m + d'],
    where: { NPS: 'the Net Promoter Score, from −100 to 100', n: 'the number of answers', p: 'the promoters, who answered 9 or 10', m: 'the passives, who answered 7 or 8', d: 'the detractors, who answered 0 to 6' },
    assumes: ['The score is rounded to two decimal places.'],
    inputs: { p: 'promoters', m: 'passives', d: 'detractors' },
    results: { NPS: 'nps', n: 'responses' },
    within: 0.005,
    cases: [{ promoters: 60, passives: 25, detractors: 15 }, { promoters: 112, passives: 240, detractors: 97 }, { promoters: 8, passives: 3, detractors: 14 }],
    covers: (args) => args.promoters !== undefined && args.passives !== undefined && args.detractors !== undefined,
  },
  params: {
    scores: { type: 'text', default: '', description: 'Answers to "how likely are you to recommend us?" (0-10), separated by spaces, commas or new lines.' },
    promoters: optNum('Number answering 9 or 10, instead of listing scores.'),
    passives: optNum('Number answering 7 or 8.'),
    detractors: optNum('Number answering 0 to 6.'),
  },
  run({ scores, promoters, passives, detractors }) {
    let p = promoters ?? 0;
    let m = passives ?? 0;
    let d = detractors ?? 0;
    const listed = String(scores ?? '').split(/[\s,;]+/).filter(Boolean);
    if (listed.length) {
      need(promoters === undefined && passives === undefined && detractors === undefined, 'Give either scores or the three counts, not both');
      p = 0; m = 0; d = 0;
      for (const token of listed) {
        const value = Number(token);
        need(/^\d+$/.test(token) && value <= 10, `"${token}" is not a score from 0 to 10`);
        if (value >= 9) p++; else if (value >= 7) m++; else d++;
      }
    }
    for (const [name, value] of [['promoters', p], ['passives', m], ['detractors', d]] as const) need(Number.isInteger(value) && value >= 0, `"${name}" must be a whole number`);
    const n = p + m + d;
    need(n > 0, 'Give some scores, or the numbers of promoters, passives and detractors');
    const pp = p / n;
    const dd = d / n;
    const moe = 1.96 * Math.sqrt((pp + dd - (pp - dd) ** 2) / n) * 100;
    // The simple formula gives 0 when every answer is in one group, which is not certainty; and it is rough below about 30 answers.
    const oneGroup = p === n || m === n || d === n;
    const note = oneGroup
      ? `Every answer is ${p === n ? 'a promoter' : m === n ? 'a passive' : 'a detractor'}, so the simple formula gives no margin of error; that is not certainty${n < 30 ? `, and ${n} answer${n === 1 ? ' is' : 's are'} too few to say much` : ''}.`
      : n < 30 ? `Only ${n} answers: the margin of error is a rough guide; the formula needs about 30 or more.` : undefined;
    return out({
      nps: r2((pp - dd) * 100), responses: n, promoters: p, passives: m, detractors: d,
      promoterPercent: r2(pp * 100), detractorPercent: r2(dd * 100),
      marginOfError95: oneGroup ? undefined : r2(moe), note,
    });
  },
};

// ----- meeting cost -----

export const meetingCost: Engine = {
  id: 'business-meeting-cost',
  formula: [
    {
      title: 'Hourly pay',
      when: { payIs: 'hourly' },
      lines: ['C = Σ(p × k) × (1 + o ÷ 100) × m ÷ 60', 'c = C ÷ m', 'h = Σ(k) × m ÷ 60'],
      where: {
        C: 'the cost of one meeting', c: 'the cost of each minute', h: 'the person-hours the meeting takes',
        p: 'the hourly pay of each line of attendees', k: 'how many people are on that line', o: 'the employer’s costs on top of pay, in percent', m: 'the length of the meeting in minutes',
      },
      assumes: ['The costs are rounded to the cent and the person-hours to two decimal places.'],
      inputs: { p: 'data:groups.*.pay', k: 'data:groups.*.count', o: 'overheadPercent', m: 'minutes' },
      results: { C: 'costPerMeeting', c: 'costPerMinute', h: 'personHours' },
      within: 0.005,
      cases: [
        { attendees: 'Engineers, 60, 4\nManager, 85', minutes: 60 },
        { attendees: 'Team, 45, 6', minutes: 30, overheadPercent: 25 },
        { attendees: 'A, 32.50\nB, 41, 2\nC, 120', minutes: 45, overheadPercent: 12.5 },
        { attendees: 'Everyone, 28, 15', minutes: 15 },
      ],
    },
    {
      title: 'Yearly salaries',
      when: { payIs: 'annual' },
      lines: ['C = Σ(s × k) ÷ H × (1 + o ÷ 100) × m ÷ 60', 'c = C ÷ m', 'h = Σ(k) × m ÷ 60'],
      where: {
        C: 'the cost of one meeting', c: 'the cost of each minute', h: 'the person-hours the meeting takes',
        s: 'the yearly salary of each line of attendees', k: 'how many people are on that line', H: 'the paid working hours in a year',
        o: 'the employer’s costs on top of pay, in percent', m: 'the length of the meeting in minutes',
      },
      assumes: ['A salary becomes an hourly rate over 2,080 paid hours a year (40 hours for 52 weeks) unless another number is given.', 'The costs are rounded to the cent and the person-hours to two decimal places.'],
      inputs: { s: 'data:groups.*.pay', k: 'data:groups.*.count', H: 'hoursPerYear', o: 'overheadPercent', m: 'minutes' },
      results: { C: 'costPerMeeting', c: 'costPerMinute', h: 'personHours' },
      within: 0.005,
      cases: [
        { attendees: 'Engineers, 120000, 4\nDirector, 180000', payIs: 'annual', minutes: 60 },
        { attendees: 'Analysts, 52000, 3', payIs: 'annual', minutes: 30, overheadPercent: 30 },
        { attendees: 'A, 75000\nB, 64000, 2', payIs: 'annual', minutes: 90, hoursPerYear: 1720 },
        { attendees: 'Staff, 41000, 9', payIs: 'annual', minutes: 20, overheadPercent: 18, hoursPerYear: 1950 },
      ],
    },
  ],
  params: {
    attendees: { type: 'text', required: true, description: 'One line per person or group: "label, pay, how many", such as "Engineers, 60, 4". Pay is hourly or yearly, as set below; how many defaults to 1.' },
    payIs: { type: 'enum', values: ['hourly', 'annual'], default: 'hourly', description: 'Whether the pay figures are hourly rates or yearly salaries.' },
    minutes: numParam('Length of the meeting in minutes.'),
    hoursPerYear: numParam('Paid working hours in a year, to turn salaries into hourly rates.', 2080),
    overheadPercent: numParam('Employer costs on top of pay (taxes, pension, benefits) in percent.', 0),
    meetingsPerYear: optNum('How often it happens in a year (52 for weekly), for the yearly cost.'),
  },
  run({ attendees, payIs, minutes, hoursPerYear, overheadPercent, meetingsPerYear }) {
    need(minutes >= 0.01 && minutes <= 24 * 60, '"minutes" must be from 0.01 to 1440');
    need(hoursPerYear > 0, '"hoursPerYear" must be greater than 0');
    need(overheadPercent >= 0 && overheadPercent <= 500, '"overheadPercent" must be from 0 to 500');
    let people = 0;
    let highest = 0;
    // Every figure is an exact fraction over one shared denominator and is rounded once, half away
    // from zero: hourly cost in cents = pay x (100 + overhead) / (100 x hours a year).
    const load = 100n * ONE + fx(overheadPercent);
    const perHour = payIs === 'annual' ? fx(hoursPerYear) : ONE;
    const hourDen = ONE * perHour; // pay x load / hourDen is the loaded hourly rate in cents
    const meetingDen = hourDen * 60n * ONE; // pay x load x minutes x count / meetingDen is the cost in cents
    const minutesFx = fx(minutes);
    let costNum = 0n;
    const body: string[][] = [];
    const groups: { label: string; pay: number; count: number }[] = [];
    for (const { line, at } of lines(attendees)) {
      const parts = fields(line);
      need(parts.length >= 2 && parts.length <= 3, `Line ${at} ("${line.slice(0, 40)}") must be "label, pay, how many"`);
      const pay = amountText(parts[1]!, `Line ${at} pay`);
      const count = parts[2] === undefined ? 1 : amountText(parts[2], `Line ${at} count`);
      need(pay >= 0 && Number.isInteger(count) && count > 0, `Line ${at}: pay must be 0 or more and the count a whole number above 0`);
      const loadedNum = fx(pay) * load;
      const cost = loadedNum * minutesFx * BigInt(count);
      costNum += cost;
      people += count;
      highest = Math.max(highest, pay);
      groups.push({ label: parts[0]!, pay, count });
      body.push([parts[0]!, String(count), money(roundDiv(loadedNum, hourDen)), money(roundDiv(cost, meetingDen))]);
    }
    need(people > 0, 'List at least one attendee, such as "Team, 45, 6"');
    const result = {
      costPerMeeting: num(roundDiv(costNum, meetingDen)), people,
      // Person-hours to 2 decimals: people x minutes / 60.
      personHours: Number(roundDiv(minutesFx * BigInt(people) * 100n, 60n * ONE)) / 100,
      costPerMinute: num(roundDiv(costNum * ONE, meetingDen * minutesFx)),
      costPerYear: meetingsPerYear === undefined ? undefined : num(roundDiv(costNum * fx(meetingsPerYear), meetingDen * ONE)),
    };
    const base = out(result);
    const note = payIs === 'hourly' && highest > 1000
      ? `A pay of ${money(cents(highest, 'pay'))} an hour looks like a yearly salary: if these are salaries, set "payIs" to annual.`
      : undefined;
    // The data keeps each line's pay and head count as read, for the table the text draws.
    return { text: `${base.text}\n\n${table(['who', 'people', 'hourly cost', 'meeting cost'], body)}${note ? `\n\n${note}` : ''}`, data: { ...(base.data as object), groups } };
  },
};

// ----- FTE -----

export const fte: Engine = {
  id: 'business-fte',
  formula: {
    lines: ['FTE = Σ(h) ÷ F', 'headcount = count(h)'],
    where: {
      FTE: 'the full-time equivalent: the workforce counted in full-time jobs', headcount: 'the number of people',
      h: 'the hours each person works in a week', F: 'the hours in a full-time week',
    },
    assumes: ['One person’s FTE is their own weekly hours ÷ F, so someone on overtime counts as more than 1.', 'The result is rounded to four decimal places.'],
    inputs: { h: 'data:people.*.hours', F: 'fullTimeHours' },
    results: { FTE: 'fte', headcount: 'headcount' },
    within: { FTE: 0.00005 },
    cases: [{ hours: 'Ana, 40\nBo, 20\nCy, 30' }, { hours: '22.5\n15', fullTimeHours: 37.5 }, { hours: 'Di, 35\nEd, 17.5\nFay, 28\nGus, 35', fullTimeHours: 35 }, { hours: '38\n19\n7:36', fullTimeHours: 38 }],
  },
  params: {
    hours: { type: 'text', required: true, description: 'Hours each person works per week, one per line: "name, hours" or just the hours, as 37.5 or 37:30.' },
    fullTimeHours: numParam('Hours in a full-time week.', 40),
  },
  run({ hours, fullTimeHours }) {
    need(fullTimeHours > 0 && fullTimeHours <= 168, '"fullTimeHours" must be above 0 and at most 168');
    const body: string[][] = [];
    let total = 0n;
    const people = lines(hours).map(({ line, at }, index) => {
      const parts = fields(line);
      need(parts.length <= 2, `Line ${at} ("${line.slice(0, 40)}") must be "name, hours"`);
      // Hours as a decimal (7.5) or as hours and minutes (7:30), kept exact as minutes over 60.
      const typed = parts.at(-1)!;
      const clock = /^(\d{1,3}):([0-5]\d)$/.exec(typed);
      need(clock || /^[\d.]+$/.test(typed.replace(/^-/, '')), `Line ${at} hours ("${typed.slice(0, 30)}") must be a number of hours such as 37.5 or 7:30`);
      const hoursFx = clock ? roundDiv(BigInt(Number(clock[1]) * 60 + Number(clock[2])) * ONE, 60n) : fx(amountText(typed, `Line ${at} hours`));
      const h = clock ? roundTo((Number(clock[1]) * 60 + Number(clock[2])) / 60, 4) : amountText(typed, `Line ${at} hours`);
      need(h >= 0 && h <= 168, `Line ${at}: hours must be from 0 to 168`);
      const value = div(hoursFx, fx(fullTimeHours));
      total += value;
      const name = parts.length === 2 ? parts[0]! : `person ${index + 1}`;
      body.push([name, clock ? typed : String(h), round(value, 4).toString()]);
      return { name, hours: h, fte: round(value, 4) };
    });
    need(people.length > 0, 'List the weekly hours of at least one person');
    const totalHours = people.reduce((sum, p) => sum + p.hours, 0);
    return {
      text: [`FTE: ${round(total, 4)}`, `headcount: ${people.length}`, `total hours: ${clean(totalHours)}`, '', table(['person', 'hours', 'FTE'], body)].join('\n'),
      data: { fte: round(total, 4), headcount: people.length, totalHours: clean(totalHours), people },
    };
  },
};

// ----- CPA and CPL -----

export const cpa: Engine = {
  id: 'business-cpa',
  formula: {
    lines: ['CPA = cost ÷ conversions'],
    where: { CPA: 'the cost per acquisition', cost: 'the total spent on the campaign', conversions: 'the sales, sign-ups or other actions it brought' },
    assumes: ['The result is rounded to the cent.'],
    inputs: { cost: 'cost', conversions: 'conversions' },
    results: { CPA: 'cpa' },
    within: 0.005,
    cases: [{ cost: 1200, conversions: 37 }, { cost: 8450.5, conversions: 212 }],
  },
  params: {
    cost: numParam('Total spent on the campaign.'),
    conversions: numParam('Sales, sign-ups or other actions you paid for (0 is allowed with leads, for the cost per lead alone).'),
    leads: optNum('Leads (enquiries) the campaign brought, for cost per lead and the lead-to-sale rate.'),
    clicks: optNum('Clicks, for the click-to-conversion rate.'),
  },
  run({ cost, conversions, leads, clicks }) {
    need(cost >= 0, '"cost" must be 0 or more');
    need((leads ?? 0) >= 0 && (clicks ?? 0) >= 0, '"leads" and "clicks" must be 0 or more');
    // A campaign with leads but no sales yet still has a cost per lead.
    need(conversions > 0 || (conversions === 0 && leads), leads ? '"conversions" must be 0 or more' : '"conversions" must be greater than 0 (or give leads for the cost per lead)');
    const spend = fx(cost);
    const notes: string[] = [];
    if (conversions === 0) notes.push('CPA needs at least one conversion; only the cost per lead can be worked out so far.');
    if (leads && conversions > leads) notes.push(`More conversions (${conversions}) than leads (${leads}): check the two fields are not swapped.`);
    if (clicks && conversions > clicks) notes.push(`More conversions (${conversions}) than clicks (${clicks}): check the two fields are not swapped.`);
    return out({
      cpa: conversions > 0 ? round(div(spend, fx(conversions)), 2) : undefined,
      cpl: leads ? round(div(spend, fx(leads)), 2) : undefined,
      leadToConversionPercent: leads ? r2((conversions / leads) * 100) : undefined,
      conversionRatePercent: clicks ? r2((conversions / clicks) * 100) : undefined,
      note: notes.length ? notes.join(' ') : undefined,
    });
  },
};

