// Indian savings and salary rules: recurring deposits, PPF, EPF, gratuity and the HRA exemption.
import type { Engine } from '../../registry.ts';
import { need, num as numParam } from '../calc/util.ts';
import { ONE, cents, centsTimes, div, fromCents, fx, money, mul, num, perPeriod, powReal, table, toCents, type Cents } from '../money/fixed.ts';
import { ESTIMATE, percentOf } from './shared.ts';

// ----- recurring deposit -----

export const rdCalculator: Engine = {
  id: 'india-rd',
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
  params: {
    yearlyDeposit: numParam('Amount paid in each financial year: from ₹500 to ₹1,50,000.'),
    years: numParam('Years: 15 for the full term, or 20, 25 and so on with five-year extensions.', 15),
    annualRatePercent: numParam('Interest rate a year in percent. The government sets it each quarter; 7.1% has applied since April 2020.', 7.1),
    depositTiming: { type: 'enum', values: ['yearly-by-5-april', 'monthly-by-5th'], default: 'yearly-by-5-april', description: 'One deposit before 5 April each year (earns the full year\'s interest), or a twelfth of it before the 5th of each month.' },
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
