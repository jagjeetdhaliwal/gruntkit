// The currency and inflation tools. No test reaches the network: rate tables are handed to the
// engines through a fake platform or a fake fetch, as gruntkit.com/api/rates would answer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ToolError, runTool } from '../src/registry.ts';
import { getTool } from '../src/tools.ts';
import { cachedRates, currenciesCalled, fetchRates, readDayTable, readSeriesTable, money, rateText } from '../src/engines/money/currency.ts';
import { findEconomy, parseCpi, priceFactor } from '../src/engines/money/inflation-country.ts';
import { trackStats } from '../src/engines/geo/track.ts';
import { RATES_PATH } from '../src/engines/money/rates-fetch.ts';
import { SERIES_BASES, SERIES_RANGES } from '../src/engines/money/currency.ts';
// @ts-expect-error The worker is plain JavaScript without type declarations.
import { SERIES_BASES as WORKER_BASES, SERIES_RANGES as WORKER_RANGES } from '../web/worker.js';

test('the tools ask for exactly the series the worker keeps', () => {
  assert.deepEqual(SERIES_BASES, WORKER_BASES);
  assert.deepEqual([...SERIES_RANGES], Object.keys(WORKER_RANGES));
  for (const range of SERIES_RANGES) assert.ok(RATES_PATH.test(`series/USD/${range}`), range);
});

const tool = (id: string) => getTool(id)!;
const TABLE = { source: 'Frankfurter', url: 'https://frankfurter.dev', base: 'EUR', date: '2026-12-11', rates: { EUR: 1, USD: 1.17, INR: 105.3, GBP: 0.87 }, dates: { INR: '2026-12-10' }, names: { EUR: 'Euro', USD: 'United States Dollar', INR: 'Indian Rupee', GBP: 'British Pound' } };

function platformWith(answers: Record<string, unknown>) {
  const asked: string[] = [];
  return {
    asked,
    platform: { exchangeRates: async (path: string) => { asked.push(path); if (!(path in answers)) throw new Error('no such table'); return JSON.stringify(answers[path]); } },
  };
}

test('the converter fetches the latest table when none is given, and names the pair\'s own date', async () => {
  const { asked, platform } = platformWith({ '': TABLE });
  const result = await runTool(tool('currency-converter'), { amount: 10, from: 'usd', to: 'indian rupee' }, platform);
  assert.deepEqual(asked, ['']);
  assert.match(result.text, /^10 USD = 900\.00 INR\n/);
  assert.match(result.text, /Rates for 2026-12-10: mid-market/);
  assert.match(result.text, /Exchange rates: Frankfurter \(frankfurter\.dev\)\.$/);
  assert.deepEqual((result.data as { results: { date: string }[] }).results.map((r) => r.date), ['2026-12-10']);
});

// Names and signs for the currencies a table holds. One that several of them share is never settled by a guess.
test('a currency is found by its name or sign, and one that several share is answered with the list', async () => {
  // A table as an agent gives it, without names: the built-in ones apply to the currencies it holds.
  const bare = { rates: { EUR: 1, USD: 1.1, GBP: 0.85, JPY: 160.5, INR: 94.12, CAD: 1.5, AUD: 1.65, CNY: 7.8, MXN: 19, PHP: 62, SEK: 11, NOK: 11.5 } };
  // A table as the site serves it, with Frankfurter's names, including currencies the built-in list does not have.
  const named = {
    rates: { EUR: 1, USD: 1.1, GBP: 0.85, JPY: 160.5, INR: 94.12, CAD: 1.5, EGP: 52, PKR: 310, BSD: 1.1, GIP: 0.85, CNY: 7.8, IDR: 17000 },
    names: { EUR: 'Euro', USD: 'United States Dollar', GBP: 'British Pound', JPY: 'Japanese Yen', INR: 'Indian Rupee', CAD: 'Canadian Dollar', EGP: 'Egyptian Pound', PKR: 'Pakistani Rupee', BSD: 'Bahamian Dollar', GIP: 'Gibraltar Pound', CNY: 'Chinese Renminbi Yuan', IDR: 'Indonesian Rupiah' },
  };
  const both = (typed: string, codes: string[]) => { for (const table of [bare, named]) assert.deepEqual(currenciesCalled(table, typed), codes, typed); };
  // One currency answers: the code in any case, a name, a plural, a sign.
  both('usd', ['USD']); both(' Eur ', ['EUR']);
  both('euro', ['EUR']); both('Euros', ['EUR']); both('€', ['EUR']);
  both('yen', ['JPY']); both('japanese yen', ['JPY']);
  both('US dollar', ['USD']); both('U.S. Dollars', ['USD']); both('US$', ['USD']); both('C$', ['CAD']); both('canadian', ['CAD']);
  both('sterling', ['GBP']); both('British pound', ['GBP']); both('₹', ['INR']); both('Indian rupees', ['INR']);
  both('yuan', ['CNY']); both('rmb', ['CNY']);
  // Shared by two: both, whatever order the table lists them in, the most traded first.
  both('¥', ['JPY', 'CNY']);
  // A dollar is whichever dollars the table has, and $ is also the sign of the pesos written with it.
  assert.deepEqual(currenciesCalled(bare, 'dollar'), ['USD', 'CAD', 'AUD']);
  assert.deepEqual(currenciesCalled(bare, '$'), ['USD', 'CAD', 'AUD', 'MXN']);
  assert.deepEqual(currenciesCalled(named, 'dollars'), ['USD', 'CAD', 'BSD']);
  assert.deepEqual(currenciesCalled(named, '$'), ['USD', 'CAD', 'BSD']);
  assert.deepEqual(currenciesCalled(bare, 'peso'), ['MXN', 'PHP']);
  assert.deepEqual(currenciesCalled(bare, 'kr'), ['NOK', 'SEK']);
  // "pound", "£" and "rupee" are one currency in a table with one of them, and a choice in a table with more.
  for (const typed of ['pound', 'pounds', '£']) { assert.deepEqual(currenciesCalled(bare, typed), ['GBP'], typed); assert.deepEqual(currenciesCalled(named, typed), ['GBP', 'EGP', 'GIP'], typed); }
  assert.deepEqual(currenciesCalled(bare, 'rupee'), ['INR']);
  assert.deepEqual(currenciesCalled(named, 'rupees'), ['INR', 'PKR']);
  // Part of a name, as before: "ind" is the Indian rupee or the Indonesian rupiah.
  assert.deepEqual(currenciesCalled(named, 'ind'), ['INR', 'IDR']);
  // Nothing by that name, and words that are not names at all.
  for (const typed of ['bitcoin', 'xyz', 'us', '', 'constructor', '__proto__', 'toString']) both(typed, []);
  // A currency the table does not hold is not found by its name either.
  assert.deepEqual(currenciesCalled({ rates: { EUR: 1, USD: 1.1 } }, 'yen'), []);
  assert.deepEqual(currenciesCalled({ rates: { EUR: 1, USD: 1.1 } }, 'dollar'), ['USD']);

  // In the tools: the name converts, the shared one is refused with every match named, and nothing is picked.
  const convert = (args: Record<string, unknown>, table: object) => runTool(tool('currency-converter'), { amount: 100, ...args, rates: JSON.stringify({ base: 'EUR', date: '2026-01-02', ...table }) }, {});
  const says = (pattern: RegExp) => (error: Error) => error instanceof ToolError && pattern.test(error.message);
  const pair = async (args: Record<string, unknown>, table: object) => { const { from, results } = (await convert(args, table)).data as { from: string; results: { to: string }[] }; return `${from}>${results.map((r) => r.to).join(',')}`; };
  assert.equal(await pair({ from: 'US dollars', to: 'euro' }, named), 'USD>EUR');
  assert.equal(await pair({ from: '€', to: '₹' }, bare), 'EUR>INR');
  assert.equal(await pair({ from: 'yen', to: 'Indian rupee, pound sterling, usd' }, named), 'JPY>INR,GBP,USD');
  assert.equal(await pair({ from: 'eur', to: 'usd gbp jpy' }, bare), 'EUR>USD,GBP,JPY');
  assert.equal(await pair({ from: 'dollar', to: 'eur' }, { rates: { USD: 1.1 } }), 'USD>EUR');
  await assert.rejects(convert({ from: 'dollar', to: 'EUR' }, named), (error: Error) => error instanceof ToolError
    && error.message === '"dollar" fits 3 currencies in the rate table: USD (United States Dollar), CAD (Canadian Dollar), BSD (Bahamian Dollar). Say which one by its three-letter code.');
  await assert.rejects(convert({ from: 'EUR', to: '$' }, bare), says(/^"\$" fits 4 currencies in the rate table: USD \(US dollar\), CAD \(Canadian dollar\), AUD \(Australian dollar\), MXN \(Mexican peso\)\. Say which one/));
  await assert.rejects(convert({ from: '£', to: 'EUR' }, named), says(/^"£" fits 3 currencies in the rate table: GBP \(British Pound\), EGP \(Egyptian Pound\), GIP \(Gibraltar Pound\)\./));
  await assert.rejects(convert({ from: '¥', to: 'EUR' }, bare), says(/^"¥" fits 2 currencies in the rate table: JPY \(Japanese yen\), CNY \(Chinese yuan\)\./));
  await assert.rejects(convert({ from: 'bitcoin', to: 'EUR' }, named), says(/^"bitcoin" is not a currency in the rate table\. Use a three-letter code such as USD, EUR or INR\.$/));
  // The other two currency tools read a currency the same way.
  const past = await runTool(tool('historical-exchange-rates'), { date: '2026-01-02', from: 'sterling', to: 'US dollar', rates: JSON.stringify({ base: 'EUR', date: '2026-01-02', ...named }) }, {});
  assert.equal((past.data as { from: string }).from, 'GBP');
  await assert.rejects(runTool(tool('currency-chart'), { from: 'dollar', to: 'euro', rates: JSON.stringify({ base: 'EUR', dates: ['2026-01-01', '2026-02-01'], rates: { USD: [1.1, 1.12], CAD: [1.5, 1.51] } }) }, {}), says(/^"dollar" fits 2 currencies in the rate table: USD \(US dollar\), CAD \(Canadian dollar\)\./));
});

test('a past day asks for that day\'s table only, and the website form leaves the table field out', async () => {
  const { asked, platform } = platformWith({ '2020-03-16': { ...TABLE, date: '2020-03-16', dates: undefined } });
  const result = await runTool(tool('historical-exchange-rates'), { date: '2020-03-16', from: 'GBP', to: 'USD' }, platform);
  assert.deepEqual(asked, ['2020-03-16']);
  assert.match(result.text, /^On 2020-03-16:\n1 GBP = 1\.34 USD/);
  assert.equal(tool('currency-converter').params.rates?.agentOnly, true);
  await assert.rejects(runTool(tool('historical-exchange-rates'), { date: '16/03/2020' }, platform), /YYYY-MM-DD/);
});

test('a failed fetch, a missing capability and a bad table are clear errors', async () => {
  await assert.rejects(runTool(tool('currency-converter'), {}, { exchangeRates: async () => { throw new Error('offline'); } }), /Could not get exchange rates: offline\./);
  await assert.rejects(runTool(tool('currency-converter'), {}, {}), (error: Error) => error instanceof ToolError && /needs "exchangeRates"/.test(error.message));
  assert.throws(() => readDayTable('{"base":"EUR","date":"2026-01-01","rates":{"USD":-1}}'), /positive number/);
  assert.throws(() => readDayTable('not json'), /not JSON/);
  assert.throws(() => readSeriesTable('{"base":"USD","dates":["2026-01-02","2026-01-01"],"rates":{}}'), /in order/);
});

test('the chart asks for a series of the "from" currency when the site keeps one, else the euro\'s', async () => {
  const series = { base: 'EUR', from: '2026-11-11', to: '2026-12-11', group: 'day', dates: ['2026-12-01', '2026-12-02', '2026-12-03'], rates: { USD: [1.1, 1.2, null], THB: [38, 39, 40] } };
  const { asked, platform } = platformWith({ 'series/EUR/1m': series, 'series/USD/1m': { ...series, base: 'USD', rates: { EUR: [0.9, 0.8, 0.85], THB: [34, 33, 34] } } });
  const thb = await runTool(tool('currency-chart'), { from: 'THB', to: 'USD', range: '1m' }, platform);
  const usd = await runTool(tool('currency-chart'), { from: 'USD', to: 'EUR', range: '1m' }, platform);
  assert.deepEqual(asked, ['series/EUR/1m', 'series/USD/1m']);
  assert.match(thb.text, /^THB to USD \(1 month, daily, 2026-12-01 to 2026-12-02\)/, 'a day without both rates is left out');
  assert.match(usd.text, /Change: -5\.56%/);
  assert.match((usd.data as { svg: string }).svg, /^<svg[^>]*role="img"/);
});

test('fetchRates asks only gruntkit.com/api/rates for a whole table, and refuses anything else', async () => {
  const urls: string[] = [];
  const fake = (async (input: RequestInfo | URL) => { urls.push(String(input)); return Response.json(TABLE); }) as typeof fetch;
  await fetchRates('', fake);
  await fetchRates('2024-01-02', fake);
  await fetchRates('series/GBP/5y', fake);
  assert.deepEqual(urls, ['https://gruntkit.com/api/rates', 'https://gruntkit.com/api/rates/2024-01-02', 'https://gruntkit.com/api/rates/series/GBP/5y']);
  await assert.rejects(fetchRates('?amount=100', fake), /Not a rate table/);
  await assert.rejects(fetchRates('series/GBP/7y', fake), /Not a rate table/);
  const failing = (async () => Response.json({ error: 'Frankfurter has no rates for 2000-01-01.' }, { status: 404 })) as unknown as typeof fetch;
  await assert.rejects(fetchRates('2000-01-01', failing), /no rates for 2000-01-01/);
});

test('cachedRates keeps a table for an hour (a past day for a day) and forgets failures', async () => {
  let clock = 0;
  let calls = 0;
  let fail = true;
  const get = cachedRates(async (path) => { calls++; if (fail) throw new Error('down'); return path; }, () => clock);
  await assert.rejects(get(''), /down/);
  fail = false;
  assert.equal(await get(''), '');
  assert.equal(await get(''), '');
  assert.equal(calls, 2);
  clock = 3_600_001;
  await get('');
  await get('2024-01-02');
  clock += 3_600_001;
  await get('2024-01-02');
  assert.equal(calls, 4);
});

test('amounts use the currency\'s minor units and rates six significant digits', () => {
  assert.equal(money(1234.5, 'USD'), '1,234.50');
  assert.equal(money(1234.5, 'JPY'), '1,235');
  assert.equal(money(1.2346, 'KWD'), '1.235');
  assert.equal(rateText(83.348457), '83.3485');
  assert.equal(rateText(0.000123456789), '0.000123457');
  assert.equal(rateText(12345.678), '12,345.7');
});

const CPI = '# test\n@years 2000 2003\n@updated 2026-11-11\nAAA|AA|Testland|c|2001|10,,5\nBBB|BB|Other Testland|c|2001|1,2,3\nWLD|1W|World|a|2001|2,2,2\n';

test('inflation compounds each year after the first, and either way round', () => {
  const data = parseCpi(CPI);
  const other = findEconomy(data, 'BBB');
  assert.equal(priceFactor(other, 2000, 2003).factor, 1.01 * 1.02 * 1.03);
  assert.equal(priceFactor(other, 2003, 2000).factor, 1 / (1.01 * 1.02 * 1.03));
  assert.deepEqual(priceFactor(findEconomy(data, 'aaa'), 2000, 2003).missing, [2002]);
  assert.equal(findEconomy(data, 'other testland').iso3, 'BBB');
  assert.equal(findEconomy(data, 'world').iso3, 'WLD');
  assert.throws(() => findEconomy(data, 'testland x'), /not a country/);
  assert.throws(() => findEconomy(data, 'Testland'.slice(0, 4)), /not a country/);
});

test('the inflation tool explains a gap in the data', async () => {
  const platform = { cpiInflation: async () => CPI };
  await assert.rejects(runTool(tool('inflation-by-country'), { country: 'AAA', fromYear: 2000, toYear: 2003 }, platform), /no inflation figure for 2002/);
  const ok = await runTool(tool('inflation-by-country'), { country: 'AAA', amount: 100, fromYear: 2000, toYear: 2001 }, platform);
  assert.match(ok.text, /^100\.00 in 2000 is worth 110\.00 in 2001 in Testland \(AAA\)\./);
});

test('track statistics leave the gap between segments out of the distance and moving time', () => {
  const fc = {
    type: 'FeatureCollection' as const,
    features: [{
      type: 'Feature' as const, properties: { name: 'Two parts', times: [['2024-01-01T00:00:00Z', '2024-01-01T00:01:00Z'], ['2024-01-01T01:00:00Z', '2024-01-01T01:00:30Z']] },
      geometry: { type: 'MultiLineString' as const, coordinates: [[[0, 0, 100], [0, 0.001, 110]], [[1, 0, 50], [1, 0.001, 40]]] },
    }],
  };
  const stats = trackStats(fc);
  assert.equal(stats.points, 4);
  assert.ok(Math.abs(stats.metres - 2 * 110.574) < 0.01, String(stats.metres));
  assert.equal(stats.gain, 10);
  assert.equal(stats.loss, 10);
  assert.equal(stats.lines[0]!.seconds, 90);
  assert.equal(stats.seconds, 3630);
  assert.deepEqual(stats.bounds, { south: 0, west: 0, north: 0.001, east: 1 });
});
