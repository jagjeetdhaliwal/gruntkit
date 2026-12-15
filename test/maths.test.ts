import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exactValue, qRecurring, readQ } from '../src/engines/calc/exact-expr.ts';
import { qText } from '../src/engines/calc/exact.ts';
import { factorise } from '../src/engines/calc/numeric.ts';
import { normalCdf, normalQuantile, normalSf } from '../src/engines/calc/probability.ts';
import { getTool, runTool, ToolError } from '../src/index.ts';
import { exactDecimals, normalise, quadrature, runTogether, SYMBOLIC_STOPPED, syntaxProblem } from '../src/engines/calc/cas.ts';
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
  // 2e+x is 2*e + x: nerdamer reads "2e+" as a number in scientific notation with no digits and makes it 0.2.
  assert.equal(normalise('2e+x'), '2*e+x');
  assert.equal(normalise('x-1.5e-(y)'), 'x-1.5*e-(y)');
  assert.equal(normalise('2e+3x + 1e-2'), '2e+3x + 1e-2');
  assert.equal(normalise('x2e+y'), 'x2e+y');
});

test('symbolic maths: what is wrong with the way an expression is written is said in plain words', () => {
  const problems: [text: string, problem: string | undefined][] = [
    ['x^2*sin(x)', undefined], ['2x(x+1)(x-1)', undefined], ['2 pi x', undefined], ['-x^-2 + +3', undefined], ['x!! + 3!', undefined], ['sin x + sqrt 2', undefined], ['1e3x + .5 + 5.', undefined], ['((x))', undefined],
    ['x 2', '"x 2" has two values with nothing between them; put an operator such as * between them'],
    ['hello world 12', '"world 12" has two values with nothing between them; put an operator such as * between them'],
    ['2 3', '"2 3" has two values with nothing between them; put an operator such as * between them'],
    ['pi.5', '"pi.5" has two values with nothing between them; put an operator such as * between them'],
    ['sin.5', '"sin.5" has two values with nothing between them; put an operator such as * between them'],
    ['1..2', '"1..2" is not a number'], ['x.y', '"." is not a number'], ['2.5.1+x', '"2.5.1" is not a number'],
    ['x+*2', '"+*" has two operators with no value between them'], ['x^^2', '"^^" has two operators with no value between them'], ['x / * y', '"/ *" has two operators with no value between them'],
    ['*x', 'it starts with "*", which needs a value before it'], ['(^2)', '"^" straight after "(" has no value before it'],
    ['x+', 'it ends with "+", which needs a value after it'], ['x^', 'it ends with "^", which needs a value after it'], ['x*-', 'it ends with "-", which needs a value after it'],
    ['(x', 'a "(" is never closed'], ['sin((x+1)', 'a "(" is never closed'], ['((x', '2 of its "(" are never closed'],
    ['x)', 'there is a ")" with no "(" before it'], ['(x))+(1', 'there is a ")" with no "(" before it'],
    ['()', 'the brackets "()" have nothing in them'], ['sin()', 'the brackets "sin()" have nothing in them'], ['7()', 'the brackets "()" have nothing in them'],
    ['(x+)', '"+" has no value after it, before the ")"'], ['!x', '"!" needs a value before it'], ['x*!', '"!" needs a value before it'],
    ['sin^2(x)', '"sin" is a function and needs a value in brackets after it, as in sin(x); write a power after the brackets, as in sin(x)^2'],
    ['x*cos', '"cos" is a function and needs a value in brackets after it, as in cos(x)'], ['log + 1', '"log" is a function and needs a value in brackets after it, as in log(x)'],
  ];
  for (const [text, problem] of problems) assert.equal(syntaxProblem(text), problem, text);
  assert.throws(() => normalise('x+*2', 'lower limit'), { name: 'ToolError', message: 'The lower limit is not a well-formed expression: "+*" has two operators with no value between them' });
});

test('symbolic maths: nothing the algebra library says or throws is passed on', async () => {
  const P = 'The expression is not a well-formed expression: ';
  const NO_VALUE = 'The expression is undefined: a function in it is used where it has no value, as tan is at pi/2 or a factorial at -1';
  const OWN = (word: string) => `"${word}" cannot stand before a value in the expression: the algebra engine reads it as a function or operator of its own; write ${word}*... to multiply, or use another name`;
  // Each of these left the tool as the library's own error, or a TypeError from inside it, before.
  const refusals: [id: string, args: Record<string, unknown>, message: string][] = [
    ['derivative-calculator', { expression: 'hello world 12' }, `${P}"world 12" has two values with nothing between them; put an operator such as * between them`],
    ['integral-calculator', { expression: '0--pi.5', variable: 'a' }, `${P}"pi.5" has two values with nothing between them; put an operator such as * between them`],
    ['simplify-expression', { expression: '2 3', operation: 'expand' }, `${P}"2 3" has two values with nothing between them; put an operator such as * between them`],
    ['limit-calculator', { expression: 'e 2', approaches: '3!' }, `${P}"e 2" has two values with nothing between them; put an operator such as * between them`],
    ['derivative-calculator', { expression: 'csc(0)+t-a^(0)', variable: 't', order: 2 }, NO_VALUE],
    ['integral-calculator', { expression: 'tan(atanh(-1))' }, NO_VALUE],
    ['limit-calculator', { expression: 'atanh(cos(0))', variable: 't', approaches: 'sin(1)', direction: 'right' }, NO_VALUE],
    ['simplify-expression', { expression: '(-1)!' }, NO_VALUE],
    ['integral-calculator', { expression: '100in-f-x', variable: 'a' }, '"in" cannot be a name in the expression: the algebra engine reads it as an operator; use another name'],
    ['derivative-calculator', { expression: 'x in y' }, '"in" cannot be a name in the expression: the algebra engine reads it as an operator; use another name'],
    ['derivative-calculator', { expression: 'not x' }, OWN('not')],
    ['derivative-calculator', { expression: 'step x' }, OWN('step')],
    ['simplify-expression', { expression: 't and -x' }, '"and" cannot be a name in the expression: the algebra engine reads it as a function or operator of its own; use another name'],
    ['simplify-expression', { expression: '0^0+x' }, 'The expression is undefined: it raises 0 to the power 0'],
    ['simplify-expression', { expression: '100000!' }, 'The expression cannot be worked with: a number in it is too large or too long to work with (such as the factorial of a number over 25000, or a power with thousands of digits), or it nests too deeply'],
    ['derivative-calculator', { expression: 'x*2^(1e-4000)' }, 'The expression cannot be worked with: a number in it is too large or too long to work with (such as the factorial of a number over 25000, or a power with thousands of digits), or it nests too deeply'],
    ['derivative-calculator', { expression: 'tan(x)', at: 'pi/2' }, 'The derivative, sec(x)^2, is not defined at x = pi/2: a function in it has no value there'],
    ['derivative-calculator', { expression: 'x^2', at: '1/0' }, 'The point is undefined: it divides by zero'],
    // Past the reading: the library stops partway through its own working.
    ['integral-calculator', { expression: 'acosh(x)/x^sqrt(3)^2*x' }, 'The algebra engine could not integrate this expression, so no answer is given'],
  ];
  for (const [id, args, message] of refusals) {
    await assert.rejects(runTool(getTool(id)!, args), (error: unknown) => error instanceof ToolError && error.message === message, `${id} ${JSON.stringify(args)}`);
  }
  // A worker that fails for a reason of its own (here, a job it has no code for) says so in fixed words, not Node's.
  await assert.rejects(nodeSymbolic('unknown' as never, {}), { name: 'ToolError', message: SYMBOLIC_STOPPED });
  // What reads as plain algebra still does, and what the library misread is read right.
  assert.equal((await data('derivative-calculator', { expression: 'alpha beta', variable: 'alpha' })).result, 'beta');
  assert.equal((await data('derivative-calculator', { expression: 'sin x' })).result, 'cos(x)');
  assert.equal((await data('derivative-calculator', { expression: '2e+x' })).result, '1');
  assert.equal((await data('derivative-calculator', { expression: '2 pi x' })).input, '2 pi x');
});

test('symbolic maths: a function name run into what it applies to is refused, and a word that only starts like one is a name', async () => {
  const said = (name: string, meant: string) => `"${name}" would be read as a single name, not as ${meant}; write ${meant} if that is what it means, or use a different name`;
  // Refused: the function's name, then digits and at most one letter, pi or the variable in use; the variable may come in front.
  const refused: [name: string, variable: string | undefined, meant: string][] = [
    ['sinx', 'x', 'sin(x)'], ['cosx', 'x', 'cos(x)'], ['lnx', 'x', 'ln(x)'], ['sqrtx', 'x', 'sqrt(x)'], ['sinhx', 'x', 'sinh(x)'], ['arcsinx', 'x', 'arcsin(x)'], ['log10x', 'x', 'log10(x)'],
    ['sin2x', 'x', 'sin(2x)'], ['sin2', 'x', 'sin(2)'], ['cbrt8', 'x', 'cbrt(8)'], ['tanpi', 'x', 'tan(pi)'], ['sin2pi', 'x', 'sin(2pi)'],
    ['sina', 'x', 'sin(a)'], ['cosB', 'x', 'cos(B)'], ['sintheta', 'theta', 'sin(theta)'], ['xlnx', 'x', 'x*ln(x)'], ['xsin2x', 'x', 'x*sin(2x)'], ['pix', 'x', 'pi*x'],
    // With no variable in use (simplify, and a point or a bound), the rule is the same without its two clauses about the variable.
    ['sinx', undefined, 'sin(x)'], ['ln2', undefined, 'ln(2)'],
    // An English word is a name until its last letter is the variable in use.
    ['cost', 't', 'cos(t)'], ['sink', 'k', 'sin(k)'], ['logs', 's', 'log(s)'],
  ];
  for (const [name, variable, meant] of refused) {
    assert.equal(runTogether(name, variable), meant, `${name} with ${variable}`);
    assert.equal(syntaxProblem(`2*${name} + 1`, variable), said(name, meant), name);
  }
  // Names: a function's own name, a longer tail, a word, and a name that has a function's letters inside it.
  const names: [name: string, variable: string | undefined][] = [
    ['sink', 'x'], ['cost', 'x'], ['tangent', 'x'], ['login', 'x'], ['cost', undefined], ['logs', 'x'], ['tank', 't'], ['expo', 'x'], ['cosine', 'x'], ['sinxy', 'x'], ['sintheta', 'x'],
    ['sinh', 'x'], ['log10', 'x'], ['ln', 'x'], ['pi', 'x'], ['e', 'x'], ['alpha', 'x'], ['x1', 'x'], ['sin_x', 'x'], ['casino', 'x'], ['using', 'x'], ['pix', 't'], ['pie', 'x'],
  ];
  for (const [name, variable] of names) {
    assert.equal(runTogether(name, variable), undefined, `${name} with ${variable}`);
    if (!['sinh', 'log10', 'ln'].includes(name)) assert.equal(syntaxProblem(`2*${name} + 1`, variable), undefined, name);
  }
  // In the tools: the wrong answer (d/dx of sinx was 0) is a refusal that offers what was meant, and names still work.
  const P = 'The expression is not a well-formed expression: ';
  const refusals: [id: string, args: Record<string, unknown>, message: string][] = [
    ['derivative-calculator', { expression: 'sinx' }, P + said('sinx', 'sin(x)')],
    ['derivative-calculator', { expression: 'x^2*lnx' }, P + said('lnx', 'ln(x)')],
    ['derivative-calculator', { expression: 'cost + t', variable: 't' }, P + said('cost', 'cos(t)')],
    ['integral-calculator', { expression: 'xcosx' }, P + said('xcosx', 'x*cos(x)')],
    ['integral-calculator', { expression: 'x', lower: '0', upper: 'sqrt2' }, `The upper limit is not a well-formed expression: ${said('sqrt2', 'sqrt(2)')}`],
    ['limit-calculator', { expression: 'sin2x/x', approaches: '0' }, P + said('sin2x', 'sin(2x)')],
    ['simplify-expression', { expression: 'sinx^2 + cosx^2' }, P + said('sinx', 'sin(x)')],
  ];
  for (const [id, args, message] of refusals) {
    await assert.rejects(runTool(getTool(id)!, args), (error: unknown) => error instanceof ToolError && error.message === message, `${id} ${JSON.stringify(args)}`);
  }
  assert.equal((await data('derivative-calculator', { expression: 'sink*x + cost' })).result, 'sink');
  assert.equal((await data('derivative-calculator', { expression: 'tangent*t^2 + login', variable: 't' })).result, '2t*tangent');
  assert.equal((await data('derivative-calculator', { expression: 'sin x + sinh(x)' })).result, 'cos(x)+cosh(x)');
  assert.equal((await data('simplify-expression', { expression: 'cost + cost' })).result, '2cost');
});

test('symbolic maths: the two bugs of the algebra library that refused valid input are stepped round, and 0^0 stays undefined', async () => {
  // A decimal is the exact fraction it is written as; nothing else in the text is touched.
  const exact: [string, string][] = [
    ['0.5', '(1/2)'], ['2.50', '(5/2)'], ['.5', '(1/2)'], ['5.', '5'], ['1.0', '1'], ['0.0', '0'], ['1.5e-3', '(3/2000)'], ['1e3', '1000'], ['2.5e2', '250'], ['3.14159', '(314159/100000)'],
    ['12', '12'], ['x1 + log10(x)', 'x1 + log10(x)'], ['2e+x', '2e+x'], ['0.1+0.2*x^0.5', '(1/10)+(1/5)*x^(1/2)'], ['-0.5^0', '-(1/2)^0'],
  ];
  for (const [text, fraction] of exact) assert.equal(exactDecimals(text), fraction, text);

  // nerdamer throws a TypeError for a base with a decimal in it raised to a power that comes to 0. Each is 1 (by hand: a^0 = 1 for a ≠ 0).
  const simplified: [string, string][] = [
    ['0.5^0', '1'], ['2.5^0+x', 'x+1'], ['-0.5^0', '-1'], ['2^0.5^0', '2'], ['0.5^(x-x)', '1'], ['3*(0.5*x)^0', '3'], ['sqrt(0.25)^0', '1'], ['(x+0.5)^(1-1)', '1'], ['5e-1^0*y', 'y'],
  ];
  for (const [expression, result] of simplified) assert.equal((await data('simplify-expression', { expression })).result, result, expression);
  assert.equal((await data('simplify-expression', { expression: 'ln(csc(0.5^0))', operation: 'factor' })).result, 'ln(csc(1))');
  // What was typed is still what is shown, and decimals that never met the bug are left as they were.
  const typed = await data('derivative-calculator', { expression: '0.5^0*x^2' });
  assert.deepEqual([typed.input, typed.result], ['0.5^0*x^2', '2x']);
  assert.equal((await data('derivative-calculator', { expression: '0.5*x^2' })).result, 'x');
  // The same bug inside the engine's own working: the slope of 0.5^x at 0 is ln 0.5, and was reported as not defined there.
  const slope = await data('derivative-calculator', { expression: '0.5^x', at: '0' });
  assert.equal(slope.value, '-ln(2)');
  assert.ok(Math.abs(slope.decimal - Math.log(0.5)) < 1e-11);
  assert.equal((await data('limit-calculator', { expression: '(x+0.5)^x', approaches: '0' })).result, '1');
  assert.equal((await data('integral-calculator', { expression: '2.5^0*x', lower: '0', upper: '2' })).result, '2');
  // 0^0 has no value however its 0 is written, and stays refused.
  for (const expression of ['0.0^0', '0^0.0', '(0.5-0.5)^0', '0.0^(1-1)+x']) {
    await assert.rejects(runTool(getTool('simplify-expression')!, { expression }), { name: 'ToolError', message: 'The expression is undefined: it raises 0 to the power 0' }, expression);
  }

  // nerdamer cannot write LaTeX for a power with atanh of a variable in its exponent. The answers, by the chain rule with d/dx atanh x = 1/(1 - x²):
  const first = await runTool(getTool('derivative-calculator')!, { expression: 'e^atanh(x)' });
  assert.equal(first.text, 'd/dx [e^atanh(x)] = e^atanh(x)/(-x^2+1)\nLaTeX: \\frac{d}{dx}\\left[e^{\\operatorname{artanh}\\left(x\\right)}\\right] = \\frac{e^{\\operatorname{artanh}\\left(x\\right)}}{-x^{2}+1}\nExact, by nerdamer, and checked numerically at 4 points.');
  assert.equal((await data('derivative-calculator', { expression: '2^atanh(x)' })).result, '2^atanh(x)*ln(2)/(-x^2+1)');
  assert.equal((await data('derivative-calculator', { expression: 'x^atanh(x)' })).result, 'x^atanh(x)(ln(x)/(-x^2+1)+atanh(x)/x)');
  assert.equal((await data('derivative-calculator', { expression: 'e^(2*artanh(x))' })).result, '2e^(2atanh(x))/(-x^2+1)');
  assert.equal((await data('limit-calculator', { expression: 'e^atanh(x)', approaches: '0' })).result, '1');
  assert.equal((await data('simplify-expression', { expression: 'e^atanh(x)*e^atanh(x)' })).result, 'e^(2atanh(x))');
  // atanh where the library always could write it is printed as before, and an expression with another inverse hyperbolic function in it too.
  assert.equal((await data('derivative-calculator', { expression: 'atanh(x)' })).latex, '\\frac{1}{-x^{2}+1}');
  assert.equal((await data('derivative-calculator', { expression: 'e^atanh(x)+asinh(x)' })).result, '1/sqrt(x^2+1)+e^atanh(x)/(-x^2+1)');
  // Where it stops inside its own working (it cannot integrate such a power), the job is run on atanh written as the logarithm it is, and says so.
  const integral = await runTool(getTool('integral-calculator')!, { expression: 'e^atanh(x)' });
  assert.equal((integral.data as { input: string; found: boolean }).input, 'e^(ln((1+x)/(1-x))/2)');
  assert.equal((integral.data as { found: boolean }).found, false);
  assert.match(integral.text!, /no closed form found[\s\S]*\natanh\(u\) was written as ln\(\(1\+u\)\/\(1-u\)\)\/2, which is the same function: the algebra engine could not work with atanh here\.$/);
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
