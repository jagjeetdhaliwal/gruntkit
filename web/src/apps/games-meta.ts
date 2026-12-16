// Names and descriptions of the game-night apps, kept apart from their code (see index.ts).
import type { AppMeta } from './types.ts';

export const tallyCounterMeta: AppMeta = {
  id: 'tally-counter',
  name: 'Tally Counter',
  description: 'Count people at a door, laps or anything else with a big button or the space bar, step back a mistake, and keep the count in this browser.',
  category: 'utilities',
  keywords: ['clicker counter', 'tally counter', 'people counter', 'door count', 'click counter', 'headcount'],
  features: [
    'Big count with add and take-away buttons',
    'Step size from 1 to 1000',
    'Undo a reset until the next count',
    'A label for what you are counting',
    'Count capped at plus or minus one billion',
  ],
  keys: [{ on: [' ', 'ArrowUp', '+'], does: 'add one step' }, { on: ['ArrowDown', '-'], does: 'take one step away' }],
};

export const scoreboardMeta: AppMeta = {
  id: 'scoreboard',
  name: 'Scoreboard',
  description: 'Keep score for two to six players or teams on game night: name them, add or take away points with a tap, and see who leads. Scores stay in this browser.',
  category: 'utilities',
  keywords: ['score keeper', 'scoreboard', 'game night', 'keep score', 'points counter', 'board game score'],
  features: [
    'Two to six players or teams',
    'Name each player or team',
    'Add 1, 2 or 3 points or take 1 away with a tap',
    'Shows who leads, or that all are level',
    'Asks before dropping players who have points',
    'Reset every score to 0',
  ],
};

export const chessClockMeta: AppMeta = {
  id: 'chess-clock',
  name: 'Chess Clock',
  description: 'A two-player game clock: set minutes and an increment, then tap your side or press the space bar after each move to start the other player\'s time.',
  category: 'utilities',
  keywords: ['chess timer', 'game clock', 'blitz clock', 'fischer increment', 'two player timer', 'board game timer'],
  features: [
    'Minutes each (0.5 to 180) and an increment in seconds (0 to 60)',
    'Presets: 1 + 0, 3 + 2, 5 + 0, 10 + 0 and 15 + 10',
    'Tap your side to end your move and start the other clock',
    'Pause and resume',
    'Hundredths of a second shown under 10 seconds',
    'Beeps and says who is out of time when a flag falls',
    'Both times shown in the tab title',
  ],
  keys: [{ on: [' '], does: 'end the current move' }],
};

export const bingoCallerMeta: AppMeta = {
  id: 'bingo-caller',
  name: 'Bingo Caller',
  description: 'Call 75-ball or 90-ball bingo: draw numbers at random by hand or every few seconds, read aloud if you like, with a board of every number called so far.',
  category: 'utilities',
  keywords: ['bingo caller', 'bingo number generator', 'call bingo numbers', 'bingo board', '90 ball bingo', 'bingo machine'],
  features: [
    '75-ball (with B I N G O letters) or 90-ball games',
    "Numbers drawn with the device's secure random generator, none twice",
    'Call by hand or automatically every 2 to 60 seconds',
    'Reads each number aloud if you choose',
    'Board marks every number called, plus a list in order',
    'Asks before clearing a game in progress',
  ],
};
