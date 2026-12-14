import type { Examples } from './types.ts';

const BIB = `@string{jcs = "Journal of Cool Studies"}
@Article{knuth1984,
  title={Literate Programming},
  author="Knuth, Donald E.",
  journal = {The Computer Journal}, year=1984, volume={27}, number = {2}, pages={97--111},
  doi = {10.1093/comjnl/27.2.97}
}
@book{gamma94, author = {Erich Gamma and Richard Helm and Ralph Johnson and John Vlissides}, title = {Design Patterns}, publisher = {Addison-Wesley}, year = 1994, address={Boston}}
@misc{who2020, author={{World Health Organization}}, title={Coronavirus disease ({COVID}-19) advice}, year={2020}, month=mar, url={https://www.who.int/}, urldate={2021-01-05}}
@inproceedings{muller19, author={M{\\"u}ller, J{\\"o}rg and van der Berg, Anna}, title={On {\\'E}cole \\& Things}, booktitle=jcs # " Proceedings", year={2019}, pages={1-10}}`;

export const wordplayExamples: Examples = {
  'pig-latin': [
    { args: { input: 'Hello world, quiet string! I eat apples.' }, expect: { text: 'Ellohay orldway, ietquay ingstray! Iway eatway applesway.', data: { words: 7 } }, source: 'by hand: consonants before the first vowel move to the end with "ay"; qu moves together; vowel-first words take "way"' },
    { title: 'y as a vowel, and another vowel ending', args: { input: 'rhythm and yellow', vowelSuffix: 'yay' }, expect: { text: 'ythmrhay andyay ellowyay' } },
  ],
  leetspeak: [
    { args: { input: 'Leet speak is elite' }, expect: { text: 'L337 5p34k 15 3l173' } },
    { title: 'every letter', args: { input: 'hack', level: 'full' }, expect: { text: '#4(|<' } },
    { title: 'read back, leaving plain numbers alone', args: { input: 'h3ll0 w0rld 1337 in 2024', direction: 'decode' }, expect: { text: 'hello world 1337 in 2024' } },
  ],
  'language-detector': [
    { args: { input: 'Dies ist ein kurzer Text, der auf Deutsch geschrieben ist.' }, expect: { data: { language: 'de', name: 'German', method: 'words' }, contains: ['German (de)'] } },
    { title: 'by script', args: { input: 'これは日本語の文章です。' }, expect: { data: { language: 'ja', method: 'script' } } },
    { title: 'Cyrillic told apart by its words and letters', args: { input: 'Я не знаю, що це таке, але все добре.' }, expect: { data: { language: 'uk' } } },
    { title: 'no letters', args: { input: '12 + 30 = 42' }, expect: { error: 'no letters' } },
  ],
  'bibtex-formatter': [
    { title: 'APA 7 reference list', args: { input: BIB, output: 'apa' },
      expect: { text: 'Gamma, E., Helm, R., Johnson, R., & Vlissides, J. (1994). Design Patterns. Addison-Wesley.\n\nKnuth, D. E. (1984). Literate Programming. The Computer Journal, 27(2), 97–111. https://doi.org/10.1093/comjnl/27.2.97\n\nMüller, J., & van der Berg, A. (2019). On École & Things. Journal of Cool Studies Proceedings, 1–10.\n\nWorld Health Organization. (2020, March). Coronavirus disease (COVID-19) advice. https://www.who.int/' },
      source: 'checked by hand against the APA 7 rules for journal articles, books, conference papers and web pages' },
    { title: 'tidy BibTeX sorted by key', args: { input: '@ARTICLE{b2, Year = 2001, Title = "B", Author = {Bo, Ann}}\n@book{a1,title={A},author={Al Lee},year={1999},month=feb}', sort: 'key' },
      expect: { text: '@book{a1,\n  author = {Al Lee},\n  title  = {A},\n  year   = {1999},\n  month  = feb\n}\n\n@article{b2,\n  author = {Bo, Ann},\n  title  = {B},\n  year   = {2001}\n}\n\n% 2 entries; @string abbreviations are written out in each field.' } },
    { title: 'Harvard in Markdown', args: { input: BIB, output: 'harvard', format: 'markdown' }, expect: { contains: ['Knuth, D. E. (1984) ‘Literate Programming’, *The Computer Journal*, 27(2), pp. 97–111. Available at: https://doi.org/10.1093/comjnl/27.2.97.', 'World Health Organization (2020) *Coronavirus disease (COVID-19) advice*. Available at: https://www.who.int/ (Accessed: 5 January 2021).'] } },
    { title: 'an unknown abbreviation', args: { input: '@article{x, journal = jnl}' }, expect: { error: '"jnl" is not a number and no @string defines it' } },
  ],
  'crossword-helper': [
    { args: { pattern: 'c?t' }, expect: { text: '3 letters, 1 unknown (3): cut, cat, cot', data: { count: 3 } }, source: 'every 3-letter word of the ENABLE list starting with c and ending with t' },
    { title: 'with letters ruled out', args: { pattern: 'qu??k', exclude: 'i' }, expect: { data: { count: 2, common: ['quack', 'quark'], rarer: [] } } },
  ],
  'rhyme-finder': [
    { title: 'sound-alike spellings', args: { word: 'blue', syllables: 1, limit: 8, near: false },
      expect: { text: 'blue: rhyme sound "-oo"\nPerfect, 1 syllable (74): you, to, do, who, too, two, through, new … and 66 more\n\nMatched by sound from the last stressed vowel to the end, from the CMU Pronouncing Dictionary (BSD).' },
      source: 'CMU Pronouncing Dictionary: blue B L UW1, through TH R UW1; common words first by the zxcvbn-ts English frequency lists' },
    { title: 'a word said two ways, with near rhymes', args: { word: 'cough', syllables: 1, limit: 4 },
      expect: { text: 'cough: rhyme sound "-ahf"\nPerfect, 1 syllable (3): coif, haaf, quaff\nNear, 1 syllable (5): suave, salve, swath, loth … and 1 more\n\ncough also said with rhyme sound "-awf"\nPerfect, 1 syllable (7): off, trough, scoff, toff … and 3 more\nNear, 1 syllable (7): cloth, broth, doth, moth … and 3 more\n\nMatched by sound from the last stressed vowel to the end, from the CMU Pronouncing Dictionary (BSD).' },
      source: 'CMU Pronouncing Dictionary: cough K AA1 F and K AO1 F, off AO1 F; near rhymes keep the vowel and swap f for another f or th sound' },
    { title: 'grouped by syllables', args: { word: 'light', limit: 3, near: false },
      expect: { contains: ['Perfect, 1 syllable (35): right, night, might … and 32 more', 'Perfect, 2 syllables (69): tonight, alright, invite … and 66 more', 'Perfect, 4 syllables (8): meteorite, electrolyte, hermaphrodite … and 5 more'], data: { method: 'sound', pronunciations: [{ sound: 'AY T', perfectCount: 170 }] } } },
    { title: 'with names: no perfect rhyme for orange', args: { word: 'orange', limit: 3, wordsOnly: false, syllables: 2 },
      expect: { contains: ['orange: rhyme sound "-awrunj"\nPerfect: none of 2 syllables\nNear, 2 syllables (21): florence, forums, Dorrance … and 18 more'] } },
    { title: 'near rhymes keep the r after the vowel', args: { word: 'heart', limit: 4, syllables: 1 },
      expect: { contains: ['heart: rhyme sound "-ahrt"', 'Near, 1 syllable (44): hard, dark, card, mark … and 40 more'] },
      source: 'CMU Pronouncing Dictionary: heart HH AA1 R T, hard HH AA1 R D; dolled D AA1 L D is no longer near' },
    { title: 'a word the dictionary lacks is matched by spelling', args: { word: 'glimbight', limit: 4 },
      expect: { text: '"glimbight" is not in the CMU Pronouncing Dictionary (BSD), so its sound is unknown. These words are matched by spelling only: they end in the same letters from the last vowel, which may not sound the same.\n\nSpelling only, ending in -ight (127): right, night, might, tonight … and 123 more', data: { method: 'spelling', ending: 'ight', count: 127 } } },
  ],
  'random-word': [
    { args: { count: 3, seed: 'picnic' }, expect: { data: { words: ['ladder', 'relish', 'waits'], pool: 15821, seed: 'picnic' } } },
    { title: 'short words starting with qu', args: { count: 2, startsWith: 'qu', maxLength: 5, seed: 'p' }, expect: { data: { words: ['quid', 'quote'], pool: 24 } } },
  ],
  'random-sentence': [
    { args: { count: 2, seed: 'story' }, expect: { text: 'Why did the librarian leave a bicycle at the hilltop?\nIf you visit the hilltop at midnight, bring a nervous teapot.\n\nseed: story' } },
  ],
  'random-letter': [
    { args: { count: 5, unique: true, seed: 'scat' }, expect: { text: 'A H V B E\n\nseed: scat' } },
    { title: 'vowels in lower case', args: { count: 3, from: 'vowels', letterCase: 'lower', seed: 'v' }, expect: { data: { letters: ['a', 'a', 'u'] } } },
    { title: 'more letters than there are', args: { count: 6, from: 'vowels', unique: true }, expect: { error: 'Cannot draw 6 different letters from 5' } },
  ],
  'username-generator': [
    { args: { count: 3, seed: 'handle' }, expect: { data: { usernames: ['FrostyHeron38', 'RoyalSummit42', 'BoldFox81'] } } },
    { title: 'around your own word', args: { count: 2, style: 'snake_case', digits: 0, word: 'maya', seed: 'handle' }, expect: { data: { usernames: ['frosty_maya', 'royal_maya'] } } },
  ],
  'fantasy-name-generator': [
    { args: { count: 3, seed: 'quest' }, expect: { data: { names: ['Ellas Starsong', 'Arnae Silvershade', 'Ithmariel Silverweaver'], kind: 'elf' } } },
    { title: 'dragons', args: { count: 2, kind: 'dragon', seed: 'quest' }, expect: { data: { names: ['Kalraxa', 'Ixraxis'] } } },
  ],
};
