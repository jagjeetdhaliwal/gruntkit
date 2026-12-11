// Random draws among people: a secret Santa and balanced teams. Both are repeatable
// with a seed, and report the seed they used so a draw can be checked later.
import { ToolError, type Engine } from '../../registry.ts';
import { randomSource } from '../design/util.ts';

const seedParam = { type: 'string', description: 'Any text; the same seed and names always give the same draw. Empty picks a random seed, which is reported.', default: '' } as const;

/** The seed to use: the caller's, or a fresh random one. */
function seedOf(seed: string): string {
  if (seed !== '') return seed;
  const random = randomSource('');
  return Array.from({ length: 8 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[Math.floor(random() * 32)]).join('');
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function readNames(input: string, what = 'names'): string[] {
  const names = String(input).split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);
  const seen = new Map<string, string>();
  for (const name of names) {
    const key = name.toLowerCase();
    if (seen.has(key)) throw new ToolError(`"${name}" is listed twice in ${what}; make each name different (add an initial, say)`);
    seen.set(key, name);
  }
  return names;
}

export const secretSanta: Engine = {
  id: 'secret-santa',
  params: {
    names: { type: 'text', description: 'Everyone taking part, one name per line.', required: true },
    exclusions: { type: 'text', description: 'Pairs to avoid, one giver per line as "Name: other, other", for example "Ada: Bob" for partners.', default: '' },
    mutual: { type: 'boolean', description: 'Exclusions work both ways: "Ada: Bob" also stops Bob drawing Ada.', default: true },
    oneCircle: { type: 'boolean', description: 'Make one closed loop (A gives to B, B to C, … back to A), so nobody simply swaps with someone.', default: false },
    seed: seedParam,
  },
  run({ names: input, exclusions, mutual, oneCircle, seed }) {
    const names = readNames(input);
    if (names.length < 2) throw new ToolError('Secret Santa needs at least 2 names');
    if (names.length > 500) throw new ToolError('Secret Santa takes at most 500 names');
    const index = new Map(names.map((name, i) => [name.toLowerCase(), i]));
    const find = (name: string, line: string) => {
      const i = index.get(name.trim().toLowerCase());
      if (i === undefined) throw new ToolError(`exclusions: "${name.trim()}" in "${line.trim()}" is not one of the names`);
      return i;
    };
    const banned = names.map((_, i) => new Set([i]));
    for (const line of String(exclusions).split(/\r\n|\r|\n/)) {
      if (line.trim() === '') continue;
      const at = line.indexOf(':');
      if (at < 0) throw new ToolError(`exclusions: write "${line.trim()}" as "Name: other, other"`);
      const giver = find(line.slice(0, at), line);
      for (const other of line.slice(at + 1).split(',').filter((part) => part.trim() !== '')) {
        const receiver = find(other, line);
        banned[giver]!.add(receiver);
        if (mutual) banned[receiver]!.add(giver);
      }
    }
    const used = seedOf(seed);
    const random = randomSource(used);
    const n = names.length;
    const gives = new Array<number>(n).fill(-1);
    let steps = 0;
    const tick = () => { if (++steps > 2_000_000) throw new ToolError('The exclusions leave too few choices to find a draw; remove some'); };

    if (oneCircle) {
      // A loop through everyone: start with the first name and keep picking an allowed next person.
      const order = [0];
      const inLoop = new Set([0]);
      const extend = (): boolean => {
        tick();
        const last = order[order.length - 1]!;
        if (order.length === n) return !banned[last]!.has(0);
        for (const next of shuffle([...Array(n).keys()], random)) {
          if (inLoop.has(next) || banned[last]!.has(next)) continue;
          order.push(next); inLoop.add(next);
          if (extend()) return true;
          order.pop(); inLoop.delete(next);
        }
        return false;
      };
      if (!extend()) throw new ToolError('No single loop fits these exclusions; remove some or turn off oneCircle');
      order.forEach((giver, i) => { gives[giver] = order[(i + 1) % n]!; });
    } else {
      const taken = new Set<number>();
      const assign = (giver: number): boolean => {
        tick();
        if (giver === n) return true;
        for (const receiver of shuffle([...Array(n).keys()], random)) {
          if (taken.has(receiver) || banned[giver]!.has(receiver)) continue;
          gives[giver] = receiver; taken.add(receiver);
          if (assign(giver + 1)) return true;
          taken.delete(receiver);
        }
        return false;
      };
      if (!assign(0)) throw new ToolError('No draw fits these exclusions; remove some');
    }
    const pairs = names.map((giver, i) => ({ giver, receiver: names[gives[i]!]! }));
    return {
      text: `${pairs.map((pair) => `${pair.giver} → ${pair.receiver}`).join('\n')}\n\nSeed: ${used}`,
      data: { pairs, seed: used },
    };
  },
};

export const teamGenerator: Engine = {
  id: 'team-generator',
  params: {
    names: { type: 'text', description: 'The people, one per line. With ratings on, end each line with a number after a comma, such as "Ada, 7".', required: true },
    teams: { type: 'number', description: 'How many teams to make. Team sizes differ by at most one.', default: 2 },
    teamSize: { type: 'number', description: 'People per team instead of a number of teams: makes as many teams as needed, sizes differing by at most one. 0 uses teams.', default: 0 },
    ratings: { type: 'boolean', description: 'Balance teams by the number after each name: the strongest are placed first, each into the team with the lowest total that still has room.', default: false },
    seed: seedParam,
  },
  run({ names: input, teams, teamSize, ratings, seed }) {
    let people = String(input).split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
      if (!ratings) return { name: line, rating: 0 };
      const match = /^(.*?)\s*[,\t]\s*(-?\d+(?:\.\d+)?)$/.exec(line);
      if (!match || match[1] === '') throw new ToolError(`With ratings on, write "${line}" as "Name, number"`);
      return { name: match[1]!, rating: Number(match[2]) };
    });
    readNames(people.map((person) => person.name).join('\n'));
    if (people.length === 0) throw new ToolError('names is empty; put one name on each line');
    if (!Number.isInteger(teamSize) || teamSize < 0) throw new ToolError('"teamSize" must be a whole number, 0 or more');
    const count = teamSize > 0 ? Math.ceil(people.length / teamSize) : teams;
    if (!Number.isInteger(count) || count < 1) throw new ToolError('"teams" must be a whole number, 1 or more');
    if (count > people.length) throw new ToolError(`Cannot make ${count} teams from ${people.length} people`);
    const used = seedOf(seed);
    const random = randomSource(used);
    people = shuffle(people, random);
    const groups: { name: string; rating: number }[][] = Array.from({ length: count }, () => []);
    if (ratings) {
      // Shuffled first, so people with equal ratings land in a random order; sort is stable.
      people.sort((a, b) => b.rating - a.rating);
      const room = Math.ceil(people.length / count);
      const big = people.length % count || count; // how many teams may reach `room`
      const total = (group: typeof people) => group.reduce((sum, person) => sum + person.rating, 0);
      for (const person of people) {
        const full = groups.filter((group) => group.length === room).length;
        const open = groups.filter((group) => group.length < room - 1 || (group.length === room - 1 && full < big));
        let best = open[0]!;
        for (const group of open) if (total(group) < total(best) || (total(group) === total(best) && group.length < best.length)) best = group;
        best.push(person);
      }
    } else {
      people.forEach((person, i) => groups[i % count]!.push(person));
    }
    const sum = (group: typeof people) => Math.round(group.reduce((s, person) => s + person.rating, 0) * 1000) / 1000;
    const lines = groups.map((group, i) => `Team ${i + 1} (${group.length}${ratings ? `, total ${sum(group)}` : ''}): ${group.map((person) => person.name).join(', ')}`);
    return {
      text: `${lines.join('\n')}\n\nSeed: ${used}`,
      data: { teams: groups.map((group, i) => ({ team: i + 1, members: group.map((person) => person.name), ...(ratings ? { total: sum(group) } : {}) })), seed: used },
    };
  },
};
