import { ToolError, type Engine } from '../../registry.ts';
import { round12 } from './csv.ts';
import { maxOf } from '../extremes.ts';

function parseNumbers(input: string): number[] {
  const tokens = input.split(/[\s,;]+/).filter(Boolean);
  if (tokens.length === 0) throw new ToolError('Give at least one number, separated by spaces, commas or new lines');
  return tokens.map((token) => {
    const n = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(token) ? Number(token) : NaN;
    if (!Number.isFinite(n)) throw new ToolError(`"${token}" is not a number; use plain decimals such as 12, -3.5 or 1e6`);
    return n;
  });
}

/** Neumaier compensated sum: keeps the low-order bits a plain loop loses. */
function sum(values: readonly number[]): number {
  let total = 0, lost = 0;
  for (const value of values) {
    const next = total + value;
    lost += Math.abs(total) >= Math.abs(value) ? total - next + value : value - next + total;
    total = next;
  }
  return total + lost;
}

/** Linear interpolation between closest ranks: h = (n - 1) * p. Excel PERCENTILE.INC, R type 7. */
function inclusive(sorted: readonly number[], p: number): number {
  const h = (sorted.length - 1) * p;
  const low = Math.floor(h);
  const a = sorted[low]!;
  const b = sorted[Math.min(low + 1, sorted.length - 1)]!;
  return a + (h - low) * (b - a);
}

const formatLine = (label: string, value: unknown) => `${label}: ${Array.isArray(value) ? (value.length ? value.join(', ') : 'none') : value ?? 'undefined'}`;

export const statistics: Engine = {
  id: 'statistics',
  params: {
    input: { type: 'text', description: 'Numbers separated by spaces, commas, semicolons or new lines.', required: true },
  },
  run({ input }) {
    const values = parseNumbers(input);
    const sorted = [...values].sort((a, b) => a - b);
    const n = values.length;
    const total = sum(values);
    const mean = total / n;
    const squares = sum(values.map((value) => (value - mean) ** 2));
    const counts = new Map<number, number>();
    for (const value of sorted) counts.set(value, (counts.get(value) ?? 0) + 1);
    const top = maxOf(counts.values());
    const q1 = inclusive(sorted, 0.25), q3 = inclusive(sorted, 0.75);
    const data = {
      count: n,
      sum: round12(total),
      mean: round12(mean),
      median: round12(inclusive(sorted, 0.5)),
      mode: top > 1 ? [...counts].filter(([, count]) => count === top).map(([value]) => value) : [],
      min: sorted[0]!,
      max: sorted[n - 1]!,
      range: round12(sorted[n - 1]! - sorted[0]!),
      q1: round12(q1),
      q3: round12(q3),
      iqr: round12(q3 - q1),
      // Tukey's fences: values more than 1.5 IQR beyond the quartiles are outliers.
      lowerFence: round12(q1 - 1.5 * (q3 - q1)),
      upperFence: round12(q3 + 1.5 * (q3 - q1)),
      outliers: values.filter((value) => value < q1 - 1.5 * (q3 - q1) || value > q3 + 1.5 * (q3 - q1)),
      populationVariance: round12(squares / n),
      populationStdDev: round12(Math.sqrt(squares / n)),
      sampleVariance: n > 1 ? round12(squares / (n - 1)) : null,
      sampleStdDev: n > 1 ? round12(Math.sqrt(squares / (n - 1))) : null,
    };
    const text = Object.entries(data).map(([key, value]) => formatLine(key, value === null ? 'undefined (needs 2 or more values)' : value)).join('\n');
    return { text, data };
  },
};

export const percentile: Engine = {
  id: 'percentile',
  params: {
    input: { type: 'text', description: 'Numbers separated by spaces, commas, semicolons or new lines.', required: true },
    percentile: { type: 'number', description: 'The percentile to find, from 0 to 100.', required: true },
    method: {
      type: 'enum', values: ['inclusive', 'exclusive', 'nearest-rank'], default: 'inclusive',
      description: 'inclusive interpolates at rank (n-1)p+1 (Excel PERCENTILE.INC, R type 7); exclusive interpolates at rank (n+1)p (Excel PERCENTILE.EXC, R type 6); nearest-rank returns the value at rank ceil(n*p) with no interpolation.',
    },
  },
  run({ input, percentile: percent, method }) {
    const sorted = parseNumbers(input).sort((a, b) => a - b);
    const n = sorted.length;
    if (percent < 0 || percent > 100) throw new ToolError('percentile must be between 0 and 100');
    const p = percent / 100;
    let value: number;
    if (method === 'inclusive') value = inclusive(sorted, p);
    else if (method === 'nearest-rank') value = sorted[Math.max(1, Math.ceil(round12((n * percent) / 100))) - 1]!;
    else {
      const rank = (n + 1) * p;
      if (rank < 1 || rank > n) {
        throw new ToolError(`The exclusive method needs a percentile between ${round12(100 / (n + 1))} and ${round12((100 * n) / (n + 1))} for ${n} values; use the inclusive method outside that range`);
      }
      const low = Math.floor(rank);
      const a = sorted[low - 1]!;
      value = a + (rank - low) * ((sorted[Math.min(low, n - 1)]!) - a);
    }
    const result = round12(value);
    return { text: String(result), data: { percentile: percent, value: result, method, count: n } };
  },
};
