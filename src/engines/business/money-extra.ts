// UK property tax on a purchase, two loans side by side, counting a till, and a crypto trade.
import type { Engine } from '../../registry.ts';
import { need, num as numParam, optNum, out } from '../calc/util.ts';
import {
  ONE, cents, div, fromCents, fx, levelPayment, money, mul, num, pct, perPeriod, rateFromPayments, repay, round, table, toCents, type Cents,
} from '../money/fixed.ts';
import { formatMinor, minorUnits, parseDec, toMinor, type Dec } from '../pdf/documents.ts';
import { ESTIMATE, bandTax, bandsOf, lines, type Band } from './shared.ts';

// ----- UK stamp duty (SDLT, LBTT, LTT) -----

const SDLT = bandsOf([[125000, 0], [250000, 2], [925000, 5], [1500000, 10], [null, 12]]);
const SDLT_FIRST = bandsOf([[300000, 0], [500000, 5]]);
const SDLT_NON_RES = bandsOf([[150000, 0], [250000, 2], [null, 5]]);
const LBTT = bandsOf([[145000, 0], [250000, 2], [325000, 5], [750000, 10], [null, 12]]);
const LBTT_FIRST = bandsOf([[175000, 0], [250000, 2], [325000, 5], [750000, 10], [null, 12]]);
const LTT = bandsOf([[225000, 0], [400000, 6], [750000, 7.5], [1500000, 10], [null, 12]]);
const LTT_HIGHER = bandsOf([[180000, 5], [250000, 8.5], [400000, 10], [750000, 12.5], [1500000, 15], [null, 17]]);

const plus = (bands: Band[], extra: number): Band[] => bands.map((b) => ({ ...b, percent: b.percent + extra }));

const NATIONS: Record<string, { tax: string; source: string }> = {
  'england-ni': { tax: 'Stamp Duty Land Tax (SDLT)', source: 'GOV.UK, Stamp Duty Land Tax rates from 1 April 2025: residential 0% to £125,000, 2% to £250,000, 5% to £925,000, 10% to £1.5 million, 12% above; first-time buyer relief 0% to £300,000 and 5% to £500,000 on homes up to £500,000; 5% higher rates for additional homes (from 31 October 2024); 2% non-resident surcharge.' },
  scotland: { tax: 'Land and Buildings Transaction Tax (LBTT)', source: 'Revenue Scotland, LBTT residential rates: 0% to £145,000, 2% to £250,000, 5% to £325,000, 10% to £750,000, 12% above; first-time buyer relief raises the nil band to £175,000; Additional Dwelling Supplement 8% of the whole price (from 5 December 2024).' },
  wales: { tax: 'Land Transaction Tax (LTT)', source: 'Welsh Revenue Authority, LTT residential main rates (from 10 October 2022): 0% to £225,000, 6% to £400,000, 7.5% to £750,000, 10% to £1.5 million, 12% above; higher rates from 11 December 2024: 5%, 8.5%, 10%, 12.5%, 15%, 17%. Wales has no first-time buyer relief.' },
};

export const stampDuty: Engine = {
  id: 'uk-stamp-duty',
  params: {
    price: numParam('The purchase price in pounds.'),
    nation: { type: 'enum', values: ['england-ni', 'scotland', 'wales'], default: 'england-ni', description: 'Where the property is: England or Northern Ireland (SDLT), Scotland (LBTT) or Wales (LTT).' },
    buyer: { type: 'enum', values: ['home-mover', 'first-time', 'additional-home'], default: 'home-mover', description: 'home-mover: your only home; first-time: you have never owned a home anywhere; additional-home: you will own more than one (buy-to-let, second home).' },
    nonResident: { type: 'boolean', default: false, description: 'England and Northern Ireland only: the buyer is not UK resident (2% surcharge).' },
    propertyType: { type: 'enum', values: ['residential', 'non-residential'], default: 'residential', description: 'England and Northern Ireland only: non-residential or mixed-use property has its own rates.' },
  },
  run({ price, nation, buyer, nonResident, propertyType }) {
    const amount = cents(price, 'price');
    need(amount > 0n, '"price" must be greater than 0');
    need(nation === 'england-ni' || (!nonResident && propertyType === 'residential'), 'The non-resident surcharge and non-residential rates are only offered for England and Northern Ireland');
    const notes: string[] = [];
    let bands: Band[];
    let flat = 0n;
    if (nation === 'england-ni') {
      if (propertyType === 'non-residential') {
        need(buyer === 'home-mover' && !nonResident, 'Non-residential rates do not use the buyer type or the non-resident surcharge');
        bands = SDLT_NON_RES;
      } else if (buyer === 'first-time' && amount <= 50000000n) {
        bands = SDLT_FIRST;
        notes.push('First-time buyer relief applies.');
      } else {
        if (buyer === 'first-time') notes.push('First-time buyer relief does not apply above £500,000, so the standard rates are used.');
        bands = buyer === 'additional-home' && amount >= 4000000n ? plus(SDLT, 5) : SDLT;
      }
      if (nonResident) bands = plus(bands, 2);
    } else if (nation === 'scotland') {
      bands = buyer === 'first-time' ? LBTT_FIRST : LBTT;
      if (buyer === 'additional-home' && amount >= 4000000n) flat = (amount * 8n + 50n) / 100n;
    } else {
      if (buyer === 'first-time') notes.push('Wales has no first-time buyer relief; the main rates apply.');
      bands = buyer === 'additional-home' && amount >= 4000000n ? LTT_HIGHER : LTT;
    }
    const { total, parts } = bandTax(amount, bands);
    const due = total + flat;
    const body = parts.map((p) => [`${money(p.from)} to ${p.to === null ? 'above' : money(p.to)}`, `${p.percent}%`, money(p.taxed), money(p.tax)]);
    if (flat) body.push(['Additional Dwelling Supplement', '8%', money(amount), money(flat)]);
    const info = NATIONS[nation as string]!;
    return {
      text: [`${info.tax}: ${money(due)}`, `effective rate: ${round(div(fromCents(due) * 100n, fromCents(amount)), 2)}%`, ...notes, '', table(['band', 'rate', 'taxed', 'tax'], body), '', `Source: ${info.source} ${ESTIMATE}`].join('\n'),
      data: { tax: num(due), effectiveRatePercent: round(div(fromCents(due) * 100n, fromCents(amount)), 2), bands: parts.map((p) => ({ from: num(p.from), to: p.to === null ? null : num(p.to), percent: p.percent, tax: num(p.tax) })), supplement: flat ? num(flat) : undefined },
    };
  },
};

// ----- compare two loans -----

function loanFigures(amount: Cents, ratePercent: number, months: number, fees: Cents) {
  const rate = perPeriod(pct(ratePercent), 12);
  const payment = toCents(levelPayment(fromCents(amount), rate, months));
  const run = repay({ balance: amount, rate, payment: () => payment, term: months });
  const received = Number(amount - fees) / 100;
  const flows = run.rows.map((row) => Number(row.payment) / 100);
  const monthly = rateFromPayments(flows, received);
  need(monthly !== undefined, 'No monthly rate makes these payments worth the amount received; check the fees and the amount');
  return {
    monthlyPayment: num(payment), totalInterest: num(run.totalInterest), fees: num(fees), totalCost: num(run.totalInterest + fees),
    totalPaid: num(run.totalPaid + fees), aprPercent: Number((monthly * 1200).toFixed(3)), cost: run.totalInterest + fees,
  };
}

export const loanComparison: Engine = {
  id: 'money-loan-compare',
  params: {
    amount: numParam('Amount to borrow, the same for both offers.'),
    rateA: numParam('Offer A: yearly interest rate in percent.'),
    monthsA: numParam('Offer A: term in months.'),
    feesA: numParam('Offer A: up-front fees.', 0),
    rateB: numParam('Offer B: yearly interest rate in percent.'),
    monthsB: numParam('Offer B: term in months.'),
    feesB: numParam('Offer B: up-front fees.', 0),
  },
  run({ amount, rateA, monthsA, feesA, rateB, monthsB, feesB }) {
    const principal = cents(amount, 'amount');
    need(principal > 0n, '"amount" must be greater than 0');
    for (const [name, value] of [['rateA', rateA], ['rateB', rateB]] as const) need(value >= 0 && value <= 100, `"${name}" must be from 0 to 100`);
    for (const [name, value] of [['monthsA', monthsA], ['monthsB', monthsB]] as const) need(Number.isInteger(value) && value >= 1 && value <= 600, `"${name}" must be a whole number of months from 1 to 600`);
    const fa = cents(feesA, 'feesA');
    const fb = cents(feesB, 'feesB');
    need(fa < principal && fb < principal, 'Fees must be less than the amount');
    const a = loanFigures(principal, rateA, monthsA, fa);
    const b = loanFigures(principal, rateB, monthsB, fb);
    const saving = a.cost > b.cost ? a.cost - b.cost : b.cost - a.cost;
    const cheaper = a.cost === b.cost ? 'neither' : a.cost < b.cost ? 'A' : 'B';
    const show = ({ cost, ...rest }: ReturnType<typeof loanFigures>) => rest;
    // Amounts are whole cents, so n * 100 rounds back to them exactly.
    const cash = (n: number) => money(BigInt(Math.round(n * 100)));
    const labels = { monthlyPayment: 'monthly payment', totalInterest: 'total interest', fees: 'fees', totalCost: 'total cost', totalPaid: 'total paid' } as const;
    const rows = [...(Object.keys(labels) as (keyof typeof labels)[]).map((k) => [labels[k], cash(a[k]), cash(b[k])]), ['APR', `${a.aprPercent}%`, `${b.aprPercent}%`]];
    return {
      text: [table(['', 'A', 'B'], rows), '', cheaper === 'neither' ? 'Both cost the same in total.' : `Offer ${cheaper} is cheaper in total by ${money(saving)}.`, 'The total cost is the interest plus the fees; a longer term can mean a lower payment but more interest.'].join('\n'),
      data: { a: show(a), b: show(b), cheaper, saving: num(saving) },
    };
  },
};

// ----- cash counter -----

const DENOMINATIONS: Record<string, number[]> = {
  USD: [100, 50, 20, 10, 5, 2, 1, 0.5, 0.25, 0.1, 0.05, 0.01],
  EUR: [500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01],
  GBP: [50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01],
  // The 2,000 rupee note was withdrawn from circulation in 2023 but is still legal tender.
  INR: [2000, 500, 200, 100, 50, 20, 10, 5, 2, 1],
  CAD: [100, 50, 20, 10, 5, 2, 1, 0.25, 0.1, 0.05],
  AUD: [100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05],
  JPY: [10000, 5000, 2000, 1000, 500, 100, 50, 10, 5, 1],
  BHD: [20, 10, 5, 1, 0.5, 0.1, 0.05, 0.025, 0.01, 0.005],
  KWD: [20, 10, 5, 1, 0.5, 0.25, 0.1, 0.05, 0.02, 0.01, 0.005],
};

/** A count line: "20 x 12", "20, 12", "20: 12"; with an x, "10,000 x 2" may group thousands. */
const COUNT_LINE = /^[$£€₹¥]?\s*(\d+(?:\.\d+)?)\s*(?:x|×|\*|,|:|\s)\s*(\d+)$/i;
const GROUPED_LINE = /^[$£€₹¥]?\s*(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(?:x|×|\*)\s*(\d{1,3}(?:,\d{3})+|\d+)$/i;

export const cashCounter: Engine = {
  id: 'money-cash-count',
  params: {
    counts: { type: 'text', required: true, description: 'One denomination per line with how many: "20 x 12" or "20, 12" (twelve 20s), "0.25 x 40". Write thousands as 10000, or as "10,000 x 2" with an x.' },
    currency: { type: 'enum', values: ['any', ...Object.keys(DENOMINATIONS)], default: 'any', description: 'Check the denominations against a currency\'s notes and coins (and print them with its decimals: none for JPY, 3 for BHD and KWD), or any to accept every value down to 0.001.' },
    expected: optNum('What the till should hold (float plus takings), to show over or short.'),
  },
  run({ counts, currency, expected }) {
    const allowed = DENOMINATIONS[currency as string];
    const parsed: { at: number; text: string; value: Dec; count: bigint }[] = [];
    for (const { line, at } of lines(counts)) {
      const plain = line.replace(/\s+/g, ' ');
      const match = GROUPED_LINE.exec(plain) ?? COUNT_LINE.exec(plain);
      const grouped = /\d,\d{3}/.test(line) ? '; write thousands as 10000, or with an x as "10,000 x 2"' : '';
      need(match, `Line ${at} ("${line.slice(0, 40)}") must be "denomination x count", such as "20 x 12"${grouped}`);
      const text = match[1]!.replace(/,/g, '');
      const value = parseDec(text, `Line ${at}: the denomination`);
      need(value.units > 0n, `Line ${at}: the denomination must be above 0`);
      need(!allowed || allowed.includes(Number(text)), `Line ${at}: ${text} is not among the ${currency} notes and coins (${allowed?.join(', ')})`);
      parsed.push({ at, text, value, count: BigInt(match[2]!.replace(/,/g, '')) });
    }
    need(parsed.length > 0, 'List at least one denomination and count, such as "20 x 12"');
    // Count in the currency's smallest unit; with any, in cents or in thousandths when a value needs them (0.025 fils).
    const places = allowed ? minorUnits(currency as string) : Math.min(3, Math.max(2, ...parsed.map((p) => p.value.scale)));
    for (const p of parsed) need(p.value.scale <= places, `Line ${p.at}: ${p.text} has more than 3 decimals; the smallest denomination counted is 0.001`);
    const seen = new Map<bigint, bigint>();
    for (const p of parsed) {
      const minor = toMinor(p.value, places);
      seen.set(minor, (seen.get(minor) ?? 0n) + p.count);
    }
    const show = (minor: bigint) => formatMinor(minor, places);
    const amount = (minor: bigint) => Number(formatMinor(minor, places, false)) + 0;
    const rows = [...seen].map(([value, count]) => ({ value, count })).sort((x, y) => (y.value > x.value ? 1 : -1));
    const total = rows.reduce((sum, r) => sum + r.value * r.count, 0n);
    const pieces = rows.reduce((sum, r) => sum + r.count, 0n);
    const body = rows.map((r) => [show(r.value), r.count.toString(), show(r.value * r.count)]);
    const result: Record<string, unknown> = { total: amount(total), pieces: Number(pieces) };
    let line = '';
    if (expected !== undefined) {
      need(Number.isFinite(expected) && expected >= 0 && expected < 1e13, '"expected" must be 0 or more and below 1e13');
      const diff = total - toMinor(parseDec(expected, '"expected"', { maxScale: 30 }), places);
      result.difference = amount(diff);
      result.status = diff === 0n ? 'balanced' : diff > 0n ? 'over' : 'short';
      line = diff === 0n ? 'The till balances.' : `The till is ${diff > 0n ? 'over' : 'short'} by ${show(diff > 0n ? diff : -diff)}.`;
    }
    return {
      text: [`total: ${show(total)}`, `pieces: ${pieces}`, line, '', table(['denomination', 'count', 'amount'], body)].filter((l, i) => l !== '' || i === 3).join('\n'),
      data: { ...result, breakdown: rows.map((r) => ({ denomination: amount(r.value), count: Number(r.count), amount: amount(r.value * r.count) })) },
    };
  },
};

// ----- crypto profit -----

export const cryptoProfit: Engine = {
  id: 'money-crypto-profit',
  params: {
    buyPrice: numParam('Price of one coin when bought.'),
    sellPrice: numParam('Price of one coin when sold (or now).'),
    quantity: optNum('Coins bought. Give this or investment.'),
    investment: optNum('Amount spent, including the buy fee. Give this or quantity.'),
    buyFeePercent: numParam('Exchange fee on the buy, in percent of the trade.', 0),
    sellFeePercent: numParam('Exchange fee on the sale, in percent of the trade.', 0),
  },
  run({ buyPrice, sellPrice, quantity, investment, buyFeePercent, sellFeePercent }) {
    need(buyPrice > 0 && sellPrice >= 0, '"buyPrice" must be above 0 and "sellPrice" 0 or more');
    need((quantity === undefined) !== (investment === undefined), 'Give exactly one of quantity or investment');
    need(buyFeePercent >= 0 && buyFeePercent < 100 && sellFeePercent >= 0 && sellFeePercent < 100, 'Fees must be from 0 to below 100 percent');
    const buyFee = pct(buyFeePercent);
    const sellFee = pct(sellFeePercent);
    let coins: bigint;
    let cost: Cents;
    let fee: Cents;
    if (investment !== undefined) {
      cost = cents(investment, 'investment');
      need(cost > 0n, '"investment" must be greater than 0');
      fee = toCents(mul(fromCents(cost), buyFee));
      coins = div(fromCents(cost - fee), fx(buyPrice));
    } else {
      need(quantity > 0, '"quantity" must be greater than 0');
      coins = fx(quantity);
      const gross = toCents(mul(coins, fx(buyPrice)));
      fee = toCents(mul(fromCents(gross), buyFee));
      cost = gross + fee;
    }
    need(coins > 0n, 'The number of coins rounds to 0 at 30 decimal places; give a larger quantity or investment');
    const grossSale = toCents(mul(coins, fx(sellPrice)));
    const saleFee = toCents(mul(fromCents(grossSale), sellFee));
    const proceeds = grossSale - saleFee;
    const profit = proceeds - cost;
    // The sale price at which the proceeds after the sell fee repay the cost (0 when the cost rounds to 0).
    const breakEven = div(fromCents(cost), mul(coins, ONE - sellFee));
    // Below 1 the break-even keeps 4 significant figures, so a sub-cent coin does not show as 0.
    const even = round(breakEven, 20);
    const evenText = breakEven >= ONE || breakEven === 0n ? money(toCents(breakEven)) : even.toFixed(Math.min(20, 3 - Math.floor(Math.log10(even))));
    const roi = cost === 0n ? undefined : round(div(fromCents(profit) * 100n, fromCents(cost)), 2);
    const note = cost === 0n ? 'The cost rounds to 0.00, so there is no return on investment to give.' : undefined;
    const result = out({
      coins: round(coins, 8), totalCost: num(cost), buyFee: num(fee), saleValue: num(grossSale), sellFee: num(saleFee), proceeds: num(proceeds),
      profit: num(profit), roiPercent: roi, breakEvenPrice: breakEven >= ONE ? round(breakEven, 2) : Number(evenText), note,
    });
    const text = [
      `coins: ${round(coins, 8).toLocaleString('en-US', { maximumFractionDigits: 8 })}`, `total cost: ${money(cost)}`, `buy fee: ${money(fee)}`,
      `sale value: ${money(grossSale)}`, `sell fee: ${money(saleFee)}`, `proceeds: ${money(proceeds)}`, `profit: ${money(profit)}`,
      ...(roi === undefined ? [] : [`return on investment: ${roi}%`]), `break-even price: ${evenText}`, ...(note ? ['', note] : []),
    ].join('\n');
    return { ...result, text };
  },
};
