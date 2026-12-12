import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { applyAll, segments } from '../src/engines/language/grammar.ts';
import { words } from '../src/engines/language/spelling.ts';
import { parseWordNet } from '../src/engines/language/thesaurus.ts';
import { BERGAMOT_VERSION, MODEL_FILES, PAIRS, route } from '../src/engines/language/translate-models.ts';
import { SPELL_LANGUAGES } from '../src/engines/language/dictionaries.ts';
import { nodeGrammar, nodeSpellDictionary } from '../src/node/language.ts';
import { runTool } from '../src/registry.ts';
import { languageTools } from '../src/tools/language.ts';

const tool = (id: string) => languageTools.find((t) => t.id === id)!;

test('the WordNet data reads back: every synset, with words indexed by sense rank', async () => {
  const text = await readFile(new URL('../src/data/wordnet.txt', import.meta.url), 'utf8');
  assert.match(text, /^# WordNet 3\.1 \(Princeton University; WordNet licence/);
  const wn = parseWordNet(text);
  assert.equal(wn.synsets.length, 117_791);
  // "bank" as a noun: the sloping land first, the money business second, as WordNet orders them.
  const nouns = wn.index.get('bank')!.filter((s) => wn.synsets[s.id]!.pos === 'n').sort((a, b) => a.rank - b.rank);
  assert.match(wn.synsets[nouns[0]!.id]!.gloss, /^sloping land/);
  assert.match(wn.synsets[nouns[1]!.id]!.gloss, /^a financial institution/);
});

test('the spell checker reads words, skipping addresses and words with digits, and accepts listed words', async () => {
  assert.deepEqual(words("Don't mail me@example.com or see https://x.io/a-b; well-known R2D2 café").map((w) => w.word), ["Don't", 'mail', 'or', 'see', 'well-known', 'café']);
  const spell = tool('spell-checker');
  const platform = { spellDictionary: nodeSpellDictionary };
  const result = await runTool(spell, { input: 'Teh NASA HTTPX gizmoz', ignore: 'gizmoz' }, platform);
  assert.deepEqual((result.data as { misspellings: { word: string }[] }).misspellings.map((m) => m.word), ['Teh']);
  const caps = await runTool(spell, { input: 'HTTPX', ignoreCaps: false }, platform);
  assert.equal((caps.data as { count: number }).count, 1);
  // Lines and columns count code points from the start of each line.
  const placed = await runTool(spell, { input: 'yes\n😀 Teh a\nfine Teh', suggestions: 0 }, platform);
  assert.deepEqual((placed.data as { misspellings: { line: number; column: number }[] }).misspellings.map((m) => [m.line, m.column]), [[2, 3], [3, 6]]);
  // A 100,000-letter word and 100,000 characters of addresses are checked quickly.
  const started = Date.now();
  const long = await runTool(spell, { input: 'abcdefghij'.repeat(10_000) }, platform);
  assert.equal((long.data as { count: number }).count, 1);
  await runTool(spell, { input: `${'x'.repeat(50_000)}@${'y'.repeat(50_000)} ${'ab1 '.repeat(20_000)}` }, platform);
  assert.ok(Date.now() - started < 5000);
  // Every listed dictionary is installed.
  for (const code of Object.keys(SPELL_LANGUAGES)) {
    const { aff, dic } = await nodeSpellDictionary(code);
    assert.ok(aff.length > 100 && dic.length > 10_000, code);
  }
});

test('the grammar fixes apply from the end, skipping overlaps and keeping offsets right', () => {
  const text = 'This is an test and and more.';
  const fixed = applyAll(text, [
    { start: 8, end: 10, kind: 'x', message: '', suggestions: [{ kind: 'replace', text: 'a' }] },
    { start: 16, end: 23, kind: 'x', message: '', suggestions: [{ kind: 'replace', text: 'and' }] },
    { start: 19, end: 23, kind: 'x', message: '', suggestions: [{ kind: 'remove', text: '' }] },
    { start: 24, end: 28, kind: 'x', message: '', suggestions: [] },
  ]);
  assert.equal(fixed, 'This is a test and more.');
  assert.equal(applyAll('ab', [{ start: 0, end: 1, kind: 'x', message: '', suggestions: [{ kind: 'insert-after', text: '!' }] }]), 'a!b');
});

test('the grammar checker leaves out runs over 100 characters and cuts long text at paragraphs', () => {
  const long = 'x'.repeat(5000);
  assert.deepEqual(segments(`One two. ${long} Three.`), { pieces: [[0, 9], [5009, 5016]], skipped: 1 });
  assert.deepEqual(segments(long), { pieces: [], skipped: 1 });
  const paragraph = `${'word '.repeat(1000)}\n\n`;
  const { pieces } = segments(paragraph.repeat(10));
  assert.ok(pieces.length > 1 && pieces.every(([start, end]) => end - start <= 20_000));
  assert.equal(pieces[0]![0], 0);
  pieces.slice(1).forEach(([start], i) => assert.equal(start, pieces[i]![1]));
});

test('Harper is restarted after a check that makes it fail, so later checks still work', async () => {
  const grammar = nodeGrammar();
  const options = { dialect: 'american', markdown: false } as const;
  // A 5,000-letter word makes Harper's WebAssembly abort (the tool itself never sends one).
  await assert.rejects(grammar.check('abcdefghij'.repeat(500), options), /restarted/);
  const lints = await grammar.check('This is an test.', options);
  assert.deepEqual(lints.map((lint) => [lint.start, lint.end]), [[8, 10]]);
});

test('the translation models: routes through English, and the browser runtime matches the installed package', async () => {
  assert.deepEqual(route('en', 'es'), ['enes']);
  assert.deepEqual(route('de', 'fr'), ['deen', 'enfr']);
  assert.deepEqual(route('fr', 'fr'), []);
  assert.equal(MODEL_FILES.length, 15, 'two pairs share each vocabulary');
  assert.ok(Object.values(PAIRS).every((files) => files.map((f) => f.part).join() === 'model,lex,vocab'));
  const pkg = JSON.parse(await readFile(new URL('../node_modules/@browsermt/bergamot-translator/package.json', import.meta.url), 'utf8')) as { version: string };
  assert.equal(pkg.version, BERGAMOT_VERSION);
  // Without a translator (no models here), the tool says what it needs instead of failing.
  await assert.rejects(runTool(tool('translator-offline'), { input: 'Hello', to: 'de' }, {}), /needs "translator" support/);
  await assert.rejects(runTool(tool('translator-offline'), { input: 'x'.repeat(20_001) }, {}), /the most is 20,000/);
});
