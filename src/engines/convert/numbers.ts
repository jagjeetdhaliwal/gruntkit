import { ToolError, type Engine } from '../../registry.ts';

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
const PREFIXES: Record<string, number> = { '0x': 16, '0b': 2, '0o': 8 };

const checkBase = (base: number, label: string) => {
  if (!Number.isInteger(base) || base < 2 || base > 36) throw new ToolError(`${label} must be a whole number from 2 to 36`);
};

export const numberBase: Engine = {
  id: 'number-base',
  params: {
    input: { type: 'text', description: 'A whole number of any size, optionally negative; spaces and underscores between digits are ignored.', required: true },
    from: { type: 'number', description: 'Base of the input (2-36). Omit to read a 0x, 0b or 0o prefix, or else base 10.' },
    to: { type: 'number', description: 'Base to write (2-36). Omit to get binary, octal, decimal and hexadecimal together.' },
  },
  run({ input, from, to }) {
    if (from !== undefined) checkBase(from, 'from');
    if (to !== undefined) checkBase(to, 'to');
    let body = input.trim().toLowerCase().replace(/[\s_]/g, '');
    const negative = body.startsWith('-');
    if (negative || body.startsWith('+')) body = body.slice(1);
    const prefixBase = PREFIXES[body.slice(0, 2)];
    let base: number = from ?? 10;
    if (prefixBase !== undefined && (from === undefined || from === prefixBase)) {
      base = prefixBase;
      body = body.slice(2);
    }
    if (body === '') throw new ToolError('input has no digits');
    let value = 0n;
    for (const ch of body) {
      const digit = DIGITS.indexOf(ch);
      if (digit < 0 || digit >= base) throw new ToolError(`"${ch}" is not a digit in base ${base}; pass the right base in "from"`);
      value = value * BigInt(base) + BigInt(digit);
    }
    if (negative) value = -value;
    const data: Record<string, unknown> = {
      fromBase: base,
      binary: value.toString(2),
      octal: value.toString(8),
      decimal: value.toString(10),
      hex: value.toString(16),
    };
    if (to === undefined) {
      return { text: (['binary', 'octal', 'decimal', 'hex'] as const).map((key) => `${key}: ${data[key]}`).join('\n'), data };
    }
    const result = value.toString(to);
    return { text: result, data: { ...data, toBase: to, result } };
  },
};

const ROMAN: [number, string][] = [
  [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
  [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
];
const ROMAN_FORM = /^M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/;

function toRoman(value: number): string {
  let rest = value;
  let out = '';
  for (const [size, letters] of ROMAN) {
    while (rest >= size) { out += letters; rest -= size; }
  }
  return out;
}

export const roman: Engine = {
  id: 'roman',
  params: {
    input: { type: 'text', description: 'A whole number from 1 to 3999, or a Roman numeral such as MCMXCIV.', required: true },
  },
  run({ input }) {
    const value = input.trim();
    if (/^\d+$/.test(value)) {
      const n = Number(value);
      if (n < 1 || n > 3999) throw new ToolError('Standard Roman numerals cover 1 to 3999 only');
      const numeral = toRoman(n);
      return { text: numeral, data: { number: n, roman: numeral } };
    }
    const numeral = value.toUpperCase();
    if (numeral === '' || !ROMAN_FORM.test(numeral)) {
      throw new ToolError(`"${value}" is neither a whole number nor a Roman numeral in standard form (I, V, X, L, C, D, M with subtractive pairs IV, IX, XL, XC, CD, CM)`);
    }
    let n = 0;
    let rest = numeral;
    for (const [size, letters] of ROMAN) {
      while (rest.startsWith(letters)) { n += size; rest = rest.slice(letters.length); }
    }
    return { text: String(n), data: { number: n, roman: numeral } };
  },
};

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = ['', 'thousand', 'million', 'billion', 'trillion', 'quadrillion', 'quintillion', 'sextillion',
  'septillion', 'octillion', 'nonillion', 'decillion'];
const MAX_DIGITS = SCALES.length * 3;

function belowThousand(n: number): string {
  const parts: string[] = [];
  if (n >= 100) parts.push(`${ONES[Math.floor(n / 100)]} hundred`);
  const rest = n % 100;
  if (rest >= 20) parts.push(rest % 10 ? `${TENS[Math.floor(rest / 10)]}-${ONES[rest % 10]}` : TENS[Math.floor(rest / 10)]!);
  else if (rest > 0) parts.push(ONES[rest]!);
  return parts.join(' ');
}

/** Spell out a string of decimal digits (short scale, no "and"). */
function integerWords(digits: string): string {
  const trimmed = digits.replace(/^0+(?=\d)/, '');
  if (trimmed.length > MAX_DIGITS) throw new ToolError(`Numbers with more than ${MAX_DIGITS} digits before the decimal point are not supported`);
  if (/^0*$/.test(trimmed)) return 'zero';
  const groups: string[] = [];
  for (let end = trimmed.length; end > 0; end -= 3) groups.unshift(trimmed.slice(Math.max(0, end - 3), end));
  return groups
    .map((group, i) => {
      const n = Number(group);
      const scale = SCALES[groups.length - 1 - i]!;
      return n === 0 ? '' : scale ? `${belowThousand(n)} ${scale}` : belowThousand(n);
    })
    .filter(Boolean)
    .join(' ');
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const numberWords: Engine = {
  id: 'number-words',
  params: {
    input: { type: 'text', description: 'A decimal number written in digits, such as 1234 or -0.56; thousands separators (commas, spaces, underscores) are ignored.', required: true },
    style: { type: 'enum', values: ['standard', 'cheque'], description: 'standard: plain words. cheque: capitalised words for the whole part, then the hundredths as a fraction.', default: 'standard' },
    currency: { type: 'string', description: 'Word that follows the amount, such as "dollars" or "euros"; empty for none.', default: 'dollars' },
  },
  run({ input, style, currency }) {
    const cleaned = input.trim().replace(/[,\s_]/g, '');
    const match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(cleaned);
    if (!match || (match[2] === '' && (match[3] ?? '') === '')) {
      throw new ToolError('input must be a number written in digits, for example 1234.56');
    }
    const negative = match[1] === '-';
    const whole = match[2] || '0';
    const fraction = match[3] ?? '';

    if (style === 'cheque') {
      if (negative) throw new ToolError('An amount on a cheque cannot be negative');
      // Trailing zeros past the cents change nothing: 12.340 is 12.34.
      if (fraction.replace(/0+$/, '').length > 2) throw new ToolError('An amount on a cheque has at most two decimal places; round it first');
      const cents = fraction.slice(0, 2).padEnd(2, '0');
      const unit = String(currency).trim();
      const text = `${capitalise(integerWords(whole))} and ${cents}/100${unit ? ` ${unit}` : ''}`;
      return { text, data: { words: text, whole: whole.replace(/^0+(?=\d)/, ''), hundredths: cents } };
    }

    const isZero = /^0*$/.test(whole) && /^0*$/.test(fraction);
    let words = integerWords(whole);
    if (fraction !== '') words += ` point ${[...fraction].map((digit) => ONES[Number(digit)]).join(' ')}`;
    if (negative && !isZero) words = `minus ${words}`;
    return { text: words, data: { words } };
  },
};
