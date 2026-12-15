import { ToolError, type Engine } from '../../registry.ts';
import { round12 } from './csv.ts';
import { maxOf } from '../extremes.ts';
import { refuseCommaNumbers } from '../calc/util.ts';

function parseNumbers(input: string): number[] {
  // The same decimal-comma check as every other number list (calc/util.ts).
  refuseCommaNumbers(input);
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
  const t = h - low;
  // b - a overflows when the two are near opposite ends of the double range; the weighted form does not.
  return Number.isFinite(b - a) ? a + t * (b - a) : a * (1 - t) + b * t;
}

const formatLine = (label: string, value: unknown) => `${label}: ${Array.isArray(value) ? (value.length ? value.join(', ') : 'none') : value ?? 'undefined'}`;

export const statistics: Engine = {
  id: 'statistics',
  formula: [{
    title: 'Standard deviation and mean',
    when: { lead: 'summary' },
    lines: ['s = √(Σ((x − mean)²) ÷ (n − 1))', 'σ = √(Σ((x − mean)²) ÷ n)', 'mean = Σ(x) ÷ n', 'n = count(x)'],
    where: {
      s: 'the sample standard deviation, for numbers that are a sample of a larger group',
      σ: 'the population standard deviation, for numbers that are the whole group',
      mean: 'the mean of the numbers', n: 'how many numbers there are', x: 'the numbers',
    },
    assumes: [
      'The variance is the standard deviation squared, so the sample variance is s² and the population variance σ².',
      'A sample needs two or more numbers, as it divides by n − 1.',
    ],
    inputs: { x: 'input' },
    results: { s: 'sampleStdDev', σ: 'populationStdDev', mean: 'mean' },
    cases: [{ input: '2, 4, 4, 4, 5, 5, 7, 9' }, { input: '12.5 14 9.75 11 16.25' }, { input: '100, 250, 175' }, { input: '-3 0 3 8 21' }, { input: '1.2, 1.9' }],
  }, {
    title: 'Outliers',
    when: { lead: 'outliers' },
    lines: ['low = Q1 − 1.5 × IQR', 'high = Q3 + 1.5 × IQR', 'IQR = Q3 − Q1'],
    where: {
      low: 'the lower fence: a number below it is an outlier', high: 'the upper fence: a number above it is an outlier',
      IQR: 'the interquartile range', Q1: 'the first quartile, which a quarter of the numbers lie below', Q3: 'the third quartile, which three quarters lie below',
    },
    assumes: ['These are Tukey’s fences.', 'The quartiles are worked out as Excel’s PERCENTILE.INC does, by reading between the two nearest numbers.'],
    inputs: { Q1: 'data:q1', Q3: 'data:q3' },
    results: { low: 'lowerFence', high: 'upperFence', IQR: 'iqr' },
    cases: [{ input: '2, 4, 4, 4, 5, 5, 7, 9', lead: 'outliers' }, { input: '12.5 14 9.75 11 16.25 48', lead: 'outliers' }, { input: '100, 250, 175, 90', lead: 'outliers' }, { input: '-3 0 3 8 21', lead: 'outliers' }],
  }],
  params: {
    input: { type: 'text', description: 'Numbers separated by spaces, commas, semicolons or new lines.', required: true },
    lead: { type: 'enum', values: ['summary', 'outliers'], default: 'summary', description: 'What the text starts with: summary gives count, mean, median and the rest in the usual order; outliers puts the outliers and the fences first.' },
  },
  run({ input, lead }) {
    const values = parseNumbers(input);
    const sorted = [...values].sort((a, b) => a - b);
    const n = values.length;
    // Work on the values divided by a power of two near the largest, so squares and sums of values near
    // the top of the double range do not overflow on the way; a power of two changes no rounding.
    let largest = 0;
    for (const value of values) largest = Math.max(largest, Math.abs(value));
    const scale = largest > 0 ? 2 ** Math.floor(Math.log2(largest)) : 1;
    const scaled = values.map((value) => value / scale);
    const scaledTotal = sum(scaled);
    const scaledMean = scaledTotal / n;
    const scaledSquares = sum(scaled.map((value) => (value - scaledMean) ** 2));
    const total = scaledTotal * scale;
    const mean = scaledMean * scale;
    const variance = (divisor: number) => (scaledSquares / divisor) * scale * scale;
    const stdDev = (divisor: number) => Math.sqrt(scaledSquares / divisor) * scale;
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
      populationVariance: round12(variance(n)),
      populationStdDev: round12(stdDev(n)),
      sampleVariance: n > 1 ? round12(variance(n - 1)) : null,
      sampleStdDev: n > 1 ? round12(stdDev(n - 1)) : null,
    };
    const overflowed = Object.entries(data).filter(([, value]) => typeof value === 'number' && !Number.isFinite(value)).map(([key]) => key);
    if (overflowed.length) {
      throw new ToolError(`The ${overflowed.join(', ')} of these numbers ${overflowed.length === 1 ? 'is' : 'are'} beyond the largest number a double can hold (about 1.8e308); scale the numbers down (divide them by a power of ten) and scale the results back`);
    }
    // The outlier finder's page leads with its answer; the data keeps one order.
    const first = lead === 'outliers' ? ['outliers', 'lowerFence', 'upperFence'] : [];
    const lines = [...first.map((key) => [key, data[key as keyof typeof data]] as const), ...Object.entries(data).filter(([key]) => !first.includes(key))];
    const text = lines.map(([key, value]) => formatLine(key, value === null ? 'undefined (needs 2 or more values)' : value)).join('\n');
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
      description: 'inclusive: the same as Excel PERCENTILE and PERCENTILE.INC and the NumPy default; use this if unsure. exclusive: Excel PERCENTILE.EXC, which needs more values for percentiles near 0 or 100. nearest-rank: always one of the values, with no interpolation. (Ranks: inclusive (n-1)p+1, R type 7; exclusive (n+1)p, R type 6; nearest-rank ceil(n*p).)',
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
        // Bounds rounded inward to two decimals, so both shown values are accepted.
        const low = Math.ceil(round12((100 / (n + 1)) * 100)) / 100, high = Math.floor(round12(((100 * n) / (n + 1)) * 100)) / 100;
        throw new ToolError(`The exclusive method needs a percentile from ${low} to ${high} for ${n} values; use the inclusive method outside that range`);
      }
      const low = Math.floor(rank);
      const a = sorted[low - 1]!;
      value = a + (rank - low) * ((sorted[Math.min(low, n - 1)]!) - a);
    }
    const result = round12(value);
    const whole = Math.abs(percent % 100);
    const suffix = !Number.isInteger(percent) || (whole >= 11 && whole <= 13) ? 'th' : ['th', 'st', 'nd', 'rd'][percent % 10] ?? 'th';
    return {
      text: String(result),
      data: { percentile: percent, value: result, method, count: n },
      note: `The ${percent}${suffix} percentile of ${n} value${n === 1 ? '' : 's'} (${method} method).`,
    };
  },
};
