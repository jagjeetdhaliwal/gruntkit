import assert from 'node:assert/strict';
import test from 'node:test';
import { seedOrder } from '../src/engines/everyday/bracket.ts';
import { ELEMENTS } from '../src/engines/everyday/elements.ts';
import { SYMBOLS } from '../src/engines/everyday/symbols.ts';
import { runTool, type Tool } from '../src/registry.ts';
import { everydayTools } from '../src/tools/everyday.ts';

const tool = (id: string): Tool => everydayTools.find((t) => t.id === id)!;
const names = (n: number) => Array.from({ length: n }, (_, i) => `P${i + 1}`).join('\n');

test('secret santa never pairs anyone with themselves or an excluded person, for many seeds', async () => {
  for (let s = 0; s < 60; s++) {
    const { data } = await runTool(tool('secret-santa'), { names: names(7), exclusions: 'P1: P2\nP3: P4, P5', seed: `s${s}`, oneCircle: s % 2 === 0 });
    const pairs = (data as { pairs: { giver: string; receiver: string }[] }).pairs;
    assert.equal(new Set(pairs.map((p) => p.receiver)).size, 7, 'everyone receives once');
    for (const { giver, receiver } of pairs) {
      assert.notEqual(giver, receiver);
      const pair = [giver, receiver].sort().join('-');
      assert.ok(!['P1-P2', 'P3-P4', 'P3-P5'].includes(pair), `${giver} -> ${receiver} is excluded both ways`);
    }
    if (s % 2 === 0) {
      // One loop: following the arrows from P1 visits everyone before coming back.
      const next = new Map(pairs.map((p) => [p.giver, p.receiver]));
      let at = 'P1';
      for (let i = 0; i < 6; i++) { at = next.get(at)!; assert.notEqual(at, 'P1'); }
      assert.equal(next.get(at), 'P1');
    }
  }
});

test('teams differ in size by at most one', async () => {
  for (const [n, teams] of [[10, 3], [7, 7], [9, 2], [12, 5]] as const) {
    const { data } = await runTool(tool('team-generator'), { names: names(n), teams, seed: 'x' });
    const sizes = (data as { teams: { members: string[] }[] }).teams.map((t) => t.members.length);
    assert.equal(sizes.reduce((a, b) => a + b), n);
    assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, `${n} into ${teams}: ${sizes}`);
  }
  const { data } = await runTool(tool('team-generator'), { names: names(10).split('\n').map((p, i) => `${p}, ${i}`).join('\n'), teams: 3, ratings: true, seed: 'y' });
  const sizes = (data as { teams: { members: string[] }[] }).teams.map((t) => t.members.length).sort();
  assert.deepEqual(sizes, [3, 3, 4]);
});

test('brackets seed 1 and 2 apart, and round robins pair everyone exactly once', async () => {
  assert.deepEqual(seedOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
  assert.deepEqual(seedOrder(16).slice(0, 4), [1, 16, 8, 9]);
  for (const n of [2, 3, 5, 9, 16, 17]) {
    const knockout = await runTool(tool('tournament-bracket'), { teams: names(n) });
    assert.equal((knockout.data as { matches: number }).matches, n - 1, `${n} teams need ${n - 1} knockout matches`);
    const league = await runTool(tool('tournament-bracket'), { teams: names(n), type: 'round-robin' });
    const rounds = (league.data as { rounds: { matches: { match: number | null; a: string; b: string }[] }[] }).rounds;
    const seen = new Set<string>();
    for (const round of rounds) {
      const playing = round.matches.filter((m) => m.match !== null).flatMap((m) => [m.a, m.b]);
      assert.equal(new Set(playing).size, playing.length, 'nobody plays twice in a round');
      for (const m of round.matches.filter((x) => x.match !== null)) seen.add([m.a, m.b].sort().join('-'));
    }
    assert.equal(seen.size, (n * (n - 1)) / 2);
  }
});

test('element data: 118 elements whose configurations hold Z electrons', () => {
  assert.equal(ELEMENTS.length, 118);
  const core: Record<string, number> = { He: 2, Ne: 10, Ar: 18, Kr: 36, Xe: 54, Rn: 86 };
  for (const element of ELEMENTS) {
    const [, coreSymbol, rest] = /^(?:\[(\w+)\] )?(.*)$/.exec(element.configuration)!;
    const electrons = (coreSymbol ? core[coreSymbol]! : 0) + rest!.split(' ').reduce((sum, part) => sum + Number(/\d[spdf](\d+)/.exec(part)![1]), 0);
    assert.equal(electrons, element.number, element.symbol);
    assert.ok(element.mass > 0, element.symbol);
  }
  // Masses rise with atomic number except for the well-known inversions.
  const inversions = ELEMENTS.slice(1).filter((e, i) => e.mass < ELEMENTS[i]!.mass).map((e) => e.symbol);
  assert.deepEqual(inversions, ['K', 'Ni', 'I', 'Pa', 'Np', 'Am', 'Hs']);
  assert.equal(new Set(ELEMENTS.map((e) => e.symbol)).size, 118);
});

test('symbols: one character or emoji each, and no repeats within a group', () => {
  const groups = new Map<string, Set<string>>();
  for (const entry of SYMBOLS) {
    assert.ok([...entry.char].length <= 2, entry.name);
    const seen = groups.get(entry.group) ?? new Set();
    assert.ok(!seen.has(entry.char), `${entry.char} twice in ${entry.group}`);
    seen.add(entry.char);
    groups.set(entry.group, seen);
  }
});

test('glitch text removes back to the input', async () => {
  const input = 'Glitch me, café 123!';
  for (const seed of ['a', 'b', 'c']) {
    const glitched = (await runTool(tool('glitch-text'), { input, seed, middle: true, intensity: 8 })).text;
    assert.notEqual(glitched, input);
    assert.equal((await runTool(tool('glitch-text-remover'), { input: glitched })).text, input);
  }
});

test('the ENABLE word list decodes to 172,823 sorted lower-case words', async () => {
  const { readFile } = await import('node:fs/promises');
  const { decodeWords } = await import('../src/engines/everyday/words.ts');
  const words = decodeWords(await readFile(new URL('../src/data/words.txt', import.meta.url), 'utf8'));
  assert.equal(words.length, 172_823);
  assert.deepEqual(words.slice(0, 3), ['aa', 'aah', 'aahed']);
  assert.equal(words[words.length - 1], 'zyzzyvas');
  assert.ok(words.every((w, i) => /^[a-z]+$/.test(w) && (i === 0 || words[i - 1]! < w)));
});

test('the baby-name data reads back whole and consistent', async () => {
  const { readFile } = await import('node:fs/promises');
  const { parseBabyNames } = await import('../src/engines/everyday/baby-names.ts');
  const data = parseBabyNames(await readFile(new URL('../src/data/baby-names.txt', import.meta.url), 'utf8'));
  assert.deepEqual([data.first, data.last, data.minTotal, data.top, data.records.length], [1880, 2025, 1000, 1000, 13_635]);
  const span = data.last - data.first + 1;
  for (const sex of ['F', 'M'] as const) {
    assert.equal(data.births[sex].length, span);
    for (let i = 0; i < span; i++) {
      const counts = data.records.filter((r) => r.sex === sex).map((r) => r.counts[i]!).filter((n) => n > 0);
      // The kept names never add up to more births than the year had, and a year always has some.
      const kept = counts.reduce((a, b) => a + b, 0);
      assert.ok(kept > 0 && kept <= data.births[sex][i]!, `${sex} ${data.first + i}`);
    }
  }
  for (const record of data.records) {
    assert.match(record.name, /^[A-Z][a-z]+$/);
    assert.equal(record.counts.reduce((a, b) => a + b, 0), record.total);
  }
  assert.equal(data.byName.get('mary')![0]!.total, 4_141_481);
});

test('the baby-name explorer ranks with ties sharing a rank and filters by letters, length and trend', async () => {
  const { babyNames, parseBabyNames } = await import('../src/engines/everyday/baby-names.ts');
  // A tiny made-up data set in the same format: 2000 to 2010, two thresholds of 2.
  const b = (n: number) => n.toString(36);
  const text = [
    '@years 2000 2010 2 2',
    `@births F ${Array(11).fill(b(100)).join(',')}`,
    `@births M ${Array(11).fill(b(100)).join(',')}`,
    `Ada|F|0|${b(10)},,,,,,,,,,${b(30)}`,
    `Bea|F|0|${b(20)},,,,,,,,,,${b(30)}`,
    `Cy|F|0|${b(40)},,,,,,,,,,${b(5)}`,
    `Dot|F|a|${b(5)}`,
  ].join('\n');
  const parsed = parseBabyNames(text);
  assert.equal(parsed.records.length, 4);
  const run = (args: Record<string, unknown>) => babyNames.run({ name: '', sex: 'female', year: 2010, startsWith: '', length: 0, trend: 'any', limit: 10, ...args }, { babyNames: async () => text });
  const all = await run({});
  assert.equal(all.text, "Top girls' names, 2010\n1  Ada  30\n1  Bea  30\n-  Cy    5\n-  Dot   5\n\nA rank of \"-\" is below the top 2; there the list holds only names with at least 2 births in all.");
  assert.equal((await run({ trend: 'falling' })).text, "Girls' names falling since 2000, 2010\n-  Cy  5  -88%\n\nA rank of \"-\" is below the top 2; there the list holds only names with at least 2 births in all.");
  assert.equal((await run({ trend: 'rising', length: 3, startsWith: 'd' })).text, "Girls' names starting with \"D\", 3 letters, rising since 2000, 2010\n-  Dot  5  new\n\nA rank of \"-\" is below the top 2; there the list holds only names with at least 2 births in all.");
});
