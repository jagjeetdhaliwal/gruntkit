// Printable puzzles and game cards: bingo cards, sudoku, word searches, crosswords
// and mazes. Each is repeatable with a seed and comes with an SVG to print.
import { ToolError, type Engine } from '../../registry.ts';
import { need, num } from '../calc/util.ts';
import { randomSource } from '../design/util.ts';

const seedParam = { type: 'string', default: '', description: 'Any text; the same seed and settings always give the same result. Empty picks a random seed, which is reported.' } as const;

/** The seed to use: the caller's, or a fresh random one. */
export function seedOf(seed: string): string {
  if (seed !== '') return seed;
  const random = randomSource('');
  return Array.from({ length: 8 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[Math.floor(random() * 32)]).join('');
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const svgDoc = (w: number, h: number, title: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="system-ui, sans-serif"><title>${esc(title)}</title><rect width="100%" height="100%" fill="#fff"/>${body}</svg>`;

const lines = (text: string) => String(text).split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean);

// ---------------------------------------------------------------- bingo cards

type Card = (string | null)[][];

function card75(random: () => number, free: boolean): Card {
  const cols = [0, 1, 2, 3, 4].map((c) => shuffle(Array.from({ length: 15 }, (_, i) => c * 15 + i + 1), random).slice(0, 5));
  return [0, 1, 2, 3, 4].map((r) => cols.map((col, c) => (free && r === 2 && c === 2 ? 'FREE' : String(col[r]))));
}

function ticket90(random: () => number): Card {
  for (let attempt = 0; attempt < 10_000; attempt++) {
    const counts = new Array(9).fill(1);
    let extra = 6;
    while (extra > 0) { const c = Math.floor(random() * 9); if (counts[c] < 3) { counts[c]++; extra--; } }
    const grid: boolean[][] = [[], [], []].map(() => new Array(9).fill(false));
    for (let c = 0; c < 9; c++) for (const r of shuffle([0, 1, 2], random).slice(0, counts[c])) grid[r]![c] = true;
    if (!grid.every((row) => row.filter(Boolean).length === 5)) continue;
    const ranges = Array.from({ length: 9 }, (_, c) => (c === 0 ? [1, 9] : c === 8 ? [80, 90] : [c * 10, c * 10 + 9]));
    const nums = ranges.map(([lo, hi], c) => shuffle(Array.from({ length: hi! - lo! + 1 }, (_, i) => lo! + i), random).slice(0, counts[c]).sort((a, b) => a - b));
    const used = new Array(9).fill(0);
    return grid.map((row) => row.map((on, c) => (on ? String(nums[c]![used[c]++]) : null)));
  }
  throw new ToolError('Could not lay out a ticket; try another seed');
}

// Advance widths in em, a little wider than Verdana (the widest common sans), so text never spills.
const charEm = (ch: string) => (/[ilIj.,'!|:;]/.test(ch) ? 0.42 : /[frt\- ]/.test(ch) ? 0.45 : /[mwMW@%]/.test(ch) ? 1 : /[A-Z0-9]/.test(ch) ? 0.8 : 0.65);
const textEm = (text: string) => [...text].reduce((sum, ch) => sum + charEm(ch), 0);

/** A phrase on up to three lines in a square, at the largest size up to `max` that fits. */
function fitSquare(text: string, room: number, max: number): { size: number; lines: string[] } {
  const words = text.split(/\s+/);
  for (let size = max; size >= 6; size -= 0.5) {
    const width = room / size;
    if (words.some((w) => textEm(w) > width)) continue;
    const lines: string[] = [];
    for (const w of words) {
      const last = lines[lines.length - 1];
      if (last !== undefined && textEm(`${last} ${w}`) <= width) lines[lines.length - 1] = `${last} ${w}`;
      else lines.push(w);
    }
    if (lines.length <= 3 && lines.length * size * 1.2 <= room) return { size, lines };
  }
  // Too long for three lines even small: one line, as small as it takes.
  return { size: Math.floor((room / textEm(text)) * 10) / 10, lines: [text] };
}

function cardSvg(cards: Card[], heading: string[], words: boolean): string {
  const cols = cards[0]![0]!.length, rows = cards[0]!.length;
  const cell = cols === 9 ? 44 : words ? 96 : 64, pad = 20;
  const cw = cols * cell, ch = (rows + (heading.length ? 1 : 0)) * cell;
  const per = cols === 9 ? 1 : 2;
  const w = per * (cw + pad) + pad, h = Math.ceil(cards.length / per) * (ch + pad) + pad;
  const parts: string[] = [];
  cards.forEach((card, i) => {
    const ox = pad + (i % per) * (cw + pad), oy = pad + Math.floor(i / per) * (ch + pad);
    heading.forEach((letter, c) => parts.push(`<text x="${ox + c * cell + cell / 2}" y="${oy + cell * 0.68}" text-anchor="middle" font-size="${cell * 0.5}" font-weight="700">${letter}</text>`));
    const top = oy + (heading.length ? cell : 0);
    card.forEach((row, r) => row.forEach((v, c) => {
      parts.push(`<rect x="${ox + c * cell}" y="${top + r * cell}" width="${cell}" height="${cell}" fill="${v === null ? '#eee' : '#fff'}" stroke="#000"/>`);
      if (v === null) return;
      const x = ox + c * cell + cell / 2;
      if (words && v !== 'FREE') {
        // Phrases wrap onto up to three lines, centred in the square, and shrink only when they must.
        const { size, lines: rowsOf } = fitSquare(v, cell - 10, 18);
        const y = top + r * cell + cell / 2 - ((rowsOf.length - 1) * size * 1.2) / 2 + size * 0.35;
        parts.push(`<text x="${x}" y="${y}" text-anchor="middle" font-size="${size}">${rowsOf.map((l, k) => `<tspan x="${x}"${k ? ` dy="${size * 1.2}"` : ''}>${esc(l)}</tspan>`).join('')}</text>`);
        return;
      }
      const size = v.length > 6 ? Math.max(9, Math.floor((cell * 1.6) / v.length)) : v === 'FREE' ? cell * 0.25 : cell * 0.38;
      parts.push(`<text x="${x}" y="${top + r * cell + cell / 2 + size * 0.35}" text-anchor="middle" font-size="${size}">${esc(v)}</text>`);
    }));
  });
  return svgDoc(w, h, 'Bingo cards', parts.join(''));
}

export const bingoCards: Engine = {
  id: 'bingo-cards',
  // The cards are columns of text: keep their lines, never wrap them.
  display: { pre: true },
  params: {
    type: { type: 'enum', values: ['75-ball', '90-ball', 'words'], default: '75-ball', description: '75-ball: 5 × 5 cards under B I N G O; 90-ball: 3 × 9 tickets with 15 numbers; words: 5 × 5 cards from your own list.' },
    count: num('Number of cards, 1 to 100.', 4),
    words: { type: 'text', default: '', description: 'For words cards: at least 24 words or phrases, one per line.' },
    freeSpace: { type: 'boolean', default: true, description: 'Put a free space in the middle of 5 × 5 cards.' },
    seed: seedParam,
  },
  run({ type, count, words, freeSpace, seed }) {
    need(Number.isInteger(count) && count >= 1 && count <= 100, '"count" must be a whole number from 1 to 100');
    const used = seedOf(seed);
    const random = randomSource(used);
    let cards: Card[];
    if (type === '75-ball') cards = Array.from({ length: count }, () => card75(random, freeSpace));
    else if (type === '90-ball') cards = Array.from({ length: count }, () => ticket90(random));
    else {
      const list = [...new Set(lines(words))];
      const needed = freeSpace ? 24 : 25;
      need(list.length >= needed, `Words cards need at least ${needed} different words, one per line (${list.length} given)`);
      cards = Array.from({ length: count }, () => {
        const pick = shuffle(list, random).slice(0, needed);
        if (freeSpace) pick.splice(12, 0, 'FREE');
        return [0, 1, 2, 3, 4].map((r) => pick.slice(r * 5, r * 5 + 5));
      });
    }
    const heading = type === '75-ball' ? ['B', 'I', 'N', 'G', 'O'] : [];
    const width = Math.max(4, ...cards.flat(2).map((v) => (v ?? '').length));
    const text = cards.map((card, i) => [`card ${i + 1}`, ...(heading.length ? [heading.map((l) => l.padEnd(width)).join(' ').trimEnd()] : []),
      ...card.map((row) => row.map((v) => (v ?? '--').padEnd(width)).join(' ').trimEnd())].join('\n')).join('\n\n') + `\n\nseed: ${used}`;
    return { text, data: { seed: used, cards, svg: cardSvg(cards, heading, type === 'words') } };
  },
};

// ---------------------------------------------------------------- sudoku

/** Solve by backtracking on the cell with fewest options; stops after `limit` solutions. */
function solveSudoku(grid: number[], limit: number, random?: () => number): number[][] {
  const g = [...grid];
  const rows = new Array(9).fill(0), cols = new Array(9).fill(0), boxes = new Array(9).fill(0);
  const box = (i: number) => Math.floor(Math.floor(i / 9) / 3) * 3 + Math.floor((i % 9) / 3);
  for (let i = 0; i < 81; i++) {
    const v = g[i]!;
    if (!v) continue;
    const bit = 1 << v;
    if (rows[Math.floor(i / 9)] & bit || cols[i % 9] & bit || boxes[box(i)] & bit) return [];
    rows[Math.floor(i / 9)] |= bit; cols[i % 9] |= bit; boxes[box(i)] |= bit;
  }
  const found: number[][] = [];
  const step = (): boolean => {
    let best = -1, bestMask = 0, bestCount = 10;
    for (let i = 0; i < 81; i++) {
      if (g[i]) continue;
      const mask = ~(rows[Math.floor(i / 9)] | cols[i % 9] | boxes[box(i)]) & 0x3fe;
      let n = 0; for (let m = mask; m; m &= m - 1) n++;
      if (n < bestCount) { best = i; bestMask = mask; bestCount = n; if (n <= 1) break; }
    }
    if (best < 0) { found.push([...g]); return found.length >= limit; }
    if (bestCount === 0) return false;
    let options = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((v) => bestMask & (1 << v));
    if (random) options = shuffle(options, random);
    const r = Math.floor(best / 9), c = best % 9, b = box(best);
    for (const v of options) {
      const bit = 1 << v;
      g[best] = v; rows[r] |= bit; cols[c] |= bit; boxes[b] |= bit;
      if (step()) return true;
      g[best] = 0; rows[r] &= ~bit; cols[c] &= ~bit; boxes[b] &= ~bit;
    }
    return false;
  };
  step();
  return found;
}

const sudokuText = (g: number[]) => Array.from({ length: 9 }, (_, r) => {
  const row = g.slice(r * 9, r * 9 + 9).map((v) => (v ? String(v) : '.'));
  return `${row.slice(0, 3).join(' ')} | ${row.slice(3, 6).join(' ')} | ${row.slice(6).join(' ')}`;
}).flatMap((line, r) => (r === 3 || r === 6 ? ['------+-------+------', line] : [line])).join('\n');

function sudokuSvg(g: number[]): string {
  const cell = 40, o = 10, parts: string[] = [];
  for (let i = 0; i < 81; i++) if (g[i]) parts.push(`<text x="${o + (i % 9) * cell + cell / 2}" y="${o + Math.floor(i / 9) * cell + cell * 0.7}" text-anchor="middle" font-size="24">${g[i]}</text>`);
  for (let k = 0; k <= 9; k++) {
    const w = k % 3 === 0 ? 3 : 1;
    parts.push(`<line x1="${o}" y1="${o + k * cell}" x2="${o + 9 * cell}" y2="${o + k * cell}" stroke="#000" stroke-width="${w}"/><line x1="${o + k * cell}" y1="${o}" x2="${o + k * cell}" y2="${o + 9 * cell}" stroke="#000" stroke-width="${w}"/>`);
  }
  return svgDoc(9 * cell + 2 * o, 9 * cell + 2 * o, 'Sudoku', parts.join(''));
}

const CLUES: Record<string, number> = { easy: 40, medium: 32, hard: 26 };

export const sudoku: Engine = {
  id: 'sudoku',
  display: { pre: true },
  params: {
    mode: { type: 'enum', values: ['solve', 'generate'], default: 'solve', description: 'solve: fill in a puzzle you give; generate: make a new puzzle with one solution.' },
    puzzle: { type: 'text', default: '', description: 'For solve: the 81 cells row by row, digits for givens and . or 0 for blanks; spaces, bars and line breaks are ignored.' },
    difficulty: { type: 'enum', values: Object.keys(CLUES), default: 'medium', description: 'For generate: easy (about 40 givens), medium (32) or hard (26).' },
    seed: seedParam,
  },
  run({ mode, puzzle, difficulty, seed }) {
    if (mode === 'solve') {
      const cells = String(puzzle).replace(/[\s|+\-]/g, '');
      need(/^[0-9.]{81}$/.test(cells), `A sudoku has 81 cells of digits and . or 0 for blanks (this has ${cells.length} characters${/[^0-9.]/.test(cells) ? ', some of them not digits or dots' : ''})`);
      const g = [...cells].map((c) => (c === '.' ? 0 : Number(c)));
      const sols = solveSudoku(g, 2);
      need(sols.length > 0, 'This puzzle has no solution: check for a repeated digit in a row, column or box');
      const text = `${sudokuText(sols[0]!)}\n\n${sols.length > 1 ? 'more than one solution: this is one of them' : 'unique solution'}`;
      return { text, data: { solution: sols[0]!.join(''), unique: sols.length === 1, svg: sudokuSvg(sols[0]!) } };
    }
    const used = seedOf(seed);
    const random = randomSource(used);
    const full = solveSudoku(new Array(81).fill(0), 1, random)[0]!;
    const g = [...full];
    let givens = 81;
    for (const i of shuffle(Array.from({ length: 81 }, (_, k) => k), random)) {
      if (givens <= CLUES[difficulty]!) break;
      const keep = g[i]!;
      g[i] = 0;
      if (solveSudoku(g, 2).length !== 1) g[i] = keep;
      else givens--;
    }
    const text = `${sudokuText(g)}\n\n${givens} givens, one solution\n\nsolution:\n${sudokuText(full)}\n\nseed: ${used}`;
    return { text, data: { seed: used, puzzle: g.map((v) => v || '.').join(''), solution: full.join(''), givens, svg: sudokuSvg(g) } };
  },
};

// ---------------------------------------------------------------- word search

const DIRS: Record<string, [number, number][]> = {
  easy: [[0, 1], [1, 0]],
  medium: [[0, 1], [1, 0], [1, 1], [-1, 1]],
  hard: [[0, 1], [1, 0], [1, 1], [-1, 1], [0, -1], [-1, 0], [-1, -1], [1, -1]],
};
const DIR_NAMES: Record<string, string> = { '0,1': 'right', '1,0': 'down', '1,1': 'down-right', '-1,1': 'up-right', '0,-1': 'left', '-1,0': 'up', '-1,-1': 'up-left', '1,-1': 'down-left' };
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function letterGridSvg(grid: string[][], title: string, words: string[]): string {
  const cell = 32, o = 16, n = grid.length, m = grid[0]!.length;
  const parts = grid.flatMap((row, r) => row.map((ch, c) => `<text x="${o + c * cell + cell / 2}" y="${o + r * cell + cell * 0.7}" text-anchor="middle" font-size="20" font-family="monospace">${ch}</text>`));
  // The picture is as wide as the grid; the word list under it is set at 80% of the grid letters,
  // in as many columns as the longest word allows.
  const width = o * 2 + m * cell, size = 16, line = 24;
  const column = Math.max(...words.map((w) => w.length), 1) * size * 0.62 + size;
  const cols = Math.max(1, Math.min(4, Math.floor((width - 2 * o) / column)));
  const step = (width - 2 * o) / cols;
  const listTop = o * 2 + n * cell;
  words.forEach((w, i) => parts.push(`<text x="${o + (i % cols) * step}" y="${listTop + Math.floor(i / cols) * line + size}" font-size="${size}">${esc(w)}</text>`));
  return svgDoc(width, listTop + Math.ceil(words.length / cols) * line + o, title, `<rect x="${o - 4}" y="${o - 4}" width="${m * cell + 8}" height="${n * cell + 8}" fill="none" stroke="#000"/>${parts.join('')}`);
}

export const wordSearch: Engine = {
  id: 'word-search',
  display: { pre: true },
  params: {
    words: { type: 'text', required: true, description: 'The words to hide, one per line, in letters A to Z (accents are dropped, spaces removed; a word in another script is listed as skipped).' },
    size: num('Grid size in letters across and down, 5 to 30; 0 picks one to fit.', 0),
    difficulty: { type: 'enum', values: Object.keys(DIRS), default: 'medium', description: 'easy: across and down; medium: also diagonals; hard: also backwards.' },
    seed: seedParam,
  },
  run({ words, size, difficulty, seed }) {
    // The grid is filled with A to Z, so a word is hidden by its letters A to Z, accents folded
    // (CAFÉ as CAFE). A word in another script has none of those: it is reported, not dropped.
    const given = lines(words);
    const fold = (w: string) => w.toUpperCase().normalize('NFD').replace(/[^A-Z]/g, '');
    const notLatin = [...new Set(given.filter((w) => /\p{L}/u.test(w) && fold(w) === ''))];
    const list = [...new Set(given.map(fold).filter(Boolean))];
    need(list.length + notLatin.length <= 60, 'Give from 1 to 60 words, one per line');
    need(list.length >= 1, notLatin.length
      ? `The grid uses the letters A to Z, and none of these words has any: ${notLatin.join(', ')}; give words written in the Latin alphabet`
      : 'Give from 1 to 60 words, one per line');
    const longest = Math.max(...list.map((w) => w.length));
    const n = size || Math.min(30, Math.max(longest, Math.ceil(Math.sqrt(list.reduce((s, w) => s + w.length, 0) * 2.2)), 8));
    need(Number.isInteger(n) && n >= 5 && n <= 30, '"size" must be from 5 to 30, or 0');
    need(longest <= n, `"${list.find((w) => w.length === longest)}" is longer than the grid is wide (${n})`);
    const used = seedOf(seed);
    const random = randomSource(used);
    const grid: (string | null)[][] = Array.from({ length: n }, () => new Array(n).fill(null));
    const answers: { word: string; row: number; col: number; direction: string }[] = [];
    const skipped: string[] = [];
    for (const word of [...list].sort((a, b) => b.length - a.length)) {
      let placed = false;
      for (let attempt = 0; attempt < 600 && !placed; attempt++) {
        const [dr, dc] = DIRS[difficulty]![Math.floor(random() * DIRS[difficulty]!.length)]!;
        const r0 = Math.floor(random() * n), c0 = Math.floor(random() * n);
        const r1 = r0 + dr * (word.length - 1), c1 = c0 + dc * (word.length - 1);
        if (r1 < 0 || r1 >= n || c1 < 0 || c1 >= n) continue;
        if (![...word].every((ch, k) => { const v = grid[r0 + dr * k]![c0 + dc * k]; return v === null || v === ch; })) continue;
        [...word].forEach((ch, k) => { grid[r0 + dr * k]![c0 + dc * k] = ch; });
        answers.push({ word, row: r0 + 1, col: c0 + 1, direction: DIR_NAMES[`${dr},${dc}`]! });
        placed = true;
      }
      if (!placed) skipped.push(word);
    }
    const filled = grid.map((row) => row.map((v) => v ?? ALPHABET[Math.floor(random() * 26)]!));
    const hidden = list.filter((w) => !skipped.includes(w));
    const text = [filled.map((row) => row.join(' ')).join('\n'), '', `words: ${hidden.join(', ')}`,
      ...(skipped.length ? [`did not fit: ${skipped.join(', ')}; use a bigger grid`] : []),
      ...(notLatin.length ? [`skipped, no letters A to Z to hide: ${notLatin.join(', ')}`] : []), '',
      'answers (row, column from the top left):', ...answers.map((a) => `${a.word}: ${a.row}, ${a.col} ${a.direction}`), '', `seed: ${used}`].join('\n');
    return { text, data: { seed: used, size: n, grid: filled.map((row) => row.join('')), answers, skipped, ...(notLatin.length ? { notLatin } : {}), svg: letterGridSvg(filled, 'Word search', hidden) } };
  },
};

// ---------------------------------------------------------------- crossword

interface Placed { word: string; clue: string; row: number; col: number; across: boolean }

function layCrossword(entries: { word: string; clue: string }[], random: () => number): { placed: Placed[]; skipped: string[] } {
  const cells = new Map<string, string>();
  const key = (r: number, c: number) => `${r},${c}`;
  const placed: Placed[] = [];
  const skipped: string[] = [];
  const fits = (word: string, row: number, col: number, across: boolean): number => {
    const dr = across ? 0 : 1, dc = across ? 1 : 0;
    if (cells.has(key(row - dr, col - dc)) || cells.has(key(row + dr * word.length, col + dc * word.length))) return -1;
    let crossings = 0;
    for (let k = 0; k < word.length; k++) {
      const r = row + dr * k, c = col + dc * k;
      const here = cells.get(key(r, c));
      if (here !== undefined) {
        if (here !== word[k]) return -1;
        crossings++;
        continue;
      }
      // An empty square must not touch letters on its sides, or it would make stray words.
      if (cells.has(key(r + dc, c + dr)) || cells.has(key(r - dc, c - dr))) return -1;
    }
    return crossings;
  };
  const put = (e: { word: string; clue: string }, row: number, col: number, across: boolean) => {
    for (let k = 0; k < e.word.length; k++) cells.set(key(row + (across ? 0 : k), col + (across ? k : 0)), e.word[k]!);
    placed.push({ ...e, row, col, across });
  };
  // Longest first, ties in a seeded order. Shuffle, then a stable sort: a comparator that
  // calls random() would be inconsistent, and each engine's sort would call it differently.
  const order = shuffle([...entries], random).sort((a, b) => b.word.length - a.word.length);
  put(order[0]!, 0, 0, true);
  let pending = order.slice(1);
  // Words that do not cross anything yet get another chance once more words are down.
  for (let pass = 0; pass < 3 && pending.length; pass++) {
    const next: typeof pending = [];
    for (const e of pending) {
      const options: [number, number, boolean, number][] = [];
      for (const p of placed) {
        for (let i = 0; i < p.word.length; i++) {
          for (let j = 0; j < e.word.length; j++) {
            if (p.word[i] !== e.word[j]) continue;
            const across = !p.across;
            const r = p.across ? p.row - j : p.row + i;
            const c = p.across ? p.col + i : p.col - j;
            const score = fits(e.word, r, c, across);
            if (score > 0) options.push([r, c, across, score]);
          }
        }
      }
      if (!options.length) { next.push(e); continue; }
      const best = Math.max(...options.map((o) => o[3]));
      const top = options.filter((o) => o[3] === best);
      const [r, c, across] = top[Math.floor(random() * top.length)]!;
      put(e, r, c, across);
    }
    pending = next;
  }
  skipped.push(...pending.map((e) => e.word));
  return { placed, skipped };
}

export const crossword: Engine = {
  id: 'crossword',
  display: { pre: true },
  params: {
    entries: { type: 'text', required: true, description: 'One answer and its clue per line, as "ANSWER: clue", such as "OSLO: Capital of Norway". Answers keep only their letters A to Z: ICE-CREAM is entered as ICECREAM.' },
    seed: seedParam,
  },
  run({ entries, seed }) {
    const changed: string[] = [];
    const list = lines(entries).map((line) => {
      // The colon separates answer and clue. Only a line without one falls back to "=", a dash
      // with spaces around it, or a bare dash, so ICE-CREAM: dessert keeps its whole answer.
      const separator = [/:/, /=/, /\s[-–]\s/, /[-–]/].find((re) => re.test(line));
      const found = separator ? separator.exec(line)! : undefined;
      const at = found ? found.index + (found[0].length === 3 ? 1 : 0) : -1;
      need(at > 0, `"${line}": write each line as "ANSWER: clue"`);
      const typed = line.slice(0, at).trim();
      const word = typed.toUpperCase().normalize('NFD').replace(/[^A-Z]/g, '');
      need(word.length >= 2, `"${line}": answers need at least 2 letters`);
      if (/[^\p{L}\p{M}\s]/u.test(typed)) changed.push(`${typed} is entered as ${word}`);
      return { word, clue: line.slice(at + 1).trim() || '(no clue)' };
    });
    need(list.length >= 2 && list.length <= 60, 'Give from 2 to 60 answers with clues');
    need(new Set(list.map((e) => e.word)).size === list.length, 'Each answer must be different');
    const used = seedOf(seed);
    const { placed, skipped } = layCrossword(list, randomSource(used));
    const minR = Math.min(...placed.map((p) => p.row)), minC = Math.min(...placed.map((p) => p.col));
    for (const p of placed) { p.row -= minR; p.col -= minC; }
    const height = Math.max(...placed.map((p) => p.row + (p.across ? 1 : p.word.length)));
    const width = Math.max(...placed.map((p) => p.col + (p.across ? p.word.length : 1)));
    const grid: (string | null)[][] = Array.from({ length: height }, () => new Array(width).fill(null));
    for (const p of placed) for (let k = 0; k < p.word.length; k++) grid[p.row + (p.across ? 0 : k)]![p.col + (p.across ? k : 0)] = p.word[k]!;
    // Number the squares where a word starts, reading row by row.
    const numbers = new Map<string, number>();
    let next = 1;
    for (let r = 0; r < height; r++) for (let c = 0; c < width; c++) if (placed.some((p) => p.row === r && p.col === c)) numbers.set(`${r},${c}`, next++);
    const clue = (across: boolean) => placed.filter((p) => p.across === across).map((p) => ({ number: numbers.get(`${p.row},${p.col}`)!, clue: p.clue, answer: p.word, length: p.word.length })).sort((a, b) => a.number - b.number);
    const acrossClues = clue(true), downClues = clue(false);
    const cell = 36, o = 12, parts: string[] = [];
    grid.forEach((row, r) => row.forEach((v, c) => {
      if (v === null) return;
      parts.push(`<rect x="${o + c * cell}" y="${o + r * cell}" width="${cell}" height="${cell}" fill="#fff" stroke="#000"/>`);
      const n = numbers.get(`${r},${c}`);
      if (n) parts.push(`<text x="${o + c * cell + 3}" y="${o + r * cell + 11}" font-size="10">${n}</text>`);
    }));
    const clueTop = o * 2 + height * cell;
    const clueLines = ['Across', ...acrossClues.map((x) => `${x.number}. ${x.clue} (${x.length})`), '', 'Down', ...downClues.map((x) => `${x.number}. ${x.clue} (${x.length})`)];
    clueLines.forEach((l, i) => parts.push(`<text x="${o}" y="${clueTop + i * 20 + 14}" font-size="14"${l === 'Across' || l === 'Down' ? ' font-weight="700"' : ''}>${esc(l)}</text>`));
    const svg = svgDoc(Math.max(o * 2 + width * cell, 480), clueTop + clueLines.length * 20 + o, 'Crossword', `<rect x="${o}" y="${o}" width="${width * cell}" height="${height * cell}" fill="#222"/>${parts.join('')}`);
    const text = [grid.map((row) => row.map((v) => v ?? '#').join(' ')).join('\n'), '', 'across:', ...acrossClues.map((x) => `${x.number}. ${x.clue} (${x.length}): ${x.answer}`),
      'down:', ...downClues.map((x) => `${x.number}. ${x.clue} (${x.length}): ${x.answer}`),
      ...(skipped.length ? ['', `could not cross the others: ${skipped.join(', ')}`] : []),
      ...(changed.length ? ['', `note: answers are letters only: ${changed.join(', ')}`] : []), '', `seed: ${used}`].join('\n');
    return { text, data: { seed: used, width, height, grid: grid.map((row) => row.map((v) => v ?? '#').join('')), across: acrossClues, down: downClues, skipped, ...(changed.length ? { note: `Answers are letters only: ${changed.join(', ')}` } : {}), svg } };
  },
};

// ---------------------------------------------------------------- maze

export const maze: Engine = {
  id: 'maze',
  // A wide maze is long rows of walls and spaces: keep its lines and let them scroll sideways.
  display: { pre: true },
  params: {
    width: num('Width in cells, 2 to 60.', 12),
    height: num('Height in cells, 2 to 60.', 12),
    solution: { type: 'boolean', default: false, description: 'Mark the way through.' },
    seed: seedParam,
  },
  run({ width: w, height: h, solution, seed }) {
    for (const [name, v] of [['width', w], ['height', h]] as const) need(Number.isInteger(v) && v >= 2 && v <= 60, `"${name}" must be a whole number from 2 to 60`);
    const used = seedOf(seed);
    const random = randomSource(used);
    // Walls: right[r][c] is the wall east of a cell, down[r][c] the wall south of it.
    const right = Array.from({ length: h }, () => new Array(w).fill(true));
    const down = Array.from({ length: h }, () => new Array(w).fill(true));
    const seen = Array.from({ length: h }, () => new Array(w).fill(false));
    const stack: [number, number][] = [[0, 0]];
    seen[0]![0] = true;
    while (stack.length) {
      const [r, c] = stack[stack.length - 1]!;
      const options = ([[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]] as [number, number][]).filter(([y, x]) => y >= 0 && y < h && x >= 0 && x < w && !seen[y]![x]);
      if (!options.length) { stack.pop(); continue; }
      const [y, x] = options[Math.floor(random() * options.length)]!;
      if (y > r) down[r]![c] = false; else if (y < r) down[y]![x] = false; else if (x > c) right[r]![c] = false; else right[y]![x] = false;
      seen[y]![x] = true;
      stack.push([y, x]);
    }
    // The way from the top-left entrance to the bottom-right exit.
    const prev = new Map<number, number>();
    const queue = [0];
    const open = (a: number, b: number) => {
      const [ra, ca] = [Math.floor(a / w), a % w], [rb, cb] = [Math.floor(b / w), b % w];
      if (ra === rb) return !right[ra]![Math.min(ca, cb)];
      return !down[Math.min(ra, rb)]![ca];
    };
    while (queue.length) {
      const a = queue.shift()!;
      const r = Math.floor(a / w), c = a % w;
      for (const [y, x] of [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]] as [number, number][]) {
        const b = y * w + x;
        if (y < 0 || y >= h || x < 0 || x >= w || prev.has(b) || b === 0 || !open(a, b)) continue;
        prev.set(b, a);
        queue.push(b);
      }
    }
    const path = new Set<number>([w * h - 1]);
    for (let at = w * h - 1; at !== 0; at = prev.get(at)!) path.add(prev.get(at)!);
    const art: string[] = [];
    art.push('+  ' + '+--'.repeat(w - 1) + '+');
    for (let r = 0; r < h; r++) {
      let mid = '|';
      let bottom = '+';
      for (let c = 0; c < w; c++) {
        mid += (solution && path.has(r * w + c) ? '()' : '  ') + (right[r]![c] && !(r === h - 1 && c === w - 1) ? '|' : ' ');
        bottom += (down[r]![c] ? '--' : '  ') + '+';
      }
      art.push(mid, bottom);
    }
    const cell = Math.max(8, Math.min(32, Math.floor(720 / Math.max(w, h)))), o = cell;
    const seg: string[] = [`M${o + cell} ${o}H${o + w * cell}`, `M${o} ${o}V${o + h * cell}`];
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      if (right[r]![c] && !(r === h - 1 && c === w - 1)) seg.push(`M${o + (c + 1) * cell} ${o + r * cell}v${cell}`);
      if (down[r]![c]) seg.push(`M${o + c * cell} ${o + (r + 1) * cell}h${cell}`);
    }
    const route = solution ? (() => {
      const order: number[] = [];
      for (let at = w * h - 1; ; at = prev.get(at)!) { order.unshift(at); if (at === 0) break; }
      return `<path d="M${order.map((i) => `${o + (i % w) * cell + cell / 2} ${o + Math.floor(i / w) * cell + cell / 2}`).join('L')}" fill="none" stroke="#d33" stroke-width="${Math.max(2, cell / 4)}" stroke-linecap="round" stroke-linejoin="round"/>`;
    })() : '';
    const svg = svgDoc(w * cell + 2 * o, h * cell + 2 * o, 'Maze', `${route}<path d="${seg.join('')}" stroke="#000" stroke-width="2" stroke-linecap="square" fill="none"/>`);
    const text = `${art.join('\n')}\n\nin at the top left, out at the bottom right; the way through is ${path.size} cells long\nseed: ${used}`;
    return { text, data: { seed: used, width: w, height: h, pathLength: path.size, svg } };
  },
};
