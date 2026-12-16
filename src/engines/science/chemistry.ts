// Chemistry for the lab bench and homework: molar mass from a formula, balancing equations
// exactly with fractions, dilutions, molarity, the ideal gas law, half-life and density.
import type { Engine } from '../../registry.ts';
import { ELEMENTS } from '../everyday/elements.ts';
import { clean, need, optNum, out, roundTo } from '../calc/util.ts';
import { ONE, ZERO, q, qDiv, qIsZero, qMul, qSub, type Q } from '../calc/exact.ts';
import { gcdBig } from '../calc/util.ts';
import { lcmBig } from '../calc/exact.ts';

const MASS = new Map(ELEMENTS.map((element) => [element.symbol, element]));

// ---------------------------------------------------------------- formulas

export interface Formula {
  counts: Map<string, number>;
  /** Net charge, written as ^2+ or ^- after the formula. */
  charge: number;
}

/** Read a formula such as Ca(OH)2, CuSO4·5H2O, [Fe(CN)6]^3- or K4[Fe(CN)6]. */
export function parseFormula(input: string): Formula {
  // Subscript counts and a superscript charge, as pasted from the web: H₂SO₄, SO₄²⁻.
  let text = input.replace(/\s+/g, '')
    .replace(/[₀-₉]/g, (ch) => String(ch.charCodeAt(0) - 0x2080))
    .replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹]*)([⁺⁻])$/, (_, digits: string, sign: string) => `^${[...digits].map((ch) => '⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(ch)).join('')}${sign === '⁺' ? '+' : '-'}`);
  need(text !== '', 'Give a chemical formula, such as H2O or Ca(OH)2');
  let charge = 0;
  const chargeMatch = /\^(\d*)([+-])$/.exec(text) ?? /\{(\d*)([+-])\}$/.exec(text);
  if (chargeMatch) {
    charge = (chargeMatch[2] === '-' ? -1 : 1) * Number(chargeMatch[1] || 1);
    text = text.slice(0, chargeMatch.index);
  }
  const counts = new Map<string, number>();
  // Hydrates and adducts: parts joined by a middle dot, an asterisk or a full stop, each with an optional leading count.
  for (const part of text.split(/[·•*.]/)) {
    need(part !== '', `"${input}" has an empty part around a dot`);
    const lead = /^\d+/.exec(part);
    const times = lead ? Number(lead[0]) : 1;
    need(times > 0, `"${part}" starts with a count of 0; leave the number out for one`);
    let pos = lead ? lead[0].length : 0;
    const stack: Map<string, number>[] = [new Map()];
    const closers: string[] = [];
    const readCount = () => {
      const m = /^\d+/.exec(part.slice(pos));
      if (!m) return 1;
      pos += m[0].length;
      need(Number(m[0]) > 0, `"${part}" has a count of 0 (after ${part.slice(0, pos - m[0].length) || "the start"}); leave a part out rather than count it 0`);
      return Number(m[0]);
    };
    while (pos < part.length) {
      const ch = part[pos]!;
      if (ch === '(' || ch === '[') {
        stack.push(new Map());
        closers.push(ch === '(' ? ')' : ']');
        pos++;
      } else if (ch === ')' || ch === ']') {
        need(closers.pop() === ch && stack.length > 1, `Brackets do not match in "${input}"`);
        pos++;
        const n = readCount();
        const inner = stack.pop()!;
        const outer = stack[stack.length - 1]!;
        for (const [el, c] of inner) outer.set(el, (outer.get(el) ?? 0) + c * n);
      } else {
        const m = /^[A-Z][a-z]?/.exec(part.slice(pos));
        need(m, /[a-z]/.test(ch)
          ? `"${pos > 0 && /[A-Z]/.test(part[pos - 1]!) ? part[pos - 1]! + ch : ch}" in "${input}" is not an element symbol; symbols start with a capital letter (Co is cobalt, CO is carbon monoxide)`
          : `Unexpected "${ch}" in "${input}"; write element symbols, counts as plain digits (CO2, H2SO4) and brackets`);
        let symbol = m![0];
        // "Co" could be meant as C + o; a capital-lower pair that is not an element falls back to one letter.
        if (!MASS.has(symbol) && symbol.length === 2 && MASS.has(symbol[0]!)) symbol = symbol[0]!;
        need(MASS.has(symbol), `"${symbol}" is not an element symbol`);
        pos += symbol.length;
        const n = readCount();
        const top = stack[stack.length - 1]!;
        top.set(symbol, (top.get(symbol) ?? 0) + n);
      }
    }
    need(stack.length === 1, `A bracket is not closed in "${input}"`);
    for (const [el, c] of stack[0]!) counts.set(el, (counts.get(el) ?? 0) + c * times);
  }
  return { counts, charge };
}

const molarMassOf = (counts: Map<string, number>) => [...counts].reduce((total, [el, n]) => total + n * MASS.get(el)!.mass, 0);

export const molarMass: Engine = {
  id: 'chem-molar-mass',
  params: {
    formula: { type: 'string', required: true, description: 'Chemical formula, such as H2O, Ca(OH)2, CuSO4·5H2O (or CuSO4*5H2O) or K4[Fe(CN)6].' },
    grams: optNum('Optional mass in grams, to turn into moles.'),
    moles: optNum('Optional amount in moles, to turn into grams.'),
  },
  run({ formula, grams, moles }) {
    const { counts } = parseFormula(formula);
    const total = molarMassOf(counts);
    const isotopes = [...counts.keys()].filter((el) => MASS.get(el)!.massIsotope);
    const record: Record<string, unknown> = {
      molarMass: `${roundTo(total, 3)} g/mol`,
      exact: clean(total),
      composition: [...counts].map(([el, n]) => `${el} ${n} × ${MASS.get(el)!.mass} = ${clean(n * MASS.get(el)!.mass)} g/mol (${roundTo((n * MASS.get(el)!.mass * 100) / total, 3)}%)`),
      atoms: [...counts.values()].reduce((a, b) => a + b, 0),
    };
    if (grams !== undefined) record[`moles in ${grams} g`] = clean(grams / total);
    if (moles !== undefined) record[`grams in ${moles} mol`] = clean(moles * total);
    if (isotopes.length) record.note = `${isotopes.join(', ')} ha${isotopes.length === 1 ? 's' : 've'} no standard atomic weight; the mass number of the longest-lived isotope was used.`;
    // The unrounded sum is shown only when rounding changed it.
    return out(record, { molarMass: 'molar mass', exact: roundTo(total, 3) === clean(total) ? null : 'unrounded sum (g/mol)' });
  },
};

// ---------------------------------------------------------------- balancing

const SIDES = /\s*(?:<=>|<->|⇌|⇄|->|→|=>|=)\s*/;

/** Exact null space of a matrix of fractions, by reduced row echelon form. */
function nullSpace(matrix: Q[][], cols: number): Q[][] {
  const rows = matrix.map((row) => [...row]);
  const pivots: number[] = [];
  let r = 0;
  for (let c = 0; c < cols && r < rows.length; c++) {
    const p = rows.findIndex((row, i) => i >= r && !qIsZero(row[c]!));
    if (p < 0) continue;
    [rows[r], rows[p]] = [rows[p]!, rows[r]!];
    const pivot = rows[r]![c]!;
    rows[r] = rows[r]!.map((x) => qDiv(x, pivot));
    for (let i = 0; i < rows.length; i++) {
      if (i === r || qIsZero(rows[i]![c]!)) continue;
      const f = rows[i]![c]!;
      rows[i] = rows[i]!.map((x, j) => qSub(x, qMul(f, rows[r]![j]!)));
    }
    pivots.push(c);
    r++;
  }
  const free = [...Array(cols).keys()].filter((c) => !pivots.includes(c));
  return free.map((f) => {
    const v = Array.from({ length: cols }, () => ZERO);
    v[f] = ONE;
    pivots.forEach((c, i) => { v[c] = qSub(ZERO, rows[i]![f]!); });
    return v;
  });
}

export const equationBalancer: Engine = {
  id: 'chem-balance',
  params: {
    equation: { type: 'string', required: true, description: 'Reactants and products separated by = or ->, species by +, such as "C3H8 + O2 = CO2 + H2O". Charges go after a caret: "Fe^3+ + e^- = Fe^2+"; any coefficients typed are ignored.' },
  },
  run({ equation }) {
    const sides: string[] = (equation as string).trim().split(SIDES);
    need(sides.length === 2 && sides[0] && sides[1], 'Write the equation as reactants = products (or ->), such as H2 + O2 = H2O');
    // Split on + signs that are not part of a charge (^2+).
    const species = sides.map((side) => side.split(/(?<!\^\d*)\+/).map((s) => s.trim().replace(/^\d+(?=[A-Z(\[e])/, '')).filter(Boolean));
    need(species.every((list) => list.length > 0), 'Each side needs at least one substance');
    const all = [...species[0]!, ...species[1]!];
    const parsed = all.map((s) => (/^e\^?-$/.test(s) ? { counts: new Map<string, number>(), charge: -1 } : parseFormula(s)));
    const elements = [...new Set(parsed.flatMap((f) => [...f.counts.keys()]))];
    const rows = elements.map((el) => parsed.map((f, j) => q(BigInt((f.counts.get(el) ?? 0) * (j < species[0]!.length ? 1 : -1)))));
    const charged = parsed.some((f) => f.charge !== 0);
    if (charged) rows.push(parsed.map((f, j) => q(BigInt(f.charge * (j < species[0]!.length ? 1 : -1)))));
    const space = nullSpace(rows, all.length);
    // Say which does not balance: with the charge row left out, can the atoms alone be matched?
    if (space.length === 0 && charged && nullSpace(rows.slice(0, -1), all.length).length > 0) {
      need(false, 'This equation cannot be balanced: the atoms can be matched but the charges cannot. Add electrons (e^-) to the side that needs them, or check the charges.');
    }
    need(space.length > 0, 'This equation cannot be balanced: no set of coefficients makes the atoms match. Check the formulas.');
    need(space.length === 1, 'This equation can be balanced in more than one independent way (it mixes separate reactions); add or remove substances so there is just one');
    let v = space[0]!;
    const den = v.reduce((acc, x) => lcmBig(acc, x.d), 1n);
    let ints = v.map((x) => (x.n * den) / x.d);
    const g = ints.reduce((acc, x) => gcdBig(acc, x), 0n);
    ints = ints.map((x) => x / g);
    if (ints.every((x) => x <= 0n)) ints = ints.map((x) => -x);
    need(ints.every((x) => x > 0n), 'This equation cannot be balanced with every substance taking part; a substance may be on the wrong side or not belong');
    v = ints.map((x) => q(x));
    const term = (s: string, c: bigint) => `${c === 1n ? '' : c}${s}`;
    const left = species[0]!.map((s, i) => term(s, ints[i]!)).join(' + ');
    const right = species[1]!.map((s, i) => term(s, ints[species[0]!.length + i]!)).join(' + ');
    const check = elements.map((el) => {
      const count = (from: number, to: number) => parsed.slice(from, to).reduce((acc, f, i) => acc + BigInt(f.counts.get(el) ?? 0) * ints[from + i]!, 0n);
      return `${el}: ${count(0, species[0]!.length)} = ${count(species[0]!.length, all.length)}`;
    });
    return {
      text: `${left} = ${right}\n\natoms on each side:\n${check.join('\n')}`,
      data: { balanced: `${left} = ${right}`, coefficients: Object.fromEntries(all.map((s, i) => [s, Number(ints[i]!)])), check },
    };
  },
};

// ---------------------------------------------------------------- solutions and gases

/** The one name whose value is missing, when exactly one is. */
export function missingOne(values: Record<string, number | undefined>): string {
  const missing = Object.keys(values).filter((key) => values[key] === undefined);
  need(missing.length === 1, `Give all but one of ${Object.keys(values).join(', ')} and leave the one to work out empty (${missing.length === 0 ? 'none is empty' : `${missing.join(', ')} are empty`})`);
  return missing[0]!;
}

export const dilution: Engine = {
  id: 'chem-dilution',
  formula: [
    {
      title: 'Volume of stock to use',
      lines: ['V₁ = C₂ × V₂ ÷ C₁', 'add = V₂ − V₁'],
      where: { 'V₁': 'the volume of stock solution to use', add: 'the solvent to add', 'C₁': 'the concentration of the stock solution', 'C₂': 'the concentration after diluting', 'V₂': 'the final volume' },
      assumes: ['Diluting adds solvent only, so the amount of solute stays the same: C₁ × V₁ = C₂ × V₂.', 'Both concentrations are in one unit, and both volumes in one unit.'],
      inputs: { 'C₁': 'c1', 'C₂': 'c2', 'V₂': 'v2' },
      results: { 'V₁': 'v1', add: 'solventToAdd' },
      cases: [{ c1: 2, c2: 0.5, v2: 100 }, { c1: 12.1, c2: 1.5, v2: 250 }],
      covers: (args) => args.v1 === undefined,
    },
    {
      title: 'Concentration after diluting',
      lines: ['C₂ = C₁ × V₁ ÷ V₂'],
      where: { 'C₂': 'the concentration after diluting', 'C₁': 'the concentration of the stock solution', 'V₁': 'the volume of stock solution to use', 'V₂': 'the final volume' },
      inputs: { 'C₁': 'c1', 'V₁': 'v1', 'V₂': 'v2' },
      results: { 'C₂': 'c2' },
      cases: [{ c1: 2, v1: 10, v2: 40 }, { c1: 0.85, v1: 25, v2: 500 }],
      covers: (args) => args.c2 === undefined,
    },
    {
      title: 'Final volume',
      lines: ['V₂ = C₁ × V₁ ÷ C₂'],
      where: { 'V₂': 'the final volume', 'C₁': 'the concentration of the stock solution', 'V₁': 'the volume of stock solution to use', 'C₂': 'the concentration after diluting' },
      inputs: { 'C₁': 'c1', 'V₁': 'v1', 'C₂': 'c2' },
      results: { 'V₂': 'v2' },
      cases: [{ c1: 2, v1: 10, c2: 0.5 }, { c1: 6, v1: 7.5, c2: 0.25 }],
      covers: (args) => args.v2 === undefined,
    },
    {
      title: 'Concentration of the stock',
      lines: ['C₁ = C₂ × V₂ ÷ V₁'],
      where: { 'C₁': 'the concentration of the stock solution', 'V₁': 'the volume of stock solution to use', 'C₂': 'the concentration after diluting', 'V₂': 'the final volume' },
      inputs: { 'C₂': 'c2', 'V₂': 'v2', 'V₁': 'v1' },
      results: { 'C₁': 'c1' },
      cases: [{ v1: 10, c2: 0.5, v2: 40 }, { v1: 2.5, c2: 0.12, v2: 100 }],
      covers: (args) => args.c1 === undefined,
    },
  ],
  params: {
    c1: optNum('Concentration of the stock solution.'),
    v1: optNum('Volume of stock solution to use.'),
    c2: optNum('Concentration wanted after diluting.'),
    v2: optNum('Final volume wanted.'),
  },
  run({ c1, v1, c2, v2 }) {
    const missing = missingOne({ c1, v1, c2, v2 });
    for (const [k, v] of Object.entries({ c1, v1, c2, v2 })) if (v !== undefined) need(v > 0, `"${k}" must be greater than 0`);
    const r = { c1, v1, c2, v2 } as Record<string, number>;
    // Divide first: c1 × v1 of 1e-300 × 1e-300 underflows to 0, but c1 × (v1 / c2) does not.
    if (missing === 'c1') r.c1 = c2! * (v2! / v1!);
    if (missing === 'v1') r.v1 = v2! * (c2! / c1!);
    if (missing === 'c2') r.c2 = c1! * (v1! / v2!);
    if (missing === 'v2') r.v2 = v1! * (c1! / c2!);
    need(r.c2! <= r.c1! * (1 + 1e-12), 'The diluted concentration cannot be higher than the stock one; check which is c1 and which is c2');
    return out({
      [missing]: clean(r[missing]!),
      formula: 'C1 × V1 = C2 × V2 (use the same units on both sides)',
      c1: clean(r.c1!), v1: clean(r.v1!), c2: clean(r.c2!), v2: clean(r.v2!),
      solventToAdd: clean(Math.abs(r.v2! - r.v1!) <= 1e-12 * r.v2! ? 0 : r.v2! - r.v1!),
      dilutionFactor: clean(r.c1! / r.c2!),
    }, { solventToAdd: 'solvent to add', dilutionFactor: 'dilution factor' });
  },
};

const VOLUME_L: Record<string, number> = { L: 1, mL: 1e-3, 'µL': 1e-6, m3: 1000, cm3: 1e-3, dm3: 1 };

export const molarity: Engine = {
  id: 'chem-molarity',
  formula: [
    {
      title: 'Molarity',
      lines: ['M = n ÷ V', 'n = m ÷ MM'],
      where: { M: 'the molarity in moles for each litre of solution', n: 'the amount of solute in moles', V: 'the volume of the solution in litres', m: 'the mass of the solute in grams', MM: 'the molar mass of the solute in grams for each mole' },
      assumes: ['A volume in another unit is turned into litres first.', 'Given the formula of the solute instead of its molar mass, the molar mass is added up from standard atomic weights.'],
      inputs: { m: 'mass', MM: 'molarMass', V: 'volume' },
      results: { M: 'molarity', n: 'moles' },
      cases: [{ mass: 5.844, volume: 1, volumeUnit: 'L', molarMass: 58.44 }, { mass: 12.5, volume: 0.25, volumeUnit: 'L', molarMass: 180.156 }],
      covers: (args) => args.molarity === undefined && args.volumeUnit === 'L' && args.formula === '',
    },
    {
      title: 'Mass of solute',
      lines: ['m = M × V × MM'],
      where: { m: 'the mass of the solute in grams', M: 'the molarity in moles for each litre', V: 'the volume of the solution in litres', MM: 'the molar mass of the solute in grams for each mole' },
      inputs: { M: 'molarity', V: 'volume', MM: 'molarMass' },
      results: { m: 'mass' },
      cases: [{ molarity: 0.1, volume: 0.25, volumeUnit: 'L', molarMass: 58.44 }, { molarity: 1.5, volume: 2, volumeUnit: 'L', molarMass: 40 }],
      covers: (args) => args.mass === undefined && args.volumeUnit === 'L' && args.formula === '',
    },
    {
      title: 'Volume of solution',
      lines: ['V = m ÷ MM ÷ M'],
      where: { V: 'the volume of the solution in litres', m: 'the mass of the solute in grams', MM: 'the molar mass of the solute in grams for each mole', M: 'the molarity in moles for each litre' },
      inputs: { m: 'mass', MM: 'molarMass', M: 'molarity' },
      results: { V: 'volume' },
      cases: [{ mass: 5.844, molarity: 0.1, volumeUnit: 'L', molarMass: 58.44 }, { mass: 20, molarity: 0.75, volumeUnit: 'L', molarMass: 98.079 }],
      covers: (args) => args.volume === undefined && args.volumeUnit === 'L' && args.formula === '',
    },
  ],
  params: {
    molarity: optNum('Concentration in mol/L (M).'),
    mass: optNum('Mass of solute in grams.'),
    volume: optNum('Volume of solution, in the unit below.'),
    volumeUnit: { type: 'enum', values: Object.keys(VOLUME_L), default: 'mL', description: 'Unit of the volume.' },
    formula: { type: 'string', default: '', description: 'Formula of the solute (such as NaCl), to work out its molar mass.' },
    molarMass: optNum('Molar mass in g/mol, if no formula is given.'),
  },
  run({ molarity: m, mass, volume, volumeUnit, formula, molarMass: mm }) {
    if (formula.trim() !== '') {
      const fromFormula = molarMassOf(parseFormula(formula).counts);
      // Two answers to one question: say so rather than quietly use the formula's.
      need(mm === undefined || Math.abs(mm - fromFormula) <= 0.001 * fromFormula, `The formula ${formula.trim()} has a molar mass of ${roundTo(fromFormula, 3)} g/mol, but molarMass says ${mm} g/mol; give only one of them`);
      mm = fromFormula;
    }
    need(mm !== undefined && mm > 0, 'Give the solute\'s formula or its molar mass');
    const missing = missingOne({ molarity: m, mass, volume });
    const litres = (v: number) => v * VOLUME_L[volumeUnit]!;
    let M = m!, g = mass!, V = volume!;
    if (missing === 'molarity') M = g / mm! / litres(V);
    if (missing === 'mass') g = M * litres(V) * mm!;
    if (missing === 'volume') V = g / mm! / M / VOLUME_L[volumeUnit]!;
    need(M > 0 && g > 0 && V > 0, 'Every value must be greater than 0');
    const answer = { molarity: `${clean(M)} mol/L`, mass: `${clean(g)} g`, volume: `${clean(V)} ${volumeUnit}` };
    return out({
      [missing]: answer[missing as keyof typeof answer],
      ...answer,
      moles: `${clean(g / mm!)} mol`,
      molarMass: `${clean(mm!)} g/mol`,
      formula: 'M = (mass / molar mass) / litres of solution',
    }, { molarMass: 'molar mass' });
  },
};

const PRESSURE_PA: Record<string, number> = { Pa: 1, kPa: 1000, MPa: 1e6, atm: 101325, bar: 1e5, mbar: 100, mmHg: 133.322387415, torr: 101325 / 760, psi: 6894.757293168361 };
const GAS_VOLUME_M3: Record<string, number> = { m3: 1, L: 1e-3, mL: 1e-6, cm3: 1e-6, ft3: 0.028316846592 };
const R = 8.31446261815324;

const toKelvin = (t: number, unit: string) => (unit === 'C' ? t + 273.15 : unit === 'F' ? ((t - 32) * 5) / 9 + 273.15 : t);
const fromKelvin = (k: number, unit: string) => (unit === 'C' ? k - 273.15 : unit === 'F' ? ((k - 273.15) * 9) / 5 + 32 : k);

export const idealGas: Engine = {
  id: 'chem-ideal-gas',
  formula: [
    {
      title: 'Pressure',
      lines: ['P = n × R × T ÷ V', 'R = 8.31446261815324'],
      where: { P: 'the pressure in kilopascals', V: 'the volume in litres', n: 'the amount of gas in moles', T: 'the temperature in kelvin', R: 'the molar gas constant, in joules for each mole and kelvin' },
      assumes: [
        'The gas is ideal: its molecules take up no room and do not pull on each other.',
        'The gas constant is the exact SI value, 8.31446261815324 J/(mol·K).',
        'Kilopascals times litres give joules, so those units go in as they are; other units, and °C or °F, are converted first.',
      ],
      inputs: { n: 'moles', T: 'temperature', V: 'volume' },
      results: { P: 'pressure' },
      cases: [{ volume: 22.4, moles: 1, temperature: 273.15 }, { volume: 5, moles: 0.35, temperature: 310 }],
      covers: (args) => args.pressure === undefined && args.pressureUnit === 'kPa' && args.volumeUnit === 'L' && args.temperatureUnit === 'K',
    },
    {
      title: 'Volume',
      lines: ['V = n × R × T ÷ P', 'R = 8.31446261815324'],
      where: { V: 'the volume in litres', P: 'the pressure in kilopascals', n: 'the amount of gas in moles', T: 'the temperature in kelvin', R: 'the molar gas constant, in joules for each mole and kelvin' },
      inputs: { n: 'moles', T: 'temperature', P: 'pressure' },
      results: { V: 'volume' },
      cases: [{ pressure: 101.325, moles: 1, temperature: 273.15 }, { pressure: 250, moles: 2.4, temperature: 298.15 }],
      covers: (args) => args.volume === undefined && args.pressureUnit === 'kPa' && args.volumeUnit === 'L' && args.temperatureUnit === 'K',
    },
    {
      title: 'Amount of gas',
      lines: ['n = P × V ÷ (R × T)', 'R = 8.31446261815324'],
      where: { n: 'the amount of gas in moles', P: 'the pressure in kilopascals', V: 'the volume in litres', T: 'the temperature in kelvin', R: 'the molar gas constant, in joules for each mole and kelvin' },
      inputs: { P: 'pressure', V: 'volume', T: 'temperature' },
      results: { n: 'moles' },
      cases: [{ pressure: 100, volume: 10, temperature: 298.15 }, { pressure: 210, volume: 47, temperature: 291 }],
      covers: (args) => args.moles === undefined && args.pressureUnit === 'kPa' && args.volumeUnit === 'L' && args.temperatureUnit === 'K',
    },
    {
      title: 'Temperature',
      lines: ['T = P × V ÷ (n × R)', 'R = 8.31446261815324'],
      where: { T: 'the temperature in kelvin', P: 'the pressure in kilopascals', V: 'the volume in litres', n: 'the amount of gas in moles', R: 'the molar gas constant, in joules for each mole and kelvin' },
      inputs: { P: 'pressure', V: 'volume', n: 'moles' },
      results: { T: 'temperature' },
      cases: [{ pressure: 101.325, volume: 24.5, moles: 1 }, { pressure: 320, volume: 12, moles: 1.6 }],
      covers: (args) => args.temperature === undefined && args.pressureUnit === 'kPa' && args.volumeUnit === 'L' && args.temperatureUnit === 'K',
    },
  ],
  params: {
    pressure: optNum('Pressure P.'),
    pressureUnit: { type: 'enum', values: Object.keys(PRESSURE_PA), default: 'kPa', description: 'Unit of the pressure.', asWritten: true },
    volume: optNum('Volume V.'),
    volumeUnit: { type: 'enum', values: Object.keys(GAS_VOLUME_M3), default: 'L', description: 'Unit of the volume.' },
    moles: optNum('Amount of gas n, in moles.'),
    temperature: optNum('Temperature T.'),
    temperatureUnit: { type: 'enum', values: ['K', 'C', 'F'], default: 'K', description: 'Kelvin, Celsius or Fahrenheit.', valueLabels: { K: 'K (kelvin)', C: '°C', F: '°F' } },
  },
  run({ pressure, pressureUnit, volume, volumeUnit, moles, temperature, temperatureUnit }) {
    const missing = missingOne({ pressure, volume, moles, temperature });
    let P = pressure === undefined ? 0 : pressure * PRESSURE_PA[pressureUnit]!;
    let V = volume === undefined ? 0 : volume * GAS_VOLUME_M3[volumeUnit]!;
    let n = moles ?? 0;
    let T = temperature === undefined ? 0 : toKelvin(temperature, temperatureUnit);
    if (temperature !== undefined) need(T > 0, 'The temperature must be above absolute zero');
    if (missing === 'pressure') P = (n * R * T) / V;
    if (missing === 'volume') V = (n * R * T) / P;
    if (missing === 'moles') n = (P * V) / (R * T);
    if (missing === 'temperature') T = (P * V) / (n * R);
    need(P > 0 && V > 0 && n > 0 && T > 0, 'Pressure, volume, moles and temperature must all be greater than 0');
    const answer: Record<string, string> = {
      pressure: `${clean(P / PRESSURE_PA[pressureUnit]!)} ${pressureUnit}`,
      volume: `${clean(V / GAS_VOLUME_M3[volumeUnit]!)} ${volumeUnit}`,
      moles: `${clean(n)} mol`,
      temperature: `${clean(fromKelvin(T, temperatureUnit))} ${temperatureUnit === 'K' ? 'K' : `°${temperatureUnit}`}`,
    };
    return out({
      [missing]: answer[missing],
      formula: 'PV = nRT, R = 8.31446261815324 J/(mol·K)',
      ...answer,
      si: `P ${clean(P)} Pa, V ${clean(V)} m³, T ${clean(T)} K`,
    });
  },
};

export const halfLife: Engine = {
  id: 'chem-half-life',
  formula: [
    {
      title: 'Amount left',
      lines: ['N = N₀ × 0.5^(t ÷ T)', 'percent = N ÷ N₀ × 100', 'λ = ln(2) ÷ T'],
      where: { N: 'the amount left', percent: 'the amount left as a percentage of the starting amount', λ: 'the decay constant: the rate of decay for each unit of time', 'N₀': 'the starting amount', t: 'the time that has passed', T: 'the half-life, in the same unit as the time' },
      assumes: ['Half of what is left decays in every half-life, however much there is.', 'Here ln is the natural logarithm.'],
      inputs: { 'N₀': 'initial', t: 'time', T: 'halfLife' },
      results: { N: 'remaining', percent: 'percentRemaining', λ: 'decayConstant' },
      cases: [{ initial: 100, time: 11460, halfLife: 5730 }, { initial: 2.5, time: 30, halfLife: 8.02 }],
      covers: (args) => args.remaining === undefined,
    },
    {
      title: 'Starting amount',
      lines: ['N₀ = N × 2^(t ÷ T)'],
      where: { 'N₀': 'the starting amount', N: 'the amount left', t: 'the time that has passed', T: 'the half-life, in the same unit as the time' },
      inputs: { N: 'remaining', t: 'time', T: 'halfLife' },
      results: { 'N₀': 'initial' },
      cases: [{ remaining: 25, time: 11460, halfLife: 5730 }, { remaining: 0.4, time: 30, halfLife: 8.02 }],
      covers: (args) => args.initial === undefined,
    },
    {
      title: 'Time that has passed',
      lines: ['t = T × ln(N₀ ÷ N) ÷ ln(2)'],
      where: { t: 'the time that has passed', N: 'the amount left', 'N₀': 'the starting amount', T: 'the half-life, in the same unit as the time' },
      inputs: { 'N₀': 'initial', N: 'remaining', T: 'halfLife' },
      results: { t: 'time' },
      cases: [{ initial: 100, remaining: 25, halfLife: 5730 }, { initial: 80, remaining: 13.5, halfLife: 8.02 }],
      covers: (args) => args.time === undefined,
    },
    {
      title: 'Half-life',
      lines: ['T = t × ln(2) ÷ ln(N₀ ÷ N)'],
      where: { T: 'the half-life, in the same unit as the time', N: 'the amount left', 'N₀': 'the starting amount', t: 'the time that has passed' },
      inputs: { 'N₀': 'initial', N: 'remaining', t: 'time' },
      results: { T: 'halfLife' },
      cases: [{ initial: 100, remaining: 25, time: 10 }, { initial: 80, remaining: 13.5, time: 42 }],
      covers: (args) => args.halfLife === undefined,
    },
  ],
  params: {
    initial: optNum('Starting amount N₀ (any unit: grams, atoms, becquerels, percent).'),
    remaining: optNum('Amount left N(t), in the same unit.'),
    time: optNum('Time elapsed t.'),
    halfLife: optNum('Half-life T½, in the same time unit as t.'),
  },
  run({ initial, remaining, time, halfLife: T }) {
    const missing = missingOne({ initial, remaining, time, halfLife: T });
    let N0 = initial!, N = remaining!, t = time!, h = T!;
    if (missing === 'initial') N0 = N * 2 ** (t / h);
    if (missing === 'remaining') N = N0 * 2 ** (-t / h);
    if (missing === 'time' || missing === 'halfLife') {
      need(N0 > 0 && N > 0, 'The amounts must be greater than 0');
      need(N < N0, 'For decay the remaining amount must be less than the starting amount');
      if (missing === 'time') t = h * Math.log2(N0 / N);
      else h = t / Math.log2(N0 / N);
    }
    need(N0 > 0 && h > 0 && t >= 0, 'Amounts and the half-life must be greater than 0, and the time 0 or more');
    if (missing === 'remaining' && N === 0) {
      // So many half-lives that what is left is below the smallest double (1e-308): give its power of ten.
      const tenth = (log10: number) => {
        let exponent = Math.floor(log10);
        let mantissa = Number((10 ** (log10 - exponent)).toPrecision(12));
        if (mantissa >= 10) { mantissa /= 10; exponent++; }
        return `${mantissa} × 10^${exponent}`;
      };
      const halves = t / h;
      return out({
        remaining: `about ${tenth(Math.log10(N0) - halves * Math.log10(2))}`,
        formula: 'N(t) = N₀ × (1/2)^(t / T½)',
        initial: clean(N0), time: clean(t), halfLife: clean(h),
        halfLives: clean(halves),
        percentRemaining: `about ${tenth(2 - halves * Math.log10(2))}%`,
        decayConstant: clean(Math.LN2 / h),
        meanLifetime: clean(h / Math.LN2),
      });
    }
    need(N > 0, 'Amounts and the half-life must be greater than 0, and the time 0 or more');
    return out({
      [missing]: clean({ initial: N0, remaining: N, time: t, halfLife: h }[missing]!),
      formula: 'N(t) = N₀ × (1/2)^(t / T½)',
      initial: clean(N0), remaining: clean(N), time: clean(t), halfLife: clean(h),
      halfLives: clean(t / h),
      percentRemaining: `${clean((N / N0) * 100)}%`,
      decayConstant: clean(Math.LN2 / h),
      meanLifetime: clean(h / Math.LN2),
    });
  },
};

const MASS_KG: Record<string, number> = { kg: 1, g: 1e-3, mg: 1e-6, t: 1000, lb: 0.45359237, oz: 0.028349523125 };
const VOLUME_M3: Record<string, number> = { m3: 1, L: 1e-3, mL: 1e-6, cm3: 1e-6, ft3: 0.028316846592, in3: 0.000016387064, 'gal (US)': 0.003785411784, 'gal (UK)': 0.00454609 };
const DENSITY_KGM3: Record<string, number> = { 'kg/m3': 1, 'g/cm3': 1000, 'g/mL': 1000, 'kg/L': 1000, 'g/L': 1, 'lb/ft3': 0.45359237 / 0.028316846592, 'lb/in3': 0.45359237 / 0.000016387064, 'lb/gal (US)': 0.45359237 / 0.003785411784 };

export const density: Engine = {
  id: 'phys-density',
  formula: [
    {
      title: 'Density',
      lines: ['ρ = m ÷ V'],
      where: { ρ: 'the density', m: 'the mass', V: 'the volume' },
      assumes: ['The units go together: grams and cubic centimetres give grams per cubic centimetre.', 'Units that do not go together are converted first.'],
      inputs: { m: 'mass', V: 'volume' },
      results: { ρ: 'density' },
      cases: [{ mass: 270, volume: 100 }, { mass: 19.3, volume: 2.5 }],
      covers: (args) => args.density === undefined && args.massUnit === 'g' && args.volumeUnit === 'cm3' && args.densityUnit === 'g/cm3',
    },
    {
      title: 'Mass',
      lines: ['m = ρ × V'],
      where: { m: 'the mass', ρ: 'the density', V: 'the volume' },
      inputs: { ρ: 'density', V: 'volume' },
      results: { m: 'mass' },
      cases: [{ density: 2.7, volume: 100 }, { density: 0.92, volume: 350 }],
      covers: (args) => args.mass === undefined && args.massUnit === 'g' && args.volumeUnit === 'cm3' && args.densityUnit === 'g/cm3',
    },
    {
      title: 'Volume',
      lines: ['V = m ÷ ρ'],
      where: { V: 'the volume', m: 'the mass', ρ: 'the density' },
      inputs: { m: 'mass', ρ: 'density' },
      results: { V: 'volume' },
      cases: [{ mass: 270, density: 2.7 }, { mass: 1000, density: 7.85 }],
      covers: (args) => args.volume === undefined && args.massUnit === 'g' && args.volumeUnit === 'cm3' && args.densityUnit === 'g/cm3',
    },
  ],
  params: {
    mass: optNum('Mass.'),
    massUnit: { type: 'enum', values: Object.keys(MASS_KG), default: 'g', description: 'Unit of the mass.' },
    volume: optNum('Volume.'),
    volumeUnit: { type: 'enum', values: Object.keys(VOLUME_M3), default: 'cm3', description: 'Unit of the volume.' },
    density: optNum('Density.'),
    densityUnit: { type: 'enum', values: Object.keys(DENSITY_KGM3), default: 'g/cm3', description: 'Unit of the density.' },
  },
  run({ mass, massUnit, volume, volumeUnit, density: d, densityUnit }) {
    const missing = missingOne({ mass, volume, density: d });
    let m = (mass ?? 0) * MASS_KG[massUnit]!, V = (volume ?? 0) * VOLUME_M3[volumeUnit]!, rho = (d ?? 0) * DENSITY_KGM3[densityUnit]!;
    if (missing === 'mass') m = rho * V;
    if (missing === 'volume') V = m / rho;
    if (missing === 'density') rho = m / V;
    need(m > 0 && V > 0 && rho > 0, 'Mass, volume and density must be greater than 0');
    const answer = {
      mass: `${clean(m / MASS_KG[massUnit]!)} ${massUnit}`,
      volume: `${clean(V / VOLUME_M3[volumeUnit]!)} ${volumeUnit}`,
      density: `${clean(rho / DENSITY_KGM3[densityUnit]!)} ${densityUnit}`,
    };
    return out({
      [missing]: answer[missing as keyof typeof answer],
      formula: 'density = mass / volume',
      ...answer,
      densityKgM3: clean(rho),
      densityGCm3: clean(rho / 1000),
      densityLbFt3: clean(rho / DENSITY_KGM3['lb/ft3']!),
      floatsInWater: rho < 999.97 ? 'yes (less dense than water at 4 °C)' : 'no',
    });
  },
};
