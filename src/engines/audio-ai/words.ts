// Text as a speaker would say it: numbers, money, percentages, ordinals and a few symbols written out
// in words, so the pronunciation dictionary only ever sees words.

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = ['', 'thousand', 'million', 'billion', 'trillion', 'quadrillion'];

function underHundred(n: number): string {
  if (n < 20) return ONES[n]!;
  return TENS[Math.floor(n / 10)]! + (n % 10 ? `-${ONES[n % 10]}` : '');
}

function underThousand(n: number, british: boolean): string {
  const hundreds = Math.floor(n / 100), rest = n % 100;
  if (!hundreds) return underHundred(rest);
  return `${ONES[hundreds]} hundred${rest ? `${british ? ' and' : ''} ${underHundred(rest)}` : ''}`;
}

/** A whole number in words ("one thousand two hundred and five" in British English, without "and" in American). */
export function numberWords(value: bigint | number, british = false): string {
  let n = BigInt(value);
  if (n < 0n) return `minus ${numberWords(-n, british)}`;
  if (n === 0n) return 'zero';
  const groups: number[] = [];
  for (; n > 0n; n /= 1000n) groups.push(Number(n % 1000n));
  if (groups.length > SCALES.length) return [...String(value)].map((d) => ONES[Number(d)]).join(' ');
  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const group = groups[i]!;
    if (!group) continue;
    // "one thousand and five": the British "and" also joins a last group under a hundred.
    if (british && i === 0 && group < 100 && parts.length) parts.push('and');
    parts.push(underThousand(group, british) + (SCALES[i] ? ` ${SCALES[i]}` : ''));
  }
  return parts.join(' ');
}

const ORDINAL_ENDS: Record<string, string> = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };

/** "twenty-first", "one hundredth". */
export function ordinalWords(n: number, british = false): string {
  const words = numberWords(n, british);
  return words.replace(/([a-z]+)$/, (last) => ORDINAL_ENDS[last] ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`));
}

/** A year as it is read: 1984 as "nineteen eighty-four", 1905 as "nineteen oh five", 2000 as "two thousand". */
export function yearWords(n: number, british = false): string {
  if (n >= 2000 && n < 2010) return numberWords(n, british);
  const high = Math.floor(n / 100), low = n % 100;
  if (low === 0) return `${underHundred(high)} hundred`;
  return `${underHundred(high)} ${low < 10 ? `oh ${ONES[low]}` : underHundred(low)}`;
}

const digits = (text: string) => [...text].map((d) => ONES[Number(d)]).join(' ');

const CURRENCIES: Record<string, [string, string, string, string]> = {
  '$': ['dollar', 'dollars', 'cent', 'cents'],
  '£': ['pound', 'pounds', 'penny', 'pence'],
  '€': ['euro', 'euros', 'cent', 'cents'],
};

/** Writes numbers and symbols out in words; the rest of the text is left as it is. */
export function wordsForSpeech(text: string, british = false): string {
  const whole = (text: string) => numberWords(BigInt(text.replace(/,/g, '')), british);
  return text
    .normalize('NFKC')
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/\.{3}/g, '…')
    .replace(/\s+[-–]\s+/g, ' — ')
    .replace(/[–]/g, '—')
    // Money: $5, $1,200.50, £3.20, €10 (and "$5m" style amounts are read as plain numbers).
    .replace(/([$£€])\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\b/g, (_, symbol: string, units: string, cents?: string) => {
      const [one, many, small, smalls] = CURRENCIES[symbol]!;
      const amount = BigInt(units.replace(/,/g, ''));
      let said = `${whole(units)} ${amount === 1n ? one : many}`;
      const c = cents ? Number(cents.padEnd(2, '0')) : 0;
      if (c) said += ` and ${numberWords(c, british)} ${c === 1 ? small : smalls}`;
      return said;
    })
    .replace(/(\d+(?:\.\d+)?)\s?%/g, (_, n: string) => `${n} percent`)
    .replace(/\b(\d+)(st|nd|rd|th)\b/gi, (_, n: string) => ordinalWords(Number(n), british))
    // Years: four digits from 1100 to 2099 standing alone (not part of a longer number).
    .replace(/(?<!\d|\d[,.])\b(1[1-9]\d\d|20\d\d)\b(?!\d|[,.]\d)/g, (_, n: string) => yearWords(Number(n), british))
    .replace(/(\d{1,3}(?:,\d{3})+|\d+)\.(\d+)/g, (_, units: string, decimals: string) => `${whole(units)} point ${digits(decimals)}`)
    .replace(/\d{1,3}(?:,\d{3})+|\d+/g, (n) => (n.length > 1 && n.startsWith('0') ? digits(n) : whole(n)))
    .replace(/\s*&\s*/g, ' and ')
    .replace(/\s\+\s/g, ' plus ')
    .replace(/\s=\s/g, ' equals ')
    .replace(/@/g, ' at ');
}
