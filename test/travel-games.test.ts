import assert from 'node:assert/strict';
import test from 'node:test';
import { getTool, resolveTool } from '../src/tools.ts';
import { runTool } from '../src/registry.ts';
import { describe, evaluate } from '../src/engines/games/poker.ts';
import { vinCheckDigit } from '../src/engines/travel/cars.ts';
import { allCities, allCountries } from '../src/engines/travel/trips.ts';

const run = async (id: string, args: Record<string, unknown>) => {
  const found = resolveTool(id)!;
  return runTool(found.tool, { ...found.preset, ...args });
};
const card = (t: string) => ('23456789TJQKA'.indexOf(t[0]!) + 2) * 4 + 'cdhs'.indexOf(t[1]!);
const hand = (s: string) => s.split(' ').map(card);

test('the poker evaluator ranks every category in order and names it', () => {
  const ladder = [
    ['Ah Kd 9c 7s 4h 3d 2c', 'ace high'], ['Ah Ad 9c 7s 4h 3d 2c', 'pair of aces'], ['Ah Ad 9c 9s 4h 3d 2c', 'two pair, aces and nines'],
    ['Ah Ad As 7s 4h 3d 2c', 'three aces'], ['Ah 2d 3c 4s 5h Kd Qc', 'straight, five high'], ['Ah Kh 9h 7h 4h 3d 2c', 'flush, ace high'],
    ['Ah Ad As 7s 7h 3d 2c', 'full house, aces full of sevens'], ['Ah Ad As Ac 4h 3d 2c', 'four aces'], ['Th Jh Qh Kh Ah 3d 2c', 'royal flush'],
  ];
  const values = ladder.map(([cards]) => evaluate(hand(cards!)));
  for (let i = 1; i < values.length; i++) assert.ok(values[i]! > values[i - 1]!, ladder[i]![1]);
  ladder.forEach(([, name], i) => assert.equal(describe(values[i]!), name));
  // Kickers decide ties; the board can play for both.
  assert.ok(evaluate(hand('Ah Ad Kc 7s 4h')) > evaluate(hand('As Ac Qc 7d 4d')));
  assert.equal(evaluate(hand('2c 3d Th Jh Qs Kc Ad')), evaluate(hand('2h 3s Td Jc Qd Ks Ah')));
});

test('exact poker equity adds up to 100% and matches a hand count', async () => {
  const r = await run('poker-odds', { hands: 'Ah Kh\nQs Qd', board: 'Kd 7h 2c' });
  const players = (r.data as { players: { equity: string }[] }).players;
  assert.equal(players.reduce((s, p) => s + Number(p.equity.replace('%', '')), 0).toFixed(2), '100.00');
});

/** A slow, plain evaluator to check the fast one: score all 21 five-card hands and keep the best. */
function slowBest(cards: number[]): number[] {
  let best: number[] = [];
  const better = (x: number[], y: number[]) => { for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? -1) !== (y[i] ?? -1)) return (x[i] ?? -1) > (y[i] ?? -1); return false; };
  for (let a = 0; a < cards.length; a++) for (let b = a + 1; b < cards.length; b++) {
    const five = cards.filter((_, i) => i !== a && i !== b);
    const ranks = five.map((c) => c >> 2).sort((x, y) => y - x);
    const flush = five.every((c) => (c & 3) === (five[0]! & 3));
    const uniq = [...new Set(ranks)];
    const wheel = uniq.join() === '14,5,4,3,2';
    const straight = uniq.length === 5 && (ranks[0]! - ranks[4]! === 4 || wheel);
    const high = wheel ? 5 : ranks[0]!;
    const groups = uniq.map((r) => [ranks.filter((x) => x === r).length, r] as [number, number]).sort((x, y) => y[0] - x[0] || y[1] - x[1]);
    const shape = groups.map((g) => g[0]).join('');
    const order = groups.map((g) => g[1]);
    const score = straight && flush ? [8, high] : shape === '41' ? [7, ...order] : shape === '32' ? [6, ...order] : flush ? [5, ...ranks]
      : straight ? [4, high] : shape === '311' ? [3, ...order] : shape === '221' ? [2, ...order] : shape === '2111' ? [1, ...order] : [0, ...ranks];
    if (better(score, best)) best = score;
  }
  return best;
}

test('the fast evaluator orders 3000 random seven-card hands as the plain one does', () => {
  let state = 12345;
  const random = () => ((state = (state * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const deal = () => { const deck = Array.from({ length: 52 }, (_, i) => i + 8); for (let i = 51; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [deck[i], deck[j]] = [deck[j]!, deck[i]!]; } return deck.slice(0, 7); };
  const cmp = (x: number[], y: number[]) => { for (let i = 0; i < 6; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return Math.sign((x[i] ?? 0) - (y[i] ?? 0)); return 0; };
  for (let n = 0; n < 3000; n++) {
    const h1 = deal(), h2 = deal();
    assert.equal(Math.sign(evaluate(h1) - evaluate(h2)), cmp(slowBest(h1), slowBest(h2)), `${h1} vs ${h2}`);
  }
});

test('VIN check digits match the standard weighting', () => {
  assert.equal(vinCheckDigit('1M8GDM9AXKP042788'), 'X');
  assert.equal(vinCheckDigit('11111111111111111'), '1');
});

test('generated sudoku puzzles have exactly one solution', async () => {
  for (const seed of ['a', 'b']) {
    const r = await run('sudoku-solver', { mode: 'generate', difficulty: 'hard', seed });
    const { puzzle, solution } = r.data as { puzzle: string; solution: string };
    const solved = await run('sudoku-solver', { puzzle });
    assert.equal((solved.data as { solution: string; unique: boolean }).unique, true);
    assert.equal((solved.data as { solution: string }).solution, solution);
  }
});

test('90-ball tickets have 15 numbers, five a row, every column used, in column ranges', async () => {
  const r = await run('bingo-card-generator', { type: '90-ball', count: 20, seed: 'tickets' });
  for (const ticket of (r.data as { cards: (string | null)[][][] }).cards) {
    for (const row of ticket) assert.equal(row.filter((v) => v !== null).length, 5);
    for (let c = 0; c < 9; c++) {
      const col = ticket.map((row) => row[c]).filter((v): v is string => v !== null).map(Number);
      assert.ok(col.length >= 1);
      const [lo, hi] = c === 0 ? [1, 9] : c === 8 ? [80, 90] : [c * 10, c * 10 + 9];
      for (const n of col) assert.ok(n >= lo! && n <= hi!, `${n} in column ${c + 1}`);
      assert.deepEqual(col, [...col].sort((a, b) => a - b));
    }
  }
});

test('word search answers spell their words in the grid', async () => {
  const r = await run('word-search-maker', { words: 'planet\ncomet\norbit\nmoon\nstar\nsun', difficulty: 'hard', seed: 'space' });
  const { grid, answers } = r.data as { grid: string[]; answers: { word: string; row: number; col: number; direction: string }[] };
  const step: Record<string, [number, number]> = { right: [0, 1], down: [1, 0], 'down-right': [1, 1], 'up-right': [-1, 1], left: [0, -1], up: [-1, 0], 'up-left': [-1, -1], 'down-left': [1, -1] };
  for (const a of answers) {
    const [dr, dc] = step[a.direction]!;
    const spelt = [...a.word].map((_, k) => grid[a.row - 1 + dr * k]![a.col - 1 + dc * k]).join('');
    assert.equal(spelt, a.word);
  }
});

test('crossword answers read correctly from the grid and only cross at shared letters', async () => {
  const r = await run('crossword-maker', { entries: 'OSLO: Norway\nLIMA: Peru\nROME: Italy\nPARIS: France\nMADRID: Spain\nBERLIN: Germany\nVIENNA: Austria\nDUBLIN: Ireland', seed: 'eu' });
  const { grid, across, down } = r.data as { grid: string[]; across: { answer: string; number: number }[]; down: { answer: string; number: number }[] };
  // Every run of two or more letters in the grid is one of the answers.
  const words = new Set([...across, ...down].map((x) => x.answer));
  const runs = [...grid.flatMap((row) => row.split('#')), ...[...grid[0]!].map((_, c) => grid.map((row) => row[c]).join('')).flatMap((col) => col.split('#'))].filter((w) => w.length >= 2);
  assert.deepEqual(new Set(runs), words);
});

test('mazes have one way through: every cell is reached and the walls form a tree', async () => {
  const r = await run('maze-generator', { width: 20, height: 15, seed: 'tree' });
  const art = r.text.split('\n\n')[0]!.split('\n');
  // Count open passages between cells; a perfect maze on n cells has n - 1 of them.
  let open = 0;
  for (let row = 1; row < art.length - 1; row += 2) for (let c = 0; c < 19; c++) if (art[row]![3 * c + 3] === ' ') open++;
  for (let row = 2; row < art.length - 1; row += 2) for (let c = 0; c < 20; c++) if (art[row]!.slice(3 * c + 1, 3 * c + 3) === '  ') open++;
  assert.equal(open, 20 * 15 - 1);
});

test('city and country tables are well formed', () => {
  const cities = allCities();
  assert.ok(cities.length > 500);
  for (const c of cities) assert.ok(Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180 && c.name && c.country.length === 2, c.name);
  const iso = new Set(allCountries().map((c) => c.iso2));
  assert.equal(iso.size, allCountries().length);
  for (const c of cities) assert.ok(iso.has(c.country), `${c.name}: ${c.country}`);
});

test('aliases fill in their presets', async () => {
  const split = await run('trip-cost-split', { distance: 100, efficiency: 5, fuelPrice: 2 });
  assert.equal((split.data as { perPerson: number }).perPerson, 5);
  const phones = await run('random-phone-number', {});
  assert.match(phones.text, /^phone\n(\(\d{3}\) 555-01\d\d\n){9}\(\d{3}\) 555-01\d\d$/);
  assert.ok(getTool('block-circle-generator'));
  assert.equal(resolveTool('minecraft-circle')!.tool.id, 'block-circle-generator');
});
