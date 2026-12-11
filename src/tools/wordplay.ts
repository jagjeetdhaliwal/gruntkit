import { defineTool, type Tool } from '../registry.ts';
import { crosswordHelp, randomWord, rhymeFind } from '../engines/everyday/word-finders.ts';
import { bibtexFormatter } from '../engines/text/bibtex.ts';
import { fantasyNameGenerator, languageDetect, leetspeak, pigLatin, randomLetter, randomSentence, usernameGenerator } from '../engines/text/wordplay.ts';

// Word games, word finders, name generators, language detection and BibTeX.
export const wordplayTools: Tool[] = [
  defineTool(pigLatin, { id: 'pig-latin', name: 'Pig Latin Translator', category: 'text',
    description: 'Turn English into Pig Latin: the opening consonants move to the end with "ay" (string becomes ingstray), and words that start with a vowel get "way".',
    keywords: ['pig latin', 'igpay atinlay', 'secret language', 'kids word game', 'translate to pig latin'] }),
  defineTool(leetspeak, { id: 'leetspeak', name: 'Leetspeak Converter', category: 'text',
    description: 'Write text in leetspeak (h3ll0 w0rld) at three levels, from simple digit swaps to every letter in symbols, or read basic leetspeak back as letters.',
    keywords: ['leet', '1337', 'l33t speak', 'gamer name', 'leet translator', 'hacker text'] }),
  defineTool(languageDetect, { id: 'language-detector', name: 'Language Detector', category: 'text',
    description: 'Tell which language a text is in: 18 languages by their own script and 29 more by their most common words and accented letters, with the runners-up.',
    keywords: ['detect language', 'what language is this', 'identify language', 'language identifier', 'which language'] }),
  defineTool(bibtexFormatter, { id: 'bibtex-formatter', name: 'BibTeX Formatter and to APA', category: 'text',
    description: 'Tidy a .bib file (aligned fields, braces, sorted entries, duplicate keys flagged) or turn its entries into an APA, MLA, Chicago or Harvard reference list.',
    keywords: ['bibtex', 'bib file', 'bibtex to apa', 'reference list', 'bibliography', 'latex citations', 'google scholar bibtex'] }),
  defineTool(crosswordHelp, { id: 'crossword-helper', name: 'Crossword Helper', category: 'text',
    description: 'Find words that fit the squares you have, such as c?t or ?a??le, with letters to include or rule out; common words first, from the 172,823-word ENABLE list.',
    keywords: ['crossword solver', 'missing letters', 'word pattern', 'fill in the blanks', 'crossword answer', 'letter pattern finder'] }),
  defineTool(rhymeFind, { id: 'rhyme-finder', name: 'Rhyme Finder (by Spelling)', category: 'text',
    description: 'Find words that rhyme by spelling: words ending the same way from the last vowel (light, night, fright), common ones first. Sound-alike spellings are not matched.',
    keywords: ['rhyming words', 'words that rhyme', 'rhyme dictionary', 'rhymes for', 'poem rhymes', 'song lyrics rhyme'] }),

  defineTool(randomWord, { id: 'random-word', name: 'Random Word Generator', category: 'utilities',
    description: 'Draw random English words for drawing games, charades or writing prompts: everyday words or the whole ENABLE list, by length and first letters.',
    keywords: ['random word', 'word generator', 'pictionary words', 'random english word', 'drawing prompt', 'word picker'] }),
  defineTool(randomSentence, { id: 'random-sentence', name: 'Random Sentence Generator', category: 'utilities',
    description: 'Make up random, grammatical and slightly silly sentences for writing prompts, typing practice or icebreakers.',
    keywords: ['random sentence', 'sentence generator', 'writing prompt', 'story starter', 'nonsense sentence'] }),
  defineTool(randomLetter, { id: 'random-letter', name: 'Random Letter Generator', category: 'utilities',
    description: 'Draw random letters for word games such as Scattergories: the whole alphabet, vowels, consonants or your own set, evenly or as often as in English.',
    keywords: ['random letter', 'letter generator', 'scattergories letter', 'pick a letter', 'alphabet picker', 'random alphabet'] }),
  defineTool(usernameGenerator, { id: 'username-generator', name: 'Username Generator', category: 'utilities',
    description: 'Ideas for a new handle: adjective and noun pairs such as SwiftOtter42, joined the way you like, optionally built around a word of your own.',
    keywords: ['username ideas', 'gamertag generator', 'handle generator', 'nickname generator', 'screen name', 'cool usernames'] }),
  defineTool(fantasyNameGenerator, { id: 'fantasy-name-generator', name: 'Fantasy Name Generator', category: 'utilities',
    description: 'Invent names for elves, dwarves, orcs, humans, halflings and dragons for D&D characters and stories, with clan or family names.',
    keywords: ['fantasy names', 'dnd name generator', 'elf names', 'dwarf names', 'character name', 'rpg names'] }),
];
