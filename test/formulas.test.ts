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
const nameOf = (formula: Formula) => formula.title ?? formula.lines[0]!;

/** Before the name of a field of the tool's result that a letter is read from (Formula.inputs). */
const FROM_RESULT = 'data:';

/** The value at a dotted path of a tool's data ("totals.interest"). */
const at = (data: unknown, path: string): unknown => path.split('.').reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], data);

/** What a letter stands for in one call: the argument as a number, or a text of numbers as a list. Undefined when it is neither. */
function valueOf(given: unknown): Value | undefined {
  if (typeof given === 'number') return given;
  if (typeof given !== 'string') return undefined;
  const parts = given.split(/[\s,;]+/).filter(Boolean);
  if (parts.length === 0 || parts.some((part) => !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(part))) return undefined;
  return parts.length === 1 && !/[\s,;]/.test(given.trim()) ? Number(parts[0]) : parts.map(Number);
}

/**
 * A result as a number: itself, or a text that gives one number, alone (a tool that keeps every digit writes a
 * number too long for a double as text), before its unit ("80 km/h"), or in brackets with it ("1:30:00 (1.5 h)").
 */
function numberOf(found: unknown): unknown {
  if (typeof found !== 'string') return found;
  const number = '(-?\\d+(?:\\.\\d+)?(?:e[+-]?\\d+)?)';
  const match = new RegExp(`^${number}(?: \\S+)?$`).exec(found) ?? new RegExp(`\\(${number} \\S+\\)$`).exec(found);
  return match ? Number(match[1]) : found;
}

/** True when a call is one this formula is for: the arguments it belongs to (`when`), and those it covers. */
const fits = (formula: Formula, resolved: Args): boolean =>
  Object.entries(formula.when ?? {}).every(([key, value]) => resolved[key] === value) && (formula.covers?.(resolved) ?? true);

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
    const value = valueOf(key.startsWith(FROM_RESULT) ? at(data, key.slice(FROM_RESULT.length)) : resolved[key]);
    if (value === undefined) {
      assert.ok(!must, `${label}: "${key}" (${letter}) has no value to work with`);
      return { skipped: `no ${key}` };
    }
    inputs[letter] = value;
  }
  const worked = work(formula.lines, inputs);
  const answers: number[] = [];
  for (const [letter, path] of Object.entries(formula.results)) {
    const found = at(data, path);
    if ((found === undefined || found === null) && !must) return { skipped: `no ${path}` };
    const want = numberOf(found);
    assert.equal(typeof want, 'number', `${label}: the tool's data has no number at "${path}" (${JSON.stringify(want)})`);
    const got = worked[letter];
    assert.equal(typeof got, 'number', `${label}: ${letter} is not one number`);
    // The lines are worked in plain doubles here; a tool may take more care (1e154 squared is past a double).
    if (!Number.isFinite(got) && !must) return { skipped: 'past what a double can work out' };
    const allowed = formula.within !== undefined ? formula.within * (1 + 1e-9) + 1e-12 : 1e-9 * Math.max(1, Math.abs(want as number));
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
  assert.deepEqual(work(['M = P × r ÷ (1 − (1 + r)^−n)', 'r = R ÷ 100 ÷ 12'], { P: 1200, R: 6, n: 12 }).r, 6 / 100 / 12);
  assert.deepEqual(halves('BMI = w ÷ h²'), { letter: 'BMI', expression: 'w ÷ h²' });
  assert.deepEqual(lettersOf('P × (1 + r ÷ n)^(n × t) + π × max(a, 2)'), ['P', 'r', 'n', 't', 'a']);
  assert.throws(() => evaluate('2 x'), /left over/);
  assert.throws(() => evaluate('a + b', { a: 1 }), /"b" has no value/);
  assert.throws(() => evaluate('2 % 3'), /cannot hold/);
  assert.throws(() => work(['a = b + 1', 'b = a + 1'], {}), /circle/);
  assert.throws(() => halves('two words = 3'), /one letter or word/);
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
      for (const key of Object.values(formula.inputs)) assert.ok(key.startsWith(FROM_RESULT) || key in tool.engine.params, `${label}: "${key}" is an argument of the engine`);
      // A result the formula works out is never also read from the tool: that would compare the tool with itself.
      for (const path of Object.values(formula.results)) assert.ok(!Object.values(formula.inputs).includes(`${FROM_RESULT}${path}`), `${label}: "${path}" is both read from the result and compared with it`);
      assert.ok(Object.keys(formula.results).length > 0, `${label}: at least one result is compared with the tool`);
      for (const letter of Object.keys(formula.results)) assert.ok(workedOut.includes(letter.normalize('NFC')), `${label}: the result ${letter} is worked out by a line`);
      for (const key of Object.keys(formula.when ?? {})) assert.ok(key in tool.engine.params, `${label}: "${key}" is an argument of the engine`);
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

// One test for each tool whose page shows a formula: every formula it shows, against the tool.
for (const tool of withFormulas) {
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
  assert.equal(formulaHtml('Word Counter', []), '');
  for (const alias of aliases) {
    const tool = alias.app ? undefined : tools.find((each) => each.id === alias.target);
    if (!tool || !alias.preset || formulasOf(tool).length === 0) continue;
    const fixed = { ...alias.preset, ...tool.preset } as Args;
    for (const formula of formulasFor(tool, alias.preset)) {
      for (const [key, value] of Object.entries(formula.when ?? {})) assert.ok(!(key in fixed) || fixed[key] === value, `${alias.id} shows the formula for ${key} = ${String(value)}`);
    }
  }
});
