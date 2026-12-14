import type { Examples } from './types.ts';

// Seeded draws were checked by hand against their rules (nobody draws themselves,
// exclusions are kept, team sizes differ by at most one, every pairing happens once).

const HAND = 'worked by hand';
const SANTA = 'Ada\nBob\nCy\nDee';

export const everydayExamples: Examples = {
  'glitch-text': [
    {
      title: 'seeded, so the same marks every time',
      args: { input: 'Hi you', intensity: 2, seed: 'demo' },
      expect: { text: 'Ḣ̡̂îͯ ỳ͔̦͂o̻u͖ͥ', data: { marksAdded: 12 } },
      source: 'seeded output; stripping the marks gives back "Hi you", and no letter has more than 2 above or 2 below',
    },
    { title: 'random: spaces stay unmarked', args: { input: 'a b', intensity: 3 }, expect: { matches: '^a[\\u0300-\\u036f]* b[\\u0300-\\u036f]*$' } },
    { title: 'intensity is 1 to 20', args: { input: 'x', intensity: 0 }, expect: { error: 'intensity' } },
  ],
  'glitch-text-remover': [
    { args: { input: 'H̷̢i̓ café' }, expect: { text: 'Hi café', data: { removed: 3 } }, source: 'by hand: é here is one precomposed character, U+00E9' },
  ],
  'symbol-search': [
    { args: { query: 'euro' }, expect: { text: '€\tU+20AC\teuro sign', data: { count: 1 } }, source: 'Unicode: EURO SIGN' },
    { title: 'a symbol gives its name', args: { query: '§' }, expect: { text: '§\tU+00A7\tsection sign' }, source: 'Unicode: SECTION SIGN' },
    { title: 'every word must match', args: { query: 'heavy check' }, expect: { text: '✔\tU+2714\theavy check mark\n✅\tU+2705\twhite heavy check mark' }, source: 'Unicode: HEAVY CHECK MARK, WHITE HEAVY CHECK MARK' },
    { title: 'nothing found', args: { query: 'zebra' }, expect: { text: 'No symbols match "zebra".', data: { count: 0 } } },
  ],
  'remove-line-breaks': [
    { args: { input: 'Text copied from\na PDF breaks\nevery line.\n\nA second\nparagraph.' }, expect: { text: 'Text copied from a PDF breaks every line.\n\nA second paragraph.', data: { paragraphs: 2 } }, source: HAND },
    { title: 'one line, hyphenated words rejoined', args: { input: 'An exam-\nple of\n\nwrapped text.', keepParagraphs: false, joinHyphens: true }, expect: { text: 'An example of wrapped text.' }, source: HAND },
  ],
  'list-to-comma': [
    { args: { input: 'red\ngreen\n\n blue \n' }, expect: { text: 'red, green, blue', data: { items: 3 } }, source: HAND },
    { title: 'single quotes, repeats dropped; a quote inside is doubled', args: { input: "apple\nO'Neil\napple", quote: 'single', unique: true, separator: ',' }, expect: { text: "'apple','O''Neil'" }, source: HAND },
    { title: 'tab-separated', args: { input: 'a\nb', separator: '\\t' }, expect: { text: 'a\tb' }, source: HAND },
  ],
  'comma-to-list': [
    { args: { input: 'red, green,blue , ,' }, expect: { text: 'red\ngreen\nblue', data: { items: 3 } }, source: HAND },
    { title: 'quoted items keep their commas', args: { input: '"a, b", c, "say ""hi"""', quote: 'double' }, expect: { text: 'a, b\nc\nsay "hi"' }, source: HAND },
    { title: 'semicolons', args: { input: 'x;y;z', separator: ';' }, expect: { text: 'x\ny\nz' }, source: HAND },
  ],
  'citation-generator': [
    {
      title: 'APA 7 book',
      args: { authors: 'Smith, John Robert\nJones, Kate', title: 'Learning to Code', publisher: 'Acme Press', date: '2020', edition: 2, format: 'markdown' },
      expect: { text: 'Smith, J. R., & Jones, K. (2020). *Learning to Code* (2nd ed.). Acme Press.\n\nIn text: (Smith & Jones, 2020)' },
      source: 'APA Publication Manual, 7th ed., book reference pattern',
    },
    {
      title: 'MLA 9 journal article',
      args: { style: 'mla', type: 'journal', authors: 'Lee, Ann\nKhan, Omar\nBrown, Pat', title: 'Sleep and memory', container: 'Journal of Sleep', volume: '12', issue: '3', pages: '45-67', date: '2021', doi: '10.1000/xyz123' },
      expect: { text: 'Lee, Ann, et al. “Sleep and Memory.” Journal of Sleep, vol. 12, no. 3, 2021, pp. 45-67, https://doi.org/10.1000/xyz123.\n\nIn text: (Lee et al.)' },
      source: 'MLA Handbook, 9th ed., journal article pattern (three or more authors: et al.; titles in title case)',
    },
    {
      title: 'Chicago journal article',
      args: { style: 'chicago', type: 'journal', authors: 'Lee, Ann\nKhan, Omar\nBrown, Pat', title: 'Sleep and memory', container: 'Journal of Sleep', volume: '12', issue: '3', pages: '45-67', date: '2021', format: 'html' },
      expect: { text: 'Lee, Ann, Omar Khan, and Pat Brown. “Sleep and Memory.” <i>Journal of Sleep</i> 12, no. 3 (2021): 45–67.\n\nShort note: Lee, Khan, and Brown, “Sleep and Memory.”' },
      source: 'Chicago Manual of Style, bibliography entry pattern',
    },
    {
      title: 'Harvard web page by an organisation',
      args: { style: 'harvard', type: 'website', authors: 'World Health Organization', title: 'Healthy diet', date: '2020-04-29', url: 'https://www.who.int/diet', accessed: '2026-12-11' },
      expect: { text: 'World Health Organization (2020) Healthy diet. Available at: https://www.who.int/diet (Accessed: 11 December 2026).\n\nIn text: (World Health Organization, 2020)' },
      source: 'Harvard (Cite Them Right pattern) for web pages',
    },
    { title: 'no author and no date', args: { title: 'Anonymous Tales', publisher: 'Old House' }, expect: { text: 'Anonymous Tales. (n.d.). Old House.\n\nIn text: (Anonymous Tales, n.d.)' }, source: 'APA 7: title moves to the author position' },
    { title: 'a date must be YYYY, YYYY-MM or YYYY-MM-DD', args: { title: 'X', date: '2020-02-30' }, expect: { error: 'no day 30' } },
  ],
  'word-unscrambler': [
    {
      title: 'anagrams, common words first',
      args: { letters: 'listen', useAll: true },
      expect: { text: '6 letters (6): listen, silent, enlist | rarer: tinsel, inlets, elints', data: { count: 6 } },
      source: 'ENABLE word list; checked by hand that each uses e, i, l, n, s, t once',
    },
    {
      title: 'a blank tile, words starting with c',
      args: { letters: 'ca?', length: 3, startsWith: 'c' },
      expect: { text: '3 letters (9): can, car, cat, cab, cap, cam, cad | rarer: caw, cay' },
      source: 'ENABLE word list',
    },
    { title: 'two-letter words too', args: { letters: 'tea', minLength: 2 }, expect: { text: '3 letters (5): eat, tea, ate, tae, eta\n2 letters (5): at, et, ae, te, ta' }, source: 'ENABLE word list, with TE from the Collins and NWL two-letter lists' },
    { title: 'QI and ZA, the most played two-letter words', args: { letters: 'qiaz', minLength: 2, length: 2 }, expect: { data: { count: 3 } }, source: 'Collins Scrabble Words two-letter list (also in NWL)' },
    { title: 'only letters and ?', args: { letters: 'ab1' }, expect: { error: '"letters"' } },
  ],
  'wordle-helper': [
    {
      args: { guesses: 'crane ybbbb\nmoist bgbbb' },
      expect: { text: 'Candidates (6): vouch, pouch, pooch, hooch | rarer: jocko, pocky', data: { count: 6 } },
      source: 'ENABLE word list; checked by hand: c in the word but not first, o second, none of r, a, n, e, m, i, s, t',
    },
    {
      title: 'a grey copy of a green letter means only one',
      args: { guesses: 'speed bbbgb\nabbey bbbgy' },
      expect: { text: 'Candidates (11): flyer, foyer, fryer | rarer: hymen, yokel, coyer, toyer, tuyer, twyer, wryer, xylem' },
      source: 'ENABLE word list; checked by hand: one e, fourth; y in the word but not fifth',
    },
    { title: 'simple fields', args: { pattern: '?ight', absent: 'lnrfs' }, expect: { text: 'Candidates (7): might, eight, tight | rarer: wight, bight, dight, hight' }, source: 'ENABLE word list' },
    { title: 'marks must match the word length', args: { guesses: 'crane byg' }, expect: { error: 'crane byg' } },
  ],
  'baby-name-explorer': [
    {
      title: 'look up a name',
      args: { name: 'liam' },
      expect: {
        text: 'Liam (boys)\nTotal births 1880-2025: 358,536\nPeak year: 2024, with 22,252 births\nBest rank: 1, in 2017-2025\nIn 2025: rank 1, 20,818 births (1.22% of boys)\nChange since 2015: +13% (18,410 births then)\nBy decade:\n'
          + '  1880s          0\n  1890s          0\n  1900s          0\n  1910s          0\n  1920s          0\n  1930s          0\n  1940s          5 ▁\n  1950s        117 ▁\n  1960s        400 ▁\n  1970s        784 ▁\n  1980s      1,527 ▁\n  1990s     11,904 ▁\n  2000s     44,940 ▃\n  2010s    174,017 █\n  2020-25  124,842 ▆',
        data: { name: 'Liam' },
      },
      source: 'SSA yob1880-yob2025 files: Liam,M lines summed with awk (358,536; largest 22,252 in yob2024.txt)',
    },
    {
      title: 'a name given to girls and boys, ranked in a chosen year',
      args: { name: 'Jordan', year: 1997 },
      expect: { contains: ['Jordan (boys)\nTotal births 1880-2025: 401,196\nPeak year: 1990, with 16,137 births\nBest rank: 26, in 1997\nIn 1997: rank 26, 14,761 births (0.78% of boys)', 'Jordan (girls)\nTotal births 1880-2025: 135,599\nPeak year: 1997, with 7,167 births\nBest rank: 40, in 1997'] },
      source: 'SSA national data',
    },
    {
      title: 'top names of the latest year',
      args: { limit: 5 },
      expect: { text: 'Top girls\' names, 2025\n1  Olivia     13,544\n2  Charlotte  13,400\n3  Emma       12,754\n4  Amelia     12,699\n5  Sophia     12,561\n… and 5,533 more\n\nTop boys\' names, 2025\n1  Liam      20,818\n2  Noah      20,358\n3  Oliver    14,939\n4  Theodore  13,355\n5  Henry     12,020\n… and 4,434 more' },
      source: 'SSA yob2025.txt: the first five lines of each sex',
    },
    {
      title: 'rising four-letter boys\' names starting with Z',
      args: { sex: 'male', startsWith: 'z', length: 4, trend: 'rising', limit: 5 },
      expect: { text: 'Boys\' names starting with "Z", 4 letters, rising since 2015, 2025\n142  Zion  2,496  +47%\n251  Zayn  1,381  +239%\n567  Zain    522  +51%\n632  Zayd    442  +139%\n675  Zaid    402  +61%\n… and 7 more' },
      source: 'SSA yob2015.txt and yob2025.txt: Zion 1,694 then 2,496 (line 142 of the boys)',
    },
    { title: 'the first year', args: { year: 1880, sex: 'female', limit: 3 }, expect: { text: 'Top girls\' names, 1880\n1  Mary  7,065\n2  Anna  2,604\n3  Emma  2,003\n… and 939 more' }, source: 'SSA yob1880.txt' },
    { title: 'a name not in the data', args: { name: 'Xyzzy' }, expect: { text: 'No record of "Xyzzy". The data keeps names with at least 1,000 US births since 1880, or a top-1,000 rank in some year.' } },
    { title: 'years run from 1880 to 2025', args: { year: 1870 }, expect: { error: '"year" must be a whole number from 1880 to 2025' } },
    { title: 'a trend needs a year 10 years in', args: { year: 1885, trend: 'rising' }, expect: { error: '1890 or later' } },
  ],
  'secret-santa': [
    { args: { names: SANTA, seed: 'xmas' }, expect: { text: 'Ada → Bob\nBob → Cy\nCy → Dee\nDee → Ada\n\nSeed: xmas' }, source: 'seeded draw; checked: nobody draws themselves' },
    { title: 'partners excluded, one loop', args: { names: SANTA, exclusions: 'Ada: Bob', oneCircle: true, seed: 'xmas' }, expect: { text: 'Ada → Cy\nBob → Dee\nCy → Bob\nDee → Ada\n\nSeed: xmas' }, source: 'seeded draw; checked: Ada and Bob never draw each other, one loop Ada-Cy-Bob-Dee' },
    { title: 'random: shape only', args: { names: 'Ada\nBob' }, expect: { matches: '^Ada → Bob\\nBob → Ada\\n\\nSeed: [a-z2-9]{8}$' } },
    { title: 'impossible exclusions are an error', args: { names: 'Ada\nBob', exclusions: 'Ada: Bob' }, expect: { error: 'No draw fits' } },
    { title: 'unknown names in exclusions are an error', args: { names: SANTA, exclusions: 'Ada: Zed' }, expect: { error: '"Zed"' } },
  ],
  'team-generator': [
    { args: { names: 'Ada\nBob\nCy\nDee\nEve', seed: 'gym' }, expect: { text: 'Team 1 (3): Eve, Cy, Ada\nTeam 2 (2): Bob, Dee\n\nSeed: gym' }, source: 'seeded draw; checked: sizes 3 and 2' },
    {
      title: 'balanced by rating',
      args: { names: 'Ada, 9\nBob, 7\nCy, 6\nDee, 5\nEve, 3\nFay, 2', ratings: true, seed: 'gym' },
      expect: { text: 'Team 1 (3, total 16): Ada, Dee, Fay\nTeam 2 (3, total 16): Bob, Cy, Eve\n\nSeed: gym', data: { teams: [{ team: 1, total: 16 }, { team: 2, total: 16 }] } },
      source: 'by hand: 9 to team 1; 7, 6 to team 2 (13); 5 to team 1 (14); 3 to team 2 (16); 2 to team 1 (16)',
    },
    { title: 'more teams than people is an error', args: { names: 'Ada\nBob', teams: 3 }, expect: { error: 'Cannot make 3 teams' } },
  ],
  'tournament-bracket': [
    {
      title: 'six teams: the top two seeds get byes',
      args: { teams: 'Ada\nBob\nCy\nDee\nEve\nFay' },
      expect: { text: 'Quarter-finals\nAda (1) has a bye\nMatch 1: Dee (4) v Eve (5)\nBob (2) has a bye\nMatch 2: Cy (3) v Fay (6)\n\nSemi-finals\nMatch 3: Ada (1) v Winner of match 1\nMatch 4: Bob (2) v Winner of match 2\n\nFinal\nMatch 5: Winner of match 3 v Winner of match 4', data: { matches: 5 } },
      source: 'standard 8-place seeding 1-8, 4-5, 2-7, 3-6; seeds 7 and 8 are byes',
    },
    {
      title: 'round robin, odd count: one team rests each round',
      args: { teams: 'Ada\nBob\nCy', type: 'round-robin' },
      expect: { text: 'Round 1\nMatch 1: Bob v Cy\nAda rests\n\nRound 2\nMatch 2: Cy v Ada\nBob rests\n\nRound 3\nMatch 3: Ada v Bob\nCy rests', data: { matches: 3 } },
      source: 'circle method by hand: every pair meets once',
    },
    { title: 'SVG drawing', args: { teams: 'Ada\nBob', output: 'svg' }, expect: { matches: '^<svg xmlns="http://www.w3.org/2000/svg"[^>]*>.*<text[^>]*>Final</text>.*Ada \\(1\\).*Bob \\(2\\).*</svg>$' } },
    { title: 'names must differ', args: { teams: 'Ada\nada' }, expect: { error: '"ada" is listed twice' } },
  ],
  'element-lookup': [
    { args: { query: 'Fe' }, expect: { text: 'Iron (Fe)\nAtomic number: 26\nAtomic mass: 55.845\nCategory: transition metal\nGroup: 8, period: 4, block: d\nElectron configuration: [Ar] 3d6 4s2\nState at 20 °C: solid' }, source: 'IUPAC standard atomic weight; NIST ground-state configuration' },
    { title: 'by number: copper breaks the filling order', args: { query: '29' }, expect: { data: { symbol: 'Cu', name: 'Copper', mass: 63.546, configuration: '[Ar] 3d10 4s1', group: 11 } }, source: 'NIST ground-state configuration' },
    { title: 'American spelling', args: { query: 'cesium' }, expect: { data: { symbol: 'Cs', number: 55, category: 'alkali metal' } }, source: 'IUPAC' },
    { title: 'no stable isotope: mass number in brackets', args: { query: 'Tc' }, expect: { contains: ['Atomic mass: [97] (mass number of the longest-lived isotope)'] }, source: 'IUPAC' },
    { title: 'unknown element', args: { query: 'Xy' }, expect: { error: 'No element matches' } },
  ],
};
