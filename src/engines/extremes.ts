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

// The same trouble with target.push(...items) and String.fromCharCode(...codes): each item becomes an
// argument. These do it without the spread, for lists whose length the input decides.

/** Appends every item to `target` (target.push(...items) without the spread); returns `target`. */
export function pushAll<T>(target: T[], items: Iterable<T>): T[] {
  for (const item of items) target.push(item);
  return target;
}

/** One character per byte or code unit (String.fromCharCode(...codes) without the spread). */
export function charCodes(codes: ArrayLike<number>): string {
  let out = '';
  for (let i = 0; i < codes.length; i += 0x2000) out += String.fromCharCode(...(Array.prototype.slice.call(codes, i, i + 0x2000) as number[]));
  return out;
}

/** The string of these code points (String.fromCodePoint(...points) without the spread). */
export function codePoints(points: readonly number[]): string {
  let out = '';
  for (let i = 0; i < points.length; i += 0x2000) out += String.fromCodePoint(...points.slice(i, i + 0x2000));
  return out;
}
