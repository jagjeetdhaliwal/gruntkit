import type { Examples } from './types.ts';

// Worked by hand or checked in Python 3. Seeded draws are fixed by their seed.
const HAND = 'worked by hand';

export const gamesExamples: Examples = {
  'golf-handicap': [
    { title: 'five rounds: the lowest one counts', args: { rounds: '88, 71.8, 131\n92, 72.4, 125\n85, 70.1, 118\n90, 71.8, 131\n87, 70.1, 118' }, expect: { data: { handicapIndex: '14.0', differentials: '14.0, 17.7, 14.3, 15.7, 16.2' } }, source: '(113 / 131) × (88 - 71.8) = 13.97' },
    { title: 'twenty differentials and a course handicap', args: { rounds: '12.4\n15.1\n10.0\n18.2\n11.7\n14.0\n13.3\n16.6\n9.8\n12.0\n17.5\n13.9\n14.4\n10.9\n15.5\n12.8\n11.1\n16.0\n13.0\n14.7', slope: 128, rating: 71.2, par: 72 }, expect: { data: { handicapIndex: '11.3', courseHandicap: 12 } }, source: 'mean of the lowest 8 is 11.34; 11.3 × 128 / 113 - 0.8 = 12' },
    { title: 'at least three rounds', args: { rounds: '12.4\n15.1' }, expect: { error: 'at least 3 rounds' } },
  ],
  'bowling-score': [
    { title: 'a perfect game', args: { rolls: 'X X X X X X X X X X X X' }, expect: { contains: ['frame 10: XXX 30 → 300', 'final score: 300'] }, source: HAND },
    { title: 'all spares with a 9', args: { rolls: '9/ 9/ 9/ 9/ 9/ 9/ 9/ 9/ 9/ 9/9' }, expect: { data: { score: 190, complete: true } }, source: '10 × 19' },
    { title: 'a mixed game', args: { rolls: 'X 7/ 9- X -8 8/ -6 X X X81' }, expect: { data: { score: 167 } }, source: HAND },
    { title: 'a game in progress, as pin counts', args: { rolls: '10 7 3 9 0 10' }, expect: { contains: ['frame 4: X   (waiting for bonus balls)', 'score so far: 48 (game not finished)'] }, source: HAND },
    { title: 'too many pins in a frame', args: { rolls: '9 2' }, expect: { error: 'Frame 1: 9 + 2 is more than 10 pins' } },
  ],
  'batting-average': [
    { title: 'a hitter\'s season', args: { atBats: 550, hits: 165, doubles: 35, triples: 3, homeRuns: 30, walks: 70, hitByPitch: 5, sacrificeFlies: 5 }, expect: { data: { avg: '.300', obp: '.381', slg: '.538', ops: '.919', totalBases: 296 } }, source: '240 / 630 and 296 / 550' },
    { title: 'a pitcher\'s season', args: { mode: 'pitching', inningsPitched: '200.1', earnedRuns: 60, hits: 170, walks: 50, strikeouts: 220 }, expect: { data: { era: '2.70', whip: '1.10', strikeoutsPerNine: '9.88' } }, source: '9 × 60 / 200⅓' },
  ],
  'cricket-run-rate': [
    { title: 'run rate after 45.3 overs', args: { runs: 245, overs: '45.3' }, expect: { data: { runRate: 5.38 } }, source: '245 × 6 / 273 balls' },
    { title: 'the required rate', args: { mode: 'required', target: 281, runs: 150, overs: '30', totalOvers: 50 }, expect: { data: { runsNeeded: 131, ballsLeft: 120, requiredRate: 6.55 } }, source: '131 × 6 / 120' },
    { title: 'net run rate', args: { mode: 'net', runs: 1200, overs: '200', runsAgainst: 1150, oversBowled: '195.4' }, expect: { data: { netRunRate: '+0.123' } }, source: '6 - 1150 × 6 / 1174' },
    { title: 'balls after the dot run 0 to 5', args: { runs: 100, overs: '20.6' }, expect: { error: 'must be overs and balls' } },
  ],
  'climbing-grade-converter': [
    { title: 'a V grade', args: { grade: 'V5' }, expect: { data: { font: '6C / 6C+' } } },
    { title: 'a Yosemite grade', args: { grade: '5.11a' }, expect: { data: { french: '6b+', uiaa: 'VIII-' } } },
    { title: 'unknown grades are refused', args: { grade: 'Z9' }, expect: { error: 'is not a grade' } },
  ],
  'elo-calculator': [
    { title: 'equal players, A wins', args: { ratingA: 1500, ratingB: 1500 }, expect: { data: { newRatingA: 1516, newRatingB: 1484, expectedScoreA: 0.5 } }, source: '1500 + 32 × 0.5' },
    { title: 'a draw against a stronger player', args: { ratingA: 1800, ratingB: 2000, result: 'draw', k: 20 }, expect: { data: { newRatingA: 1805.2, expectedScoreA: 0.2403 } }, source: '1 / (1 + 10^0.5) = 0.2403' },
  ],
  'block-circle-generator': [
    { title: 'a 7-block circle', args: { diameter: 7 }, expect: { text: '..###..\n.#...#.\n#.....#\n#.....#\n#.....#\n.#...#.\n..###..\n\n16 blocks, 7 across (# is a block)' }, source: HAND },
    { title: 'filled', args: { diameter: 5, filled: true }, expect: { data: { blocks: 21 } }, source: HAND },
    { title: 'a hollow sphere', args: { diameter: 4, shape: 'sphere' }, expect: { data: { blocks: 24, layers: [4, 8, 8, 4] } }, source: HAND },
  ],
  'nether-calculator': [
    { title: 'Overworld to Nether', args: { x: 1000, z: -250 }, expect: { data: { nether: '125, 64, -32' } }, source: 'floor(-250 / 8) = -32' },
    { title: 'Nether to Overworld', args: { x: 125, z: -31, from: 'nether' }, expect: { data: { overworld: '1000, 64, -248' } }, source: HAND },
  ],
  'sensitivity-converter': [
    { title: 'CS2 to Valorant', args: { sensitivity: 2, dpi: 800 }, expect: { data: { sensitivity: 0.6286, cmPer360: 25.98, 'cs2 eDPI': 1600 } }, source: '2 × 0.022 / 0.07' },
  ],
  'fps-frame-time': [
    { title: '144 fps', args: { value: 144 }, expect: { data: { frameTime: '6.944 ms' } }, source: '1000 / 144' },
    { title: 'a frame time', args: { value: 20, unit: 'ms' }, expect: { data: { fps: 50 } }, source: '1000 / 20' },
  ],
  'drop-chance': [
    { title: '1/512 over 512 tries', args: { chance: '1/512', tries: 512 }, expect: { data: { chanceOfAtLeast1: '63.248%', triesForAFirstDrop: '355 for a 50% chance, 1178 for 90%, 2356 for 99%' } }, source: '1 - (511/512)^512' },
    { title: 'at least three drops', args: { chance: '5%', tries: 100, drops: 3 }, expect: { data: { chanceOfAtLeast3: '88.1737%' } }, source: 'binomial, scipy.stats.binom.sf(2, 100, 0.05)' },
    { title: 'chances above 100% are refused', args: { chance: '2' }, expect: { error: 'is not a chance' } },
  ],
  'poker-odds': [
    { title: 'top pair against an overpair on the flop', args: { hands: 'Ah Kh\nQs Qd', board: 'Kd 7h 2c' }, expect: { contains: ['you (Ah Kh): equity 92.02% (win 92.02%, tie 0.00%)', 'your hand now: pair of kings', 'every one of the 990 possible boards counted'] }, source: 'all 990 turn and river cards' },
    { title: 'a made flush', args: { hands: 'Ah Kh\nQs Qd', board: 'Th Jh 2h' }, expect: { data: { madeHand: 'flush, ace high', method: 'exact' } }, source: HAND },
    { title: 'before the flop, simulated with a seed', args: { hands: 'As Ks\nQh Qd', seed: 'x', trials: 20000 }, expect: { data: { method: 'simulation', deals: 20000, seed: 'x' } } },
    { title: 'a card cannot appear twice', args: { hands: 'Ah Ah' }, expect: { error: 'appears twice' } },
  ],
  'sudoku-solver': [
    { title: 'solve a puzzle', args: { puzzle: '53..7....6..195....98....6.8...6...34..8.3..17...2...6.6....28....419..5....8..79' }, expect: { data: { solution: '534678912672195348198342567859761423426853791713924856961537284287419635345286179', unique: true } }, source: 'the well-known example puzzle and its solution' },
    { title: 'generate an easy one', args: { mode: 'generate', difficulty: 'easy', seed: 'e' }, expect: { data: { givens: 40, solution: '241538967795614238863297451982756143136429875574183692458362719327941586619875324' } } },
    { title: 'a broken puzzle', args: { puzzle: '55' + '.'.repeat(79) }, expect: { error: 'no solution' } },
  ],
  'word-search-maker': [
    { args: { words: 'sun\nmoon\nstar', size: 5, difficulty: 'easy', seed: 'sky' }, expect: { contains: ['L V L M S\nB F T E B\nS T A R C\nU B M V V\nN M O O N', 'MOON: 5, 2 right', 'SUN: 3, 1 down'] } },
    { title: 'words longer than the grid', args: { words: 'elephant', size: 5 }, expect: { error: 'is longer than the grid is wide' } },
  ],
  'crossword-maker': [
    { args: { entries: 'CAT: Pet that purrs\nACE: Top card', seed: 'c' }, expect: { contains: ['C # #\nA C E\nT # #', '2. Top card (3): ACE', '1. Pet that purrs (3): CAT'] } },
    { title: 'answers need clues', args: { entries: 'CAT\nDOG' }, expect: { error: 'write each line as "ANSWER: clue"' } },
  ],
  'maze-generator': [
    { args: { width: 3, height: 3, seed: 'tiny' }, expect: { contains: ['+  +--+--+\n|     |  |\n+--+  +  +\n|     |  |\n+  +--+  +\n|         \n+--+--+--+', 'the way through is 7 cells long'] } },
  ],
  'bingo-card-generator': [
    { title: 'a 75-ball card', args: { count: 1, seed: 'bingo' }, expect: { contains: ['B    I    N    G    O\n1    29   40   46   74', '2    22   FREE 58   72'] } },
    { title: 'a 90-ball ticket', args: { type: '90-ball', count: 1, seed: 'bingo' }, expect: { contains: ['2    14   --   37   45   --   --   --   82'] } },
    { title: 'word cards need enough words', args: { type: 'words', words: 'one\ntwo' }, expect: { error: 'at least 24 different words' } },
  ],
  'answer-ball': [
    { args: { question: 'Will it rain?', seed: 'one' }, expect: { data: { answer: 'Flip a coin and see how you feel.', kind: 'maybe' } } },
  ],
  'random-animal': [
    { args: { count: 3, seed: 'zoo' }, expect: { contains: ['turtle (reptile)\nhippopotamus (mammal)\nyak (mammal)'] } },
    { title: 'only birds', args: { count: 2, group: 'bird', seed: 'zoo' }, expect: { data: { animals: [{ name: 'robin', group: 'bird' }, { name: 'duck', group: 'bird' }] } } },
  ],
  'random-date': [
    { title: 'five dates in 2024, sorted', args: { from: '2024-01-01', to: '2024-12-31', count: 5, seed: 'd', sort: true }, expect: { data: { dates: ['2024-01-29', '2024-08-30', '2024-10-11', '2024-10-14', '2024-11-04'] } } },
    { title: 'weekdays, written out', args: { from: '2024-03-01', to: '2024-03-31', count: 3, seed: 'd', weekdaysOnly: true, format: 'long' }, expect: { data: { dates: ['Monday 25 March 2024', 'Thursday 21 March 2024', 'Wednesday 27 March 2024'] } } },
    { title: 'a weekend has no weekdays', args: { from: '2024-03-02', to: '2024-03-03', weekdaysOnly: true }, expect: { error: 'no weekdays' } },
  ],
};
