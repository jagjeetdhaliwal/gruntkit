// Regression tests for the by-hand review of the random, puzzle and money tools
// (test/manual/batches/tools-utilities-13.json): what the probe cases cannot check.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { OFFENSIVE, isOffensive } from '../src/engines/everyday/offensive.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args, await nodePlatform());
};

test('random-word never draws a word on the blocklist, from either pool, over many seeds', async () => {
  for (const common of [true, false]) {
    for (let s = 0; s < 60; s++) {
      // Short words and every first letter in turn, where the list's words cluster.
      const startsWith = 'abcdfghknprstwy'[s % 15]!;
      const r = await call('random-word', { count: 100, minLength: 3, maxLength: 7, startsWith, common, seed: `seed-${s}` });
      const words = (r.data as { words: string[] }).words;
      assert.ok(words.length > 0);
      assert.deepEqual(words.filter(isOffensive), [], `seed-${s}, starts with ${startsWith}, common ${common}`);
    }
  }
  // Without a first letter too.
  for (let s = 0; s < 40; s++) {
    const words = ((await call('random-word', { count: 100, seed: `plain-${s}` })).data as { words: string[] }).words;
    assert.deepEqual(words.filter(isOffensive), []);
  }
});

test('the blocklist is whole lower-case words, and leaves clean words that contain them alone', () => {
  for (const word of OFFENSIVE) assert.match(word, /^[a-z]+$/);
  for (const word of ['class', 'assess', 'scrap', 'shell', 'hello', 'cocktail', 'spice', 'title', 'sussex', 'therapist', 'grape']) assert.equal(isOffensive(word), false, word);
});

test('grid puzzles keep their lines on the page', () => {
  for (const id of ['maze-generator', 'bingo-card-generator', 'word-search-maker', 'crossword-maker', 'sudoku-solver']) {
    assert.equal(getTool(id)!.engine.display?.pre, true, id);
  }
});

test('bingo word cards wrap phrases onto at most three lines that fit their square', async () => {
  const words = ['Someone mentions the weather', 'Lets take this offline', 'Can you see my screen', 'Kid appears', 'You are on mute', 'Sorry, I was on mute',
    'Can everyone hear me', 'Dog barks', 'Frozen screen', 'Who just joined', 'Lets circle back', 'I have a hard stop', 'Ping me after', 'Pneumonoultramicroscopicsilicovolcanoconiosis',
    'Next slide please', 'Camera off', 'Echo', 'Typo in the chat', 'Late joiner', 'Wifi drops', 'Someone eats lunch on camera', 'Background noise', 'Shares the wrong screen',
    'Talking over each other', 'Any other business'];
  const svg = ((await call('bingo-card-generator', { type: 'words', count: 2, words: words.join('\n'), seed: 'meeting' })).data as { svg: string }).svg;
  const cell = 96;
  // Verdana's widths (the widest common sans) for the letters used, in em; others count as wide.
  const em: Record<string, number> = { ' ': 0.35, ',': 0.36, a: 0.6, b: 0.62, c: 0.52, d: 0.62, e: 0.6, f: 0.35, g: 0.62, h: 0.63, i: 0.27, j: 0.34, k: 0.59, l: 0.27, m: 0.97, n: 0.63, o: 0.61, p: 0.62, r: 0.43, s: 0.52, t: 0.39, u: 0.63, v: 0.59, w: 0.82, x: 0.59, y: 0.59, z: 0.53 };
  const width = (text: string) => [...text].reduce((sum, ch) => sum + (em[ch] ?? 0.8), 0);
  let seen = 0;
  for (const [, size, inner] of svg.matchAll(/<text [^>]*font-size="([\d.]+)">((?:<tspan[^>]*>[^<]*<\/tspan>)+)<\/text>/g)) {
    const lines = [...inner!.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]!);
    assert.ok(lines.length >= 1 && lines.length <= 3, inner);
    for (const line of lines) assert.ok(width(line) * Number(size) <= cell - 8, `"${line}" at ${size}px fits`);
    assert.ok(lines.length * Number(size) * 1.2 <= cell, 'the lines fit the height');
    seen++;
  }
  assert.equal(seen, 48, 'every phrase square but the free spaces');
  assert.match(svg, /<tspan[^>]*>Someone<\/tspan><tspan[^>]*>mentions<\/tspan><tspan[^>]*>the weather<\/tspan>/);
});
