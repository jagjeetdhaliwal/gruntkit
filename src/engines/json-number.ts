import { ToolError } from '../registry.ts';

/** A decimal number as sign, significant digits and exponent, so equal values compare equal. */
function normalise(literal: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(literal);
  if (!match) return literal;
  const [, sign, whole, fraction = '', exponent = '0'] = match;
  let digits = whole! + fraction;
  let power = BigInt(exponent) - BigInt(fraction.length);
  const leading = digits.length - digits.replace(/^0+/, '').length;
  digits = digits.slice(leading);
  if (digits === '') return '0';
  const trailing = digits.length - digits.replace(/0+$/, '').length;
  digits = digits.slice(0, digits.length - trailing);
  power += BigInt(trailing);
  return `${sign}${digits}e${power}`;
}

/**
 * JSON.parse turns every number into a double, so some numbers come back changed:
 * 12345678901234567890 becomes 12345678901234567000, 0.12345678901234567890 loses
 * digits, and 1e400 becomes Infinity (printed as null). Tools that re-print parsed
 * JSON would then change the data without saying so. This finds such numbers in the
 * source text and refuses instead.
 */
export function assertExactNumbers(text: string, label = 'JSON'): void {
  // Strings are matched first so numbers inside them are skipped.
  const pattern = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  for (const match of text.matchAll(pattern)) {
    const literal = match[0];
    if (literal.startsWith('"')) continue;
    const value = Number(literal);
    if (!Number.isFinite(value)) throw new ToolError(`${label} has the number ${literal}, which is too large to represent. Put it in quotes to keep it as text.`);
    if (normalise(literal) !== normalise(String(value).replace(/e\+/, 'e'))) {
      throw new ToolError(`${label} has the number ${literal}, which cannot be represented exactly (it would become ${value}). Put it in quotes to keep it as text.`);
    }
  }
}
