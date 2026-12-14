import type { Examples } from './types.ts';

const HAND = 'by hand';
const PY = 'Python decimal, month-by-month schedule rounded to the cent';

export const moneyExamples: Examples = {
  // Loans and debt
  'amortization-schedule': [
    {
      title: '1,000 at 12% over six months, dated',
      args: { principal: 1000, annualRatePercent: 12, months: 6, firstPayment: '2026-11' },
      expect: {
        text: 'monthly payment: 172.55\npayments: 6 (6 months)\nfinal payment: 172.53\ntotal paid: 1,035.28\ntotal interest: 35.28\n\n'
          + 'date     month  payment  interest  principal  balance\n'
          + '2026-11      1   172.55     10.00     162.55   837.45\n'
          + '2026-12      2   172.55      8.37     164.18   673.27\n'
          + '2027-01      3   172.55      6.73     165.82   507.45\n'
          + '2027-02      4   172.55      5.07     167.48   339.97\n'
          + '2027-03      5   172.55      3.40     169.15   170.82\n'
          + '2027-04      6   172.53      1.71     170.82     0.00\n\n'
          + "Each month's interest is the balance times the monthly rate, rounded to the cent.",
        files: { count: 1, type: 'text/csv', contains: ['date,month,payment,interest,principal,balance\n2026-11,1,172.55,10.00,162.55,837.45\n'] },
      },
      source: PY,
    },
    { title: '200,000 at 6% over 30 years', args: { principal: 200000, annualRatePercent: 6, months: 360 }, expect: { data: { monthlyPayment: 1199.1, payments: 360, finalPayment: 1200.14, totalInterest: 231677.04 } }, source: PY },
    { title: '100 extra a month ends it sooner', args: { principal: 1000, annualRatePercent: 12, months: 6, extraMonthly: 100 }, expect: { data: { payments: 4, finalPayment: 206.48, totalInterest: 24.13 } }, source: PY },
    { title: 'the first payment month is checked', args: { principal: 1000, annualRatePercent: 5, months: 12, firstPayment: '2026-13' }, expect: { error: 'YYYY-MM' } },
  ],
  'apr-calculator': [
    { title: '10,000 at 6% for 36 months with 300 of fees', args: { loanAmount: 10000, annualRatePercent: 6, months: 36, fees: 300 },
      expect: { data: { aprPercent: 8.057, effectiveAprPercent: 8.362, monthlyPayment: 304.22, finalPayment: 304.18, amountReceived: 9700, totalInterest: 951.88, totalCostOfCredit: 1251.88 } },
      source: 'Python decimal schedule, then bisection for the monthly rate' },
    { title: 'no fees: the APR is the quoted rate', args: { loanAmount: 5000, annualRatePercent: 9, months: 24 }, expect: { data: { aprPercent: 9 } }, source: HAND },
    { title: 'fees as large as the loan', args: { loanAmount: 1000, annualRatePercent: 5, months: 12, fees: 1000 }, expect: { error: '"fees" must be less than "loanAmount"' } },
  ],
  'credit-card-payoff': [
    { title: '5,000 at 19.99% paying 200 a month', args: { balance: 5000, aprPercent: 19.99, monthlyPayment: 200 },
      expect: { data: { monthsToPayOff: 33, timeToPayOff: '2 years 9 months', finalPayment: 121.01, totalInterest: 1521.01, totalPaid: 6521.01 } }, source: PY },
    { title: 'clear it in 24 months', args: { balance: 5000, aprPercent: 19.99, months: 24 }, expect: { data: { monthsToPayOff: 24, monthlyPayment: 254.46, totalInterest: 1106.87 } }, source: PY },
    { title: 'a payment below the interest', args: { balance: 5000, aprPercent: 24, monthlyPayment: 100 }, expect: { error: 'does not cover the month\'s interest of 100.00' } },
  ],
  'debt-payoff': [
    { title: 'three debts, 700 a month', args: { debts: 'Visa, 4200, 22.9, 120\nCar, 3000, 6.5, 100\nStore card, 2500, 26, 50', monthlyBudget: 700 },
      expect: {
        contains: ['The avalanche saves 191.01 in interest'],
        data: {
          avalanche: { months: 16, totalInterest: 1125.96, payoffOrder: [{ name: 'Store card', paidOffMonth: 6 }, { name: 'Visa', paidOffMonth: 13 }, { name: 'Car', paidOffMonth: 16 }] },
          snowball: { months: 16, totalInterest: 1316.97, payoffOrder: [{ name: 'Store card', paidOffMonth: 6 }, { name: 'Car', paidOffMonth: 11 }, { name: 'Visa', paidOffMonth: 16 }] },
          avalancheSaves: 191.01,
        },
      } },
    { title: 'a budget below the minimums', args: { debts: 'Card, 1000, 20, 50\nLoan, 2000, 8, 80', monthlyBudget: 100 }, expect: { error: 'must cover the minimum payments, which add up to 130.00' } },
  ],
  'debt-to-income': [
    { args: { grossMonthlyIncome: 6000, monthlyDebtPayments: 450, housingPayment: 1500 }, expect: { data: { debtToIncomePercent: 32.5, housingRatioPercent: 25, withinTarget: true, roomAtTarget: 210 } }, source: HAND },
    { title: 'over a 36% limit', args: { grossMonthlyIncome: 4000, monthlyDebtPayments: 1700 }, expect: { data: { debtToIncomePercent: 42.5, withinTarget: false, roomAtTarget: -260 } }, source: HAND },
  ],
  'car-lease-calculator': [
    { title: '36 months, 58% residual, money factor 0.00125, 7% tax', args: { price: 32000, msrp: 35000, residualPercent: 58, months: 36, moneyFactor: 0.00125, downPayment: 2000, fees: 895, salesTaxPercent: 7 },
      expect: { data: { monthlyPayment: 383.38, basePayment: 358.3, monthlyTax: 25.08, adjustedCapitalizedCost: 30895, residualValue: 20300, equivalentAprPercent: 3, totalOfPayments: 13801.68, totalLeaseCost: 15801.68 } },
      source: 'by hand: 10595 / 36 + 51195 × 0.00125 = 358.30' },
    { title: 'rate as an APR', args: { price: 30000, residualValue: 18000, months: 36, aprPercent: 4.8 }, expect: { data: { moneyFactor: 0.002, basePayment: 429.33 } }, source: 'by hand: 12000 / 36 + 48000 × 0.002' },
  ],
  'refinance-calculator': [
    { title: '250,000 from 7% to 6% with 4,000 of costs', args: { balance: 250000, currentRatePercent: 7, monthsLeft: 336, newRatePercent: 6, newMonths: 360, closingCosts: 4000 },
      expect: { data: { currentPayment: 1699.02, newPayment: 1498.88, monthlySaving: 200.14, breakEvenMonths: 20, currentRemainingCost: 570872.41, newTotalCost: 543593.37, lifetimeSaving: 27279.04 } }, source: PY },
  ],
  'house-affordability': [
    { title: '100,000 a year, 60,000 down, 6.5%', args: { grossAnnualIncome: 100000, monthlyDebts: 500, downPayment: 60000, annualRatePercent: 6.5, propertyTaxPercent: 1.2, insurancePerYear: 1500 },
      expect: { data: { maxHomePrice: 353460.88, loanAmount: 293460.88, monthlyPrincipalInterest: 1854.87, monthlyPropertyTax: 353.46, monthlyHousingTotal: 2333.33, limitedBy: 'housing ratio (28%)' } },
      source: 'by hand: 100000 / 12 × 28% = 2333.33 for housing, solved for the price' },
    { title: 'debts bind first', args: { grossAnnualIncome: 60000, monthlyDebts: 900, annualRatePercent: 6 }, expect: { data: { limitedBy: 'debt ratio (36%)', monthlyHousingTotal: 900 } }, source: 'by hand: 5000 × 36% - 900 = 900' },
  ],
  'rent-vs-buy': [
    { title: '400,000 home against 2,000 rent over 10 years', args: { homePrice: 400000, downPayment: 80000, annualRatePercent: 6.5, monthlyRent: 2000 },
      expect: { data: { better: 'buying', advantage: 2914.5, homeValueAtEnd: 537566.55, loanBalanceAtEnd: 271283.24, monthlyMortgagePayment: 2022.62 } } },
    { title: 'cheap rent wins', args: { homePrice: 400000, downPayment: 80000, annualRatePercent: 6.5, monthlyRent: 1200, years: 5 }, expect: { data: { better: 'renting' } } },
  ],
  'extra-mortgage-payment': [
    { title: '300,000 at 6% over 30 years, 200 extra a month', args: { balance: 300000, annualRatePercent: 6, years: 30, extraMonthly: 200 },
      expect: { data: { normalPayment: 1798.65, monthsBefore: 360, monthsAfter: 279, monthsSaved: 81, timeSaved: '6 years 9 months', interestBefore: 347515.44, interestAfter: 256341.57, interestSaved: 91173.87 } }, source: PY },
    { title: 'a lump sum that clears it', args: { balance: 5000, annualRatePercent: 5, years: 2, lumpSum: 6000 }, expect: { data: { monthsAfter: 0, interestAfter: 0, totalPaidAfter: 5000 } }, source: HAND },
  ],
  'down-payment-calculator': [
    { title: '20% of 350,000, saving 1,000 a month at 4%', args: { homePrice: 350000, currentSavings: 20000, monthlySaving: 1000, annualRatePercent: 4 },
      expect: { data: { downPayment: 70000, loanAmount: 280000, stillToSave: 50000, monthsToSave: 44, timeToSave: '3 years 8 months' } } },
    { title: '10% plus 3% costs in 36 months', args: { homePrice: 350000, downPaymentPercent: 10, closingCostsPercent: 3, months: 36 },
      expect: { data: { downPayment: 35000, closingCosts: 10500, cashNeeded: 45500, monthlySavingNeeded: 1263.89 } }, source: 'by hand: 45500 / 36 rounded up' },
  ],
  'student-loan-calculator': [
    { title: '30,000 at 5.5%, 6 months\' grace, 100 extra', args: { balance: 30000, annualRatePercent: 5.5, graceMonths: 6, extraMonthly: 100 },
      expect: { data: { interestDuringGrace: 825, balanceAtRepayment: 30825, standardPayment: 334.53, monthlyPayment: 434.53, months: 86, monthsSaved: 34, interestSaved: 2776.56 } } },
    { title: 'standard 10-year plan', args: { balance: 20000, annualRatePercent: 6 }, expect: { data: { monthlyPayment: 222.04, months: 120 } }, source: 'Python amortisation formula' },
  ],

  // Saving and investing
  'cd-calculator': [
    { title: '10,000 at 5% APY for a year', args: { deposit: 10000, ratePercent: 5, termMonths: 12 }, expect: { data: { maturityValue: 10500, interestEarned: 500 } }, source: HAND },
    { title: '4.5% nominal compounded monthly for 18 months', args: { deposit: 10000, ratePercent: 4.5, rateType: 'nominal', compounding: 'monthly', termMonths: 18 },
      expect: { data: { maturityValue: 10696.95, interestEarned: 696.95, apyPercent: 4.59398250406 } }, source: 'Python 10000 × (1 + 0.045/12)**18' },
  ],
  'investment-calculator': [
    { title: '1,000 plus 200 a month at 7% for 5 years', args: { initialAmount: 1000, contribution: 200, annualReturnPercent: 7, years: 5 },
      expect: { data: { finalValue: 15736.21, totalContributions: 13000, totalGrowth: 2736.21 } }, source: 'Python 1000 × g + 200 × (g - 1) / i, g = (1 + 0.07/12)**60' },
    { title: 'no return', args: { contribution: 100, annualReturnPercent: 0, years: 2 }, expect: { data: { finalValue: 2400, totalGrowth: 0 } }, source: HAND },
  ],
  'present-value': [
    { title: 'present value of 1,000 in 5 years at 5%', args: { futureValue: 1000, ratePercent: 5, periods: 5 }, expect: { data: { presentValue: -783.53 } }, source: 'spreadsheet PV(5%, 5, 0, 1000)' },
    { title: 'loan payment', args: { solveFor: 'payment', presentValue: 200000, ratePercent: 0.5, periods: 360 }, expect: { data: { payment: -1199.1 } }, source: 'spreadsheet PMT(0.5%, 360, 200000)' },
    { title: 'rate that doubles money in 10 periods', args: { solveFor: 'ratePercent', presentValue: -1000, futureValue: 2000, periods: 10 }, expect: { data: { ratePercent: 7.177346254 } }, source: 'Python 2**(1/10) - 1' },
    { title: 'payments at the start', args: { solveFor: 'futureValue', payment: -100, ratePercent: 1, periods: 12, timing: 'start' }, expect: { data: { futureValue: 1280.93 } }, source: 'spreadsheet FV(1%, 12, -100, 0, 1)' },
  ],
  'npv-irr-calculator': [
    { title: 'a project at 10%', args: { cashFlows: '-10000, 3000, 4200, 6800', discountRatePercent: 10, financeRatePercent: 10, reinvestRatePercent: 12 },
      expect: { data: { npv: 1307.29, irrPercent: 16.34056007, paybackPeriods: 2.4118, discountedPaybackPeriods: 2.7441, profitabilityIndex: 1.1307, mirrPercent: 15.14713366 } }, source: 'Python: decimal NPV, IRR by bisection, MIRR = (FV of inflows at 12% / 10000)^(1/3) - 1' },
    { title: 'two IRRs', args: { cashFlows: '-100 230 -132' }, expect: { data: { irrPercent: [10, 20] } }, source: 'by hand: -100 + 230x - 132x^2 = 0 at x = 1/1.1 and 1/1.2' },
  ],
  'annuity-calculator': [
    { title: 'monthly income from 250,000 over 25 years at 5%', args: { balance: 250000, years: 25, annualRatePercent: 5 }, expect: { data: { payment: 1461.48, payments: 300 } }, source: 'Python 250000 × i / (1 - (1 + i)**-300)' },
    { title: 'how long 1,500 a month lasts', args: { solveFor: 'years', balance: 250000, payment: 1500, annualRatePercent: 5 }, expect: { data: { payments: 286, duration: '23 years 10 months' } } },
    { title: 'interest that covers the payment', args: { solveFor: 'years', balance: 100000, payment: 300, annualRatePercent: 6 }, expect: { error: 'never runs out' } },
  ],
  'bond-yield': [
    { title: 'price at a 6% yield', args: { couponRatePercent: 5, years: 10, yieldPercent: 6 }, expect: { data: { price: 925.61, couponPayment: 25, tradesAt: 'discount' } }, source: 'Python 25 × (1 - 1.03**-20) / 0.03 + 1000 / 1.03**20' },
    { title: 'yield from a price of 950', args: { couponRatePercent: 5, years: 10, price: 950 }, expect: { data: { yieldToMaturityPercent: 5.661689, currentYieldPercent: 5.263158, macaulayDurationYears: 7.9273 } } },
    { title: 'at par the yield is the coupon', args: { couponRatePercent: 4, years: 5, price: 1000, frequency: 'annually' }, expect: { data: { yieldToMaturityPercent: 4, tradesAt: 'par' } }, source: HAND },
  ],
  'dividend-yield': [
    { title: 'yield only', args: { sharePrice: 80, annualDividend: 3.2, shares: 150 }, expect: { data: { dividendYieldPercent: 4, annualIncome: 480, incomePerPayment: 120 } }, source: HAND },
    { title: 'three years of DRIP', args: { sharePrice: 50, annualDividend: 2, investment: 10000, years: 3, dividendGrowthPercent: 5 }, expect: { data: { shares: 200, finalShares: 226.7294, totalDividends: 1336.47 } } },
  ],
  'stock-return': [
    { title: '100 shares from 50 to 65 with fees', args: { buyPrice: 50, sellPrice: 65, shares: 100, buyFees: 5, sellFees: 5, buyDate: '2023-01-15', sellDate: '2025-07-15' },
      expect: { data: { gain: 1490, returnPercent: 29.7702, costBasis: 5005, proceeds: 6495, breakEvenSellPrice: 50.1, annualisedReturnPercent: 10.9928 } }, source: 'by hand; annualised over 912 days' },
  ],
  'stock-average-cost': [
    { title: 'two buys, then average down to 115', args: { purchases: '10 @ 150\n20 @ 120', nextPrice: 100, targetAverage: 115 },
      expect: { data: { totalShares: 30, totalCost: 3900, averageCost: 130, sharesToBuy: 30, newAverage: 115 } }, source: HAND },
    { title: 'a target out of reach', args: { purchases: '10, 50', nextPrice: 40, targetAverage: 35 }, expect: { error: '"targetAverage" must lie between' } },
  ],
  'position-size': [
    { title: '1% of 25,000 with a 2.50 stop', args: { accountSize: 25000, entryPrice: 50, stopPrice: 47.5, targetPrice: 57.5 },
      expect: { data: { direction: 'long', units: 100, riskAmount: 250, positionValue: 5000, positionPercentOfAccount: 20, rewardToRisk: 3 } }, source: HAND },
    { title: 'a short', args: { accountSize: 10000, riskPercent: 2, entryPrice: 30, stopPrice: 33 }, expect: { data: { direction: 'short', units: 66, actualRisk: 198 } }, source: HAND },
  ],
  'options-profit': [
    { title: 'long call', args: { legs: 'long call 100 5', priceAtExpiry: 112 }, expect: { data: { profitAtExpiry: 700, maxProfit: 'unlimited', maxLoss: -500, breakevens: [105] } }, source: HAND },
    { title: 'bull call spread', args: { legs: 'long call 100 4\nshort call 110 1.5' }, expect: { data: { maxProfit: 750, maxLoss: -250, breakevens: [102.5], netCashAtOpen: -250 } }, source: HAND },
    { title: 'covered call', args: { legs: 'long stock 98 100\nshort call 105 2' }, expect: { data: { maxProfit: 900, breakevens: [96] } }, source: HAND },
    { title: 'short straddle', args: { legs: 'short call 100 3\nshort put 100 3' }, expect: { data: { maxProfit: 600, maxLoss: 'unlimited', breakevens: [94, 106] } }, source: HAND },
  ],
  'retirement-calculator': [
    { title: '30 now, retire at 60 on 40,000 a year', args: { currentAge: 30, retirementAge: 60, currentSavings: 50000, monthlyContribution: 1000, annualSpending: 40000, annualReturnPercent: 7, inflationPercent: 3 },
      expect: { data: { targetNestEgg: 1000000, projectedAtRetirement: 857998.2, onTrack: false, monthlyContributionNeeded: 1204.97, yearsToFinancialIndependence: '32 years 11 months' } },
      source: 'Python decimal, monthly real rate (1 + 0.07/12) / (1 + 0.03/12) - 1' },
  ],
  '401k-calculator': [
    { title: '10% of 80,000 with a 50% match up to 6%', args: { currentAge: 60, retirementAge: 65, salary: 80000, contributionPercent: 10, employerMatchPercent: 50, matchLimitPercent: 6, annualReturnPercent: 6, currentBalance: 100000, salaryIncreasePercent: 2 },
      expect: { data: { balanceAtRetirement: 197671.07, yourContributions: 41632.32, employerContributions: 12489.7, years: 5 } } },
    { title: 'percent without a salary', args: { currentAge: 30, contributionPercent: 10, annualReturnPercent: 6 }, expect: { error: '"contributionPercent" needs "salary"' } },
    { title: 'ten years of a Roth IRA, capped at the 2026 limit of 7,500', args: { currentAge: 35, retirementAge: 45, currentBalance: 20000, annualContribution: 8000, contributionLimit: 7500, annualReturnPercent: 7 },
      expect: { contains: ['capped at the 7,500.00 contribution limit you gave, in every year'], data: { balanceAtRetirement: 148371.23, yourContributions: 75000, employerContributions: 0, cappedYears: 10 } }, source: 'Python decimal: 120 monthly 625 payments at 7%/12 on 20,000; IRS: IRA limit 7,500 for 2026' },
  ],

  // Budget and pay
  'budget-calculator': [
    { title: 'split to the cent', args: { monthlyIncome: 4321.01 }, expect: { data: { needs: 2160.51, wants: 1296.3, savings: 864.2 } }, source: 'by hand: largest remainder' },
    { title: 'with spending', args: { monthlyIncome: 4000, expenses: 'Rent, 1400, needs\nGroceries 450 needs\nStreaming: 15.49, wants\nISA, 500, savings' },
      expect: { data: { actual: { needs: 1850, wants: 15.49, savings: 500 }, leftOver: 1634.51 } }, source: HAND },
    { title: 'shares that do not add up', args: { monthlyIncome: 3000, needsPercent: 60 }, expect: { error: 'must add up to 100' } },
  ],
  'net-worth-calculator': [
    { args: { assets: 'House: 350,000\nSavings, 12000\nCar 8,500', liabilities: 'Mortgage, 210000\nCard, 1200.50' },
      expect: { data: { netWorth: 159299.5, totalAssets: 370500, totalLiabilities: 211200.5, debtToAssetPercent: 57 } }, source: HAND },
  ],
  'emergency-fund': [
    { title: 'six months of 2,500', args: { monthlyExpenses: 2500, currentSavings: 4000, monthlySaving: 500 }, expect: { data: { target: 15000, monthsCoveredNow: 1.6, stillToSave: 11000, monthsToTarget: 22 } }, source: HAND },
  ],
  'pay-raise-calculator': [
    { title: '4% on 60,000 with 3% inflation', args: { currentPay: 60000, raisePercent: 4, inflationPercent: 3 },
      expect: { data: { newPay: 62400, increase: 2400, before: { hourly: 28.85, monthly: 5000 }, after: { hourly: 30, monthly: 5200 }, realRaisePercent: 0.9709 } }, source: 'by hand: 1.04 / 1.03 - 1' },
    { title: 'raise from the new hourly rate', args: { currentPay: 25, period: 'hourly', newPay: 27 }, expect: { data: { raisePercent: 8, annualIncrease: 4160 } }, source: HAND },
  ],
  'overtime-calculator': [
    { title: '48 hours at 20 an hour', args: { hourlyRate: 20, hoursWorked: 48 }, expect: { data: { totalPay: 1040, overtimeHours: 8, overtimeRate: 30, overtimePay: 240 } }, source: HAND },
    { title: 'with double time after 60 hours', args: { hourlyRate: 22.5, hoursWorked: 62, doubleTimeAfter: 60 }, expect: { data: { totalPay: 1665, overtimeHours: 20, doubleTimeHours: 2, doubleTimePay: 90 } }, source: HAND },
  ],
};
