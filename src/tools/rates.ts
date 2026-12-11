import { defineTool, type Tool } from '../registry.ts';
import { currencyChart, currencyConvert, historicalRates } from '../engines/money/currency.ts';
import { inflationByCountry } from '../engines/money/inflation-country.ts';

// Tools that read published tables: exchange rates from Frankfurter (fetched as whole tables from
// gruntkit.com/api/rates, or given with --rates) and World Bank inflation (a snapshot in src/data).
export const ratesTools: Tool[] = [
  defineTool(currencyConvert, { id: 'currency-converter', name: 'Currency Converter', category: 'utilities',
    description: 'Convert an amount between currencies at the latest reference rates from central banks, via Frankfurter, with both rates and their date. No fees or bank margins.',
    keywords: ['exchange rate', 'currency exchange', 'fx rate', 'convert money', 'forex', 'dollar to euro', 'money converter', 'frankfurter'] }),
  defineTool(historicalRates, { id: 'historical-exchange-rates', name: 'Historical Exchange Rates', category: 'utilities',
    description: 'The exchange rate between two currencies on a past day since 1999, and what an amount was worth then, from central-bank reference rates via Frankfurter.',
    keywords: ['past exchange rate', 'exchange rate on date', 'historical fx', 'old exchange rates', 'rate history', 'currency history'] }),
  defineTool(currencyChart, { id: 'currency-chart', name: 'Currency Chart', category: 'utilities',
    description: 'Chart an exchange rate over the last month to ten years, with the start, end, change, high and low, from central-bank reference rates via Frankfurter.',
    keywords: ['exchange rate chart', 'currency graph', 'fx chart', 'rate trend', 'currency history chart', 'dollar trend'] }),
  defineTool(inflationByCountry, { id: 'inflation-by-country', name: 'Inflation Calculator by Country', category: 'utilities',
    description: 'What money from one year is worth in another in any country, compounded from World Bank yearly consumer-price inflation, with the average yearly rate.',
    keywords: ['historical inflation', 'cpi calculator', 'value of money over time', 'purchasing power', 'what is it worth today', 'inflation by year', 'world bank inflation'] }),
];
