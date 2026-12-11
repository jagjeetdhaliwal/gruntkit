// US baby-name popularity from the Social Security Administration's national data (public domain),
// in the compact form built by scripts/build-baby-names.ts (see src/data/README.md). It holds a
// count for every year for each name and sex with at least 1,000 births in all, or that ranked in
// the top 1,000 of its sex in some year; ranks worked out from it are exact down to 1,000.
import { ToolError, type Engine } from '../../registry.ts';
import { need, type Platform } from '../../platform.ts';

export type Sex = 'F' | 'M';

export interface NameRecord {
  name: string;
  sex: Sex;
  /** Births in each year from `first` to `last` (0 means fewer than 5, which the SSA does not list). */
  counts: Int32Array;
  total: number;
}

export interface BabyNames {
  first: number;
  last: number;
  /** A name kept with fewer births than this in all was in some year's top `top`. */
  minTotal: number;
  top: number;
  /** All births listed for each sex in each year, over every name in the SSA files. */
  births: Record<Sex, number[]>;
  records: NameRecord[];
  /** Lower-case name to its records, girls before boys. */
  byName: Map<string, NameRecord[]>;
}

/** Read the text built by scripts/build-baby-names.ts. */
export function parseBabyNames(text: string): BabyNames {
  let first = 0;
  let last = 0;
  let minTotal = 0;
  let top = 0;
  const births: Record<Sex, number[]> = { F: [], M: [] };
  const records: NameRecord[] = [];
  const byName = new Map<string, NameRecord[]>();
  const b36 = (s: string) => (s === '' ? 0 : parseInt(s, 36));
  for (const line of text.split('\n')) {
    if (line === '' || line.startsWith('#')) continue;
    if (line.startsWith('@years ')) {
      [first, last, minTotal, top] = line.slice(7).split(' ').map(Number) as [number, number, number, number];
    } else if (line.startsWith('@births ')) {
      births[line[8] as Sex] = line.slice(10).split(',').map(b36);
    } else {
      const [name, sex, start, values] = line.split('|') as [string, Sex, string, string];
      const counts = new Int32Array(last - first + 1);
      const offset = b36(start);
      let total = 0;
      values.split(',').forEach((v, i) => { const n = b36(v); counts[offset + i] = n; total += n; });
      const record: NameRecord = { name, sex, counts, total };
      records.push(record);
      const key = name.toLowerCase();
      const list = byName.get(key);
      if (list) list.push(record);
      else byName.set(key, [record]);
    }
  }
  if (!first || !births.F.length || !births.M.length) throw new Error('The baby-name data could not be read');
  for (const list of byName.values()) list.sort((a, b) => (a.sex < b.sex ? -1 : 1));
  return { first, last, minTotal, top, births, records, byName };
}

// Parsed once per loader, so the data is read only when the tool first runs.
const cached = new WeakMap<() => Promise<string>, Promise<BabyNames>>();
function load(platform: Platform): Promise<BabyNames> {
  const loader = need(platform, 'babyNames');
  let data = cached.get(loader);
  if (!data) {
    data = loader().then(parseBabyNames);
    data.catch(() => cached.delete(loader)); // let a failed fetch be tried again
    cached.set(loader, data);
  }
  return data;
}

/** Names of one sex with births in a year, most first (ties by name), each with its rank: 1 + the number with more births. */
interface Row { record: NameRecord; rank: number; count: number }
const rankings = new WeakMap<BabyNames, Map<string, Row[]>>();
function ranked(data: BabyNames, sex: Sex, year: number): Row[] {
  let byYear = rankings.get(data);
  if (!byYear) rankings.set(data, (byYear = new Map()));
  const key = `${sex}${year}`;
  let rows = byYear.get(key);
  if (!rows) {
    const i = year - data.first;
    rows = data.records.filter((r) => r.sex === sex && r.counts[i]! > 0).map((record) => ({ record, rank: 0, count: record.counts[i]! }));
    rows.sort((a, b) => b.count - a.count || (a.record.name < b.record.name ? -1 : 1));
    rows.forEach((row, n, all) => { row.rank = n > 0 && all[n - 1]!.count === row.count ? all[n - 1]!.rank : n + 1; });
    byYear.set(key, rows);
  }
  return rows;
}

/** The rank in a year when it is exact (within the top `data.top`), else undefined. */
function rankOf(data: BabyNames, record: NameRecord, year: number): number | undefined {
  const i = year - data.first;
  const count = record.counts[i]!;
  if (count === 0) return undefined;
  // Counting is quicker than sorting the whole year when only one rank is wanted.
  let rank = 1;
  for (const other of data.records) if (other.sex === record.sex && other.counts[i]! > count && ++rank > data.top) return undefined;
  return rank;
}

const group = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** A whole percentage with its sign, halves rounded away from zero. */
const percent = (n: number) => `${n > 0 ? '+' : n < 0 ? '-' : ''}${Math.round(Math.abs(n))}%`;
const SEX_WORD: Record<Sex, string> = { F: 'girls', M: 'boys' };
const BARS = '▁▂▃▄▅▆▇█';

/** "2019-2021, 2023" from a sorted list of years. */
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

/** Change from ten years before `year`: a percentage, or "new" when there were fewer than 5 births then. */
function change(record: NameRecord, data: BabyNames, year: number): { before: number; now: number; text: string } {
  const now = record.counts[year - data.first]!;
  const before = record.counts[year - 10 - data.first]!;
  return { before, now, text: before === 0 ? (now === 0 ? 'none' : 'new') : percent(((now - before) / before) * 100) };
}

function describe(record: NameRecord, data: BabyNames, year: number) {
  const { counts, sex } = record;
  let peak = 0;
  counts.forEach((n, i) => { if (n > counts[peak]!) peak = i; });
  const peakYear = data.first + peak;
  const rankYears: number[] = [];
  let bestRank: number | undefined;
  for (let y = data.first; y <= data.last; y++) {
    if (counts[y - data.first] === 0) continue;
    const rank = rankOf(data, record, y);
    if (rank === undefined) continue;
    if (bestRank === undefined || rank < bestRank) { bestRank = rank; rankYears.length = 0; }
    if (rank === bestRank) rankYears.push(y);
  }
  const count = counts[year - data.first]!;
  const rank = count > 0 ? rankOf(data, record, year) : undefined;
  const share = count > 0 ? (count / data.births[sex][year - data.first]!) * 100 : 0;
  const decades: { from: number; to: number; count: number }[] = [];
  for (let from = Math.floor(data.first / 10) * 10; from <= data.last; from += 10) {
    const lo = Math.max(from, data.first);
    const hi = Math.min(from + 9, data.last);
    let sum = 0;
    for (let y = lo; y <= hi; y++) sum += counts[y - data.first]!;
    decades.push({ from: lo, to: hi, count: sum });
  }
  const trend = year - 10 >= data.first ? change(record, data, year) : undefined;
  return { peakYear, peakCount: counts[peak]!, bestRank, bestRankYears: rankYears, count, rank, share, decades, trend };
}

function lookupText(record: NameRecord, data: BabyNames, year: number): { text: string; data: unknown } {
  const d = describe(record, data, year);
  const lines = [
    `${record.name} (${SEX_WORD[record.sex]})`,
    `Total births ${data.first}-${data.last}: ${group(record.total)}`,
    `Peak year: ${d.peakYear}, with ${group(d.peakCount)} births`,
    d.bestRank === undefined ? `Best rank: never in the top ${group(data.top)}` : `Best rank: ${d.bestRank}, in ${yearRanges(d.bestRankYears)}`,
  ];
  const where = d.count === 0 ? 'fewer than 5 births'
    : `${d.rank === undefined ? `outside the top ${group(data.top)}` : `rank ${d.rank}`}, ${group(d.count)} births (${d.share < 0.01 ? 'under 0.01' : d.share.toFixed(2)}% of ${SEX_WORD[record.sex]})`;
  lines.push(`In ${year}: ${where}`);
  if (d.trend) lines.push(`Change since ${year - 10}: ${d.trend.text} (${group(d.trend.before)} births then)`);
  const max = Math.max(...d.decades.map((x) => x.count));
  const labels = d.decades.map((x) => (x.to - x.from === 9 ? `${x.from}s` : `${x.from}-${String(x.to).slice(2)}`));
  const width = Math.max(...labels.map((l) => l.length));
  const counts = d.decades.map((x) => group(x.count));
  const numWidth = Math.max(...counts.map((c) => c.length));
  lines.push('By decade:');
  d.decades.forEach((x, i) => {
    const bar = x.count === 0 ? '' : ` ${BARS[Math.min(7, Math.max(0, Math.ceil((x.count / max) * 8) - 1))]}`;
    lines.push(`  ${labels[i]!.padEnd(width)}  ${counts[i]!.padStart(numWidth)}${bar}`);
  });
  return {
    text: lines.join('\n'),
    data: {
      name: record.name, sex: record.sex === 'F' ? 'female' : 'male', total: record.total,
      peakYear: d.peakYear, peakCount: d.peakCount, bestRank: d.bestRank ?? null, bestRankYears: d.bestRankYears,
      year, count: d.count, rank: d.rank ?? null, sharePercent: Math.round(d.share * 1000) / 1000,
      changeSince: d.trend ? { year: year - 10, count: d.trend.before } : null,
      decades: d.decades,
      firstYear: data.first, counts: [...record.counts],
    },
  };
}

export const babyNames: Engine = {
  id: 'baby-names',
  params: {
    name: { type: 'string', description: 'A first name to look up, such as "Olivia". Leave empty to list the top names of a year.', default: '' },
    sex: { type: 'enum', values: ['both', 'female', 'male'], description: 'Girls, boys or both.', default: 'both' },
    year: { type: 'number', description: 'The year for the list, or for the rank shown in a look-up: 1880 to 2025.', default: 2025 },
    startsWith: { type: 'string', description: 'List only names that start with these letters.', default: '' },
    length: { type: 'number', description: 'List only names with exactly this many letters; 0 for any.', default: 0 },
    trend: { type: 'enum', values: ['any', 'rising', 'falling'], description: 'List only names with more (rising) or fewer (falling) births than 10 years before the year.', default: 'any' },
    limit: { type: 'number', description: 'The most names to list for each sex (1-1000).', default: 20 },
  },
  async run(args, platform) {
    const data = await load(platform);
    const { year, length, limit } = args;
    if (!Number.isInteger(year) || year < data.first || year > data.last) throw new ToolError(`"year" must be a whole number from ${data.first} to ${data.last}`);
    const sexes: Sex[] = args.sex === 'female' ? ['F'] : args.sex === 'male' ? ['M'] : ['F', 'M'];
    const name = String(args.name).trim();

    if (name !== '') {
      if (!/^[A-Za-z]+$/.test(name)) throw new ToolError('"name" may contain only the letters A to Z, as in the SSA data (no spaces, hyphens or accents)');
      const found = (data.byName.get(name.toLowerCase()) ?? []).filter((r) => sexes.includes(r.sex)).sort((a, b) => b.total - a.total);
      if (found.length === 0) {
        const who = sexes.length === 1 ? ` for ${SEX_WORD[sexes[0]!]}` : '';
        return {
          text: `No record of "${name}"${who}. The data keeps names with at least ${group(data.minTotal)} US births since ${data.first}, or a top-${group(data.top)} rank in some year.`,
          data: { name, records: [] },
        };
      }
      const parts = found.map((r) => lookupText(r, data, year));
      return { text: parts.map((p) => p.text).join('\n\n'), data: { name: found[0]!.name, records: parts.map((p) => p.data) } };
    }

    if (!Number.isInteger(length) || length < 0 || length > 20) throw new ToolError('"length" must be a whole number from 0 to 20');
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new ToolError('"limit" must be a whole number from 1 to 1000');
    const starts = String(args.startsWith).trim().toLowerCase();
    if (!/^[a-z]*$/.test(starts)) throw new ToolError('"startsWith" may contain only the letters a to z');
    const trend = args.trend as 'any' | 'rising' | 'falling';
    if (trend !== 'any' && year - 10 < data.first) throw new ToolError(`"trend" compares with 10 years before, so the year must be ${data.first + 10} or later`);

    const filters = [
      starts ? `starting with "${starts.toUpperCase()[0]}${starts.slice(1)}"` : '',
      length ? `${length} letters` : '',
      trend !== 'any' ? `${trend} since ${year - 10}` : '',
    ].filter(Boolean);
    const lists = sexes.map((sex) => {
      const rows = ranked(data, sex, year).filter(({ record, count }) => {
        if (starts && !record.name.toLowerCase().startsWith(starts)) return false;
        if (length && record.name.length !== length) return false;
        if (trend === 'any') return true;
        const before = record.counts[year - 10 - data.first]!;
        return trend === 'rising' ? count > before : count < before;
      });
      const shown = rows.slice(0, limit).map((row) => ({
        rank: row.rank <= data.top ? row.rank : null, name: row.record.name, count: row.count,
        ...(trend !== 'any' ? { change: change(row.record, data, year).text } : {}),
      }));
      return { sex, shown, total: rows.length };
    });

    const blocks = lists.map(({ sex, shown, total }) => {
      const word = SEX_WORD[sex];
      const heading = filters.length ? `${word[0]!.toUpperCase()}${word.slice(1)}' names ${filters.join(', ')}, ${year}` : `Top ${word}' names, ${year}`;
      if (shown.length === 0) return `${heading}: none`;
      const rankWidth = Math.max(...shown.map((r) => String(r.rank ?? '-').length));
      const nameWidth = Math.max(...shown.map((r) => r.name.length));
      const countWidth = Math.max(...shown.map((r) => group(r.count).length));
      const rows = shown.map((r) => {
        const base = `${String(r.rank ?? '-').padStart(rankWidth)}  ${r.name.padEnd(nameWidth)}  ${group(r.count).padStart(countWidth)}`;
        return r.change === undefined ? base : `${base}  ${r.change}`;
      });
      const more = total > shown.length ? `\n… and ${group(total - shown.length)} more` : '';
      return `${heading}\n${rows.join('\n')}${more}`;
    });
    const below = lists.some((l) => l.shown.some((r) => r.rank === null));
    const note = below ? `\n\nA rank of "-" is below the top ${group(data.top)}; there the list holds only names with at least ${group(data.minTotal)} births in all.` : '';
    return {
      text: blocks.join('\n\n') + note,
      data: { year, lists: lists.map(({ sex, shown, total }) => ({ sex: sex === 'F' ? 'female' : 'male', matches: total, names: shown })) },
    };
  },
};
