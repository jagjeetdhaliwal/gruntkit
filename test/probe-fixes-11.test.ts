// Regression tests for fix batch 11 of the probe findings (test/probe/cases).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args, await nodePlatform());
};
const text = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).text;
const data = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).data as Record<string, any>;
const refuses = async (id: string, args: Record<string, unknown>, message?: RegExp) => {
  await assert.rejects(call(id, args), (error: Error) => error.name === 'ToolError' && (!message || message.test(error.message)));
};

// ------------------------------------------------------------ slow sums and Infinity

test('drop chance sums thousands of binomial terms quickly', async () => {
  const started = Date.now();
  const d = await data('drop-chance', { chance: '1/2000', tries: 10_000_000, drops: 5000 });
  assert.ok(Date.now() - started < 3000, 'answers in well under the probe time limit');
  // Python, lgamma per term: 0.5018820411887753
  assert.equal(d.chanceOfAtLeast5000, '50.1882%');
});

// ------------------------------------------------------------ secret Santa without backtracking

const people = (n: number) => Array.from({ length: n }, (_, i) => `P${i}`);

test('secret Santa refuses an impossible draw at once and says who cannot be matched', async () => {
  const names = people(500);
  const started = Date.now();
  await refuses('secret-santa', { names: names.join('\n'), exclusions: names.slice(0, -1).map((x) => `${x}: P499`).join('\n'), mutual: false, seed: 's' }, /nobody may give to P499/);
  await refuses('secret-santa', { names: 'Ada\nBob\nCyd', exclusions: 'Ada: Bob' }, /Ada and Bob \(2\) may only give to Cyd \(1\)/);
  // Two groups that may only give within themselves: a draw exists, a single loop does not.
  const split = names.map((x, i) => `${x}: ${names.filter((_, j) => (i < 250) !== (j < 250)).join(', ')}`).join('\n');
  await refuses('secret-santa', { names: names.join('\n'), exclusions: split, mutual: false, oneCircle: true, seed: 's' }, /may only give to each other/);
  assert.ok(Date.now() - started < 5000, 'refused without a long search');
});

test('secret Santa draws a hard but possible draw without backtracking', async () => {
  const names = people(500);
  const exclusions = names.map((x, i) => `${x}: ${Array.from({ length: 300 }, (_, k) => `P${(i + 1 + k) % 500}`).join(', ')}`).join('\n');
  const { pairs } = await data('secret-santa', { names: names.join('\n'), exclusions, mutual: false, seed: 's' });
  assert.equal(new Set(pairs.map((p: { receiver: string }) => p.receiver)).size, 500);
  for (const { giver, receiver } of pairs) {
    const ahead = (Number(receiver.slice(1)) - Number(giver.slice(1)) + 500) % 500;
    assert.ok(ahead === 0 ? false : ahead > 300, `${giver} → ${receiver} is allowed`);
  }
});

// ------------------------------------------------------------ implausible bodies

test('BMI refuses a height no person has, and spots metres typed as centimetres', async () => {
  await refuses('bmi-calculator', { weight: 70, height: 1.75 }, /50 to 280 cm.*looks like metres: 1\.75 m is 175 cm/);
  await refuses('bmi-calculator', { weight: 150, height: 5.9, units: 'imperial' }, /looks like feet/);
  await refuses('bmi-calculator', { weight: 7000, height: 175 }, /2 to 650 kg/);
  assert.equal((await data('bmi-calculator', { weight: 70, height: 175 })).bmi, 22.8571428571);
  assert.equal((await data('bmi-calculator', { weight: 18.5, height: 100 })).bmi, 18.5);
});

test('calorie calculator refuses bodies that give a negative BMR', async () => {
  await refuses('calorie-calculator', { sex: 'female', weightKg: 1, heightCm: 1, age: 100 }, /50 to 280 cm/);
  await refuses('calorie-calculator', { sex: 'female', weightKg: 2, heightCm: 50, age: 120 }, /-428\.5 kcal/);
  await refuses('calorie-calculator', { sex: 'male', weightKg: 80, heightCm: 180, age: 300 }, /oldest/);
  assert.equal((await data('calorie-calculator', { sex: 'female', weightKg: 60, heightCm: 165, age: 25 })).bmr, 1345); // 1345.25 in whole kcal
});

// ------------------------------------------------------------ puzzles

test('crossword keeps a hyphenated answer whole, as letters only, and says so', async () => {
  const r = await call('crossword-maker', { entries: 'ICE-CREAM: dessert\nCREAM: dairy', seed: 'x' });
  assert.match(r.text, /dessert \(8\): ICECREAM/);
  assert.match(r.text, /ICE-CREAM is entered as ICECREAM/);
  // A line without a colon still splits at a dash.
  assert.match(await text('crossword-maker', { entries: 'OSLO - Capital of Norway\nLIMA-Peru', seed: 'x' }), /Peru \(4\): LIMA/);
});

test('word search lists a word with no letters A to Z instead of dropping it', async () => {
  const r = await call('word-search-maker', { words: 'cat\nΑλφα', seed: 'p' });
  assert.match(r.text, /skipped, no letters A to Z to hide: Αλφα/);
  assert.deepEqual((r.data as Record<string, unknown>).notLatin, ['Αλφα']);
  await refuses('word-search-maker', { words: 'Αλφα\nБета' }, /Latin alphabet/);
});

test('macro note lists shares in plain English', async () => {
  assert.match(await text('macro-calculator', { calories: 2000, split: 'custom', proteinPercent: 0, carbPercent: 100, fatPercent: 0 }), /The protein, carbohydrate and fat shares are outside/);
});

test('money amounts too large to print are refused or written in full', async () => {
  const rates = JSON.stringify({ base: 'EUR', date: '2026-01-02', rates: { USD: 1.1, JPY: 160.5 } });
  await refuses('currency-converter', { amount: 1e308, from: 'USD', to: 'JPY', rates }, /10\^15/);
  assert.match(await text('currency-converter', { amount: 1e15, from: 'USD', to: 'JPY', rates }), /1,000,000,000,000,000 USD = /);
  const t = await text('inflation-by-country', { country: 'USA', amount: 1e21, fromYear: 2020, toYear: 2023 });
  assert.match(t, /^1,000,000,000,000,000,000,000\.00 in 2020 is worth 1,177,\d{3},/);
  assert.doesNotMatch(t, /undefined|e\+/);
});

test('multiplication table refuses multipliers that overflow', async () => {
  await refuses('multiplication-table', { tables: '1000000', from: 1e308, to: 1e308 }, /1,000,000/);
  assert.match(await text('multiplication-table', { tables: '7', from: 1, to: 3 }), /7 × 3 = 21/);
});
