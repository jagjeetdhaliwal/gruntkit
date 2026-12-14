import { ToolError, type Engine } from '../../registry.ts';

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
const PREFIXES: Record<string, number> = { '0x': 16, '0b': 2, '0o': 8 };

const checkBase = (base: number, label: string) => {
  if (!Number.isInteger(base) || base < 2 || base > 36) throw new ToolError(`${label} must be a whole number from 2 to 36`);
};

/** What a #-prefixed number was read as, with its red, green and blue values when it has a colour's 3 or 6 digits. */
function colourNote(digits: string): string {
  const read = `Read as the hexadecimal number ${digits.toUpperCase()}, without the # of colour notation.`;
  if (digits.length !== 3 && digits.length !== 6) return read;
  const pairs = digits.length === 3 ? [...digits].map((d) => d + d) : digits.match(/../g)!;
  const [r, g, b] = pairs.map((pair) => parseInt(pair, 16));
  return `${read} As a colour, each ${digits.length === 3 ? 'digit, doubled,' : 'pair of digits'} is one channel: red ${r}, green ${g}, blue ${b}.`;
}

export const numberBase: Engine = {
  id: 'number-base',
  params: {
    input: { type: 'text', description: 'A whole number of any size, optionally negative; spaces and underscores between digits are ignored.', required: true },
    from: { type: 'number', description: 'Base of the input (2-36). Omit to read a 0x, 0b or 0o prefix (or the # of a colour code, as hex), or else base 10.' },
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
    // A leading # is colour notation (#FF8800): hex, like 0x.
    let colour = false;
    if (body.startsWith('#') && !negative) {
      if (from !== undefined && from !== 16) throw new ToolError(`A leading # marks a hexadecimal colour code, but "from" is ${from}; set it to 16 or remove the #`);
      base = 16;
      body = body.slice(1);
      colour = true;
    }
    if (body === '') throw new ToolError('input has no digits');
    // "12.5": no base helps, so say what is wrong rather than blame the base.
    if (/^[0-9a-z]*\.[0-9a-z]+$/.test(body)) throw new ToolError(`Only whole numbers can be converted; "${input.trim()}" has a fractional part`);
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
    const note = colour ? colourNote(body) : undefined;
    if (to === undefined) {
      return { text: (['binary', 'octal', 'decimal', 'hex'] as const).map((key) => `${key}: ${data[key]}`).join('\n'), data, ...(note ? { note } : {}) };
    }
    const result = value.toString(to);
    return { text: result, data: { ...data, toBase: to, result }, ...(note ? { note } : {}) };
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
  const groups: string[] = [];
  for (let end = digits.length; end > 0; end -= 3) groups.unshift(digits.slice(Math.max(0, end - 3), end));
  return groups
    .map((group, i) => {
      const n = Number(group);
      const scale = SCALES[groups.length - 1 - i]!;
      return n === 0 ? '' : scale ? `${belowThousand(n)} ${scale}` : belowThousand(n);
    })
    .filter(Boolean)
    .join(' ');
}

/** Spell out digits in the Indian system: thousand, lakh (100,000), crore (10,000,000), and crores of crores. */
function indianWords(digits: string): string {
  const n = BigInt(digits);
  const crore = n / 10_000_000n;
  const rest = Number(n % 10_000_000n);
  const parts: string[] = [];
  if (crore > 0n) parts.push(`${indianWords(crore.toString())} crore`);
  const lakh = Math.floor(rest / 100_000);
  const thousand = Math.floor(rest / 1000) % 100;
  if (lakh) parts.push(`${belowThousand(lakh)} lakh`);
  if (thousand) parts.push(`${belowThousand(thousand)} thousand`);
  if (rest % 1000) parts.push(belowThousand(rest % 1000));
  return parts.join(' ');
}

function wholeWords(digits: string, indian: boolean): string {
  const trimmed = digits.replace(/^0+(?=\d)/, '');
  if (trimmed.length > MAX_DIGITS) throw new ToolError(`Numbers with more than ${MAX_DIGITS} digits before the decimal point are not supported`);
  if (/^0*$/.test(trimmed)) return 'zero';
  return indian ? indianWords(trimmed) : integerWords(trimmed);
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export interface Reading { negative: boolean; whole: string; fraction: string; note?: string }

/**
 * Read a number written in digits. A comma separates thousands only between digit groups (1,234,567, or the
 * Indian 12,34,567); a single comma that cannot be that is a decimal comma (12,50 or 1.234,56). Anything else is
 * refused, not guessed: reading a decimal comma as a separator would make an amount 100 times bigger.
 * `label` names the field in the error for text that is not a number at all.
 */
export function readNumber(input: string, label = 'input'): Reading {
  const text = input.trim().replace(/[\s_]/g, '');
  const sign = /^[+-]/.exec(text)?.[0] ?? '';
  let body = text.slice(sign.length);
  let note: string | undefined;
  if (body.includes(',')) {
    const thousands = /^[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(body) || /^[1-9]\d?(,\d\d)*,\d{3}(\.\d*)?$/.test(body);
    const decimalComma = /^\d{1,3}(\.\d{3})+,\d+$/.test(body) || /^\d*,\d+$/.test(body);
    if (thousands) {
      const plain = body.replaceAll(',', '');
      // "1,234" is 1234 in English but 1.234 where the comma is the decimal mark: say which was used.
      if (/^\d{1,3},\d{3}$/.test(body)) note = `Read "${body}" as ${plain}, the comma separating thousands; for a decimal comma, write ${body.replace(',', '.')} instead.`;
      body = plain;
    } else if (decimalComma) {
      const plain = body.replaceAll('.', '').replace(',', '.');
      note = `Read "${body}" as ${plain}, with a decimal comma.`;
      body = plain;
    } else {
      throw new ToolError(`"${body}" does not read as one number: use a point for decimals and commas only between groups of three digits (1,234.56), or a decimal comma with points between the groups (1.234,56)`);
    }
  }
  const match = /^(\d*)(?:\.(\d*))?$/.exec(body);
  if (!match || (match[1] === '' && (match[2] ?? '') === '')) {
    if (/^\d{1,3}(\.\d{3}){2,}$/.test(body)) throw new ToolError(`"${body}" has several points; if they separate thousands, write ${body.replaceAll('.', '')}, or 1,234,567 with commas`);
    throw new ToolError(`${label} must be a number written in digits, for example 1234.56`);
  }
  return { negative: sign === '-', whole: match[1] || '0', fraction: match[2] ?? '', note };
}

// A currency sign before or after a cheque amount, and the currency word it must agree with.
const SIGNS: Record<string, RegExp> = { '$': /dollar/i, '€': /euro/i, '£': /pound|sterling/i, '₹': /rupee|inr/i, '¥': /yen|yuan|renminbi/i };
const RUPEES = /rupee|^inr$/i;

export const numberWords: Engine = {
  id: 'number-words',
  params: {
    input: { type: 'text', description: 'A decimal number written in digits, such as 1234 or -0.56. Commas may separate thousands (1,234,567 or the Indian 12,34,567); a lone comma that cannot be that is read as a decimal comma (12,50 or 1.234,56), and anything else with a comma is refused. Spaces and underscores are ignored.', required: true },
    style: { type: 'enum', values: ['standard', 'cheque'], description: 'standard: plain words. cheque: capitalised words for the whole part, then the hundredths as a fraction; a currency sign ($, €, £, ₹, ¥ or Rs) before or after the amount is allowed.', default: 'standard' },
    currency: { type: 'string', description: 'Word that follows the amount, such as "dollars" or "euros"; empty for none.', default: 'dollars' },
    numbering: { type: 'enum', values: ['auto', 'international', 'indian'], description: 'international: thousand, million, billion. indian: thousand, lakh, crore. auto: indian when the currency is rupees or the amount starts with ₹ or Rs, otherwise international.', default: 'auto' },
  },
  run({ input, style, currency, numbering }) {
    const unit = String(currency ?? '').trim();
    let text = String(input).trim();
    let sign = '';
    if (style === 'cheque') {
      const found = /^(?:([$€£₹¥])|(rs\.?|inr)(?=[\s\d.]))\s*|\s*([$€£₹¥])$/i.exec(text);
      if (found) {
        sign = found[1] ?? found[3] ?? '₹';
        text = text.slice(0, found.index) + text.slice(found.index + found[0].length);
        if (unit && !SIGNS[sign]!.test(unit)) throw new ToolError(`The amount has the sign ${sign}, but the currency word is "${unit}"; change the currency, or leave the sign out`);
      }
    }
    const { negative, whole, fraction, note } = readNumber(text);
    const indian = numbering === 'indian' || (numbering !== 'international' && (sign === '₹' || RUPEES.test(unit)));

    if (style === 'cheque') {
      if (negative) throw new ToolError('An amount on a cheque cannot be negative');
      // Trailing zeros past the cents change nothing: 12.340 is 12.34.
      if (fraction.replace(/0+$/, '').length > 2) {
        const thousands = fraction.length === 3 && !String(input).includes(',') ? `; if the point separates thousands, write ${whole}${fraction}` : '';
        throw new ToolError(`An amount on a cheque has at most two decimal places; round it first${thousands}`);
      }
      const cents = fraction.slice(0, 2).padEnd(2, '0');
      const words = `${capitalise(wholeWords(whole, indian))} and ${cents}/100${unit ? ` ${unit}` : ''}`;
      return { text: words, ...(note ? { note } : {}), data: { words, whole: whole.replace(/^0+(?=\d)/, ''), hundredths: cents, numbering: indian ? 'indian' : 'international', ...(note ? { note } : {}) } };
    }

    const isZero = /^0*$/.test(whole) && /^0*$/.test(fraction);
    let words = wholeWords(whole, indian);
    if (fraction !== '') words += ` point ${[...fraction].map((digit) => ONES[Number(digit)]).join(' ')}`;
    if (negative && !isZero) words = `minus ${words}`;
    return { text: words, ...(note ? { note } : {}), data: { words, ...(indian ? { numbering: 'indian' } : {}), ...(note ? { note } : {}) } };
  },
};
