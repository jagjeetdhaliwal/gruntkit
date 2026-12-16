// Pay, payroll and staff: gross to net with your own rates, the cost of an employee, leave,
// pro-rata pay, take-home pay under published tax bands, mileage and late-payment interest.
import type { Engine } from '../../registry.ts';
import { clean, need, num as numParam, optNum, out, roundTo } from '../calc/util.ts';
import { ONE, cents, centsText, div, fromCents, fx, money, mul, num, round, table, toCents, type Cents } from '../money/fixed.ts';
import {
  ESTIMATE, amountText, bandTax, bandsOf, dayNumber, fields, isoDay, lines, parseBands, percentOf, rateOrAmount, type Band,
} from './shared.ts';

// ----- gross to net with your own rates -----

interface Deduction { label: string; percent?: number; amount?: Cents; preTax: boolean }

function readDeductions(input: string): Deduction[] {
  const seen = new Set<string>();
  return lines(input).map(({ line, at }) => {
    const parts = fields(line);
    need(parts.length >= 2 && parts.length <= 3, `Deduction line ${at} ("${line.slice(0, 40)}") must be "label, rate% or amount", with "pre-tax" as an optional third part`);
    const flag = (parts[2] ?? '').toLowerCase().replace(/[\s_]/g, '-');
    need(!parts[2] || flag === 'pre-tax' || flag === 'pretax', `Deduction line ${at}: the third part may only be "pre-tax"`);
    // Labels name the columns and the data keys, so two lines cannot share one.
    need(!seen.has(parts[0]!.toLowerCase()), `Deduction line ${at}: "${parts[0]}" is listed twice; give each deduction its own label, such as "${parts[0]} 2"`);
    seen.add(parts[0]!.toLowerCase());
    return { label: parts[0]!, ...rateOrAmount(parts[1]!, `Deduction line ${at}`), preTax: Boolean(parts[2]) };
  });
}

function netOf(gross: Cents, deductions: Deduction[]) {
  const preTax = deductions.filter((d) => d.preTax);
  const after = deductions.filter((d) => !d.preTax);
  const rows: { label: string; amount: Cents; base: string; index: number }[] = [];
  let pre = 0n;
  for (const d of preTax) {
    const amount = d.amount ?? percentOf(gross, d.percent!);
    pre += amount;
    rows.push({ label: d.label, amount, base: d.amount === undefined ? `${d.percent}% of gross` : 'fixed', index: deductions.indexOf(d) });
  }
  const taxable = gross - pre;
  for (const d of after) {
    const amount = d.amount ?? percentOf(taxable > 0n ? taxable : 0n, d.percent!);
    rows.push({ label: d.label, amount, base: d.amount === undefined ? `${d.percent}% of ${preTax.length ? 'pay after pre-tax deductions' : 'gross'}` : 'fixed', index: deductions.indexOf(d) });
  }
  const total = rows.reduce((sum, r) => sum + r.amount, 0n);
  return { rows, taxable, total, net: gross - total };
}

export const grossToNet: Engine = {
  id: 'business-gross-to-net',
  formula: {
    lines: ['net = G − D', 'D = Σ(d)'],
    where: { net: 'the net pay for the pay period', D: 'the total of the deductions', G: 'the gross pay for the pay period', d: 'the amount of each deduction' },
    assumes: [
      'A pre-tax deduction in percent is that share of the gross pay.',
      'Any other deduction in percent is that share of the pay left after the pre-tax deductions.',
      'Each deduction is rounded to the cent.',
    ],
    inputs: { G: 'grossPay', d: 'data:deductions.*.amount' },
    results: { net: 'netPay', D: 'totalDeductions' },
    within: 0.005,
    cases: [
      { grossPay: 3000, deductions: 'Pension, 5%, pre-tax\nIncome tax, 20%\nHealth plan, 45.50' },
      { grossPay: 1840, deductions: 'Income tax, 12%\nSocial security, 6.2%\nMedicare, 1.45%' },
    ],
    covers: (args) => args.grossPay !== undefined && !String(args.employees).trim(),
  },
  params: {
    grossPay: optNum('Gross pay for one pay period. Leave out when you list several employees.'),
    deductions: { type: 'text', required: true, description: 'Your own rates, one per line: "label, rate% or amount", such as "Income tax, 20%" or "Health plan, 45.50". Add ", pre-tax" to a line (such as a pension) to take it off before the other percentages are worked out.' },
    employees: { type: 'text', default: '', description: 'Optional payroll run: one employee per line, "name, gross pay", all with the same deductions.' },
  },
  run({ grossPay, deductions, employees }) {
    const list = readDeductions(deductions);
    need(list.length > 0, 'List at least one deduction, such as "Income tax, 20%"');
    const staff = lines(employees).map(({ line, at }) => {
      const parts = fields(line);
      need(parts.length === 2, `Employee line ${at} ("${line.slice(0, 40)}") must be "name, gross pay"`);
      const pay = amountText(parts[1]!, `Employee line ${at} pay`);
      need(pay >= 0, `Employee line ${at}: pay must be 0 or greater`);
      return { name: parts[0]!, gross: cents(pay, 'pay') };
    });
    if (staff.length === 0) {
      need(grossPay !== undefined, 'Give grossPay, or list employees');
      const gross = cents(grossPay, 'grossPay');
      const run = netOf(gross, list);
      need(run.net >= 0n, `The deductions (${money(run.total)}) are more than the gross pay`);
      return {
        text: [`gross pay: ${money(gross)}`, ...run.rows.map((r) => `${r.label}: -${money(r.amount)} (${r.base})`), `total deductions: ${money(run.total)}`, `net pay: ${money(run.net)}`].join('\n'),
        data: { grossPay: num(gross), deductions: run.rows.map((r) => ({ label: r.label, amount: num(r.amount) })), totalDeductions: num(run.total), netPay: num(run.net) },
      };
    }
    need(grossPay === undefined, 'Give either grossPay or a list of employees, not both');
    const labels = list.map((d) => d.label);
    const totals = list.map(() => 0n);
    let grossSum = 0n;
    let netSum = 0n;
    const people = staff.map((person) => {
      const run = netOf(person.gross, list);
      need(run.net >= 0n, `${person.name}: the deductions are more than the gross pay`);
      // Pre-tax lines are worked out first; put every amount back in the column of its line.
      run.rows.sort((a, b) => a.index - b.index);
      run.rows.forEach((r, i) => { totals[i]! += r.amount; });
      grossSum += person.gross;
      netSum += run.net;
      return { name: person.name, gross: person.gross, rows: run.rows, net: run.net };
    });
    const body = people.map((p) => [p.name, money(p.gross), ...p.rows.map((r) => money(r.amount)), money(p.net)]);
    body.push(['total', money(grossSum), ...totals.map(money), money(netSum)]);
    return {
      text: table(['employee', 'gross', ...labels, 'net'], body),
      data: {
        employees: people.map((p) => ({ name: p.name, grossPay: num(p.gross), deductions: Object.fromEntries(p.rows.map((r) => [r.label, num(r.amount)])), netPay: num(p.net) })),
        totals: { grossPay: num(grossSum), deductions: Object.fromEntries(labels.map((l, i) => [l, num(totals[i]!)])), netPay: num(netSum) },
      },
    };
  },
};

// ----- employer cost -----

/** Employer charges by preset, each "label, rate on the part of yearly pay between from and to". */
const EMPLOYER_PRESETS: Record<string, { name: string; source: string; lines: [string, number, number, number | null][] }> = {
  'uk-2025-26': {
    name: 'UK, tax year 6 April 2025 to 5 April 2026',
    source: 'GOV.UK, Rates and thresholds for employers 2025 to 2026: employer Class 1 National Insurance 15% above the £5,000 secondary threshold; workplace pension minimum employer contribution 3% of qualifying earnings (£6,240 to £50,270).',
    lines: [['Employer National Insurance', 15, 5000, null], ['Workplace pension (minimum)', 3, 6240, 50270]],
  },
  'us-2025': {
    name: 'US federal, calendar year 2025',
    source: 'IRS Publication 15 (2025) and SSA: Social Security 6.2% up to the $176,100 wage base, Medicare 1.45% with no cap, FUTA 0.6% (6.0% less the 5.4% state credit) on the first $7,000. State unemployment and other state taxes are not included.',
    lines: [['Social Security', 6.2, 0, 176100], ['Medicare', 1.45, 0, null], ['FUTA', 0.6, 0, 7000]],
  },
};

export const employerCost: Engine = {
  id: 'business-employer-cost',
  formula: {
    lines: ['total = S + E', 'E = Σ(x)', 'monthly = total ÷ 12', 'hourly = total ÷ H', 'percent = E ÷ S × 100'],
    where: {
      total: 'the cost of the employee for a year', E: 'the cost on top of the salary', monthly: 'the cost for a month', hourly: 'the cost for a paid hour',
      percent: 'the cost on top, in percent of the salary', S: 'the gross yearly salary', x: 'each employer tax, contribution and benefit for the year', H: 'the paid hours in a year',
    },
    assumes: [
      'Each employer tax is its rate times the part of the salary between its two thresholds, rounded to the cent.',
      'A year of 40-hour weeks is 2,080 paid hours.',
    ],
    inputs: { S: 'salary', x: 'data:items.*.amount', H: 'hoursPerYear' },
    results: { total: 'totalYearlyCost', E: 'costOnTopOfSalary', monthly: 'monthlyCost', hourly: 'hourlyCost', percent: 'onTopPercent' },
    within: 0.005,
    cases: [{ salary: 40000, preset: 'uk-2025-26' }, { salary: 200000, preset: 'us-2025' }, { salary: 50000, charges: 'Social tax, 20%, above 10000, up to 40000\nLevy, 250' }, { salary: 31500, preset: 'uk-2025-26', benefits: 'Laptop, 600', hoursPerYear: 1950 }],
  },
  params: {
    salary: numParam('Gross yearly salary.'),
    preset: { type: 'enum', values: ['custom', ...Object.keys(EMPLOYER_PRESETS)], default: 'custom', description: 'Employer taxes for a named year: uk-2025-26 (National Insurance and minimum pension) or us-2025 (federal payroll taxes), or custom to use your own lines below.' },
    charges: { type: 'text', default: '', description: 'Your own employer taxes and contributions, one per line: "label, rate%[, above X][, up to Y]" on yearly pay, or "label, amount" for a fixed yearly cost. Added to the preset.' },
    benefits: { type: 'text', default: '', description: 'Other yearly costs per employee, one per line: "label, amount", such as "Laptop, 600".' },
    hoursPerYear: numParam('Paid hours in a year, for the cost per hour.', 2080),
  },
  run({ salary, preset, charges, benefits, hoursPerYear }) {
    const pay = cents(salary, 'salary');
    need(pay > 0n, '"salary" must be greater than 0');
    need(hoursPerYear > 0, '"hoursPerYear" must be greater than 0');
    const rows: [string, Cents, string][] = [];
    const chosen = EMPLOYER_PRESETS[preset as string];
    const charge = (label: string, percent: number, from: Cents, to: Cents | null) => {
      const top = to === null || pay < to ? pay : to;
      const amount = top > from ? percentOf(top - from, percent) : 0n;
      rows.push([label, amount, `${percent}%${from ? ` above ${money(from)}` : ''}${to !== null ? ` up to ${money(to)}` : ''}`]);
    };
    for (const [label, percent, from, to] of chosen?.lines ?? []) charge(label, percent, BigInt(from) * 100n, to === null ? null : BigInt(to) * 100n);
    for (const { line, at } of lines(charges)) {
      const match = /^(.+?)\s*[,;\t]\s*([^,;\t]+?)(?:\s*[,;\t]\s*(?:above|over|from)\s+([^,;\t]+?))?(?:\s*[,;\t]\s*(?:up to|to|below|max)\s+([^,;\t]+?))?$/i.exec(line);
      need(match, `Charge line ${at} ("${line.slice(0, 40)}") must be "label, rate%, above X, up to Y" or "label, amount"`);
      const value = rateOrAmount(match[2]!, `Charge line ${at}`);
      const from = match[3] ? cents(amountText(match[3], `Charge line ${at} threshold`), 'threshold') : 0n;
      const to = match[4] ? cents(amountText(match[4], `Charge line ${at} limit`), 'limit') : null;
      need(to === null || to > from, `Charge line ${at}: "up to" (${money(to ?? 0n)}) must be above "above" (${money(from)})`);
      if (value.amount !== undefined) {
        need(!match[3] && !match[4], `Charge line ${at}: a fixed amount cannot have thresholds`);
        rows.push([match[1]!, value.amount, 'fixed']);
      } else charge(match[1]!, value.percent!, from, to);
    }
    for (const { line, at } of lines(benefits)) {
      const parts = fields(line);
      need(parts.length === 2, `Benefit line ${at} ("${line.slice(0, 40)}") must be "label, amount"`);
      rows.push([parts[0]!, cents(amountText(parts[1]!, `Benefit line ${at}`), `Benefit line ${at}`), 'yearly']);
    }
    const extra = rows.reduce((sum, row) => sum + row[1], 0n);
    const total = pay + extra;
    const body = [['Salary', money(pay), ''], ...rows.map(([label, amount, how]) => [label, money(amount), how]), ['Total cost', money(total), '']];
    const head = out({
      totalYearlyCost: num(total), costOnTopOfSalary: num(extra),
      onTopPercent: round(div(fromCents(extra) * 100n, fromCents(pay)), 2),
      monthlyCost: num(toCents(fromCents(total) / 12n)), hourlyCost: num(toCents(div(fromCents(total), fx(hoursPerYear)))),
    });
    // With no preset and nothing typed, the cost is the salary alone: say so rather than look like a result.
    const nothing = !chosen && rows.length === 0
      ? '\n\nNo employer charges added, so the cost is the salary alone: choose a preset (uk-2025-26 or us-2025), or type your own charges and benefits.'
      : '';
    return {
      text: `${head.text}\n\n${table(['item', 'yearly', 'how'], body)}${chosen ? `\n\nRates: ${chosen.name}. Source: ${chosen.source} Worked on yearly pay; payroll works per pay period, so pennies can differ. ${ESTIMATE}` : ''}${nothing}`,
      data: { ...(head.data as object), items: rows.map(([label, amount]) => ({ label, amount: num(amount) })), rates: chosen ? chosen.name : 'your own' },
    };
  },
};

// ----- holiday entitlement -----

export const holidayEntitlement: Engine = {
  id: 'business-holiday',
  formula: [
    {
      title: 'From the days worked a week',
      when: { basis: 'days' },
      lines: ['days = min(d × w, cap)'],
      where: { days: 'the days of paid leave for a full year', d: 'the days worked a week', w: 'the weeks of leave a year', cap: 'the most days of leave a year' },
      assumes: [
        'The UK statutory minimum is 5.6 weeks a year, capped at 28 days.',
        'For part of a leave year, the days are multiplied by the share of the year’s days employed.',
      ],
      inputs: { d: 'daysPerWeek', w: 'weeks', cap: 'capDays' },
      results: { days: 'entitlementDays' },
      within: 0.005,
      cases: [{ daysPerWeek: 3 }, { daysPerWeek: 6 }, { daysPerWeek: 4, weeks: 6, capDays: 30 }, { daysPerWeek: 2.5 }],
      covers: (args) => args.capDays > 0 && !String(args.startDate).trim() && !String(args.endDate).trim(),
    },
    {
      title: 'In hours, from the hours worked a week',
      when: { basis: 'hours' },
      lines: ['hours = min(d × w, cap) × h ÷ d'],
      where: { hours: 'the hours of paid leave for a full year', d: 'the days worked a week', w: 'the weeks of leave a year', cap: 'the most days of leave a year', h: 'the hours worked a week' },
      assumes: ['A day of leave is worth the hours of an average working day, h ÷ d.'],
      inputs: { d: 'daysPerWeek', w: 'weeks', cap: 'capDays', h: 'hoursPerWeek' },
      results: { hours: 'entitlementHours' },
      within: 0.005,
      cases: [{ basis: 'hours', daysPerWeek: 5, hoursPerWeek: 37.5 }, { basis: 'hours', daysPerWeek: 3, hoursPerWeek: 21 }, { basis: 'hours', daysPerWeek: 4, hoursPerWeek: 30, weeks: 6, capDays: 30 }],
      covers: (args) => args.capDays > 0 && !String(args.startDate).trim() && !String(args.endDate).trim(),
    },
    {
      title: 'For irregular hours',
      when: { basis: 'irregular-hours' },
      lines: ['holiday = worked × 0.1207'],
      where: { holiday: 'the hours of paid leave earned in the pay period', worked: 'the hours worked in the pay period' },
      assumes: [
        'UK irregular-hours and part-year workers earn 12.07% of the hours they work: 5.6 weeks of leave for 46.4 weeks of work.',
        'The result is rounded to two decimal places.',
      ],
      inputs: { worked: 'hoursWorked' },
      results: { holiday: 'holidayHours' },
      within: 0.005,
      cases: [{ basis: 'irregular-hours', hoursWorked: 520 }, { basis: 'irregular-hours', hoursWorked: 86.5 }],
    },
  ],
  params: {
    basis: { type: 'enum', values: ['days', 'hours', 'irregular-hours'], default: 'days', description: 'days: from days worked a week; hours: from hours a week; irregular-hours: 12.07% of hours actually worked (the UK accrual for irregular and part-year workers since April 2024).' },
    daysPerWeek: numParam('Days worked a week.', 5),
    hoursPerWeek: optNum('Hours worked a week, for the hours basis.'),
    hoursWorked: optNum('Hours worked in the pay period, for the irregular-hours basis.'),
    weeks: numParam('Weeks of leave a year for a full year. The UK statutory minimum is 5.6 weeks.', 5.6),
    capDays: numParam('Most days a year, whatever the days worked; the UK statutory cap is 28. Use 0 for no cap.', 28),
    startDate: { type: 'string', default: '', description: 'For a part year: first day employed in the leave year, YYYY-MM-DD.' },
    endDate: { type: 'string', default: '', description: 'For a part year: last day employed in the leave year, YYYY-MM-DD.' },
    leaveYearStart: { type: 'string', default: '', description: 'First day of the leave year, YYYY-MM-DD (such as 2026-01-01), needed with startDate or endDate.' },
  },
  run({ basis, daysPerWeek, hoursPerWeek, hoursWorked, weeks, capDays, startDate, endDate, leaveYearStart }) {
    need(weeks > 0 && weeks <= 52, '"weeks" must be above 0 and at most 52');
    need(capDays >= 0, '"capDays" must be 0 or more');
    if (basis === 'irregular-hours') {
      need(hoursWorked !== undefined && hoursWorked >= 0, 'Give hoursWorked for the irregular-hours basis');
      return out({ holidayHours: roundTo(hoursWorked * 0.1207, 2), rule: 'UK irregular-hours and part-year workers: 12.07% of hours worked in each pay period (Working Time Regulations 1998, as amended from 1 April 2024).' });
    }
    need(daysPerWeek > 0 && daysPerWeek <= 7, '"daysPerWeek" must be above 0 and at most 7');
    let days = mul(fx(daysPerWeek), fx(weeks));
    let capped = false;
    if (capDays > 0 && days > fx(capDays)) { days = fx(capDays); capped = true; }
    let fraction = ONE;
    let note: string | undefined;
    if (String(startDate).trim() || String(endDate).trim()) {
      need(String(leaveYearStart).trim(), 'Give the first day of the leave year in "leaveYearStart" (YYYY-MM-DD, such as 2026-01-01) to work out a part year');
      const year = dayNumber(leaveYearStart, 'leaveYearStart');
      const next = new Date(year * 86400000);
      next.setUTCFullYear(next.getUTCFullYear() + 1);
      const yearEnd = next.getTime() / 86400000 - 1;
      const from = String(startDate).trim() ? dayNumber(startDate, 'startDate') : year;
      const to = String(endDate).trim() ? dayNumber(endDate, 'endDate') : yearEnd;
      need(from >= year && to <= yearEnd, `The start and end dates must fall inside the leave year ${isoDay(year)} to ${isoDay(yearEnd)}`);
      need(from <= to, `"startDate" (${isoDay(from)}) must not be after "endDate" (${isoDay(to)})`);
      fraction = div(fxInt(to - from + 1), fxInt(yearEnd - year + 1));
      note = `${to - from + 1} of ${yearEnd - year + 1} days of the leave year`;
    }
    const totalDays = mul(days, fraction);
    const result: Record<string, unknown> = {
      fullYearDays: round(days, 4),
      entitlementDays: round(totalDays, 2),
      capped,
      partYear: note,
    };
    if (basis === 'hours') {
      need(hoursPerWeek !== undefined && hoursPerWeek > 0, 'Give hoursPerWeek for the hours basis');
      const perDay = div(fx(hoursPerWeek), fx(daysPerWeek));
      result.entitlementHours = round(mul(totalDays, perDay), 2);
    }
    return out(result);
  },
};

const fxInt = (n: number): bigint => BigInt(n) * ONE;

// ----- pro-rata salary -----

export const proRataSalary: Engine = {
  id: 'business-pro-rata',
  formula: [
    {
      lines: ['pay = S × h ÷ F', 'monthly = pay ÷ 12', 'weekly = pay ÷ 52', 'hourly = S ÷ (F × 52)'],
      where: {
        pay: 'the pro rata salary for a year', monthly: 'the pay for a month', weekly: 'the pay for a week', hourly: 'the pay for an hour',
        S: 'the full-time salary for a year', h: 'the hours you work a week', F: 'the hours in the full-time week',
      },
      assumes: ['A year is counted as 52 weeks, and each amount is rounded to the cent.'],
      inputs: { S: 'fullTimeSalary', h: 'hoursPerWeek', F: 'fullTimeHours' },
      results: { pay: 'proRataSalary', monthly: 'monthly', weekly: 'weekly', hourly: 'hourlyRate' },
      within: 0.005,
      cases: [{ fullTimeSalary: 30000, hoursPerWeek: 22.5 }, { fullTimeSalary: 42000, hoursPerWeek: 24, fullTimeHours: 40 }],
    },
    {
      title: 'For part of a year',
      lines: ['part = S × h ÷ F × d ÷ D'],
      where: { part: 'the pay for the part of the year worked', S: 'the full-time salary for a year', h: 'the hours you work a week', F: 'the hours in the full-time week', d: 'the days employed in the year', D: 'the days in the year' },
      assumes: ['Every day of the year counts the same, weekends and holidays included.'],
      inputs: { S: 'fullTimeSalary', h: 'hoursPerWeek', F: 'fullTimeHours', d: 'daysEmployed', D: 'daysInYear' },
      results: { part: 'partYearPay' },
      within: 0.005,
      cases: [{ fullTimeSalary: 30000, hoursPerWeek: 22.5, daysEmployed: 92 }, { fullTimeSalary: 42000, hoursPerWeek: 24, fullTimeHours: 40, daysEmployed: 200, daysInYear: 366 }],
      covers: (args) => args.daysEmployed !== undefined,
    },
  ],
  params: {
    fullTimeSalary: numParam('The full-time yearly salary for the job.'),
    hoursPerWeek: numParam('Hours you work a week.'),
    fullTimeHours: numParam('Hours in the full-time week for the job.', 37.5),
    daysEmployed: optNum('For part of a year: days employed in the year.'),
    daysInYear: numParam('Days in the year, with daysEmployed.', 365),
  },
  run({ fullTimeSalary, hoursPerWeek, fullTimeHours, daysEmployed, daysInYear }) {
    const salary = cents(fullTimeSalary, 'fullTimeSalary');
    need(fullTimeHours > 0 && hoursPerWeek > 0, '"hoursPerWeek" and "fullTimeHours" must be above 0');
    need(hoursPerWeek <= fullTimeHours * 2, `"hoursPerWeek" (${hoursPerWeek}) must be at most twice the full-time week (${fullTimeHours * 2} hours); check the hours`);
    const share = div(fx(hoursPerWeek), fx(fullTimeHours));
    const yearly = toCents(mul(fromCents(salary), share));
    const result: Record<string, unknown> = {
      proRataSalary: num(yearly), fullTimeEquivalent: round(share, 4),
      monthly: num(toCents(fromCents(yearly) / 12n)), weekly: num(toCents(fromCents(yearly) / 52n)),
      hourlyRate: num(toCents(div(fromCents(salary), mul(fx(fullTimeHours), fx(52))))),
    };
    if (daysEmployed !== undefined) {
      need(daysInYear > 0 && daysEmployed >= 0 && daysEmployed <= daysInYear, `"daysEmployed" must be from 0 to the days in the year in "daysInYear" (${daysInYear})`);
      result.partYearPay = num(toCents(div(mul(fromCents(yearly), fx(daysEmployed)), fx(daysInYear))));
    }
    return out(result);
  },
};

// ----- take-home pay -----

interface TaxSystem { name: string; source: string; run: (gross: Cents) => { lines: [string, Cents][]; marginal: number; notes: string[] } }

const ukBands = (allowance: Cents, table: [number | null, number][]) => bandsOf(table).map((b) => ({ ...b, from: b.from + allowance, to: b.to === null ? null : b.to + allowance }));

/** UK personal allowance, cut by £1 for every full £2 of income over £100,000. */
function ukAllowance(gross: Cents): Cents {
  const full = 1257000n;
  if (gross <= 10000000n) return full;
  const cut = ((gross - 10000000n) / 200n) * 100n;
  return cut >= full ? 0n : full - cut;
}

function marginalOf(gross: Cents, compute: (g: Cents) => Cents): number {
  const step = 10000n;
  return Math.round(Number(compute(gross + step) - compute(gross)) / Number(step) * 10000) / 100;
}

const ukNi = bandsOf([[12570, 0], [50270, 8], [null, 2]]);

function ukSystem(name: string, table: [number | null, number][], region: string): TaxSystem {
  const taxOf = (gross: Cents) => {
    const allowance = ukAllowance(gross);
    return { allowance, tax: bandTax(gross, ukBands(allowance, table)).total };
  };
  return {
    name,
    source: `GOV.UK income tax rates and allowances for 2025 to 2026${region}, and National Insurance Class 1 employee rates for 2025 to 2026 (8% from £12,570 to £50,270, 2% above).`,
    run(gross) {
      const { allowance, tax } = taxOf(gross);
      const ni = bandTax(gross, ukNi).total;
      return {
        lines: [['Income tax', tax], ['National Insurance', ni]],
        marginal: marginalOf(gross, (g) => taxOf(g).tax + bandTax(g, ukNi).total),
        notes: [`Personal allowance: ${money(allowance)}.`, 'Worked on yearly pay for an employee with the standard tax code; pension contributions, student loans and benefits in kind are not included.'],
      };
    },
  };
}

// India, new regime, FY 2025-26: slabs on income after the 75,000 standard deduction.
const INDIA_SLABS = bandsOf([[400000, 0], [800000, 5], [1200000, 10], [1600000, 15], [2000000, 20], [2400000, 25], [null, 30]]);

function indiaTax(gross: Cents): { taxable: Cents; slab: Cents; rebate: Cents; surcharge: Cents; cess: Cents; total: Cents } {
  const taxable = gross > 7500000n ? gross - 7500000n : 0n;
  const slab = bandTax(taxable, INDIA_SLABS).total;
  // Section 87A: no tax up to 12 lakh of income, with marginal relief just above.
  let afterRebate = slab;
  if (taxable <= 120000000n) afterRebate = 0n;
  else if (slab > taxable - 120000000n) afterRebate = taxable - 120000000n;
  const rebate = slab - afterRebate;
  // Surcharge on income above 50 lakh, 1 crore and 2 crore (capped at 25% in the new regime), with marginal relief.
  let surcharge = 0n;
  const thresholds: [Cents, number, number][] = [[2000000000n, 25, 15], [1000000000n, 15, 10], [500000000n, 10, 0]];
  for (const [limit, rate, below] of thresholds) {
    if (taxable > limit) {
      surcharge = percentOf(afterRebate, rate);
      const atLimit = bandTax(limit, INDIA_SLABS).total;
      const cap = atLimit + percentOf(atLimit, below) + (taxable - limit);
      if (afterRebate + surcharge > cap) surcharge = cap - afterRebate;
      break;
    }
  }
  const cess = percentOf(afterRebate + surcharge, 4);
  return { taxable, slab, rebate, surcharge, cess, total: afterRebate + surcharge + cess };
}

const SYSTEMS: Record<string, TaxSystem> = {
  'uk-2025-26': ukSystem('UK (England, Wales and Northern Ireland), tax year 6 April 2025 to 5 April 2026', [[37700, 20], [125140, 40], [null, 45]], ''),
  'uk-scotland-2025-26': ukSystem('Scotland, tax year 6 April 2025 to 5 April 2026', [[2827, 19], [14921, 20], [31092, 21], [62430, 42], [125140, 45], [null, 48]], ' (Scottish income tax rates, Scottish Government and GOV.UK)'),
  'india-new-2025-26': {
    name: 'India, new tax regime, financial year 2025-26 (assessment year 2026-27)',
    source: 'Income Tax Department of India, new regime slabs under section 115BAC as amended by the Finance Act 2025: nil to ₹4 lakh, then 5% to ₹8 lakh, 10% to ₹12 lakh, 15% to ₹16 lakh, 20% to ₹20 lakh, 25% to ₹24 lakh, 30% above; ₹75,000 standard deduction; section 87A rebate up to ₹12 lakh of income; 4% health and education cess.',
    run(gross) {
      const t = indiaTax(gross);
      return {
        lines: [['Income tax', t.slab - t.rebate], ['Surcharge', t.surcharge], ['Health and education cess', t.cess]],
        marginal: marginalOf(gross, (g) => indiaTax(g).total),
        notes: [`Taxable income after the ₹75,000 standard deduction: ${money(t.taxable)}.${t.rebate ? ` Section 87A rebate: ${money(t.rebate)}.` : ''}`, 'For a resident salaried individual; employee provident fund and professional tax are not included, and the tax is not rounded to the nearest ₹10.'],
      };
    },
  },
};

export const takeHomePay: Engine = {
  id: 'business-take-home',
  params: {
    grossAnnual: numParam('Gross yearly pay before tax.'),
    rates: { type: 'enum', values: ['custom', ...Object.keys(SYSTEMS)], default: 'custom', description: 'Published rates for a named year (uk-2025-26, uk-scotland-2025-26, india-new-2025-26), or custom to use your own bands below.', valueLabels: { custom: 'Your own bands', 'uk-2025-26': 'UK 2025-26', 'uk-scotland-2025-26': 'Scotland 2025-26', 'india-new-2025-26': 'India 2025-26, new regime' } },
    taxBands: { type: 'text', default: '', description: 'For custom: income tax bands on yearly pay, one per line "up to, rate%", ending with "above, rate%", such as "12570, 0" / "50270, 20" / "above, 40".' },
    contributionBands: { type: 'text', default: '', description: 'For custom: social contributions (such as National Insurance) in the same form; leave empty for none.' },
    taxFreeAllowance: numParam('For custom: an amount taken off pay before the tax bands are applied.', 0),
  },
  run({ grossAnnual, rates, taxBands, contributionBands, taxFreeAllowance }) {
    const gross = cents(grossAnnual, 'grossAnnual');
    let rowsOut: [string, Cents][];
    let marginal: number;
    let notes: string[] = [];
    let named = '';
    const system = SYSTEMS[rates as string];
    if (system) {
      need(!String(taxBands).trim() && !String(contributionBands).trim(), 'taxBands and contributionBands are only for custom rates');
      const r = system.run(gross);
      rowsOut = r.lines; marginal = r.marginal; notes = r.notes;
      named = `Rates: ${system.name}. Source: ${system.source}`;
    } else {
      const tax = parseBands(taxBands, 'Tax band');
      const contributions: Band[] = String(contributionBands).trim() ? parseBands(contributionBands, 'Contribution band') : [];
      const allowance = cents(taxFreeAllowance, 'taxFreeAllowance');
      const taxOf = (g: Cents) => bandTax(g > allowance ? g - allowance : 0n, tax).total;
      const contribOf = (g: Cents) => (contributions.length ? bandTax(g, contributions).total : 0n);
      rowsOut = [['Income tax', taxOf(gross)], ...(contributions.length ? [['Contributions', contribOf(gross)] as [string, Cents]] : [])];
      marginal = marginalOf(gross, (g) => taxOf(g) + contribOf(g));
      named = 'Rates: your own bands.';
    }
    const deductions = rowsOut.reduce((sum, [, amount]) => sum + amount, 0n);
    const net = gross - deductions;
    const result = out({
      grossAnnual: num(gross), ...Object.fromEntries(rowsOut.map(([label, amount]) => [label.replace(/ (\w)/g, (_, c: string) => c.toUpperCase()).replace(/^\w/, (c) => c.toLowerCase()), num(amount)])),
      totalDeductions: num(deductions), netAnnual: num(net), netMonthly: num(toCents(fromCents(net) / 12n)), netWeekly: num(toCents(fromCents(net) / 52n)),
      effectiveRatePercent: gross > 0n ? roundTo(Number(deductions * 10000n / gross) / 100, 2) : 0, marginalRatePercent: marginal,
    });
    const d = result.data as Record<string, number>;
    // Readable lines; a label keeps its capital only when it is a name (National Insurance).
    const said = (label: string) => (/^[A-Z]\w* [A-Z]/.test(label) ? label : label[0]!.toLowerCase() + label.slice(1));
    const text = [
      `gross annual: ${money(gross)}`, ...rowsOut.map(([label, amount]) => `${said(label)}: ${money(amount)}`),
      `total deductions: ${money(deductions)}`, `net annual: ${money(net)}`, `net monthly: ${money(cents(d.netMonthly!, 'netMonthly'))}`, `net weekly: ${money(cents(d.netWeekly!, 'netWeekly'))}`,
      `effective rate: ${d.effectiveRatePercent}%`, `marginal rate: ${d.marginalRatePercent}%`, '', ...notes, named, ESTIMATE,
    ].join('\n');
    return { text, data: { ...d, rates: system ? system.name : 'your own bands' } };
  },
};

// ----- mileage -----

const MILEAGE: Record<string, { name: string; source: string; unit: 'mile'; year?: number; rate: (vehicle: string) => [number, number | null] }> = {
  'uk-hmrc': {
    name: 'HMRC approved mileage allowance payments (unchanged since tax year 2011-12; last checked for 2025-26)',
    source: 'GOV.UK, Travel: mileage and fuel rates and allowances: cars and vans 45p a mile for the first 10,000 business miles in the tax year, then 25p; motorcycles 24p; bicycles 20p.',
    unit: 'mile',
    rate: (vehicle) => (vehicle === 'motorcycle' ? [24, null] : vehicle === 'bicycle' ? [20, null] : [45, 25]),
  },
  'us-irs-2026': { name: 'IRS standard mileage rate for business use, 2026', source: 'IRS notice IR-2025-128 (Notice 2026-10): 72.5 cents a mile for business use of a car, van, pickup or panel truck in 2026.', unit: 'mile', year: 2026, rate: () => [72.5, null] },
  'us-irs-2025': { name: 'IRS standard mileage rate for business use, 2025', source: 'IRS notice IR-2024-312: 70 cents a mile for business use of a car, van, pickup or panel truck in 2025.', unit: 'mile', year: 2025, rate: () => [70, null] },
  'us-irs-2024': { name: 'IRS standard mileage rate for business use, 2024', source: 'IRS notice IR-2023-239: 67 cents a mile for business use in 2024.', unit: 'mile', year: 2024, rate: () => [67, null] },
};

/** The UK tax year (6 April to 5 April) a day falls in, named by its first year: 2026-04-06 is in 2026. */
function ukTaxYear(day: number): number {
  const [y, m, d] = isoDay(day).split('-').map(Number) as [number, number, number];
  return m > 4 || (m === 4 && d >= 6) ? y : y - 1;
}
const taxYearName = (start: number) => `${start}-${String((start + 1) % 100).padStart(2, '0')}`;

export const mileageLog: Engine = {
  id: 'business-mileage',
  formula: [
    {
      title: 'UK, by car or van',
      when: { scheme: 'uk-hmrc', vehicle: 'car' },
      lines: ['claim = 0.45 × low + 0.25 × (D − low)', 'low = min(D, max(0, 10000 − B))'],
      where: {
        claim: 'the amount to claim, in pounds', low: 'the miles that fall within the first 10,000 of the tax year', D: 'the business miles in the log',
        B: 'the business miles claimed earlier in the tax year',
      },
      assumes: [
        'HMRC allows 45p a mile for the first 10,000 business miles in a tax year and 25p a mile after that.',
        'Trips dated in two tax years are worked out a year at a time, each with its own 10,000 miles.',
        'A motorcycle gets 24p and a bicycle 20p for every mile.',
      ],
      inputs: { D: 'data:totalDistance', B: 'milesBefore' },
      results: { claim: 'claim' },
      within: 0.005,
      cases: [{ trips: '300', milesBefore: 9800 }, { trips: 'Client visit, 86\nSite survey, 142' }, { trips: '2026-04-14, Client visit Leeds, 86\n2026-05-02, Site survey, 10164' }, { trips: 'Depot, 64.5\nDepot, 64.5', milesBefore: 11200 }],
    },
    {
      title: 'United States, 2026',
      when: { scheme: 'us-irs-2026' },
      lines: ['claim = D × 0.725'],
      where: { claim: 'the amount to claim, in dollars', D: 'the business miles in the log' },
      assumes: ['The IRS standard mileage rate for business use is 72.5 cents a mile in 2026; it was 70 cents in 2025 and 67 cents in 2024.'],
      inputs: { D: 'data:totalDistance' },
      results: { claim: 'claim' },
      within: 0.005,
      cases: [{ trips: 'Visit, 120\nVisit, 80', scheme: 'us-irs-2026' }, { trips: '412', scheme: 'us-irs-2026' }, { trips: 'Airport, 38\nClient, 16\nClient, 16', scheme: 'us-irs-2026' }, { trips: '1250', scheme: 'us-irs-2026' }],
    },
    {
      title: 'At your own rate',
      when: { scheme: 'custom' },
      lines: ['claim = D × r'],
      where: { claim: 'the amount to claim', D: 'the distance in the log', r: 'the amount for one mile or kilometre' },
      inputs: { D: 'data:totalDistance', r: 'ratePerUnit' },
      results: { claim: 'claim' },
      within: 0.005,
      cases: [{ trips: 'Visit, 120\nVisit, 80', scheme: 'custom', ratePerUnit: 0.3 }, { trips: '412', scheme: 'custom', ratePerUnit: 0.52 }],
    },
  ],
  params: {
    trips: { type: 'text', required: true, description: 'One business trip per line: "date, purpose, distance", such as "2026-04-14, Client visit Leeds, 86". Only the last number is required; dates are written YYYY-MM-DD, and for uk-hmrc each trip counts in its own tax year (6 April to 5 April).' },
    scheme: { type: 'enum', values: ['uk-hmrc', 'us-irs-2026', 'us-irs-2025', 'us-irs-2024', 'custom'], default: 'uk-hmrc', description: 'Rates: uk-hmrc (45p then 25p after 10,000 miles in each tax year), us-irs-2026 (72.5 cents), us-irs-2025 (70 cents), us-irs-2024 (67 cents), or custom.' },
    vehicle: { type: 'enum', values: ['car', 'motorcycle', 'bicycle'], default: 'car', description: 'For uk-hmrc: the vehicle.' },
    milesBefore: numParam('For uk-hmrc: business miles already claimed in the tax year of the earliest trip, which count towards its 10,000.', 0),
    ratePerUnit: optNum('For custom: amount per mile or kilometre.'),
  },
  run({ trips, scheme, vehicle, milesBefore, ratePerUnit }) {
    const list = lines(trips).map(({ line, at }) => {
      const parts = fields(line);
      const distance = amountText(parts.at(-1)!, `Trip line ${at} distance`);
      need(distance >= 0, `Trip line ${at}: the distance must be 0 or more`);
      // A first part that looks like a date is the date, and must be a real one written YYYY-MM-DD.
      const first = parts.length >= 2 ? parts[0]! : '';
      const dated = /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}$/.test(first);
      need(!dated || /^\d{4}-\d{2}-\d{2}$/.test(first), `Trip line ${at}: write the date "${first}" as YYYY-MM-DD, such as 2026-04-14`);
      const day = dated ? dayNumber(first, `Trip line ${at} date`) : undefined;
      // Everything between the date and the distance is the purpose, commas and all.
      const purpose = parts.length >= 3 ? parts.slice(1, -1).join(', ') : parts.length === 2 && !dated ? parts[0]! : '';
      return { at, date: parts.length >= 3 || dated ? first : '', day, purpose, distance };
    });
    need(list.length > 0, 'List at least one trip, such as "2026-04-14, Client visit, 86"');
    const total = list.reduce((sum, t) => sum + fx(t.distance), 0n);
    let claim = 0n;
    let note: string;
    const extra: string[] = [];
    let byYear: { taxYear: string; distance: number; claim: number }[] | undefined;
    if (scheme === 'custom') {
      need(ratePerUnit !== undefined && ratePerUnit >= 0, 'Give ratePerUnit for a custom rate');
      claim = toCents(mul(total, fx(ratePerUnit)));
      note = `Rate: ${ratePerUnit} per unit (your own).`;
    } else if (scheme === 'uk-hmrc') {
      const s = MILEAGE['uk-hmrc']!;
      const [first, after] = s.rate(vehicle as string);
      need(milesBefore >= 0, '"milesBefore" must be 0 or more');
      // Each tax year has its own 10,000 miles at the higher rate; undated trips join the one tax year of the dated ones.
      const years = [...new Set(list.flatMap((t) => (t.day === undefined ? [] : [ukTaxYear(t.day)])))].sort((a, b) => a - b);
      const undated = list.find((t) => t.day === undefined);
      need(years.length <= 1 || !undated, `Trip line ${undated?.at} has no date, but the trips span tax years ${years.map(taxYearName).join(' and ')}; date every trip so each counts in its own tax year`);
      const groups = years.length ? years : [undefined];
      const yearRows: string[][] = [];
      byYear = groups.map((year, index) => {
        const miles = list.filter((t) => years.length <= 1 || ukTaxYear(t.day!) === year).reduce((sum, t) => sum + fx(t.distance), 0n);
        let part: bigint;
        if (after === null) part = toCents(mul(miles, fx(first)) / 100n);
        else {
          const room = fx(Math.max(0, 10000 - (index === 0 ? milesBefore : 0)));
          const low = miles < room ? miles : room;
          part = toCents((mul(low, fx(first)) + mul(miles - low, fx(after))) / 100n);
        }
        claim += part;
        yearRows.push([year === undefined ? '' : taxYearName(year), clean(round(miles, 3)).toString(), money(part)]);
        return { taxYear: year === undefined ? '' : taxYearName(year), distance: clean(round(miles, 3)), claim: num(part) };
      });
      const named = years.map(taxYearName);
      note = `Rates: ${s.name}${named.length ? `, for trips in tax year${named.length > 1 ? 's' : ''} ${named.join(' and ')}` : ''}. Source: ${s.source}`;
      if (byYear.length > 1) extra.push(table(['tax year', 'distance', 'claim'], yearRows), '');
    } else {
      const s = MILEAGE[scheme as string]!;
      claim = toCents(mul(total, fx(s.rate('car')[0])) / 100n);
      note = `Rates: ${s.name}. Source: ${s.source}`;
      // The IRS sets a new rate each year: say so when trips are dated in another year.
      const other = [...new Set(list.flatMap((t) => (t.day === undefined ? [] : [Number(isoDay(t.day).slice(0, 4))])))].filter((y) => y !== s.year).sort();
      const known = other.filter((y) => MILEAGE[`us-irs-${y}`]).map((y) => `us-irs-${y}`);
      if (other.length) note += ` Some trips are dated in ${other.join(' and ')}, not ${s.year}: the IRS sets a new rate each year, so price those trips separately${known.length ? ` with ${known.join(' or ')}` : ''}${known.length < other.length ? `${known.length ? ', or' : ''} with custom and that year's published rate` : ''}.`;
    }
    const totalDistance = round(total, 3);
    const body = list.map((t) => [t.date, t.purpose, clean(t.distance).toString()]);
    return {
      text: [`total distance: ${clean(totalDistance)}`, `trips: ${list.length}`, `claim: ${money(claim)}`, '', table(['date', 'purpose', 'distance'], body), '', ...extra, note, 'Keep the log as a record of each journey; tax-free amounts depend on the rules where you work.'].join('\n'),
      data: { totalDistance: clean(totalDistance), trips: list.length, claim: num(claim), ...(byYear && byYear[0]!.taxYear ? { taxYears: byYear } : {}) },
    };
  },
};

// ----- late payment interest -----

export const lateFee: Engine = {
  id: 'business-late-interest',
  formula: [
    {
      title: 'At your own rate',
      when: { rule: 'simple' },
      lines: ['I = A × R ÷ 100 × d ÷ B', 'total = A + I', 'daily = A × R ÷ 100 ÷ B'],
      where: {
        I: 'the interest owed', total: 'the amount to claim', daily: 'the interest for one day', A: 'the unpaid amount', R: 'the interest rate in percent a year',
        d: 'the days from the due date to the day it was paid', B: 'the days counted in a year',
      },
      assumes: ['The interest is simple: it is charged on the unpaid amount only, never on earlier interest.'],
      inputs: { A: 'amount', R: 'annualRatePercent', d: 'data:daysLate', B: 'dayBasis' },
      results: { I: 'interest', total: 'totalClaim', daily: 'dailyInterest' },
      within: { I: 0.005, total: 0.005, daily: 0.00005 },
      cases: [{ amount: 1200, dueDate: '2026-01-15', paidDate: '2026-03-01', annualRatePercent: 18 }, { amount: 8460, dueDate: '2026-02-01', paidDate: '2026-02-20', annualRatePercent: 9.5, dayBasis: 360 }],
    },
    {
      title: 'UK statutory interest',
      when: { rule: 'uk-statutory' },
      lines: ['total = A + I + F', 'I = A × (b + 8) ÷ 100 × d ÷ B'],
      where: {
        total: 'the amount to claim', I: 'the interest owed', A: 'the unpaid amount', F: 'the fixed sum: £40 under £1,000, £70 under £10,000, £100 from there',
        b: 'the Bank of England base rate in percent', d: 'the days from the due date to the day it was paid', B: 'the days counted in a year',
      },
      assumes: [
        'Statutory interest is 8% a year over the base rate, and applies to debts between businesses.',
        'Paid on the due date, nothing is owed on top.',
      ],
      inputs: { A: 'amount', F: 'data:compensation', b: 'referenceRatePercent', d: 'data:daysLate', B: 'dayBasis' },
      results: { total: 'totalClaim', I: 'interest' },
      within: 0.005,
      cases: [
        { amount: 5000, dueDate: '2026-03-01', paidDate: '2026-05-30', rule: 'uk-statutory', referenceRatePercent: 4 },
        { amount: 640, dueDate: '2026-01-10', paidDate: '2026-02-24', rule: 'uk-statutory', referenceRatePercent: 3.75 },
      ],
    },
    {
      title: 'EU Late Payment Directive',
      when: { rule: 'eu-directive' },
      lines: ['total = A + I + 40', 'I = A × (b + 8) ÷ 100 × d ÷ B'],
      where: {
        total: 'the amount to claim, in euros', I: 'the interest owed', A: 'the unpaid amount', b: 'the European Central Bank’s main refinancing rate in percent',
        d: 'the days from the due date to the day it was paid', B: 'the days counted in a year',
      },
      assumes: [
        'The interest is 8% a year over the reference rate, and €40 is the fixed sum for recovery costs.',
        'Paid on the due date, nothing is owed on top.',
      ],
      inputs: { A: 'amount', b: 'referenceRatePercent', d: 'data:daysLate', B: 'dayBasis' },
      results: { total: 'totalClaim', I: 'interest' },
      within: 0.005,
      cases: [
        { amount: 5000, dueDate: '2026-03-01', paidDate: '2026-05-30', rule: 'eu-directive', referenceRatePercent: 2.15 },
        { amount: 12800, dueDate: '2026-06-01', paidDate: '2026-06-22', rule: 'eu-directive', referenceRatePercent: 2 },
      ],
    },
  ],
  params: {
    amount: numParam('The unpaid amount of the invoice.'),
    dueDate: { type: 'string', required: true, description: 'Date payment was due, YYYY-MM-DD.' },
    paidDate: { type: 'string', required: true, description: 'Date paid, or the date to work the interest up to, YYYY-MM-DD.' },
    rule: { type: 'enum', values: ['simple', 'uk-statutory', 'eu-directive'], default: 'simple', description: 'simple: your own yearly rate; uk-statutory: 8% over the Bank of England base rate plus a fixed £40, £70 or £100 (Late Payment of Commercial Debts (Interest) Act 1998); eu-directive: 8% over the ECB reference rate plus €40 (Directive 2011/7/EU).' },
    annualRatePercent: optNum('For simple: the yearly interest rate in percent.'),
    referenceRatePercent: optNum('For uk-statutory or eu-directive: the Bank of England base rate (or ECB rate) in force on 31 December or 30 June just before the payment became late.'),
    dayBasis: numParam('Days in a year for daily interest.', 365),
  },
  run({ amount, dueDate, paidDate, rule, annualRatePercent, referenceRatePercent, dayBasis }) {
    const debt = cents(amount, 'amount');
    need(debt > 0n, '"amount" must be greater than 0');
    need(dayBasis === 360 || dayBasis === 365 || dayBasis === 366, '"dayBasis" must be 360, 365 or 366');
    const days = dayNumber(paidDate, 'paidDate') - dayNumber(dueDate, 'dueDate');
    need(days >= 0, 'paidDate must be on or after dueDate');
    let rate: number;
    let compensation = 0n;
    let note = '';
    if (rule === 'simple') {
      need(annualRatePercent !== undefined && annualRatePercent >= 0, 'Give annualRatePercent for simple interest');
      rate = annualRatePercent;
    } else {
      need(referenceRatePercent !== undefined && referenceRatePercent >= -1 && referenceRatePercent <= 25, `Give referenceRatePercent: the ${rule === 'uk-statutory' ? 'Bank of England base rate' : 'ECB main refinancing rate'} on the reference date`);
      rate = clean(referenceRatePercent + 8);
      // The fixed sum is due only once the debt is late: nothing is owed on the due date itself.
      if (days === 0) note = 'Paid on the due date: the payment is not late, so no interest or fixed sum is due.';
      else if (rule === 'uk-statutory') {
        compensation = debt < 100000n ? 4000n : debt < 1000000n ? 7000n : 10000n;
        note = 'UK statutory interest applies between businesses; the fixed sum is £40 under £1,000, £70 from £1,000 to £9,999.99 and £100 from £10,000.';
      } else {
        compensation = 4000n;
        note = 'Under the EU Late Payment Directive the creditor may also claim reasonable recovery costs above the €40.';
      }
    }
    const daily = div(mul(fromCents(debt), fx(rate) / 100n), fx(dayBasis));
    const interest = toCents(daily * BigInt(days));
    const total = debt + interest + compensation;
    const record = { daysLate: days, annualRatePercent: rate, dailyInterest: round(daily, 4) };
    const result = out({ ...record, interest: num(interest), compensation: compensation ? num(compensation) : undefined, totalClaim: num(total) });
    // The text shows the amounts exactly from the cents; a double cannot hold a total above about 9e13 to the cent.
    const shown = out({ ...record, interest: centsText(interest), compensation: compensation ? centsText(compensation) : undefined, totalClaim: centsText(total) });
    return { text: [shown.text, '', `Simple interest: amount × ${rate}% × ${days} / ${dayBasis} days.`, note].filter(Boolean).join('\n'), data: result.data };
  },
};
