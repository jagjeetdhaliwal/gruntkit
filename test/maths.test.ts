import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exactValue, qRecurring, readQ } from '../src/engines/calc/exact-expr.ts';
import { qText } from '../src/engines/calc/exact.ts';
import { factorise } from '../src/engines/calc/numeric.ts';
import { normalCdf, normalQuantile, normalSf } from '../src/engines/calc/probability.ts';
import { getTool, runTool, ToolError } from '../src/index.ts';
import { normalise, quadrature } from '../src/engines/calc/cas.ts';
import { nodeSymbolic } from '../src/node/symbolic.ts';

const data = async (id: string, args: Record<string, unknown>) => (await runTool(getTool(id)!, args)).data as Record<string, any>;
const rejects = (id: string, args: Record<string, unknown>) => assert.rejects(runTool(getTool(id)!, args), ToolError, `${id} ${JSON.stringify(args)}`);

test('exact expressions: fractions, powers, roots and the names they refuse', () => {
  assert.equal(qText(exactValue('2^-3 + 1/8')), '1/4');
  assert.equal(qText(exactValue('8^(2/3)')), '4');
  assert.equal(qText(exactValue('-2^2')), '-4');
  assert.equal(qText(exactValue('2^3^2')), '512');
  assert.equal(qText(exactValue('mod(-7, 3)')), '2');
  assert.equal(qText(exactValue('3n + 1', { n: readQ('2/3', 'n') })), '3');
  assert.throws(() => exactValue('pi'), ToolError);
  assert.throws(() => exactValue('10^10^10'), /too large/);
  assert.equal(qText(readQ('1 1/2', 'x')), '3/2');
  assert.equal(qText(readQ('12.5%', 'x')), '1/8');
  assert.equal(qText(readQ('0.1(6)', 'x')), '1/6');
  assert.equal(qText(readQ('6.02 × 10^2', 'x')), '602');
  assert.equal(qRecurring(readQ('1/7', 'x')), '0.(142857)');
  assert.equal(qRecurring(readQ('-5/4', 'x')), '-1.25');
});

test('factorise: every product of found primes gives the number back', () => {
  let seed = 12345;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
  for (let i = 0; i < 200; i++) {
    const n = BigInt(next()) * BigInt(next()) + 2n;
    const { factors, unfactored } = factorise(n);
    assert.equal(unfactored, 1n, String(n));
    assert.equal(factors.reduce((acc, f) => acc * f.prime ** BigInt(f.power), 1n), n);
  }
  // Two 10-digit primes need Pollard's rho.
  const { factors } = factorise(1000000007n * 9999999967n);
  assert.deepEqual(factors.map((f) => f.prime), [1000000007n, 9999999967n]);
});

test('square-root-calculator: digits agree with integer square roots', async () => {
  for (const n of [2, 3, 10, 99, 12345]) {
    const result = await data('square-root-calculator', { value: String(n), digits: 30 });
    const digits = String(result.decimal).replace('.', '').replace(/^0+/, '');
    assert.equal(digits.length, 30);
    // floor(√n × 10^k) from BigInt arithmetic
    const k = 30 - String(Math.floor(Math.sqrt(n))).length;
    const target = BigInt(n) * 10n ** BigInt(2 * k);
    let x = 1n << BigInt(target.toString(2).length);
    for (;;) { const y = (x + target / x) / 2n; if (y >= x) break; x = y; }
    while (x * x > target) x--;
    const rounded = ((target * 4n) > (2n * x + 1n) ** 2n) ? x + 1n : x;
    assert.equal(digits, rounded.toString(), String(n));
  }
  assert.equal((await data('square-root-calculator', { value: '128', index: 7 })).exact, '2');
  await rejects('square-root-calculator', { value: '2', index: 1 });
});

test('rounding-calculator: every method on halves and negatives', async () => {
  const all = (value: string) => data('rounding-calculator', { value, places: 0 }).then((d) => d.allMethods);
  assert.deepEqual(await all('2.5'), { 'half-up': '3', 'half-even': '2', 'half-down': '2', up: '3', down: '2', ceiling: '3', floor: '2' });
  assert.deepEqual(await all('-2.5'), { 'half-up': '-3', 'half-even': '-2', 'half-down': '-2', up: '-3', down: '-2', ceiling: '-2', floor: '-3' });
  assert.deepEqual(await all('3.5'), { 'half-up': '4', 'half-even': '4', 'half-down': '3', up: '4', down: '3', ceiling: '4', floor: '3' });
  assert.equal((await data('rounding-calculator', { value: '1.005', places: 2 })).result, '1.01'); // exact, unlike 1.005.toFixed(2)
  assert.equal((await data('rounding-calculator', { value: '7.3', nearest: '1/4' })).result, '7.25');
});

test('significant-figures: counting rules and arithmetic', async () => {
  const count = async (input: string) => (await data('significant-figures', { input })).figures;
  assert.deepEqual(await Promise.all(['5', '0.5', '50', '50.', '50.0', '0.0050', '1.0e-3', '100.010', '6.02 × 10^23'].map(count)), [1, 1, 1, 2, 3, 2, 2, 6, 3]);
  assert.equal((await data('significant-figures', { input: '4.0 / 3' })).result, '1');
  assert.equal((await data('significant-figures', { input: '(1.21 + 3.0) * 2.000' })).result, '8.4');
});

test('the normal distribution is accurate in both tails', () => {
  // Values from mpmath at 30 digits.
  const cases: [number, number][] = [[0, 0.5], [1, 0.841344746068543], [-3, 0.00134989803163009], [-6, 9.86587645037698e-10], [-8.5, 9.47953482220332e-18]];
  for (const [z, p] of cases) assert.ok(Math.abs(normalCdf(z) - p) <= 1e-14 * Math.max(p, 1e-300) + 1e-16, `Φ(${z})`);
  for (const z of [-7, -2.2, -0.3, 0.3, 2.2, 7]) assert.ok(Math.abs(normalSf(z) - normalCdf(-z)) <= 1e-15, `symmetry at ${z}`);
  for (const p of [1e-12, 0.001, 0.025, 0.3, 0.5, 0.9, 0.999999]) assert.ok(Math.abs(normalCdf(normalQuantile(p)) - p) <= 1e-14 * Math.min(p, 1 - p) + 1e-16, `quantile ${p}`);
});

test('cubic-solver: roots satisfy the equation', async () => {
  for (const input of ['x^4 - 10x^2 + 9', '3x^3 + 2x^2 - 7x + 2', 'x^6 - 1', '(x - 1/3)(x + 5)(x - 2)^2', 'x^3 - 3x + 1']) {
    const result = await data('cubic-solver', { input });
    const coefficients = (result.coefficients as string[]).map((c) => { const [n, d = '1'] = c.split('/'); return Number(n) / Number(d); });
    for (const root of result.realRoots as number[]) {
      const value = coefficients.reduce((acc, c) => acc * root + c, 0);
      assert.ok(Math.abs(value) < 1e-8, `${input} at ${root}`);
    }
  }
  assert.equal((await data('cubic-solver', { input: '(x - 1/3)(x + 5)(x - 2)^2' })).factored, '(1/3)(3x - 1)(x - 2)^2(x + 5)');
  assert.equal((await data('cubic-solver', { input: 'x^6 - 1' })).realRoots.length, 2);
  await rejects('cubic-solver', { input: 'x^11 + 1' });
  await rejects('cubic-solver', { input: 'sin(x)' });
});

test('matrix-calculator: A × A⁻¹ = I, and rank of singular matrices', async () => {
  const a = '2 -1 0 3; 1 4 2 0; 0 1/2 3 1; 5 0 1 1';
  const inverse = (await data('matrix-calculator', { a, operation: 'inverse' })).result as string[][];
  const product = (await data('matrix-calculator', { a, operation: 'multiply', b: inverse.map((row) => row.join(' ')).join('; ') })).result;
  assert.deepEqual(product, [['1', '0', '0', '0'], ['0', '1', '0', '0'], ['0', '0', '1', '0'], ['0', '0', '0', '1']]);
  assert.equal((await data('matrix-calculator', { a: '1 2 3; 2 4 6; 1 1 1', operation: 'rank' })).rank, 2);
  assert.equal((await data('matrix-calculator', { a: '0 1; 1 0' })).determinant, '-1');
  await rejects('matrix-calculator', { a: '1 2; 3', operation: 'transpose' });
  await rejects('matrix-calculator', { a: '1 2 3; 4 5 6', operation: 'determinant' });
});

test('triangle-calculator: every case agrees with the sides it was built from', async () => {
  const sss = await data('triangle-calculator', { a: 5, b: 7, c: 9 });
  for (const args of [{ a: 5, b: 7, C: sss.C }, { A: sss.A, B: sss.B, c: 9 }, { a: 5, A: sss.A, B: sss.B }]) {
    const solved = await data('triangle-calculator', args);
    assert.ok(Math.abs(solved.a - 5) < 1e-9 && Math.abs(solved.b - 7) < 1e-9 && Math.abs(solved.c - 9) < 1e-9, JSON.stringify(args));
  }
  await rejects('triangle-calculator', { A: 30, B: 60, C: 90 });
  await rejects('triangle-calculator', { a: 1, b: 10, A: 60 });
});

test('binary-calculator and big numbers stay exact at any length', async () => {
  const ones = '1'.repeat(200);
  assert.equal((await data('binary-calculator', { a: ones, b: '1' })).result, `1${'0'.repeat(200)}`);
  assert.equal((await data('big-number-calculator', { input: '(10^50 + 1)^2' })).result, `1${'0'.repeat(49)}2${'0'.repeat(49)}1`);
  assert.equal((await data('big-number-calculator', { input: '1/3', decimals: 5 })).decimal, '0.33333');
});

test('symbolic maths: input is normalised and anything outside algebra is refused', () => {
  assert.equal(normalise('2π·x² + ln(x)'), '2pi*x^2 + log(x)');
  assert.equal(normalise('arctan(x)**3'), 'atan(x)^3');
  assert.throws(() => normalise('x; drop'), ToolError);
  assert.throws(() => normalise('setVar(x)'), /not a function/);
  assert.throws(() => normalise('f(1,2)'), ToolError);
});

test('symbolic maths: the quadrature check is accurate and refuses what does not settle', () => {
  assert.ok(Math.abs(quadrature((x) => x ** 20, 0, 1)!.value - 1 / 21) < 1e-13);
  assert.ok(Math.abs(quadrature((x) => Math.exp(-x * x), 0, 1)!.value - 0.746824132812427) < 1e-13);
  assert.equal(quadrature((x) => 1 / x, -1, 1), undefined);
});

test('symbolic maths: a job that runs away is stopped in its worker, with no answer', async () => {
  // nerdamer's two-sided search wrongly finds 0 here (the limit is 1/30); the numerical check refuses
  // that, and the one-sided searches then run on and on.
  const started = Date.now();
  await assert.rejects(nodeSymbolic('limit', { expression: '(sin(tan(x))-tan(sin(x)))/x^7', variable: 'x', approaches: '0', direction: 'both' }), /stopped and no answer is given/);
  assert.ok(Date.now() - started < 15_000);
  // A normal job through the same worker path.
  assert.equal(((await nodeSymbolic('derivative', { expression: 'x^2', variable: 'x', order: 1, at: '' })).data as { result: string }).result, '2x');
});

test('symbolic maths: antiderivatives take ln of an absolute value where the argument can be negative', async () => {
  const integral = async (expression: string) => (await data('integral-calculator', { expression })) as { result: string; latex: string };
  assert.deepEqual(await integral('1/x'), { input: '1/x', variable: 'x', found: true, result: 'ln|x|', latex: '\\ln\\left|x\\right|' });
  assert.equal((await integral('tan(x)')).result, 'ln|sec(x)|');
  assert.equal((await integral('1/(x^2-1)')).latex, '\\frac{\\ln\\left|x-1\\right|}{2}-\\frac{\\ln\\left|x+1\\right|}{2}');
  // No bars where the argument is never negative, or where the integrand is real only for a positive one.
  assert.equal((await integral('2x/(x^2+1)')).result, 'ln(x^2+1)');
  assert.equal((await integral('ln(x)')).result, '-x+x*ln(x)');
  // Definite integrals are unchanged.
  assert.equal(((await data('integral-calculator', { expression: '1/x', lower: '1', upper: 'e' })) as { result: string }).result, '1');
});
