import type { Examples } from './types.ts';
import { addFixture } from './fixtures.ts';

// Expected values were worked out by hand from the rules in each tool's description,
// or checked against the named reference.

const HAND = 'worked by hand';

// A tiny FIGlet font: every printable ASCII character is two rows, "c " over " c",
// so letters fit together diagonally. "$" is the hard blank; "@" (or "#" for "@") ends a row.
addFixture('flf', async () => {
  const rows: string[] = ['flf2a$ 2 2 4 -1 1', 'Gruntkit test font'];
  for (let code = 32; code <= 126; code++) {
    const c = code === 32 ? '$' : String.fromCharCode(code);
    const end = c === '@' ? '#' : '@';
    rows.push(`${c} ${end}`, ` ${c}${end}${end}`);
  }
  return { name: 'tiny.flf', type: 'text/plain', bytes: new TextEncoder().encode(`${rows.join('\n')}\n`) };
});

const HAIKU = 'An old silent pond\nA frog jumps into the pond\nSplash! Silence again.';

export const writingExamples: Examples = {
  // Emoji, kaomoji and special characters
  'emoji-search': [
    { args: { query: 'thumbs up' }, expect: { text: '👍\tU+1F44D\tthumbs up', data: { count: 1 } }, source: 'CLDR short name: thumbs up' },
    { title: 'a common word that is not in the name', args: { query: 'laugh', limit: 2 }, expect: { text: '😆\tU+1F606\tgrinning squinting face\n😂\tU+1F602\tface with tears of joy\n(2 more; raise "limit" to see them)', data: { count: 4 } }, source: 'CLDR short names: grinning squinting face, face with tears of joy' },
    { title: 'an emoji gives its name; text-style ones get the emoji selector', args: { query: '❤' }, expect: { text: '❤️\tU+2764\tred heart' }, source: 'CLDR short name: red heart (Unicode: HEAVY BLACK HEART); U+2764 has text presentation by default' },
    { title: 'nothing found', args: { query: 'zzqx' }, expect: { text: 'No emoji match "zzqx". Skin-tone, flag and joined emoji (such as 👨‍👩‍👧) are not covered, only single emoji.', data: { count: 0 } } },
    { title: 'a pasted skin-tone emoji is named by its parts', args: { query: '👋🏽' }, expect: { text: '👋🏽 is a sequence that is not listed on its own; it is built from:\n👋\tU+1F44B\twaving hand\n🏽\tU+1F3FD\tmedium skin tone', data: { count: 0 } }, source: 'CLDR: waving hand, medium skin tone' },
  ],
  kaomoji: [
    { args: { query: 'shrug' }, expect: { text: '¯\\_(ツ)_/¯\n┐(´～｀)┌\n╮(￣ω￣;)╭\n┐(￣ヘ￣)┌\n¯\\_(ಠ_ಠ)_/¯', data: { count: 5 } }, source: HAND },
    { title: 'one group', args: { group: 'bear' }, expect: { text: 'ʕ•ᴥ•ʔ\nʕ ˵• ₒ •˵ ʔ\nʕっ•ᴥ•ʔっ' }, source: HAND },
    { title: 'every word must match', args: { query: 'table back' }, expect: { text: '┬─┬ノ( º _ ºノ)\n(ノ^_^)ノ┻━┻ ┬─┬ ノ( ^_^ノ)' }, source: HAND },
  ],
  'ascii-art-text': [
    {
      args: { input: 'Hi 42!' },
      expect: { text: '#   # ###     #  #   ###  #\n#   #  #      #  #  #   # #\n#####  #      #####   ##  #\n#   #  #         #   #\n#   # ###        #  ##### #', data: { lines: 1, width: 27 } },
      source: 'built-in 5-row letters, one blank column between letters',
    },
    {
      title: 'block letters with a shadow',
      args: { input: 'ok', style: 'shadow' },
      expect: { text: ' ███  █   █\n█ ░░█ █░ █ ░\n█░  █░███ ░\n█░  █░█░░█\n ███ ░█░  █\n  ░░░  ░   ░' },
      source: 'each inked cell casts ░ one down and one right where that cell is blank',
    },
    { title: 'a FIGlet font, letters fitted together', args: { input: 'Hi', font: { fixture: 'flf' } }, expect: { text: 'Hi\n Hi' }, source: 'FIGlet fitting: the letters move together by the smallest blank gap on any row (1)' },
  ],
  'invisible-text': [
    { args: { count: 3 }, expect: { text: 'ㅤㅤㅤ', data: { code: 'U+3164', character: 'Hangul filler' } }, source: 'Unicode: HANGUL FILLER' },
    { args: { kind: 'braille-blank' }, expect: { text: '⠀', data: { code: 'U+2800' } }, source: 'Unicode: BRAILLE PATTERN BLANK' },
  ],
  'remove-emojis': [
    {
      args: { input: 'Great job 🎉🎉 team 👍🏽!\n👨‍👩‍👧 family © 2024 ✔️ done 🇬🇧' },
      expect: { text: 'Great job team!\nfamily 2024 done', data: { removed: 7 } },
      source: 'by hand: the skin tone, the family joined with U+200D and the two-letter flag each go as one emoji; © is an emoji character too',
    },
    { title: 'keep symbols that are only emoji with the selector', args: { input: '© 2024 ✔️ done 😀', keepSymbols: true }, expect: { text: '© 2024 ✔ done', data: { removed: 1 } }, source: HAND },
  ],

  // Changing text
  'text-repeater': [
    { args: { input: 'Hello', count: 3 }, expect: { text: 'Hello\nHello\nHello', data: { count: 3 } }, source: HAND },
    { title: 'numbered, on one line', args: { input: 'hi', count: 3, separator: ' ', numbered: true }, expect: { text: '1. hi 2. hi 3. hi' }, source: HAND },
    { title: 'count is limited', args: { input: 'x', count: 0 }, expect: { error: 'count' } },
  ],
  'reverse-text': [
    { args: { input: 'Hello, world 👋🏽' }, expect: { text: '👋🏽 dlrow ,olleH' }, source: 'by hand: the waving hand keeps its skin tone' },
    { title: 'word order', args: { input: 'one two  three\nfour five', mode: 'words' }, expect: { text: 'three  two one\nfive four' }, source: HAND },
    { title: 'each word backwards', args: { input: 'Hello, world', mode: 'letters-in-words' }, expect: { text: 'olleH, dlrow' }, source: HAND },
    { title: 'mirror', args: { input: 'Bad (dog)?', mode: 'mirror' }, expect: { text: '⸮(ϱob) bɒᙠ' }, source: 'by hand from the mirror table' },
  ],
  'add-prefix-suffix': [
    { args: { input: 'apple\n\nbanana', prefix: '"', suffix: '",' }, expect: { text: '"apple",\n\n"banana",', data: { changed: 2 } }, source: HAND },
    { title: 'numbered lines', args: { input: 'first\nsecond', prefix: '{n}) ' }, expect: { text: '1) first\n2) second' }, source: HAND },
  ],
  'wrap-text': [
    {
      args: { input: 'Fix the parser so that it no longer drops the last line of input when there is no trailing newline at the end', width: 30 },
      expect: { text: 'Fix the parser so that it no\nlonger drops the last line of\ninput when there is no\ntrailing newline at the end', data: { lines: 4, longest: 29 } },
      source: HAND,
    },
    { title: 'indent is kept', args: { input: '  - an indented item that is long enough to wrap', width: 20 }, expect: { text: '  - an indented item\n  that is long\n  enough to wrap' }, source: HAND },
    { title: 'refill paragraphs', args: { input: 'short\nlines here\n\nnext para', width: 40, reflow: true }, expect: { text: 'short lines here\n\nnext para' }, source: HAND },
    { title: 'cut long words', args: { input: 'abcdefghij klm', width: 4, breakWords: true }, expect: { text: 'abcd\nefgh\nij\nklm' }, source: HAND },
  ],
  'text-columns': [
    { args: { input: '2024-01-01 ERROR disk full\n2024-01-02 INFO ok', columns: '2' }, expect: { text: 'ERROR\nINFO', data: { lines: 2 } }, source: HAND },
    { title: 'a range from comma-separated lines', args: { input: 'a,b,c,d\n1,2,3,4', columns: '2-3', delimiter: 'comma' }, expect: { text: 'b,c\n2,3' }, source: HAND },
    { title: 'the last field, and fields in a chosen order joined by tabs', args: { input: 'a b c\nd e', columns: '-1,1', joinWith: '\\t' }, expect: { text: 'c\ta\ne\td' }, source: HAND },
    { title: 'columns count from 1', args: { input: 'a b', columns: '0' }, expect: { error: 'counted from 1' } },
  ],
  'line-filter': [
    { args: { input: 'ERROR one\ninfo two\nerror three\nWARN four', pattern: 'error|warn' }, expect: { text: 'ERROR one\nerror three\nWARN four', data: { kept: 3, removed: 1 } }, source: HAND },
    { title: 'remove lines matching a regular expression', args: { input: 'ERROR one\ninfo two', pattern: '^info', match: 'regex', mode: 'remove' }, expect: { text: 'ERROR one' }, source: HAND },
    { title: 'case-sensitive, start of line', args: { input: 'Apple\napple pie\nbanana', pattern: 'apple', match: 'starts-with', caseSensitive: true }, expect: { text: 'apple pie' }, source: HAND },
  ],
  'split-text': [
    {
      args: { input: 'The quick brown fox jumps over the lazy dog', size: 15 },
      expect: { text: 'The quick brown\n\n--- 2/3 ---\n\nfox jumps over\n\n--- 3/3 ---\n\nthe lazy dog', data: { count: 3, chunks: ['The quick brown', 'fox jumps over', 'the lazy dog'] } },
      source: HAND,
    },
    { title: 'words with overlap', args: { input: 'one two three four five six seven', by: 'words', size: 3, overlap: 1, separator: '\\n' }, expect: { text: 'one two three\nthree four five\nfive six seven' }, source: HAND },
    { title: 'sentences', args: { input: 'First one. Second one! Third? Fourth.', by: 'sentences', size: 2 }, expect: { data: { chunks: ['First one. Second one!', 'Third? Fourth.'] } }, source: HAND },
  ],

  // Cleaning
  'remove-punctuation': [
    { args: { input: 'Well-known, isn\'t it? "Yes" — (maybe)... $5 + tax!' }, expect: { text: 'Well-known isn\'t it Yes maybe $5 + tax', data: { removed: 11 } }, source: HAND },
    { title: 'symbols too', args: { input: 'Price: $5 + tax!', symbols: true }, expect: { text: 'Price 5 tax' }, source: HAND },
  ],
  'remove-accents': [
    { args: { input: 'Crème brûlée, Straße, Øresund, Łódź, naïve café' }, expect: { text: 'Creme brulee, Strasse, Oresund, Lodz, naive cafe', data: { changed: 10 } }, source: HAND },
    { title: 'letters without accents kept', args: { input: 'Straße, Ærø', letters: false }, expect: { text: 'Straße, Ærø' }, source: 'Ø and ß have no decomposition in Unicode' },
  ],
  'unicode-normalize': [
    { title: 'e + combining acute becomes é', args: { input: 'Café', compareWith: 'Café' }, expect: { text: 'Café', data: { changed: true, codePointsBefore: 5, codePointsAfter: 4, equalAsTyped: false, equalAfterNormalising: true } }, source: 'Unicode: U+0065 U+0301 composes to U+00E9' },
    { title: 'compatibility characters', args: { input: 'ﬁne ² ＡＢＣ', form: 'NFKC' }, expect: { text: 'fine 2 ABC' }, source: 'JavaScript String.prototype.normalize("NFKC")' },
    { title: 'NFD splits letters and marks', args: { input: 'é', form: 'NFD' }, expect: { text: 'é', data: { codePointsAfter: 2 } }, source: 'Unicode: U+00E9 decomposes to U+0065 U+0301' },
  ],

  // Counting and checking
  'word-frequency': [
    { args: { input: 'The cat and the hat. The cat sat.', limit: 3 }, expect: { text: 'the\t3\t37.5%\ncat\t2\t25%\nand\t1\t12.5%', data: { totalWords: 8, uniqueWords: 5 } }, source: HAND },
    { title: 'common words left out', args: { input: 'The cat and the hat. The cat sat.', skipCommonWords: true }, expect: { text: 'cat\t2\t25%\nhat\t1\t12.5%\nsat\t1\t12.5%' }, source: HAND },
  ],
  'keyword-density': [
    {
      args: { input: 'Fresh coffee beans. Buy fresh coffee beans online. Our coffee beans are roasted daily, and fresh coffee tastes best.' },
      expect: { text: '19 words. Density is uses per 100 words.\n\nOne word:\ncoffee\t4\t21.05%\nbeans\t3\t15.79%\nfresh\t3\t15.79%\n\nTwo words:\ncoffee beans\t3\t15.79%\nfresh coffee\t3\t15.79%\n\nThree words:\nfresh coffee beans\t2\t10.53%' },
      source: 'by hand: 4 / 19 × 100 = 21.05',
    },
    { title: 'your own keywords', args: { input: 'Fresh coffee beans. Buy fresh coffee beans online.', keywords: 'coffee beans\nonline' }, expect: { text: 'coffee beans\t2\t25%\nonline\t1\t12.5%' }, source: HAND },
  ],
  'character-frequency': [
    { args: { input: 'Hello, World!' }, expect: { text: 'l\t3\t30%\no\t2\t20%\nd\t1\t10%\ne\t1\t10%\nh\t1\t10%\nr\t1\t10%\nw\t1\t10%', data: { total: 10, distinct: 7 } }, source: HAND },
    { title: 'every character, in alphabetical order', args: { input: 'b a', count: 'all', order: 'alphabet' }, expect: { text: 'space\t1\t33.33%\na\t1\t33.33%\nb\t1\t33.33%' }, source: HAND },
  ],
  'readability-score': [
    {
      args: { input: 'The cat sat on the mat. It was a sunny day.' },
      expect: { data: { words: 11, sentences: 2, syllables: 12, fleschReadingEase: 109, fleschKincaidGrade: -0.6, band: 'very easy' } },
      source: 'Flesch: 206.835 − 1.015 × 5.5 − 84.6 × 12/11 = 108.96',
    },
    {
      title: 'longer words score harder',
      args: { input: 'Comprehensive documentation facilitates organisational understanding. Unnecessary complexity discourages participation.' },
      expect: { contains: ['(very difficult)'], data: { words: 9, sentences: 2, syllables: 41 } },
      source: HAND,
    },
  ],
  'passive-voice-finder': [
    {
      args: { input: 'The report was written by Sam. We fixed the bug.\nMistakes were made, and the house is being built slowly while everyone who lives on the street waits for the work to finish.', maxWords: 20 },
      expect: {
        text: '3 sentences: 3 possible passive phrases, 1 long sentence.\n\nline 1, sentence 1: passive "was written"\n  The report was written by Sam.\nline 2, sentence 3: passive "were made", "being built"; long (23 words)\n  Mistakes were made, and the house is being built slowly while everyone who lives on the street waits for the work to finish.',
        data: { sentences: 3, passive: 3, long: 1 },
      },
      source: HAND,
    },
    { title: 'adjectives after "be" are not flagged', args: { input: 'I was tired. She is interested in art.' }, expect: { text: '2 sentences: 0 possible passive phrases, 0 long sentences. Nothing to flag.' }, source: HAND },
  ],
  'syllable-counter': [
    {
      args: { input: 'beautiful table happier wanted jumped makes boxes going yellow piano video social', showWords: true },
      expect: { text: '26\tbeautiful table happier wanted jumped makes boxes going yellow piano video social\n\tbeautiful 3, table 2, happier 3, wanted 2, jumped 1, makes 1, boxes 2, going 2, yellow 2, piano 3, video 3, social 2\n\nTotal: 26 syllables' },
      source: 'dictionary syllable counts (Merriam-Webster)',
    },
    {
      title: 'check a 5-7-5 pattern',
      args: { input: HAIKU, pattern: '5,7,5' },
      expect: { text: '5\tAn old silent pond\n7\tA frog jumps into the pond\n5\tSplash! Silence again.\n\nTotal: 17 syllables\n\nFits the 5-7-5 pattern.', data: { matches: true } },
      source: 'dictionary syllable counts',
    },
    {
      title: 'words said more than one way, and one the dictionary lacks',
      args: { input: 'Our fire burned for every hour\nFlimbrous clouds drift by', showWords: true },
      expect: { text: '7\tOur fire burned for every hour\n\tOur 1 (or 2), fire 1 (or 2), burned 1, for 1, every 2 (or 3), hour 1 (or 2)\n5\tFlimbrous clouds drift by\n\tFlimbrous 2, clouds 1, drift 1, by 1\n\nTotal: 12 syllables\n\nEstimated from spelling, not in the CMU Pronouncing Dictionary (BSD): flimbrous.', data: { estimated: ['flimbrous'] } },
      source: 'CMU Pronouncing Dictionary: fire F AY1 ER0 and F AY1 R; the fewest syllables is given first',
    },
    { title: 'a line that does not fit', args: { input: 'One two\nthree', pattern: '5,7,5' }, expect: { contains: ['Does not fit the 5-7-5 pattern: 2 lines, expected 3; line 1 has 2, expected 5; line 2 has 1, expected 7.'], data: { matches: false } }, source: HAND },
  ],
  'palindrome-checker': [
    { args: { input: 'Never odd or even' }, expect: { text: 'Yes, it is a palindrome (neveroddoreven).', data: { palindrome: true } }, source: HAND },
    { args: { input: 'Hello' }, expect: { text: 'No, it is not a palindrome: "hello" backwards is "olleh".', data: { palindrome: false } }, source: HAND },
    { title: 'each line, accents ignored', args: { input: 'racecar\nhello\nÉsope reste ici et se repose', perLine: true }, expect: { text: 'yes\tracecar\nno\thello\nyes\tÉsope reste ici et se repose', data: { palindromes: 2, lines: 3 } }, source: HAND },
  ],

  // Lists and tables
  'compare-lists': [
    {
      args: { a: 'apple\nBanana\ncherry\napple', b: 'banana\ndate' },
      expect: { text: 'Only in A (2):\napple\ncherry\n\nOnly in B (1):\ndate\n\nIn both (1):\nBanana', data: { counts: { a: 3, b: 2, both: 1, either: 4 } } },
      source: HAND,
    },
    { title: 'comma-separated, only what is in A', args: { a: 'a, b, c', b: 'b,d', separator: 'commas', show: 'only-a' }, expect: { text: 'a\nc' }, source: HAND },
  ],
  'text-to-table': [
    { title: 'tab-separated cells from a spreadsheet', args: { input: 'Name\tAge\tCity\nAda\t36\tLondon\nAlan\t41\tWilmslow' }, expect: { text: '| Name | Age | City     |\n| ---- | --: | -------- |\n| Ada  |  36 | London   |\n| Alan |  41 | Wilmslow |', data: { rows: 2, columns: 3, delimiter: 'tab' } }, source: HAND },
    {
      title: 'quoted CSV to HTML',
      args: { input: 'name,qty\n"Smith, J",3', format: 'html' },
      expect: { text: '<table>\n  <thead>\n    <tr><th>name</th><th style="text-align: right">qty</th></tr>\n  </thead>\n  <tbody>\n    <tr><td>Smith, J</td><td style="text-align: right">3</td></tr>\n  </tbody>\n</table>' },
      source: HAND,
    },
    { title: 'box drawing, no header', args: { input: 'a  b\nccc  1', format: 'unicode', header: false }, expect: { text: '┌─────┬───┐\n│ a   │ b │\n│ ccc │ 1 │\n└─────┴───┘', data: { delimiter: 'spaces' } }, source: HAND },
  ],

  // Pictures from text
  'word-cloud': [
    {
      args: { input: 'apple apple apple banana banana cherry', rotate: 'none' },
      expect: {
        matches: '^<svg xmlns="http://www\\.w3\\.org/2000/svg" width="800" height="500"[^>]*><title>Word cloud</title><rect width="100%" height="100%" fill="#ffffff"/>(<text [^>]+>(apple|banana|cherry)</text>){3}</svg>$',
        data: { drawn: 3, skipped: [], words: [{ word: 'apple', count: 3 }, { word: 'banana', count: 2 }, { word: 'cherry', count: 1 }] },
      },
      source: 'counted by hand; layout checked by viewing the picture',
    },
    { title: 'common words left out, counts given', args: { input: 'the 50\nsun 3\nsea 2' }, expect: { data: { drawn: 3, words: [{ word: 'the', count: 50 }, { word: 'sun', count: 3 }, { word: 'sea', count: 2 }] } }, source: 'a word-and-count list is used as given' },
    { title: 'nothing to draw', args: { input: 'the and of' }, expect: { error: 'no words' } },
  ],
  'text-to-handwriting': [
    {
      args: { input: 'Dear Sam,\nThank you!', seed: 'note', paper: 'plain', wobble: 0 },
      expect: { matches: '^<svg [^>]*font-size="24" fill="#1d3c8f"><title>Handwritten text</title><rect [^>]+/><text x="60" y="90" [^>]*>Dear Sam,</text><text x="60" y="128" [^>]*>Thank you!</text></svg>$', data: { pages: 1, lines: 2 } },
      source: 'lines are 1.6 × the letter size apart (38 px for 24 px letters)',
    },
    { title: 'long text runs onto more pages', args: { input: 'word '.repeat(300), seed: 'x' }, expect: { data: { pages: 2, lines: 34 } }, source: 'by hand: 25 lines fit on an A4 page at 24 px, and with the estimated letter widths 9 of these words fit a line' },
  ],

  // Spelling out
  'nato-alphabet': [
    { args: { input: 'AB12 x-y' }, expect: { text: 'Alfa Bravo One Two / X-ray Dash Yankee' }, source: 'ICAO spelling alphabet (Annex 10)' },
    { title: 'one per line, radio digits', args: { input: 'Hi 9', digits: 'icao', layout: 'list' }, expect: { text: 'H\tHotel\ni\tIndia\n(space)\n9\tNiner' }, source: 'ICAO radiotelephony digits' },
    { title: 'code words back to text', args: { input: 'Hotel India / Niner Two Xray Foo', direction: 'read' }, expect: { text: 'HI 92X?', data: { unknown: ['Foo'] } }, source: HAND },
  ],
  'braille-translator': [
    { args: { input: 'Hello World' }, expect: { text: '⠠⠓⠑⠇⠇⠕ ⠠⠺⠕⠗⠇⠙' }, source: 'UEB: capital sign dot 6; letters from the Braille alphabet' },
    {
      title: 'capital word, numbers and the grade 1 sign',
      args: { input: 'NASA has 3.5 apples, 12b!' },
      expect: { text: '⠠⠠⠝⠁⠎⠁ ⠓⠁⠎ ⠼⠉⠲⠑ ⠁⠏⠏⠇⠑⠎⠂ ⠼⠁⠃⠰⠃⠖', data: { unsupported: [] } },
      source: 'UEB: capital word ⠠⠠, numeric indicator ⠼, decimal point ⠲, grade 1 indicator ⠰ before a–j after digits',
    },
    { title: 'Braille back to text', args: { input: '⠠⠠⠝⠁⠎⠁ ⠓⠁⠎ ⠼⠉⠲⠑ ⠁⠏⠏⠇⠑⠎⠂ ⠼⠁⠃⠰⠃⠖' }, expect: { text: 'NASA has 3.5 apples, 12b!', data: { direction: 'from-braille' } }, source: 'round trip of the example above' },
  ],
};
