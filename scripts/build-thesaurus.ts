// Builds src/data/wordnet.txt, the data behind the thesaurus tool, from WordNet 3.1
// (Princeton University; WordNet licence, see src/data/wordnet-LICENSE.txt and src/data/README.md).
// Get the database files from the WordNet 3.1 "dict" folder (wn3.1.dict.tar.gz from
// https://wordnet.princeton.edu/download/current-version, https://wordnetcode.princeton.edu/wn3.1.dict.tar.gz).
// The dict/ folder of the wordnet-db npm package holds the same data and index files but not the
// exception lists (*.exc), which this script needs too. Then:
//
//   node scripts/build-thesaurus.ts <path to the dict folder> [output file]
//
// It keeps, for every synset (a set of words with one meaning): its part of speech, its words,
// its definition with the example sentences, and three kinds of links: antonyms, "similar to"
// (between adjectives) and the broader term (hypernym). Each word keeps its sense rank from the
// index files, so the meanings of a word are listed most common first, as WordNet orders them.
// After the synsets come WordNet's exception lists (noun.exc, verb.exc, adj.exc, adv.exc): the
// irregular forms its "morphy" maps to their base forms, such as mice to mouse and went to go.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const [dir, output = new URL('../src/data/wordnet.txt', import.meta.url).pathname] = process.argv.slice(2);
if (!dir) {
  console.error('Usage: node scripts/build-thesaurus.ts <WordNet dict folder> [output file]');
  process.exit(1);
}

const POS = [['noun', 'n'], ['verb', 'v'], ['adj', 'a'], ['adv', 'r']] as const;
const hash = createHash('sha256');

interface Synset { key: string; pos: string; words: string[]; gloss: string; links: [string, string][] }
const synsets: Synset[] = [];
const byKey = new Map<string, number>();

for (const [file] of POS) {
  const raw = readFileSync(join(dir, `data.${file}`));
  hash.update(raw);
  for (const line of raw.toString('latin1').split('\n')) {
    if (line === '' || line.startsWith('  ')) continue; // the licence header
    const [head, ...glossParts] = line.split(' | ');
    const fields = head!.trim().split(' ');
    const offset = fields[0]!;
    const type = fields[2]!; // n, v, a, s (satellite adjective), r
    const count = parseInt(fields[3]!, 16);
    const words: string[] = [];
    let at = 4;
    for (let i = 0; i < count; i++, at += 2) words.push(fields[at]!.replace(/\([a-z]+\)$/, '').replace(/_/g, ' '));
    const pointers = Number(fields[at++]);
    const links: [string, string][] = [];
    for (let i = 0; i < pointers; i++, at += 4) {
      const symbol = fields[at]!;
      const target = `${fields[at + 2] === 's' ? 'a' : fields[at + 2]}${fields[at + 1]}`;
      const kind = symbol === '!' ? '!' : symbol === '&' ? '&' : symbol === '@' || symbol === '@i' ? '@' : undefined;
      if (kind && !links.some(([k, t]) => k === kind && t === target)) links.push([kind, target]);
    }
    const pos = type === 's' ? 'a' : type;
    const key = `${pos}${offset}`;
    byKey.set(key, synsets.length);
    synsets.push({ key, pos, words, gloss: glossParts.join(' | ').trim(), links });
  }
}

// Sense ranks: index.<pos> lists each lemma's synsets most frequent first.
const rank = new Map<string, number>(); // "<synset key> <lemma>" -> 1-based rank
for (const [file, pos] of POS) {
  const raw = readFileSync(join(dir, `index.${file}`));
  hash.update(raw);
  for (const line of raw.toString('latin1').split('\n')) {
    if (line === '' || line.startsWith('  ')) continue;
    const fields = line.trim().split(' ');
    const lemma = fields[0]!.replace(/_/g, ' ');
    const senses = Number(fields[2]);
    const offsets = fields.slice(-senses);
    offsets.forEach((offset, i) => rank.set(`${pos}${offset} ${lemma}`, i + 1));
  }
}

// Synset numbers in base 36, in file order (nouns, verbs, adjectives, adverbs).
const id = (key: string) => {
  const n = byKey.get(key);
  if (n === undefined) throw new Error(`no synset ${key}`);
  return n.toString(36);
};
const clean = (text: string) => text.replace(/[\t\n]/g, ' ').replace(/\s+/g, ' ');
const lines = synsets.map((s) => {
  const words = s.words.map((word) => {
    const r = rank.get(`${s.key} ${word.toLowerCase()}`);
    return r && r > 1 ? `${word}~${r.toString(36)}` : word;
  });
  return `${s.pos}\t${words.join('|')}\t${clean(s.gloss)}\t${s.links.map(([kind, target]) => `${kind}${id(target)}`).join(' ')}`;
});

// Irregular forms: "=" and the part of speech, the form, then its base forms joined by "|".
const exceptions: string[] = [];
for (const [file, pos] of POS) {
  const raw = readFileSync(join(dir, `${file}.exc`));
  hash.update(raw);
  for (const line of raw.toString('latin1').split('\n')) {
    const [form, ...bases] = line.trim().split(' ');
    if (!form || bases.length === 0) continue;
    exceptions.push(`=${pos}\t${form.replace(/_/g, ' ')}\t${bases.map((b) => b.replace(/_/g, ' ')).join('|')}`);
  }
}

const sha = hash.digest('hex');
const text = `# WordNet 3.1 (Princeton University; WordNet licence, see wordnet-LICENSE.txt). Data, index and exception files SHA-256 ${sha}. Built by scripts/build-thesaurus.ts; format in src/data/README.md.\n${lines.join('\n')}\n${exceptions.join('\n')}\n`;
writeFileSync(output, text);
console.log(`${synsets.length} synsets, ${exceptions.length} irregular forms: ${Buffer.byteLength(text)} bytes, ${gzipSync(text, { level: 9 }).length} gzipped -> ${output}`);
