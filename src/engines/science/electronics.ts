// Electronics for the bench: Ohm's law with power, resistor colour codes both ways
// (IEC 60062), the series resistor for an LED, voltage drop on a cable run, and battery life.
import type { Engine } from '../../registry.ts';
import { clean, finite, need, num, optNum, out } from '../calc/util.ts';

const PREFIXES: [number, string][] = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']];

/** 4700 Ω as "4.7 kΩ". */
export function si(x: number, unit: string): string {
  finite(x);
  if (x === 0) return `0 ${unit}`;
  const [scale, prefix] = PREFIXES.find(([s]) => Math.abs(x) >= s * 0.9999999999) ?? PREFIXES.at(-1)!;
  return `${clean(x / scale)} ${prefix}${unit}`;
}

/** "4.7k", "4k7", "470R", "1M", "0.22" or "2.2 kΩ" as ohms. */
export function parseOhms(text: string): number {
  const t = text.trim().replace(/\s+/g, '').replace(/(Ω|ohms?)$/i, '');
  const mult: Record<string, number> = { R: 1, r: 1, '': 1, k: 1e3, K: 1e3, M: 1e6, G: 1e9, m: 1e-3 };
  const plain = /^(\d+(?:\.\d+)?)([RrkKMGm]?)$/.exec(t);
  if (plain) return Number(plain[1]) * mult[plain[2]!]!;
  const infix = /^(\d+)([RrkKMG])(\d+)$/.exec(t);
  if (infix) return Number(`${infix[1]}.${infix[3]}`) * mult[infix[2]!]!;
  need(false, `"${text}" is not a resistance; write 4.7k, 4k7, 470, 470R or 1M`);
  return 0;
}

// ---------------------------------------------------------------- Ohm's law

export const ohmsLaw: Engine = {
  id: 'elec-ohms-law',
  params: {
    voltage: optNum('Voltage V, in volts.'),
    current: optNum('Current I, in amps (0.02 for 20 mA).'),
    resistance: optNum('Resistance R, in ohms.'),
    power: optNum('Power P, in watts.'),
  },
  run({ voltage: V, current: I, resistance: R, power: P }) {
    const given = Object.entries({ V, I, R, P }).filter(([, x]) => x !== undefined).map(([k]) => k).join('');
    need(given.length === 2, 'Give exactly two of voltage, current, resistance and power');
    for (const x of [V, I, R, P]) if (x !== undefined) need(x > 0, 'Every value must be greater than 0');
    let v = V!, i = I!, r = R!, p = P!, formulas: string;
    switch (given) {
      case 'VI': r = v / i; p = v * i; formulas = 'R = V / I, P = V × I'; break;
      case 'VR': i = v / r; p = (v * v) / r; formulas = 'I = V / R, P = V² / R'; break;
      case 'VP': i = p / v; r = (v * v) / p; formulas = 'I = P / V, R = V² / P'; break;
      case 'IR': v = i * r; p = i * i * r; formulas = 'V = I × R, P = I² × R'; break;
      case 'IP': v = p / i; r = p / (i * i); formulas = 'V = P / I, R = P / I²'; break;
      default: v = Math.sqrt(p * r); i = Math.sqrt(p / r); formulas = 'V = √(P × R), I = √(P / R)';
    }
    return out({
      voltage: si(v, 'V'), current: si(i, 'A'), resistance: si(r, 'Ω'), power: si(p, 'W'),
      formulas,
      values: { voltage: clean(v), current: clean(i), resistance: clean(r), power: clean(p) },
    });
  },
};

// ---------------------------------------------------------------- colour code

const COLOURS = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'grey', 'white'];
const ALIASES: Record<string, string> = { gray: 'grey', purple: 'violet', bk: 'black', bn: 'brown', rd: 'red', og: 'orange', ye: 'yellow', gn: 'green', bu: 'blue', vt: 'violet', gy: 'grey', wh: 'white', gd: 'gold', sr: 'silver', pk: 'pink' };
const MULTIPLIER: Record<string, number> = { ...Object.fromEntries(COLOURS.map((c, i) => [c, 10 ** i])), gold: 0.1, silver: 0.01, pink: 0.001 };
// IEC 60062:2016 tolerance letters' colours.
const TOLERANCE: Record<string, number> = { brown: 1, red: 2, orange: 0.05, yellow: 0.02, green: 0.5, blue: 0.25, violet: 0.1, grey: 0.01, gold: 5, silver: 10, none: 20 };
const TEMPCO: Record<string, number> = { black: 250, brown: 100, red: 50, orange: 15, yellow: 25, green: 20, blue: 10, violet: 5, grey: 1 };

const E24 = [1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1];
const E12 = E24.filter((_, i) => i % 2 === 0);
const E6 = E24.filter((_, i) => i % 4 === 0);

/** The E-series a value belongs to (its two significant digits are in the list), if any. */
function seriesOf(ohms: number): string {
  const mantissa = Number((ohms / 10 ** Math.floor(Math.log10(ohms) + 1e-12)).toPrecision(3));
  if (E6.includes(mantissa)) return 'E6 (and E12, E24)';
  if (E12.includes(mantissa)) return 'E12 (and E24)';
  if (E24.includes(mantissa)) return 'E24';
  return 'not an E6/E12/E24 value';
}

/** The smallest value in a series at or above `ohms`. */
export function seriesAtLeast(ohms: number, series: number[]): number {
  for (let decade = Math.floor(Math.log10(ohms)) - 1; ; decade++) {
    for (const m of series) {
      const value = Number((m * 10 ** decade).toPrecision(3));
      if (value >= ohms * (1 - 1e-12)) return value;
    }
  }
}

function colour(name: string): string {
  const key = name.toLowerCase();
  const c = ALIASES[key] ?? key;
  need(c in MULTIPLIER || c === 'none', `"${name}" is not a resistor colour (black, brown, red, orange, yellow, green, blue, violet, grey, white, gold, silver)`);
  return c;
}

export const resistorColorCode: Engine = {
  id: 'elec-resistor-colours',
  params: {
    bands: { type: 'string', default: '', description: 'Colour bands to read, first to last, such as "yellow violet red gold" (3, 4, 5 or 6 bands).' },
    value: { type: 'string', default: '', description: 'Or a resistance to turn into colours, such as 4.7k, 4k7, 220 or 1M.' },
    bandCount: { type: 'enum', values: ['4', '5'], default: '4', description: 'Bands to give when turning a value into colours: 4 (two digits) or 5 (three digits).' },
    tolerance: optNum('Tolerance in percent for the colours: 5 or 10 for most 4-band parts, 1 for 5-band ones (default by band count).'),
  },
  run({ bands, value, bandCount, tolerance }) {
    need((bands.trim() === '') !== (value.trim() === ''), 'Give either "bands" (to read a resistor) or "value" (to get its colours)');
    if (bands.trim() !== '') {
      const list: string[] = (bands as string).trim().split(/[\s,;-]+/).map(colour);
      need(list.length >= 3 && list.length <= 6, 'A resistor has 3, 4, 5 or 6 bands');
      const digitCount = list.length <= 4 ? 2 : 3;
      const digits = list.slice(0, digitCount);
      for (const d of digits) need(COLOURS.includes(d), `"${d}" cannot be a digit band; only black to white carry digits`);
      const multiplier = list[digitCount]!;
      need(multiplier !== 'none', 'The multiplier band cannot be missing');
      const tolColour = list[digitCount + 1] ?? 'none';
      need(tolColour in TOLERANCE, `"${tolColour}" is not a tolerance colour`);
      const ohms = Number((Number(digits.map((d) => COLOURS.indexOf(d)).join('')) * MULTIPLIER[multiplier]!).toPrecision(12));
      const tol = TOLERANCE[tolColour]!;
      const tc = list[5];
      if (tc) need(tc in TEMPCO, `"${tc}" is not a temperature-coefficient colour`);
      return out({
        resistance: `${si(ohms, 'Ω')} ±${tol}%`,
        ohms,
        range: `${si(ohms * (1 - tol / 100), 'Ω')} to ${si(ohms * (1 + tol / 100), 'Ω')}`,
        temperatureCoefficient: tc ? `${TEMPCO[tc]} ppm/K` : undefined,
        series: ohms > 0 ? seriesOf(ohms) : undefined,
      });
    }
    const ohms = parseOhms(value);
    need(ohms > 0, 'The resistance must be greater than 0');
    const n = Number(bandCount) === 5 ? 3 : 2;
    const tol = tolerance ?? (n === 3 ? 1 : 5);
    const tolColour = Object.entries(TOLERANCE).find(([, t]) => t === tol)?.[0];
    need(tolColour, `No colour stands for ±${tol}%; use one of ${Object.values(TOLERANCE).join(', ')}`);
    const exponent = Math.floor(Math.log10(ohms) + 1e-12) - (n - 1);
    const sig = Math.round(ohms / 10 ** exponent);
    need(Math.abs(sig * 10 ** exponent - ohms) <= ohms * 1e-9 && sig < 10 ** n, `${si(ohms, 'Ω')} needs more than ${n} significant digits; use ${n === 2 ? '5 bands' : 'a nearby standard value'}`);
    const multColour = exponent >= 0 ? COLOURS[exponent] : exponent === -1 ? 'gold' : exponent === -2 ? 'silver' : exponent === -3 ? 'pink' : undefined;
    need(multColour, `${si(ohms, 'Ω')} is outside the range colour codes can mark`);
    const colours = [...String(sig).padStart(n, '0').split('').map((d) => COLOURS[Number(d)]!), multColour!, ...(tolColour === 'none' ? [] : [tolColour!])];
    return out({
      bands: colours.join(' '),
      resistance: `${si(ohms, 'Ω')} ±${tol}%`,
      series: seriesOf(ohms),
    });
  },
};

// ---------------------------------------------------------------- LED

const RATINGS = [0.125, 0.25, 0.5, 1, 2, 3, 5, 10];

export const ledResistor: Engine = {
  id: 'elec-led-resistor',
  params: {
    supply: num('Supply voltage in volts.'),
    forwardVoltage: num('LED forward voltage in volts: about 2 for red, 2.1 yellow, 3 to 3.3 for blue, white and green.', 2),
    current: num('LED current in milliamps; 20 suits most 5 mm LEDs, 5-10 is often bright enough.', 20),
    ledCount: num('LEDs in series on one resistor.', 1),
  },
  run({ supply, forwardVoltage, current, ledCount }) {
    need(Number.isInteger(ledCount) && ledCount >= 1, '"ledCount" must be a whole number, 1 or more');
    need(supply > 0 && forwardVoltage > 0 && current > 0, 'Supply, forward voltage and current must be greater than 0');
    const drop = supply - forwardVoltage * ledCount;
    need(drop > 0, `${ledCount} LED${ledCount > 1 ? 's' : ''} need${ledCount > 1 ? '' : 's'} ${clean(forwardVoltage * ledCount)} V, which the ${supply} V supply cannot reach; use fewer in series or a higher supply`);
    const amps = current / 1000;
    const exact = drop / amps;
    const e12 = seriesAtLeast(exact, E12), e24 = seriesAtLeast(exact, E24);
    const actual = drop / e12;
    const watts = drop * actual;
    const rating = RATINGS.find((r) => r >= watts * 2) ?? watts * 2;
    return out({
      resistance: si(exact, 'Ω'),
      standardE12: `${si(e12, 'Ω')} (current ${clean(actual * 1000)} mA)`,
      standardE24: `${si(e24, 'Ω')} (current ${clean((drop / e24) * 1000)} mA)`,
      resistorPower: `${si(watts, 'W')} at E12; use a ${rating < 1 ? `1/${1 / rating}` : rating} W resistor or larger`,
      ledPower: si(forwardVoltage * actual, 'W'),
      formula: 'R = (supply - forward voltage × LEDs) / current',
    });
  },
};

// ---------------------------------------------------------------- voltage drop

const RESISTIVITY: Record<string, [number, number]> = { copper: [1.724e-8, 0.00393], aluminium: [2.826e-8, 0.00403] };
const MM2 = [0.5, 0.75, 1, 1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240, 300, 400, 500, 630];
// The sizes usually sold, thinnest first; 0 to -3 are 1/0 to 4/0.
const AWG = [30, 28, 26, 24, 22, 20, 18, 16, 14, 12, 10, 8, 6, 4, 3, 2, 1, 0, -1, -2, -3];

const awgName = (n: number) => (n > 0 ? `${n} AWG` : `${1 - n}/0 AWG`);
const awgArea = (n: number) => { const d = 0.127 * 92 ** ((36 - n) / 39); return (Math.PI * d * d) / 4; };

function parseSize(text: string): { area: number; label: string } {
  const t = text.trim().toLowerCase().replace(/\s+/g, '');
  const ought = /^([1-4])\/0(?:awg)?$/.exec(t);
  if (ought) { const n = 1 - Number(ought[1]); return { area: awgArea(n), label: awgName(n) }; }
  // 00, 000 and 0000 AWG are 2/0, 3/0 and 4/0 (ASTM B258); a lone 0 is 1/0.
  const zeros = /^#?(0{2,4})(?:awg|ga)$/.exec(t);
  if (zeros) { const n = 1 - zeros[1]!.length; return { area: awgArea(n), label: awgName(n) }; }
  const awg = /^#?(\d+)(?:awg|ga)$/.exec(t);
  if (awg) { const n = Number(awg[1]); need(n <= 40, 'AWG sizes run from 40 to 4/0'); return { area: awgArea(n), label: awgName(n) }; }
  const mm = /^(\d+(?:\.\d+)?)(?:mm2|mm²|sqmm)?$/.exec(t);
  need(mm, `"${text}" is not a wire size; write 12 AWG, 2/0 AWG or 2.5 mm2`);
  need(Number(mm![1]) > 0, 'A conductor of 0 mm² carries no current; give its real cross-section');
  return { area: Number(mm![1]), label: `${Number(mm![1])} mm²` };
}

export const voltageDrop: Engine = {
  id: 'elec-voltage-drop',
  params: {
    current: num('Load current in amps.'),
    length: num('One-way cable length (the distance to the load).'),
    lengthUnit: { type: 'enum', values: ['m', 'ft'], default: 'm', description: 'Unit of the length.' },
    size: { type: 'string', default: '2.5 mm2', description: 'Conductor size: 12 AWG, 4/0 AWG, or a cross-section such as 2.5 mm2.' },
    voltage: num('Supply voltage.', 230),
    system: { type: 'enum', values: ['single-phase', 'dc', 'three-phase'], default: 'single-phase', description: 'single-phase or dc (out and back, 2 × length) or three-phase (√3 × length, line to line).' },
    material: { type: 'enum', values: ['copper', 'aluminium'], default: 'copper', description: 'Conductor metal.' },
    temperature: num('Conductor temperature in °C; resistance rises about 0.4% per degree (75 suits a loaded cable).', 20),
    maxDropPercent: num('Largest drop you accept, in percent, for the suggested size.', 3),
  },
  run({ current, length, lengthUnit, size, voltage, system, material, temperature, maxDropPercent }) {
    need(current > 0 && length > 0 && voltage > 0, 'Current, length and voltage must be greater than 0');
    const metres = lengthUnit === 'ft' ? length * 0.3048 : length;
    const { area, label } = parseSize(size);
    const [rho, alpha] = RESISTIVITY[material]!;
    need(temperature > -273.15, 'The temperature is below absolute zero (-273.15 °C)');
    // The straight-line rise of resistance with temperature reaches zero near -235 °C (copper); below that it means nothing.
    need(1 + alpha * (temperature - 20) > 0.05, `${temperature} °C is too cold for the straight-line resistance model (it holds down to about ${Math.ceil(20 - 0.95 / alpha)} °C)`);
    const ohmPerM = (a: number) => (rho * (1 + alpha * (temperature - 20))) / (a * 1e-6);
    const factor = system === 'three-phase' ? Math.sqrt(3) : 2;
    const dropFor = (a: number) => factor * current * ohmPerM(a) * metres;
    const drop = dropFor(area);
    const fits = (a: number) => (dropFor(a) / voltage) * 100 <= maxDropPercent;
    const awg = AWG.find((n) => fits(awgArea(n)));
    const mm2 = MM2.find(fits);
    return out({
      voltageDrop: `${clean(drop)} V`,
      percent: `${clean((drop / voltage) * 100)}%`,
      voltageAtLoad: `${clean(voltage - drop)} V`,
      conductor: `${label} ${material}, ${clean(area)} mm², ${clean(ohmPerM(area) * 1000)} Ω/km at ${temperature} °C`,
      powerLost: `${clean(drop * current * (system === 'three-phase' ? Math.sqrt(3) : 1))} W`,
      [`smallest size for ≤ ${maxDropPercent}%`]: `${awg !== undefined ? awgName(awg) : 'larger than 4/0 AWG'}; ${mm2 !== undefined ? `${mm2} mm²` : 'larger than 630 mm²'}`,
      note: 'Voltage drop only: check the cable\'s current rating and your wiring code too.',
    });
  },
};

// ---------------------------------------------------------------- battery

export const batteryLife: Engine = {
  id: 'elec-battery-life',
  params: {
    capacity: num('Battery capacity.'),
    capacityUnit: { type: 'enum', values: ['mAh', 'Ah', 'Wh'], default: 'mAh', description: 'Unit of the capacity.' },
    load: num('Current (or power) the device draws while running.'),
    loadUnit: { type: 'enum', values: ['mA', 'A', 'W'], default: 'mA', description: 'Unit of the load.' },
    voltage: optNum('Battery voltage, needed when one side is in watts or watt-hours and the other in amps.'),
    sleepLoad: num('Draw while asleep, in the same unit as the load (for devices that wake now and then).', 0),
    activePercent: num('Share of the time the device is awake and drawing the full load, in percent.', 100),
    usablePercent: num('Share of the rated capacity you can really use; 70-85 is typical for ageing, cold or a cut-off voltage.', 100),
  },
  run({ capacity, capacityUnit, load, loadUnit, voltage, sleepLoad, activePercent, usablePercent }) {
    need(capacity > 0 && load > 0, 'Capacity and load must be greater than 0');
    need(activePercent > 0 && activePercent <= 100, '"activePercent" must be above 0 and at most 100');
    need(usablePercent > 0 && usablePercent <= 100, '"usablePercent" must be above 0 and at most 100');
    need(sleepLoad >= 0, '"sleepLoad" must be 0 or more');
    const average = (load * activePercent) / 100 + (sleepLoad * (100 - activePercent)) / 100;
    const energyBased = capacityUnit === 'Wh' || loadUnit === 'W';
    let hours: number;
    if (energyBased) {
      const wh = capacityUnit === 'Wh' ? capacity : (() => { need(voltage !== undefined && voltage > 0, 'Give the battery "voltage" to mix amp-hours with watts'); return (capacityUnit === 'Ah' ? capacity : capacity / 1000) * voltage!; })();
      const watts = loadUnit === 'W' ? average : (() => { need(voltage !== undefined && voltage > 0, 'Give the battery "voltage" to mix watt-hours with amps'); return (loadUnit === 'A' ? average : average / 1000) * voltage!; })();
      hours = (wh / watts) * (usablePercent / 100);
    } else {
      const mah = capacityUnit === 'Ah' ? capacity * 1000 : capacity;
      const ma = loadUnit === 'A' ? average * 1000 : average;
      hours = (mah / ma) * (usablePercent / 100);
    }
    const h = Math.floor(hours), m = Math.round((hours - h) * 60);
    return out({
      runtime: `${clean(hours)} hours`,
      readable: hours >= 48 ? `${clean(hours / 24)} days` : `${h + (m === 60 ? 1 : 0)} h ${m === 60 ? 0 : m} min`,
      averageLoad: `${clean(average)} ${loadUnit}`,
      formula: energyBased ? 'hours = watt-hours / watts × usable share' : 'hours = capacity (mAh) / average current (mA) × usable share',
    });
  },
};
