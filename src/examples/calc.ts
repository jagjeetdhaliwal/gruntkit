import type { Examples } from './types.ts';

// Expected values were computed independently with Python 3 (math, fractions,
// datetime, decimal ROUND_HALF_UP for money, '%.12g' to match the tools'
// 12-significant-digit output) or worked by hand.

const PY = 'Python 3';
const HAND = 'worked by hand';

export const calcExamples: Examples = {
  // Expressions and arithmetic
  'scientific-calculator': [
    { args: { input: '2 * (3 + 4)^2 - sqrt(16)' }, expect: { text: '94' }, source: HAND },
    { title: 'degrees', args: { input: 'sin(30) + log(100)', angle: 'deg' }, expect: { text: '2.5' }, source: HAND },
    { title: 'division by zero is an error', args: { input: '1 / 0' }, expect: { error: 'Division by zero' } },
    { title: '% is not an operator', args: { input: '5 % 2' }, expect: { error: 'mod(a, b)' } },
  ],
  'percentage-calculator': [
    { title: '15% of 80', args: { operation: 'percent-of', x: 15, y: 80 }, expect: { text: 'result: 12', data: { result: 12 } }, source: HAND },
    { title: '18 is what percent of 240', args: { operation: 'what-percent', x: 18, y: 240 }, expect: { data: { percent: 7.5 } }, source: HAND },
    { title: '200 increased by 15%', args: { operation: 'increase', x: 15, y: 200 }, expect: { data: { result: 230, change: 30 } }, source: HAND },
  ],
  'percentage-change': [
    { args: { from: 50, to: 65 }, expect: { data: { percentChange: 30, difference: 15, direction: 'increase' } }, source: HAND },
    { title: 'from a negative value', args: { from: -50, to: -75 }, expect: { data: { percentChange: -50, direction: 'decrease' } }, source: HAND },
    { title: 'from zero is an error', args: { from: 0, to: 5 }, expect: { error: '"from" must not be 0' } },
  ],
  'ratio-calculator': [
    { args: { input: '1920:1080' }, expect: { data: { simplified: '16:9', parts: [16, 9], decimal: 1.77777777778 } }, source: 'Python fractions' },
    { title: 'decimals and three terms', args: { input: '1.5:4.5:6' }, expect: { data: { simplified: '1:3:4' } }, source: HAND },
  ],
  'proportion-calculator': [{ title: '4:6 = 10:x', args: { a: 4, b: 6, c: 10 }, expect: { data: { x: 15, proportion: '4:6 = 10:15' } }, source: HAND }],
  'average-calculator': [{
    args: { input: '3, 7, 7, 2, 9, 1' },
    expect: { data: { count: 6, sum: 29, mean: 4.83333333333, median: 5, mode: [7], min: 1, max: 9, range: 8 } },
    source: PY,
  }],
  'weighted-average': [
    { args: { input: '90, 0.3\n80, 0.7' }, expect: { data: { weightedAverage: 83, totalWeight: 1, weightedSum: 83, count: 2 } }, source: HAND },
    { title: 'each line needs a value and a weight', args: { input: '90' }, expect: { error: 'exactly two numbers' } },
  ],
  'exponent-calculator': [
    { title: '2^64 exactly', args: { base: 2, exponent: 64 }, expect: { data: { result: '18446744073709551616', exact: true } }, source: PY },
    { title: 'cube root', args: { base: 15625, exponent: 3, operation: 'root' }, expect: { data: { result: 25, exact: true } }, source: HAND },
    { title: '2^-3 exactly', args: { base: 2, exponent: -3 }, expect: { data: { result: 0.125, exact: true } }, source: HAND },
    { title: 'fractional power', args: { base: 2, exponent: 0.5 }, expect: { data: { result: 1.41421356237, exact: false } }, source: PY },
    { title: 'even root of a negative number', args: { base: -8, exponent: 2, operation: 'root' }, expect: { error: 'odd whole degree' } },
  ],
  'factorial-calculator': [
    { args: { n: 20 }, expect: { text: '20! has 19 digits\n2432902008176640000', data: { digits: 19 } }, source: 'Python math.factorial' },
    { title: '100! has 158 digits', args: { n: 100 }, expect: { data: { digits: 158 }, matches: '^100! has 158 digits\\n93326215443944152681\\d+0{24}$' }, source: 'Python math.factorial' },
    { title: 'only whole numbers', args: { n: 2.5 }, expect: { error: 'whole number' } },
  ],
  'fraction-calculator': [
    { title: '1/2 + 1/3', args: { a: '1/2', operation: 'add', b: '1/3' }, expect: { data: { fraction: '5/6', mixed: '5/6', decimal: 0.833333333333 } }, source: 'Python fractions' },
    { title: 'divide', args: { a: '3/4', operation: 'divide', b: '2/5' }, expect: { data: { fraction: '15/8', mixed: '1 7/8', decimal: 1.875 } }, source: 'Python fractions' },
    { title: 'mixed number plus decimal', args: { a: '1 1/2', operation: 'add', b: '0.25' }, expect: { data: { fraction: '7/4', mixed: '1 3/4' } }, source: 'Python fractions' },
    { title: 'simplify', args: { a: '18/24', operation: 'simplify' }, expect: { data: { fraction: '3/4' } }, source: 'Python fractions' },
    { title: 'fraction to percent', args: { a: '3/8', operation: 'simplify' }, expect: { data: { decimal: 0.375, percent: '37.5%' } }, source: HAND },
    { title: 'a percentage or repeating decimal back to a fraction', args: { a: '0.1(6)', operation: 'simplify' }, expect: { data: { fraction: '1/6', recurring: '0.1(6)', percent: '16.(6)%' } }, source: HAND },
    { title: 'dividing by zero is an error', args: { a: '1/2', operation: 'divide', b: '0' }, expect: { error: 'equal to 0' } },
  ],
  'gcd-lcm': [
    { args: { input: '12, 18, 30' }, expect: { text: 'gcd: 6\nlcm: 180' }, source: 'Python math.gcd, math.lcm' },
    { title: 'large values come back as strings', args: { input: '2305843009213693951 2147483647' }, expect: { data: { gcd: 1, lcm: '4951760154835678088235319297' } }, source: 'Python math.lcm' },
  ],
  'prime-checker': [
    { args: { input: '97' }, expect: { text: '97 is prime', data: { isPrime: true } }, source: HAND },
    { title: 'composite with its smallest factor', args: { input: '1000001' }, expect: { text: '1000001 is not prime; smallest prime factor: 101', data: { isPrime: false, smallestFactor: 101 } }, source: '1000001 = 101 * 9901' },
    { title: 'Mersenne prime 2^61 - 1', args: { input: '2305843009213693951' }, expect: { data: { isPrime: true } }, source: 'known Mersenne prime M61' },
  ],
  'modulo-calculator': [
    { title: '-7 mod 3 in three conventions', args: { a: '-7', b: '3' }, expect: { data: { remainder: -1, flooredRemainder: 2, euclideanRemainder: 2, quotient: -2, exact: true } }, source: 'Python math.fmod, % and int(-7/3)' },
    { title: 'negative divisor', args: { a: '7', b: '-3' }, expect: { data: { remainder: 1, flooredRemainder: -2, euclideanRemainder: 1, quotient: -2 } }, source: 'Python math.fmod and %' },
    { title: 'decimals are exact', args: { a: '0.3', b: '0.1' }, expect: { data: { remainder: 0, quotient: 3, exact: true } }, source: "Python Decimal('0.3') % Decimal('0.1')" },
    { title: 'divisor 0 is an error', args: { a: '5', b: '0' }, expect: { error: '"b" must not be 0' } },
  ],
  'logarithm-calculator': [
    { args: { value: 1024, base: 2 }, expect: { data: { result: 10, ln: 6.9314718056, log10: 3.01029995664, log2: 10 } }, source: PY },
    { title: 'any base', args: { value: 81, base: 3 }, expect: { data: { result: 4 } }, source: HAND },
    { title: 'base 1 is an error', args: { value: 5, base: 1 }, expect: { error: '"base"' } },
  ],
  'quadratic-solver': [
    { title: 'x^2 - 5x + 6', args: { a: 1, b: -5, c: 6 }, expect: { data: { roots: [2, 3], discriminant: 1, vertex: { x: 2.5, y: -0.25 } } }, source: HAND },
    { title: 'complex roots', args: { a: 1, b: 2, c: 5 }, expect: { data: { roots: ['-1 - 2i', '-1 + 2i'], discriminant: -16, real: -1, imaginary: 2 } }, source: HAND },
    { title: 'a = 0 is an error', args: { a: 0, b: 2, c: 1 }, expect: { error: '"a" must not be 0' } },
  ],
  'rule-of-72': [{ args: { ratePercent: 6 }, expect: { data: { periodsRuleOf72: 12, periodsExact: 11.8956610459 } }, source: 'Python math.log(2)/math.log1p(0.06)' }],

  // Money
  'compound-interest': [
    { title: '1000 at 5% monthly for 10 years', args: { principal: 1000, annualRatePercent: 5, years: 10 }, expect: { data: { finalAmount: 1647.01, interestEarned: 647.01, effectiveAnnualRatePercent: 5.11618978817 } }, source: PY },
    { title: 'with monthly contributions', args: { principal: 1000, annualRatePercent: 6, years: 10, contribution: 100 }, expect: { data: { finalAmount: 18207.33, interestEarned: 5207.33, totalContributions: 12000 } }, source: PY },
  ],
  'simple-interest': [{ args: { principal: 5000, annualRatePercent: 4, years: 3 }, expect: { text: 'interest: 600.00\ntotal: 5600.00' }, source: HAND }],
  'cagr-calculator': [
    { title: 'doubling over 5 years', args: { startValue: 1000, endValue: 2000, years: 5 }, expect: { data: { cagrPercent: 14.8698354997, totalGrowthPercent: 100 } }, source: 'Python 2**(1/5) - 1' },
    { title: 'start value must be positive', args: { startValue: 0, endValue: 10, years: 2 }, expect: { error: '"startValue"' } },
  ],
  'loan-calculator': [
    { title: '200,000 at 6% over 30 years', args: { principal: 200000, annualRatePercent: 6, months: 360 }, expect: { data: { monthlyPayment: 1199.1, finalPayment: 1200.14, totalPaid: 431677.04, totalInterest: 231677.04 } }, source: 'Python fractions: the level payment rounded to the nearest cent, a cent-by-cent schedule whose last payment clears the balance' },
    { title: 'zero interest', args: { principal: 12000, annualRatePercent: 0, months: 24 }, expect: { data: { monthlyPayment: 500, totalInterest: 0 } }, source: HAND },
    { title: 'months must be whole', args: { principal: 1000, annualRatePercent: 5, months: 12.5 }, expect: { error: '"months"' } },
  ],
  'mortgage-calculator': [{
    args: { homePrice: 400000, downPayment: 80000, annualRatePercent: 6.5, years: 30 },
    expect: { data: { monthlyPayment: 2022.62, finalPayment: 2020.06, totalPaid: 728140.64, totalInterest: 408140.64, loanAmount: 320000, downPaymentPercent: 20, months: 360 } },
    source: 'Python amortisation formula',
  }],
  'sip-calculator': [{ args: { monthlyInvestment: 5000, annualRatePercent: 12, years: 10 }, expect: { data: { futureValue: 1161695.38, totalInvested: 600000, estimatedReturns: 561695.38, months: 120 } }, source: 'Python annuity-due formula' }],
  'savings-goal': [
    { args: { goal: 50000, months: 60, currentSavings: 5000, annualRatePercent: 6 }, expect: { data: { monthlyContribution: 619.98, totalContributions: 37198.8, interestEarned: 7801.47, finalBalance: 50000.27, alreadyOnTrack: false } }, source: 'Python Decimal sinking-fund formula, the deposit rounded up to the cent; 619.98 x 60 = 37198.80' },
    { title: 'no interest', args: { goal: 12000, months: 24 }, expect: { data: { monthlyContribution: 500 } }, source: HAND },
  ],
  'inflation-calculator': [{ args: { amount: 1000, annualRatePercent: 3, years: 10 }, expect: { data: { futureCost: 1343.92, purchasingPower: 744.09, cumulativeInflationPercent: 34.3916379344 } }, source: 'Python 1.03**10' }],
  'discount-calculator': [
    { args: { price: 80, discountPercent: 25 }, expect: { text: 'finalPrice: 60\nsaved: 20' }, source: HAND },
    { title: 'over 100% is an error', args: { price: 80, discountPercent: 120 }, expect: { error: 'between 0 and 100' } },
  ],
  'vat-calculator': [
    { title: 'add 20%', args: { amount: 100, ratePercent: 20 }, expect: { data: { net: 100, tax: 20, gross: 120 } }, source: HAND },
    { title: 'extract 15% from a gross price', args: { amount: 57.5, ratePercent: 15, amountIncludesTax: true }, expect: { data: { net: 50, tax: 7.5, gross: 57.5 } }, source: HAND },
  ],
  'tip-calculator': [
    { title: 'uneven split in whole cents', args: { bill: 84.5, tipPercent: 18, people: 3 }, expect: { data: { tip: 15.21, total: 99.71, shares: [{ people: 2, amount: 33.24 }, { people: 1, amount: 33.23 }] } }, source: 'by hand: 9971 cents = 2 x 3324 + 3323' },
    { title: 'even split', args: { bill: 60, tipPercent: 20, people: 4 }, expect: { data: { tip: 12, total: 72, perPerson: 18 } }, source: HAND },
  ],
  'unit-price': [
    { args: { input: 'Large box, 4.99, 750\nSmall box, 2.79, 400' }, expect: { text: 'Large box: 0.006653 per unit (6.653 per 1000)\nSmall box: 0.006975 per unit (6.975 per 1000)\ncheapest: Large box', data: { cheapest: ['Large box'] } }, source: 'Python: 4.99 / 750 = 0.0066533, 2.79 / 400 = 0.006975, to 4 significant digits' },
    { title: 'quantity must be above 0', args: { input: '1.00, 0' }, expect: { error: 'quantity must be greater than 0' } },
  ],

  // Business
  'break-even-calculator': [
    { args: { fixedCosts: 10000, pricePerUnit: 50, variableCostPerUnit: 30 }, expect: { data: { breakEvenUnits: 500, wholeUnits: 500, breakEvenRevenue: 25000, contributionMargin: 20, contributionMarginPercent: 40 } }, source: HAND },
    { title: 'fractional volume rounds up', args: { fixedCosts: 5000, pricePerUnit: 25, variableCostPerUnit: 10 }, expect: { data: { breakEvenUnits: 333.333333333, wholeUnits: 334 } }, source: PY },
    { title: 'price must exceed variable cost', args: { fixedCosts: 100, pricePerUnit: 5, variableCostPerUnit: 5 }, expect: { error: 'greater than "variableCostPerUnit"' } },
  ],
  'commission-calculator': [{ args: { sales: 25000, ratePercent: 5 }, expect: { data: { commission: 1250, salesAfterCommission: 23750 } }, source: HAND }],
  'conversion-rate': [
    { args: { conversions: 45, visitors: 1500 }, expect: { text: 'conversionRatePercent: 3' }, source: HAND },
    { title: 'visitors must be above 0', args: { conversions: 1, visitors: 0 }, expect: { error: '"visitors"' } },
  ],
  'cpc-calculator': [{ args: { cost: 250, clicks: 500 }, expect: { data: { cpc: 0.5 } }, source: HAND }],
  'cpm-calculator': [{ args: { cost: 1200, impressions: 400000 }, expect: { data: { cpm: 3 } }, source: HAND }],
  'ctr-calculator': [{ args: { clicks: 320, impressions: 16000 }, expect: { data: { ctrPercent: 2 } }, source: HAND }],
  'roas-calculator': [{ args: { revenue: 5000, adSpend: 1250 }, expect: { data: { roas: 4, roasPercent: 400, ratio: '4:1' } }, source: HAND }],
  'roi-calculator': [
    { args: { invested: 10000, returned: 15000 }, expect: { text: 'roiPercent: 50\nnetProfit: 5000' }, source: HAND },
    { title: 'annualised over 3 years', args: { invested: 10000, returned: 15000, years: 3 }, expect: { data: { annualisedRoiPercent: 14.4714242553 } }, source: 'Python 1.5**(1/3) - 1' },
  ],
  'revenue-calculator': [{ args: { unitsSold: 1250, pricePerUnit: 19.99 }, expect: { data: { revenue: 24987.5 } }, source: HAND }],
  'markup-calculator': [
    { title: 'from a markup', args: { cost: 40, markupPercent: 50 }, expect: { data: { sellingPrice: 60, profit: 20, markupPercent: 50, marginPercent: 33.3333333333 } }, source: HAND },
    { title: 'from a selling price', args: { cost: 40, sellingPrice: 70 }, expect: { data: { profit: 30, markupPercent: 75, marginPercent: 42.8571428571 } }, source: PY },
    { title: 'give only one of markupPercent and sellingPrice', args: { cost: 40, markupPercent: 50, sellingPrice: 70 }, expect: { error: 'exactly one' } },
  ],
  'profit-margin': [{ args: { cost: 90, revenue: 150 }, expect: { data: { profit: 60, marginPercent: 40, markupPercent: 66.6666666667 } }, source: PY }],
  'salary-calculator': [
    { title: 'hourly to the rest', args: { amount: 25, period: 'hourly' }, expect: { data: { hourly: 25, daily: 200, weekly: 1000, monthly: 4333.33, annual: 52000 } }, source: 'by hand: 25 x 40 x 52' },
    { title: 'annual to hourly', args: { amount: 78000, period: 'annual' }, expect: { data: { hourly: 37.5, monthly: 6500 } }, source: HAND },
  ],
  'freelance-rate-calculator': [{ args: { targetIncome: 90000, annualExpenses: 10000, billableHoursPerWeek: 25 }, expect: { data: { hourlyRate: 83.33, dayRate8h: 666.67, billableHoursPerYear: 1200, requiredRevenue: 100000 } }, source: 'by hand: 100000 / (25 x 48)' }],

  // Health, time and everyday
  'age-calculator': [
    {
      args: { birthDate: '1990-05-15', asOf: '2024-03-10' },
      expect: { contains: ['33 years, 9 months, 24 days'], data: { years: 33, months: 9, days: 24, totalMonths: 405, totalDays: 12353, nextBirthday: '2024-05-15', daysUntilNextBirthday: 66 } },
      source: 'Python datetime.date subtraction; months by hand',
    },
    { title: 'leap-day birthday', args: { birthDate: '2000-02-29', asOf: '2023-02-28' }, expect: { data: { years: 23, months: 0, days: 0, totalDays: 8400, nextBirthday: '2024-02-29', daysUntilNextBirthday: 366 } }, source: 'Python datetime; month clamping per the tool description' },
    { title: 'the days left until the next birthday first', args: { birthDate: '1990-03-05', asOf: '2026-12-14', lead: 'countdown' }, expect: { contains: ['81 days until the next birthday, Friday 2027-03-05 (turning 37).\n36 years, 9 months, 9 days'] }, source: 'Python date(2027, 3, 5) - date(2026, 12, 14) = 81 days; a Friday' },
    { title: 'on the birthday itself', args: { birthDate: '1990-12-14', asOf: '2026-12-14' }, expect: { contains: ['Today is the birthday: 36 years old.'], data: { birthdayToday: true, daysUntilNextBirthday: 365 } }, source: 'by hand' },
    { title: 'asOf before the birth date is an error', args: { birthDate: '2000-01-02', asOf: '2000-01-01' }, expect: { error: 'must not be before' } },
  ],
  'bmi-calculator': [
    { args: { weight: 70, height: 175 }, expect: { data: { bmi: 22.8571428571, category: 'normal weight', healthyWeightRangeKg: [56.65625, 76.5625] } }, source: PY },
    { title: 'imperial', args: { weight: 180, height: 70, units: 'imperial' }, expect: { data: { bmi: 25.8270457827, category: 'overweight' } }, source: 'Python with 1 lb = 0.45359237 kg, 1 in = 0.0254 m' },
  ],
  'calorie-calculator': [
    { args: { sex: 'male', weightKg: 70, heightCm: 175, age: 30, activity: 'moderate' }, expect: { data: { bmr: 1649, tdee: 2556, activityFactor: 1.55 } }, source: 'Mifflin-St Jeor by hand: 1648.75 and 2555.5625, in whole kcal' },
    { args: { sex: 'female', weightKg: 60, heightCm: 165, age: 25 }, expect: { data: { bmr: 1345, tdee: 1614 } }, source: 'Mifflin-St Jeor by hand: 1345.25 and 1614.3, in whole kcal' },
    { title: 'a calorie target to lose 0.5 kg a week', args: { sex: 'female', weightKg: 70, heightCm: 165, age: 35, activity: 'light', goalKgPerWeek: -0.5 }, expect: { data: { tdee: 1918, dailyChange: -550, dailyTarget: 1368 } }, source: 'by hand: 0.5 × 7700 / 7 = 550; 1918.5 - 550' },
    { title: 'too fast a change', args: { sex: 'male', weightKg: 90, heightCm: 180, age: 40, goalKgPerWeek: -2 }, expect: { error: 'must be from -1 to 1' } },
  ],
  'pace-calculator': [
    { title: '10 km in 50 minutes', args: { distance: 10, time: '50:00' }, expect: { data: { pacePerKm: '5:00', pacePerMile: '8:03', speedKmh: 12, speedMph: 7.45645430685, totalSeconds: 3000 } }, source: 'Python with 1 mi = 1.609344 km' },
    { title: 'marathon in 3:30:00', args: { distance: 42.195, time: '3:30:00' }, expect: { data: { pacePerKm: '4:59', pacePerMile: '8:01' } }, source: PY },
    { title: 'time must be h:mm:ss or mm:ss', args: { distance: 5, time: '25 min' }, expect: { error: '"time"' } },
  ],
  'fuel-cost-calculator': [
    { args: { distance: 450, efficiency: 6.5, fuelPrice: 1.8 }, expect: { data: { cost: 52.65, fuelUsed: 29.25, fuelUnit: 'litres', costPerDistanceUnit: 0.117 } }, source: HAND },
    { title: 'miles per gallon', args: { distance: 300, efficiency: 30, fuelPrice: 3.5, efficiencyUnit: 'mpg' }, expect: { data: { cost: 35, fuelUsed: 10, fuelUnit: 'gallons' } }, source: HAND },
    { title: 'split between four, with tolls', args: { distance: 600, efficiency: 6.5, fuelPrice: 1.8, otherCosts: 40, people: 4 }, expect: { data: { cost: 70.2, totalCost: 110.2, perPerson: 27.55 } }, source: '(39 L × 1.8 + 40) / 4' },
  ],
  'electricity-cost-calculator': [{ args: { powerWatts: 1500, hoursPerDay: 2, pricePerKwh: 0.15 }, expect: { data: { cost: 13.5, energyKwh: 90, costPerDay: 0.45, costPerYear: 164.25 } }, source: HAND }],

  // Screens, print and layout
  'aspect-ratio': [
    { args: { width: 1920, height: 1080, targetWidth: 1280 }, expect: { data: { ratio: '16:9', ratioWidth: 16, ratioHeight: 9, decimal: 1.77777777778, heightForTargetWidth: 720 } }, source: 'Python fractions' },
    { title: 'width must be above 0', args: { width: 0, height: 1080 }, expect: { error: '"width"' } },
  ],
  'dpi-calculator': [{ args: { widthPx: 3000, heightPx: 2400, dpi: 300 }, expect: { data: { widthIn: 10, heightIn: 8, widthCm: 25.4, heightCm: 20.32, widthMm: 254, heightMm: 203.2, megapixels: 7.2 } }, source: 'by hand with 1 in = 2.54 cm' }],
  'resolution-calculator': [
    { args: { width: 8, height: 10, dpi: 300 }, expect: { data: { widthPx: 2400, heightPx: 3000, megapixels: 7.2 } }, source: HAND },
    { title: 'centimetres', args: { width: 10, height: 15, unit: 'cm', dpi: 300 }, expect: { data: { widthPx: 1181, heightPx: 1772, exactWidthPx: 1181.1023622, exactHeightPx: 1771.65354331 } }, source: PY },
  ],
  'golden-ratio': [{ args: { value: 100 }, expect: { data: { larger: 161.803398875, smaller: 61.803398875, remainder: 38.196601125, phi: 1.61803398875 } }, source: 'Python (1 + 5**0.5) / 2' }],
  'grid-calculator': [
    { args: { value: 13 }, expect: { data: { nearest: 16, down: 8, up: 16, onGrid: false, steps: 2 } }, source: HAND },
    { title: 'a tie rounds up', args: { value: 12 }, expect: { data: { nearest: 16 } }, source: HAND },
    { title: 'already on a 4 px grid', args: { value: 24, base: 4 }, expect: { data: { nearest: 24, onGrid: true, steps: 6 } }, source: HAND },
  ],
  'px-to-rem': [
    { args: { value: 24 }, expect: { data: { px: 24, rem: 1.5, em: 1.5, base: 16 } }, source: HAND },
    { title: 'rem to px at a 10 px base', args: { value: 1.5, from: 'rem', base: 10 }, expect: { data: { px: 15 } }, source: HAND },
  ],
  'viewport-calculator': [
    { title: '50vw on 1920 x 1080', args: { value: 50, from: 'vw' }, expect: { data: { px: 960, vw: 50, vh: 88.8888888889, vmin: 88.8888888889, vmax: 50 } }, source: PY },
    { title: 'px on a phone viewport', args: { value: 375, viewportWidth: 375, viewportHeight: 812 }, expect: { data: { vw: 100, vmin: 100 } }, source: HAND },
  ],
};
