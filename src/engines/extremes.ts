// The largest and smallest of many numbers. Math.max(...values) passes every value as an argument,
// and past some 100,000 values that overflows the call stack; these loop instead.

/** The largest value, or `floor` if larger (Math.max(floor, ...values) without the spread); NaN if any value is NaN. */
export function maxOf(values: Iterable<number>, floor = -Infinity): number {
  let best = floor;
  for (const value of values) {
    if (Number.isNaN(value)) return NaN;
    if (value > best) best = value;
  }
  return best;
}

/** The smallest value, or `ceiling` if smaller (Math.min(ceiling, ...values) without the spread); NaN if any value is NaN. */
export function minOf(values: Iterable<number>, ceiling = Infinity): number {
  let best = ceiling;
  for (const value of values) {
    if (Number.isNaN(value)) return NaN;
    if (value < best) best = value;
  }
  return best;
}
