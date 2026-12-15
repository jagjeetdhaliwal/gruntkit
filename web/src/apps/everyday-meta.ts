// Names and descriptions of the symbol picker, the speed tests, flashcards and the
// periodic table, kept apart from their code and data (see index.ts).
import type { AppMeta } from './types.ts';

export const symbolsMeta: AppMeta = {
  id: 'symbols-copy-paste',
  name: 'Symbols to Copy and Paste',
  description: 'Browse and search arrows, stars, hearts, ticks, currency, maths and other symbols, and copy one with a click. Picked symbols collect in a box you can copy in one go.',
  category: 'text',
  keywords: ['copy and paste symbols', 'special characters', 'star symbol', 'heart symbol', 'arrow symbol', 'tick symbol', 'unicode characters', 'character map'],
};

export const typingTestMeta: AppMeta = {
  id: 'typing-test',
  name: 'Typing Speed Test',
  description: 'Type a short passage and see your speed in words per minute and your accuracy, with mistakes marked as you go. Choose a time limit or type to the end.',
  category: 'text',
  keywords: ['typing test', 'wpm', 'words per minute', 'typing speed', 'keyboard practice', 'touch typing'],
};

export const clickSpeedMeta: AppMeta = {
  id: 'click-speed-test',
  name: 'Click Speed Test',
  description: 'Click as fast as you can for 5, 10 or 30 seconds and see your clicks per second (CPS), with your best score for each length.',
  category: 'utilities',
  keywords: ['cps test', 'clicks per second', 'click test', 'mouse speed', 'clicker'],
};

export const flashcardsMeta: AppMeta = {
  id: 'flashcards',
  name: 'Flashcards',
  description: 'Make a deck from "term, definition" lines, then flip, shuffle and mark the cards you know. The deck and your progress stay in this browser.',
  category: 'text',
  keywords: ['flashcards', 'study cards', 'revision', 'memorise', 'quiz', 'vocabulary'],
};

export const periodicTableMeta: AppMeta = {
  id: 'periodic-table',
  name: 'Periodic Table',
  description: 'An interactive periodic table of all 118 elements, coloured by category: pick an element for its atomic mass, group, period, block and electron configuration, or search by name.',
  category: 'utilities',
  keywords: ['periodic table', 'elements', 'chemistry', 'atomic number', 'atomic mass', 'electron configuration'],
};
