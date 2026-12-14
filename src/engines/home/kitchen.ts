// Kitchen numbers: oven temperatures and gas marks, swapping baking tins, roasting times,
// baker's percentages, pizza dough and coffee brew ratios.
import { ToolError, type Engine, type ToolResult, parseDecimal } from '../../registry.ts';
import { finite, need, num, optNum, out, positive, roundTo } from '../calc/util.ts';
import { readAmount } from '../money/fixed.ts';

// ----- oven temperature and gas marks -----

// British gas marks: mark 1 is 275 °F and each mark above adds 25 °F; 1/2 is 250 °F and 1/4 is 225 °F.
const GAS_MARKS: [string, number][] = [['1/4', 225], ['1/2', 250], ...Array.from({ length: 10 }, (_, i) => [String(i + 1), 275 + 25 * i] as [string, number])];

function describe(c: number): string {
  if (c < 135) return 'very cool';
  if (c < 165) return 'cool';
  if (c < 185) return 'moderate';
  if (c < 205) return 'moderately hot';
  if (c < 225) return 'hot';
  return 'very hot';
}

export const ovenTemperature: Engine = {
  id: 'home-oven-temperature',
  params: {
    value: { type: 'string', required: true, description: 'The temperature or gas mark you have, such as 180, 350 or 1/2.' },
    from: { type: 'enum', values: ['C', 'F', 'gas-mark', 'fan-C'], default: 'C', description: 'What "value" is: conventional °C, °F, a gas mark, or °C for a fan (convection) oven.' },
  },
  run({ value, from }) {
    const text = String(value).trim();
    let f: number;
    if (from === 'gas-mark') {
      const mark = GAS_MARKS.find(([name]) => name === text.replace(/^¼$/, '1/4').replace(/^½$/, '1/2').replace(/^0?\.25$/, '1/4').replace(/^0?\.5$/, '1/2'));
      if (!mark) throw new ToolError('Gas marks run 1/4, 1/2 and 1 to 10');
      f = mark[1];
    } else {
      const n = parseDecimal(text) ?? NaN;
      need(Number.isFinite(n), `"${text.slice(0, 20)}" is not a temperature; write a number such as 180`);
      f = from === 'F' ? n : from === 'C' ? (n * 9) / 5 + 32 : ((n + 20) * 9) / 5 + 32;
    }
    const c = ((f - 32) * 5) / 9;
    need(c >= 50 && c <= 300, 'That is outside an oven\'s range (about 50 to 300 °C)');
    const nearest = GAS_MARKS.reduce((best, mark) => (Math.abs(mark[1] - f) < Math.abs(best[1] - f) ? mark : best));
    const offChart = f < 225 - 12.5 || f > 500 + 12.5;
    return out({
      celsius: roundTo(c, 0), fahrenheit: roundTo(f, 0), fanCelsius: roundTo(c - 20, 0),
      gasMark: offChart ? 'off the gas-mark scale' : nearest[0], description: describe(c),
      note: 'A fan (convection) oven runs about 20 °C hotter, so recipes for one set it 20 °C lower. Gas marks 1 to 10 are 250 + 25n °F (275 to 500 °F); 1/2 is 250 °F and 1/4 is 225 °F. Recipes round °C to the nearest 10.',
    });
  },
};

// ----- baking tin sizes -----

function panArea(shape: string, a: number | undefined, b: number | undefined, which: 'from' | 'to'): number {
  const whose = which === 'from' ? 'The recipe\'s' : 'Your';
  need(a !== undefined, `Give ${whose.toLowerCase()} tin's size`);
  positive(`${which}Size`, a);
  if (shape === 'round') return Math.PI * (a / 2) ** 2;
  if (shape === 'square') return a * a;
  need(b !== undefined, `${whose} rectangular tin needs both sides: "${which}Size" and "${which}Size2"`);
  positive(`${which}Size2`, b);
  return a * b;
}

const shapeParam = (whose: string) => ({ type: 'enum' as const, values: ['round', 'square', 'rectangle'], default: 'round', description: `Shape of ${whose} tin.` });

export const bakingPan: Engine = {
  id: 'home-baking-pan',
  params: {
    fromShape: shapeParam('the recipe\'s'),
    fromSize: num('The recipe tin\'s diameter (round) or side (square or rectangle).'),
    fromSize2: optNum('The recipe tin\'s other side, for a rectangle.'),
    toShape: shapeParam('your'),
    toSize: optNum('Your tin\'s diameter or side; leave out to get the size that holds the same.'),
    toSize2: optNum('Your tin\'s other side, for a rectangle.'),
    unit: { type: 'enum', values: ['in', 'cm'], default: 'in', description: 'Unit of the sizes.' },
  },
  run({ fromShape, fromSize, fromSize2, toShape, toSize, toSize2, unit }) {
    const from = panArea(fromShape, fromSize, fromSize2, 'from');
    const sq = unit === 'in' ? 'in²' : 'cm²';
    if (toSize === undefined) {
      return out({
        recipeArea: `${roundTo(from, 2)} ${sq}`,
        sameRound: `${roundTo(2 * Math.sqrt(from / Math.PI), 2)} ${unit} across`,
        sameSquare: `${roundTo(Math.sqrt(from), 2)} ${unit} a side`,
        note: 'Tins of the same area and depth bake the same amount in about the same time. Give "toSize" to scale the recipe to your tin.',
      });
    }
    const to = panArea(toShape, toSize, toSize2, 'to');
    const factor = to / from;
    return out({
      recipeArea: `${roundTo(from, 2)} ${sq}`, yourArea: `${roundTo(to, 2)} ${sq}`, scaleRecipeBy: roundTo(factor, 3),
      note: factor > 1.05 || factor < 0.95
        ? `Multiply every ingredient by ${roundTo(factor, 2)} to fill your tin to the same depth. Keep the oven temperature; check for doneness early, as time changes with depth more than area.`
        : 'The tins hold about the same: use the recipe as it is.',
    });
  },
};

// ----- roasting times -----

// USDA FSIS roasting chart for a whole turkey at 325 °F (163 °C): [up to lb, unstuffed hours, stuffed hours].
const TURKEY: [number, [number, number], [number, number]][] = [
  [12, [2.75, 3], [3, 3.5]], [14, [3, 3.75], [3.5, 4]], [18, [3.75, 4.25], [4, 4.25]],
  [20, [4.25, 4.5], [4.25, 4.75]], [24, [4.5, 5], [4.75, 5.25]],
];

// Kitchen rules of thumb at 180 °C (350 °F): minutes per kg and minutes extra.
const ROASTS: Record<string, Record<string, [number, number]>> = {
  chicken: { done: [44, 20] },
  beef: { rare: [33, 15], medium: [44, 20], 'well-done': [55, 25] },
  lamb: { rare: [33, 15], medium: [44, 20], 'well-done': [55, 25] },
  pork: { done: [55, 25] },
};

const SAFE: Record<string, string> = {
  turkey: '74 °C (165 °F) in the thickest part of the thigh and in any stuffing',
  chicken: '74 °C (165 °F) in the thickest part of the thigh',
  beef: '63 °C (145 °F), then rest 3 minutes (rare beef is a matter of taste below this)',
  lamb: '63 °C (145 °F), then rest 3 minutes',
  pork: '63 °C (145 °F), then rest 3 minutes',
};

/** Minutes as "1 h 05 min", rounded to the minute first so 119.6 is "2 h 00 min", not "1 h 60 min". */
const hm = (minutes: number) => {
  const whole = Math.round(finite(minutes));
  return `${Math.floor(whole / 60)} h ${String(whole % 60).padStart(2, '0')} min`;
};

export const roastTime: Engine = {
  id: 'home-roast-time',
  params: {
    meat: { type: 'enum', values: ['turkey', 'chicken', 'beef', 'lamb', 'pork'], default: 'turkey', description: 'What you are roasting (whole bird or a joint on the bone or off).' },
    weight: num('Weight, ready for the oven (stuffing included).'),
    unit: { type: 'enum', values: ['kg', 'lb'], default: 'kg', description: 'Unit of the weight.' },
    doneness: { type: 'enum', values: ['medium', 'rare', 'well-done'], default: 'medium', description: 'For beef and lamb.' },
    stuffed: { type: 'boolean', default: false, description: 'For turkey: stuffed in the cavity.' },
  },
  run({ meat, weight, unit, doneness, stuffed }) {
    positive('weight', weight);
    const kg = unit === 'kg' ? weight : weight * 0.45359237;
    const lb = kg / 0.45359237;
    const safe = SAFE[meat]!;
    if (meat === 'turkey') {
      need(lb >= 8 - 1e-9 && lb <= 24 + 1e-9, 'The USDA chart covers whole turkeys of 8 to 24 lb (3.6 to 10.9 kg)');
      const row = TURKEY.find(([upTo]) => lb <= upTo + 1e-9)!;
      const [lo, hi] = stuffed ? row[2] : row[1];
      return out({
        time: `${hm(lo * 60)} to ${hm(hi * 60)}`, minutesFrom: lo * 60, minutesTo: hi * 60,
        oven: '163 °C (325 °F), 145 °C fan', weightLb: roundTo(lb, 2), safeTemperature: safe,
        rest: '20 minutes before carving',
        note: 'From the USDA Food Safety and Inspection Service roasting chart for a thawed whole turkey. Times are a guide; a meat thermometer decides.',
      });
    }
    const table = ROASTS[meat]!;
    const key = meat === 'beef' || meat === 'lamb' ? doneness : 'done';
    const [perKg, extra] = table[key]!;
    const minutes = perKg * kg + extra;
    return out({
      time: hm(minutes), minutes: Math.round(minutes),
      oven: '180 °C (350 °F), 160 °C fan', safeTemperature: safe,
      rest: meat === 'chicken' ? '10 to 15 minutes before carving' : '15 to 20 minutes before carving',
      note: `A rule of thumb: ${perKg} minutes per kg plus ${extra} minutes. Joints differ in shape and start temperature, so check with a meat thermometer; minimum safe temperatures are the USDA's.`,
    });
  },
};

// ----- baker's percentages -----

interface Line { name: string; amount: number; percent: boolean; note?: string }

function readIngredients(text: string): Line[] {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  need(lines.length > 0, 'List the ingredients, one per line, such as "flour 500" or "water 70%"');
  return lines.map((line, i) => {
    // The amount is the last number on the line, read whole: "salt 2,5%" is 2.5 % of salt, never "salt 2" at 5 %.
    const m = /^(.*?)(?:[\s:=]+|,\s*)([\d.,]*\d)\s*(%|g|grams?)?$/i.exec(line);
    need(m && m[1]!.trim() !== '', `Could not read "${line.slice(0, 40)}"; write a name and an amount, such as "water 350" or "salt 2%"`);
    const { value, note } = readAmount(m[2]!, `Line ${i + 1} ("${line.slice(0, 40)}")`);
    return { name: m[1]!.trim(), amount: value, percent: m[3] === '%', ...(note ? { note } : {}) };
  });
}

export const bakersPercentage: Engine = {
  id: 'home-bakers-percentage',
  params: {
    ingredients: { type: 'text', required: true, description: 'One ingredient per line with grams ("water 350") or a baker\'s percentage ("water 70%"); the amount is the last number on the line, and a decimal comma (2,5%) or a comma between thousands (1,000) is read. Lines naming flour are the flour; a line naming starter or levain is split into flour and water.' },
    flourWeight: optNum('Total flour in grams, when the lines are percentages.'),
    doughWeight: optNum('Or the total dough weight wanted in grams, when the lines are percentages.'),
    starterHydration: num('Water in the starter as a percentage of its flour (100 for equal parts).', 100),
  },
  run({ ingredients, flourWeight, doughWeight, starterHydration }) {
    const lines = readIngredients(ingredients);
    const isFlour = (name: string) => /flour|farina|mehl/i.test(name);
    const isWater = (name: string) => /water|milk/i.test(name);
    const isStarter = (name: string) => /starter|levain|sourdough|poolish|biga/i.test(name);
    need(starterHydration > 0 && starterHydration <= 1000, '"starterHydration" must be above 0 and at most 1000');
    need(lines.some((l) => isFlour(l.name)), 'Name at least one line as flour, such as "bread flour 500"');
    const kinds = new Set(lines.map((l) => l.percent));
    need(kinds.size === 1, 'Write every line in grams or every line as a percentage, not a mix');
    let grams: number[];
    if (lines[0]!.percent) {
      const flourPct = lines.filter((l) => isFlour(l.name)).reduce((a, l) => a + l.amount, 0);
      need(Math.abs(flourPct - 100) < 1e-9, `The flour lines must add up to 100% (they add up to ${roundTo(flourPct, 2)}%)`);
      need((flourWeight === undefined) !== (doughWeight === undefined), 'With percentages, give either "flourWeight" or "doughWeight"');
      const totalPct = lines.reduce((a, l) => a + l.amount, 0);
      const flour = flourWeight ?? (doughWeight! * 100) / totalPct;
      positive(flourWeight !== undefined ? 'flourWeight' : 'doughWeight', flourWeight ?? doughWeight!);
      grams = lines.map((l) => (flour * l.amount) / 100);
    } else {
      need(flourWeight === undefined && doughWeight === undefined, '"flourWeight" and "doughWeight" are only for percentage lines');
      grams = lines.map((l) => l.amount);
    }
    const flour = lines.reduce((a, l, i) => a + (isFlour(l.name) ? grams[i]! : 0), 0);
    positive('flour', flour);
    const water = lines.reduce((a, l, i) => a + (isWater(l.name) ? grams[i]! : 0), 0);
    const starter = lines.reduce((a, l, i) => a + (isStarter(l.name) ? grams[i]! : 0), 0);
    const starterFlour = starter / (1 + starterHydration / 100);
    const starterWater = starter - starterFlour;
    const table = lines.map((l, i) => ({ name: l.name, grams: roundTo(grams[i]!, 1), percent: roundTo((grams[i]! / flour) * 100, 2) }));
    const total = grams.reduce((a, b) => a + b, 0);
    const hydration = roundTo((water / flour) * 100, 2);
    const overall = roundTo(((water + starterWater) / (flour + starterFlour)) * 100, 2);
    const text = [
      ...table.map((t) => `${t.name}: ${t.grams} g (${t.percent}%)`),
      `flour: ${roundTo(flour, 1)} g; dough: ${roundTo(total, 1)} g`,
      `hydration: ${hydration}%${starter > 0 ? `; with the starter's flour and water: ${overall}%` : ''}`,
    ];
    const notes = lines.flatMap((l) => (l.note ? [l.note] : []));
    return { text: [...text, ...notes].join('\n'), data: { ingredients: table, flour: roundTo(flour, 1), dough: roundTo(total, 1), hydration, overallHydration: overall, ...(notes.length ? { notes } : {}) } };
  },
};

// ----- pizza dough -----

/** out(), with the named numbers written with their unit in the text; the data keeps plain numbers. */
function withUnits(record: Record<string, unknown>, units: Record<string, (v: number) => string>): ToolResult {
  const result = out(record);
  const shown = Object.fromEntries(Object.entries(record).map(([key, value]) => [key, typeof value === 'number' && units[key] ? units[key](value) : value]));
  return { ...result, text: out(shown).text };
}

// Yeast swaps by weight, taking instant dry yeast as 1.
const YEAST: Record<string, number> = { instant: 1, 'active-dry': 1.25, fresh: 3 };

export const pizzaDough: Engine = {
  id: 'home-pizza-dough',
  params: {
    pizzas: num('Number of dough balls.', 4),
    ballWeight: num('Weight of each ball in grams: about 250 for a 30 cm (12 in) Neapolitan pizza.', 250),
    hydration: num('Water as a percentage of the flour: 58 to 65 for Neapolitan, up to 70 or more for pan pizza.', 65),
    saltPercent: num('Salt as a percentage of the flour.', 2.5),
    yeastPercent: num('Instant yeast as a percentage of the flour: about 0.4 for a same-day dough, 0.1 for 24 hours in the fridge.', 0.4),
    yeastType: { type: 'enum', values: Object.keys(YEAST), default: 'instant', description: 'Yeast you have: active dry takes 1.25 times the instant weight, fresh 3 times.' },
    oilPercent: num('Olive oil as a percentage of the flour (0 for Neapolitan).', 0),
    sugarPercent: num('Sugar as a percentage of the flour.', 0),
  },
  run({ pizzas, ballWeight, hydration, saltPercent, yeastPercent, yeastType, oilPercent, sugarPercent }) {
    need(Number.isInteger(pizzas) && pizzas >= 1 && pizzas <= 1000, '"pizzas" must be a whole number from 1 to 1000');
    positive('ballWeight', ballWeight);
    need(hydration >= 40 && hydration <= 100, '"hydration" must be from 40 to 100');
    for (const [name, v] of Object.entries({ saltPercent, yeastPercent, oilPercent, sugarPercent })) need(v >= 0 && v <= 20, `"${name}" must be from 0 to 20`);
    const yeastActual = yeastPercent * YEAST[yeastType]!;
    const total = pizzas * ballWeight;
    const flour = (total * 100) / (100 + hydration + saltPercent + yeastActual + oilPercent + sugarPercent);
    const g = (pct: number) => roundTo((flour * pct) / 100, 1);
    const grams = (v: number) => `${v} g`;
    const result = withUnits({
      flour: roundTo(flour, 1), water: g(hydration), salt: g(saltPercent), yeast: g(yeastActual),
      oil: oilPercent > 0 ? g(oilPercent) : undefined, sugar: sugarPercent > 0 ? g(sugarPercent) : undefined,
      totalDough: total,
      note: `Baker's percentages of the flour; ${yeastType === 'instant' ? 'instant yeast' : `${yeastType} yeast (${YEAST[yeastType]} × the instant weight)`}. Warm rooms and long rises need less yeast.`,
    }, { flour: grams, water: grams, salt: grams, yeast: grams, oil: grams, sugar: grams, totalDough: grams });
    // The data keeps its "unit" field; the text writes the unit on every line instead.
    return { ...result, data: { ...result.data as Record<string, unknown>, unit: 'g' } };
  },
};

// ----- coffee ratio -----

// Grams of water for each gram of coffee; for espresso, grams of drink out.
const BREW: Record<string, number> = {
  'pour-over': 16, drip: 17, 'french-press': 15, aeropress: 14, chemex: 16, moka: 8, espresso: 2, 'cold-brew': 8, turkish: 10,
};

export const coffeeRatio: Engine = {
  id: 'home-coffee-ratio',
  params: {
    method: { type: 'enum', values: Object.keys(BREW), default: 'pour-over', description: 'Brew method, for its usual ratio: pour-over 1:16, drip 1:17, french-press 1:15, aeropress 1:14, chemex 1:16, moka 1:8, espresso 1:2 (drink out), cold-brew 1:8 (a concentrate), turkish 1:10.' },
    coffee: optNum('Coffee in grams; give this or "water".'),
    water: optNum('Water in grams (the same as millilitres); give this or "coffee".'),
    ratio: optNum('Your own ratio: grams of water per gram of coffee, instead of the method\'s.'),
  },
  run({ method, coffee, water, ratio }) {
    need((coffee === undefined) !== (water === undefined), 'Give either "coffee" or "water"');
    const r = ratio ?? BREW[method]!;
    need(r >= 1 && r <= 30, '"ratio" must be from 1 to 30');
    const beans = coffee ?? water! / r;
    const liquid = water ?? coffee! * r;
    positive(coffee !== undefined ? 'coffee' : 'water', coffee ?? water!);
    const espresso = method === 'espresso' && ratio === undefined;
    // Grounds hold back about twice their weight in water, so at 1:2 or stronger nothing is left to
    // drink by that rule; such ratios are espresso-style, where the water figure is the drink itself.
    const strong = !espresso && r <= 2;
    return withUnits({
      coffee: roundTo(beans, 1), water: roundTo(liquid, 0), ratio: `1:${r}`,
      tablespoons: roundTo(beans / 5, 1), cups: espresso || strong ? undefined : roundTo((liquid * (1 - 2 / r)) / 240, 1),
      note: strong
        ? `At 1:${r} the grounds hold back about as much water as is poured, so no cups are given; ratios this strong are espresso-style, where the water figure is usually the weight of drink in the cup.`
        : espresso
        ? 'For espresso the water figure is the weight of drink in the cup (a 1:2 "normale"), not the water through the machine.'
        : 'Coffee holds back about twice its weight in water, so you pour a little more than you drink; cups are 240 mL. A level tablespoon of whole beans weighs about 5 g.',
    }, { coffee: (v) => `${v} g`, water: (v) => `${v} g (${v} mL)` });
  },
};
