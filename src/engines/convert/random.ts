import { ToolError, type Engine } from '../../registry.ts';
import { swatches } from '../design/color.ts';

/** Uniform random integer in [0, limit), by rejection sampling: no modulo bias at any size. */
export function randomBelow(limit: bigint): bigint {
  if (limit <= 0n) throw new Error('limit must be positive');
  const bits = (limit - 1n).toString(2).length;
  const bytes = new Uint8Array(Math.ceil(bits / 8));
  const topMask = 0xff >> (bytes.length * 8 - bits);
  for (;;) {
    crypto.getRandomValues(bytes);
    bytes[0] = bytes[0]! & topMask;
    let value = 0n;
    for (const byte of bytes) value = (value << 8n) | BigInt(byte);
    if (value < limit) return value;
  }
}

export const randomIndex = (limit: number): number => Number(randomBelow(BigInt(limit)));

export function checkCount(count: number, max: number): void {
  if (!Number.isInteger(count) || count < 1 || count > max) throw new ToolError(`count must be a whole number from 1 to ${max}`);
}

/** The first `count` items of a uniformly random ordering (partial Fisher-Yates). */
export function sample<T>(items: readonly T[], count: number): T[] {
  const pool = [...items];
  for (let i = 0; i < count; i++) {
    const j = i + randomIndex(pool.length - i);
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, count);
}

export const randomNumber: Engine = {
  id: 'random-number',
  params: {
    min: { type: 'number', description: 'Smallest value allowed (whole number).', default: 1 },
    max: { type: 'number', description: 'Largest value allowed (whole number).', default: 100 },
    count: { type: 'number', description: 'How many numbers to draw (1-1000).', default: 1 },
    unique: { type: 'boolean', description: 'Never repeat a number within one result.', default: false },
    sorted: { type: 'boolean', description: 'List the numbers from smallest to largest, as lottery numbers are written, rather than in the order drawn.', default: false },
  },
  run({ min, max, count, unique, sorted }) {
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max)) throw new ToolError('min and max must be whole numbers within ±9007199254740991');
    if (max < min) throw new ToolError('max must not be smaller than min');
    checkCount(count, 1000);
    const span = BigInt(max) - BigInt(min) + 1n;
    if (unique && span < BigInt(count)) throw new ToolError(`Only ${span} different numbers exist from ${min} to ${max}; lower count or turn off unique`);
    const draw = () => Number(BigInt(min) + randomBelow(span));
    let numbers: number[];
    if (!unique) numbers = Array.from({ length: count }, draw);
    else if (span <= 4000n) numbers = sample(Array.from({ length: Number(span) }, (_, i) => min + i), count);
    else {
      const seen = new Set<number>();
      while (seen.size < count) seen.add(draw());
      numbers = [...seen];
    }
    if (sorted) numbers.sort((a, b) => a - b);
    return { text: numbers.join('\n'), data: { numbers, min, max } };
  },
};

function hsl(r: number, g: number, b: number): [number, number, number] {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const high = Math.max(rn, gn, bn);
  const low = Math.min(rn, gn, bn);
  const lightness = (high + low) / 2;
  const delta = high - low;
  if (delta === 0) return [0, 0, Math.round(lightness * 100)];
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  const hue = high === rn ? ((gn - bn) / delta + 6) % 6 : high === gn ? (bn - rn) / delta + 2 : (rn - gn) / delta + 4;
  return [Math.round(hue * 60) % 360, Math.round(saturation * 100), Math.round(lightness * 100)];
}

export const randomColor: Engine = {
  id: 'random-color',
  params: {
    count: { type: 'number', description: 'How many colours to draw (1-100).', default: 1 },
    format: { type: 'enum', values: ['hex', 'rgb', 'hsl'], description: 'Notation of the text output; data always has all three.', default: 'hex' },
  },
  run({ count, format }) {
    checkCount(count, 100);
    const colors = Array.from({ length: count }, () => {
      const value = randomIndex(0x1000000);
      const [r, g, b] = [value >> 16, (value >> 8) & 0xff, value & 0xff];
      const [h, s, l] = hsl(r, g, b);
      return { hex: `#${value.toString(16).padStart(6, '0')}`, rgb: `rgb(${r}, ${g}, ${b})`, hsl: `hsl(${h}, ${s}%, ${l}%)`, channels: { r, g, b, a: 1 } };
    });
    // A swatch of each, so the colours can be seen as well as read.
    const svg = swatches(colors.map((color) => color.channels), `${count === 1 ? 'The colour' : 'The colours'}: ${colors.map((color) => color.hex).join(', ')}`);
    const list = colors.map(({ hex, rgb, hsl: text }) => ({ hex, rgb, hsl: text }));
    return { text: list.map((color) => color[format as 'hex' | 'rgb' | 'hsl']).join('\n'), data: { colors: list, svg } };
  },
};

// Invented people only: common English-language given names and surnames, 64 of each.
const FIRST_NAMES = ('Ada Alan Alice Amir Anna Ben Bella Carl Chloe Clara Daniel Diana Eli Elena Emma Ethan Felix Fiona Grace Hana Harry '
  + 'Helen Hugo Ian Iris Isaac Ivy Jack Jane Jonah Julia Kai Kara Leo Lena Liam Lily Lucas Maria Mark Maya Mia Milo Nadia Nina Noah '
  + 'Nora Olive Omar Oscar Paul Petra Quinn Rosa Ruth Sam Sara Simon Tara Theo Tom Vera Will Zoe').split(' ');
const LAST_NAMES = ('Adams Allen Baker Barnes Bell Bennett Brooks Brown Carter Chen Clark Cole Cooper Davis Diaz Evans Fisher Foster '
  + 'Garcia Gray Green Hall Harris Hayes Hill Hughes Jones Kelly Khan Kim King Lee Lewis Lopez Martin Meyer Miller Moore Morgan Murphy '
  + 'Nelson Nguyen Novak Olsen Park Patel Perez Price Reed Rivera Rossi Ryan Santos Scott Shaw Silva Singh Stone Taylor Turner Walker '
  + 'Ward Wood Young').split(' ');

export const NAME_POOL = { first: FIRST_NAMES, last: LAST_NAMES };

export const randomName: Engine = {
  id: 'random-name',
  params: {
    count: { type: 'number', description: 'How many names to draw (1-100).', default: 1 },
    part: { type: 'enum', values: ['full', 'first', 'last'], description: 'Full name, given name only, or surname only.', default: 'full' },
  },
  run({ count, part }) {
    checkCount(count, 100);
    const pickFrom = (list: string[]) => list[randomIndex(list.length)]!;
    const names = Array.from({ length: count }, () =>
      part === 'first' ? pickFrom(FIRST_NAMES) : part === 'last' ? pickFrom(LAST_NAMES) : `${pickFrom(FIRST_NAMES)} ${pickFrom(LAST_NAMES)}`,
    );
    return { text: names.join('\n'), data: { names } };
  },
};

export const randomPick: Engine = {
  id: 'random-pick',
  params: {
    input: { type: 'text', description: 'The options, one per line; blank lines are ignored.', required: true },
    count: { type: 'number', description: 'How many to pick. With unique on, picking as many as there are options returns them all in random order.', default: 1 },
    unique: { type: 'boolean', description: 'Pick without replacement, so no option is chosen twice.', default: true },
  },
  run({ input, count, unique }) {
    const items = String(input).split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);
    if (items.length === 0) throw new ToolError('input has no options; put one option on each line');
    checkCount(count, 10_000);
    if (unique && count > items.length) throw new ToolError(`Cannot pick ${count} different options from ${items.length}; lower count or turn off unique`);
    const picked = unique ? sample(items, count) : Array.from({ length: count }, () => items[randomIndex(items.length)]!);
    return { text: picked.join('\n'), data: { picked, options: items.length } };
  },
};

export const dice: Engine = {
  id: 'dice',
  params: {
    input: { type: 'string', description: 'Dice notation: terms joined by + or -, each NdS (N dice with S sides, d% for d100) or a whole number, for example "2d6+3" or "d20 - 1".', default: '1d6' },
  },
  run({ input }) {
    const expression = String(input).trim().toLowerCase().replace(/\s*([+-])\s*/g, '$1');
    if (expression === '') throw new ToolError('input is empty; write dice such as "2d6+3"');
    const pieces = [...expression.matchAll(/([+-]?)(?:(\d*)d(\d+|%)|(\d+))/gy)];
    if (pieces.length === 0 || pieces.reduce((length, piece) => length + piece[0].length, 0) !== expression.length) {
      throw new ToolError(`Could not read "${input}" as dice notation. Examples: "d20", "2d6+3", "4d10 - 1d4"`);
    }
    // Summed as a BigInt: constants up to 2^53 - 1 each can add up past it (9007199254740991+2).
    let total = 0n;
    let diceCount = 0;
    const terms = pieces.map(([, op, howMany, sides, constant], index) => {
      if (index > 0 && op === '') throw new ToolError(`Put + or - between terms in "${input}"`);
      const sign = op === '-' ? -1 : 1;
      if (constant !== undefined) {
        const value = Number(constant);
        if (!Number.isSafeInteger(value)) throw new ToolError('A constant in the expression is too large');
        total += BigInt(sign * value);
        return { term: constant, sign, rolls: [] as number[], subtotal: sign * value };
      }
      const n = howMany === '' ? 1 : Number(howMany);
      const faces = sides === '%' ? 100 : Number(sides);
      if (n < 1 || n > 1000) throw new ToolError('Each term can roll 1 to 1000 dice');
      if (faces < 2 || faces > 1_000_000) throw new ToolError('A die needs 2 to 1,000,000 sides');
      diceCount += n;
      if (diceCount > 1000) throw new ToolError('At most 1000 dice per roll');
      const rolls = Array.from({ length: n }, () => randomIndex(faces) + 1);
      const subtotal = sign * rolls.reduce((sum, roll) => sum + roll, 0);
      total += BigInt(subtotal);
      return { term: `${n}d${faces}`, sign, rolls, subtotal };
    });
    const shown = terms
      .map((term, index) => `${term.sign < 0 ? '- ' : index > 0 ? '+ ' : ''}${term.rolls.length ? `${term.term} [${term.rolls.join(', ')}]` : term.term}`)
      .join(' ');
    return {
      text: `${shown} = ${total}`,
      data: { total: Number.isSafeInteger(Number(total)) ? Number(total) : total.toString(), terms: terms.map(({ term, sign, rolls, subtotal }) => ({ term, negative: sign < 0, rolls, subtotal })) },
    };
  },
};

export const coin: Engine = {
  id: 'coin',
  params: {
    count: { type: 'number', description: 'How many fair coin flips (1-1000).', default: 1 },
  },
  run({ count }) {
    checkCount(count, 1000);
    const flips = Array.from({ length: count }, () => (randomIndex(2) === 0 ? 'heads' : 'tails'));
    const heads = flips.filter((flip) => flip === 'heads').length;
    const summary = count > 1 ? `\nheads: ${heads}, tails: ${count - heads}` : '';
    return { text: flips.join('\n') + summary, data: { flips, heads, tails: count - heads } };
  },
};
