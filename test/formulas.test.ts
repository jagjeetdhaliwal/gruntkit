// The formulas the calculators' pages show (Engine.formula, written by hand beside each engine) are held here to
// the code they describe. Every line is evaluated exactly as the page writes it (test/formula-eval.ts), with the
// values of the tool's own arguments, and each result is compared with what the tool answers: for the arguments
// the formula names itself, for the tool's worked examples, and for others near them. A formula that has drifted
// from its tool, a letter nobody explains, or a formula too few inputs could be found for, fails.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aliases } from '../src/aliases.ts';
import { examples } from '../src/examples/index.ts';
import { resolveArgs, runTool, ToolError, type Args, type Formula, type Tool } from '../src/registry.ts';
import { tools } from '../src/tools.ts';
import { formulaHtml, formulasFor } from '../web/src/views.ts';
import { evaluate, halves, lettersOf, work, type Value } from './formula-eval.ts';

const plain = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const formulasOf = (tool: Tool): Formula[] => [tool.engine.formula ?? []].flat();
const withFormulas = tools.filter((tool) => formulasOf(tool).length > 0);
/** The tools whose page shows a formula. Another tool of the same engine may fix an option the formulas are not for, and show none. */
const showing = withFormulas.filter((tool) => formulasFor(tool).length > 0);
const nameOf = (formula: Formula) => formula.title ?? formula.lines[0]!;

/** Before the name of a field of the tool's result that a letter is read from (Formula.inputs). */
const FROM_RESULT = 'data:';
/** Before an argument or a field that holds a time written as a clock, which is read as its seconds (Formula.inputs and Formula.results). */
const AS_CLOCK = 'clock:';
/** Before an argument or a field that holds a list, for a letter that stands for each item's place in it: 0, 1, 2 and so on (Formula.inputs). */
const PLACES = 'index:';

/**
 * Where a letter's figure is read: an argument, or (data:) a field of the result; and how: (clock:) as a time
 * written as a clock, or (index:) as the places of a list's items, counted from 0.
 */
function source(key: string): { clock: boolean; places: boolean; fromResult: boolean; name: string } {
  const clock = key.startsWith(AS_CLOCK);
  const places = key.startsWith(PLACES);
  const rest = clock ? key.slice(AS_CLOCK.length) : places ? key.slice(PLACES.length) : key;
  const fromResult = rest.startsWith(FROM_RESULT);
  return { clock, places, fromResult, name: fromResult ? rest.slice(FROM_RESULT.length) : rest };
}

/** The value at a dotted path of a tool's data ("totals.interest"). A * stands for every item of a list ("shares.*.area" is the area of each share). */
function at(data: unknown, path: string): unknown {
  if (path === '') return data;
  const dot = path.indexOf('.');
  const key = dot < 0 ? path : path.slice(0, dot);
  const rest = dot < 0 ? '' : path.slice(dot + 1);
  if (key === '*') return Array.isArray(data) ? data.map((item) => at(item, rest)) : undefined;
  return at((data as Record<string, unknown> | undefined)?.[key], rest);
}

/**
 * A time written as a clock, in seconds: 1:30:00 is 5400 and 4:05.5 is 245.5. Undefined for anything else. It is
 * read only where a formula says a field is one (clock:), since 1:30 is an hour and a half to some tools.
 */
function clockSeconds(text: unknown): number | undefined {
  if (typeof text !== 'string') return undefined;
  const match = /^(-)?(?:(\d+):)?(\d{1,2}):(\d{2}(?:\.\d+)?)$/.exec(text.trim());
  if (!match) return undefined;
  const seconds = Number(match[2] ?? 0) * 3600 + Number(match[3]) * 60 + Number(match[4]);
  return match[1] ? -seconds : seconds;
}

/** What a letter stands for in one call: the argument as a number, or a text or a list of numbers as a list. Undefined when it is none of them. */
function valueOf(given: unknown): Value | undefined {
  if (typeof given === 'number') return given;
  if (Array.isArray(given)) return given.length > 0 && given.every((item) => typeof item === 'number') ? (given as number[]) : undefined;
  if (typeof given !== 'string') return undefined;
  const parts = given.split(/[\s,;]+/).filter(Boolean);
  if (parts.length === 0 || parts.some((part) => !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(part))) return undefined;
  return parts.length === 1 && !/[\s,;]/.test(given.trim()) ? Number(parts[0]) : parts.map(Number);
}

/**
 * A result as a number: itself, or a text that gives one number, alone (a tool that keeps every digit writes a
 * number too long for a double as text; a batting average is written ".300" and a net run rate "+0.250"), as a
 * percentage ("63.2%"), before its unit ("80 km/h", "121.9 cu in"), or in brackets with it ("1:30:00 (1.5 h)").
 * A text that gives more than one number stays a text.
 */
function numberOf(found: unknown): unknown {
  if (typeof found !== 'string') return found;
  const number = '([+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?)';
  // A unit is up to three words; after the first, a word with a digit or a bracket in it is another figure, not a unit.
  const match = new RegExp(`^${number}(?:%| \\S+(?: [^\\s\\d,;()]+){0,2})?$`).exec(found) ?? new RegExp(`\\(${number} \\S+\\)$`).exec(found);
  return match ? Number(match[1]) : found;
}

/** True when a call is one this formula is for: the arguments it belongs to (`when`), and those it covers. */
const fits = (formula: Formula, resolved: Args): boolean =>
  Object.entries(formula.when ?? {}).every(([key, value]) => resolved[key] === value)
  && !Object.entries(formula.unless ?? {}).some(([key, value]) => resolved[key] === value)
  && (formula.covers?.(resolved) ?? true);

type Outcome = { compared: number; answers: number[] } | { skipped: string };

/**
 * One call: the tool's answer against the formula's, for every result the formula gives. `must`: a call the
 * formula names itself, which has to run and fit; an example or a nearby call that does not is left out.
 */
async function compare(tool: Tool, formula: Formula, args: Args, must: boolean): Promise<Outcome> {
  const label = `${tool.id}, ${nameOf(formula)}, ${JSON.stringify(args)}`;
  let resolved: Args;
  let data: unknown;
  try {
    resolved = resolveArgs(tool, args);
    if (!fits(formula, resolved)) {
      assert.ok(!must, `${label}: the formula names a case it does not cover`);
      return { skipped: 'not this formula’s' };
    }
    data = (await runTool(tool, args)).data;
  } catch (error) {
    if (must || !(error instanceof ToolError)) throw new Error(`${label}: ${(error as Error).message}`);
    return { skipped: 'refused' };
  }
  const inputs: Record<string, Value> = {};
  for (const [letter, key] of Object.entries(formula.inputs)) {
    // "data:activityFactor": a figure the tool reports for a choice that was made, read from its result.
    const { clock, places, fromResult, name } = source(key);
    const given = fromResult ? at(data, name) : resolved[name];
    const read = clock ? clockSeconds(given) : valueOf(given);
    // "index:cashFlows": the place of each cash flow in the list, for a sum that discounts each by its period.
    const value = places && read !== undefined ? [read].flat().map((_, place) => place) : read;
    if (value === undefined) {
      assert.ok(!must, `${label}: "${key}" (${letter}) has no value to work with`);
      return { skipped: `no ${key}` };
    }
    inputs[letter] = value;
  }
  const worked = work(formula.lines, inputs);
  const answers: number[] = [];
  for (const [letter, key] of Object.entries(formula.results)) {
    const { clock, name: path } = source(key);
    const found = at(data, path);
    if ((found === undefined || found === null) && !must) return { skipped: `no ${path}` };
    const want = clock ? clockSeconds(found) ?? found : numberOf(found);
    assert.equal(typeof want, 'number', `${label}: the tool's data has no number at "${path}" (${JSON.stringify(want)})`);
    const got = worked[letter];
    assert.equal(typeof got, 'number', `${label}: ${letter} is not one number`);
    // The lines are worked in plain doubles here; a tool may take more care (1e154 squared is past a double).
    if (!Number.isFinite(got) && !must) return { skipped: 'past what a double can work out' };
    const within = typeof formula.within === 'object' ? formula.within[letter] : formula.within;
    const allowed = within !== undefined ? within * (1 + 1e-9) + 1e-12 : 1e-9 * Math.max(1, Math.abs(want as number));
    assert.ok(Math.abs((got as number) - (want as number)) <= allowed, `${label}: the formula gives ${letter} = ${got}, the tool gives ${path} = ${want}`);
    answers.push(want as number);
  }
  return { compared: 1, answers };
}

/** Calls near one: each number in it (a number written as text too) doubled, halved, one more, and 1.37 times, one argument at a time. */
function near(args: Args): Args[] {
  const out: Args[] = [];
  for (const [key, value] of Object.entries(args)) {
    const written = typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value);
    if (typeof value !== 'number' && !written) continue;
    const number = Number(value);
    // 12 significant figures, so a text argument stays a plain decimal.
    for (const other of [number * 2, number / 2, number + 1, number * 1.37]) out.push({ ...args, [key]: written ? String(Number(other.toPrecision(12))) : other });
  }
  return out;
}

test('a formula is written in what the pages can show and the test can evaluate', () => {
  assert.equal(evaluate('2 + 3 × 4'), 14);
  assert.equal(evaluate('(2 + 3) × 4'), 20);
  assert.equal(evaluate('2 ^ 3 ^ 2'), 512);
  assert.equal(evaluate('−2 ^ 2'), -4);
  assert.equal(evaluate('10 − 4 − 3'), 3);
  assert.equal(evaluate('100 ÷ 4 ÷ 5'), 5);
  assert.equal(evaluate('x²', { x: 3 }), 9);
  assert.equal(evaluate('2 × r³', { r: 2 }), 16);
  assert.equal(evaluate('(1 + r)^−n', { r: 1, n: 2 }), 0.25);
  assert.equal(evaluate('√(a² + b²)', { a: 3, b: 4 }), 5);
  assert.equal(evaluate('2π ÷ π'), 2);
  assert.equal(evaluate('Σ(x) ÷ count(x)', { x: [1, 2, 6] }), 3);
  assert.equal(evaluate('√(Σ((x − m)²) ÷ (count(x) − 1))', { x: [2, 4, 4, 4, 5, 5, 7, 9], m: 5 }), Math.sqrt(32 / 7));
  assert.equal(evaluate('max(a, b) − min(a, b)', { a: 2, b: 7 }), 5);
  assert.equal(evaluate('(new − old) ÷ |old| × 100', { new: -25, old: -40 }), 37.5);
  assert.equal(evaluate('x̄ × 2', { 'x̄': 4 }), 8);
  assert.equal(evaluate('n! ÷ (r! × (n − r)!)', { n: 5, r: 2 }), 10);
  assert.equal(evaluate('0! + 3!²'), 37);
  assert.equal(evaluate('2 × 3!^2'), 72);
  assert.equal(evaluate('acos(0.5) × 180 ÷ π + asin(1) × 180 ÷ π'), Math.acos(0.5) * 180 / Math.PI + 90);
  assert.equal(evaluate('Σ(x × w) ÷ Σ(w)', { x: [90, 80], w: [3, 1] }), 87.5);
  assert.equal(evaluate('floor(0.3 ÷ 0.1) + ceil(5 × 4 × 1.1 ÷ 2.2)'), 13);
  assert.equal(evaluate('floor(2.999999) + ceil(10.000001) + floor(−0.5) + ceil(−0.5)'), 12);
  assert.equal(evaluate('trunc(7 ÷ 2) + trunc(−7 ÷ 2) × 10 + trunc(0.3 ÷ 0.1) × 100'), 273);
  assert.throws(() => evaluate('2.5!'), /whole number/);
  assert.throws(() => evaluate('(1 − 3)!'), /whole number/);
  assert.deepEqual(work(['M = P × r ÷ (1 − (1 + r)^−n)', 'r = R ÷ 100 ÷ 12'], { P: 1200, R: 6, n: 12 }).r, 6 / 100 / 12);
  assert.deepEqual(halves('BMI = w ÷ h²'), { letter: 'BMI', expression: 'w ÷ h²' });
  assert.deepEqual(lettersOf('P × (1 + r ÷ n)^(n × t) + π × max(a, 2)'), ['P', 'r', 'n', 't', 'a']);
  assert.throws(() => evaluate('2 x'), /left over/);
  assert.throws(() => evaluate('a + b', { a: 1 }), /"b" has no value/);
  assert.throws(() => evaluate('2 % 3'), /cannot hold/);
  assert.throws(() => work(['a = b + 1', 'b = a + 1'], {}), /circle/);
  assert.throws(() => halves('two words = 3'), /one letter or word/);
});

test('the test reads a tool’s arguments and results as the numbers they give, and nothing else', () => {
  assert.equal(numberOf(12.5), 12.5);
  assert.equal(numberOf('80 km/h'), 80);
  assert.equal(numberOf('1:30:00 (1.5 h)'), 1.5);
  assert.equal(numberOf('.300'), 0.3);
  assert.equal(numberOf('+0.250'), 0.25);
  assert.equal(numberOf('-1.2e-3'), -0.0012);
  assert.equal(numberOf('63.2305%'), 63.2305);
  assert.equal(numberOf('121.9 cu in'), 121.9);
  assert.equal(numberOf('3.38 US fl oz'), 3.38);
  assert.equal(numberOf('3:27:15'), '3:27:15');
  assert.equal(clockSeconds('3:27:15'), 12435);
  assert.equal(clockSeconds('50:00'), 3000);
  assert.equal(clockSeconds('4:05.5'), 245.5);
  for (const text of ['90', '1:5', '1:2:3:4', 'noon', 5400]) assert.equal(clockSeconds(text), undefined);
  assert.deepEqual(source('clock:time'), { clock: true, places: false, fromResult: false, name: 'time' });
  assert.deepEqual(source('clock:data:rows.0.time'), { clock: true, places: false, fromResult: true, name: 'rows.0.time' });
  assert.deepEqual(source('data:z'), { clock: false, places: false, fromResult: true, name: 'z' });
  assert.deepEqual(source('index:cashFlows'), { clock: false, places: true, fromResult: false, name: 'cashFlows' });
  // More than one figure is not one number: the formula has to name a field that holds one.
  for (const text of ['268.2 hp, 200 kW, 271.92 PS', '333.3 km (207.1 mi) to empty', '125, 64, -32', '90–108', '6/12', '84 to 140 g', '1.2.3', 'about 5']) assert.equal(numberOf(text), text);
  assert.equal(valueOf(7), 7);
  assert.equal(valueOf('2.5'), 2.5);
  assert.deepEqual(valueOf('4, 8 15'), [4, 8, 15]);
  assert.deepEqual(valueOf([3, 1.5]), [3, 1.5]);
  for (const given of ['1:30:00', '225/45R17', '1/512', '5%', 'golden', '', [], ['a'], [1, '2'], true, undefined]) assert.equal(valueOf(given), undefined);
  const data = { totals: { interest: 12 }, shares: [{ area: 14, rent: 500 }, { area: 10, rent: 357.14 }] };
  assert.equal(at(data, 'totals.interest'), 12);
  assert.equal(at(data, 'shares.1.rent'), 357.14);
  assert.deepEqual(at(data, 'shares.*.area'), [14, 10]);
  assert.equal(at(data, 'totals.*.x'), undefined);
  assert.equal(at(data, 'none.at.all'), undefined);
});

test('every letter of a formula is explained, and every explained letter is used', () => {
  for (const tool of withFormulas) {
    for (const formula of formulasOf(tool)) {
      const label = `${tool.engine.id}, ${nameOf(formula)}`;
      const lines = formula.lines.map(halves);
      const workedOut = lines.map((line) => line.letter);
      assert.equal(new Set(workedOut).size, workedOut.length, `${label}: a letter is worked out twice`);
      const used = new Set([...workedOut, ...lines.flatMap((line) => lettersOf(line.expression))]);
      const explained = Object.keys(formula.where).map((letter) => letter.normalize('NFC'));
      assert.deepEqual([...used].filter((letter) => !explained.includes(letter)), [], `${label}: letters the page does not explain`);
      assert.deepEqual(explained.filter((letter) => !used.has(letter)), [], `${label}: letters explained that no line uses`);
      // What no line works out comes from the tool's arguments, and nothing else does.
      const leaves = [...used].filter((letter) => !workedOut.includes(letter));
      assert.deepEqual(Object.keys(formula.inputs).map((letter) => letter.normalize('NFC')).sort(), leaves.sort(), `${label}: the inputs are the letters no line works out`);
      for (const key of Object.values(formula.inputs)) assert.ok(source(key).fromResult || source(key).name in tool.engine.params, `${label}: "${key}" is an argument of the engine`);
      // A result the formula works out is never also read from the tool: that would compare the tool with itself.
      const read = Object.values(formula.inputs).map(source).filter((from) => from.fromResult).map((from) => from.name);
      for (const key of Object.values(formula.results)) {
        assert.ok(!source(key).fromResult, `${label}: a result is a field of the tool's data as it is, without "${FROM_RESULT}"`);
        assert.ok(!read.includes(source(key).name), `${label}: "${key}" is both read from the result and compared with it`);
      }
      assert.ok(Object.keys(formula.results).length > 0, `${label}: at least one result is compared with the tool`);
      for (const letter of Object.keys(formula.results)) assert.ok(workedOut.includes(letter.normalize('NFC')), `${label}: the result ${letter} is worked out by a line`);
      if (typeof formula.within === 'object') for (const letter of Object.keys(formula.within)) assert.ok(letter in formula.results, `${label}: "${letter}" is given a rounding but is not a result compared with the tool`);
      for (const key of [...Object.keys(formula.when ?? {}), ...Object.keys(formula.unless ?? {})]) assert.ok(key in tool.engine.params, `${label}: "${key}" is an argument of the engine`);
      assert.ok(formula.cases.length > 0, `${label}: names at least one call to try`);
      // Short, plain and whole: a description is a few words, an assumption one sentence.
      for (const [letter, means] of Object.entries(formula.where)) {
        assert.ok(means.length >= 3 && means.length <= 110 && !/[.!?]$/.test(means), `${label}: "${letter}" is explained in a few words, without a full stop: "${means}"`);
      }
      for (const says of formula.assumes ?? []) assert.ok(/^\p{Lu}.*[.]$/u.test(says) && says.length <= 200, `${label}: an assumption is one sentence: "${says}"`);
      for (const line of formula.lines) assert.ok(line.length <= 120, `${label}: a line fits a page: "${line}"`);
    }
  }
});

test('every formula is shown by a tool of its engine, so each one is held to a tool', () => {
  for (const tool of withFormulas) {
    for (const formula of formulasOf(tool)) {
      assert.ok(tools.some((each) => each.engine === tool.engine && formulasFor(each).includes(formula)), `${tool.engine.id}, ${nameOf(formula)}: no tool of the engine shows it`);
    }
  }
});

// One test for each tool whose page shows a formula: every formula it shows, against the tool.
for (const tool of showing) {
  test(`${tool.id}: each formula, as written, gives the tool's own answers`, async () => {
    const shown = formulasFor(tool);
    assert.ok(shown.length > 0, 'the tool shows at least one of its engine’s formulas');
    for (const formula of shown) {
      const label = `${tool.id}, ${nameOf(formula)}`;
      const seen = new Set<string>();
      const answers = new Set<number>();
      const tryOne = async (args: Args, must: boolean) => {
        const key = JSON.stringify(args);
        if (seen.has(key)) return;
        const outcome = await compare(tool, formula, args, must);
        if ('skipped' in outcome) return;
        seen.add(key);
        for (const answer of outcome.answers) answers.add(answer);
      };
      // The calls the formula names are the tool's own arguments, less what this tool fixes for itself.
      const own = formula.cases.map((args) => Object.fromEntries(Object.entries(args).filter(([key]) => key in tool.params)));
      for (const args of own) await tryOne(args, true);
      for (const example of examples[tool.id] ?? []) if (example.expect.error === undefined) await tryOne(example.args as Args, false);
      for (const args of own.flatMap(near)) await tryOne(args, false);
      assert.ok(seen.size >= 4, `${label}: compared for ${seen.size} inputs; a formula is held to at least 4`);
      assert.ok(answers.size >= 3, `${label}: the inputs tried gave only ${answers.size} different answers`);
    }
  });
}

test('a page shows the formulas of its own job, and draws each as it is written', () => {
  for (const tool of withFormulas) {
    const shown = formulasFor(tool);
    // A tool that fixes an option none of its engine's formulas is for (a sentence counter on the engine that times reading) shows nothing.
    if (shown.length === 0) { assert.equal(formulaHtml(tool.name, shown), '', tool.id); continue; }
    const html = formulaHtml(tool.name, shown);
    const text = plain(html);
    assert.match(html, new RegExp(`^<section class="facts"><h2>[^<]* formula${shown.length === 1 ? '' : 's'}</h2>`), tool.id);
    for (const formula of shown) {
      for (const line of formula.lines) assert.ok(text.includes(line), `${tool.id} shows "${line}"`);
      for (const [letter, means] of Object.entries(formula.where)) assert.ok(text.includes(`${letter} ${means}`), `${tool.id} explains ${letter}`);
      for (const says of formula.assumes ?? []) assert.ok(text.includes(says), `${tool.id} says "${says}"`);
    }
  }
  // A tool with no formula shows nothing, and a page that fixes an option shows only that option's formula.
  const roth = formulasFor(tools.find((each) => each.id === '401k-calculator')!, aliases.find((alias) => alias.id === 'roth-ira-calculator')!.preset);
  assert.deepEqual(roth.map(nameOf), ['What you put in over the first year'], 'a Roth IRA has no employer to match what goes in');
  assert.equal(formulaHtml('Word Counter', []), '');
  for (const alias of aliases) {
    const tool = alias.app ? undefined : tools.find((each) => each.id === alias.target);
    if (!tool || !alias.preset || formulasOf(tool).length === 0) continue;
    const fixed = { ...alias.preset, ...tool.preset } as Args;
    for (const formula of formulasFor(tool, alias.preset)) {
      for (const [key, value] of Object.entries(formula.when ?? {})) assert.ok(!(key in fixed) || fixed[key] === value, `${alias.id} shows the formula for ${key} = ${String(value)}`);
      for (const [key, value] of Object.entries(formula.unless ?? {})) assert.ok(fixed[key] !== value, `${alias.id} shows a formula that has nothing to say for ${key} = ${String(value)}`);
    }
  }
});
