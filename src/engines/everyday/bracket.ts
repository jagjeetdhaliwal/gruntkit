// Tournament draws: a single-elimination bracket with byes for the top seeds, or a
// round-robin schedule by the circle method. Output as text or as an SVG drawing.
import { ToolError, type Engine } from '../../registry.ts';
import { randomSource } from '../design/util.ts';

interface Slot { team?: string; seed?: number; from?: number; bye?: boolean }
interface Match { match?: number; a: Slot; b: Slot }
interface Round { name: string; matches: Match[] }

const escapeXml = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);

/** Seed numbers in bracket order, so that 1 and 2 can meet only in the final: 8 gives 1 8 4 5 2 7 3 6. */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const next = order.length * 2 + 1;
    order = order.flatMap((seed) => [seed, next - seed]);
  }
  return order;
}

function roundName(round: number, rounds: number): string {
  const left = rounds - round;
  return left === 0 ? 'Final' : left === 1 ? 'Semi-finals' : left === 2 ? 'Quarter-finals' : `Round ${round}`;
}

function elimination(teams: string[]): Round[] {
  let size = 2;
  while (size < teams.length) size *= 2;
  const rounds = Math.log2(size);
  const out: Round[] = [];
  let number = 0;
  // What fills each place in the next round: a team that had a bye, or the winner of a match.
  let feed: Slot[] = seedOrder(size).map((seed) => (seed <= teams.length ? { team: teams[seed - 1], seed } : { bye: true }));
  for (let r = 1; r <= rounds; r++) {
    const matches: Match[] = [];
    const next: Slot[] = [];
    for (let i = 0; i < feed.length; i += 2) {
      const a = feed[i]!;
      const b = feed[i + 1]!;
      if (a.bye || b.bye) {
        matches.push({ a, b });
        next.push(a.bye ? b : a);
      } else {
        const match = { match: ++number, a, b };
        matches.push(match);
        next.push({ from: match.match });
      }
    }
    out.push({ name: roundName(r, rounds), matches });
    feed = next;
  }
  return out;
}

function roundRobin(teams: string[]): Round[] {
  const list: (string | null)[] = [...teams];
  if (list.length % 2 === 1) list.push(null);
  const n = list.length;
  const out: Round[] = [];
  let number = 0;
  // Circle method: the first entry stays put and the rest turn one place each round.
  let ring = list.slice(1);
  for (let r = 0; r < n - 1; r++) {
    const order = [list[0]!, ...ring];
    const matches: Match[] = [];
    for (let i = 0; i < n / 2; i++) {
      let home = order[i]!;
      let away = order[n - 1 - i]!;
      // Swap the fixed entry's side every other round so it is not always first.
      if (i === 0 && r % 2 === 1) [home, away] = [away, home];
      if (home === null || away === null) matches.push({ a: { team: (home ?? away)! }, b: { bye: true } });
      else matches.push({ match: ++number, a: { team: home }, b: { team: away } });
    }
    // Real matches first, the team resting last.
    matches.sort((x, y) => Number(x.match === undefined) - Number(y.match === undefined));
    out.push({ name: `Round ${r + 1}`, matches });
    ring = [ring[ring.length - 1]!, ...ring.slice(0, -1)];
  }
  return out;
}

const label = (slot: Slot) => (slot.bye ? 'bye' : slot.from !== undefined ? `Winner of match ${slot.from}` : slot.seed !== undefined ? `${slot.team} (${slot.seed})` : slot.team!);

function asText(rounds: Round[], type: string): string {
  return rounds.map((round) => [round.name, ...round.matches.map((m) => {
    if (m.match === undefined) return type === 'round-robin' ? `${m.a.team} rests` : `${label(m.a.bye ? m.b : m.a)} has a bye`;
    return `Match ${m.match}: ${label(m.a)} v ${label(m.b)}`;
  })].join('\n')).join('\n\n');
}

function asSvg(rounds: Round[], type: string): string {
  const colWidth = 200;
  const gap = 40;
  const row = 22;
  const parts: string[] = [];
  const box = (x: number, y: number, a: string, b: string, title: string) => {
    parts.push(`<g><title>${escapeXml(title)}</title><rect x="${x}" y="${y}" width="${colWidth}" height="${row * 2}" fill="#fff" stroke="#888"/>`
      + `<line x1="${x}" y1="${y + row}" x2="${x + colWidth}" y2="${y + row}" stroke="#ccc"/>`
      + `<text x="${x + 8}" y="${y + 15}">${escapeXml(a)}</text><text x="${x + 8}" y="${y + row + 15}">${escapeXml(b)}</text></g>`);
  };
  let width: number;
  let height: number;
  if (type === 'round-robin') {
    const most = Math.max(...rounds.map((round) => round.matches.length));
    width = rounds.length * (colWidth + gap) - gap + 20;
    height = 40 + most * (row * 2 + 10) + 10;
    rounds.forEach((round, r) => {
      const x = 10 + r * (colWidth + gap);
      parts.push(`<text x="${x}" y="22" font-weight="700">${escapeXml(round.name)}</text>`);
      round.matches.forEach((m, i) => box(x, 40 + i * (row * 2 + 10), m.a.team!, m.b.bye ? 'rests' : m.b.team!, m.match ? `Match ${m.match}` : `${m.a.team} rests`));
    });
  } else {
    const first = rounds[0]!.matches.length;
    const slot = row * 2 + 16;
    width = rounds.length * (colWidth + gap) - gap + 20;
    height = 40 + first * slot;
    const centre = (r: number, i: number) => 40 + (i + 0.5) * (first * slot) / rounds[r]!.matches.length;
    rounds.forEach((round, r) => {
      const x = 10 + r * (colWidth + gap);
      parts.push(`<text x="${x}" y="22" font-weight="700">${escapeXml(round.name)}</text>`);
      round.matches.forEach((m, i) => {
        const y = centre(r, i);
        box(x, y - row, label(m.a), label(m.b), m.match ? `Match ${m.match}` : 'Bye');
        if (r > 0) {
          for (const child of [2 * i, 2 * i + 1]) {
            const from = centre(r - 1, child);
            const mid = x - gap / 2;
            parts.push(`<path d="M${x - gap} ${from}H${mid}V${y}H${x}" fill="none" stroke="#888"/>`);
          }
        }
      });
    });
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="system-ui, sans-serif" font-size="13">`
    + `<rect width="100%" height="100%" fill="#fff"/>${parts.join('')}</svg>`;
}

export const tournament: Engine = {
  id: 'tournament',
  params: {
    teams: { type: 'text', description: 'The teams or players, one per line, best first: the order is the seeding.', required: true },
    type: { type: 'enum', values: ['single-elimination', 'round-robin'], description: 'single-elimination: a knockout bracket, with byes for the top seeds when the count is not a power of two; round-robin: everyone plays everyone once.', default: 'single-elimination' },
    output: { type: 'enum', values: ['text', 'svg'], description: 'text: the rounds and matches as lines; svg: a drawing of the bracket or schedule.', default: 'text' },
    shuffle: { type: 'boolean', description: 'Draw the order at random instead of seeding by the order given.', default: false },
    seed: { type: 'string', description: 'With shuffle: any text; the same seed gives the same draw. Empty draws a new order each time.', default: '' },
  },
  run({ teams: input, type, output, shuffle, seed }) {
    let teams = String(input).split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);
    if (teams.length < 2) throw new ToolError('A tournament needs at least 2 teams, one per line');
    if (teams.length > 256) throw new ToolError('A tournament takes at most 256 teams');
    if (new Set(teams.map((t) => t.toLowerCase())).size !== teams.length) throw new ToolError('Each team must have a different name');
    if (shuffle) {
      const random = randomSource(seed);
      for (let i = teams.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [teams[i], teams[j]] = [teams[j]!, teams[i]!];
      }
      teams = [...teams];
    }
    const rounds = type === 'round-robin' ? roundRobin(teams) : elimination(teams);
    const matches = rounds.reduce((sum, round) => sum + round.matches.filter((m) => m.match !== undefined).length, 0);
    const data = {
      rounds: rounds.map((round) => ({ name: round.name, matches: round.matches.map((m) => ({ match: m.match ?? null, a: m.a.bye ? 'bye' : m.a.from ? `winner of ${m.a.from}` : m.a.team, b: m.b.bye ? 'bye' : m.b.from ? `winner of ${m.b.from}` : m.b.team })) })),
      matches,
      order: teams,
    };
    return { text: output === 'svg' ? asSvg(rounds, type) : asText(rounds, type), data };
  },
};
