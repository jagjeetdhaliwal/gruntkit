import type { Examples } from './types.ts';

// Atomic weights are IUPAC's abridged values (as the periodic table app uses). The rest was
// worked by hand or checked in Python 3; textbook answers are noted where they exist.

const HAND = 'worked by hand';

export const scienceExamples: Examples = {
  'molar-mass-calculator': [
    { title: 'water', args: { formula: 'H2O' }, expect: { contains: ['molar mass: 18.015 g/mol', 'composition: H 2 × 1.008 = 2.016 g/mol (11.191%), O 1 × 15.999 = 15.999 g/mol (88.809%)'] }, source: '2 × 1.008 + 15.999' },
    { title: 'brackets, and grams to moles', args: { formula: 'Ca(OH)2', grams: 10 }, expect: { data: { exact: 74.092, atoms: 5, 'moles in 10 g': 0.134967337904 } }, source: HAND },
    { title: 'a hydrate', args: { formula: 'CuSO4·5H2O' }, expect: { data: { molarMass: '249.677 g/mol', atoms: 21 } }, source: 'copper(II) sulfate pentahydrate, 249.68 g/mol' },
    { title: 'square brackets', args: { formula: 'K4[Fe(CN)6]' }, expect: { data: { molarMass: '368.345 g/mol' } }, source: HAND },
    { title: 'an unknown symbol', args: { formula: 'Xx2' }, expect: { error: '"Xx" is not an element symbol' } },
  ],
  'equation-balancer': [
    { args: { equation: 'H2 + O2 = H2O' }, expect: { text: '2H2 + O2 = 2H2O\n\natoms on each side:\nH: 4 = 4\nO: 2 = 2' }, source: HAND },
    { title: 'combustion of propane', args: { equation: 'C3H8 + O2 -> CO2 + H2O' }, expect: { data: { balanced: 'C3H8 + 5O2 = 3CO2 + 4H2O' } }, source: 'textbook' },
    { title: 'a redox reaction', args: { equation: 'KMnO4 + HCl = KCl + MnCl2 + H2O + Cl2' }, expect: { data: { balanced: '2KMnO4 + 16HCl = 2KCl + 2MnCl2 + 8H2O + 5Cl2' } }, source: 'textbook' },
    { title: 'ions balance charge too', args: { equation: 'MnO4^- + Fe^2+ + H^+ = Mn^2+ + Fe^3+ + H2O' }, expect: { data: { balanced: 'MnO4^- + 5Fe^2+ + 8H^+ = Mn^2+ + 5Fe^3+ + 4H2O' } }, source: 'permanganate titration of iron(II)' },
    { title: 'impossible equations are refused', args: { equation: 'H2O = CO2' }, expect: { error: 'cannot be balanced' } },
  ],
  'dilution-calculator': [
    { title: 'how much stock to use', args: { c1: 2, c2: 0.5, v2: 100 }, expect: { contains: ['v1: 25', 'solvent to add: 75', 'dilution factor: 4'] }, source: '0.5 × 100 / 2' },
    { title: 'the final volume', args: { c1: 2, v1: 10, c2: 0.5 }, expect: { data: { v2: 40, solventToAdd: 30 } }, source: HAND },
    { title: 'leave exactly one empty', args: { c1: 2, v1: 10 }, expect: { error: 'Give all but one' } },
  ],
  'molarity-calculator': [
    { title: 'grams for 250 mL of 0.1 M NaCl', args: { molarity: 0.1, volume: 250, formula: 'NaCl' }, expect: { contains: ['mass: 1.461 g', 'moles: 0.025 mol', 'molar mass: 58.44 g/mol'] }, source: '0.1 × 0.25 × 58.44' },
    { title: 'molarity from a mass', args: { mass: 5.844, volume: 1, volumeUnit: 'L', formula: 'NaCl' }, expect: { data: { molarity: '0.1 mol/L' } }, source: HAND },
  ],
  'ideal-gas-calculator': [
    { title: 'one mole at 0 °C and 1 atm', args: { pressure: 1, pressureUnit: 'atm', moles: 1, temperature: 0, temperatureUnit: 'C' }, expect: { contains: ['volume: 22.413969545 L'] }, source: 'CODATA molar volume, 22.413969545 L/mol' },
    { title: 'moles in 10 L at 100 kPa and 25 °C', args: { pressure: 100, volume: 10, temperature: 298.15 }, expect: { data: { moles: '0.403395455451 mol' } }, source: '100000 × 0.01 / (8.314462618 × 298.15)' },
    { title: 'below absolute zero', args: { pressure: 1, volume: 1, temperature: -300, temperatureUnit: 'C' }, expect: { error: 'above absolute zero' } },
  ],
  'half-life-calculator': [
    { title: 'carbon-14 after two half-lives', args: { initial: 100, time: 11460, halfLife: 5730 }, expect: { data: { remaining: 25, halfLives: 2, percentRemaining: '25%' } }, source: HAND },
    { title: 'the half-life from a measurement', args: { initial: 100, remaining: 25, time: 10 }, expect: { data: { halfLife: 5, decayConstant: 0.138629436112 } }, source: 'ln 2 / 5' },
    { title: 'decay cannot grow', args: { initial: 10, remaining: 20, time: 5 }, expect: { error: 'must be less than the starting amount' } },
  ],
  'density-calculator': [
    { args: { mass: 500, volume: 400 }, expect: { contains: ['density: 1.25 g/cm3', 'densityKgM3: 1250', 'floatsInWater: no'] }, source: HAND },
    { title: 'the mass of 10 cm³ of iron', args: { density: 7.874, volume: 10 }, expect: { data: { mass: '78.74 g' } }, source: HAND },
  ],
  'suvat-calculator': [
    { title: 'a dropped stone after 3 s', args: { u: 0, a: 9.81, t: 3 }, expect: { text: 's = 44.145 m, u = 0 m/s, v = 29.43 m/s, a = 9.81 m/s², t = 3 s\nequations: v = u + at; s = ut + ½at²' }, source: HAND },
    { title: 'thrown up 15 m/s: reaching 10 m on the way up and on the way down', args: { s: 10, u: 15, a: -9.81 }, expect: { data: { solutions: [{ s: 10, u: 15, v: 5.366563146, a: -9.81, t: 0.982001718043 }, { s: 10, u: 15, v: -5.366563146, a: -9.81, t: 2.07610225749 }] } }, source: 'v = ±√(225 - 196.2)' },
    { title: 'braking to a stop', args: { u: 20, v: 0, a: -5 }, expect: { data: { solutions: [{ s: 40, t: 4 }] } }, source: HAND },
    { title: 'exactly three values', args: { u: 1, a: 2 }, expect: { error: 'exactly three' } },
  ],
  'speed-distance-time': [
    { title: 'speed', args: { distance: 150, time: '1:30' }, expect: { contains: ['speed: 100 km/h', 'time: 1:30:00 (1.5 h)'] }, source: HAND },
    { title: 'distance at 60 mph', args: { speed: 60, speedUnit: 'mph', time: '2h 15m' }, expect: { data: { distance: '217.26144 km', distances: '217.26144 km, 135 mi' } }, source: '60 × 2.25 miles' },
    { title: 'marathon time at 12 km/h', args: { distance: 42.195, speed: 12 }, expect: { data: { time: '3:30:59 (3.51625 h)', pace: '5:00 per km, 8:03 per mile' } }, source: HAND },
  ],
  'projectile-motion': [
    { title: '20 m/s at 45°', args: { speed: 20, angle: 45 }, expect: { contains: ['range: 40.7886485191 m', 'maxHeight: 10.1971621298 m', 'impactAngle: 45° below the horizontal'] }, source: 'R = v² sin 2θ / g = 400 / 9.80665' },
    { title: 'thrown level off a 20 m cliff', args: { speed: 10, angle: 0, height: 20 }, expect: { data: { timeOfFlight: '2.0196199771 s', range: '20.196199771 m' } }, source: 't = √(2 × 20 / 9.80665)' },
  ],
  'ohms-law': [
    { args: { voltage: '12', resistance: '4.7k' }, expect: { contains: ['current: 2.55319148936 mA', 'power: 30.6382978723 mW', 'formulas: I = V / R, P = V² / R'] }, source: HAND },
    { title: 'from current and power', args: { current: '2', power: '100' }, expect: { data: { voltage: '50 V', resistance: '25 Ω' } }, source: HAND },
    { title: '20 mA through 4k7', args: { current: '20 mA', resistance: '4k7' }, expect: { data: { voltage: '94 V', power: '1.88 W' } }, source: '0.02 × 4700; 0.02² × 4700' },
    { title: 'exactly two values', args: { voltage: '5' }, expect: { error: 'exactly two' } },
  ],
  'resistor-color-code': [
    { title: 'four bands', args: { bands: 'yellow violet red gold' }, expect: { data: { resistance: '4.7 kΩ ±5%', ohms: 4700, range: '4.465 kΩ to 4.935 kΩ' } }, source: 'IEC 60062' },
    { title: 'five bands', args: { bands: 'brown black black red brown' }, expect: { data: { resistance: '10 kΩ ±1%' } }, source: 'IEC 60062' },
    { title: 'six bands with temperature coefficient', args: { bands: 'red red black black brown brown' }, expect: { data: { resistance: '220 Ω ±1%', temperatureCoefficient: '100 ppm/K' } }, source: 'IEC 60062' },
    { title: 'a value to colours', args: { value: '4k7' }, expect: { data: { bands: 'yellow violet red gold' } }, source: 'IEC 60062' },
    { title: 'below 1 Ω uses a silver multiplier', args: { value: '0.47', tolerance: 10 }, expect: { data: { bands: 'yellow violet silver silver' } }, source: 'IEC 60062' },
    { title: 'three digits need five bands', args: { value: '4.75k' }, expect: { error: 'use 5 bands' } },
  ],
  'led-resistor': [
    { title: 'a red LED on 5 V', args: { supply: 5 }, expect: { data: { resistance: '150 Ω', standardE12: '150 Ω (current 20 mA)' } }, source: '(5 - 2) / 0.02' },
    { title: 'three white LEDs in series on 12 V', args: { supply: 12, forwardVoltage: 3.2, ledCount: 3 }, expect: { data: { resistance: '120 Ω' } }, source: '(12 - 9.6) / 0.02' },
    { title: 'a 350 mA power LED, current with its unit', args: { supply: 12, forwardVoltage: 3.2, current: '0.35 A' }, expect: { data: { resistance: '25.1428571429 Ω', standardE12: '27 Ω (current 325.925925926 mA)' } }, source: '(12 - 3.2) / 0.35' },
    { title: 'amps typed into the milliamps field', args: { supply: 12, current: '0.02' }, expect: { error: 'in milliamps' } },
    { title: 'not enough voltage', args: { supply: 5, forwardVoltage: 3, ledCount: 2 }, expect: { error: 'cannot reach' } },
  ],
  'voltage-drop': [
    { title: '16 A over 30 m of 2.5 mm² copper at 230 V', args: { current: 16, length: 30, size: '2.5 mm2' }, expect: { contains: ['voltageDrop: 6.62016 V', 'percent: 2.87833043478%', 'conductor: 2.5 mm² copper, 6.896 Ω/km at 20 °C'] }, source: '2 × 16 × 0.017241 / 2.5 × 30 / 1000 × 1000' },
    { title: '12 AWG, 100 ft at 120 V and 75 °C', args: { current: 20, length: 100, lengthUnit: 'ft', size: '12 AWG', voltage: 120, temperature: 75 }, expect: { data: { 'smallest size for ≤ 3%': '8 AWG; 10 mm²' } }, source: '12 AWG solid copper is 1.93 Ω per 1000 ft at 75 °C (NEC chapter 9, table 8)' },
    { title: 'a bare gauge with the length in feet', args: { current: 20, length: 100, lengthUnit: 'ft', size: '12', voltage: 120 }, expect: { contains: ['conductor: 12 AWG copper', '"12" was read as 12 AWG'] }, source: 'AWG is the usual size where lengths are in feet' },
    { title: 'an unreadable size', args: { current: 10, length: 5, size: 'thick' }, expect: { error: 'is not a wire size' } },
  ],
  'battery-life': [
    { args: { capacity: 2000, load: 100 }, expect: { data: { runtime: '20 hours', readable: '20 h 0 min' } }, source: HAND },
    { title: 'a sensor awake 1% of the time', args: { capacity: 2400, load: 20, sleepLoad: 0.05, activePercent: 1, usablePercent: 80 }, expect: { data: { averageLoad: '0.2495 mA', runtime: '7695.39078156 hours', readable: '320.6 days' } }, source: '2400 / 0.2495 × 0.8' },
    { title: 'a sleepy device lasting over a year', args: { capacity: 3000, load: 0.2 }, expect: { data: { runtime: '15000 hours', readable: '625 days, about 1 year 9 months' } }, source: '15000 / 24 = 625 days = 20.5 months of 30.44 days' },
    { title: 'watt-hours and watts', args: { capacity: 50, capacityUnit: 'Wh', load: 10, loadUnit: 'W' }, expect: { data: { runtime: '5 hours' } }, source: HAND },
  ],
};
