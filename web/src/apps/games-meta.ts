// Names and descriptions of the game-night apps, kept apart from their code (see index.ts).
import type { AppMeta } from './types.ts';

export const tallyCounterMeta: AppMeta = {
  id: 'tally-counter',
  name: 'Tally Counter',
  description: 'Count people at a door, laps or anything else with a big button or the space bar, step back a mistake, and keep the count in this browser.',
  category: 'utilities',
  keywords: ['clicker counter', 'tally counter', 'people counter', 'door count', 'click counter', 'headcount'],
};

export const scoreboardMeta: AppMeta = {
  id: 'scoreboard',
  name: 'Scoreboard',
  description: 'Keep score for two to six players or teams on game night: name them, add or take away points with a tap, and see who leads. Scores stay in this browser.',
  category: 'utilities',
  keywords: ['score keeper', 'scoreboard', 'game night', 'keep score', 'points counter', 'board game score'],
};

export const chessClockMeta: AppMeta = {
  id: 'chess-clock',
  name: 'Chess Clock',
  description: 'A two-player game clock: set minutes and an increment, then tap your side or press the space bar after each move to start the other player\'s time.',
  category: 'utilities',
  keywords: ['chess timer', 'game clock', 'blitz clock', 'fischer increment', 'two player timer', 'board game timer'],
};

export const bingoCallerMeta: AppMeta = {
  id: 'bingo-caller',
  name: 'Bingo Caller',
  description: 'Call 75-ball or 90-ball bingo: draw numbers at random by hand or every few seconds, read aloud if you like, with a board of every number called so far.',
  category: 'utilities',
  keywords: ['bingo caller', 'bingo number generator', 'call bingo numbers', 'bingo board', '90 ball bingo', 'bingo machine'],
};
