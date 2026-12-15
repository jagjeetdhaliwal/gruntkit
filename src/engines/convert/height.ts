// Heights in feet and inches to centimetres and back, exactly: an inch is 2.54 cm by definition.
import { ToolError, type Engine } from '../../registry.ts';
import { add, div, formatRational, mul, parseDecimal, type Rational } from './rational.ts';

const CM_PER_INCH: Rational = { n: 254n, d: 100n };
const TWELVE: Rational = { n: 12n, d: 1n };

const exact = (value: Rational): string => formatRational(value, 12).text;

function amount(name: string, value: number): Rational {
  if (!Number.isFinite(value) || value < 0) throw new ToolError(`"${name}" must be 0 or more`);
  if (value > 1e6) throw new ToolError(`"${name}" is too large`);
  return parseDecimal(String(value))!;
}

export const heightConvert: Engine = {
  id: 'height-convert',
  formula: [
    {
      title: 'Feet and inches to centimetres',
      lines: ['cm = (feet × 12 + inches) × 2.54', 'm = cm ÷ 100'],
      where: { cm: 'the height in centimetres', m: 'the height in metres', feet: 'the feet of the height', inches: 'the inches on top of the feet' },
      assumes: ['A foot is 12 inches and an inch is exactly 2.54 cm, by definition.'],
      inputs: { feet: 'feet', inches: 'inches' },
      results: { cm: 'cm', m: 'm' },
      cases: [{ feet: 5, inches: 10 }, { feet: 6, inches: 0.5 }, { feet: 4, inches: 11.25 }],
      covers: (args) => args.cm === undefined,
    },
    {
      title: 'Centimetres to feet and inches',
      lines: ['feet = floor(total ÷ 12)', 'inches = total − feet × 12', 'total = cm ÷ 2.54'],
      where: { feet: 'the whole feet in the height', inches: 'the inches left over', total: 'the height in inches', cm: 'the height in centimetres' },
      assumes: ['An inch is exactly 2.54 cm, by definition; floor( ) drops the part after the decimal point.', 'The result also gives the inches rounded to one decimal place.'],
      inputs: { cm: 'cm' },
      results: { feet: 'feet', inches: 'inches', total: 'totalInches' },
      cases: [{ cm: 180 }, { cm: 182.8 }, { cm: 157.5 }, { cm: 201 }],
      covers: (args) => args.cm !== undefined,
    },
  ],
  params: {
    feet: { type: 'number', default: 0, description: 'Feet, such as 5.' },
    inches: { type: 'number', default: 0, description: 'Inches on top of the feet, such as 10 or 10.5.' },
    cm: { type: 'number', description: 'Instead, a height in centimetres to write in feet and inches.' },
  },
  run({ feet, inches, cm }) {
    if (cm !== undefined) {
      const total = div(amount('cm', cm), CM_PER_INCH);
      const whole = Number(total.n / (total.d * 12n));
      const rest = { n: total.n - BigInt(whole) * 12n * total.d, d: total.d };
      // To the nearest tenth of an inch, carrying 12 inches into a foot.
      let tenths = Math.round(Number(formatRational(rest, 15).text) * 10);
      let shownFeet = whole;
      if (tenths >= 120) { shownFeet++; tenths -= 120; }
      const rounded = `${shownFeet} ft ${tenths / 10} in`;
      return {
        text: `${cm} cm = ${rounded}\n= ${whole} ft ${exact(rest)} in\n= ${exact(total)} in`,
        data: { cm, totalInches: exact(total), feet: whole, inches: exact(rest), rounded },
      };
    }
    const total = add(mul(amount('feet', feet), TWELVE), amount('inches', inches));
    if (total.n === 0n) throw new ToolError('Give a height in feet and inches, or in cm');
    const centimetres = mul(total, CM_PER_INCH);
    const metres = div(centimetres, { n: 100n, d: 1n });
    return {
      text: `${feet} ft ${inches} in = ${exact(centimetres)} cm\n= ${exact(metres)} m\n= ${exact(total)} in`,
      data: { feet, inches, totalInches: exact(total), cm: exact(centimetres), m: exact(metres) },
    };
  },
};
