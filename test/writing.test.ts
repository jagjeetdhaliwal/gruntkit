import assert from 'node:assert/strict';
import test from 'node:test';
import { emojiList } from '../src/engines/writing/emoji.ts';
import { kaomojiList } from '../src/engines/writing/kaomoji.ts';
import { syllables } from '../src/engines/writing/words.ts';
import { runTool, type Tool } from '../src/registry.ts';
import { writingTools } from '../src/tools/writing.ts';

const tool = (id: string): Tool => writingTools.find((t) => t.id === id)!;
const run = async (id: string, args: Record<string, unknown>) => runTool(tool(id), args);

test('the emoji list has one entry per emoji, each a real emoji character', () => {
  const list = emojiList();
  assert.ok(list.length > 1300);
  assert.equal(new Set(list.map((e) => e.char)).size, list.length);
  for (const e of list) {
    assert.match(e.char, /^\p{Extended_Pictographic}️?$|^\p{Emoji_Presentation}$/u, e.code);
    // Short names are plain words; some keep capitals ("OK button", "globe showing Europe-Africa").
    assert.match(e.name, /^[\p{L}0-9 '’.,:&()!-]+$/u, e.code);
  }
});

test('remove-emojis removes every listed emoji and keeps the words around it', async () => {
  const input = emojiList().map((e) => `a${e.char}b`).join(' ');
  const { text, data } = await run('remove-emojis', { input, tidySpaces: false });
  assert.equal(text, emojiList().map(() => 'ab').join(' '));
  assert.equal((data as { removed: number }).removed, emojiList().length);
});

test('kaomoji are single lines with a group and search words', () => {
  for (const k of kaomojiList()) {
    assert.ok(!k.face.includes('\n') && k.face.trim() === k.face, k.face);
    assert.ok(k.group && k.words, k.face);
  }
});

test('Braille reads back every printable ASCII character it writes', async () => {
  const printable = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');
  const { text: braille, data } = await run('braille-translator', { input: printable, direction: 'to-braille' });
  // Signs with no UEB form here pass through unchanged, so the round trip is still exact.
  assert.deepEqual((data as { unsupported: string[] }).unsupported, ['`']);
  const { text: back } = await run('braille-translator', { input: braille, direction: 'from-braille' });
  assert.equal(back, printable);
  for (const sample of ['Room 101b', 'The YEAR 2025, not 2024.', 'a-b c/d (e) "f" g\'s']) {
    const there = await run('braille-translator', { input: sample, direction: 'to-braille' });
    assert.equal((await run('braille-translator', { input: there.text, direction: 'from-braille' })).text, sample);
  }
});

test('Braille: a capitals run ending a word takes the word indicator; 100,000 letters are quick', async () => {
  const cap = '⠠';
  const { text } = await run('braille-translator', { input: 'hELLO Hi', direction: 'to-braille' });
  assert.ok(text.startsWith(`⠓${cap}${cap}⠑⠇⠇⠕ ${cap}⠓⠊`), text);
  const started = Date.now();
  const long = await run('braille-translator', { input: 'abcdefghij'.repeat(10_000), direction: 'to-braille' });
  assert.equal([...long.text].length, 100_000);
  assert.ok(Date.now() - started < 3000);
});

test('long text: ASCII banners and handwriting take time in proportion to the text', async () => {
  const started = Date.now();
  const banner = await run('ascii-art-text', { input: 'abcdefghij'.repeat(2_000) });
  assert.equal(banner.text.split('\n').length, 5);
  await assert.rejects(run('text-to-handwriting', { input: 'abcdefghij'.repeat(10_000) }), /more than 30 pages/);
  const hand = await run('text-to-handwriting', { input: 'W'.repeat(200) });
  assert.ok((hand.data as { lines: number }).lines >= 2);
  assert.ok(Date.now() - started < 5000);
});

test('NATO spelling reads back to the same letters and digits', async () => {
  const input = 'QUICK BROWN FOX 0123456789';
  for (const digits of ['plain', 'icao']) {
    const { text } = await run('nato-alphabet', { input, digits });
    assert.equal((await run('nato-alphabet', { input: text, direction: 'read' })).text, input);
  }
});

test('syllable estimates match dictionary counts for common words', () => {
  const words: Record<string, number> = {
    the: 1, one: 1, are: 1, cat: 1, make: 1, makes: 1, jumped: 1, wanted: 2, table: 2, tables: 2, little: 2, people: 2, happy: 2, apple: 2,
    water: 2, yellow: 2, going: 2, being: 2, boxes: 2, pages: 2, lovely: 2, statement: 2, silent: 2, beautiful: 3, happier: 3, family: 3,
    piano: 3, video: 3, banana: 3, computer: 3, important: 3, animal: 3, education: 4, information: 4, university: 5, communication: 5,
  };
  const wrong = Object.entries(words).filter(([word, n]) => syllables(word) !== n).map(([word, n]) => `${word}: ${syllables(word)} not ${n}`);
  assert.deepEqual(wrong, []);
});

test('wrap-text never makes a line longer than the width when words fit', async () => {
  const input = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.';
  for (let width = 12; width <= 60; width += 7) {
    const { text } = await run('wrap-text', { input, width });
    for (const line of text.split('\n')) assert.ok([...line].length <= width, `${width}: ${line}`);
    assert.equal(text.replace(/\n/g, ' '), input);
  }
});

test('split-text chunks cover the whole text in order', async () => {
  const input = Array.from({ length: 200 }, (_, i) => `w${i}`).join(' ');
  const { data } = await run('split-text', { input, size: 37 });
  const chunks = (data as { chunks: string[] }).chunks;
  assert.ok(chunks.every((chunk) => [...chunk].length <= 37));
  assert.equal(chunks.join(' '), input);
});

test('word-cloud draws every word when there is room', async () => {
  const input = Array.from({ length: 80 }, (_, i) => `word${i} `.repeat(1 + (i % 9))).join(' ');
  const { data } = await run('word-cloud', { input, maxWords: 80, seed: 't' });
  const svg = (data as { svg: string }).svg;
  assert.equal((data as { drawn: number }).drawn, 80);
  assert.equal([...svg.matchAll(/<text /g)].length, 80);
});
