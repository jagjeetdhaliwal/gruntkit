import { defineTool, type Tool } from '../registry.ts';
import { asciiBanner } from '../engines/writing/banner.ts';
import { textToHandwriting, wordCloud } from '../engines/writing/drawings.ts';
import { emojiSearch, removeEmojis } from '../engines/writing/emoji.ts';
import { kaomoji } from '../engines/writing/kaomoji.ts';
import { compareLists, textToTable } from '../engines/writing/lists.ts';
import { brailleTranslator, natoAlphabet } from '../engines/writing/spelling.ts';
import {
  invisibleText, lineFilter, palindromeCheck, prefixSuffix, removeAccents, removePunctuation, reverseText, splitText, textColumns, textRepeat,
  unicodeNormalize, wrapText,
} from '../engines/writing/transform.ts';
import { characterFrequency, keywordDensity, passiveVoice, readabilityScore, syllableCounter, wordFrequency } from '../engines/writing/words.ts';

export const writingTools: Tool[] = [
  // Emoji, kaomoji and special characters
  defineTool(emojiSearch, { id: 'emoji-search', name: 'Emoji Search', category: 'text',
    description: 'Find an emoji to copy by its name (the short name phones show, such as "red heart", or the older Unicode name) or a common word such as "laugh", "love" or "thumbs up"; returns each with its code point. Single emoji only: a pasted skin-tone, flag or joined emoji is named by its parts.',
    keywords: ['emoji', 'emoji copy and paste', 'emoji finder', 'emoji meaning', 'emoji keyboard', 'smiley'] }),
  defineTool(kaomoji, { id: 'kaomoji', name: 'Kaomoji', category: 'text',
    description: 'Japanese-style text faces to copy, such as ¯\\_(ツ)_/¯ and (╯°□°）╯︵ ┻━┻, grouped by feeling (happy, love, sad, angry, shrug, table flip, animals and more) and searchable by word.',
    keywords: ['text faces', 'japanese emoticons', 'shrug', 'table flip', 'lenny face', 'emoticon'] }),
  defineTool(asciiBanner, { id: 'ascii-art-text', name: 'ASCII Art Text Generator', category: 'text',
    description: 'Write text in big letters made of characters (#, █ or with a shadow) for READMEs, code comments and terminals, using built-in 5-row letters or a FIGlet font (.flf) you provide.',
    keywords: ['figlet', 'banner', 'big text', 'text art', 'ascii banner', 'readme header'] }),
  defineTool(invisibleText, { id: 'invisible-text', name: 'Invisible Character', category: 'text',
    description: 'Make blank characters that apps treat as text: the Hangul filler (U+3164) often accepted as an empty name in games, the Braille blank, zero-width space, no-break space and others.',
    keywords: ['blank character', 'empty name', 'invisible name', 'blank text', 'hangul filler', 'zero width space'] }),
  defineTool(removeEmojis, { id: 'remove-emojis', name: 'Remove Emojis', category: 'text',
    description: 'Delete every emoji from text, including skin tones, flags, keycaps and joined sequences such as family emoji, and tidy the spaces they leave; returns how many were removed.',
    keywords: ['strip emoji', 'emoji remover', 'plain text', 'clean text'] }),

  // Changing text
  defineTool(textRepeat, { id: 'text-repeater', name: 'Text Repeater', category: 'text',
    description: 'Repeat a word, line or message a number of times, with new lines, spaces or any separator between the copies, and optionally number them.',
    keywords: ['repeat text', 'duplicate text', 'copy n times', 'multiply text'] }),
  defineTool(reverseText, { id: 'reverse-text', name: 'Reverse Text', category: 'text',
    description: 'Write text backwards: the whole text, the order of the words, or each word spelt backwards in place. Emoji and accented letters stay whole. Mirror mode also swaps in mirror-image letters.',
    keywords: ['backwards text', 'reverse string', 'reverse words', 'flip text', 'mirror'] }),
  defineTool(prefixSuffix, { id: 'add-prefix-suffix', name: 'Add Prefix and Suffix to Lines', category: 'text',
    description: 'Add text to the start and end of every line: bullets, quotes, commas or numbers ({n} is the line number); empty lines can be left alone.',
    keywords: ['prefix lines', 'suffix lines', 'add text to each line', 'quote lines', 'bullet list', 'wrap lines in quotes'] }),
  defineTool(wrapText, { id: 'wrap-text', name: 'Wrap Text', category: 'text',
    description: 'Hard-wrap text so no line is longer than a width you choose (72 for commit messages), breaking at spaces and keeping each line\'s indent; optionally refill paragraphs first.',
    keywords: ['word wrap', 'line length', 'hard wrap', 'fold', 'fmt', 'commit message'] }),
  defineTool(textColumns, { id: 'text-columns', name: 'Extract Column from Text', category: 'text',
    description: 'Keep chosen fields from each line, such as the 3rd word of every log line or columns 2 to 4 of a tab-separated list, split by spaces, tabs, commas or any text, like cut or awk.',
    keywords: ['cut', 'awk', 'field', 'column', 'extract column', 'nth word'] }),
  defineTool(lineFilter, { id: 'line-filter', name: 'Filter Lines', category: 'text',
    description: 'Keep or remove the lines that contain, start with, end with or equal any of your terms, or match a regular expression, like grep; returns the lines and how many were kept.',
    keywords: ['grep', 'filter lines', 'remove lines containing', 'keep lines containing', 'search lines'] }),
  defineTool(splitText, { id: 'split-text', name: 'Split Text into Chunks', category: 'text',
    description: 'Cut long text into chunks of at most N characters, words, lines or sentences, without breaking words, with optional overlap between chunks for language-model context limits.',
    keywords: ['chunk text', 'text splitter', 'split by characters', 'llm chunks', 'sms split', 'token limit'] }),

  // Cleaning
  defineTool(removePunctuation, { id: 'remove-punctuation', name: 'Remove Punctuation', category: 'text',
    description: 'Delete punctuation marks from text, keeping apostrophes and hyphens inside words unless told otherwise; optionally remove symbols too.',
    keywords: ['strip punctuation', 'clean text', 'letters only', 'text cleanup'] }),
  defineTool(removeAccents, { id: 'remove-accents', name: 'Remove Accents', category: 'text',
    description: 'Take accents and other marks off letters (crème brûlée becomes creme brulee) and write letters such as ß, æ, ø and ł in plain Latin.',
    keywords: ['diacritics', 'strip accents', 'ascii', 'unaccent', 'transliterate'] }),
  defineTool(unicodeNormalize, { id: 'unicode-normalize', name: 'Unicode Normalizer', category: 'text',
    description: 'Put text in Unicode normal form NFC, NFD, NFKC or NFKD, so strings that look the same compare equal; reports whether anything changed and can check two strings.',
    keywords: ['nfc', 'nfd', 'nfkc', 'nfkd', 'normalization', 'compare strings', 'combining characters'] }),

  // Counting and checking
  defineTool(wordFrequency, { id: 'word-frequency', name: 'Word Frequency Counter', category: 'text',
    description: 'Count how often each word is used, most frequent first, with its share of all words; optionally skip common words such as "the" to find the ones you overuse.',
    keywords: ['word count', 'frequency', 'overused words', 'most common words', 'word list'] }),
  defineTool(keywordDensity, { id: 'keyword-density', name: 'Keyword Density Checker', category: 'text',
    description: 'List the most used words and two- and three-word phrases with how many times each appears per 100 words, or check the density of keywords you give.',
    keywords: ['seo', 'keyword density', 'keyword stuffing', 'phrase frequency', 'n-grams'] }),
  defineTool(characterFrequency, { id: 'character-frequency', name: 'Letter Frequency Counter', category: 'text',
    description: 'Count how often each letter (or every character) appears, with percentages, most frequent first or in alphabetical order; useful for ciphers and typing practice.',
    keywords: ['letter frequency', 'character count', 'frequency analysis', 'cipher', 'cryptogram'] }),
  defineTool(readabilityScore, { id: 'readability-score', name: 'Readability Score', category: 'text',
    description: 'Score how easy English text is to read: Flesch reading ease, Flesch-Kincaid grade, Gunning fog, SMOG, Coleman-Liau and ARI, from counted sentences, words and estimated syllables.',
    keywords: ['flesch', 'reading level', 'grade level', 'plain english', 'readability'] }),
  defineTool(passiveVoice, { id: 'passive-voice-finder', name: 'Passive Voice Finder', category: 'text',
    description: 'Flag phrases that look like the passive voice ("was written", "is being built") and sentences longer than a word limit, each with its line number, to help tighten writing.',
    keywords: ['passive voice', 'long sentences', 'writing style', 'editing', 'proofread'] }),
  defineTool(syllableCounter, { id: 'syllable-counter', name: 'Syllable Counter', category: 'text',
    description: 'Count the syllables in each line of English text and in total, from the CMU Pronouncing Dictionary (BSD); optionally check lines against a pattern such as 5-7-5.',
    keywords: ['syllables', 'poetry', 'meter', 'haiku', 'count syllables'] }),
  defineTool(palindromeCheck, { id: 'palindrome-checker', name: 'Palindrome Checker', category: 'text',
    description: 'Check whether a word, phrase or number reads the same backwards, ignoring spaces, punctuation, accents and case unless told otherwise; can check each line separately.',
    keywords: ['palindrome', 'reads the same backwards', 'racecar', 'word play'] }),

  // Lists and tables
  defineTool(compareLists, { id: 'compare-lists', name: 'Compare Two Lists', category: 'text',
    description: 'Compare two lists and show what is only in the first, only in the second, and in both, ignoring case, spacing and repeats unless told otherwise.',
    keywords: ['list difference', 'list comparison', 'in a not in b', 'intersection', 'union', 'vlookup'] }),
  defineTool(textToTable, { id: 'text-to-table', name: 'Text to Table', category: 'text',
    description: 'Turn rows of tab-, comma- or space-separated text (such as cells copied from a spreadsheet) into a Markdown table, an HTML table or a bordered plain-text table.',
    keywords: ['markdown table', 'html table', 'tsv to table', 'csv to markdown', 'ascii table', 'table generator'] }),

  // Pictures from text
  defineTool(wordCloud, { id: 'word-cloud', name: 'Word Cloud Generator', category: 'text',
    description: 'Draw a word cloud as an SVG picture from any text or a list of words with counts: frequent words are bigger, common words are left out, and the layout is the same every time.',
    keywords: ['word cloud', 'tag cloud', 'wordle', 'word art', 'svg'] }),
  defineTool(textToHandwriting, { id: 'text-to-handwriting', name: 'Text to Handwriting', category: 'text',
    description: 'Write typed text on ruled, squared or plain paper in a handwriting-style font, with uneven letters, as an SVG picture of one or more pages. It uses a font on the viewing device.',
    keywords: ['handwriting', 'handwritten notes', 'assignment', 'notebook', 'svg'] }),

  // Spelling out
  defineTool(natoAlphabet, { id: 'nato-alphabet', name: 'NATO Phonetic Alphabet Translator', category: 'text',
    description: 'Spell text in the NATO (ICAO) phonetic alphabet, Alfa Bravo Charlie, for reading codes over the phone, or turn code words back into text.',
    keywords: ['phonetic alphabet', 'spelling alphabet', 'alpha bravo charlie', 'radio alphabet', 'icao'] }),
  defineTool(brailleTranslator, { id: 'braille-translator', name: 'Braille Translator', category: 'text',
    description: 'Translate text to uncontracted (grade 1) Unified English Braille as Unicode Braille cells, with capital and number signs and the UEB accent signs (acute, grave, circumflex, caron, diaeresis, tilde, ring, cedilla, breve, macron), or read Braille cells back into text. Characters it cannot write are listed in unsupported.',
    keywords: ['braille', 'ueb', 'grade 1 braille', 'braille converter', 'accessibility'] }),
];
