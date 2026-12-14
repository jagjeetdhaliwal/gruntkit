// Texas hold'em equity: how often each hand wins, by counting every possible board
// when that is quick, or by a seeded simulation when it is not.
import { ToolError, type Engine } from '../../registry.ts';
import { need, num } from '../calc/util.ts';
import { randomSource } from '../design/util.ts';
import { seedOf } from './puzzles.ts';

const RANKS = '23456789TJQKA';
const SUITS = 'cdhs';
const RANK_NAMES = ['', '', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'jack', 'queen', 'king', 'ace'];
const PLURAL = (r: number) => (r === 6 ? 'sixes' : `${RANK_NAMES[r]}s`);

/** A card as rank × 4 + suit, with ranks 2 to 14. */
function parseCards(text: string, what: string): number[] {
  const t = String(text).replace(/10/g, 'T').replace(/[\s,]+/g, '');
  need(t.length % 2 === 0, `${what}: "${text}" is not a list of cards such as Ah Kd 7c (rank then suit)`);
  const cards: number[] = [];
  for (let i = 0; i < t.length; i += 2) {
    const r = RANKS.indexOf(t[i]!.toUpperCase()), s = SUITS.indexOf(t[i + 1]!.toLowerCase());
    if (r < 0 || s < 0) throw new ToolError(`${what}: "${t.slice(i, i + 2)}" is not a card; write a rank (2-9, T, J, Q, K, A) then a suit (c, d, h, s)`);
    cards.push((r + 2) * 4 + s);
  }
  return cards;
}
const cardName = (c: number) => `${RANKS[(c >> 2) - 2]}${SUITS[c & 3]}`;

const B = 15;
function straightHigh(mask: number): number {
  const m = mask | ((mask >> 14) & 1) << 1;
  for (let hi = 14; hi >= 5; hi--) if (((m >> (hi - 4)) & 31) === 31) return hi;
  return 0;
}
const pack = (cat: number, ks: number[]) => ks.slice(0, 5).reduce((v, k, i) => v + k * B ** (4 - i), cat * B ** 5);

/** The strength of the best five of five to seven cards: higher beats lower. */
export function evaluate(cards: number[]): number {
  const counts = new Array(15).fill(0);
  const suitMask = [0, 0, 0, 0], suitCount = [0, 0, 0, 0];
  let mask = 0;
  for (const c of cards) { const r = c >> 2, s = c & 3; counts[r]++; suitMask[s]! |= 1 << r; suitCount[s]!++; mask |= 1 << r; }
  const fs = suitCount.findIndex((n) => n >= 5);
  if (fs >= 0) { const sf = straightHigh(suitMask[fs]!); if (sf) return pack(8, [sf]); }
  const quads: number[] = [], trips: number[] = [], pairs: number[] = [], singles: number[] = [];
  for (let r = 14; r >= 2; r--) {
    if (counts[r] === 4) quads.push(r); else if (counts[r] === 3) trips.push(r); else if (counts[r] === 2) pairs.push(r); else if (counts[r] === 1) singles.push(r);
  }
  if (quads.length) return pack(7, [quads[0]!, Math.max(...[...trips, ...pairs, ...singles, ...quads.slice(1)])]);
  if (trips.length && (trips.length > 1 || pairs.length)) return pack(6, [trips[0]!, Math.max(trips[1] ?? 0, pairs[0] ?? 0)]);
  if (fs >= 0) { const ks: number[] = []; for (let r = 14; r >= 2; r--) if (suitMask[fs]! & (1 << r)) ks.push(r); return pack(5, ks); }
  const st = straightHigh(mask);
  if (st) return pack(4, [st]);
  if (trips.length) return pack(3, [trips[0]!, ...singles.slice(0, 2)]);
  if (pairs.length >= 2) return pack(2, [pairs[0]!, pairs[1]!, Math.max(pairs[2] ?? 0, singles[0] ?? 0)]);
  if (pairs.length) return pack(1, [pairs[0]!, ...singles.slice(0, 3)]);
  return pack(0, singles);
}

export function describe(value: number): string {
  const cat = Math.floor(value / B ** 5);
  const k = (i: number) => Math.floor(value / B ** (4 - i)) % B;
  switch (cat) {
    case 8: return k(0) === 14 ? 'royal flush' : `straight flush, ${RANK_NAMES[k(0)]} high`;
    case 7: return `four ${PLURAL(k(0))}`;
    case 6: return `full house, ${PLURAL(k(0))} full of ${PLURAL(k(1))}`;
    case 5: return `flush, ${RANK_NAMES[k(0)]} high`;
    case 4: return `straight, ${RANK_NAMES[k(0)]} high`;
    case 3: return `three ${PLURAL(k(0))}`;
    case 2: return `two pair, ${PLURAL(k(0))} and ${PLURAL(k(1))}`;
    case 1: return `pair of ${PLURAL(k(0))}`;
    default: return `${RANK_NAMES[k(0)]} high`;
  }
}

function choose(n: number, k: number): number {
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
}

export const pokerOdds: Engine = {
  id: 'poker-odds',
  params: {
    hands: { type: 'text', required: true, description: 'Two hole cards per player, one player per line, yours first: "Ah Kh" then "Qs Qd". Use ?? for an opponent whose cards you do not know.' },
    board: { type: 'string', default: '', description: 'Community cards dealt so far (0, 3, 4 or 5), such as "Kd 7h 2c".' },
    opponents: num('Extra opponents with unknown cards, added to those listed.', 0),
    trials: num('Deals to simulate when there are too many to count, 1000 to 200000.', 50000),
    seed: { type: 'string', default: '', description: 'Any text; makes a simulation repeatable. Empty picks one, which is reported. Counting every board needs no seed.' },
  },
  run({ hands, board, opponents, trials, seed }) {
    const rows = String(hands).split(/\r\n|\r|\n|;/).map((l) => l.trim()).filter(Boolean);
    need(rows.length >= 1, 'Give your two hole cards');
    need(Number.isInteger(opponents) && opponents >= 0 && opponents <= 9, '"opponents" must be a whole number from 0 to 9');
    need(Number.isInteger(trials) && trials >= 1000 && trials <= 200_000, '"trials" must be a whole number from 1000 to 200000');
    const players: (number[] | null)[] = rows.map((row, i) => {
      if (/^\?+$/.test(row.replace(/\s/g, ''))) { need(i > 0, 'Your own cards must be known'); return null; }
      const cards = parseCards(row, `player ${i + 1}`);
      need(cards.length === 2, `player ${i + 1}: give exactly two hole cards`);
      return cards;
    });
    for (let i = 0; i < opponents; i++) players.push(null);
    if (players.length === 1) players.push(null);
    need(players.length <= 10, 'At most 10 players');
    const shown = parseCards(board, 'board');
    need([0, 3, 4, 5].includes(shown.length), 'The board has 0, 3, 4 or 5 cards');
    const known = [...players.flatMap((p) => p ?? []), ...shown];
    const dup = known.find((c, i) => known.indexOf(c) !== i);
    need(dup === undefined, `${dup !== undefined ? cardName(dup) : ''} appears twice`);
    const deck = Array.from({ length: 52 }, (_, i) => i + 8).filter((c) => !known.includes(c));
    const toCome = 5 - shown.length;
    const unknown = players.filter((p) => p === null).length;
    const n = players.length;
    const wins = new Array(n).fill(0), ties = new Array(n).fill(0), equity = new Array(n).fill(0);
    let deals = 0;
    const score = (full: number[][], boardCards: number[]) => {
      const values = full.map((p) => evaluate([...p, ...boardCards]));
      const best = Math.max(...values);
      const winners = values.flatMap((v, i) => (v === best ? [i] : []));
      for (const i of winners) { if (winners.length === 1) wins[i]++; else ties[i]++; equity[i] += 1 / winners.length; }
      deals++;
    };
    const exactCount = unknown === 0 ? choose(deck.length, toCome) : Infinity;
    const exact = exactCount <= 200_000;
    let used: string | undefined;
    if (exact) {
      const fixed = players as number[][];
      const pick = (start: number, chosen: number[]) => {
        if (chosen.length === toCome) { score(fixed, [...shown, ...chosen]); return; }
        for (let i = start; i < deck.length; i++) { chosen.push(deck[i]!); pick(i + 1, chosen); chosen.pop(); }
      };
      pick(0, []);
    } else {
      used = seedOf(seed);
      const random = randomSource(used);
      const pool = [...deck];
      const needCards = unknown * 2 + toCome;
      for (let t = 0; t < trials; t++) {
        // A partial Fisher-Yates shuffle draws just the cards this deal needs.
        for (let i = 0; i < needCards; i++) { const j = i + Math.floor(random() * (pool.length - i)); [pool[i], pool[j]] = [pool[j]!, pool[i]!]; }
        let k = 0;
        const full = players.map((p) => p ?? [pool[k++]!, pool[k++]!]);
        score(full, [...shown, ...pool.slice(k, k + toCome)]);
      }
    }
    const pct = (x: number) => `${((100 * x) / deals).toFixed(2)}%`;
    const result = players.map((p, i) => ({
      player: i === 0 ? 'you' : `player ${i + 1}`, cards: p ? p.map(cardName).join(' ') : 'unknown',
      win: pct(wins[i]), tie: pct(ties[i]), equity: pct(equity[i]),
    }));
    const madeHand = shown.length >= 3 ? describe(evaluate([...players[0]!, ...shown])) : undefined;
    const text = [
      ...result.map((r) => `${r.player} (${r.cards}): equity ${r.equity} (win ${r.win}, tie ${r.tie})`),
      ...(madeHand ? [`your hand now: ${madeHand}`] : []),
      !exact ? `${deals} simulated deals, seed ${used}; rerun with more trials for a tighter estimate`
        : toCome === 0 ? 'the board is complete: the hand is decided'
        : toCome === 1 ? `every one of the ${deals} possible river cards counted`
        : `every one of the ${deals} possible boards counted`,
    ].join('\n');
    return { text, data: { players: result, method: exact ? 'exact' : 'simulation', deals, seed: used, madeHand } };
  },
};
