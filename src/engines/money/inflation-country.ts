// What money from one year is worth in another, for a country, from the World Bank's annual
// consumer-price inflation (indicator FP.CPI.TOTL.ZG, CC BY 4.0), in the compact form built by
// scripts/build-inflation.ts (see src/data/README.md). The price level of year B over year A is the
// product of (1 + inflation / 100) for each year after A up to B; the other way round, its inverse.
import { ToolError, type Engine } from '../../registry.ts';
import { need, type Platform } from '../../platform.ts';

export interface Economy {
  iso3: string;
  iso2: string;
  name: string;
  aggregate: boolean;
  /** Percent by year; a missing year has no figure. */
  rates: Map<number, number>;
  first: number;
  last: number;
}

export interface CpiData { first: number; last: number; updated: string; economies: Economy[] }

export const CPI_SOURCE = 'World Bank, Inflation, consumer prices (annual %), indicator FP.CPI.TOTL.ZG, CC BY 4.0';

/** Read the text built by scripts/build-inflation.ts. */
export function parseCpi(text: string): CpiData {
  let first = 0, last = 0, updated = '';
  const economies: Economy[] = [];
  for (const line of text.split('\n')) {
    if (line === '' || line.startsWith('#')) continue;
    if (line.startsWith('@years ')) [first, last] = line.slice(7).split(' ').map(Number) as [number, number];
    else if (line.startsWith('@updated ')) updated = line.slice(9).trim();
    else {
      const [iso3, iso2, name, kind, start, values] = line.split('|') as [string, string, string, string, string, string];
      const rates = new Map<number, number>();
      values.split(',').forEach((value, i) => { if (value !== '') rates.set(Number(start) + i, Number(value)); });
      const years = [...rates.keys()];
      economies.push({ iso3, iso2, name, aggregate: kind === 'a', rates, first: Math.min(...years), last: Math.max(...years) });
    }
  }
  if (!first || economies.length === 0) throw new Error('The inflation data could not be read');
  return { first, last, updated, economies };
}

const cached = new WeakMap<() => Promise<string>, Promise<CpiData>>();
function load(platform: Platform): Promise<CpiData> {
  const loader = need(platform, 'cpiInflation');
  let data = cached.get(loader);
  if (!data) {
    data = loader().then(parseCpi);
    data.catch(() => cached.delete(loader));
    cached.set(loader, data);
  }
  return data;
}

const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// Common names that differ from the World Bank's.
const OTHER_NAMES: Record<string, string> = {
  'usa': 'USA', 'us': 'USA', 'america': 'USA', 'uk': 'GBR', 'britain': 'GBR', 'great britain': 'GBR', 'england': 'GBR',
  'south korea': 'KOR', 'korea': 'KOR', 'russia': 'RUS', 'iran': 'IRN', 'egypt': 'EGY', 'turkey': 'TUR', 'vietnam': 'VNM',
  'venezuela': 'VEN', 'syria': 'SYR', 'laos': 'LAO', 'slovakia': 'SVK', 'czech republic': 'CZE', 'czechia': 'CZE', 'hong kong': 'HKG',
  'macau': 'MAC', 'macao': 'MAC', 'kyrgyzstan': 'KGZ', 'gambia': 'GMB', 'bahamas': 'BHS', 'yemen': 'YEM', 'world': 'WLD', 'eurozone': 'EMU',
};

/** An economy by ISO3 or ISO2 code or by name. */
export function findEconomy(data: CpiData, typed: string): Economy {
  const raw = typed.trim();
  if (!raw) throw new ToolError('Name a country, such as United States, India or GBR');
  const upper = raw.toUpperCase();
  const key = fold(raw);
  const byCode = data.economies.find((e) => e.iso3 === upper || (raw.length === 2 && e.iso2 === upper) || e.iso3 === OTHER_NAMES[key]);
  if (byCode) return byCode;
  const exact = data.economies.find((e) => fold(e.name) === key);
  if (exact) return exact;
  const words = data.economies.filter((e) => ` ${fold(e.name)} `.includes(` ${key} `));
  if (words.length === 1) return words[0]!;
  const countries = words.filter((e) => !e.aggregate);
  if (countries.length === 1) return countries[0]!;
  if (words.length > 1) throw new ToolError(`"${raw}" matches several: ${words.slice(0, 8).map((e) => `${e.name} (${e.iso3})`).join(', ')}. Use one of the codes.`);
  throw new ToolError(`"${raw}" is not a country in the World Bank data. Use its name or ISO code, such as Japan or JPN.`);
}

// The World Bank's list names some countries in catalogue form ("Venezuela, RB", "Korea, Rep.");
// in a sentence they read by their everyday names.
const PLAIN_NAMES: Record<string, string> = {
  'Bahamas, The': 'the Bahamas', 'Gambia, The': 'the Gambia', 'Congo, Dem. Rep.': 'the Democratic Republic of the Congo', 'Congo, Rep.': 'the Republic of the Congo',
  'Egypt, Arab Rep.': 'Egypt', 'Micronesia, Fed. Sts.': 'Micronesia', 'Hong Kong SAR, China': 'Hong Kong', 'Macao SAR, China': 'Macao', 'Iran, Islamic Rep.': 'Iran',
  'Korea, Rep.': 'South Korea', 'Lao PDR': 'Laos', 'Venezuela, RB': 'Venezuela', 'Yemen, Rep.': 'Yemen', 'Kyrgyz Republic': 'Kyrgyzstan', 'Slovak Republic': 'Slovakia',
  'Russian Federation': 'Russia', 'Syrian Arab Republic': 'Syria', 'Brunei Darussalam': 'Brunei', 'Viet Nam': 'Vietnam', 'Turkiye': 'Türkiye', 'Naoero': 'Nauru',
  "Cote d'Ivoire": "Côte d'Ivoire", 'Curacao': 'Curaçao', 'Sao Tome and Principe': 'São Tomé and Príncipe', 'Sint Maarten (Dutch part)': 'Sint Maarten',
  'St. Kitts and Nevis': 'Saint Kitts and Nevis', 'St. Lucia': 'Saint Lucia', 'St. Vincent and the Grenadines': 'Saint Vincent and the Grenadines',
  'West Bank and Gaza': 'the West Bank and Gaza', 'World': 'the world', 'Euro area': 'the euro area', 'European Union': 'the European Union', 'Arab World': 'the Arab world',
};
// Countries whose English names take "the".
const WITH_THE = new Set(['United States', 'United Kingdom', 'United Arab Emirates', 'Netherlands', 'Philippines', 'Central African Republic', 'Dominican Republic',
  'Solomon Islands', 'Cayman Islands', 'Comoros', 'Maldives']);
const REGION = /^(Africa|Central Europe|East Asia|Europe|Latin America|Middle East|North America|South Asia|Sub-Saharan)/;

/** The economy's name as it reads in a sentence: "the United States", "Venezuela", 'the "IDA only" group'. */
export function placeName(e: Economy): string {
  if (PLAIN_NAMES[e.name]) return PLAIN_NAMES[e.name]!;
  if (WITH_THE.has(e.name)) return `the ${e.name}`;
  if (e.aggregate && !REGION.test(e.name)) return `the "${e.name}" group`;
  return e.name;
}
const capFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The price level of `to` over `from`: the product of each year's (1 + rate) after the earlier year. */
export function priceFactor(economy: Economy, from: number, to: number): { factor: number; missing: number[] } {
  const [lo, hi] = from <= to ? [from, to] : [to, from];
  let factor = 1;
  const missing: number[] = [];
  for (let year = lo + 1; year <= hi; year++) {
    const rate = economy.rates.get(year);
    if (rate === undefined) missing.push(year);
    else factor *= 1 + rate / 100;
  }
  return { factor: from <= to ? factor : 1 / factor, missing };
}

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const amount = (value: number) => {
  // toFixed writes 1e21 and above in exponent form ("1e+21", with no decimal point), so those are
  // written out in full digits; cents mean nothing at that size.
  const [whole, fraction] = (Math.abs(value) >= 1e21 ? `${BigInt(Math.round(Math.abs(value)))}.00` : Math.abs(value).toFixed(2)).split('.') as [string, string];
  return `${value < 0 ? '-' : ''}${group(whole)}.${fraction}`;
};
const percent = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;

/** "1991-1993, 1995" from a sorted list of years. */
function yearRanges(years: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < years.length; i++) {
    let j = i;
    while (j + 1 < years.length && years[j + 1] === years[j]! + 1) j++;
    parts.push(j === i ? String(years[i]) : `${years[i]}-${years[j]}`);
    i = j;
  }
  return parts.join(', ');
}

export const inflationByCountry: Engine = {
  id: 'inflation-by-country',
  params: {
    country: { type: 'string', default: 'United States', description: 'The country (or a World Bank group such as World or Euro area), by name or ISO code: United States, IND, GB.' },
    amount: { type: 'number', default: 100, description: 'The sum of money, in the country\'s currency of the starting year.' },
    fromYear: { type: 'number', default: 2000, description: 'The year the money is from.' },
    toYear: { type: 'number', default: 0, description: 'The year to express it in; 0 means the latest year with a figure. An earlier year than fromYear works too.' },
    showYears: { type: 'boolean', default: false, description: 'List each year\'s inflation rate and the running price level.' },
  },
  async run(args, platform) {
    const data = await load(platform);
    const economy = findEconomy(data, String(args.country));
    const from = Number(args.fromYear);
    const to = Number(args.toYear) === 0 ? economy.last : Number(args.toYear);
    const value = Number(args.amount);
    for (const [name, year] of [['fromYear', from], ['toYear', to]] as const) {
      if (!Number.isInteger(year)) throw new ToolError(`"${name}" must be a whole year`);
    }
    // A year's price level is known from the year before its first rate (the rate links the two).
    const earliest = economy.first - 1;
    for (const year of [from, to]) {
      if (year < earliest || year > economy.last) throw new ToolError(`${capFirst(placeName(economy))} has figures for ${earliest}-${economy.last} in the World Bank data; ${year} is outside that`);
    }
    const { factor, missing } = priceFactor(economy, from, to);
    if (missing.length) throw new ToolError(`The World Bank data for ${placeName(economy)} has no inflation figure for ${yearRanges(missing)}, so ${from} and ${to} cannot be linked; pick years without gaps between them`);
    const result = value * factor;
    const span = Math.abs(to - from);
    const yearly = span > 0 ? (Math.pow(from <= to ? factor : 1 / factor, 1 / span) - 1) * 100 : 0;
    const lines = [
      `${amount(value)} in ${from} is worth ${amount(result)} in ${to} in ${placeName(economy)} (${economy.iso3}).`,
    ];
    if (span === 0) lines.push('The two years are the same, so nothing changes.');
    else {
      const [lo, hi] = from <= to ? [from, to] : [to, from];
      const rise = ((from <= to ? factor : 1 / factor) - 1) * 100;
      lines.push(`Consumer prices changed by ${percent(rise)} from ${lo} to ${hi} (${span} year${span === 1 ? '' : 's'}): ${percent(yearly)} a year on average.`);
    }
    if (args.showYears && span > 0) {
      const [lo, hi] = from <= to ? [from, to] : [to, from];
      lines.push('', 'Year   Inflation   Price level');
      let level = 100;
      lines.push(`${lo}           -        100.00`);
      for (let year = lo + 1; year <= hi; year++) {
        const rate = economy.rates.get(year)!;
        level *= 1 + rate / 100;
        lines.push(`${year}  ${percent(rate).padStart(10)}  ${amount(level).padStart(12)}`);
      }
    }
    lines.push('', `Annual averages of consumer prices. Source: ${CPI_SOURCE}; data to ${data.last}, updated ${data.updated}.`);
    return {
      text: lines.join('\n'),
      data: { country: economy.name, iso3: economy.iso3, amount: value, fromYear: from, toYear: to, result: Number(result.toFixed(2)), factor: Number(factor.toFixed(6)), averagePercent: Number(yearly.toFixed(2)), dataYear: data.last },
    };
  },
};
