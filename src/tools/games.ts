import { defineTool, type Tool } from '../registry.ts';
import { battingAverage, bowlingScore, climbingGrades, cricketRunRate, eloRating, golfHandicap } from '../engines/games/sports.ts';
import { blockCircle, dropChance, fpsFrameTime, netherCoordinates, sensitivityConverter } from '../engines/games/gaming.ts';
import { bingoCards, crossword, maze, sudoku, wordSearch } from '../engines/games/puzzles.ts';
import { pokerOdds } from '../engines/games/poker.ts';
import { answerBall, randomAnimal, randomDate } from '../engines/games/fun.ts';

// Sports scores and ratings, numbers for video games, printable puzzles and random draws.
export const gamesTools: Tool[] = [
  // Sports
  defineTool(golfHandicap, { id: 'golf-handicap', name: 'Golf Handicap Calculator (WHS)', category: 'utilities',
    description: 'A World Handicap System index from your last 3 to 20 rounds (score, course rating, slope), with each differential and your course handicap.',
    keywords: ['handicap index', 'world handicap system', 'score differential', 'course handicap', 'slope rating', 'golf'] }),
  defineTool(bowlingScore, { id: 'bowling-score', name: 'Bowling Score Calculator', category: 'utilities',
    description: 'Score a ten-pin bowling game from its rolls, such as X 7/ 9- X, frame by frame with strike and spare bonuses and the tenth frame.',
    keywords: ['ten pin bowling score', 'bowling scorecard', 'strikes and spares', 'perfect game', 'bowling', '300 game'] }),
  defineTool(battingAverage, { id: 'batting-average', name: 'Batting Average and ERA Calculator', category: 'utilities',
    description: 'Baseball batting average, on-base, slugging and OPS from a hitter\'s line, or a pitcher\'s ERA, WHIP and strikeouts per nine.',
    keywords: ['batting average', 'era calculator', 'ops', 'slugging percentage', 'whip', 'baseball stats'] }),
  defineTool(cricketRunRate, { id: 'cricket-run-rate', name: 'Cricket Run Rate and NRR Calculator', category: 'utilities',
    description: 'Cricket run rate from runs and overs (45.3 overs and all), the required rate in a chase, or a team\'s net run rate for the table.',
    keywords: ['run rate', 'required run rate', 'net run rate', 'nrr', 'overs', 'cricket'] }),
  defineTool(climbingGrades, { id: 'climbing-grade-converter', name: 'Climbing Grade Converter', category: 'utilities',
    description: 'Convert climbing grades: V scale and Font for bouldering, and Yosemite (5.10a), French (6b+) and UIAA for routes, as approximate equivalents.',
    keywords: ['v scale to font', 'yds to french', 'bouldering grades', 'climbing grades chart', 'uiaa', 'sport climbing'] }),
  defineTool(eloRating, { id: 'elo-calculator', name: 'Elo Rating Calculator', category: 'utilities',
    description: 'New Elo ratings for two players after a win, draw or loss, with each side\'s expected score and the K-factor you choose.',
    keywords: ['elo', 'chess rating', 'rating change', 'k factor', 'expected score', 'matchmaking rating'] }),

  // Video games
  defineTool(blockCircle, { id: 'block-circle-generator', name: 'Block Circle and Sphere Generator', category: 'utilities',
    description: 'Lay out a circle or a sphere in square blocks or pixels, outline or filled, layer by layer, with the block count, for building games and pixel art.',
    keywords: ['pixel circle', 'block circle', 'sphere generator', 'round tower', 'voxel sphere', 'pixel art circle'] }),
  defineTool(netherCoordinates, { id: 'nether-calculator', name: 'Nether Portal Calculator for Minecraft', category: 'utilities',
    description: 'Convert Overworld coordinates to the Nether (divide X and Z by 8) or back, to line up linked portals in Minecraft.',
    keywords: ['nether coordinates', 'nether portal', 'overworld to nether', 'portal linking', 'divide by 8', 'nether hub'] }),
  defineTool(sensitivityConverter, { id: 'sensitivity-converter', name: 'Mouse Sensitivity Converter', category: 'utilities',
    description: 'Carry your mouse sensitivity from one shooter to another (such as CS2 to Valorant), with eDPI and cm per 360° turn.',
    keywords: ['sens converter', 'edpi calculator', 'cm per 360', 'cs2 to valorant sensitivity', 'mouse dpi', 'aim'] }),
  defineTool(fpsFrameTime, { id: 'fps-frame-time', name: 'FPS to Frame Time Converter', category: 'utilities',
    description: 'Turn frames per second (or a refresh rate in Hz) into milliseconds per frame, or back: 144 fps is 6.944 ms.',
    keywords: ['fps to ms', 'frame time', 'refresh rate', '144hz in ms', 'frame budget', 'frames per second'] }),
  defineTool(dropChance, { id: 'drop-chance', name: 'Drop Chance Calculator', category: 'utilities',
    description: 'The chance of at least one drop (or any number) in a number of tries at odds such as 1/512, and how many tries a first drop takes.',
    keywords: ['drop rate', 'gacha odds', 'loot chance', '1 in 100 chance', 'probability of at least one', 'rng'] }),
  defineTool(pokerOdds, { id: 'poker-odds', name: 'Poker Odds Calculator', category: 'utilities',
    description: 'Texas hold\'em equity: how often each hand wins or ties, before or after the flop, counted exactly or simulated with a seed.',
    keywords: ['poker equity', 'hold em odds', 'hand vs hand', 'outs', 'preflop odds', 'texas holdem'] }),

  // Puzzles and printables
  defineTool(sudoku, { id: 'sudoku-solver', name: 'Sudoku Solver and Generator', category: 'utilities',
    description: 'Solve any sudoku and see whether its solution is unique, or generate an easy, medium or hard puzzle with one solution, to print.',
    keywords: ['sudoku solver', 'solve sudoku', 'sudoku generator', 'printable sudoku', 'sudoku puzzle', 'number puzzle'] }),
  defineTool(wordSearch, { id: 'word-search-maker', name: 'Word Search Maker', category: 'utilities',
    description: 'Make a printable word search from your own words, across, down, diagonal or backwards, with the answer key; repeatable with a seed.',
    keywords: ['word search generator', 'word find', 'printable word search', 'classroom puzzle', 'wordsearch', 'teacher'] }),
  defineTool(crossword, { id: 'crossword-maker', name: 'Crossword Maker', category: 'utilities',
    description: 'Make a printable crossword from answers and clues: the words are crossed for you, numbered, and listed across and down.',
    keywords: ['crossword generator', 'make a crossword', 'printable crossword', 'crossword puzzle maker', 'classroom', 'clues'] }),
  defineTool(maze, { id: 'maze-generator', name: 'Maze Generator', category: 'utilities',
    description: 'Make a printable maze up to 60 × 60 cells with exactly one way through, as text and a picture, with the solution if you want it.',
    keywords: ['maze maker', 'printable maze', 'labyrinth', 'maze puzzle', 'kids maze', 'random maze'] }),
  defineTool(bingoCards, { id: 'bingo-card-generator', name: 'Bingo Card Generator', category: 'utilities',
    description: 'Printable bingo cards: 75-ball B-I-N-G-O cards, 90-ball tickets, or 5 × 5 cards from your own words; repeatable with a seed.',
    keywords: ['bingo cards', 'printable bingo', '90 ball bingo tickets', 'word bingo', 'bingo maker', 'classroom bingo'] }),

  // Random draws
  defineTool(answerBall, { id: 'answer-ball', name: 'Yes or No Answer Ball', category: 'utilities',
    description: 'Ask a yes-or-no question and get a random answer leaning yes, no or maybe, like a fortune-telling ball. For fun only.',
    keywords: ['yes or no', 'fortune ball', 'ask a question', 'decision maker', 'oracle', 'random answer'] }),
  defineTool(randomAnimal, { id: 'random-animal', name: 'Random Animal Generator', category: 'utilities',
    description: 'Pick random animals, from all of them or one group such as birds or reptiles, for drawing games, charades and quizzes.',
    keywords: ['random animal', 'animal generator', 'drawing prompt', 'pictionary', 'charades', 'pick an animal'] }),
  defineTool(randomDate, { id: 'random-date', name: 'Random Date Generator', category: 'utilities',
    description: 'Random dates between two dates, optionally weekdays only, unique and sorted, in ISO, long, US or European format, for test data.',
    keywords: ['random date', 'date generator', 'random birthday', 'test dates', 'pick a date', 'random day'] }),
];
