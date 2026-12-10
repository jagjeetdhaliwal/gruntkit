import type { Engine } from '../../registry.ts';
import { clean, integer, money, need, nonNegative, num, optNum, out, positive } from './util.ts';

/** Level payment that repays `principal` over `periods` at periodic rate `i`. */
function payment(principal: number, i: number, periods: number): number {
  if (i === 0) return principal / periods;
  const growth = Math.pow(1 + i, periods);
  return (principal * i * growth) / (growth - 1);
}

function amortised(principal: number, annualRatePercent: number, months: number) {
  const monthly = payment(principal, annualRatePercent / 1200, months);
  const total = monthly * months;
  return { monthlyPayment: money(monthly), totalPaid: money(total), totalInterest: money(total - principal) };
}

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
    return out({ ...amortised(principal, annualRatePercent, months), principal, months });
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
    const principal = homePrice - downPayment;
    return out({
      ...amortised(principal, annualRatePercent, months),
      loanAmount: money(principal), downPaymentPercent: clean((downPayment / homePrice) * 100), months,
    });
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
    const growth = Math.pow(1 + i, periods);
    const fromContributions = i === 0 ? contribution * periods : (contribution * (growth - 1)) / i;
    const finalAmount = principal * growth + fromContributions;
    const totalContributions = contribution * periods;
    return out({
      finalAmount: money(finalAmount), interestEarned: money(finalAmount - principal - totalContributions),
      totalContributions: money(totalContributions), effectiveAnnualRatePercent: clean((Math.pow(1 + i, compoundsPerYear) - 1) * 100),
    });
  },
};

export const simpleInterest: Engine = {
  id: 'calc-simple-interest',
  params: { principal: num('Starting amount.'), annualRatePercent: num('Annual interest rate in percent.'), years: num('Time in years.') },
  run({ principal, annualRatePercent, years }) {
    nonNegative('years', years);
    const interest = (principal * annualRatePercent * years) / 100;
    return out({ interest: money(interest), total: money(principal + interest) });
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
    return out({ futureValue: money(futureValue), totalInvested: money(invested), estimatedReturns: money(futureValue - invested), months });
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
    const saved = money((price * discountPercent) / 100);
    return out({ finalPrice: money(price - saved), saved });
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
    const net = amountIncludesTax ? amount / (1 + ratePercent / 100) : amount;
    const gross = amountIncludesTax ? amount : amount * (1 + ratePercent / 100);
    return out({ net: money(net), tax: money(gross - net), gross: money(gross) });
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

export const breakEven: Engine = {
  id: 'calc-break-even',
  params: { fixedCosts: num('Total fixed costs for the period.'), pricePerUnit: num('Selling price per unit.'), variableCostPerUnit: num('Variable cost per unit.') },
  run({ fixedCosts, pricePerUnit, variableCostPerUnit }) {
    nonNegative('fixedCosts', fixedCosts);
    nonNegative('variableCostPerUnit', variableCostPerUnit);
    need(pricePerUnit > variableCostPerUnit, '"pricePerUnit" must be greater than "variableCostPerUnit", otherwise no volume breaks even');
    const margin = pricePerUnit - variableCostPerUnit;
    const units = clean(fixedCosts / margin);
    return out({
      breakEvenUnits: units, wholeUnits: Math.ceil(units), breakEvenRevenue: clean(units * pricePerUnit),
      contributionMargin: clean(margin), contributionMarginPercent: clean((margin / pricePerUnit) * 100),
    });
  },
};

export const commission: Engine = {
  id: 'calc-commission',
  params: { sales: num('Sales amount the commission is paid on.'), ratePercent: num('Commission rate in percent.') },
  run({ sales, ratePercent }) {
    const amount = (sales * ratePercent) / 100;
    return out({ commission: money(amount), salesAfterCommission: money(sales - amount) });
  },
};

const rate = (id: string, top: string, bottom: string, topHelp: string, bottomHelp: string, key: string, scale: number): Engine => ({
  id,
  params: { [top]: num(topHelp), [bottom]: num(bottomHelp) },
  run(args) {
    nonNegative(top, args[top]);
    positive(bottom, args[bottom]);
    return out({ [key]: clean((args[top] / args[bottom]) * scale) });
  },
});

export const conversionRate = rate('calc-conversion-rate', 'conversions', 'visitors', 'Number of conversions.', 'Number of visitors or sessions.', 'conversionRatePercent', 100);
export const cpc = rate('calc-cpc', 'cost', 'clicks', 'Total ad spend.', 'Number of clicks.', 'cpc', 1);
export const cpm = rate('calc-cpm', 'cost', 'impressions', 'Total ad spend.', 'Number of impressions.', 'cpm', 1000);
export const ctr = rate('calc-ctr', 'clicks', 'impressions', 'Number of clicks.', 'Number of impressions.', 'ctrPercent', 100);

export const roas: Engine = {
  id: 'calc-roas',
  params: { revenue: num('Revenue attributed to the ads.'), adSpend: num('Amount spent on the ads.') },
  run({ revenue, adSpend }) {
    positive('adSpend', adSpend);
    const value = clean(revenue / adSpend);
    return out({ roas: value, roasPercent: clean((revenue / adSpend) * 100), ratio: `${value}:1` });
  },
};

export const roi: Engine = {
  id: 'calc-roi',
  params: {
    invested: num('Amount invested (the cost).'),
    returned: num('Final value received back, including the original amount.'),
    years: optNum('Holding period in years; when given, the annualised ROI is also returned.'),
  },
  run({ invested, returned, years }) {
    positive('invested', invested);
    const result: Record<string, unknown> = { roiPercent: clean(((returned - invested) / invested) * 100), netProfit: clean(returned - invested) };
    if (years !== undefined) {
      positive('years', years);
      nonNegative('returned', returned);
      result.annualisedRoiPercent = clean((Math.pow(returned / invested, 1 / years) - 1) * 100);
    }
    return out(result);
  },
};

export const revenue: Engine = {
  id: 'calc-revenue',
  params: { unitsSold: num('Number of units sold.'), pricePerUnit: num('Selling price per unit.') },
  run({ unitsSold, pricePerUnit }) {
    nonNegative('unitsSold', unitsSold);
    return out({ revenue: clean(unitsSold * pricePerUnit) });
  },
};

export const markup: Engine = {
  id: 'calc-markup',
  params: {
    cost: num('Cost of the item; must be greater than 0.'),
    markupPercent: optNum('Markup on cost in percent. Give this or sellingPrice.'),
    sellingPrice: optNum('Selling price. Give this or markupPercent.'),
  },
  run({ cost, markupPercent, sellingPrice }) {
    positive('cost', cost);
    need((markupPercent === undefined) !== (sellingPrice === undefined), 'Give exactly one of "markupPercent" or "sellingPrice"');
    const price = sellingPrice ?? cost * (1 + markupPercent / 100);
    const profit = price - cost;
    return out({
      sellingPrice: clean(price), profit: clean(profit), markupPercent: clean((profit / cost) * 100),
      marginPercent: price !== 0 ? clean((profit / price) * 100) : undefined,
    });
  },
};

export const profitMargin: Engine = {
  id: 'calc-profit-margin',
  params: { cost: num('Total cost.'), revenue: num('Revenue (selling price); must be greater than 0.') },
  run({ cost, revenue: income }) {
    nonNegative('cost', cost);
    positive('revenue', income);
    const profit = income - cost;
    return out({
      profit: clean(profit), marginPercent: clean((profit / income) * 100),
      markupPercent: cost > 0 ? clean((profit / cost) * 100) : undefined,
    });
  },
};

const PERIODS = ['hourly', 'daily', 'weekly', 'monthly', 'annual'] as const;

export const salary: Engine = {
  id: 'calc-salary',
  params: {
    amount: num('The pay amount.'),
    period: { type: 'enum', values: PERIODS, required: true, description: 'The period that amount is paid for.' },
    hoursPerWeek: num('Hours worked per week.', 40),
    weeksPerYear: num('Paid weeks per year.', 52),
    daysPerWeek: num('Days worked per week.', 5),
  },
  run({ amount, period, hoursPerWeek, weeksPerYear, daysPerWeek }) {
    positive('hoursPerWeek', hoursPerWeek);
    positive('weeksPerYear', weeksPerYear);
    positive('daysPerWeek', daysPerWeek);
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
    billableHoursPerWeek: num('Hours per week you can bill to clients.'),
    weeksPerYear: num('Weeks worked per year.', 48),
  },
  run({ targetIncome, annualExpenses, billableHoursPerWeek, weeksPerYear }) {
    nonNegative('targetIncome', targetIncome);
    nonNegative('annualExpenses', annualExpenses);
    positive('billableHoursPerWeek', billableHoursPerWeek);
    positive('weeksPerYear', weeksPerYear);
    const hours = billableHoursPerWeek * weeksPerYear;
    const required = targetIncome + annualExpenses;
    return out({ hourlyRate: money(required / hours), dayRate8h: money((required / hours) * 8), billableHoursPerYear: clean(hours), requiredRevenue: money(required) });
  },
};
