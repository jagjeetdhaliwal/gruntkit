import type { Engine, ToolResult } from '../../registry.ts';
import { clean, integer, money, need, nonNegative, num, optNum, out, positive, roundTo } from './util.ts';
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
  params: { principal: num('Starting amount.'), annualRatePercent: num('Annual interest rate in percent.'), years: num('Time in years.') },
  run({ principal, annualRatePercent, years }) {
    nonNegative('years', years);
    const interest = (principal * annualRatePercent * years) / 100;
    return moneyText({ interest: money(interest), total: money(principal + interest) }, ['interest', 'total']);
  },
};

export const cagr: Engine = {
  id: 'calc-cagr',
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
    const monthly = shortfall <= 0 ? 0 : i === 0 ? shortfall / months : (shortfall * i) / (growth - 1);
    return out({
      monthlyContribution: money(monthly), totalContributions: money(monthly * months),
      interestEarned: money(Math.max(goal, currentSavings * growth) - currentSavings - monthly * months),
      alreadyOnTrack: shortfall <= 0,
    });
  },
};

export const inflation: Engine = {
  id: 'calc-inflation',
  params: { amount: num('Amount of money today.'), annualRatePercent: num('Assumed constant annual inflation rate in percent.'), years: num('Number of years.') },
  run({ amount, annualRatePercent, years }) {
    need(annualRatePercent > -100, '"annualRatePercent" must be greater than -100');
    nonNegative('years', years);
    const factor = Math.pow(1 + annualRatePercent / 100, years);
    return out({ futureCost: money(amount * factor), purchasingPower: money(amount / factor), cumulativeInflationPercent: clean((factor - 1) * 100) });
  },
};

export const discount: Engine = {
  id: 'calc-discount',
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
  params: { bill: num('Bill amount before the tip.'), tipPercent: num('Tip in percent.', 15), people: num('Number of people sharing the total.', 1) },
  run({ bill, tipPercent, people }) {
    nonNegative('bill', bill);
    nonNegative('tipPercent', tipPercent);
    need(Number.isInteger(people) && people >= 1 && people <= 10000, '"people" must be a whole number from 1 to 10000');
    const tipAmount = money((bill * tipPercent) / 100);
    const total = money(bill + tipAmount);
    // Split in whole cents so the shares add up to the total exactly.
    const cents = Math.round(total * 100);
    need(Number.isSafeInteger(cents), '"bill" is too large');
    const low = Math.floor(cents / people);
    const extra = cents - low * people;
    const shares = extra === 0
      ? [{ people, amount: low / 100 }]
      : [{ people: extra, amount: (low + 1) / 100 }, { people: people - extra, amount: low / 100 }];
    return out({ tip: tipAmount, total, perPerson: shares.length === 1 ? shares[0]!.amount : undefined, shares: people > 1 ? shares : undefined });
  },
};

// Business formulas.

/**
 * A result whose text shows figures rounded for reading (money to the cent, percentages and ratios to
 * 2 decimals), while the data keeps them to 12 significant digits for agents and checks.
 */
function rounded(record: Record<string, unknown>, places: Record<string, number>): ToolResult {
  const result = out(record);
  const shown = Object.fromEntries(Object.entries(record).map(([key, value]) =>
    [key, typeof value === 'number' && places[key] !== undefined ? roundTo(value, places[key]) : value]));
  return { ...result, text: out(shown).text };
}

/** Refuse more hours in a week, or weeks in a year, than there are. */
function realWeek(hoursName: string, hours: number, weeksName: string, weeks: number): void {
  need(hours <= 168, `"${hoursName}" must be at most 168, the hours in a week`);
  need(weeks <= 52.18, `"${weeksName}" must be at most 52.18, the weeks in a year`);
}

export const breakEven: Engine = {
  id: 'calc-break-even',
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

export const conversionRate = rate('calc-conversion-rate', 'conversions', 'visitors', 'Number of conversions; at most the number of visitors.', 'Number of visitors or sessions.', 'conversionRatePercent', 100, true);
export const cpc = rate('calc-cpc', 'cost', 'clicks', 'Total ad spend.', 'Number of clicks.', 'cpc', 1);
export const cpm = rate('calc-cpm', 'cost', 'impressions', 'Total ad spend.', 'Number of impressions.', 'cpm', 1000);
export const ctr = rate('calc-ctr', 'clicks', 'impressions', 'Number of clicks; at most the number of impressions.', 'Number of impressions.', 'ctrPercent', 100, true);

export const roas: Engine = {
  id: 'calc-roas',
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
  params: { unitsSold: num('Number of units sold.'), pricePerUnit: num('Selling price per unit; 0 or more.') },
  run({ unitsSold, pricePerUnit }) {
    nonNegative('unitsSold', unitsSold);
    nonNegative('pricePerUnit', pricePerUnit);
    return rounded({ revenue: exact(mul(exactIn(unitsSold, unitsSold * pricePerUnit), fx(pricePerUnit))) }, { revenue: 2 });
  },
};

export const markup: Engine = {
  id: 'calc-markup',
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
