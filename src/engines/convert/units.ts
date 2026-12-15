import { ToolError, type Args, type Conversion, type ConversionStep, type Engine, type UnitRelation, type UnitWords } from '../../registry.ts';
import { add, div, formatRational, mul, parseDecimal, parseFactor, sub, type Rational } from './rational.ts';

interface UnitSpec {
  symbol: string;
  name: string;
  /** Size of one unit in the category's base unit, as an exact product of decimals. */
  factor: string;
  /** Added before scaling (temperature scales only). */
  offset?: string;
  aliases?: string[];
}

const u = (symbol: string, name: string, factor: string, ...aliases: string[]): UnitSpec => ({ symbol, name, factor, aliases });

const INCH = '0.0254';
const FOOT = '0.3048';
const MILE = '1609.344';
const POUND = '0.45359237';
// US gallon = 231 cubic inches; one inch is 0.254 dm, and a litre is one cubic dm.
const US_GALLON = '231*0.254*0.254*0.254';
const IMP_GALLON = '4.54609';
const GRAVITY = '9.80665';
const PI_60 = '3.14159265358979323846264338327950288419716939937510582097494';

// Every factor is the unit's legal or SI definition, not a rounded figure.
const TABLE: Record<string, UnitSpec[]> = {
  length: [
    u('m', 'metre', '1'),
    u('km', 'kilometre', '1000'),
    u('cm', 'centimetre', '0.01'),
    u('mm', 'millimetre', '0.001'),
    u('um', 'micrometre', '0.000001', 'micron'),
    u('nm', 'nanometre', '0.000000001'),
    u('in', 'inch', INCH, 'inches', '"'),
    u('ft', 'foot', FOOT, 'feet', "'"),
    u('yd', 'yard', '0.9144'),
    u('mi', 'mile', MILE),
    u('nmi', 'nautical mile', '1852'),
  ],
  mass: [
    u('kg', 'kilogram', '1', 'kilo'),
    u('g', 'gram', '0.001'),
    u('mg', 'milligram', '0.000001'),
    u('ug', 'microgram', '0.000000001', 'mcg'),
    u('t', 'tonne', '1000', 'metric ton'),
    u('lb', 'pound', POUND, 'lbs'),
    u('oz', 'ounce', `${POUND}/16`),
    u('st', 'stone', `${POUND}*14`),
    u('ton', 'short ton', `${POUND}*2000`, 'us ton'),
    u('lton', 'long ton', `${POUND}*2240`, 'imperial ton', 'uk ton'),
  ],
  area: [
    u('m2', 'square metre', '1', 'sq m', 'sqm'),
    u('km2', 'square kilometre', '1000000', 'sq km', 'sqkm'),
    u('cm2', 'square centimetre', '0.0001', 'sq cm'),
    u('mm2', 'square millimetre', '0.000001', 'sq mm'),
    u('ha', 'hectare', '10000'),
    u('ac', 'acre', `43560*${FOOT}*${FOOT}`),
    u('ft2', 'square foot', `${FOOT}*${FOOT}`, 'sq ft', 'sqft', 'square feet'),
    u('in2', 'square inch', `${INCH}*${INCH}`, 'sq in', 'sqin', 'square inches'),
    u('yd2', 'square yard', '0.9144*0.9144', 'sq yd', 'sqyd'),
    u('mi2', 'square mile', `${MILE}*${MILE}`, 'sq mi', 'sqmi'),
  ],
  volume: [
    u('L', 'litre', '1', 'ltr'),
    u('mL', 'millilitre', '0.001'),
    u('m3', 'cubic metre', '1000'),
    u('cm3', 'cubic centimetre', '0.001', 'cc'),
    u('in3', 'cubic inch', '0.254*0.254*0.254', 'cu in', 'cubic inches'),
    u('ft3', 'cubic foot', '3.048*3.048*3.048', 'cu ft', 'cubic feet'),
    u('gal', 'US gallon', US_GALLON, 'gallon', 'us gal'),
    u('qt', 'US quart', `${US_GALLON}/4`, 'quart', 'us qt'),
    u('pt', 'US pint', `${US_GALLON}/8`, 'pint', 'us pt'),
    u('cup', 'US cup', `${US_GALLON}/16`),
    u('floz', 'US fluid ounce', `${US_GALLON}/128`, 'fl oz', 'fluid ounce', 'fluid oz', 'us fl oz'),
    u('tbsp', 'US tablespoon', `${US_GALLON}/256`, 'tablespoon', 'tbs'),
    u('tsp', 'US teaspoon', `${US_GALLON}/768`, 'teaspoon'),
    u('impgal', 'imperial gallon', IMP_GALLON, 'imp gal', 'uk gal', 'uk gallon'),
    u('impqt', 'imperial quart', `${IMP_GALLON}/4`, 'imp qt', 'uk qt', 'uk quart'),
    u('imppt', 'imperial pint', `${IMP_GALLON}/8`, 'imp pt', 'uk pt', 'uk pint'),
    u('impfloz', 'imperial fluid ounce', `${IMP_GALLON}/160`, 'imp fl oz', 'uk fl oz', 'uk fluid ounce'),
  ],
  speed: [
    u('m/s', 'metre per second', '1', 'mps', 'metres per second'),
    u('km/h', 'kilometre per hour', '1000/3600', 'kph', 'kmh', 'kmph', 'kilometres per hour'),
    u('mph', 'mile per hour', `${MILE}/3600`, 'mi/h', 'miles per hour'),
    u('kn', 'knot', '1852/3600', 'kt', 'kts'),
    u('ft/s', 'foot per second', FOOT, 'fps', 'feet per second'),
  ],
  temperature: [
    { symbol: 'K', name: 'kelvin', factor: '1' },
    { symbol: 'C', name: 'degree Celsius', factor: '1', offset: '273.15', aliases: ['celsius', 'centigrade', 'degc'] },
    { symbol: 'F', name: 'degree Fahrenheit', factor: '5/9', offset: '459.67', aliases: ['fahrenheit', 'degf'] },
    { symbol: 'R', name: 'degree Rankine', factor: '5/9', aliases: ['rankine', 'degr'] },
  ],
  data: [
    u('bit', 'bit', '1/8', 'b'),
    u('B', 'byte', '1'),
    u('kB', 'kilobyte', '1000'),
    u('MB', 'megabyte', '1000000'),
    u('GB', 'gigabyte', '1000000000'),
    u('TB', 'terabyte', '1000000000000'),
    u('PB', 'petabyte', '1000000000000000'),
    u('EB', 'exabyte', '1000000000000000000'),
    u('ZB', 'zettabyte', '1000000000000000000000'),
    u('KiB', 'kibibyte', '1024'),
    u('MiB', 'mebibyte', '1048576'),
    u('GiB', 'gibibyte', '1073741824'),
    u('TiB', 'tebibyte', '1099511627776'),
    u('PiB', 'pebibyte', '1125899906842624'),
    u('EiB', 'exbibyte', '1152921504606846976'),
    u('ZiB', 'zebibyte', '1180591620717411303424'),
    u('kbit', 'kilobit', '125'),
    u('Mbit', 'megabit', '125000'),
    u('Gbit', 'gigabit', '125000000'),
    u('Tbit', 'terabit', '125000000000'),
    u('Pbit', 'petabit', '125000000000000'),
  ],
  time: [
    u('s', 'second', '1', 'sec'),
    u('ms', 'millisecond', '0.001'),
    u('min', 'minute', '60'),
    u('h', 'hour', '3600', 'hr'),
    u('d', 'day', '86400'),
    u('wk', 'week', '604800'),
  ],
  pressure: [
    u('Pa', 'pascal', '1'),
    u('hPa', 'hectopascal', '100', 'mbar', 'millibar'),
    u('kPa', 'kilopascal', '1000'),
    u('bar', 'bar', '100000'),
    u('atm', 'standard atmosphere', '101325', 'atmosphere'),
    u('psi', 'pound-force per square inch', `${POUND}*${GRAVITY}/${INCH}/${INCH}`, 'lbf/in2'),
    u('Torr', 'torr', '101325/760'),
    u('mmHg', 'millimetre of mercury', '133.322387415'),
  ],
  // Base unit: the degree. A radian is 180/π degrees, with π to 60 digits, far beyond any digits shown.
  angle: [
    u('deg', 'degree', '1', 'degrees', '°'),
    u('rad', 'radian', `180/${PI_60}`, 'radians'),
    u('grad', 'gradian', '0.9', 'gon', 'gradians'),
    u('turn', 'turn', '360', 'turns', 'revolution', 'rev'),
    u('arcmin', 'minute of arc', '1/60', 'arcminute', 'arcminutes', '′'),
    u('arcsec', 'second of arc', '1/3600', 'arcsecond', 'arcseconds', '″'),
    u('mrad', 'milliradian', `0.18/${PI_60}`, 'milliradians', 'mil'),
  ],
  energy: [
    u('J', 'joule', '1'),
    u('kJ', 'kilojoule', '1000'),
    u('MJ', 'megajoule', '1000000'),
    u('cal', 'thermochemical calorie', '4.184', 'calorie'),
    u('kcal', 'kilocalorie', '4184', 'food calorie'),
    u('Wh', 'watt-hour', '3600', 'watt hour'),
    u('kWh', 'kilowatt-hour', '3600000', 'kilowatt hour'),
    u('BTU', 'British thermal unit (IT)', '1055.05585262', 'british thermal unit'),
    u('eV', 'electronvolt', '1.602176634e-19', 'electron volt'),
  ],
};

export const UNIT_CATEGORIES = Object.keys(TABLE);

// How a page names several of a unit, where that is not its name with an s. The converter takes each as a unit name.
const PLURALS: Record<string, string> = {
  inch: 'inches', foot: 'feet', stone: 'stone',
  'square foot': 'square feet', 'square inch': 'square inches', 'cubic inch': 'cubic inches', 'cubic foot': 'cubic feet',
  'metre per second': 'metres per second', 'kilometre per hour': 'kilometres per hour', 'mile per hour': 'miles per hour', 'foot per second': 'feet per second',
  'degree Celsius': 'degrees Celsius', 'degree Fahrenheit': 'degrees Fahrenheit', 'degree Rankine': 'degrees Rankine',
  bar: 'bar', torr: 'torr', 'pound-force per square inch': 'pounds-force per square inch', 'millimetre of mercury': 'millimetres of mercury',
  'minute of arc': 'minutes of arc', 'second of arc': 'seconds of arc', 'British thermal unit (IT)': 'British thermal units (IT)',
};
// How a unit is written in a formula, where that is not its symbol. The converter takes each as a unit too.
const SIGNS: Record<string, string> = { C: '°C', F: '°F', R: '°R' };

const loose = (text: string) =>
  text.trim().toLowerCase()
    .replaceAll('²', '2').replaceAll('³', '3').replace(/[µμ]/g, 'u').replace(/[°^.]/g, '')
    .replace(/\s+/g, ' ')
    .replaceAll('meter', 'metre').replaceAll('liter', 'litre');

interface Unit extends UnitSpec {
  category: string;
  scale: Rational;
  shift: Rational;
  plural: string;
  keys: Set<string>;
}

const UNITS: Unit[] = Object.entries(TABLE).flatMap(([category, specs]) =>
  specs.map((spec) => {
    const name = loose(spec.name);
    return {
      ...spec,
      category,
      scale: parseFactor(spec.factor),
      shift: parseDecimal(spec.offset ?? '0')!,
      plural: PLURALS[spec.name] ?? `${spec.name}s`,
      keys: new Set([loose(spec.symbol), name, `${name}s`, loose(PLURALS[spec.name] ?? spec.name), ...(spec.aliases ?? []).flatMap((alias) => [loose(alias), `${loose(alias)}s`])]),
    };
  }),
);

// Plurals of word-like symbols ("cups", "kgs", "mins", "qts"), unless that spelling is already another
// unit's ("ms" is the millisecond). Data sizes are left out: there the case of a symbol carries meaning.
const TAKEN = new Set(UNITS.flatMap((unit) => [...unit.keys]));
for (const unit of UNITS) {
  const plural = `${loose(unit.symbol)}s`;
  if (unit.category !== 'data' && /^[a-z]{2,}$/.test(loose(unit.symbol)) && !TAKEN.has(plural)) unit.keys.add(plural);
}

// A lower-case b is a bit: "Mb" is a megabit (as in "100 Mb broadband") and "MB" a megabyte, 8 times as much.
const BIT_SYMBOLS: Record<string, string> = { Kb: 'kbit', Mb: 'Mbit', Gb: 'Gbit', Tb: 'Tbit', Pb: 'Pbit' };
// All in lower case, "kb", "mb", "gb" and "tb" are written for both bits and bytes ("500kb" is usually a file
// size, though kb is the SI kilobit), so they are refused, not guessed: either guess could be 8 times out.
const EITHER = new Set(['kb', 'mb', 'gb', 'tb', 'pb']);
const FOOD_CALORIE = /^Cal(orie)?s?$/;

/** Units a caller's text could mean: an exact symbol wins, otherwise names and aliases without regard to case. */
function candidates(text: string, category: string): Unit[] {
  const pool = UNITS.filter((unit) => category === 'any' || unit.category === category);
  const trimmed = text.trim();
  // An empty unit is unknown, not the degree its dropped "°" alias would leave behind.
  if (trimmed === '') return [];
  // A lone ° is the degree of angle; before a letter (°C, °F) it is dropped.
  const symbol = trimmed === '°' ? 'deg' : trimmed.replaceAll('²', '2').replaceAll('³', '3').replace(/^°/, '');
  const exact = pool.filter((unit) => unit.symbol === symbol);
  if (exact.length > 0) return exact;
  // On food labels a Calorie with a capital C is the kilocalorie; "cal" and "calorie" in lower case stay the small one.
  if (FOOD_CALORIE.test(trimmed)) return pool.filter((unit) => unit.symbol === 'kcal');
  const bit = BIT_SYMBOLS[symbol];
  if (bit !== undefined) return pool.filter((unit) => unit.symbol === bit);
  const key = loose(text);
  if (EITHER.has(symbol) && pool.some((unit) => unit.category === 'data')) {
    const prefix = symbol === 'kb' ? 'k' : symbol[0]!.toUpperCase();
    const bySymbol = (s: string) => UNITS.find((unit) => unit.symbol === s)!;
    const [bits, bytes] = [bySymbol(`${prefix}bit`), bySymbol(`${prefix}B`)];
    throw new ToolError(`"${symbol}" could be ${bits.name}s or ${bytes.name}s, which differ 8 times: write ${prefix === 'k' ? 'Kb' : `${prefix}b`} or ${bits.symbol} for ${bits.name}s, ${bytes.symbol} for ${bytes.name}s`);
  }
  return pool.filter((unit) => unit.keys.has(key));
}

const listUnits = (category: string) =>
  UNITS.filter((unit) => category === 'any' || unit.category === category).map((unit) => unit.symbol).join(', ');

// Names to show as examples in each kind's hint.
const EXAMPLE_NAMES: Record<string, string> = {
  length: '"inches" or "metres"', mass: '"pounds" or "kilograms"', area: '"square feet" or "acres"', volume: '"cups" or "litres"',
  speed: '"knots" or "miles per hour"', temperature: '"celsius" or "fahrenheit"', data: '"megabytes" or "megabits"', time: '"hours" or "days"',
  pressure: '"bar" or "atmosphere"', angle: '"degrees" or "radians" (or ° ′ ″ for degrees, arcminutes and arcseconds)', energy: '"kilowatt hour" or "calorie"',
};
const HINT_NOTES: Record<string, string> = {
  volume: ' Gallon, quart, pint, cup and fl oz on their own are US measures; impgal, impqt, imppt, impfloz (or "uk pint") are imperial.',
  data: ' A lower-case b is bits: Mb is a megabit, MB a megabyte.',
};

/** The From hint for a converter limited to one kind of unit: its own symbols, not other kinds'. */
export const unitHint = (category: string): string =>
  `Unit of the value: one of ${listUnits(category)} (symbols are case-sensitive), or an English name such as ${EXAMPLE_NAMES[category] ?? '"metre"'}.${HINT_NOTES[category] ?? ''}`;

function pick(from: string, to: string, category: string): [Unit, Unit] {
  const sources = candidates(from, category);
  const targets = candidates(to, category);
  for (const [label, found] of [[from, sources], [to, targets]] as const) {
    if (found.length === 0) {
      const scope = category === 'any' ? '' : ` ${category}`;
      throw new ToolError(`Unknown${scope} unit "${label}". Known units: ${listUnits(category)}`);
    }
  }
  const pairs = sources.flatMap((a) => targets.filter((b) => b.category === a.category).map((b) => [a, b] as [Unit, Unit]));
  if (pairs.length === 0) {
    throw new ToolError(`Cannot convert ${sources[0]!.name} (${sources[0]!.category}) to ${targets[0]!.name} (${targets[0]!.category}): the units measure different things`);
  }
  const symbolCaseOnly = (found: Unit[]) => new Set(found.map((unit) => unit.category)).size === 1 && found.length > 1;
  for (const [label, found] of [[from, sources], [to, targets]] as const) {
    if (symbolCaseOnly(found)) {
      throw new ToolError(`"${label}" is ambiguous; use one of the exact symbols: ${found.map((unit) => `${unit.symbol} (${unit.name})`).join(', ')}`);
    }
  }
  return pairs[0]!;
}

const UNIT_PARAMS: Engine['params'] = {
  value: { type: 'number', description: 'The quantity to convert.', required: true },
  from: { type: 'string', description: 'Unit of the value: a symbol (case-sensitive, e.g. "in", "MB", "km/h"; a lower-case b is bits, so "Mb" is a megabit) or an English name (e.g. "inch", "square feet").', required: true },
  to: { type: 'string', description: 'Unit to convert to, written the same way.', required: true },
  category: { type: 'enum', values: ['any', ...UNIT_CATEGORIES], description: 'Restrict both units to one kind of quantity; "any" finds the kind from the units.', default: 'any' },
  digits: { type: 'number', description: 'Significant digits to keep in the result (1-30).', default: 12 },
};

/** Convert an exact amount; `value` is what the caller gave, shown as given. */
function convert(amount: Rational, value: number | string, args: { from: string; to: string; category: string; digits: number }) {
  const { from, to, category, digits } = args;
  if (!Number.isInteger(digits) || digits < 1 || digits > 30) throw new ToolError('digits must be a whole number from 1 to 30');
  const [source, target] = pick(from, to, category);
  const base = mul(add(amount, source.shift), source.scale);
  if (source.category === 'temperature' && base.n < 0n) throw new ToolError(`${value} ${source.symbol} is below absolute zero`);
  const converted = sub(div(base, target.scale), target.shift);
  const { text: result, exact } = formatRational(converted, digits);
  const food = [from, to].find((unit) => FOOD_CALORIE.test(unit.trim()));
  const note = food === undefined ? '' : `\nRead "${food.trim()}" with a capital C as the food Calorie, the kilocalorie (1 kcal = 1000 cal = 4184 J); write cal for the small calorie.`;
  // Past the range of a double (1e400 km in mm) the number would be Infinity or 0; result keeps the text.
  const asNumber = Number(result.replace(/\s/g, ''));
  const resultNumber = Number.isFinite(asNumber) && (asNumber !== 0 || converted.n === 0n) ? asNumber : undefined;
  return {
    text: `${value} ${source.symbol} (${source.name}) = ${result} ${target.symbol} (${target.name})${note}`,
    data: { category: source.category, value, from: source.symbol, to: target.symbol, result, resultNumber, exact } as Record<string, unknown>,
    degrees: source.category === 'angle' ? base : undefined,
    target,
  };
}

// ----- what a converter's page says of a conversion -----
//
// The rule a page gives for a pair of units ("multiply by 2.54", "°F = °C × 9/5 + 32") is worked out here, from
// the same table the converter works with, in exact fractions. Nothing in it is typed in. test/conversions.test.ts
// evaluates every rule as a page writes it and compares it with the converter's own answer.

/** How many significant figures a factor keeps when it cannot be written exactly, and the figures in a page's table. */
export const ROUNDED_FIGURES = 6;
/** The most significant digits an exact factor is written with; a longer one is rounded. */
const EXACT_DIGITS = 9;
/** A factor is given as "divide by" when one over it is this short and the factor itself cannot be written exactly. */
const SHORT_DIVISOR_DIGITS = 3;
/** The values a pair's table shows, and those for scales and angles, where other values are the familiar ones. */
const COMMON_VALUES = [1, 5, 10, 20, 50, 100];
const VALUES_FROM: Record<string, number[]> = {
  C: [-40, -20, 0, 10, 20, 30, 37, 100, 180, 200],
  F: [-40, 0, 32, 50, 68, 86, 98.6, 212, 350, 400],
  K: [0, 77, 273.15, 293.15, 310.15, 373.15],
  R: [0, 459.67, 491.67, 527.67, 671.67],
  deg: [1, 30, 45, 60, 90, 180, 270, 360],
};
/** Radians as they are usually written, for the converter that reads multiples of π. */
const RADIANS_OF_PI = ['π/6', 'π/4', 'π/3', 'π/2', 'π', '2π'];

const ONE: Rational = { n: 1n, d: 1n };
const reduced = (value: Rational): Rational => {
  const common = gcd(value.n, value.d);
  return common === 0n ? value : { n: value.n / common, d: value.d / common };
};
const magnitude = (value: Rational): Rational => (value.n < 0n ? { n: -value.n, d: value.d } : value);
/** A fraction as a decimal, when it is one of at most `digits` significant digits. */
const exactDecimal = (value: Rational, digits = EXACT_DIGITS): string | undefined => {
  const { text, exact } = formatRational(value, digits);
  return exact ? text : undefined;
};

/** A factor that is a simple multiple of π or of 1/π (radians to and from the other angles), as it is written: π/180, 180/π. */
function piFactor(factor: Rational): string | undefined {
  const pi = parseFactor(PI_60);
  const small = (value: Rational) => value.n <= 1000n && value.d <= 1000n;
  const times = reduced(div(factor, pi));
  if (small(times)) return `${times.n === 1n ? '' : times.n}π${times.d === 1n ? '' : `/${times.d}`}`;
  const over = reduced(mul(factor, pi));
  if (small(over)) return over.d === 1n ? `${over.n}/π` : `${over.n}/(${over.d}π)`;
  return undefined;
}

const wordsOf = (unit: Unit): UnitWords => ({ symbol: unit.symbol, sign: SIGNS[unit.symbol] ?? unit.symbol, name: unit.name, plural: unit.plural });

/** How one unit becomes another, in the steps a page gives: see UnitRelation. */
function relate(source: Unit, target: Unit): UnitRelation {
  const factor = reduced(div(source.scale, target.scale));
  // target = source × factor + shift
  const shift = reduced(sub(mul(source.shift, factor), target.shift));
  const steps: ConversionStep[] = [];
  let exact = true;
  // A kind of unit whose scales start at different zeros (temperature) writes its factors as the fractions they are: 9/5, 5/9.
  const offsets = UNITS.some((unit) => unit.category === source.category && unit.shift.n !== 0n);
  const add = (amount: Rational): ConversionStep => {
    const text = exactDecimal(magnitude(amount));
    if (text === undefined) exact = false;
    return { op: amount.n < 0n ? '−' : '+', by: text ?? formatRational(magnitude(amount), ROUNDED_FIGURES).text };
  };
  const multiply = (): ConversionStep | undefined => {
    if (factor.n === factor.d) return undefined;
    const inverse = reduced(div(ONE, factor));
    const viaPi = piFactor(factor);
    if (viaPi) return { op: '×', by: viaPi };
    if (offsets && factor.n <= 20n && factor.d <= 20n) return { op: '×', by: factor.d === 1n ? String(factor.n) : `${factor.n}/${factor.d}` };
    // "Divide by 1000" and "divide by 12" where a unit is a whole number of the other.
    if (inverse.d === 1n && exactDecimal(inverse) !== undefined) return { op: '÷', by: exactDecimal(inverse)! };
    const direct = exactDecimal(factor);
    if (direct !== undefined) return { op: '×', by: direct };
    const divisor = exactDecimal(inverse, SHORT_DIVISOR_DIGITS);
    if (divisor !== undefined) return { op: '÷', by: divisor };
    exact = false;
    return { op: '×', by: formatRational(factor, ROUNDED_FIGURES).text };
  };
  const scaled = multiply();
  if (shift.n === 0n) {
    if (scaled) steps.push(scaled);
  } else if (exactDecimal(magnitude(shift)) !== undefined || exactDecimal(magnitude(reduced(div(shift, factor)))) === undefined) {
    if (scaled) steps.push(scaled);
    steps.push(add(shift));
  } else {
    // (°F − 32) × 5/9: the amount added first is exact where the one added last would not be.
    steps.push(add(reduced(div(shift, factor))));
    if (scaled) steps.push(scaled);
  }
  return { from: wordsOf(source), to: wordsOf(target), steps, exact };
}

/** Engine.conversion for the converters that work from the table of units. `multiplesOfPi`: the converter reads π/6 as a value. */
function conversionOf(args: Args, multiplesOfPi: boolean): Conversion | undefined {
  const category = typeof args.category === 'string' ? args.category : 'any';
  const read: Conversion['read'] = (data) => {
    const { result, exact, piMultiple } = data as { result: string; exact: boolean; piMultiple?: string };
    return { result, exact, ...(piMultiple === undefined ? {} : { note: piMultiple }) };
  };
  if (typeof args.from === 'string' && typeof args.to === 'string') {
    let source: Unit;
    let target: Unit;
    try { [source, target] = pick(args.from, args.to, category); } catch { return undefined; }
    const relation = relate(source, target);
    const run = (value: number | string, digits: number) => ({ value: String(value), args: { value, from: source.symbol, to: target.symbol, digits } });
    const values = multiplesOfPi && source.symbol === 'rad' ? [...RADIANS_OF_PI, 1] : VALUES_FROM[source.symbol] ?? COMMON_VALUES;
    // "1 kg = 2.20462 lb" is the rule only where one unit is a fixed number of the other: 1 °C is not 33.8 °F a degree.
    const plain = relation.steps.every((step) => step.op === '×' || step.op === '÷');
    return { figures: ROUNDED_FIGURES, pair: { ...relation, ...(plain ? { one: run(1, ROUNDED_FIGURES) } : {}), rows: values.map((value) => run(value, ROUNDED_FIGURES)) }, read };
  }
  // No pair and no kind fixed (the converter for any unit): there is no one rule to give, so the page lists what it converts.
  if (category === 'any' && args.from === undefined && args.to === undefined) {
    return { figures: ROUNDED_FIGURES, kinds: UNIT_CATEGORIES.map((kind) => ({ kind, units: UNITS.filter((unit) => unit.category === kind).map(wordsOf) })), read };
  }
  if (!(category in TABLE)) return undefined;
  const all = UNITS.filter((unit) => unit.category === category);
  // The scales of a kind that do not start at one zero have no "1 of each" to list: every pair has its rule.
  if (all.some((unit) => unit.shift.n !== 0n)) return { figures: ROUNDED_FIGURES, rules: all.flatMap((source) => all.filter((target) => target !== source).map((target) => relate(source, target))), read };
  const base = all[0]!;
  return { figures: ROUNDED_FIGURES, units: { base: relate(base, base).from, rows: all.map((unit) => ({ unit: relate(unit, base).from, value: '1', args: { value: 1, from: unit.symbol, to: base.symbol } })) }, read };
}

export const unitConvert: Engine = {
  id: 'unit-convert',
  params: UNIT_PARAMS,
  conversion: (args) => conversionOf(args, false),
  run({ value, from, to, category, digits }) {
    const { text, data } = convert(parseDecimal(String(value))!, value, { from, to, category, digits });
    return { text, data };
  },
};

function gcd(a: bigint, b: bigint): bigint { return b === 0n ? (a < 0n ? -a : a) : gcd(b, a % b); }

/** k·π written as a person would: π/4, 2π/3, -π/2, π, 0. */
function piText(k: Rational): string {
  if (k.n === 0n) return '0';
  const coefficient = k.n === 1n ? '' : k.n === -1n ? '-' : String(k.n);
  return `${coefficient}π${k.d === 1n ? '' : `/${k.d}`}`;
}

/**
 * An angle as typed: a number, or a multiple of π such as π/3, pi/4, 2π, 3pi/2 or -π/2 (π to 60 digits,
 * so π/3 rad comes out as exactly 60 degrees).
 */
function readAngle(text: string): Rational {
  const plain = parseDecimal(text);
  if (plain) return plain;
  const match = /^([+-]?)(\d*\.?\d*)\*?(?:π|pi)(?:\/(\d*\.?\d+))?$/i.exec(text.replace(/\s+/g, ''));
  const coefficient = match && (match[2] === '' ? { n: 1n, d: 1n } : parseDecimal(match[2]!));
  const divisor = match?.[3] === undefined ? { n: 1n, d: 1n } : parseDecimal(match[3]);
  if (!match || !coefficient || !divisor || divisor.n === 0n) throw new ToolError(`Cannot read the angle "${text}": give a number such as 45 or 1.0472, or a multiple of π such as π/3, pi/4 or 2π`);
  const k = div(coefficient, divisor);
  return mul(match[1] === '-' ? { n: -k.n, d: k.d } : k, parseFactor(PI_60));
}

export const angleConvert: Engine = {
  id: 'angle-convert',
  params: { ...UNIT_PARAMS, value: { type: 'string', description: 'The angle: a number, or for radians a multiple of π such as π/3, pi/4, 2π or 3pi/2.', required: true } },
  conversion: (args) => conversionOf(args, true),
  run({ value, from, to, category, digits }) {
    const shown = String(value).trim();
    const { text, data, degrees, target } = convert(readAngle(shown), shown, { from, to, category, digits });
    // Radians are usually written as a multiple of π: 45° is π/4. Given when that multiple is a simple fraction.
    if (degrees && target.symbol === 'rad') {
      const k = div(degrees, { n: 180n, d: 1n });
      const common = gcd(k.n, k.d);
      const reduced = { n: k.n / common, d: k.d / common };
      if (reduced.d <= 360n && (reduced.n < 0n ? -reduced.n : reduced.n) <= 100000n) {
        data.piMultiple = piText(reduced);
        return { text: `${text}\n= ${piText(reduced)} rad exactly`, data };
      }
    }
    return { text, data };
  },
};
