// Builds src/data/cmudict-rhymes.txt, the sound data behind the rhyme-finder and syllable-counter
// tools, from the CMU Pronouncing Dictionary (BSD licence; see src/data/README.md). Download
// cmudict.dict from https://github.com/cmusphinx/cmudict, then:
//
//   node scripts/build-rhymes.ts <path to cmudict.dict> [output file]
//
// For each pronunciation it keeps only the rhyme sound (the phonemes from the last stressed vowel
// to the end, stress marks removed) and the number of syllables (vowels), grouped by rhyme sound.
// Words written with anything but the letters a to z and inner apostrophes (abbreviations with
// dots, 'cause, x-ray, numbers) are dropped. Words that are not in the ENABLE word list
// (src/data/words.txt), which are mostly names, abbreviations and contractions, are written with a
// capital first letter.
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const [input, output = new URL('../src/data/cmudict-rhymes.txt', import.meta.url).pathname] = process.argv.slice(2);
if (!input) {
  console.error('Usage: node scripts/build-rhymes.ts <cmudict.dict> [output file]');
  process.exit(1);
}

const raw = readFileSync(input);
const sha = createHash('sha256').update(raw).digest('hex');

// The ENABLE list, front-coded (see src/data/README.md): an upper-case letter gives the letters shared with the word before.
// "a" and "I" are words too, though too short for word games.
const enable = new Set<string>(['a', 'i']);
let previous = '';
for (const m of readFileSync(new URL('../src/data/words.txt', import.meta.url), 'utf8').trim().matchAll(/([A-Z])([a-z]*)/g)) {
  previous = previous.slice(0, m[1]!.charCodeAt(0) - 65) + m[2];
  enable.add(previous);
}

const VOWEL = /^(AA|AE|AH|AO|AW|AY|EH|ER|EY|IH|IY|OW|OY|UH|UW)[012]$/;
const groups = new Map<string, Set<string>>();
const seen = new Set<string>();
let entries = 0;
let dropped = 0;
for (const line of raw.toString('utf8').split('\n')) {
  const text = line.replace(/#.*/, '').trim();
  if (text === '') continue;
  const [head, ...phones] = text.split(/\s+/);
  const m = /^([^(]+)(?:\((\d+)\))?$/.exec(head!);
  if (!m) throw new Error(`cannot read "${line}"`);
  entries++;
  const word = m[1]!;
  if (!/^[a-z][a-z']*$/.test(word)) { dropped++; continue; }
  const vowels = phones.map((p, i) => (VOWEL.test(p) ? i : -1)).filter((i) => i >= 0);
  if (vowels.length === 0) { dropped++; continue; }
  // The last vowel with primary or secondary stress; a word with neither (the, a) rhymes from its last vowel.
  const stressed = vowels.filter((i) => /[12]$/.test(phones[i]!));
  const from = stressed.length ? stressed[stressed.length - 1]! : vowels[vowels.length - 1]!;
  const key = phones.slice(from).map((p) => p.replace(/\d$/, '')).join(' ');
  // The first pronunciation listed is the main one; the others are marked with ~.
  const first = !seen.has(word);
  seen.add(word);
  const token = `${enable.has(word) ? word : word[0]!.toUpperCase() + word.slice(1)}${first ? '' : '~'}${vowels.length}`;
  let set = groups.get(key);
  if (!set) groups.set(key, (set = new Set()));
  // A later pronunciation with the same rhyme sound and syllables as the main one adds nothing.
  if (!first && (set.has(token.replace('~', '')))) continue;
  set.add(token);
}

const keys = [...groups.keys()].sort();
const body = keys.map((key) => `${key}\t${[...groups.get(key)!].sort((a, b) => { const x = a.toLowerCase(); const y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; }).join(' ')}`);
const text = `# CMU Pronouncing Dictionary (BSD licence, see cmudict-LICENSE.txt), cmudict.dict SHA-256 ${sha}. Built by scripts/build-rhymes.ts; format in src/data/README.md.\n${body.join('\n')}\n`;
writeFileSync(output, text);
const words = seen.size;
console.log(`${entries} entries, ${dropped} dropped, ${words} words in ${keys.length} rhyme sounds: ${Buffer.byteLength(text)} bytes, ${gzipSync(text, { level: 9 }).length} gzipped -> ${output}`);
