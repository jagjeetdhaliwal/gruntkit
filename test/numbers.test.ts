import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile } from '../src/engines/calc/expression.ts';
import { getTool, runTool, ToolError } from '../src/index.ts';

const data = async (id: string, args: Record<string, unknown>) => (await runTool(getTool(id)!, args)).data as Record<string, any>;

test('compiled expressions take variables, implied products and lenient domains', () => {
  const f = compile('2x^2 + 3(x - 1) - x sin(0)', { variables: ['x'], implicit: true });
  assert.equal(f({ x: 2 }), 11);
  assert.equal(f({ X: -1 }), -4); // scope keys are case-insensitive, as names are
  assert.throws(() => compile('2x', { variables: ['x'] }), ToolError); // implied products only when asked for
  assert.throws(() => compile('1/x', { variables: ['x'] })({ x: 0 }), /Division by zero/);
  assert.ok(Number.isNaN(compile('1/x', { variables: ['x'], lenient: true })({ x: 0 })));
  assert.ok(Number.isNaN(compile('sqrt(x)', { variables: ['x'], lenient: true })({ x: -1 })));
  assert.ok(Number.isNaN(compile('x!', { variables: ['x'], lenient: true })({ x: 1.5 })));
  assert.equal(compile('x(x + 1)', { variables: ['x'], implicit: true })({ x: 3 }), 12);
});

test('equation-solver: identities, contradictions and limits', async () => {
  assert.equal((await data('equation-solver', { input: '2(x + 1) = 2x + 2' })).holds, true);
  assert.equal((await data('equation-solver', { input: 'x + 1 = x' })).holds, false);
  assert.deepEqual((await data('equation-solver', { input: '(x + 1)^2 = 0' })).roots, ['-1']);
  assert.deepEqual((await data('equation-solver', { input: 'x^2 = 8' })).roots, ['-2√2', '2√2']);
  assert.deepEqual((await data('equation-solver', { input: '0.5x + 0.25 = 1' })).solutions, { x: '3/2' });
  // A comma between digits is a decimal comma (with a note); commas split only whole equations.
  const comma = await runTool(getTool('equation-solver')!, { input: '1,5x + 2 = 8' });
  assert.deepEqual((comma.data as Record<string, any>).solutions, { x: '4' });
  assert.match(comma.note ?? '', /decimal comma/);
  assert.deepEqual((await data('equation-solver', { input: '2x + y = 5, x - y = 1' })).solutions, { x: '2', y: '1' });
  assert.deepEqual((await data('equation-solver', { input: 'x² = 9' })).roots, ['-3', '3']);
  // Sub-lines of the steps are not indented, so the page wraps them.
  assert.doesNotMatch((await runTool(getTool('equation-solver')!, { input: 'x + y = 1; x - y = 3' })).text, /^ +\(/m);
  for (const input of ['x^3 = 1', 'xy = 2', 'x^2 + y = 1, x = 1', '1/x = 2', 'x = 1 = 2', '2x + $ = 1', '', '1', '2x = 3, 7', '2,500x = 1', '|x| = 2', 'x + 1 = 2\nx']) {
    await assert.rejects(runTool(getTool('equation-solver')!, { input }), ToolError, input);
  }
});

test('long-division: big numbers stay exact', async () => {
  const result = await data('long-division', { dividend: '123456789012345678901234567890', divisor: '7' });
  assert.equal(result.quotient, '17636684144620811271604938270');
  assert.equal(result.remainder, '0');
  assert.equal((await data('long-division', { dividend: '1', divisor: '7', decimalPlaces: 3 })).decimal, '0.142...');
});

test('unit-circle: every multiple of 15 degrees matches floating point', async () => {
  const value = (text: string) => Function(`return ${text.replace(/(\d)√/g, '$1*√').replace(/√(\d+)/g, 'Math.sqrt($1)')}`)() as number;
  for (let deg = -360; deg <= 720; deg += 15) {
    const d = await data('unit-circle', { angle: String(deg) });
    const rad = (deg * Math.PI) / 180;
    assert.ok(Math.abs(value(d.exact.sin) - Math.sin(rad)) < 1e-12, `sin ${deg}`);
    assert.ok(Math.abs(value(d.exact.cos) - Math.cos(rad)) < 1e-12, `cos ${deg}`);
    if (d.exact.tan !== null) assert.ok(Math.abs(value(d.exact.tan) - Math.tan(rad)) < 1e-9, `tan ${deg}`);
    if (d.exact.csc !== null) assert.ok(Math.abs(value(d.exact.csc) - 1 / Math.sin(rad)) < 1e-9, `csc ${deg}`);
    if (d.exact.sec !== null) assert.ok(Math.abs(value(d.exact.sec) - 1 / Math.cos(rad)) < 1e-9, `sec ${deg}`);
    if (d.exact.cot !== null) assert.ok(Math.abs(value(d.exact.cot) - Math.cos(rad) / Math.sin(rad)) < 1e-9, `cot ${deg}`);
    assert.match(d.svg, /^<svg [^>]*>.*<\/svg>$/s);
  }
});

test('function-table: plot and limits', async () => {
  const d = await data('function-table', { expression: 'tan(x)', from: -3, to: 3, step: 1 });
  assert.match(d.svg, /^<svg /);
  assert.ok(!d.roots.some((root: number) => Math.abs(Math.abs(root) - Math.PI / 2) < 0.01), 'a pole is not a zero');
  await assert.rejects(runTool(getTool('function-table')!, { expression: 'x', from: 0, to: 1e6, step: 1 }), /limit is 1001/);
});

test('attendance-calculator: the answer meets the target and one fewer does not', async () => {
  for (const [attended, total, target] of [[10, 30, 75], [70, 100, 85], [99, 100, 99.5], [1, 3, 66.67]] as const) {
    const d = await data('attendance-calculator', { attended, total, targetPercent: target });
    const n = d.classesNeeded as number;
    assert.ok(((attended + n) / (total + n)) * 100 >= target - 1e-9);
    assert.ok(((attended + n - 1) / (total + n - 1)) * 100 < target);
  }
  for (const [attended, total] of [[90, 100], [76, 100], [3, 4]] as const) {
    const k = (await data('attendance-calculator', { attended, total })).canSkip as number;
    assert.ok((attended / (total + k)) * 100 >= 75);
    assert.ok((attended / (total + k + 1)) * 100 < 75);
  }
});

test('ring-size and shoe-size convert both ways', async () => {
  for (const us of [4, 5.5, 7, 9.25, 12]) {
    const d = await data('ring-size', { size: String(us) });
    assert.equal((await data('ring-size', { size: String(d.diameterMm), from: 'diameter-mm' })).us, us);
  }
  for (const fit of ['men', 'women', 'kids']) {
    const d = await data('shoe-size', { size: 8, fit });
    assert.equal((await data('shoe-size', { size: d.uk, from: 'uk', fit })).us, 8);
  }
});

test('todays-date: today follows the time zone', async () => {
  const d = await data('todays-date', { timeZone: 'Pacific/Kiritimati' });
  const expected = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Kiritimati' }).format(new Date());
  assert.equal(d.iso, expected);
  await assert.rejects(runTool(getTool('todays-date')!, { timeZone: 'Mars/Base' }), ToolError);
});
