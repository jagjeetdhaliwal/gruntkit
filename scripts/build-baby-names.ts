// Builds src/data/baby-names.txt, the compact data behind the baby-name-explorer tool, from the
// US Social Security Administration's national baby-name files (yob1880.txt ... yobNNNN.txt, each
// line "Name,F|M,count"; the SSA leaves out names with fewer than 5 births in a year). The data
// is a US government work in the public domain. Download names.zip from
// https://www.ssa.gov/oact/babynames/limits.html, unzip it, then:
//
//   node scripts/build-baby-names.ts <folder with the yob files> [output file]
//
// What it keeps (see src/data/README.md for the format):
// - every name and sex pair with at least MIN_TOTAL births over all years, or that ranked in the
//   top TOP of its sex in any year, with its count for every year;
// - the total births of each sex in each year, over all names in the files (kept or not).
// Ranks worked out from the kept names are exact down to TOP, because every name above a
// top-TOP name in some year is itself in the top TOP that year, and so is kept.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const MIN_TOTAL = 1000;
const TOP = 1000;

const [folder, output = new URL('../src/data/baby-names.txt', import.meta.url).pathname] = process.argv.slice(2);
if (!folder) {
  console.error('Usage: node scripts/build-baby-names.ts <folder with yob*.txt> [output file]');
  process.exit(1);
}

const years = readdirSync(folder).map((f) => /^yob(\d{4})\.txt$/.exec(f)?.[1]).filter((y): y is string => !!y).map(Number).sort((a, b) => a - b);
const first = years[0]!;
const last = years[years.length - 1]!;
if (years.length !== last - first + 1) throw new Error(`Missing years between ${first} and ${last}`);
const span = last - first + 1;

const counts = new Map<string, number[]>();
const totals = new Map<string, number>();
const top = new Set<string>();
const births = { F: new Array<number>(span).fill(0), M: new Array<number>(span).fill(0) };

for (const year of years) {
  const seen = { F: 0, M: 0 };
  for (const line of readFileSync(join(folder, `yob${year}.txt`), 'utf8').split(/\r?\n/)) {
    if (line.trim() === '') continue;
    const m = /^([A-Za-z]+),([FM]),(\d+)$/.exec(line.trim());
    if (!m) throw new Error(`yob${year}.txt: cannot read "${line}"`);
    const [, name, sex, n] = m as unknown as [string, string, 'F' | 'M', string];
    const count = Number(n);
    const key = `${name}|${sex}`;
    // The files list each sex by count, highest first, so the first TOP lines of a sex are its top TOP.
    if (++seen[sex] <= TOP) top.add(key);
    let series = counts.get(key);
    if (!series) counts.set(key, (series = new Array<number>(span).fill(0)));
    series[year - first] = count;
    totals.set(key, (totals.get(key) ?? 0) + count);
    births[sex][year - first]! += count;
  }
}

const kept = [...counts.keys()].filter((key) => totals.get(key)! >= MIN_TOTAL || top.has(key)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const b36 = (n: number) => (n === 0 ? '' : n.toString(36));

const lines = [
  `# US Social Security Administration, national baby-name data (names with at least 5 births), ${first}-${last}. Public domain.`,
  `# Built by scripts/build-baby-names.ts: names with at least ${MIN_TOTAL} births in all, or in the top ${TOP} of their sex in any year. Format: src/data/README.md.`,
  `@years ${first} ${last} ${MIN_TOTAL} ${TOP}`,
  `@births F ${births.F.map(b36).join(',')}`,
  `@births M ${births.M.map(b36).join(',')}`,
];
for (const key of kept) {
  const series = counts.get(key)!;
  const start = series.findIndex((n) => n > 0);
  let end = series.length;
  while (series[end - 1] === 0) end--;
  lines.push(`${key}|${start.toString(36)}|${series.slice(start, end).map(b36).join(',')}`);
}
const text = `${lines.join('\n')}\n`;
writeFileSync(output, text);
console.log(`${kept.length} names of ${counts.size} kept, ${first}-${last}: ${text.length} bytes, ${gzipSync(text, { level: 9 }).length} gzipped -> ${output}`);
