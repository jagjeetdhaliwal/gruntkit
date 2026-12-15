import type { Examples } from './types.ts';

// The currency examples carry their own rate tables, so they run offline and never change: the
// rates are Frankfurter's for 2 January 2024 (euro base) and its monthly US dollar series for the
// first half of 2024, as https://api.frankfurter.dev/v2/rates returned them. Converted amounts were
// worked by hand from those figures: 100 USD in INR is 100 x 91.85 / 1.102.
const JAN_2024 = JSON.stringify({ base: 'EUR', date: '2024-01-02', rates: { GBP: 0.86753, INR: 91.85, JPY: 156.05, KWD: 0.33864, USD: 1.102 } });
const H1_2024 = JSON.stringify({
  base: 'USD', group: 'month', dates: ['2024-01-01', '2024-02-01', '2024-03-01', '2024-04-01', '2024-05-01', '2024-06-01'],
  rates: { EUR: [0.91672, 0.92632, 0.91983, 0.93209, 0.9251, 0.92846], INR: [83.11, 82.96, 83.0, 83.4, 83.38, 83.54] },
});
const FRANKFURTER = 'Frankfurter, 2024-01-02 (api.frankfurter.dev/v2/rates?date=2024-01-02); cross rates worked by hand';
// For the pairs the alias pages preset (jpy-to-usd and the rest): the European Central Bank's euro reference rates
// of 2 January 2024, which it publishes once and does not revise, as https://api.frankfurter.dev/v1/2024-01-02
// returned them on 2026-12-15. Amounts worked by hand: 100 USD in CAD is 100 x 1.4565 / 1.0956.
const ECB_JAN_2024 = JSON.stringify({ base: 'EUR', date: '2024-01-02', rates: { AUD: 1.6147, CAD: 1.4565, GBP: 0.86645, JPY: 155.68, MXN: 18.6887, PHP: 60.981, USD: 1.0956 } });
const ECB = 'European Central Bank euro reference rates of 2024-01-02 (api.frankfurter.dev/v1/2024-01-02); cross rates worked by hand with Python decimal';
const GIVEN = 'with a rate table given (the website and CLI fetch the latest one)';
const NOTE = 'Rates for 2024-01-02: mid-market reference rates from central banks, not a bank\'s buy or sell price.\nExchange rates: Frankfurter (frankfurter.dev).';
const WORLD_BANK = 'World Bank FP.CPI.TOTL.ZG (updated 2026-11-11), compounded by hand';

export const ratesExamples: Examples = {
  'currency-converter': [
    {
      title: GIVEN,
      args: { amount: 100, from: 'USD', to: 'INR', rates: JAN_2024 },
      expect: { text: `100 USD = 8,334.85 INR\n\n1 USD = 83.3485 INR    1 INR = 0.0119978 USD\n\n${NOTE}`, data: { from: 'USD', results: [{ to: 'INR', amount: 8334.85 }] } },
      source: FRANKFURTER,
    },
    {
      title: 'by name and by sign',
      args: { amount: 100, from: 'US dollars', to: '₹', rates: JAN_2024 },
      expect: { text: `100 USD = 8,334.85 INR\n\n1 USD = 83.3485 INR    1 INR = 0.0119978 USD\n\n${NOTE}`, data: { from: 'USD', results: [{ to: 'INR', amount: 8334.85 }] } },
      source: FRANKFURTER,
    },
    {
      args: { amount: 2500, from: 'jpy', to: 'usd, gbp, kwd', rates: JAN_2024 },
      expect: { text: `2,500 JPY = 17.65 USD\n2,500 JPY = 13.90 GBP\n2,500 JPY = 5.425 KWD\n\n1 JPY = 0.00706184 USD    1 USD = 141.606 JPY\n1 JPY = 0.00555931 GBP    1 GBP = 179.879 JPY\n1 JPY = 0.00217007 KWD    1 KWD = 460.814 JPY\n\n${NOTE}` },
      source: FRANKFURTER,
    },
    // One for each pair an alias page presets, each from the same published table: a page cannot show today's rate.
    { title: GIVEN, args: { amount: 10000, from: 'JPY', to: 'USD', rates: ECB_JAN_2024 }, expect: { text: `10,000 JPY = 70.38 USD\n\n1 JPY = 0.00703751 USD    1 USD = 142.096 JPY\n\n${NOTE}`, data: { from: 'JPY', results: [{ to: 'USD', amount: 70.38 }] } }, source: ECB },
    { title: GIVEN, args: { amount: 100, from: 'EUR', to: 'USD', rates: ECB_JAN_2024 }, expect: { text: `100 EUR = 109.56 USD\n\n1 EUR = 1.0956 USD    1 USD = 0.912742 EUR\n\n${NOTE}`, data: { from: 'EUR', results: [{ to: 'USD', amount: 109.56 }] } }, source: ECB },
    { title: GIVEN, args: { amount: 100, from: 'GBP', to: 'USD', rates: ECB_JAN_2024 }, expect: { text: `100 GBP = 126.45 USD\n\n1 GBP = 1.26447 USD    1 USD = 0.790845 GBP\n\n${NOTE}`, data: { from: 'GBP', results: [{ to: 'USD', amount: 126.45 }] } }, source: ECB },
    { title: GIVEN, args: { amount: 100, from: 'USD', to: 'CAD', rates: ECB_JAN_2024 }, expect: { text: `100 USD = 132.94 CAD\n\n1 USD = 1.32941 CAD    1 CAD = 0.752214 USD\n\n${NOTE}`, data: { from: 'USD', results: [{ to: 'CAD', amount: 132.94 }] } }, source: ECB },
    { title: GIVEN, args: { amount: 100, from: 'USD', to: 'MXN', rates: ECB_JAN_2024 }, expect: { text: `100 USD = 1,705.80 MXN\n\n1 USD = 17.058 MXN    1 MXN = 0.0586237 USD\n\n${NOTE}`, data: { from: 'USD', results: [{ to: 'MXN', amount: 1705.8 }] } }, source: ECB },
    { title: GIVEN, args: { amount: 100, from: 'USD', to: 'PHP', rates: ECB_JAN_2024 }, expect: { text: `100 USD = 5,565.99 PHP\n\n1 USD = 55.6599 PHP    1 PHP = 0.0179663 USD\n\n${NOTE}`, data: { from: 'USD', results: [{ to: 'PHP', amount: 5565.99 }] } }, source: ECB },
    { title: GIVEN, args: { amount: 100, from: 'AUD', to: 'USD', rates: ECB_JAN_2024 }, expect: { text: `100 AUD = 67.85 USD\n\n1 AUD = 0.678516 USD    1 USD = 1.4738 AUD\n\n${NOTE}`, data: { from: 'AUD', results: [{ to: 'USD', amount: 67.85 }] } }, source: ECB },
    { title: 'an unknown code', args: { from: 'XYZ', to: 'USD', rates: JAN_2024 }, expect: { error: '"XYZ" is not a currency in the rate table' } },
  ],
  'historical-exchange-rates': [
    {
      args: { date: '2024-01-02', amount: 1000, from: 'GBP', to: 'EUR', rates: JAN_2024 },
      expect: { text: `On 2024-01-02:\n1,000 GBP = 1,152.70 EUR\n\n1 GBP = 1.1527 EUR    1 EUR = 0.86753 GBP\n\n${NOTE}`, data: { tableDate: '2024-01-02' } },
      source: FRANKFURTER,
    },
    { title: 'rates start in 1999', args: { date: '1998-01-02', rates: JAN_2024 }, expect: { error: 'Rates start on 1999-01-04' } },
  ],
  'currency-chart': [
    {
      title: 'a pair crossed through the series\' base (EUR to INR from US dollar figures)',
      args: { from: 'EUR', to: 'INR', rates: H1_2024 },
      expect: {
        text: 'EUR to INR (6 monthly points, 2024-01-01 to 2024-06-01)\nStart: 1 EUR = 90.6602 INR on 2024-01-01\nEnd:   1 EUR = 89.977 INR on 2024-06-01\nChange: -0.75%\nHigh:  90.6602 on 2024-01-01\nLow:   89.4763 on 2024-04-01\n\nMid-market reference rates from central banks.\nExchange rates: Frankfurter (frankfurter.dev).',
        data: { points: 6, changePercent: -0.75 },
      },
      source: 'Frankfurter monthly series, base USD, 2024-01 to 2024-06; 83.11 / 0.91672 = 90.6602',
    },
    { title: 'the same currency twice', args: { from: 'USD', to: 'usd', rates: H1_2024 }, expect: { error: 'two different currencies' } },
  ],
  'inflation-by-country': [
    {
      title: 'with each year shown',
      args: { country: 'IND', amount: 1000, fromYear: 2020, toYear: 2023, showYears: true },
      expect: {
        text: '1,000.00 in 2020 is worth 1,185.11 in 2023 in India (IND).\nConsumer prices changed by +18.51% from 2020 to 2023 (3 years): +5.82% a year on average.\n\nYear   Inflation   Price level\n2020           -        100.00\n2021      +5.13%        105.13\n2022      +6.70%        112.17\n2023      +5.65%        118.51\n\nAnnual averages of consumer prices. Source: World Bank, Inflation, consumer prices (annual %), indicator FP.CPI.TOTL.ZG, CC BY 4.0; data to 2025, updated 2026-11-11.',
        data: { iso3: 'IND', result: 1185.11 },
      },
      source: `${WORLD_BANK}: 1.051314 x 1.06699 x 1.056491 = 1.18511`,
    },
    {
      title: 'back in time: today\'s money in an earlier year',
      args: { country: 'uk', amount: 50, fromYear: 2024, toYear: 1990 },
      expect: { contains: ['50.00 in 2024 is worth 20.72 in 1990 in the United Kingdom (GBR).', '+141.27% from 1990 to 2024 (34 years)'] },
      source: WORLD_BANK,
    },
    { title: 'a year the data does not reach', args: { country: 'United States', fromYear: 2000, toYear: 2025 }, expect: { error: '1959-2024' } },
  ],
};
