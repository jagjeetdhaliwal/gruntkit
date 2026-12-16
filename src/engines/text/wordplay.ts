// Word games and generators: Pig Latin, leetspeak, random letters and sentences,
// usernames and fantasy names. Every generator takes a seed so a draw can be repeated.
import { ToolError, type Engine } from '../../registry.ts';
import { randomSource } from '../design/util.ts';
import { seedOf } from '../games/puzzles.ts';
import { graphemes } from './shared.ts';

const seedParam = { type: 'string', default: '', description: 'Any text; the same seed and settings give the same result. Empty picks a random seed, which is reported.' } as const;

const whole = (value: number, name: string, min: number, max: number) => {
  if (!Number.isInteger(value) || value < min || value > max) throw new ToolError(`"${name}" must be a whole number from ${min} to ${max}`);
  return value;
};

const pick = <T>(list: readonly T[], random: () => number): T => list[Math.floor(random() * list.length)]!;
const words = (text: string) => text.trim().split(/\s+/);

/** Give `word` the capitalisation of `like`: Title, UPPER or lower. */
function caseLike(like: string, word: string): string {
  const letters = like.replace(/[^\p{L}]/gu, '');
  if (letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return word.toUpperCase();
  if (/^\p{Lu}/u.test(letters)) return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  return word.toLowerCase();
}

// ---------------------------------------------------------------- Pig Latin

function pigWord(word: string, vowelSuffix: string): string {
  // Letters are whole graphemes, judged by their base letter: é is a vowel, ç a consonant.
  const letters = graphemes(word.toLowerCase());
  const base = letters.map((g) => g.normalize('NFD')[0]!);
  const vowel = (i: number) => 'aeiou'.includes(base[i]!) || (base[i] === 'y' && i > 0);
  let i = 0;
  while (i < letters.length && !vowel(i)) i++;
  // "qu" travels together: queen -> eenquay, square -> aresquay.
  if (i > 0 && i < letters.length && base[i] === 'u' && base[i - 1] === 'q') i++;
  const lower = letters.join('');
  const out = i === 0 ? `${lower}${vowelSuffix}` : i >= letters.length ? `${lower}ay` : `${letters.slice(i).join('')}${letters.slice(0, i).join('')}ay`;
  return caseLike(word, out);
}

export const pigLatin: Engine = {
  id: 'pig-latin',
  params: {
    input: { type: 'text', required: true, description: 'English text to turn into Pig Latin.' },
    vowelSuffix: { type: 'enum', values: ['way', 'yay', 'ay', 'hay'], default: 'way', description: 'What is added to words that start with a vowel: "apple" becomes appleway, appleyay, appleay or applehay. Playground versions differ.', asWritten: true },
  },
  run({ input, vowelSuffix }) {
    let changed = 0;
    // A word is Latin letters (with their accents) and inner apostrophes, straight or curly (don't, don’t);
    // everything else is kept as it is.
    const text = String(input).replace(/\p{Script=Latin}[\p{Script=Latin}\p{M}]*(?:['\u2019]\p{Script=Latin}[\p{Script=Latin}\p{M}]*)*/gu, (word) => {
      changed++;
      const bare = word.replace(/['\u2019]/g, '');
      return pigWord(bare, vowelSuffix);
    });
    return { text, data: { text, words: changed } };
  },
};

// ---------------------------------------------------------------- leetspeak

const LEET_BASIC: Record<string, string> = { a: '4', e: '3', i: '1', o: '0', s: '5', t: '7' };
const LEET_MORE: Record<string, string> = { ...LEET_BASIC, b: '8', g: '9', l: '1', z: '2' };
const LEET_FULL: Record<string, string> = {
  a: '4', b: '8', c: '(', d: '|)', e: '3', f: '|=', g: '6', h: '#', i: '!', j: '_|', k: '|<', l: '1', m: '|\\/|',
  n: '|\\|', o: '0', p: '|*', q: '0_', r: '|2', s: '5', t: '7', u: '|_|', v: '\\/', w: '\\/\\/', x: '><', y: '`/', z: '2',
};
const UNLEET: Record<string, string> = { '4': 'a', '@': 'a', '8': 'b', '3': 'e', '9': 'g', '6': 'g', '1': 'i', '!': 'i', '0': 'o', '5': 's', $: 's', '7': 't', '+': 't', '2': 'z' };

export const leetspeak: Engine = {
  id: 'leetspeak',
  params: {
    input: { type: 'text', required: true, description: 'Text to write in leetspeak, or leetspeak to read back.' },
    level: { type: 'enum', values: ['basic', 'more', 'full'], default: 'basic', description: 'basic swaps A E I O S T for 4 3 1 0 5 7; more also swaps B G L Z for 8 9 1 2; full writes every letter with symbols, such as |-| style strokes.' },
    direction: { type: 'enum', values: ['encode', 'decode'], default: 'encode', description: 'encode writes leetspeak; decode turns the basic digit swaps back into letters (1 always becomes i).' },
  },
  run({ input, level, direction }) {
    const text = String(input);
    if (direction === 'decode') {
      // Only digits and symbols next to letters or other swaps are read as letters, so plain numbers survive.
      const out = text.replace(/[\p{L}4@83961!05$7+2]+/gu, (token) => (/\p{L}/u.test(token) || (token.length > 1 && !/^\d+$/.test(token)) ? [...token].map((ch) => UNLEET[ch] ?? ch).join('') : token));
      return { text: out, data: { text: out } };
    }
    const map = level === 'full' ? LEET_FULL : level === 'more' ? LEET_MORE : LEET_BASIC;
    // An accented letter is written as its base letter (é as e), so "café" is not left half-converted.
    const out = [...text].map((ch) => map[ch.toLowerCase()] ?? map[ch.normalize('NFD')[0]!.toLowerCase()] ?? ch).join('');
    return { text: out, data: { text: out } };
  },
};

// ---------------------------------------------------------------- random letter

/** Letter frequencies in English text, in percent (Lewand, Cryptological Mathematics, 2000). */
const ENGLISH_FREQUENCY: Record<string, number> = {
  a: 8.167, b: 1.492, c: 2.782, d: 4.253, e: 12.702, f: 2.228, g: 2.015, h: 6.094, i: 6.966, j: 0.153, k: 0.772, l: 4.025, m: 2.406,
  n: 6.749, o: 7.507, p: 1.929, q: 0.095, r: 5.987, s: 6.327, t: 9.056, u: 2.758, v: 0.978, w: 2.36, x: 0.15, y: 1.974, z: 0.074,
};

export const randomLetter: Engine = {
  id: 'random-letter',
  params: {
    count: { type: 'number', default: 1, description: 'How many letters, 1 to 100.' },
    from: { type: 'enum', values: ['a-z', 'vowels', 'consonants', 'custom'], default: 'a-z', description: 'Draw from the whole alphabet, the vowels A E I O U, the 21 consonants, or your own letters.' },
    custom: { type: 'string', default: '', description: 'Your own letters when "from" is custom, such as "ABCDEFG".' },
    weighting: { type: 'enum', values: ['even', 'english'], default: 'even', description: 'even gives every letter the same chance; english draws letters as often as they appear in English text, so E comes up about 170 times as often as Z.' },
    unique: { type: 'boolean', default: false, description: 'No letter twice.' },
    letterCase: { type: 'enum', values: ['upper', 'lower'], default: 'upper', description: 'Capital or small letters.' },
    seed: seedParam,
  },
  run(args) {
    const count = whole(args.count, 'count', 1, 100);
    let pool: string[];
    if (args.from === 'custom') {
      pool = [...new Set([...String(args.custom).toLowerCase()].filter((ch) => /\p{L}/u.test(ch)))];
      if (pool.length === 0) throw new ToolError('"custom" has no letters; type the letters to draw from');
    } else {
      const all = 'abcdefghijklmnopqrstuvwxyz'.split('');
      pool = args.from === 'vowels' ? all.filter((ch) => 'aeiou'.includes(ch)) : args.from === 'consonants' ? all.filter((ch) => !'aeiou'.includes(ch)) : all;
    }
    if (args.unique && count > pool.length) throw new ToolError(`Cannot draw ${count} different letters from ${pool.length}; lower the count or turn off unique`);
    const used = seedOf(args.seed);
    const random = randomSource(used);
    const weight = (ch: string) => (args.weighting === 'english' ? ENGLISH_FREQUENCY[ch] ?? 1 : 1);
    const bag = [...pool];
    const letters: string[] = [];
    for (let n = 0; n < count; n++) {
      const total = bag.reduce((sum, ch) => sum + weight(ch), 0);
      let r = random() * total;
      let i = 0;
      while (i < bag.length - 1 && (r -= weight(bag[i]!)) >= 0) i++;
      letters.push(bag[i]!);
      if (args.unique) bag.splice(i, 1);
    }
    // One letter drawn stays one letter: ß has the capital ẞ (U+1E9E), and a letter whose upper case
    // is two letters (ŉ to ʼN) keeps its small form rather than turning into two.
    const upper = (ch: string) => { const up = ch === 'ß' ? 'ẞ' : ch.toUpperCase(); return [...up].length === 1 ? up : ch; };
    const shown = letters.map((ch) => (args.letterCase === 'upper' ? upper(ch) : ch));
    return { text: `${shown.join(' ')}\n\nseed: ${used}`, data: { letters: shown, seed: used } };
  },
};

// ---------------------------------------------------------------- random sentence

const S = {
  adjective: words('quiet bright curious tiny enormous patient clumsy brave sleepy gentle noisy clever fuzzy ancient shiny cheerful nervous proud lazy busy stubborn polite dusty golden hungry tidy wild lonely friendly secret'),
  person: words('baker teacher pilot farmer gardener painter sailor doctor poet librarian chef plumber scientist firefighter musician detective tailor astronaut shepherd juggler'),
  animal: words('otter fox badger owl tortoise penguin squirrel hedgehog goat parrot llama beaver raccoon falcon walrus koala ferret pelican hamster moose'),
  thing: words('umbrella teapot bicycle lantern piano kite compass blanket ladder map candle suitcase telescope sandwich trumpet clock pebble feather basket notebook'),
  place: ['the market', 'the library', 'the harbour', 'the old bridge', 'the garden', 'the station', 'the hilltop', 'the bakery', 'the museum', 'the forest', 'the beach', 'the attic', 'the village square', 'the castle', 'the riverbank'],
  pastVerb: words('found borrowed painted repaired hid lost carried polished wrapped dropped sold chased followed discovered built'),
  doVerb: words('sang laughed waited danced slept whistled wandered shouted sneezed giggled paused listened worked rested shivered'),
  adverb: words('slowly quietly happily carefully suddenly proudly gently loudly bravely secretly cheerfully nervously patiently politely eagerly'),
  time: ['yesterday', 'this morning', 'last Tuesday', 'at midnight', 'after lunch', 'before dawn', 'every Sunday', 'during the storm', 'on a rainy afternoon', 'just before tea'],
  // For "If you visit ...": times still to come, or that come round again, never past ones.
  laterTime: ['tomorrow', 'next Tuesday', 'this weekend', 'at midnight', 'after lunch', 'before dawn', 'every Sunday', 'in the spring', 'on a rainy afternoon', 'just before tea'],
  feeling: words('glad surprised worried delighted puzzled amused relieved confused excited calm'),
};

const article = (word: string) => (/^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`);

const TEMPLATES: ((r: () => number) => string)[] = [
  (r) => `The ${pick(S.adjective, r)} ${pick(S.person, r)} ${pick(S.pastVerb, r)} ${article(pick(S.thing, r))} near ${pick(S.place, r)}.`,
  (r) => `${cap(pick(S.time, r))}, ${article(pick(S.adjective, r))} ${pick(S.animal, r)} ${pick(S.doVerb, r)} ${pick(S.adverb, r)} near ${pick(S.place, r)}.`,
  (r) => `Nobody expected the ${pick(S.animal, r)} to bring ${article(pick(S.thing, r))} to ${pick(S.place, r)}.`,
  (r) => `My ${pick(S.adjective, r)} neighbour, ${article(pick(S.person, r))}, ${pick(S.doVerb, r)} until the ${pick(S.thing, r)} fell over.`,
  (r) => `The ${pick(S.person, r)} was ${pick(S.feeling, r)} to see ${article(pick(S.animal, r))} with ${article(pick(S.thing, r))}.`,
  (r) => `If you visit ${pick(S.place, r)} ${pick(S.laterTime, r)}, bring ${article(pick(S.adjective, r))} ${pick(S.thing, r)}.`,
  (r) => `${cap(article(pick(S.adjective, r)))} ${pick(S.animal, r)} and ${article(pick(S.person, r))} ${pick(S.pastVerb, r)} the same ${pick(S.thing, r)} ${pick(S.time, r)}.`,
  (r) => `Why did the ${pick(S.person, r)} leave ${article(pick(S.thing, r))} at ${pick(S.place, r)}?`,
];
function cap(text: string): string { return text.charAt(0).toUpperCase() + text.slice(1); }

export const randomSentence: Engine = {
  id: 'random-sentence',
  params: {
    count: { type: 'number', default: 1, description: 'How many sentences, 1 to 50.' },
    seed: seedParam,
  },
  run(args) {
    const count = whole(args.count, 'count', 1, 50);
    const used = seedOf(args.seed);
    const random = randomSource(used);
    const sentences = Array.from({ length: count }, () => pick(TEMPLATES, random)(random));
    return { text: `${sentences.join('\n')}\n\nseed: ${used}`, data: { sentences, seed: used } };
  },
};

// ---------------------------------------------------------------- usernames

const U_ADJ = words('swift quiet brave lucky misty cosmic sunny rapid silent golden clever frosty jolly mellow rusty shady snowy stormy tiny witty bold calm crisp dapper eager fuzzy gentle happy icy keen lively noble odd plucky proud royal sly spry steady wild zesty amber azure crimson indigo jade scarlet silver velvet');
const U_NOUN = words('otter falcon panda comet badger maple pixel raven cedar ember fox heron koala lynx moose newt orca puffin quokka robin sparrow tiger walrus yak zebra acorn anchor arrow beacon canyon cobalt dune glacier harbor island lagoon meadow nebula orbit pebble prism quartz ridge summit thunder tundra valley willow wizard');

export const usernameGenerator: Engine = {
  id: 'username-generator',
  params: {
    count: { type: 'number', default: 10, description: 'How many usernames, 1 to 50.' },
    style: { type: 'enum', values: ['PascalCase', 'lowercase', 'snake_case', 'dot.case', 'kebab-case'], default: 'PascalCase', description: 'How the words are joined: SwiftOtter, swiftotter, swift_otter, swift.otter or swift-otter.', asWritten: true },
    digits: { type: 'number', default: 2, description: 'Random digits added at the end, 0 to 4.' },
    word: { type: 'string', default: '', description: 'A word of your own to build in, such as your name or a hobby; it takes the place of the noun or the adjective.' },
    maxLength: { type: 'number', default: 20, description: 'Longest username in characters, 3 to 50 (many sites allow 15 to 30).' },
    seed: seedParam,
  },
  run(args) {
    const count = whole(args.count, 'count', 1, 50);
    const digits = whole(args.digits, 'digits', 0, 4);
    const max = whole(args.maxLength, 'maxLength', 3, 50);
    // Accents are folded, not cut: María is maria, not mara.
    const own = String(args.word).trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
      .replace(/ß/g, 'ss').replace(/æ/g, 'ae').replace(/œ/g, 'oe').replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/đ/g, 'd').replace(/[^a-z0-9]/g, '');
    if (String(args.word).trim() && !own) throw new ToolError('"word" must contain letters a to z or digits');
    const used = seedOf(args.seed);
    const random = randomSource(used);
    const join = (parts: string[]) => {
      switch (args.style) {
        case 'lowercase': return parts.join('');
        case 'snake_case': return parts.join('_');
        case 'dot.case': return parts.join('.');
        case 'kebab-case': return parts.join('-');
        default: return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('');
      }
    };
    const names = new Set<string>();
    for (let tries = 0; names.size < count && tries < count * 200; tries++) {
      const adjective = pick(U_ADJ, random);
      const noun = pick(U_NOUN, random);
      const parts = own ? (random() < 0.5 ? [adjective, own] : [own, noun]) : [adjective, noun];
      const tail = digits ? String(Math.floor(random() * 10 ** digits)).padStart(digits, '0') : '';
      const name = `${join(parts)}${tail}`;
      if (name.length <= max) names.add(name);
    }
    if (names.size === 0) throw new ToolError(`No username fits in ${max} characters; allow a longer one or use a shorter word`);
    const list = [...names];
    return { text: `${list.join('\n')}\n\nseed: ${used}${list.length < count ? `\nOnly ${list.length} different names fit these settings.` : ''}`, data: { usernames: list, seed: used } };
  },
};

// ---------------------------------------------------------------- fantasy names

interface Folk { label: string; starts: string[]; middles: string[]; ends: string[]; family?: [string[], string[]] }

const FOLK: Record<string, Folk> = {
  elf: {
    label: 'Elf', starts: words('Ae Ael Ar Cel El Ela Fae Gal Il Ith Lae Lir Mae Nim Ser Syl Tha Thi Vae Yl'),
    middles: words('a e i ia ae el ri ra ne lo ma'), ends: words('dril nor wyn thas riel lian ris dor wen nae iel rin las thil'),
    family: [words('Moon Star Silver Dawn Leaf Mist River Wind Night Sun'), words('whisper song bough glade petal brook shade weaver bloom fall')],
  },
  dwarf: {
    label: 'Dwarf', starts: words('Bar Bor Brom Dur Dwal Gim Gor Grun Kil Mor Nor Thor Thra Ung Vor'),
    middles: words('a i o u'), ends: words('din dur grim li rak rin thin bek dek gar mund nar'),
    family: [words('Iron Stone Copper Granite Anvil Deep Gold Flint Hammer Coal'), words('beard fist forge helm delver shield brow hand mantle vein')],
  },
  orc: {
    label: 'Orc', starts: words('Gru Kra Mog Ug Zug Gor Dra Thok Bru Skar Vrak Grom Nar Ruk'),
    middles: words('a o u ra ug'), ends: words('gash nak thar mok rag zog dush gul bash krag'),
    family: [words('Skull Blood Iron Bone Ash Black Storm Rot'), words('crusher fang tusk splitter maw hide axe howl')],
  },
  human: {
    label: 'Human', starts: words('Al Bran Cal Ed Gar Hal Jo Mar Os Ro Wil Ar Bea Cor Eva Isa Lea Mira Rosa Tam'),
    middles: words('a e i o an el ar'), ends: words('ric bert win mund ton den na lyn beth ra wyn ton ard'),
    family: [words('Ash Brook Black Hart Mill Stone Thorn Wood Fair Hollow'), words('ford wood well field more wick ley dale ton ridge')],
  },
  halfling: {
    label: 'Halfling', starts: words('Bil Bun Cam Dro Fil Ham Mer Per Pip Rob Sam Tob Lil Ros Mag Pol Dai'),
    middles: words('o a i e y'), ends: words('bo co do fast go lo mo wise ry sy wick nell lie'),
    family: [words('Under Green Bram Tea Apple Honey Thistle Good Hill Butter'), words('bough bottle leaf foot burrow cup hedge barrel brook buckle')],
  },
  dragon: {
    label: 'Dragon', starts: words('Vy Ix Zar Kal Sar Tia Mor Rha Xen Aur Bal Ozz Thy'),
    middles: words('ra ma va th ze ka dra o'), ends: words('thrax gorax vex mithar xis rion zar nyx raxa thir'),
  },
};

export const fantasyNameGenerator: Engine = {
  id: 'fantasy-name-generator',
  params: {
    kind: { type: 'enum', values: Object.keys(FOLK), default: 'elf', description: 'Which people the names should sound like: elf, dwarf, orc, human, halfling or dragon.' },
    count: { type: 'number', default: 10, description: 'How many names, 1 to 50.' },
    familyName: { type: 'boolean', default: true, description: 'Add a family or clan name (dragons go by one name).' },
    seed: seedParam,
  },
  run(args) {
    const count = whole(args.count, 'count', 1, 50);
    const folk = FOLK[args.kind]!;
    const used = seedOf(args.seed);
    const random = randomSource(used);
    const names = new Set<string>();
    for (let tries = 0; names.size < count && tries < count * 100; tries++) {
      let given = pick(folk.starts, random);
      if (random() < 0.45) given += pick(folk.middles, random);
      given += pick(folk.ends, random);
      // Fold doubled vowels at the joins ("Aeiel" reads badly).
      given = given.replace(/([aeiouy])\1+/gi, '$1');
      const family = args.familyName && folk.family ? ` ${pick(folk.family[0], random)}${pick(folk.family[1], random)}` : '';
      // No letter three times running where parts join (Hill + leaf is Hilleaf).
      names.add(`${given}${family}`.replace(/(\p{L})\1\1+/giu, '$1$1'));
    }
    const list = [...names];
    return { text: `${list.join('\n')}\n\n${folk.label} names; seed: ${used}`, data: { names: list, kind: args.kind, seed: used } };
  },
};

// ---------------------------------------------------------------- language detection

interface Lang { code: string; name: string }

/** Scripts used by one language (or one main one), checked before any word lists. */
const SCRIPTS: { re: RegExp; lang: Lang }[] = [
  { re: /\p{Script=Hangul}/u, lang: { code: 'ko', name: 'Korean' } },
  { re: /[\p{Script=Hiragana}\p{Script=Katakana}]/u, lang: { code: 'ja', name: 'Japanese' } },
  { re: /\p{Script=Han}/u, lang: { code: 'zh', name: 'Chinese' } },
  { re: /\p{Script=Greek}/u, lang: { code: 'el', name: 'Greek' } },
  { re: /\p{Script=Hebrew}/u, lang: { code: 'he', name: 'Hebrew' } },
  { re: /\p{Script=Thai}/u, lang: { code: 'th', name: 'Thai' } },
  { re: /\p{Script=Bengali}/u, lang: { code: 'bn', name: 'Bengali' } },
  { re: /\p{Script=Tamil}/u, lang: { code: 'ta', name: 'Tamil' } },
  { re: /\p{Script=Telugu}/u, lang: { code: 'te', name: 'Telugu' } },
  { re: /\p{Script=Gujarati}/u, lang: { code: 'gu', name: 'Gujarati' } },
  { re: /\p{Script=Gurmukhi}/u, lang: { code: 'pa', name: 'Punjabi' } },
  { re: /\p{Script=Kannada}/u, lang: { code: 'kn', name: 'Kannada' } },
  { re: /\p{Script=Malayalam}/u, lang: { code: 'ml', name: 'Malayalam' } },
  { re: /\p{Script=Georgian}/u, lang: { code: 'ka', name: 'Georgian' } },
  { re: /\p{Script=Armenian}/u, lang: { code: 'hy', name: 'Armenian' } },
  { re: /\p{Script=Ethiopic}/u, lang: { code: 'am', name: 'Amharic' } },
  { re: /\p{Script=Khmer}/u, lang: { code: 'km', name: 'Khmer' } },
  { re: /\p{Script=Sinhala}/u, lang: { code: 'si', name: 'Sinhala' } },
];

/** Very common words of each language written in Latin letters (or, for some, Cyrillic, Arabic or Devanagari). */
// letters: characters (or, as a list, letter pairs such as Dutch ij) more common in that language than in others.
const STOPWORDS: Record<string, { name: string; words: string; letters?: string | string[] }> = {
  en: { name: 'English', words: 'the of and to in is that it was for on are with as his they be at one have this from or had by not but what all were we when your can said there an each which she do how their if will up about out them these so some her would him into has more than been who its now my me you i our', letters: '' },
  fr: { name: 'French', words: 'le la les de des du un une et est en que qui dans pour pas sur au aux avec ce cette il elle ne se plus par sont mais nous vous ils je on être été très leur', letters: 'çéèêëàâîïôûù' },
  de: { name: 'German', words: 'der die das und ist nicht ein eine zu den von mit sich des auf für im dem sie es auch an als wir ich er aber wie oder noch nach bei wird sind war', letters: 'äöüß' },
  es: { name: 'Spanish', words: 'el la los las de que y en un una es por con no para se lo del al como más pero sus le ya este sí porque muy también fue hay está', letters: 'ñáéíóú¿¡' },
  it: { name: 'Italian', words: 'il lo la gli le di che e è un una per non in con del della si sono ma come anche più al alla questo ho ci nel sei', letters: 'àèéìòù' },
  pt: { name: 'Portuguese', words: 'o a os as de que e do da em um uma para é com não se na no por mais dos das como mas foi ao ele ela muito também você são', letters: 'ãõçáâêéíóôú' },
  nl: { name: 'Dutch', words: 'de het een en van is dat niet in op te zijn voor met die er maar ook als aan bij om dan wat nog ik je we hij zij wordt', letters: ['ij'] },
  sv: { name: 'Swedish', words: 'och att det som en är på för av med till den har inte om ett jag de var vi men så från eller hon han också inte', letters: 'åäö' },
  da: { name: 'Danish', words: 'og at det som en er på for af med til den har ikke om et jeg de var vi men så fra eller hun han hvad efter meget nogen', letters: 'æøå' },
  nb: { name: 'Norwegian', words: 'og at det som en er på for av med til den har ikke om et jeg de var vi men så fra eller hun han hva etter mye noen ble', letters: 'æøå' },
  fi: { name: 'Finnish', words: 'ja on ei se että hän oli ovat mutta kun tai niin myös kuin joka mitä tämä minä sinä me te he olla ole', letters: 'äö' },
  pl: { name: 'Polish', words: 'i w nie na się z do to że jest jak ale o co tak za od po już tylko jego jej przez są był', letters: 'ąćęłńóśźż' },
  cs: { name: 'Czech', words: 'a je se na v že to s z do jako ale o by jsem jsou být jeho který také už nebo pro', letters: 'áčďéěíňóřšťúůýž' },
  tr: { name: 'Turkish', words: 've bir bu da de için ile çok ne o gibi daha ama var olan en mi değil kadar ben sen', letters: 'çğıöşü' },
  id: { name: 'Indonesian or Malay', words: 'dan yang di ini itu dengan untuk tidak dari dalam akan pada juga ke ada saya kami mereka adalah atau', letters: '' },
  ro: { name: 'Romanian', words: 'și de în la cu nu o un se pe care din este că mai sunt pentru ca dar au fost', letters: 'ăâîșțşţ' },
  hu: { name: 'Hungarian', words: 'a az és hogy nem is egy van meg de ez azt csak már volt mint el ki még', letters: 'áéíóöőúüű' },
  vi: { name: 'Vietnamese', words: 'và của là có không được những trong cho người một các với này đã để khi', letters: 'ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ' },
  sw: { name: 'Swahili', words: 'na ya wa kwa ni katika la za kuwa hii hiyo lakini sana pia', letters: '' },
  ru: { name: 'Russian', words: 'и в не на я что он с как а то это все она так его но да ты к у же вы за бы по', letters: 'ыэё' },
  uk: { name: 'Ukrainian', words: 'і в не на я що він з як а то це все вона так його але та ти до у же ви за би по', letters: 'іїєґ' },
  bg: { name: 'Bulgarian', words: 'и в не на аз че той с като а това всичко тя така но да ти към е са за по', letters: 'ъ' },
  sr: { name: 'Serbian', words: 'и у не на ја да је са као а то све она тако али ти ка за по', letters: 'ђћџљњј' },
  ar: { name: 'Arabic', words: 'في من على إلى أن هذا التي الذي عن مع كان هو هي ما لا', letters: 'ة' },
  fa: { name: 'Persian', words: 'و در به از که این را با است برای آن یک تا هم', letters: 'پچژگ' },
  ur: { name: 'Urdu', words: 'اور میں کے کی ہے کو سے یہ وہ ایک پر نہیں', letters: 'ٹڈڑںےہ' },
  hi: { name: 'Hindi', words: 'और के है में की को से यह एक पर नहीं भी था कि', letters: '' },
  mr: { name: 'Marathi', words: 'आणि आहे या हे की ते एक त्या मी नाही होते', letters: 'ळ' },
  ne: { name: 'Nepali', words: 'र को छ मा यो एक पनि गर्न भएको हो', letters: '' },
};

const STOP = Object.fromEntries(Object.entries(STOPWORDS).map(([code, entry]) => [code, new Set(entry.words.split(' '))]));

export const languageDetect: Engine = {
  id: 'language-detect',
  params: {
    input: { type: 'text', required: true, description: 'The text to identify; a sentence or more works best.' },
  },
  run({ input }) {
    const text = String(input).normalize('NFC');
    const letters = [...text].filter((ch) => /\p{L}/u.test(ch));
    if (letters.length === 0) throw new ToolError('The text has no letters to go on');
    // A script used by just one language settles it.
    const counts = new Map<string, { lang: Lang; n: number }>();
    for (const ch of letters) {
      const hit = SCRIPTS.find((s) => s.re.test(ch));
      if (hit) counts.set(hit.lang.code, { lang: hit.lang, n: (counts.get(hit.lang.code)?.n ?? 0) + 1 });
    }
    // Japanese mixes kana with Chinese characters: any kana means Japanese.
    if (counts.has('ja') && counts.has('zh')) { counts.get('ja')!.n += counts.get('zh')!.n; counts.delete('zh'); }
    const scripted = [...counts.values()].sort((a, b) => b.n - a.n)[0];
    if (scripted && scripted.n * 2 >= letters.length) {
      const share = Math.round((scripted.n / letters.length) * 100);
      return {
        text: `${scripted.lang.name} (${scripted.lang.code})\nBy its writing system: ${share}% of the letters are in a script only ${scripted.lang.name} uses here.`,
        data: { language: scripted.lang.code, name: scripted.lang.name, method: 'script', candidates: [{ language: scripted.lang.code, name: scripted.lang.name, score: 1 }] },
      };
    }
    const tokens = text.toLowerCase().split(/[^\p{L}\p{M}]+/u).filter(Boolean);
    const lower = text.toLowerCase();
    const scores = Object.entries(STOPWORDS).map(([code, entry]) => {
      const hits = tokens.filter((t) => STOP[code]!.has(t)).length;
      const marks = typeof entry.letters === 'string' ? [...lower].filter((ch) => entry.letters!.includes(ch)).length
        : (entry.letters ?? []).reduce((sum, pair) => sum + lower.split(pair).length - 1, 0);
      return { language: code, name: entry.name, score: hits / tokens.length + Math.min(0.3, (marks / Math.max(1, letters.length)) * 3) };
    }).filter((s) => s.score > 0).sort((a, b) => b.score - a.score || a.language.localeCompare(b.language));
    if (scores.length === 0) {
      return { text: 'Not recognised: none of the common words of the 29 languages checked appear.', data: { language: 'und', name: 'unknown', method: 'words', candidates: [] } };
    }
    const total = scores.reduce((sum, s) => sum + s.score, 0);
    const top = scores.slice(0, 3).map((s) => ({ ...s, score: Math.round((s.score / total) * 1000) / 1000 }));
    const best = top[0]!;
    const warn = tokens.length < 5 ? '\nOnly a few words: treat this as a guess.' : top[1] && top[1].score >= best.score * 0.75 ? `\nClose call: ${top[1].name} scores almost as well.` : '';
    return {
      text: `${best.name} (${best.language})\n${top.map((s) => `${s.name}: ${Math.round(s.score * 100)}%`).join(', ')}\nBy its common words and accented letters, out of ${Object.keys(STOPWORDS).length} languages.${warn}`,
      data: { language: best.language, name: best.name, method: 'words', candidates: top },
    };
  },
};
