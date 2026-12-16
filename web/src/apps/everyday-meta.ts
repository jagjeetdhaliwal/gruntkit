// Names and descriptions of the symbol picker, the speed tests, flashcards and the
// periodic table, kept apart from their code and data (see index.ts).
import type { AppMeta } from './types.ts';

export const symbolsMeta: AppMeta = {
  id: 'symbols-copy-paste',
  name: 'Symbols to Copy and Paste',
  description: 'Browse and search arrows, stars, hearts, ticks, currency, maths and other symbols, and copy one with a click. Picked symbols collect in a box you can copy in one go.',
  category: 'text',
  keywords: ['copy and paste symbols', 'special characters', 'star symbol', 'heart symbol', 'arrow symbol', 'tick symbol', 'unicode characters', 'character map'],
  features: [
    'About 400 symbols in 13 groups',
    'Search by name, or narrow to one group',
    'A click copies the symbol to the clipboard',
    'Picked symbols collect in a box to copy all at once',
    'Offers to search all groups when one group has no match',
  ],
  keys: [{ on: ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'], does: 'move between symbols' }],
};

export const typingTestMeta: AppMeta = {
  id: 'typing-test',
  name: 'Typing Speed Test',
  description: 'Type a short passage and see your speed in words per minute and your accuracy, with mistakes marked as you go. Choose a time limit or type to the end.',
  category: 'text',
  keywords: ['typing test', 'wpm', 'words per minute', 'typing speed', 'keyboard practice', 'touch typing'],
  features: [
    '7 passages, with a button for a new one',
    'Time limit of 30 seconds, 1 minute or 2 minutes, or type to the end',
    'Mistakes marked in the passage as you type',
    'A wrong, doubled or dropped letter counts as one error, not everything after it',
    'Net and raw words per minute, accuracy and error count',
    'The clock starts with your first key',
    'Pasting is blocked',
  ],
};

export const clickSpeedMeta: AppMeta = {
  id: 'click-speed-test',
  name: 'Click Speed Test',
  description: 'Click as fast as you can for 5, 10 or 30 seconds and see your clicks per second (CPS), with your best score for each length.',
  category: 'utilities',
  keywords: ['cps test', 'clicks per second', 'click test', 'mouse speed', 'clicker'],
  features: [
    'Rounds of 5, 10 or 30 seconds',
    'Clicks, clicks per second and time left as you click',
    'Best score for each length while the page is open',
    'The clock starts with your first click',
    'A short pause after a round, so stray clicks do not start the next one',
  ],
};

export const flashcardsMeta: AppMeta = {
  id: 'flashcards',
  name: 'Flashcards',
  description: 'Make a deck from "term, definition" lines, then flip, shuffle and mark the cards you know. The deck and your progress stay in this browser.',
  category: 'text',
  keywords: ['flashcards', 'study cards', 'revision', 'memorise', 'quiz', 'vocabulary'],
  features: [
    'Make a deck from term, definition lines, split at the first tab or comma',
    'Says which lines could not become cards',
    'Turn a card over, or show the definition first',
    'A card marked "I knew it" leaves the round; "Not yet" keeps it',
    'Shuffle, and start over',
    'Starts with a small French sample deck',
  ],
  keys: [{ on: ['ArrowRight'], does: 'next card' }],
};

export const periodicTableMeta: AppMeta = {
  id: 'periodic-table',
  name: 'Periodic Table',
  description: 'An interactive periodic table of all 118 elements, coloured by category: pick an element for its atomic mass, group, period, block and electron configuration, or search by name.',
  category: 'utilities',
  keywords: ['periodic table', 'elements', 'chemistry', 'atomic number', 'atomic mass', 'electron configuration'],
  features: [
    'All 118 elements in the standard layout, with the lanthanides and actinides below',
    'Coloured by 10 categories, with a legend',
    'Atomic mass, group, period, block, electron configuration and state at 20 °C',
    'Search by symbol, name, atomic number or category; the rest are dimmed',
    'Mass in brackets for elements with no stable isotope',
    'Predicted electron configurations are marked',
  ],
  keys: [{ on: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'], does: 'move between elements' }],
};
