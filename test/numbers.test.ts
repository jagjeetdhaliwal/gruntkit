import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile } from '../src/engines/calc/expression.ts';
import { getTool, runTool, ToolError } from '../src/index.ts';
import { resolveTool } from '../src/tools.ts';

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

// The charts: every row is what the tool answers for that row's size given alone, in the data and as printed.
const run = (id: string, args: Record<string, unknown>) => runTool(getTool(id)!, args);
/** The rows printed under a chart's column headings, cell by cell, and which of them end in the star. */
function printed(text: string, heading: RegExp): { cells: string[][]; starred: number[] } {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => heading.test(line)) + 1;
  assert.ok(start > 0, 'the chart has its column headings');
  const end = lines.findIndex((line, at) => at >= start && line === '');
  const rows = lines.slice(start, end < 0 ? undefined : end).map((line) => line.trim().split(/\s+/));
  return { cells: rows.map((row) => row.filter((cell) => cell !== '*')), starred: rows.flatMap((row, at) => (row.at(-1) === '*' ? [at] : [])) };
}

test('shoe-size chart: each row is the answer for that size alone, in half sizes over the whole range', async () => {
  const sizes = (answer: Record<string, any>) => ({ us: answer.us, uk: answer.uk, eu: answer.eu, jp: answer.jp });
  const refused = (args: Record<string, unknown>) => assert.rejects(run('shoe-size', args), ToolError);
  for (const [fit, first, last] of [['men', 1, 23], ['women', 2, 24], ['kids', 1, 13.5]] as const) {
    // No size: the chart alone.
    const whole = await run('shoe-size', { fit });
    const rows = (whole.data as Record<string, any>).chart as Record<string, number>[];
    assert.deepEqual(rows.map((row) => row.us), Array.from({ length: (last - first) * 2 + 1 }, (_, k) => first + k / 2), `${fit}: every half size from ${first} to ${last}`);
    for (const row of rows) {
      assert.deepEqual(sizes(await data('shoe-size', { size: row.us, fit })), row, `${fit} US ${row.us}`);
      // The same row is reached from its UK size, which is the US size less a whole number.
      assert.deepEqual(sizes(await data('shoe-size', { size: row.uk, from: 'uk', fit })), row, `${fit} UK ${row.uk}`);
    }
    const table = printed(whole.text, /^US +UK +EU +JP \(cm\)$/);
    assert.deepEqual(table.cells, rows.map((row) => [row.us, row.uk, row.eu, row.jp].map(String)), `${fit}: the printed rows are the data's`);
    assert.deepEqual(table.starred, [], 'nothing is marked when no size was given');
    // The adult charts run to both ends of what the converter takes: the next half size either way is refused.
    if (fit !== 'kids') { await refused({ size: first - 0.5, fit }); await refused({ size: last + 0.5, fit }); }
  }
  // Children's sizes end at 13½, where the adult scale starts: the same last is men's 1.
  assert.equal((await data('shoe-size', { size: 14, fit: 'kids' })).exact.lastCm, (await data('shoe-size', { size: 1, fit: 'men' })).exact.lastCm);

  // With a size: the answer first and unchanged, then the same chart with the row nearest that size marked.
  for (const [args, us] of [[{ size: 9 }, 9], [{ size: 43, from: 'eu', fit: 'women' }, 11], [{ size: 16.2, from: 'foot-cm', fit: 'kids' }, 9.5], [{ size: 23.2 }, 23], [{ size: 1, from: 'us' }, 1]] as [{ size: number; from?: string; fit?: string }, number][]) {
    const alone = await run('shoe-size', args);
    const both = await run('shoe-size', { ...args, chart: true });
    assert.ok(both.text.startsWith(`${alone.text}\n\n`), 'the answer comes first, as it is without the chart');
    const { chart, ...answer } = both.data as Record<string, any>;
    assert.deepEqual(answer, alone.data);
    assert.equal(answer.us, us);
    assert.deepEqual(chart, ((await run('shoe-size', { fit: args.fit ?? 'men' })).data as Record<string, any>).chart);
    const table = printed(both.text, /^US +UK +EU +JP \(cm\)$/);
    assert.deepEqual(table.starred.map((at) => table.cells[at]![0]), [String(us)], 'one row is marked: the answer\'s US size');
  }
  // A size the chart does not list (a child's size past 13½, which the converter takes) gets its own row, marked,
  // and that row too is the answer for the size alone.
  const big = await run('shoe-size', { size: 20, fit: 'kids', chart: true });
  const bigRows = (big.data as Record<string, any>).chart as Record<string, number>[];
  assert.deepEqual(bigRows.at(-1), sizes(await data('shoe-size', { size: 20, fit: 'kids' })));
  assert.equal(bigRows.length, 27);
  assert.match(big.text, /\n20 +19 +39\.5 +25 {2}\*$/);
  // The alias page named for the chart asks for it.
  assert.deepEqual(resolveTool('shoe-size-converter')!.preset, { chart: true });
});

test('ring-size chart: each row is the answer for that size alone, in half sizes over the whole range', async () => {
  const sizes = ({ note: _note, chart: _chart, ...answer }: Record<string, any>) => answer;
  const heading = /^US +UK +EU +JP +diameter mm +circumference mm$/;
  const whole = await run('ring-size', {});
  const rows = (whole.data as Record<string, any>).chart as Record<string, any>[];
  assert.deepEqual(rows.map((row) => row.us), Array.from({ length: 36 }, (_, k) => k / 2), 'every half size from 0 to 17.5');
  for (const row of rows) assert.deepEqual(sizes(await data('ring-size', { size: String(row.us) })), row, `US ${row.us}`);
  // Both ends of what the converter takes: the next half size either way is refused.
  await assert.rejects(run('ring-size', { size: '18' }), /outside the range/);
  await assert.rejects(run('ring-size', { size: '-0.5' }), ToolError);
  const table = printed(whole.text, heading);
  // A size with no UK letter (past Z) or no Japanese size (under 1) is left out of the data, as in the answer, and printed as a dash.
  assert.deepEqual(table.cells, rows.map((row) => [row.us, row.uk ?? '-', row.eu, row.jp ?? '-', row.diameterMm, row.circumferenceMm].map(String)));
  assert.deepEqual(table.starred, []);
  assert.ok(!('uk' in rows[0]!) && !('jp' in rows[0]!) && !('uk' in rows.at(-1)!));

  for (const [args, us] of [[{ size: '7' }, 7], [{ size: 'N½', from: 'uk' }, 7], [{ size: '16.5', from: 'diameter-mm' }, 6], [{ size: '81', from: 'eu' }, 17.5], [{ size: '0' }, 0]] as const) {
    const alone = await run('ring-size', args);
    const both = await run('ring-size', { ...args, chart: true });
    assert.ok(both.text.startsWith(`${alone.text}\n\n`), 'the answer comes first, as it is without the chart');
    const { chart, ...answer } = both.data as Record<string, any>;
    assert.deepEqual(answer, alone.data);
    assert.deepEqual(chart, rows);
    const marked = printed(both.text, heading);
    assert.deepEqual(marked.starred.map((at) => marked.cells[at]![0]), [String(us)], 'one row is marked: the answer\'s US size');
  }
  // A quarter size gets a row of its own, between its neighbours, and it too is the answer for that size alone.
  const quarter = await run('ring-size', { size: '60', from: 'eu', chart: true });
  const quarterRows = (quarter.data as Record<string, any>).chart as Record<string, any>[];
  assert.equal(quarterRows.length, 37);
  assert.deepEqual(quarterRows.slice(18, 21).map((row) => row.us), [9, 9.25, 9.5]);
  assert.deepEqual(quarterRows[19], sizes(await data('ring-size', { size: '9.25' })));
  assert.deepEqual(printed(quarter.text, heading).starred, [19]);
  // Below US 0 (a diameter the converter still takes) no row is the answer's, so none is marked and the chart says nothing of a mark.
  const small = await run('ring-size', { size: '11.2', from: 'diameter-mm', chart: true });
  assert.deepEqual(printed(small.text, heading).starred, []);
  assert.match(small.text, /\n\nRing sizes:\n/);
  assert.deepEqual(resolveTool('ring-size-converter')!.preset, { chart: true });
});

test('todays-date: today follows the time zone', async () => {
  const d = await data('todays-date', { timeZone: 'Pacific/Kiritimati' });
  const expected = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Kiritimati' }).format(new Date());
  assert.equal(d.iso, expected);
  await assert.rejects(runTool(getTool('todays-date')!, { timeZone: 'Mars/Base' }), ToolError);
});
