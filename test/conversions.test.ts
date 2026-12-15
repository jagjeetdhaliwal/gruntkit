// What a converter's page says about a conversion (the rule, the table of common values, the units of a kind) is
// held here to the converter itself. The rule is worked out by the engine from its own table of units
// (Engine.conversion in src/engines/convert/units.ts); these tests evaluate each rule exactly as a page writes it
// and compare it with the tool's answer for the same input, so a rule that drifted from the table would fail.
// The figures of a table are the tool's answers, run when the page is built (scripts/prerender.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aliases } from '../src/aliases.ts';
import { ROUNDED_FIGURES, UNIT_CATEGORIES } from '../src/engines/convert/units.ts';
import { runTool, type Conversion, type Tool, type UnitRelation } from '../src/registry.ts';
import { tools } from '../src/tools.ts';
import { carriedConversion, conversionHtml, kindRows, ruleFormula, ruleSentence, type ConversionFacts } from '../web/src/views.ts';
import { evaluate } from './formula-eval.ts';

const tool = (id: string): Tool => tools.find((each) => each.id === id)!;
const general = tool('unit-converter');
const plain = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/** A rule's steps carried out as written, one after the other. */
const follow = (rule: UnitRelation, value: number): number => rule.steps.reduce((now, step) => {
  const by = evaluate(step.by) as number;
  return step.op === '×' ? now * by : step.op === '÷' ? now / by : step.op === '+' ? now + by : now - by;
}, value);

/** The tool's own answer, to the 12 digits it works to by default. */
async function answer(from: string, to: string, value: number, category: string): Promise<number> {
  const { data } = await runTool(general, { value, from, to, category });
  return (data as { resultNumber: number }).resultNumber;
}

/** Near enough: a factor rounded to ROUNDED_FIGURES significant figures is out by at most 5 in the next; an exact rule only by the tool's own 12 digits. */
const near = (got: number, want: number, exact: boolean, scale: number): boolean => Math.abs(got - want) <= (exact ? 2e-11 : 5.1 * 10 ** -ROUNDED_FIGURES) * Math.max(Math.abs(want), scale);

const unitsOf = (category: string) => general.engine.conversion!({ category });
/** Every unit of a kind, as the engine words it: from the list of units, or for temperature from its rules. */
const wordsOf = (category: string) => {
  const facts = unitsOf(category)!;
  return facts.units ? facts.units.rows.map((row) => row.unit) : [...new Map(facts.rules!.map((rule) => [rule.from.symbol, rule.from])).values()];
};

test('every rule between two units, carried out as written, gives the converter’s own answer', async () => {
  let rules = 0;
  let rounded = 0;
  for (const category of UNIT_CATEGORIES) {
    const units = wordsOf(category);
    const values = category === 'temperature' ? [300, 451.5, 1000] : [1, 2.5, 37, 1200];
    for (const from of units) {
      for (const to of units) {
        if (from === to) continue;
        const rule = general.engine.conversion!({ from: from.symbol, to: to.symbol, category })!.pair!;
        assert.equal(rule.from.symbol, from.symbol);
        assert.equal(rule.to.symbol, to.symbol);
        rules += 1;
        if (!rule.exact) rounded += 1;
        for (const value of values) {
          const want = await answer(from.symbol, to.symbol, value, category);
          const got = follow(rule, value);
          // Where a rule adds or subtracts, the size of what is added is the scale an error is measured against.
          const scale = Math.max(...rule.steps.filter((step) => step.op === '+' || step.op === '−').map((step) => Math.abs(evaluate(step.by) as number)), 0);
          assert.ok(near(got, want, rule.exact, scale), `${value} ${from.symbol} to ${to.symbol}: the page's rule (${rule.steps.map((step) => `${step.op} ${step.by}`).join(', ')}) gives ${got}, the converter ${want}`);
        }
      }
    }
  }
  assert.ok(rules > 1000, `${rules} rules checked`);
  // Most factors between unrelated units cannot be written exactly; the claim "exact" is the one that matters.
  assert.ok(rounded > 100 && rounded < rules);
});

test('a rule says it is exact only when it is, and rounds to the figures the page names', () => {
  const pair = (from: string, to: string) => general.engine.conversion!({ from, to })!.pair!;
  const steps = (from: string, to: string) => pair(from, to).steps.map((step) => `${step.op} ${step.by}`).join(', ');
  assert.equal(steps('in', 'cm'), '× 2.54');
  assert.equal(steps('cm', 'in'), '÷ 2.54');
  assert.equal(steps('mm', 'in'), '÷ 25.4');
  assert.equal(steps('in', 'ft'), '÷ 12');
  assert.equal(steps('m', 'km'), '÷ 1000');
  assert.equal(steps('lb', 'kg'), '× 0.45359237');
  assert.equal(steps('kg', 'lb'), '× 2.20462');
  assert.equal(steps('km/h', 'm/s'), '÷ 3.6');
  assert.equal(steps('deg', 'rad'), '× π/180');
  assert.equal(steps('rad', 'deg'), '× 180/π');
  assert.equal(steps('C', 'F'), '× 9/5, + 32');
  assert.equal(steps('F', 'C'), '− 32, × 5/9');
  assert.equal(steps('C', 'K'), '+ 273.15');
  assert.equal(steps('K', 'F'), '× 9/5, − 459.67');
  assert.equal(pair('in', 'cm').exact, true);
  assert.equal(pair('kg', 'lb').exact, false);
  assert.equal(pair('F', 'C').exact, true);
  // A rounded factor has exactly the figures the page says it has.
  for (const [from, to] of [['kg', 'lb'], ['oz', 'g'], ['L', 'gal'], ['ac', 'ha'], ['psi', 'bar']] as const) {
    const [step] = pair(from, to).steps;
    assert.equal(step!.by.replace(/^0\.0*/, '').replace('.', '').length, ROUNDED_FIGURES, `${from} to ${to}: ${step!.by}`);
  }
  assert.equal(general.engine.conversion!({})?.pair, undefined);
  assert.equal(general.engine.conversion!({ from: 'kg', to: 'm' }), undefined);
  assert.equal(general.engine.conversion!({ from: 'kg', to: 'nonsense' }), undefined);
});

test('the formula a temperature page writes, evaluated as written, gives the converter’s own answer', async () => {
  const rules = unitsOf('temperature')!.rules!;
  assert.equal(rules.length, 12);
  for (const rule of rules) {
    const formula = ruleFormula(rule);
    const [left, right] = formula.split(' = ');
    assert.equal(left, rule.to.sign);
    for (const value of [300, 451.5, 1000]) {
      const got = evaluate(right!, { [rule.from.sign]: value }) as number;
      const want = await answer(rule.from.symbol, rule.to.symbol, value, 'temperature');
      assert.ok(near(got, want, true, 500), `${formula} at ${value}: ${got}, the converter says ${want}`);
    }
  }
  const formula = (from: string, to: string) => ruleFormula(rules.find((rule) => rule.from.symbol === from && rule.to.symbol === to)!);
  assert.equal(formula('C', 'F'), '°F = °C × 9/5 + 32');
  assert.equal(formula('F', 'C'), '°C = (°F − 32) × 5/9');
  assert.equal(formula('C', 'K'), 'K = °C + 273.15');
  assert.equal(formula('F', 'K'), 'K = (°F + 459.67) × 5/9');
  assert.equal(formula('K', 'R'), '°R = K × 9/5');
});

test('the converter takes every name a page gives a unit: its plural, and its sign in a formula', async () => {
  let checked = 0;
  for (const category of UNIT_CATEGORIES) {
    for (const unit of wordsOf(category)) {
      for (const written of [unit.plural, unit.sign, unit.name]) {
        const { data } = await runTool(general, { value: 300, from: written, to: unit.symbol, category });
        assert.equal((data as { from: string }).from, unit.symbol, `"${written}" is read as ${unit.symbol}`);
        assert.equal((data as { result: string }).result, '300');
        checked += 1;
      }
      assert.doesNotMatch(unit.plural, /(?:ch|sh|x|foot)s$/, unit.plural);
    }
  }
  assert.ok(checked > 300);
  const plural = (symbol: string, category: string) => wordsOf(category).find((unit) => unit.symbol === symbol)!.plural;
  assert.equal(plural('in', 'length'), 'inches');
  assert.equal(plural('ft', 'length'), 'feet');
  assert.equal(plural('C', 'temperature'), 'degrees Celsius');
  assert.equal(plural('km/h', 'speed'), 'kilometres per hour');
});

/** A page's conversion as scripts/prerender.ts makes it: the engine's plan, with every run made by the tool itself. */
async function factsFor(target: Tool, preset: Record<string, unknown>): Promise<ConversionFacts | undefined> {
  const plan: Conversion | undefined = target.engine.conversion?.({ ...preset, ...target.preset });
  if (!plan) return undefined;
  const read = async (args: Record<string, unknown>) => plan.read((await runTool(target, { ...preset, ...args })).data);
  const facts: ConversionFacts = { figures: plan.figures };
  if (plan.pair) {
    const { one, rows, ...relation } = plan.pair;
    const first = one && await read(one.args);
    const table: [string, string, string?][] = [];
    for (const row of rows) { const { result, note } = await read(row.args); table.push(note ? [row.value, result, note] : [row.value, result]); }
    facts.pair = { ...relation, ...(first ? { one: { result: first.result, exact: first.exact } } : {}), rows: table };
  }
  if (plan.units) {
    const rows: [string, string, string][] = [];
    for (const row of plan.units.rows) rows.push([row.unit.name, row.unit.symbol, (await read(row.args)).result]);
    facts.units = { base: plan.units.base, rows };
  }
  if (plan.rules) facts.rules = plan.rules;
  if (plan.kinds) facts.kinds = kindRows(plan.kinds);
  return facts;
}

/** Every page with a converter behind it: the tools on an engine that knows its units, and the pages that preset one. */
const converterPages = [
  ...tools.filter((each) => each.engine.conversion).map((each) => ({ id: each.id, name: each.name, target: each, preset: {} as Record<string, unknown> })),
  ...aliases.filter((alias) => !alias.app && tool(alias.target)?.engine.conversion).map((alias) => ({ id: alias.id, name: alias.name, target: tool(alias.target), preset: (alias.preset ?? {}) as Record<string, unknown> })),
];

test('every converter page that fixes a pair or a kind of unit has its rule and a table, each figure the tool’s own', async () => {
  const kinds = { pair: 0, units: 0, rules: 0, kinds: [] as string[], none: [] as string[] };
  for (const page of converterPages) {
    const facts = await factsFor(page.target, page.preset);
    if (!facts) { kinds.none.push(page.id); continue; }
    const html = conversionHtml(page.name, facts);
    // What the page carries reads back as it was written, so the browser draws the same block.
    assert.equal(conversionHtml(page.name, carriedConversion(JSON.stringify(facts))!), html, page.id);
    if (facts.pair) {
      kinds.pair += 1;
      const { pair } = facts;
      assert.ok(pair.rows.length >= 5, `${page.id}: ${pair.rows.length} rows`);
      const plainFactor = pair.steps.every((step) => step.op === '×' || step.op === '÷');
      assert.equal(pair.one !== undefined, plainFactor, page.id);
      // "1 kg ≈ 2.20462 lb" and "multiply by 2.20462" are one figure: the tool's answer for 1 is the rule applied to 1.
      if (pair.one) assert.ok(near(follow(pair, 1), Number(pair.one.result), false, 0), `${page.id}: 1 ${pair.from.symbol} is ${pair.one.result} ${pair.to.symbol}, the rule gives ${follow(pair, 1)}`);
      for (const [value, result] of pair.rows) {
        // A value written as a multiple of π (π/6 rad) is read as the number it is.
        const given = evaluate(value.replace(/^-/, '−')) as number;
        const scale = Math.max(...pair.steps.filter((step) => step.op === '+' || step.op === '−').map((step) => Math.abs(evaluate(step.by) as number)), 0);
        assert.ok(near(follow(pair, given), Number(result), false, scale), `${page.id}: ${value} ${pair.from.symbol} is ${result} ${pair.to.symbol} in the table, the rule gives ${follow(pair, given)}`);
        assert.ok(html.includes(`<td>${value}</td>`), `${page.id} shows ${value}`);
      }
      assert.ok(plain(html).includes(ruleSentence(pair)), page.id);
    }
    if (facts.units) {
      kinds.units += 1;
      assert.ok(facts.units.rows.length >= 5, page.id);
      assert.ok(facts.units.rows.some(([, symbol, result]) => symbol === facts.units!.base.symbol && result === '1'), `${page.id} lists its base unit as 1`);
      assert.match(html, new RegExp(`<h2>${page.name} units</h2>`));
    }
    if (facts.rules) kinds.rules += 1;
    if (facts.kinds) kinds.kinds.push(page.id);
    assert.equal([facts.pair, facts.units, facts.rules, facts.kinds].filter(Boolean).length, 1, `${page.id} has one block`);
  }
  // The general converter fixes neither a pair nor a kind of unit: there is no one rule to give, so it lists what it converts.
  assert.deepEqual(kinds.kinds, ['unit-converter']);
  assert.deepEqual(kinds.none, []);
  assert.ok(kinds.pair >= 22, `${kinds.pair} pair pages`);
  assert.equal(kinds.units, 7);
  assert.equal(kinds.rules, 1);
});

test('the converter for any unit lists every kind it converts, with the units each kind’s own page gives', async () => {
  const facts = (await factsFor(general, {}))!;
  assert.deepEqual(facts.kinds!.map(([kind]) => kind), UNIT_CATEGORIES);
  for (const [kind, units] of facts.kinds!) {
    const words = wordsOf(kind);
    assert.equal(units, words.map((unit) => `${unit.name} (${unit.sign})`).join(', '), kind);
    // The general converter takes each unit as the list writes it, and converts it to the first of its kind.
    for (const unit of words) {
      const { data } = await runTool(general, { value: 300, from: unit.sign, to: words[0]!.sign });
      assert.equal((data as { category: string }).category, kind, `${unit.sign} is read as a unit of ${kind}`);
    }
  }
  const text = plain(conversionHtml('Unit Converter', facts));
  assert.match(text, /^Unit Converter units Length metre \(m\), kilometre \(km\), centimetre \(cm\), .* Temperature kelvin \(K\), degree Celsius \(°C\), .* A value converts between two units of the same kind\.$/);
  // A page that fixes a unit, or a kind, gives that one's rule or units and not the whole list.
  assert.equal(general.engine.conversion!({ from: 'kg' })?.kinds, undefined);
  assert.equal(general.engine.conversion!({ category: 'length' })?.kinds, undefined);
  assert.equal(tool('length-converter').engine.conversion!({ ...tool('length-converter').preset })?.kinds, undefined);
});

test('a pair’s block reads as it should: the rule, whether it is exact, and the table', async () => {
  const facts = (await factsFor(tool('weight-converter'), { from: 'kg', to: 'lb' }))!;
  const text = plain(conversionHtml('kg to lbs Converter', facts));
  assert.match(text, /^Kilograms to pounds formula 1 kg ≈ 2\.20462 lb To convert kilograms to pounds, multiply by 2\.20462\. The factor is rounded to 6 significant figures\. Kilograms to pounds conversion table Kilograms \(kg\) Pounds \(lb\) 1 2\.20462 5 11\.0231 10 22\.0462 20 44\.0925 50 110\.231 100 220\.462 Each row is this converter’s own answer, to 6 significant figures\.$/);
  const inches = plain(conversionHtml('Inches to cm Converter', (await factsFor(tool('length-converter'), { from: 'in', to: 'cm' }))!));
  assert.match(inches, /^Inches to centimetres formula 1 in = 2\.54 cm To convert inches to centimetres, multiply by 2\.54\. The factor is exact\. /);
  const celsius = plain(conversionHtml('Celsius to Fahrenheit Converter', (await factsFor(tool('temperature-converter'), { from: 'C', to: 'F' }))!));
  assert.match(celsius, /^Degrees Celsius to degrees Fahrenheit formula °F = °C × 9\/5 \+ 32 To convert degrees Celsius to degrees Fahrenheit, multiply by 9\/5, then add 32\. Degrees Celsius to degrees Fahrenheit conversion table Degrees Celsius \(°C\) Degrees Fahrenheit \(°F\) -40 -40 -20 -4 0 32 /);
  assert.match(celsius, / 100 212 /);
  const radians = plain(conversionHtml('Degrees to Radians Converter', (await factsFor(tool('angle-converter'), { from: 'deg', to: 'rad' }))!));
  assert.match(radians, /1 deg ≈ 0\.0174533 rad To convert degrees to radians, multiply by π\/180\. The factor is exact\./);
  assert.match(radians, / 180 3\.14159 \(π\) /);
  const temperature = plain(conversionHtml('Temperature Converter', (await factsFor(tool('temperature-converter'), {}))!));
  assert.match(temperature, /^Temperature Converter formulas Conversion Formula Kelvins to degrees Celsius °C = K − 273\.15 .* Degrees Celsius to degrees Fahrenheit °F = °C × 9\/5 \+ 32 .* Degrees Fahrenheit to degrees Celsius °C = \(°F − 32\) × 5\/9 /);
  const length = plain(conversionHtml('Length Converter', (await factsFor(tool('length-converter'), {}))!));
  assert.match(length, /^Length Converter units Unit Symbol In metres metre m 1 kilometre km 1000 .* inch in 0\.0254 foot ft 0\.3048 .* Each figure is this converter’s own answer for 1 of the unit\.$/);
  // Nothing a page cannot read back is drawn.
  assert.equal(carriedConversion(undefined), undefined);
  assert.equal(carriedConversion('{"figures":6}'), undefined);
  assert.equal(carriedConversion('not JSON'), undefined);
  assert.equal(ruleSentence(facts.pair!), 'To convert kilograms to pounds, multiply by 2.20462.');
});
