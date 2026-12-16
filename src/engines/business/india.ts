// Indian savings and salary rules: recurring deposits, PPF, EPF, gratuity and the HRA exemption.
import type { Engine } from '../../registry.ts';
import { need, num as numParam } from '../calc/util.ts';
import { ONE, cents, centsTimes, div, fromCents, fx, money, mul, num, perPeriod, powReal, table, toCents, type Cents } from '../money/fixed.ts';
import { ESTIMATE, percentOf } from './shared.ts';

// ----- recurring deposit -----

export const rdCalculator: Engine = {
  id: 'india-rd',
  formula: {
    title: 'Interest added quarterly',
    when: { compounding: 'quarterly' },
    lines: ['M = P × x × (x^n − 1) ÷ (x − 1)', 'x = (1 + R ÷ 100 ÷ 4)^(4 ÷ 12)'],
    where: { M: 'the maturity value', P: 'the amount paid in each month', x: 'the growth of the deposit over one month', R: 'the interest rate in percent a year', n: 'the term in months' },
    assumes: [
      'Interest is added 4 times a year, as most Indian banks do; for another number of times, put it in place of both 4s.',
      'Each instalment earns interest from the month it is paid in until maturity.',
      'With no interest (R = 0) the maturity value is P × n; tax deducted at source is left out.',
    ],
    inputs: { P: 'monthlyDeposit', R: 'annualRatePercent', n: 'months' },
    results: { M: 'maturityValue' },
    within: 0.005,
    cases: [{ monthlyDeposit: 5000, annualRatePercent: 7, months: 12 }, { monthlyDeposit: 1000, annualRatePercent: 6.5, months: 60 }],
    covers: (args) => args.annualRatePercent > 0,
  },
  params: {
    monthlyDeposit: numParam('Amount paid in each month.'),
    annualRatePercent: numParam('Interest rate a year in percent, as the bank quotes it.'),
    months: numParam('Term in months, such as 12, 24 or 60.'),
    compounding: { type: 'enum', values: ['quarterly', 'monthly', 'yearly'], default: 'quarterly', description: 'How often interest is added; most Indian banks compound recurring deposits quarterly.' },
  },
  run({ monthlyDeposit, annualRatePercent, months, compounding }) {
    const each = cents(monthlyDeposit, 'monthlyDeposit');
    need(each > 0n, '"monthlyDeposit" must be greater than 0');
    need(Number.isInteger(months) && months >= 1 && months <= 600, '"months" must be a whole number from 1 to 600');
    need(annualRatePercent >= 0 && annualRatePercent <= 50, '"annualRatePercent" must be from 0 to 50');
    const perYear = compounding === 'monthly' ? 12 : compounding === 'yearly' ? 1 : 4;
    const growth = ONE + fx(annualRatePercent) / 100n / BigInt(perYear);
    // The instalment paid k months before maturity grows for k/12 of a year, compounding perYear times a year.
    let maturity = 0n;
    for (let k = 1; k <= months; k++) maturity += mul(fromCents(each), powReal(growth, (k * perYear) / 12));
    const total = toCents(maturity);
    const paid = each * BigInt(months);
    const note = 'Before any tax deducted at source (TDS) on the interest.';
    return {
      text: [`maturity value: ${money(total)}`, `total deposited: ${money(paid)}`, `interest earned: ${money(total - paid)}`, '', note].join('\n'),
      data: { maturityValue: num(total), totalDeposited: num(paid), interestEarned: num(total - paid), note },
    };
  },
};

// ----- PPF -----

export const ppfCalculator: Engine = {
  id: 'india-ppf',
  formula: [
    {
      title: 'A year’s interest, with one deposit by 5 April',
      when: { depositTiming: 'yearly-by-5-april' },
      lines: ['new = B + D + I', 'I = (B + D) × R ÷ 100'],
      where: { new: 'the balance at the end of the year', I: 'the interest for the year', B: 'the balance at the start of the year', D: 'the amount paid in each year', R: 'the interest rate in percent a year' },
      assumes: [
        'A deposit made by 5 April earns interest for the whole year, which is added at the year end.',
        'Each year’s interest is rounded to the paisa, and the maturity value comes from repeating this for every year.',
        'The same rate applies every year; the government sets the real rate each quarter.',
      ],
      inputs: { B: 'data:yearly.0.balance', D: 'yearlyDeposit', R: 'annualRatePercent' },
      results: { new: 'yearly.1.balance', I: 'yearly.1.interest' },
      within: 0.005,
      cases: [{ yearlyDeposit: 150000 }, { yearlyDeposit: 64000, years: 20, annualRatePercent: 7.9 }],
    },
    {
      title: 'A year’s interest, with a deposit by the 5th of each month',
      when: { depositTiming: 'monthly-by-5th' },
      lines: ['new = B + D + I', 'I = (B + D × 6.5 ÷ 12) × R ÷ 100'],
      where: { new: 'the balance at the end of the year', I: 'the interest for the year', B: 'the balance at the start of the year', D: 'the amount paid in over the year, in twelve equal parts', R: 'the interest rate in percent a year' },
      assumes: [
        'Each month’s interest is on the lowest balance from the 5th to the month end, and the year’s interest is added at the year end.',
        'The twelve deposits earn 12, 11, and so on down to 1 month of interest: 6.5 months each on average.',
      ],
      inputs: { B: 'data:yearly.0.balance', D: 'yearlyDeposit', R: 'annualRatePercent' },
      results: { new: 'yearly.1.balance', I: 'yearly.1.interest' },
      within: 0.005,
      cases: [{ yearlyDeposit: 120000, depositTiming: 'monthly-by-5th' }, { yearlyDeposit: 60000, depositTiming: 'monthly-by-5th', years: 20, annualRatePercent: 7.9 }],
    },
  ],
  params: {
    yearlyDeposit: numParam('Amount paid in each financial year: from ₹500 to ₹1,50,000.'),
    years: numParam('Years: 15 for the full term, or 20, 25 and so on with five-year extensions.', 15),
    annualRatePercent: numParam('Interest rate a year in percent. The government sets it each quarter; 7.1% has applied since April 2020.', 7.1),
    depositTiming: { type: 'enum', values: ['yearly-by-5-april', 'monthly-by-5th'], default: 'yearly-by-5-april', description: 'One deposit before 5 April each year (earns the full year\'s interest), or a twelfth of it before the 5th of each month.', valueLabels: { 'yearly-by-5-april': 'Yearly, before 5 April', 'monthly-by-5th': 'Monthly, before the 5th' } },
  },
  run({ yearlyDeposit, years, annualRatePercent, depositTiming }) {
    const deposit = cents(yearlyDeposit, 'yearlyDeposit');
    need(deposit >= 50000n && deposit <= 15000000n, '"yearlyDeposit" must be from 500 to 1,50,000 (the PPF limits for a financial year)');
    need(Number.isInteger(years) && years >= 15 && years <= 50 && years % 5 === 0, '"years" must be 15, or 15 plus whole five-year extensions (20, 25, ...)');
    need(annualRatePercent >= 0 && annualRatePercent <= 20, '"annualRatePercent" must be from 0 to 20');
    const monthlyRate = perPeriod(fx(annualRatePercent), 1200);
    const monthly = depositTiming === 'monthly-by-5th';
    if (monthly) need(deposit % 12n === 0n, 'For monthly deposits, give a yearly amount that splits into 12 equal amounts in paise');
    let balance = 0n;
    let paidIn = 0n;
    const rows: string[][] = [];
    const yearly: { year: number; deposited: number; interest: number; balance: number }[] = [];
    for (let y = 1; y <= years; y++) {
      // Interest is worked out monthly on the lowest balance between the 5th and the month end, and added at the year end.
      // The sum of the twelve monthly balances times rate / 12, exact, rounded to the paisa once.
      let balances = 0n;
      for (let m = 1; m <= 12; m++) {
        if (monthly) balance += deposit / 12n;
        else if (m === 1) balance += deposit;
        balances += balance;
      }
      paidIn += deposit;
      const credited = centsTimes(balances, monthlyRate);
      balance += credited;
      rows.push([String(y), money(deposit), money(credited), money(balance)]);
      yearly.push({ year: y, deposited: num(deposit), interest: num(credited), balance: num(balance) });
    }
    return {
      text: [`maturity value: ${money(balance)}`, `total deposited: ${money(paidIn)}`, `interest earned: ${money(balance - paidIn)}`, '', table(['year', 'deposit', 'interest', 'balance'], rows), '',
        `At ${annualRatePercent}% for all ${years} years; the real rate changes each quarter. Interest is tax-free; the deposit can be claimed under section 80C in the old tax regime.`].join('\n'),
      data: { maturityValue: num(balance), totalDeposited: num(paidIn), interestEarned: num(balance - paidIn), yearly },
    };
  },
};

// ----- EPF -----

export const epfCalculator: Engine = {
  id: 'india-epf',
  formula: [
    {
      title: 'Contributions, with no pay rise',
      lines: ['own = 12 × Y × round(B × e ÷ 100)', 'employer = 12 × Y × round(B × 12 ÷ 100) − EPS', 'EPS = 12 × Y × round(min(B, 15000) × 8.33 ÷ 100)', 'Y = r − a'],
      where: {
        own: 'what you pay in until retirement', employer: 'what the employer pays into the EPF until retirement', EPS: 'what the employer pays into the pension scheme instead',
        B: 'the basic pay plus dearness allowance for a month', e: 'your contribution in percent of that pay', Y: 'the years until retirement', r: 'the retirement age', a: 'the age now',
      },
      assumes: [
        'Each month’s contribution is rounded to the rupee.',
        'Of the employer’s 12%, 8.33% of pay up to ₹15,000 a month goes to the pension scheme (EPS) and is not part of the EPF balance.',
        'With a yearly pay rise, each year’s contributions follow that year’s pay.',
      ],
      inputs: { B: 'monthlyBasic', e: 'employeePercent', r: 'retirementAge', a: 'currentAge' },
      results: { own: 'yourContributions', employer: 'employerContributions', EPS: 'toPensionSchemeEps' },
      cases: [{ monthlyBasic: 30000, currentAge: 30, retirementAge: 32 }, { monthlyBasic: 12400, currentAge: 41, employeePercent: 15 }],
      covers: (args) => args.salaryIncreasePercent === 0,
    },
    {
      title: 'The balance after the first year',
      lines: ['balance = S + 12 × c + (12 × S + 66 × c) × R ÷ 1200', 'c = round(B × e ÷ 100) + round(B × 12 ÷ 100) − round(min(B, 15000) × 8.33 ÷ 100)'],
      where: {
        balance: 'the EPF balance after one year', S: 'the EPF balance now', c: 'what goes into the EPF each month, from you and the employer together',
        R: 'the EPF interest rate in percent a year', B: 'the basic pay plus dearness allowance for a month', e: 'your contribution in percent of that pay',
      },
      assumes: [
        'A month’s interest is its opening balance times R ÷ 1200, and the twelve are added at the year end.',
        'Over a year the twelve opening balances add up to 12 × S + 66 × c.',
        'Each later year is worked out the same way from the balance before it.',
      ],
      inputs: { S: 'currentBalance', R: 'annualRatePercent', B: 'monthlyBasic', e: 'employeePercent' },
      results: { balance: 'yearly.0.balance' },
      within: 0.005,
      cases: [{ monthlyBasic: 30000, currentAge: 30, retirementAge: 32 }, { monthlyBasic: 12400, currentAge: 41, employeePercent: 15, currentBalance: 285000, annualRatePercent: 8.1 }],
    },
  ],
  params: {
    monthlyBasic: numParam('Basic pay plus dearness allowance per month.'),
    currentAge: numParam('Your age now, in whole years.'),
    retirementAge: numParam('Age you will retire at.', 58),
    currentBalance: numParam('EPF balance today.', 0),
    salaryIncreasePercent: numParam('Pay rise each year in percent.', 0),
    annualRatePercent: numParam('EPF interest rate a year in percent; 8.25% was declared for 2024-25.', 8.25),
    employeePercent: numParam('Your contribution in percent of basic pay.', 12),
  },
  run({ monthlyBasic, currentAge, retirementAge, currentBalance, salaryIncreasePercent, annualRatePercent, employeePercent }) {
    let basic = cents(monthlyBasic, 'monthlyBasic');
    need(basic > 0n, '"monthlyBasic" must be greater than 0');
    need(Number.isInteger(currentAge) && Number.isInteger(retirementAge) && currentAge >= 15 && retirementAge > currentAge && retirementAge <= 75, 'Ages must be whole numbers, with retirementAge above currentAge and at most 75');
    need(employeePercent >= 10 && employeePercent <= 100, '"employeePercent" must be from 10 to 100');
    need(annualRatePercent >= 0 && annualRatePercent <= 20 && salaryIncreasePercent >= 0 && salaryIncreasePercent <= 50, 'Rates must be in a sensible range');
    const rupee = (c: Cents): Cents => ((c + 50n) / 100n) * 100n;
    let balance = cents(currentBalance, 'currentBalance');
    const monthlyRate = perPeriod(fx(annualRatePercent), 1200);
    let mine = 0n;
    let theirs = 0n;
    let pension = 0n;
    let interestTotal = 0n;
    const yearly: { age: number; monthlyBasic: number; balance: number }[] = [];
    const rows: string[][] = [];
    for (let age = currentAge; age < retirementAge; age++) {
      // Contributions are rounded to the rupee. Of the employer's 12%, 8.33% of pay up to ₹15,000 goes to the pension scheme (EPS).
      const employee = rupee(percentOf(basic, employeePercent));
      const eps = rupee(percentOf(basic < 1500000n ? basic : 1500000n, 8.33));
      const employer = rupee(percentOf(basic, 12)) - eps;
      let balances = 0n;
      for (let m = 0; m < 12; m++) {
        balances += balance;
        balance += employee + employer;
      }
      const credited = centsTimes(balances, monthlyRate);
      balance += credited;
      mine += employee * 12n; theirs += employer * 12n; pension += eps * 12n; interestTotal += credited;
      yearly.push({ age: age + 1, monthlyBasic: num(basic), balance: num(balance) });
      rows.push([String(age + 1), money(basic), money(balance)]);
      basic = toCents(mul(fromCents(basic), ONE + fx(salaryIncreasePercent) / 100n));
    }
    const years = retirementAge - currentAge;
    const note = `At ${annualRatePercent}% every year, with interest on each month's opening balance added at the year end. The EPS pension money is not part of the EPF balance. ${ESTIMATE}`;
    return {
      text: [
        `balance at retirement: ${money(balance)}`, `your contributions: ${money(mine)}`, `employer contributions: ${money(theirs)}`, `interest earned: ${money(interestTotal)}`,
        `to the pension scheme (EPS): ${money(pension)}`, `years: ${years}`, '',
        table(['age', 'monthly basic', 'balance'], rows), '', note,
      ].join('\n'),
      data: { balanceAtRetirement: num(balance), yourContributions: num(mine), employerContributions: num(theirs), interestEarned: num(interestTotal), toPensionSchemeEps: num(pension), years, note, yearly },
    };
  },
};

// ----- gratuity -----

export const gratuityCalculator: Engine = {
  id: 'india-gratuity',
  formula: [
    {
      title: 'Employer covered by the Payment of Gratuity Act',
      when: { coveredByAct: true },
      lines: ['G = S × 15 ÷ 26 × n', 'exempt = min(G, 2000000)'],
      where: { G: 'the gratuity', exempt: 'the part of it that is free of tax', S: 'the last monthly basic pay plus dearness allowance', n: 'the years of service counted' },
      assumes: [
        'The Payment of Gratuity Act, 1972 gives 15 days of pay for each year, with a month counted as 26 working days.',
        'A part year of more than six months counts as a full year.',
        'Up to ₹20,00,000 of gratuity is tax-free for a private sector employee.',
      ],
      inputs: { S: 'monthlySalary', n: 'data:yearsCounted' },
      results: { G: 'gratuity', exempt: 'taxExempt' },
      within: 0.005,
      cases: [{ monthlySalary: 60000, years: 10, months: 7 }, { monthlySalary: 400000, years: 25 }, { monthlySalary: 38500, years: 7, months: 4 }],
    },
    {
      title: 'Employer not covered by the Act',
      when: { coveredByAct: false },
      lines: ['G = S × 15 ÷ 30 × Y'],
      where: { G: 'the gratuity', S: 'the last monthly basic pay plus dearness allowance', Y: 'the completed years of service' },
      assumes: ['The usual basis is 15 days of pay for each completed year, with a month counted as 30 days.'],
      inputs: { S: 'monthlySalary', Y: 'years' },
      results: { G: 'gratuity' },
      within: 0.005,
      cases: [{ monthlySalary: 60000, years: 10, months: 7, coveredByAct: false }, { monthlySalary: 38500, years: 7, coveredByAct: false }],
    },
  ],
  params: {
    monthlySalary: numParam('Last drawn monthly basic pay plus dearness allowance.'),
    years: numParam('Completed years of service.'),
    months: numParam('Months of service beyond the completed years (0-11).', 0),
    coveredByAct: { type: 'boolean', default: true, description: 'Whether the employer is covered by the Payment of Gratuity Act, 1972 (10 or more employees). If not, 15 days\' pay per completed year on a 30-day month is the usual basis.' },
  },
  run({ monthlySalary, years, months, coveredByAct }) {
    const salary = cents(monthlySalary, 'monthlySalary');
    need(salary > 0n, '"monthlySalary" must be greater than 0');
    need(Number.isInteger(years) && years >= 0 && years <= 60, '"years" must be a whole number from 0 to 60');
    need(Number.isInteger(months) && months >= 0 && months <= 11, '"months" must be a whole number from 0 to 11');
    // Under the Act a part year of more than six months counts as a full year.
    const counted = coveredByAct ? years + (months > 6 ? 1 : 0) : years;
    const gratuity = toCents(div(fromCents(salary) * 15n * BigInt(counted), fx(coveredByAct ? 26 : 30)));
    const limit = 200000000n;
    const eligible = years >= 5;
    return {
      text: [
        `gratuity: ${money(gratuity)}`, `formula: ${money(salary)} × 15 / ${coveredByAct ? 26 : 30} × ${counted} years`,
        `tax-free (private sector limit ₹20,00,000): ${money(gratuity < limit ? gratuity : limit)}`, `taxable: ${money(gratuity > limit ? gratuity - limit : 0n)}`,
        eligible ? '' : 'Gratuity is normally payable only after five years of continuous service (less on death or disablement).',
        `Payment of Gratuity Act, 1972, section 4; tax limit under section 10(10) of the Income-tax Act (₹20 lakh since 29 March 2018). ${ESTIMATE}`,
      ].filter(Boolean).join('\n'),
      data: { gratuity: num(gratuity), yearsCounted: counted, taxExempt: num(gratuity < limit ? gratuity : limit), taxable: num(gratuity > limit ? gratuity - limit : 0n), eligible },
    };
  },
};

// ----- HRA exemption -----

export const hraCalculator: Engine = {
  id: 'india-hra',
  formula: [
    {
      title: 'In a metro city',
      when: { city: 'metro' },
      lines: ['exempt = min(H, max(0, R − 0.1 × S), 0.5 × S)', 'taxable = H − exempt'],
      where: { exempt: 'the part of the allowance that is free of tax', taxable: 'the part that is taxed', H: 'the house rent allowance received', R: 'the rent paid', S: 'the basic pay plus dearness allowance' },
      assumes: [
        'The exempt part is the least of three amounts: the allowance, the rent above 10% of salary, and 50% of salary.',
        'All three figures are for the same period, and the exemption is in the old tax regime only.',
      ],
      inputs: { H: 'hraReceived', R: 'rentPaid', S: 'basicSalary' },
      results: { exempt: 'exemptHra', taxable: 'taxableHra' },
      within: 0.005,
      cases: [{ basicSalary: 600000, hraReceived: 240000, rentPaid: 216000, city: 'metro' }, { basicSalary: 480000, hraReceived: 150000, rentPaid: 300000, city: 'metro' }, { basicSalary: 900000, hraReceived: 500000, rentPaid: 660000, city: 'metro' }],
    },
    {
      title: 'In any other city',
      when: { city: 'non-metro' },
      lines: ['exempt = min(H, max(0, R − 0.1 × S), 0.4 × S)', 'taxable = H − exempt'],
      where: { exempt: 'the part of the allowance that is free of tax', taxable: 'the part that is taxed', H: 'the house rent allowance received', R: 'the rent paid', S: 'the basic pay plus dearness allowance' },
      assumes: ['The exempt part is the least of three amounts: the allowance, the rent above 10% of salary, and 40% of salary.'],
      inputs: { H: 'hraReceived', R: 'rentPaid', S: 'basicSalary' },
      results: { exempt: 'exemptHra', taxable: 'taxableHra' },
      within: 0.005,
      cases: [{ basicSalary: 600000, hraReceived: 180000, rentPaid: 360000 }, { basicSalary: 480000, hraReceived: 150000, rentPaid: 120000 }, { basicSalary: 900000, hraReceived: 500000, rentPaid: 660000 }],
    },
  ],
  params: {
    basicSalary: numParam('Basic pay plus dearness allowance (if it counts for retirement benefits) for the period.'),
    hraReceived: numParam('House rent allowance received for the same period.'),
    rentPaid: numParam('Rent paid for the same period.'),
    city: { type: 'enum', values: ['metro', 'non-metro'], default: 'non-metro', description: 'metro: Delhi, Mumbai, Kolkata or Chennai (50% of salary); non-metro: anywhere else (40%).' },
  },
  run({ basicSalary, hraReceived, rentPaid, city }) {
    const salary = cents(basicSalary, 'basicSalary');
    const hra = cents(hraReceived, 'hraReceived');
    const rent = cents(rentPaid, 'rentPaid');
    need(salary > 0n, '"basicSalary" must be greater than 0');
    const overTenth = rent - percentOf(salary, 10);
    const cap = percentOf(salary, city === 'metro' ? 50 : 40);
    const candidates: [string, Cents][] = [['HRA received', hra], ['rent paid minus 10% of salary', overTenth > 0n ? overTenth : 0n], [`${city === 'metro' ? 50 : 40}% of salary`, cap]];
    const [rule, exempt] = candidates.reduce((a, b) => (b[1] < a[1] ? b : a));
    return {
      text: [
        `exempt HRA: ${money(exempt)}`, `taxable HRA: ${money(hra - exempt)}`, `limited by: ${rule}`, '',
        ...candidates.map(([label, amount]) => `${label}: ${money(amount)}`), '',
        `Section 10(13A) of the Income-tax Act and rule 2A. The exemption is only in the old tax regime; the new regime gives none. ${ESTIMATE}`,
      ].join('\n'),
      data: { exemptHra: num(exempt), taxableHra: num(hra - exempt), limitedBy: rule, rentMinusTenPercent: num(overTenth > 0n ? overTenth : 0n), salaryCap: num(cap) },
    };
  },
};
