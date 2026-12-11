import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { nearKey, parsePronunciations } from '../src/engines/everyday/pronounce.ts';
import { runTool } from '../src/registry.ts';
import { wordplayTools } from '../src/tools/wordplay.ts';
import { writingTools } from '../src/tools/writing.ts';

const text = await readFile(new URL('../src/data/cmudict-rhymes.txt', import.meta.url), 'utf8');
const platform = { pronunciations: async () => text, wordList: () => readFile(new URL('../src/data/words.txt', import.meta.url), 'utf8') };

test('the CMU rhyme data reads back with every pronunciation, the main one first', () => {
  assert.match(text, /^# CMU Pronouncing Dictionary .*SHA-256 81917843c7f44ce2b094ac63873c2c7a4cf802040792c455ba3ca406891c3d22/);
  const { byKey, byWord } = parsePronunciations(text);
  assert.equal(byWord.size, 124_904);
  const keys = (word: string) => byWord.get(word)!.map((s) => s.key);
  // Spelled differently, rhyming all the same; spelled alike, not rhyming.
  assert.deepEqual(keys('blue'), ['UW']);
  assert.deepEqual(keys('through'), ['UW']);
  assert.deepEqual(keys('cough'), ['AA F', 'AO F']);
  assert.ok(keys('off').includes('AO F'));
  assert.ok(!keys('though').some((k) => keys('cough').includes(k)));
  // Read as in "red", then as in "reed".
  assert.deepEqual(keys('read'), ['EH D', 'IY D']);
  // From the last stressed vowel, primary or secondary.
  assert.deepEqual(byWord.get('education')!.map((s) => [s.key, s.syllables]), [['EY SH AH N', 4]]);
  // Names are kept but marked; dictionary words are not.
  const uw = byKey.get('UW')!;
  assert.ok(uw.find((r) => r.word === 'blue')!.isWord);
  assert.equal(uw.find((r) => r.word === 'Abreu')!.isWord, false);
  // Near rhymes keep the vowel and the kind of each consonant.
  assert.equal(nearKey('AY T'), nearKey('AY D'));
  assert.notEqual(nearKey('AY T'), nearKey('AY M'));
  assert.notEqual(nearKey('AY T'), nearKey('EY T'));
});

test('rhyme-finder matches by sound, filters by syllables and names, and falls back to spelling', async () => {
  const rhyme = wordplayTools.find((t) => t.id === 'rhyme-finder')!;
  type Found = { method: string; pronunciations: { sound: string; perfect: Record<string, string[]>; near?: Record<string, string[]> }[] };
  const run = async (args: Record<string, unknown>) => (await runTool(rhyme, { limit: 2000, ...args }, platform)).data as Found;
  const blue = await run({ word: 'blue', near: false });
  assert.ok(blue.pronunciations[0]!.perfect['1']!.includes('through'));
  assert.ok(Object.values(blue.pronunciations[0]!.perfect).flat().every((w) => /^[a-z]+$/.test(w)), 'words only by default');
  const cough = await run({ word: 'Cough' });
  assert.ok(cough.pronunciations[1]!.perfect['1']!.includes('off'));
  assert.ok(!Object.values(cough.pronunciations[1]!.perfect).flat().includes('though'));
  const light = await run({ word: 'light', syllables: 2 });
  assert.deepEqual(Object.keys(light.pronunciations[0]!.perfect), ['2']);
  assert.ok(light.pronunciations[0]!.near!['2']!.includes('inside'));
  assert.ok(!light.pronunciations[0]!.near!['2']!.includes('tonight'), 'perfect rhymes are not repeated as near ones');
  const sarah = await run({ word: 'sarah', wordsOnly: false, near: false });
  assert.ok(sarah.pronunciations[0]!.perfect['2']!.includes('Tara'));
  assert.equal((await run({ word: 'glimbight' })).method, 'spelling');
});

test('syllable-counter counts from the dictionary where the spelling rules go wrong', async () => {
  const counter = writingTools.find((t) => t.id === 'syllable-counter')!;
  const { data } = await runTool(counter, { input: "naive orchestra rhythm queue colonel recipe couldn't x-ray" }, platform);
  const { lines, estimated } = data as { lines: { words: { syllables: number }[] }[]; estimated: string[] };
  assert.deepEqual(lines[0]!.words.map((w) => w.syllables), [2, 3, 2, 1, 2, 3, 2, 2]);
  assert.deepEqual(estimated, []);
});
