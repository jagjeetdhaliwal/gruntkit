import { defineTool, type Tool } from '../registry.ts';
import { tournament } from '../engines/everyday/bracket.ts';
import { citation } from '../engines/everyday/citation.ts';
import { secretSanta, teamGenerator } from '../engines/everyday/draws.ts';
import { elementLookup } from '../engines/everyday/elements.ts';
import { glitchText } from '../engines/everyday/glitch.ts';
import { listJoin, removeLineBreaks } from '../engines/everyday/lists.ts';
import { symbolSearch } from '../engines/everyday/symbols.ts';
import { wordleHelp, wordUnscramble } from '../engines/everyday/words.ts';
import { babyNames } from '../engines/everyday/baby-names.ts';

export const everydayTools: Tool[] = [
  // Text
  defineTool(glitchText, { id: 'glitch-text', name: 'Glitch Text Generator', category: 'text', preset: { mode: 'add' },
    description: 'Make "glitch" (zalgo) text by stacking random Unicode combining marks above, through and below each character; choose how heavy it gets, and use a seed to get the same result again.',
    keywords: ['zalgo', 'creepy text', 'cursed text', 'combining marks', 'corrupted'] }),
  defineTool(glitchText, { id: 'glitch-text-remover', name: 'Glitch Text Remover', category: 'text', preset: { mode: 'remove' },
    description: 'Clean glitch (zalgo) text by deleting Unicode combining marks; accented letters typed as single characters, such as é, are kept.',
    keywords: ['unzalgo', 'remove zalgo', 'combining marks', 'clean text'] }),
  defineTool(symbolSearch, { id: 'symbol-search', name: 'Symbol Search', category: 'text',
    description: 'Find a symbol to copy by its Unicode name or a common word: arrows, stars, hearts, ticks, currency, maths, punctuation, shapes and more; returns each with its code point.',
    keywords: ['unicode', 'special characters', 'copy and paste', 'character map', 'emoji'] }),
  defineTool(removeLineBreaks, { id: 'remove-line-breaks', name: 'Remove Line Breaks', category: 'text',
    description: 'Join lines broken in the middle of sentences, as in text copied from a PDF or email; keep blank-line paragraph breaks or make everything one line, and optionally rejoin hyphenated words.',
    keywords: ['join lines', 'unwrap', 'reflow', 'pdf text', 'newlines'] }),
  defineTool(listJoin, { id: 'list-to-comma', name: 'List to Comma-Separated', category: 'text', preset: { direction: 'join' },
    description: 'Turn a list with one item per line into one line of comma-separated values, or use any other separator; optionally quote each item, trim, skip blanks and drop repeats.',
    keywords: ['comma separated', 'join lines', 'csv line', 'delimiter', 'column to row'] }),
  defineTool(listJoin, { id: 'comma-to-list', name: 'Comma-Separated to List', category: 'text', preset: { direction: 'split' },
    description: 'Split comma-separated (or other separated) values into a list with one item per line, removing surrounding quotes if you say which kind.',
    keywords: ['split', 'one per line', 'row to column', 'delimiter', 'explode'] }),
  defineTool(citation, { id: 'citation-generator', name: 'Citation Generator', category: 'text',
    description: 'Format a reference for a book, journal article or web page in APA 7, MLA 9, Chicago or Harvard style from the details you type, with the in-text form. Nothing is looked up online.',
    keywords: ['reference', 'bibliography', 'apa', 'mla', 'chicago', 'harvard', 'works cited', 'cite'] }),

  // Word games
  defineTool(wordUnscramble, { id: 'word-unscrambler', name: 'Word Unscrambler', category: 'text',
    description: 'List the English words you can make from a set of letters, with ? for a blank, grouped by length and common words first; filter by length, start, end, contents or a pattern. Uses the ENABLE word list.',
    keywords: ['anagram', 'unscramble', 'scrabble', 'words with friends', 'letters', 'word finder'] }),
  defineTool(wordleHelp, { id: 'wordle-helper', name: 'Wordle Helper', category: 'text',
    description: 'List the words that fit your Wordle clues (green, yellow and grey letters), common words first. Candidates come from a general English word list (ENABLE), not Wordle\'s own answer list.',
    keywords: ['wordle', 'wordle solver', 'five letter words', 'word puzzle', 'hints'] }),

  // Draws, teams and tournaments
  defineTool(secretSanta, { id: 'secret-santa', name: 'Secret Santa Generator', category: 'utilities',
    description: 'Draw Secret Santa pairs: nobody draws themselves, pairs you exclude (such as partners) are avoided, and a seed makes the draw repeatable. Optionally one closed loop.',
    keywords: ['gift exchange', 'kris kringle', 'draw names', 'christmas', 'secret santa'] }),
  defineTool(teamGenerator, { id: 'team-generator', name: 'Random Team Generator', category: 'utilities',
    description: 'Split a list of names into a number of random teams whose sizes differ by at most one, or balance teams by a rating after each name; repeatable with a seed.',
    keywords: ['random teams', 'split groups', 'pick teams', 'group maker', 'balanced teams'] }),
  defineTool(tournament, { id: 'tournament-bracket', name: 'Tournament Bracket Generator', category: 'utilities',
    description: 'Make a single-elimination bracket from a seeded list, with byes for the top seeds, or a round-robin schedule where everyone meets once; as text or an SVG drawing.',
    keywords: ['bracket', 'knockout', 'round robin', 'fixtures', 'schedule', 'seeding'] }),

  // Names
  defineTool(babyNames, { id: 'baby-name-explorer', name: 'Baby Name Popularity Explorer (US)', category: 'utilities',
    description: 'How popular a first name has been in the US since 1880: births each year by sex, peak year, rank and total births; or the top names of any year, filtered by first letters, length or trend. Source: US Social Security Administration, national baby-name data (names with at least 5 births), through 2025. Kept: every year\'s count for each name with at least 1,000 births in all or a top-1,000 rank in some year, so ranks are exact down to 1,000.',
    keywords: ['baby names', 'name popularity', 'popular names', 'name rank', 'ssa names', 'top baby names', 'name trends', 'first names'] }),

  // Science
  defineTool(elementLookup, { id: 'element-lookup', name: 'Element Lookup', category: 'utilities',
    description: 'Look up a chemical element by symbol, name or atomic number: atomic mass, category, group, period, block, electron configuration and state at room temperature.',
    keywords: ['periodic table', 'chemistry', 'atomic number', 'atomic mass', 'electron configuration'] }),
];
