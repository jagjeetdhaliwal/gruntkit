// Builds src/data/cpi-inflation.txt, the compact data behind the inflation-by-country tool, from the
// World Bank's indicator FP.CPI.TOTL.ZG, "Inflation, consumer prices (annual %)" (World Development
// Indicators, licence CC BY 4.0). Download the two JSON files, then:
//
//   curl -o cpi.json 'https://api.worldbank.org/v2/country/all/indicator/FP.CPI.TOTL.ZG?format=json&per_page=30000'
//   curl -o countries.json 'https://api.worldbank.org/v2/country?format=json&per_page=400'
//   node scripts/build-inflation.ts cpi.json countries.json [output file]
//
// The output (see src/data/README.md for the format) keeps, for each economy with at least one
// figure, every year's annual inflation in percent, rounded to 4 decimal places.
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const [cpiPath, countriesPath, output = new URL('../src/data/cpi-inflation.txt', import.meta.url).pathname] = process.argv.slice(2);
if (!cpiPath || !countriesPath) {
  console.error('Usage: node scripts/build-inflation.ts <cpi.json> <countries.json> [output file]');
  process.exit(1);
}

interface Row { country: { id: string; value: string }; countryiso3code: string; date: string; value: number | null }
interface Country { id: string; iso2Code: string; name: string; region: { value: string } }
const [meta, rows] = JSON.parse(readFileSync(cpiPath, 'utf8')) as [{ lastupdated: string; total: number }, Row[]];
const [, countries] = JSON.parse(readFileSync(countriesPath, 'utf8')) as [unknown, Country[]];
if (rows.length !== meta.total) throw new Error(`Expected ${meta.total} rows, found ${rows.length}: download with a larger per_page`);

const info = new Map(countries.map((c) => [c.id, c]));
const series = new Map<string, Map<number, number>>();
for (const row of rows) {
  if (row.value === null || !row.countryiso3code) continue;
  if (!Number.isFinite(row.value)) throw new Error(`Not a number: ${JSON.stringify(row)}`);
  let years = series.get(row.countryiso3code);
  if (!years) series.set(row.countryiso3code, (years = new Map()));
  years.set(Number(row.date), row.value);
}
const allYears = [...series.values()].flatMap((m) => [...m.keys()]);
const first = Math.min(...allYears);
const last = Math.max(...allYears);

const lines = [
  '# Inflation, consumer prices (annual %): World Bank indicator FP.CPI.TOTL.ZG, World Development Indicators.',
  '# Licence: CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Source: https://data.worldbank.org/indicator/FP.CPI.TOTL.ZG',
  `# Built by scripts/build-inflation.ts. Lines: ISO3|ISO2|name|kind (c country, a aggregate)|first year with a figure|percent per year (empty = no figure).`,
  `@years ${first} ${last}`,
  `@updated ${meta.lastupdated}`,
];
const codes = [...series.keys()].sort();
for (const code of codes) {
  const country = info.get(code);
  if (!country) throw new Error(`No country record for ${code}`);
  const years = series.get(code)!;
  const start = Math.min(...years.keys());
  const end = Math.max(...years.keys());
  const values: string[] = [];
  for (let year = start; year <= end; year++) {
    const value = years.get(year);
    values.push(value === undefined ? '' : String(Number(value.toFixed(4))));
  }
  const kind = country.region.value.trim() === 'Aggregates' ? 'a' : 'c';
  lines.push(`${code}|${country.iso2Code}|${country.name.trim()}|${kind}|${start}|${values.join(',')}`);
}
const text = `${lines.join('\n')}\n`;
writeFileSync(output, text);
console.log(`${codes.length} economies, ${first}-${last}, updated ${meta.lastupdated}: ${text.length} bytes, ${gzipSync(text).length} gzipped -> ${output}`);
