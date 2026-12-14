import type { Examples } from './types.ts';

const HAND = 'by hand';
const PY = 'Python decimal';
const PDF = 'application/pdf';

export const businessExamples: Examples = {
  // Documents
  'letterhead-maker': [
    { title: 'name, address, contact, footer and a short letter', args: { company: 'Northwind Joinery Ltd', tagline: 'Fitted furniture since 1998', address: '4 Mill Lane\nYork YO1 7AA', phone: '01904 555 012', email: 'hello@example.com', footer: 'Registered in England and Wales no. 01234567.', body: 'Dear Sam,\n\nThank you for your order.' },
      expect: { data: { file: 'northwind-joinery-ltd-letterhead.pdf', pages: 1, withBody: true }, files: { count: 1, type: PDF, pdfPages: 1, pdfText: ['Northwind Joinery Ltd', 'York YO1 7AA', 'Registered in England and Wales', 'Thank you for your order.'] } } },
    { title: 'a character the PDF fonts cannot draw', args: { company: 'Ōkami Studio' }, expect: { error: 'contains "Ō"' } },
  ],
  'statement-of-account': [
    { title: 'a payment set against the oldest invoice, aged at 31 October', args: { transactions: '2026-08-01, INV-101, invoice, 1000\n2026-09-05, INV-102, invoice, 750.50\n2026-09-10, PAY-77, payment, 600\n2026-10-20, INV-103, invoice, 300', statementDate: '2026-10-31', from: 'Northwind Joinery Ltd', to: 'Acme Builders' },
      expect: {
        contains: ['Balance due 1,450.50, of which 1,150.50 overdue'],
        data: { balance: 1450.5, overdue: 1150.5, ageing: { current: 300, '1-30 days': 750.5, '31-60 days': 0, '61-90 days': 400, 'over 90 days': 0 }, openInvoices: [{ reference: 'INV-101', due: '2026-08-31', daysOverdue: 61, outstanding: 400 }, { reference: 'INV-102', due: '2026-10-05', daysOverdue: 26, outstanding: 750.5 }, { reference: 'INV-103', due: '2026-11-19', daysOverdue: 0, outstanding: 300 }] },
        files: { count: 1, type: PDF, pdfText: ['STATEMENT OF ACCOUNT', 'INV-102', '1,450.50'] },
      }, source: 'by hand: due dates 30 days after each invoice; 600 paid off INV-101 first' },
    { title: 'a transaction after the statement date', args: { transactions: '2026-11-02, INV-9, invoice, 10', statementDate: '2026-10-31' }, expect: { error: 'on or before the statement date' } },
  ],
  'payment-reminder': [
    { title: 'a friendly first reminder', args: { yourName: 'Northwind Joinery Ltd', customerName: 'Ms Patel', invoiceNumber: 'INV-102', amount: 750.5, dueDate: '2026-10-05', letterDate: '2026-10-19' },
      expect: { contains: ['Subject: Reminder: invoice INV-102 is 14 days overdue', 'for £750.50 was due on 5 October 2026'], data: { daysOverdue: 14, amountDue: 750.5 } }, source: HAND },
    { title: 'a final notice with late interest', args: { stage: 'final', yourName: 'Northwind Joinery Ltd', customerName: 'Ms Patel', invoiceNumber: 'INV-102', amount: 750.5, dueDate: '2026-10-05', letterDate: '2026-11-20', lateInterest: 44.6, paymentDetails: 'Sort code 00-00-00, account 12345678' },
      expect: { contains: ['Final notice: invoice INV-102, 46 days overdue', 'Unless we receive £795.10 (including £44.60 of late payment interest and charges) by 27 November 2026', 'Sort code 00-00-00'], data: { daysOverdue: 46, amountDue: 795.1, payBy: '27 November 2026' } }, source: HAND },
    { title: 'a letter dated before the due date', args: { yourName: 'A', customerName: 'B', invoiceNumber: '1', amount: 10, dueDate: '2026-10-05', letterDate: '2026-10-01' }, expect: { error: 'on or after dueDate' } },
  ],
  'offer-letter': [
    { args: { company: 'Northwind Joinery Ltd', candidate: 'Sam Okafor', jobTitle: 'Workshop Assistant', startDate: '4 January 2027', salary: '£26,500 a year', letterDate: '11 December 2026', hours: '37.5 hours a week', benefits: 'Company pension\nTool allowance', conditions: 'Two satisfactory references', respondBy: '18 December 2026', signer: 'Priya Shah, Director' },
      expect: { contains: ['Dear Sam,', 'Pay: £26,500 a year', '- Tool allowance', 'This offer depends on:\n- Two satisfactory references', 'accept this offer by 18 December 2026', 'Sam Okafor'], data: { candidate: 'Sam Okafor', jobTitle: 'Workshop Assistant' } } },
  ],

  // Staff and payroll
  'gross-to-net-pay': [
    { title: 'a pension before tax, then tax and a fixed deduction', args: { grossPay: 3000, deductions: 'Pension, 5%, pre-tax\nIncome tax, 20%\nHealth plan, 45.50' },
      expect: { data: { grossPay: 3000, deductions: [{ label: 'Pension', amount: 150 }, { label: 'Income tax', amount: 570 }, { label: 'Health plan', amount: 45.5 }], totalDeductions: 765.5, netPay: 2234.5 } }, source: 'by hand: tax is 20% of 3000 - 150' },
    { title: 'a payroll run for two employees', args: { deductions: 'Pension, 5%, pre-tax\nIncome tax, 20%\nHealth plan, 45.50', employees: 'Ana, 3000\nBo, 2450.75' },
      expect: { data: { employees: [{ name: 'Ana', netPay: 2234.5 }, { name: 'Bo', grossPay: 2450.75, deductions: { Pension: 122.54, 'Income tax': 465.64, 'Health plan': 45.5 }, netPay: 1817.07 }], totals: { grossPay: 5450.75, netPay: 4051.57 } } }, source: 'Python decimal, ROUND_HALF_UP: 122.5375 and 465.642' },
    { title: 'deductions above the pay', args: { grossPay: 100, deductions: 'Rent, 150' }, expect: { error: 'more than the gross pay' } },
  ],
  'employer-cost': [
    { title: 'UK 2025-26: £40,000 salary', args: { salary: 40000, preset: 'uk-2025-26' },
      expect: { contains: ['Rates: UK, tax year 6 April 2025 to 5 April 2026'], data: { totalYearlyCost: 46262.8, items: [{ label: 'Employer National Insurance', amount: 5250 }, { label: 'Workplace pension (minimum)', amount: 1012.8 }], monthlyCost: 3855.23, hourlyCost: 22.24 } }, source: 'by hand: 15% of 35,000; 3% of 33,760' },
    { title: 'US 2025: Social Security stops at the wage base', args: { salary: 200000, preset: 'us-2025' },
      expect: { data: { totalYearlyCost: 213860.2, items: [{ label: 'Social Security', amount: 10918.2 }, { label: 'Medicare', amount: 2900 }, { label: 'FUTA', amount: 42 }] } }, source: 'by hand: 6.2% of 176,100; 1.45% of 200,000; 0.6% of 7,000' },
    { title: 'your own charges with a band and a fixed levy', args: { salary: 50000, charges: 'Social tax, 20%, above 10000, up to 40000\nLevy, 250' }, expect: { data: { totalYearlyCost: 56250, onTopPercent: 12.5, rates: 'your own' } }, source: HAND },
  ],
  'holiday-entitlement': [
    { title: 'three days a week', args: { daysPerWeek: 3 }, expect: { data: { entitlementDays: 16.8, capped: false } }, source: 'by hand: 3 × 5.6' },
    { title: 'six days a week hits the 28-day cap', args: { daysPerWeek: 6 }, expect: { data: { entitlementDays: 28, capped: true } }, source: HAND },
    { title: 'in hours', args: { basis: 'hours', daysPerWeek: 5, hoursPerWeek: 37.5 }, expect: { data: { entitlementDays: 28, entitlementHours: 210 } }, source: HAND },
    { title: 'starting on 1 October', args: { daysPerWeek: 5, startDate: '2026-10-01', leaveYearStart: '2026-01-01' }, expect: { data: { entitlementDays: 7.06, partYear: '92 of 365 days of the leave year' } }, source: 'by hand: 28 × 92 / 365 = 7.0575' },
    { title: 'irregular hours', args: { basis: 'irregular-hours', hoursWorked: 520 }, expect: { data: { holidayHours: 62.76 } }, source: 'by hand: 520 × 12.07%' },
  ],
  'fte-calculator': [
    { args: { hours: 'Ana, 40\nBo, 20\nCy, 30' }, expect: { data: { fte: 2.25, headcount: 3, totalHours: 90, people: [{ name: 'Ana', fte: 1 }, { name: 'Bo', fte: 0.5 }, { name: 'Cy', fte: 0.75 }] } }, source: HAND },
    { title: 'a 37.5-hour full-time week', args: { hours: '22.5\n15', fullTimeHours: 37.5 }, expect: { data: { fte: 1 } }, source: HAND },
  ],
  'meeting-cost': [
    { title: 'five people for 45 minutes, weekly', args: { attendees: 'Engineers, 60, 4\nManager, 80', minutes: 45, meetingsPerYear: 52 }, expect: { data: { costPerMeeting: 240, personHours: 3.75, costPerYear: 12480 } }, source: 'by hand: (4 × 60 + 80) × 0.75' },
    { title: 'salaries with 25% on-costs', args: { attendees: 'Team, 52000, 6', payIs: 'annual', minutes: 30, overheadPercent: 25 }, expect: { data: { costPerMeeting: 93.75, costPerMinute: 3.13 } }, source: 'by hand: 52,000 / 2,080 × 1.25 = 31.25 an hour' },
  ],
  'pro-rata-salary': [
    { args: { fullTimeSalary: 30000, hoursPerWeek: 22.5 }, expect: { data: { proRataSalary: 18000, fullTimeEquivalent: 0.6, monthly: 1500, weekly: 346.15, hourlyRate: 15.38 } }, source: 'by hand: 30,000 × 22.5 / 37.5' },
    { title: 'for 92 days of the year', args: { fullTimeSalary: 30000, hoursPerWeek: 22.5, daysEmployed: 92 }, expect: { data: { partYearPay: 4536.99 } }, source: 'by hand: 18,000 × 92 / 365' },
  ],
  'mileage-log': [
    { title: 'HMRC: past 10,000 miles the rate drops to 25p', args: { trips: '2026-04-14, Client visit Leeds, 86\n2026-05-02, Site survey, 10164' }, expect: { data: { totalDistance: 10250, claim: 4562.5 }, contains: ['HMRC approved mileage allowance payments', 'for trips in tax year 2026-27'] }, source: 'by hand: 10,000 × 0.45 + 250 × 0.25' },
    { title: 'HMRC with miles already claimed', args: { trips: '300', milesBefore: 9800 }, expect: { data: { claim: 115 } }, source: 'by hand: 200 × 0.45 + 100 × 0.25' },
    { title: 'IRS 2025', args: { trips: 'Visit, 120\nVisit, 80.5', scheme: 'us-irs-2025' }, expect: { data: { totalDistance: 200.5, claim: 140.35 } }, source: 'by hand: 200.5 × 0.70' },
  ],

  // Start-up and SaaS metrics
  'ltv-cac': [
    { args: { monthlyRevenuePerCustomer: 100, grossMarginPercent: 80, monthlyChurnPercent: 2, cac: 1200 }, expect: { data: { customerLifetimeMonths: 50, ltv: 4000, ltvToCac: 3.33, cacPaybackMonths: 15 } }, source: 'by hand: 100 × 0.8 / 0.02' },
  ],
  'churn-rate': [
    { title: 'a month, with revenue retention', args: { customersAtStart: 500, customersAtEnd: 520, newCustomers: 60, startingMrr: 50000, expansionMrr: 4000, contractionMrr: 1000, churnedMrr: 2500 },
      expect: { data: { customersLost: 40, churnPercent: 8, retentionPercent: 92, annualChurnPercent: 63.23, grossRevenueRetentionPercent: 93, netRevenueRetentionPercent: 101 } }, source: 'by hand: 1 - 0.92^12 = 0.63230' },
    { title: 'six months converted to a monthly rate', args: { customersAtStart: 1000, customersLost: 150, periodMonths: 6 }, expect: { data: { churnPercent: 15, monthlyChurnPercent: 2.67, annualChurnPercent: 27.75 } }, source: 'by hand: 1 - 0.85^(1/6); 1 - 0.85^2' },
  ],
  'mrr-arr': [
    { args: { subscriptions: 'Basic, 10, monthly, 120\nPro, 290, annual, 40\nTeam, 75, quarterly, 8' }, expect: { data: { mrr: 2366.67, arr: 28400, customers: 168, arpa: 14.09 } }, source: 'by hand: (14,400 + 11,600 + 2,400) / 12' },
  ],
  'burn-runway': [
    { title: 'a steady burn', args: { cash: 600000, monthlyExpenses: 80000, monthlyRevenue: 30000, startMonth: '2027-01' }, expect: { data: { netBurnFirstMonth: 50000, runwayMonths: 12, lastFundedMonth: '2027-12', cashRunsOutIn: '2028-01' } }, source: HAND },
    { title: 'revenue growing 10% a month', args: { cash: 500000, monthlyExpenses: 90000, monthlyRevenue: 20000, revenueGrowthPercent: 10, startMonth: '2027-01' }, expect: { data: { runwayMonths: 8.18, lastFundedMonth: '2027-08', cashRunsOutIn: '2027-09' } }, source: 'Python decimal, month by month' },
  ],
  'cap-table': [
    { title: 'seed with a 10% pool, then a Series A with a 12% pool', args: { holders: 'Asha, 6000000\nBen, 4000000', rounds: 'Seed, 1000000, 4000000, 10\nSeries A, 5000000, 20000000, 12' },
      expect: { data: {
        rounds: [{ round: 'Seed', pricePerShare: 0.35, newShares: 2857143, poolSharesAdded: 1428572, postMoney: 5000000 }, { round: 'Series A', pricePerShare: 1.322222, newShares: 3781512, poolSharesAdded: 840336 }],
        holders: [{ name: 'Asha', shares: 6000000, percent: 31.7333 }, { name: 'Ben', shares: 4000000, percent: 21.1556 }, { name: 'Option pool', shares: 2268908, percent: 12 }, { name: 'Seed', shares: 2857143, percent: 15.1111 }, { name: 'Series A', shares: 3781512, percent: 20 }],
        totalShares: 18907563,
      } }, source: 'Python fractions: pool X = (pS - P(1 - f)) / (1 - f - p) rounded up, investor shares rounded down' },
  ],
  'equity-split': [
    { args: { factors: 'Idea, 20\nTime, 50\nCapital, 30', scores: 'Asha: 8, 10, 0\nBen: 2, 5, 10' }, expect: { data: { split: [{ name: 'Asha', percent: 49.33 }, { name: 'Ben', percent: 50.67 }] } }, source: 'by hand: Asha 16 + 33.33 + 0' },
    { title: 'a score missing', args: { factors: 'Idea, 20\nTime, 50', scores: 'Asha: 8\nBen: 2, 5' }, expect: { error: 'give one for each of the 2 factors' } },
  ],

  // Stock, cash and customers
  'inventory-turnover': [
    { args: { costOfGoodsSold: 500000, beginningInventory: 90000, endingInventory: 110000 }, expect: { data: { averageInventory: 100000, inventoryTurnover: 5, daysInventoryOutstanding: 73 } }, source: HAND },
  ],
  'reorder-point': [
    { title: 'typed safety stock, with EOQ', args: { dailyDemand: 40, leadTimeDays: 7, safetyStock: 60, annualDemand: 14600, orderCost: 50, holdingCostPerUnit: 2 }, expect: { data: { reorderPoint: 340, economicOrderQuantity: 854.4, orderQuantity: 854 } }, source: 'by hand: √(2 × 14,600 × 50 / 2)' },
    { title: 'safety stock for a 95% service level', args: { dailyDemand: 20, leadTimeDays: 9, demandStdDev: 8, serviceLevelPercent: 95 }, expect: { data: { safetyStock: 40, reorderPoint: 220, zScore: 1.6449 } }, source: 'by hand: 1.6449 × 8 × 3 = 39.5, rounded up' },
  ],
  'dso-calculator': [
    { args: { accountsReceivable: 125000, creditSales: 1000000, inventory: 80000, accountsPayable: 60000, costOfGoodsSold: 600000 }, expect: { data: { dsoDays: 45.63, dioDays: 48.67, dpoDays: 36.5, cashConversionCycleDays: 57.79 } }, source: 'by hand: 125,000 / 1,000,000 × 365 = 45.625' },
  ],
  'cpa-calculator': [
    { args: { cost: 2500, conversions: 40, leads: 200, clicks: 5000 }, expect: { data: { cpa: 62.5, cpl: 12.5, leadToConversionPercent: 20, conversionRatePercent: 0.8 } }, source: HAND },
  ],
  'nps-calculator': [
    { title: 'ten answers', args: { scores: '10 9 9 8 7 6 3 10 9 5' }, expect: { data: { nps: 20, promoters: 5, passives: 2, detractors: 3, marginOfError95: 54.03 } }, source: 'by hand: 50% - 30%' },
    { title: 'counts', args: { promoters: 120, passives: 50, detractors: 30 }, expect: { data: { nps: 45, responses: 200, marginOfError95: 10.25 } }, source: 'by hand: 1.96 × √((0.75 - 0.45²) / 200)' },
    { title: 'a score of 11', args: { scores: '9 11' }, expect: { error: 'not a score from 0 to 10' } },
  ],
  'sku-generator': [
    { args: { base: 'TSH', options: 'Colour: Red, Navy Blue=NVY\nSize: S, M' }, expect: { text: 'sku,Colour,Size\nTSH-RED-S,Red,S\nTSH-RED-M,Red,M\nTSH-NVY-S,Navy Blue,S\nTSH-NVY-M,Navy Blue,M', data: { count: 4 } } },
    { title: 'a product name and two-word values', args: { base: 'Linen shirt', options: 'Colour: Black, Light Blue\nSize: XS, XL' }, expect: { data: { skus: [{ sku: 'LSH-BLA-XS' }, { sku: 'LSH-BLA-XL' }, { sku: 'LSH-LBL-XS' }, { sku: 'LSH-LBL-XL' }] } } },
    { title: 'two values that give the same code', args: { base: 'TSH', options: 'Colour: Green, Grey' }, expect: { error: '"Green" and "Grey" both give GRE' } },
  ],
  'cash-counter': [
    { title: 'a till £1.60 over', args: { counts: '20 x 12\n10 x 7\n5 x 4\n1 x 9\n0.2 x 13', currency: 'GBP', expected: 340 }, expect: { data: { total: 341.6, pieces: 45, difference: 1.6, status: 'over' }, contains: ['The till is over by 1.60.'] }, source: HAND },
    { title: 'a coin that is not British', args: { counts: '0.25 x 3', currency: 'GBP' }, expect: { error: '0.25 is not among the GBP notes and coins' } },
  ],
  'late-fee-calculator': [
    { title: 'UK statutory interest at a 4% base rate', args: { amount: 5000, dueDate: '2026-03-01', paidDate: '2026-05-30', rule: 'uk-statutory', referenceRatePercent: 4 }, expect: { data: { daysLate: 90, annualRatePercent: 12, interest: 147.95, compensation: 70, totalClaim: 5217.95 } }, source: 'by hand: 5,000 × 12% × 90 / 365 = 147.945' },
    { title: 'your own rate', args: { amount: 1200, dueDate: '2026-01-15', paidDate: '2026-03-01', annualRatePercent: 18 }, expect: { data: { daysLate: 45, interest: 26.63 } }, source: 'by hand: 1,200 × 18% × 45 / 365 = 26.630' },
  ],
  'incoterms-reference': [
    { args: { rule: 'FOB' }, expect: { contains: ['FOB: Free on Board (Incoterms 2020)', 'risk passes to the buyer: when the goods are on board the ship at the port of shipment'], data: { code: 'FOB', exportClearance: 'seller', importClearance: 'buyer' } } },
    { title: 'all eleven rules', args: {}, expect: { contains: ['DDP: Delivered Duty Paid (any transport)', 'export clearance: seller; import clearance and duties: seller', 'CIF: Cost, Insurance and Freight (sea and inland waterway)'] } },
  ],

  // Payments and IDs
  'sepa-qr': [
    { args: { name: 'Example Bakery GmbH', iban: 'DE89 3704 0044 0532 0130 00', amount: 12.3, text: 'Invoice 2026-041' },
      expect: { matches: '^<svg', data: { payload: 'BCD\n002\n1\nSCT\n\nExample Bakery GmbH\nDE89370400440532013000\nEUR12.30\n\n\nInvoice 2026-041', amount: 'EUR12.30', version: 6 } }, source: 'EPC069-12; decoded with qr-scanner' },
    { title: 'an IBAN with a typing mistake', args: { name: 'Example', iban: 'DE89370400440532013001' }, expect: { error: 'mod 97 check failed' } },
  ],
  'swiss-qr-bill': [
    { title: 'QR-IBAN with a QR reference (the SIX example)', args: { iban: 'CH44 3199 9123 0008 8901 2', creditorName: 'Robert Schneider AG', creditorStreet: 'Rue du Lac', creditorBuildingNumber: '1268', creditorPostcode: '2501', creditorTown: 'Biel', amount: 1949.75, reference: '210000000003139471430009017', message: 'Order of 15 June 2026' },
      expect: { matches: '^<svg', data: { payload: 'SPC\n0200\n1\nCH4431999123000889012\nS\nRobert Schneider AG\nRue du Lac\n1268\n2501\nBiel\nCH\n\n\n\n\n\n\n\n1949.75\nCHF\n\n\n\n\n\n\n\nQRR\n210000000003139471430009017\nOrder of 15 June 2026\nEPD', referenceType: 'QRR', qrIban: true } }, source: 'Swiss Payment Standards IG QR-bill 2.3; decoded with qr-scanner' },
    { title: 'an IBAN with an RF reference', args: { iban: 'CH5604835012345678009', creditorName: 'Muster Krankenkasse', creditorPostcode: '3001', creditorTown: 'Bern', reference: 'RF18539007547034' }, expect: { data: { referenceType: 'SCOR', qrIban: false } } },
    { title: 'a QR-IBAN without a QR reference', args: { iban: 'CH4431999123000889012', creditorName: 'A', creditorPostcode: '1000', creditorTown: 'Lausanne' }, expect: { error: 'A QR-IBAN needs a 27-digit QR reference' } },
  ],
  'bic-validator': [
    { args: { bic: 'deut de ff 500' }, expect: { data: { valid: true, bic: 'DEUTDEFF500', bankCode: 'DEUT', country: 'DE', countryName: 'Germany', location: 'FF', branch: '500' } } },
    { title: 'an unknown country', args: { bic: 'ABCDZZ12' }, expect: { data: { valid: false, problem: 'ZZ is not an ISO 3166 country code' } } },
    { title: 'a digit in the country code', args: { bic: 'DEUT1EFF' }, expect: { data: { valid: false } } },
  ],
  'routing-number-validator': [
    { args: { routingNumber: '011000015' }, expect: { data: { valid: true, checksum: 'passed', prefix: 'primary, Federal Reserve district of Boston' } }, source: 'by hand: 3 × 0 + 7 × 2 + 6 = 20' },
    { title: 'a thrift institution', args: { routingNumber: '322271627' }, expect: { data: { valid: true, prefix: 'thrift institution, Federal Reserve district of San Francisco' } } },
    { title: 'a wrong last digit', args: { routingNumber: '021000022' }, expect: { data: { valid: false, checksum: 'failed', checkDigit: 1 } } },
  ],
  'vat-number-format': [
    { title: 'Germany (ISO 7064 MOD 11,10)', args: { vatNumber: 'DE136695976' }, expect: { data: { valid: true, country: 'Germany', checksum: 'passed' } } },
    { title: 'one digit changed', args: { vatNumber: 'DE136695977' }, expect: { data: { valid: false, checksum: 'failed' } } },
    { title: 'the Netherlands, with dots and spaces', args: { vatNumber: 'NL 8057.34.958.B01' }, expect: { data: { valid: true, vatNumber: 'NL805734958B01' } } },
    { title: 'Ireland', args: { vatNumber: 'IE6388047V' }, expect: { data: { valid: true, checksum: 'passed' } }, source: 'by hand: 183 mod 23 = 22, V' },
    { title: 'Spain: format only', args: { vatNumber: 'ESB12345678' }, expect: { data: { valid: true, checksum: 'not checked for this country' } } },
    { title: 'not an EU prefix', args: { vatNumber: 'XX123' }, expect: { data: { valid: false } } },
  ],
  'gstin-validator': [
    { args: { code: '27AAPFU0939F1ZV' }, expect: { data: { valid: true, kind: 'GSTIN', state: '27 Maharashtra', pan: 'AAPFU0939F', holderType: 'firm or LLP', checkCharacter: 'passed' } } },
    { title: 'a wrong check character', args: { code: '27AAPFU0939F1ZW' }, expect: { data: { valid: false, problem: 'The check character should be V, not W' } } },
    { title: 'a PAN', args: { code: 'aapfu0939f' }, expect: { data: { valid: true, kind: 'PAN', holderType: 'firm or LLP' } } },
  ],

  // Pay, tax and savings
  'take-home-pay': [
    { title: 'UK 2025-26, £40,000', args: { grossAnnual: 40000, rates: 'uk-2025-26' }, expect: { data: { incomeTax: 5486, nationalInsurance: 2194.4, netAnnual: 32319.6, netMonthly: 2693.3, marginalRatePercent: 28 }, contains: ['Rates: UK (England, Wales and Northern Ireland), tax year 6 April 2025 to 5 April 2026', 'not tax advice'] }, source: 'by hand: 27,430 × 20%; 27,430 × 8%' },
    { title: 'UK 2025-26, £110,000: the personal allowance tapers', args: { grossAnnual: 110000, rates: 'uk-2025-26' }, expect: { data: { incomeTax: 33432, nationalInsurance: 4210.6, netAnnual: 72357.4, marginalRatePercent: 62 } }, source: 'by hand: allowance 7,570; 37,700 × 20% + 64,730 × 40%' },
    { title: 'UK 2025-26, £150,000', args: { grossAnnual: 150000, rates: 'uk-2025-26' }, expect: { data: { incomeTax: 53703 } }, source: 'by hand: 7,540 + 34,976 + 11,187' },
    { title: 'Scotland 2025-26, £40,000', args: { grossAnnual: 40000, rates: 'uk-scotland-2025-26' }, expect: { data: { incomeTax: 5582.82, netAnnual: 32222.78 } }, source: 'by hand: 2,827 × 19% + 12,094 × 20% + 12,509 × 21%' },
    { title: 'India new regime 2025-26, ₹15 lakh', args: { grossAnnual: 1500000, rates: 'india-new-2025-26' }, expect: { data: { incomeTax: 93750, healthAndEducationCess: 3750, netAnnual: 1402500 } }, source: 'by hand: taxable 14,25,000; 20,000 + 40,000 + 33,750' },
    { title: 'India: no tax up to ₹12 lakh of taxable income', args: { grossAnnual: 1275000, rates: 'india-new-2025-26' }, expect: { data: { incomeTax: 0, netAnnual: 1275000 } }, source: 'section 87A rebate' },
    { title: 'India: marginal relief just above ₹12 lakh', args: { grossAnnual: 1300000, rates: 'india-new-2025-26' }, expect: { data: { incomeTax: 25000, healthAndEducationCess: 1000 } }, source: 'by hand: tax capped at the 25,000 of income over 12 lakh' },
    { title: 'India: surcharge with marginal relief above ₹50 lakh', args: { grossAnnual: 5100000, rates: 'india-new-2025-26' }, expect: { data: { incomeTax: 1087500, surcharge: 17500, healthAndEducationCess: 44200 } }, source: 'by hand: 10,80,000 + 25,000 - 10,87,500' },
    { title: 'your own bands', args: { grossAnnual: 50000, taxBands: '10000, 0\n40000, 20\nabove, 40', contributionBands: '8000, 0\nabove, 10' }, expect: { data: { incomeTax: 10000, contributions: 4200, netAnnual: 35800, rates: 'your own bands' } }, source: HAND },
    { title: 'bands out of order', args: { grossAnnual: 50000, taxBands: '40000, 20\n10000, 0' }, expect: { error: 'each threshold must be above the one before' } },
  ],
  'stamp-duty-calculator': [
    { title: 'England, £400,000 home', args: { price: 400000 }, expect: { data: { tax: 10000, effectiveRatePercent: 2.5 }, contains: ['rates from 1 April 2025'] }, source: 'by hand: 125,000 × 2% + 150,000 × 5%' },
    { title: 'England, first-time buyer', args: { price: 400000, buyer: 'first-time' }, expect: { data: { tax: 5000 } }, source: HAND },
    { title: 'England, first-time buyer above £500,000 pays the standard rates', args: { price: 550000, buyer: 'first-time' }, expect: { data: { tax: 17500 } }, source: HAND },
    { title: 'England, additional home', args: { price: 400000, buyer: 'additional-home' }, expect: { data: { tax: 30000 } }, source: 'by hand: 10,000 + 5% × 400,000' },
    { title: 'England, non-resident', args: { price: 400000, nonResident: true }, expect: { data: { tax: 18000 } }, source: HAND },
    { title: 'Scotland, LBTT', args: { price: 300000, nation: 'scotland' }, expect: { data: { tax: 4600 } }, source: HAND },
    { title: 'Scotland, additional home pays the 8% supplement', args: { price: 300000, nation: 'scotland', buyer: 'additional-home' }, expect: { data: { tax: 28600, supplement: 24000 } }, source: HAND },
    { title: 'Wales, higher rates', args: { price: 300000, nation: 'wales', buyer: 'additional-home' }, expect: { data: { tax: 19950 } }, source: 'by hand: 9,000 + 5,950 + 5,000' },
    { title: 'England, non-residential', args: { price: 300000, propertyType: 'non-residential' }, expect: { data: { tax: 4500 } }, source: HAND },
  ],
  'rd-calculator': [
    { args: { monthlyDeposit: 5000, annualRatePercent: 7, months: 12 }, expect: { data: { maturityValue: 62310.66, totalDeposited: 60000, interestEarned: 2310.66 } }, source: 'Python decimal: Σ 5000 × 1.0175^(k/3), k = 1..12' },
    { title: 'five years', args: { monthlyDeposit: 1000, annualRatePercent: 6.5, months: 60 }, expect: { data: { maturityValue: 70990.82 } }, source: PY },
  ],
  'ppf-calculator': [
    { title: '₹1.5 lakh before 5 April each year for 15 years', args: { yearlyDeposit: 150000 }, expect: { data: { maturityValue: 4068209.23, totalDeposited: 2250000, interestEarned: 1818209.23 } }, source: PY },
    { title: 'monthly deposits', args: { yearlyDeposit: 120000, depositTiming: 'monthly-by-5th' }, expect: { data: { maturityValue: 3155679.38, totalDeposited: 1800000 }, contains: ['1     120,000.00    4,615.00    124,615.00'] }, source: 'by hand, year 1: 10,000 × (1 + ... + 12) × 7.1% / 12 = 4,615' },
    { title: 'over the yearly limit', args: { yearlyDeposit: 200000 }, expect: { error: 'from 500 to 1,50,000' } },
  ],
  'epf-calculator': [
    { title: 'two years at ₹30,000 basic', args: { monthlyBasic: 30000, currentAge: 30, retirementAge: 32 }, expect: { data: { balanceAtRetirement: 154312.86, yourContributions: 86400, employerContributions: 56400, toPensionSchemeEps: 30000, yearly: [{ age: 31, balance: 74099.81 }, { age: 32, balance: 154312.86 }] } }, source: 'by hand, year 1: 5,950 a month; 66 × 5,950 × 8.25% / 12 = 2,699.81' },
  ],
  'gratuity-calculator': [
    { title: '10 years 7 months counts as 11', args: { monthlySalary: 60000, years: 10, months: 7 }, expect: { data: { gratuity: 380769.23, yearsCounted: 11, taxable: 0 } }, source: 'by hand: 60,000 × 15 × 11 / 26' },
    { title: 'an employer outside the Act', args: { monthlySalary: 60000, years: 10, months: 7, coveredByAct: false }, expect: { data: { gratuity: 300000, yearsCounted: 10 } }, source: HAND },
    { title: 'above the ₹20 lakh tax-free limit', args: { monthlySalary: 400000, years: 25 }, expect: { data: { gratuity: 5769230.77, taxExempt: 2000000, taxable: 3769230.77 } }, source: HAND },
  ],
  'hra-calculator': [
    { title: 'metro, limited by rent', args: { basicSalary: 600000, hraReceived: 240000, rentPaid: 216000, city: 'metro' }, expect: { data: { exemptHra: 156000, taxableHra: 84000, limitedBy: 'rent paid minus 10% of salary' } }, source: 'by hand: 216,000 - 60,000' },
    { title: 'non-metro, limited by HRA received', args: { basicSalary: 600000, hraReceived: 180000, rentPaid: 360000 }, expect: { data: { exemptHra: 180000, taxableHra: 0, limitedBy: 'HRA received' } }, source: HAND },
  ],
  'loan-comparison': [
    { title: 'a lower rate with a fee can cost more', args: { amount: 20000, rateA: 6.9, monthsA: 60, rateB: 5.9, monthsB: 60, feesB: 800 },
      expect: { data: { a: { monthlyPayment: 395.08, totalInterest: 3704.9, totalCost: 3704.9, aprPercent: 6.9 }, b: { monthlyPayment: 385.73, totalInterest: 3143.54, totalCost: 3943.54, aprPercent: 7.609 }, cheaper: 'A', saving: 238.64 } }, source: 'Python decimal, month-by-month schedule rounded to the cent' },
  ],
  'crypto-profit': [
    { title: '1,000 in at 40,000, out at 50,000, 0.1% fees', args: { buyPrice: 40000, sellPrice: 50000, investment: 1000, buyFeePercent: 0.1, sellFeePercent: 0.1 }, expect: { data: { coins: 0.024975, buyFee: 1, sellFee: 1.25, proceeds: 1247.5, profit: 247.5, roiPercent: 24.75, breakEvenPrice: 40080.12 } }, source: 'by hand: 999 / 40,000 coins' },
    { title: 'a loss', args: { buyPrice: 2500, sellPrice: 2100, quantity: 1.5 }, expect: { data: { totalCost: 3750, profit: -600, roiPercent: -16 } }, source: HAND },
    { title: 'both quantity and investment', args: { buyPrice: 1, sellPrice: 2, quantity: 1, investment: 1 }, expect: { error: 'exactly one of quantity or investment' } },
  ],
};
