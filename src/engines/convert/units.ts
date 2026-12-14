import { ToolError, type Engine } from '../../registry.ts';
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

const loose = (text: string) =>
  text.trim().toLowerCase()
    .replaceAll('²', '2').replaceAll('³', '3').replace(/[µμ]/g, 'u').replace(/[°^.]/g, '')
    .replace(/\s+/g, ' ')
    .replaceAll('meter', 'metre').replaceAll('liter', 'litre');

interface Unit extends UnitSpec {
  category: string;
  scale: Rational;
  shift: Rational;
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
      keys: new Set([loose(spec.symbol), name, `${name}s`, ...(spec.aliases ?? []).flatMap((alias) => [loose(alias), `${loose(alias)}s`])]),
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

export const unitConvert: Engine = {
  id: 'unit-convert',
  params: UNIT_PARAMS,
  run({ value, from, to, category, digits }) {
    const { text, data } = convert(parseDecimal(String(value))!, value, { from, to, category, digits });
    return { text, data };
  },
};

const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? (a < 0n ? -a : a) : gcd(b, a % b));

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
