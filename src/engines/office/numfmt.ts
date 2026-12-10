// Spreadsheet number formats: turn a stored number into the text a spreadsheet would show, for the
// part of the format language that can be done exactly. Anything else returns undefined and the
// caller shows the stored value instead.

/** Built-in format ids that do not depend on the user's locale, with two exceptions noted below. */
export const BUILTIN_FORMATS: Record<number, string> = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00',
  // 14 and 22 are the locale's short date in spreadsheet programs; here they are written year first.
  14: 'yyyy-mm-dd', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy-mm-dd h:mm',
  37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)',
  41: '_(* #,##0_);_(* \\(#,##0\\);_(* "-"_);_(@_)', 43: '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 49: '@',
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// ---------------------------------------------------------------------------
// Decimal arithmetic on the 15 significant digits a spreadsheet keeps

/** A non-negative number as decimal digits: value = 0.DIGITS x 10^point, to 15 significant digits. */
function toDecimal(value: number): { digits: string; point: number } {
  if (value === 0) return { digits: '', point: 0 };
  const [mantissa, exponent] = value.toExponential(14).split('e') as [string, string];
  return { digits: mantissa.replace('.', '').replace(/0+$/, ''), point: Number(exponent) + 1 };
}

/** Round half away from zero to `places` decimals, after shifting the decimal point by `shift` places. */
function toFixedDecimal(value: number, places: number, shift = 0): { int: string; frac: string } {
  const { digits, point: rawPoint } = toDecimal(Math.abs(value));
  const point = rawPoint + shift;
  // Lay the digits out around the decimal point.
  let int = point > 0 ? digits.slice(0, point).padEnd(point, '0') : '';
  let frac = point > 0 ? digits.slice(point) : '0'.repeat(-point) + digits;
  const roundUp = frac.length > places && frac[places]! >= '5';
  frac = frac.slice(0, places).padEnd(places, '0');
  if (roundUp) {
    const all = (int + frac).split('');
    let i = all.length - 1;
    for (; i >= 0; i--) {
      if (all[i] === '9') all[i] = '0'; else { all[i] = String(Number(all[i]) + 1); break; }
    }
    const carried = (i < 0 ? '1' : '') + all.join('');
    int = carried.slice(0, carried.length - places);
    frac = places > 0 ? carried.slice(carried.length - places) : '';
  }
  return { int: int.replace(/^0+/, ''), frac };
}

/** A number with no format: up to 15 significant digits, without the noise of binary fractions. */
export function formatGeneral(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
  const text = String(Number(value.toPrecision(15)));
  const match = /^(-?[\d.]+)e([+-])(\d+)$/.exec(text);
  return match ? `${match[1]}E${match[2]}${match[3]!.padStart(2, '0')}` : text;
}

// ---------------------------------------------------------------------------
// Format codes

type Token =
  | { type: 'literal'; text: string }
  | { type: 'digit'; ch: '0' | '#' | '?' }
  | { type: 'point' } | { type: 'comma' } | { type: 'percent' } | { type: 'text' } | { type: 'general' }
  | { type: 'exponent'; sign: '+' | '-' }
  | { type: 'date'; unit: 'y' | 'm' | 'd' | 'h' | 's'; count: number }
  | { type: 'elapsed'; unit: 'h' | 'm' | 's'; count: number }
  | { type: 'ampm'; short: boolean; lower: boolean };

const COLOURS = /^(black|blue|cyan|green|magenta|red|white|yellow|color\s*\d+)$/i;

/** Split a format code into its sections at semicolons that are not quoted, escaped or bracketed. */
function splitSections(code: string): string[] {
  const sections: string[] = [];
  let current = '';
  for (let i = 0; i < code.length; i++) {
    const ch = code[i]!;
    if (ch === '"') {
      const end = code.indexOf('"', i + 1);
      const stop = end === -1 ? code.length - 1 : end;
      current += code.slice(i, stop + 1);
      i = stop;
    } else if (ch === '[') {
      const end = code.indexOf(']', i + 1);
      const stop = end === -1 ? code.length - 1 : end;
      current += code.slice(i, stop + 1);
      i = stop;
    } else if ((ch === '\\' || ch === '_' || ch === '*') && i + 1 < code.length) {
      current += ch + code[++i]!;
    } else if (ch === ';') {
      sections.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  sections.push(current);
  return sections;
}

/** Tokens of one section, or undefined when it uses something not supported here. */
function tokenize(section: string): Token[] | undefined {
  const tokens: Token[] = [];
  const literal = (text: string) => {
    const last = tokens[tokens.length - 1];
    if (last?.type === 'literal') last.text += text; else tokens.push({ type: 'literal', text });
  };
  for (let i = 0; i < section.length;) {
    const ch = section[i]!;
    const rest = section.slice(i);
    if (ch === '"') {
      const end = section.indexOf('"', i + 1);
      if (end === -1) return undefined;
      literal(section.slice(i + 1, end));
      i = end + 1;
    } else if (ch === '\\') {
      if (i + 1 >= section.length) return undefined;
      literal(section[i + 1]!);
      i += 2;
    } else if (ch === '_') {
      literal(' '); // Leaves the width of the next character blank.
      i += 2;
    } else if (ch === '*') {
      i += 2; // Fills the cell with the next character; there is no cell width here.
    } else if (ch === '[') {
      const end = section.indexOf(']', i + 1);
      if (end === -1) return undefined;
      const inside = section.slice(i + 1, end);
      const elapsed = /^(h+|m+|s+)$/i.exec(inside);
      if (elapsed) tokens.push({ type: 'elapsed', unit: inside[0]!.toLowerCase() as 'h' | 'm' | 's', count: inside.length });
      else if (inside.startsWith('$')) literal(inside.slice(1).replace(/-[0-9A-Fa-f]+$/, '')); // A currency symbol with a locale code.
      else if (!COLOURS.test(inside)) return undefined; // Conditions, number systems, calendars.
      i = end + 1;
    } else if (/^general/i.test(rest)) {
      tokens.push({ type: 'general' });
      i += 7;
    } else if (ch === '0' || ch === '#' || ch === '?') {
      tokens.push({ type: 'digit', ch });
      i++;
    } else if (ch === '.') { tokens.push({ type: 'point' }); i++; }
    else if (ch === ',') { tokens.push({ type: 'comma' }); i++; }
    else if (ch === '%') { tokens.push({ type: 'percent' }); i++; }
    else if (ch === '@') { tokens.push({ type: 'text' }); i++; }
    else if (/^E[+-]/i.test(rest)) { tokens.push({ type: 'exponent', sign: section[i + 1] as '+' | '-' }); i += 2; }
    else if (/^AM\/PM/i.test(rest)) { tokens.push({ type: 'ampm', short: false, lower: rest.startsWith('am') }); i += 5; }
    else if (/^A\/P/i.test(rest)) { tokens.push({ type: 'ampm', short: true, lower: rest.startsWith('a') }); i += 3; }
    else if (/[ymdhs]/i.test(ch)) {
      let count = 1;
      while (section[i + count]?.toLowerCase() === ch.toLowerCase()) count++;
      tokens.push({ type: 'date', unit: ch.toLowerCase() as 'y' | 'm' | 'd' | 'h' | 's', count });
      i += count;
    } else if (/[A-Za-z]/.test(ch)) {
      return undefined; // Other letters are calendar or locale codes (b, e, g, n ...).
    } else {
      literal(ch);
      i++;
    }
  }
  return tokens;
}

const isDateToken = (token: Token) => token.type === 'date' || token.type === 'elapsed' || token.type === 'ampm';

export interface FormatOptions { date1904?: boolean }

/** True when the format shows its value as a date or time. */
export function isDateFormat(code: string): boolean {
  const tokens = tokenize(splitSections(code)[0] ?? '');
  return tokens?.some(isDateToken) ?? false;
}

/** Year, month, day and weekday of a serial day number, with the spreadsheet quirks of 1900. */
function dateParts(days: number, date1904: boolean): { year: number; month: number; day: number; weekday: number } {
  if (date1904) {
    const date = new Date(Date.UTC(1904, 0, 1) + days * 86400000);
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), weekday: date.getUTCDay() };
  }
  // Day 60 is the 29 February 1900 that never was; weekdays follow the serial number as spreadsheets count them.
  const weekday = (days + 6) % 7;
  if (days === 0) return { year: 1900, month: 1, day: 0, weekday };
  if (days === 60) return { year: 1900, month: 2, day: 29, weekday };
  const date = new Date(Date.UTC(1899, 11, days < 60 ? 31 : 30) + days * 86400000);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), weekday };
}

function formatDate(value: number, tokens: Token[], date1904: boolean): string | undefined {
  if (value < 0 || value >= 2958466) return undefined;
  // Fractional seconds are written as ".0", ".00" or ".000" straight after the seconds.
  let fractionDigits = 0;
  const parts: (Token | { type: 'fraction'; digits: number })[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.type === 'point' && tokens[i + 1]?.type === 'digit') {
      const previous = parts[parts.length - 1];
      if (!(previous && previous.type === 'date' && previous.unit === 's')) return undefined;
      let digits = 0;
      while (tokens[i + 1]?.type === 'digit') { if ((tokens[i + 1] as { ch: string }).ch !== '0') return undefined; digits++; i++; }
      if (digits > 3) return undefined;
      fractionDigits = Math.max(fractionDigits, digits);
      parts.push({ type: 'fraction', digits });
    } else if (token.type === 'digit' || token.type === 'percent' || token.type === 'exponent' || token.type === 'text' || token.type === 'general') {
      return undefined;
    } else if (token.type === 'point') {
      parts.push({ type: 'literal', text: '.' });
    } else if (token.type === 'comma') {
      parts.push({ type: 'literal', text: ',' });
    } else {
      parts.push(token);
    }
  }
  const dateTokens = parts.filter((part): part is Extract<Token, { type: 'date' | 'elapsed' | 'ampm' }> => part.type === 'date' || part.type === 'elapsed' || part.type === 'ampm');
  // "m" means minutes straight after hours or straight before seconds, otherwise months.
  const minutes = new Set<Token>();
  dateTokens.forEach((token, index) => {
    if (token.type !== 'date' || token.unit !== 'm') return;
    const before = dateTokens[index - 1];
    const after = dateTokens[index + 1];
    if ((before && (before.type === 'date' || before.type === 'elapsed') && before.unit === 'h') || (after && after.type === 'date' && after.unit === 's')) minutes.add(token);
  });
  const hasTime = dateTokens.some((token) => token.type === 'elapsed' || token.type === 'ampm' || (token.type === 'date' && (token.unit === 'h' || token.unit === 's' || minutes.has(token))));
  const twelveHour = dateTokens.some((token) => token.type === 'ampm');

  // Times are rounded to the smallest unit of seconds shown; a date without a time is not rounded up.
  const scale = 10 ** fractionDigits;
  const totalTicks = hasTime ? Math.round(value * 86400 * scale) : Math.floor(value) * 86400 * scale;
  const totalSeconds = Math.floor(totalTicks / scale);
  const fraction = totalTicks - totalSeconds * scale;
  const days = Math.floor(totalSeconds / 86400);
  const secondOfDay = totalSeconds - days * 86400;
  const hour = Math.floor(secondOfDay / 3600);
  const minute = Math.floor((secondOfDay % 3600) / 60);
  const second = secondOfDay % 60;
  const date = dateParts(days, date1904);
  const pad = (n: number, width: number) => String(n).padStart(width, '0');

  let out = '';
  for (const part of parts) {
    switch (part.type) {
      case 'literal': out += part.text; break;
      case 'fraction': out += `.${pad(fraction, fractionDigits).slice(0, part.digits)}`; break;
      case 'ampm': {
        const text = part.short ? (hour < 12 ? 'A' : 'P') : hour < 12 ? 'AM' : 'PM';
        out += part.lower ? text.toLowerCase() : text;
        break;
      }
      case 'elapsed':
        out += pad(part.unit === 'h' ? Math.floor(totalSeconds / 3600) : part.unit === 'm' ? Math.floor(totalSeconds / 60) : totalSeconds, part.count);
        break;
      case 'date':
        if (part.unit === 'y') out += part.count <= 2 ? pad(date.year % 100, 2) : String(date.year);
        else if (part.unit === 'd') out += part.count === 1 ? String(date.day) : part.count === 2 ? pad(date.day, 2) : part.count === 3 ? DAYS[date.weekday]!.slice(0, 3) : DAYS[date.weekday]!;
        else if (part.unit === 'h') out += pad(twelveHour ? hour % 12 || 12 : hour, Math.min(part.count, 2));
        else if (part.unit === 's') out += pad(second, Math.min(part.count, 2));
        else if (minutes.has(part)) out += pad(minute, Math.min(part.count, 2));
        else out += part.count === 1 ? String(date.month) : part.count === 2 ? pad(date.month, 2) : part.count === 3 ? MONTHS[date.month - 1]!.slice(0, 3) : part.count === 5 ? MONTHS[date.month - 1]![0]! : MONTHS[date.month - 1]!;
        break;
      default: return undefined;
    }
  }
  return out;
}

function formatNumeric(value: number, tokens: Token[], negativeSign: boolean): string | undefined {
  if (tokens.some((token) => token.type === 'text')) return undefined;
  const sign = negativeSign && value < 0 ? '-' : '';
  if (tokens.some((token) => token.type === 'general')) {
    if (tokens.some((token) => token.type === 'digit' || token.type === 'point' || token.type === 'percent' || token.type === 'exponent')) return undefined;
    return sign + tokens.map((token) => (token.type === 'general' ? formatGeneral(Math.abs(value)) : token.type === 'literal' ? token.text : token.type === 'comma' ? ',' : '')).join('');
  }
  const digitAt = tokens.map((token, i) => (token.type === 'digit' ? i : -1)).filter((i) => i >= 0);
  if (digitAt.length === 0) {
    // Text only, such as "n/a": shown in place of the number.
    return tokens.map((token) => (token.type === 'literal' ? token.text : token.type === 'comma' ? ',' : token.type === 'point' ? '.' : token.type === 'percent' ? '%' : '')).join('');
  }
  const exponentAt = tokens.findIndex((token) => token.type === 'exponent');
  const pointAt = tokens.findIndex((token) => token.type === 'point');
  if (tokens.filter((token) => token.type === 'point').length > 1) return undefined;
  // A slash between digit places is a fraction, which is not supported.
  if (tokens.some((token, i) => token.type === 'literal' && token.text.trim() === '/' && tokens[i - 1]?.type === 'digit' && tokens[i + 1]?.type === 'digit')) return undefined;
  const mantissaEnd = exponentAt === -1 ? tokens.length : exponentAt;
  const intDigits = digitAt.filter((i) => i < mantissaEnd && (pointAt === -1 || i < pointAt));
  const fracDigits = digitAt.filter((i) => i < mantissaEnd && pointAt !== -1 && i > pointAt);
  const expDigits = digitAt.filter((i) => i > mantissaEnd);
  if (exponentAt !== -1 && (expDigits.length === 0 || intDigits.length !== 1 || pointAt > exponentAt)) return undefined;

  // Commas between integer places group thousands; commas straight after the last integer place, or
  // straight after the last decimal place, divide by 1000 each.
  const lastInt = intDigits[intDigits.length - 1];
  const firstInt = intDigits[0];
  const lastPlace = [...intDigits, ...fracDigits].pop();
  let grouping = false;
  let thousands = 0;
  const dropped = new Set<number>();
  const follows = (i: number, place: number | undefined) => place !== undefined && i > place && tokens.slice(place + 1, i).every((between) => between.type === 'comma');
  tokens.forEach((token, i) => {
    if (token.type !== 'comma' || i > mantissaEnd) return;
    if (firstInt !== undefined && lastInt !== undefined && i > firstInt && i < lastInt) { grouping = true; dropped.add(i); }
    else if (follows(i, lastInt) || follows(i, lastPlace)) { thousands++; dropped.add(i); }
  });
  const percents = tokens.filter((token) => token.type === 'percent').length;

  let int: string;
  let frac: string;
  let exponent = 0;
  if (exponentAt === -1) {
    ({ int, frac } = toFixedDecimal(value, fracDigits.length, 2 * percents - 3 * thousands));
  } else {
    if (percents || thousands) return undefined;
    const { point } = toDecimal(Math.abs(value));
    exponent = value === 0 ? 0 : point - 1;
    ({ int, frac } = toFixedDecimal(value, fracDigits.length, -exponent));
    if (int.length > 1) { exponent++; ({ int, frac } = toFixedDecimal(value, fracDigits.length, -exponent)); }
  }

  // Integer digits fill the places from the right; the leftmost place takes whatever is left over.
  const intOut = new Map<number, string>();
  const withGroup = (digit: string, fromRight: number) => (grouping && fromRight > 0 && fromRight % 3 === 0 ? `${digit},` : digit);
  intDigits.slice().reverse().forEach((tokenIndex, fromRight) => {
    const ch = (tokens[tokenIndex] as { ch: string }).ch;
    const isLeftmost = fromRight === intDigits.length - 1;
    let text = '';
    if (isLeftmost && int.length > fromRight + 1) {
      const head = int.slice(0, int.length - fromRight);
      text = [...head].map((digit, k) => withGroup(digit, int.length - 1 - k)).join('');
    } else if (fromRight < int.length) {
      text = withGroup(int[int.length - 1 - fromRight]!, fromRight);
    } else {
      text = ch === '0' ? withGroup('0', fromRight) : ch === '?' ? ' ' : '';
    }
    intOut.set(tokenIndex, text);
  });
  // Decimal places: "0" always shows a digit, "#" drops trailing zeros, "?" swaps them for a space.
  const fracOut = new Map<number, string>();
  let trailing = true;
  for (let k = fracDigits.length - 1; k >= 0; k--) {
    const ch = (tokens[fracDigits[k]!] as { ch: string }).ch;
    const digit = frac[k] ?? '0';
    if (trailing && digit === '0' && ch !== '0') fracOut.set(fracDigits[k]!, ch === '?' ? ' ' : '');
    else { trailing = false; fracOut.set(fracDigits[k]!, digit); }
  }

  let out = sign;
  let intWritten = intDigits.length > 0;
  tokens.forEach((token, i) => {
    if (dropped.has(i)) return;
    switch (token.type) {
      case 'literal': out += token.text; break;
      case 'comma': out += ','; break;
      case 'percent': out += '%'; break;
      case 'point':
        if (!intWritten) { out += int; intWritten = true; } // No integer places in the format: the digits still show.
        out += '.';
        break;
      case 'digit':
        if (intOut.has(i)) out += intOut.get(i);
        else if (fracOut.has(i)) out += fracOut.get(i);
        else {
          // Exponent digits, padded to the number of places.
          if (i === expDigits[0]) out += String(Math.abs(exponent)).padStart(expDigits.length, '0');
        }
        break;
      case 'exponent': out += `E${exponent < 0 ? '-' : token.sign === '+' ? '+' : ''}`; break;
      default: break;
    }
  });
  return out;
}

/**
 * Format a stored number with a format code. Returns undefined for codes outside the supported
 * part: conditions, fractions, engineering notation, calendar and number-system switches.
 */
export function formatNumber(value: number, code: string, options: FormatOptions = {}): string | undefined {
  if (!Number.isFinite(value)) return undefined;
  const trimmed = code.trim();
  if (trimmed === '' || /^general$/i.test(trimmed) || trimmed === '@') return formatGeneral(value);
  const sections = splitSections(code);
  if (sections.length > 4) return undefined;
  // Sections are: positive; negative; zero; text. With fewer, the first also serves zero and negatives.
  let index = 0;
  if (value < 0 && sections.length >= 2) index = 1;
  else if (value === 0 && sections.length >= 3) index = 2;
  const tokens = tokenize(sections[index]!);
  if (!tokens) return undefined;
  // The other sections must be readable too, or a condition hidden in them could change which one applies.
  if (sections.some((section) => tokenize(section) === undefined)) return undefined;
  if (tokens.some(isDateToken)) {
    return formatDate(value, tokens, options.date1904 === true);
  }
  return formatNumeric(index === 1 ? Math.abs(value) : value, tokens, index !== 1);
}

/** Apply the text section of a format ("@" stands for the text) to a text cell; undefined when the format has none. */
export function formatText(text: string, code: string): string | undefined {
  const sections = splitSections(code);
  const section = sections.length === 4 ? sections[3]! : sections.length === 1 && sections[0]!.includes('@') ? sections[0]! : undefined;
  if (section === undefined) return undefined;
  const tokens = tokenize(section);
  if (!tokens || tokens.some((token) => token.type !== 'literal' && token.type !== 'text')) return undefined;
  return tokens.map((token) => (token.type === 'text' ? text : (token as { text: string }).text)).join('');
}
