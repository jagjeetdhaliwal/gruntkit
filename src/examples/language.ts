import type { Examples } from './types.ts';

export const languageExamples: Examples = {
  'grammar-checker': [
    { args: { input: 'This is an test. Their going to the park tomorow. I has a apple.' },
      expect: {
        text: '5 problems found.\n1. Line 1, column 9, "an" (Miscellaneous): Incorrect indefinite article. Suggestion: "a".\n2. Line 1, column 18, "Their" (Grammar): Did you mean `they\'re`? Suggestion: "They\'re".\n3. Line 1, column 42, "tomorow" (Spelling): Did you mean to spell `tomorow` this way? Suggestion: "tomorrow" or "tomorrows" or "Comoros".\n4. Line 1, column 53, "has" (Agreement): The form of the verb must agree in grammatical number with the pronoun. Suggestion: "have".\n5. Line 1, column 57, "a" (Miscellaneous): Incorrect indefinite article. Suggestion: "an".\n\nWith the first suggestion for each:\nThis is a test. They\'re going to the park tomorrow. I have an apple.',
        data: { count: 5, corrected: 'This is a test. They\'re going to the park tomorrow. I have an apple.' },
      },
      source: 'Harper 3.2.0 (harper.js); each fix checked by hand' },
    { title: 'a repeated word, in British English', args: { input: 'The colour of the sky is is grey.', dialect: 'british' },
      expect: { data: { count: 1, issues: [{ start: 22, end: 27, line: 1, column: 23, kind: 'Repetition', problem: 'is is', suggestions: [{ kind: 'replace', text: 'is' }] }], corrected: 'The colour of the sky is grey.' } } },
    { title: 'the same words in American English', args: { input: 'The colour of the sky is grey.', dialect: 'american' },
      expect: { data: { count: 2, corrected: 'The color of the sky is gray.' } } },
    { title: 'nothing to fix', args: { input: 'Everything here is fine.' }, expect: { text: 'No problems found.', data: { count: 0 } } },
    { title: 'empty text', args: { input: '  ' }, expect: { error: 'There is no text to check' } },
  ],
  'spell-checker': [
    { args: { input: 'I recieve teh colour of NASA\'s www.example.com flavor-ful words2 today.' },
      expect: { text: '3 misspelt words in 3 places, of 8 words checked (English (UK)):\nrecieve (line 1, column 3): receive, relieve\nteh (line 1, column 11): ten, eh, meh, tea, tech\nflavor-ful (line 1, column 48): flavourful' },
      source: 'nspell with the SCOWL en_GB dictionary (dictionary-en-gb 3.0.0); web addresses and words with digits are skipped' },
    { title: 'American spelling, with a word to accept', args: { input: 'Gruntkit checks the colour and the color.', language: 'en-US', ignore: 'Gruntkit' },
      expect: { text: '1 misspelt word in 1 place, of 7 words checked (English (US)):\ncolour (line 1, column 21): color', data: { count: 1, misspellings: [{ word: 'colour', start: 20, end: 26, line: 1, column: 21, suggestions: ['color'] }] } } },
    { title: 'French', args: { input: 'Le chat est sur la tabel.', language: 'fr' },
      expect: { text: '1 misspelt word in 1 place, of 6 words checked (French):\ntabel (line 1, column 20): label, table, Abel, Babel, Mabel' } },
    { title: 'all right', args: { input: 'All good here.' }, expect: { text: 'No spelling mistakes found in 3 words (English (UK)).', data: { count: 0 } } },
  ],
  thesaurus: [
    { args: { word: 'happy' },
      expect: { text: 'happy: 4 meanings\nSynonyms: blessed, blissful, bright, golden, halcyon, prosperous, laughing, riant, felicitous, fortunate, glad, willing, well-chosen\n\nAdjective\n1. enjoying or showing or marked by joy or pleasure\n   e.g. "a happy smile"; "spent many happy days on the beach"\n   Similar: blessed, blissful, bright, golden, halcyon, prosperous, laughing, riant\n   Opposite: unhappy\n2. marked by good fortune\n   e.g. "a felicitous life"; "a happy outcome"\n   Same: felicitous\n   Similar: fortunate\n3. eagerly disposed to act or to be of service\n   e.g. "glad to help"\n   Same: glad\n   Similar: willing\n4. well expressed and to the point\n   e.g. "a happy turn of phrase"; "a few well-chosen words"\n   Same: well-chosen\n   Similar: felicitous\n\nFrom WordNet 3.1 (Princeton University).' },
      source: 'WordNet 3.1 data.adj: the four senses of happy, in index.adj order' },
    { title: 'an inflected form, verbs only', args: { word: 'running', partOfSpeech: 'verb', limit: 2, examples: false },
      expect: { text: 'running (run): 2 meanings\nSynonyms: scat, scarper, turn tail, lam, run away, hightail it, bunk, head for the hills, take to the woods, escape, fly the coop, break away\n\nVerb\n1. move fast by using one\'s feet, with one foot off the ground at any given time\n   Broader: travel rapidly, speed, hurry, zip\n2. flee; take to one\'s heels; cut and run\n   Same: scat, scarper, turn tail, lam, run away, hightail it, bunk, head for the hills, take to the woods, escape, fly the coop, break away\n   Broader: leave, go forth, go away\n\nFrom WordNet 3.1 (Princeton University).' } },
    { title: 'a phrasal verb', args: { word: 'look up', partOfSpeech: 'verb' },
      expect: { data: { count: 1, synonyms: ['consult', 'refer'], meanings: [{ partOfSpeech: 'verb', definition: 'seek information from', examples: ['You should consult the dictionary', 'refer to your notes'] }] } } },
    { title: 'not a word', args: { word: 'xyzzyq' }, expect: { text: '"xyzzyq" is not in WordNet. Check the spelling, or try the base form (run, not running).', data: { count: 0 } } },
  ],
  'translator-offline': [
    { args: { input: 'Where is the train station? It is next to the old bridge.', from: 'en', to: 'de' },
      expect: { text: 'Wo ist der Bahnhof? Es ist neben der alten Brücke.', data: { from: 'en', to: 'de', via: [] } },
      source: 'Firefox Translations tiny en-de model (registry 0.3.3) run by bergamot-translator 0.4.9' },
    { title: 'paragraphs stay apart', args: { input: 'The weather is nice today.\n\nI would like a cup of coffee, please.', from: 'en', to: 'es' },
      expect: { text: 'El tiempo es agradable hoy.\n\nMe gustaría una taza de café, por favor.' } },
    { title: 'German to French, through English', args: { input: 'Der Hund schläft im Garten.', from: 'de', to: 'fr' },
      expect: { text: 'Le chien dort dans le jardin.', data: { via: ['en'] } } },
    { title: 'the same language', args: { input: 'Bonjour', from: 'fr', to: 'fr' }, expect: { text: 'Bonjour' } },
  ],
};
