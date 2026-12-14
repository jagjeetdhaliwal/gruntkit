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

/** Up to ten names, then how many more. */
function nameList(names: string[], indexes: number[]): string {
  const shown = indexes.slice(0, 10).map((i) => names[i]!);
  const rest = indexes.length - shown.length;
  const list = shown.length <= 1 ? shown.join('') : `${shown.slice(0, -1).join(', ')}${rest > 0 ? ', ' : ' and '}${shown.at(-1)}`;
  return rest > 0 ? `${list} and ${rest} more` : list;
}

/**
 * A maximum matching of givers to allowed receivers (Hopcroft-Karp), as giver → receiver and
 * receiver → giver, -1 where unmatched.
 */
function maximumMatching(allowed: number[][], n: number): { giverTo: Int32Array; receiverFrom: Int32Array; size: number } {
  const giverTo = new Int32Array(n).fill(-1);
  const receiverFrom = new Int32Array(n).fill(-1);
  const dist = new Int32Array(n);
  let size = 0;
  const bfs = (): boolean => {
    const queue: number[] = [];
    let found = false;
    for (let g = 0; g < n; g++) {
      if (giverTo[g] === -1) { dist[g] = 0; queue.push(g); } else dist[g] = -1;
    }
    for (let head = 0; head < queue.length; head++) {
      const g = queue[head]!;
      for (const r of allowed[g]!) {
        const next = receiverFrom[r]!;
        if (next === -1) found = true;
        else if (dist[next] === -1) { dist[next] = dist[g]! + 1; queue.push(next); }
      }
    }
    return found;
  };
  const dfs = (g: number): boolean => {
    for (const r of allowed[g]!) {
      const next = receiverFrom[r]!;
      if (next === -1 || (dist[next] === dist[g]! + 1 && dfs(next))) {
        giverTo[g] = r; receiverFrom[r] = g;
        return true;
      }
    }
    dist[g] = -1;
    return false;
  };
  while (bfs()) for (let g = 0; g < n; g++) if (giverTo[g] === -1 && dfs(g)) size++;
  return { giverTo, receiverFrom, size };
}

/**
 * Why no draw exists, by Hall's theorem: a group of givers with fewer people they may give to than
 * themselves, or a group of receivers with fewer people who may give to them. The smaller is named.
 */
function whyNoDraw(names: string[], allowed: number[][], giverTo: Int32Array, receiverFrom: Int32Array): string {
  const n = names.length;
  const givesTo = allowed;
  const receivesFrom: number[][] = names.map(() => []);
  allowed.forEach((receivers, g) => receivers.forEach((r) => receivesFrom[r]!.push(g)));
  // From the unmatched givers, follow allowed receivers and then their matched givers.
  const reach = (start: Int32Array, edges: number[][], back: Int32Array) => {
    const side = new Set<number>(), other = new Set<number>();
    const queue: number[] = [];
    for (let i = 0; i < n; i++) if (start[i] === -1) { side.add(i); queue.push(i); }
    for (let head = 0; head < queue.length; head++) {
      for (const j of edges[queue[head]!]!) {
        if (other.has(j)) continue;
        other.add(j);
        const k = back[j]!;
        if (k !== -1 && !side.has(k)) { side.add(k); queue.push(k); }
      }
    }
    return { side: [...side].sort((a, b) => a - b), other: [...other].sort((a, b) => a - b) };
  };
  const givers = reach(giverTo, givesTo, receiverFrom);
  const receivers = reach(receiverFrom, receivesFrom, giverTo);
  if (receivers.side.length < givers.side.length) {
    const { side, other } = receivers;
    if (other.length === 0) return `nobody may give to ${nameList(names, side)}`;
    return `${nameList(names, side)} (${side.length}) can only be given to by ${nameList(names, other)} (${other.length})`;
  }
  const { side, other } = givers;
  if (other.length === 0) return `${nameList(names, side)} may not give to anyone`;
  return `${nameList(names, side)} (${side.length}) may only give to ${nameList(names, other)} (${other.length})`;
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
    const n = names.length;
    // Check a draw exists at all before drawing: a perfect matching of givers to allowed receivers.
    const allowed = names.map((_, g) => [...Array(n).keys()].filter((r) => !banned[g]!.has(r)));
    const { giverTo, receiverFrom, size } = maximumMatching(allowed, n);
    if (size < n) throw new ToolError(`No draw fits these exclusions: ${whyNoDraw(names, allowed, giverTo, receiverFrom)}; remove some exclusions`);
    const used = seedOf(seed);
    const random = randomSource(used);
    const gives = new Array<number>(n).fill(-1);
    // The loop search below backtracks; each step shuffles everyone, so the budget counts names
    // looked at (2 million steps for up to 10 names, fewer steps for more), keeping it under a second.
    let steps = 0;
    const tick = () => { steps += Math.max(n, 10); if (steps > 20_000_000) throw new ToolError('The exclusions leave too few choices to find a single loop; remove some or turn off oneCircle'); };

    if (oneCircle) {
      // A loop needs everyone to reach everyone else through allowed gifts. A group that may only
      // give to each other (or that nobody outside may give to) cannot be in one loop with the rest.
      const reachFrom0 = (edges: number[][]) => {
        const seen = new Uint8Array(n); seen[0] = 1;
        const stack = [0];
        while (stack.length) for (const j of edges[stack.pop()!]!) if (!seen[j]) { seen[j] = 1; stack.push(j); }
        return seen;
      };
      const receivesFrom: number[][] = names.map(() => []);
      allowed.forEach((receivers, g) => receivers.forEach((r) => receivesFrom[r]!.push(g)));
      const forward = reachFrom0(allowed), backward = reachFrom0(receivesFrom);
      const closed = [
        [...Array(n).keys()].filter((i) => forward[i]),
        [...Array(n).keys()].filter((i) => !backward[i]),
      ].filter((group) => group.length > 0 && group.length < n).sort((a, b) => a.length - b.length)[0];
      if (closed) throw new ToolError(`No single loop fits these exclusions: ${nameList(names, closed)} (${closed.length}) may only give to each other; remove some exclusions or turn off oneCircle`);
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
      // Each giver in turn takes the first receiver in a shuffled order that still leaves a full draw
      // for everyone after them. The matching found above is kept complete for the people not yet
      // drawn: taking a receiver it gave to someone else means re-routing that person along an
      // alternating path to the receiver it gave this giver. So no choice is ever undone.
      const taken = new Uint8Array(n);
      let seen = new Uint8Array(n);
      const reroute = (g: number): boolean => {
        for (const r of allowed[g]!) {
          if (taken[r] || seen[r]) continue;
          seen[r] = 1;
          const other = receiverFrom[r]!;
          if (other === -1 || reroute(other)) { giverTo[g] = r; receiverFrom[r] = g; return true; }
        }
        return false;
      };
      for (let giver = 0; giver < n; giver++) {
        let drawn = false;
        for (const receiver of shuffle([...Array(n).keys()], random)) {
          if (taken[receiver] || banned[giver]!.has(receiver)) continue;
          const planned = giverTo[giver]!;
          if (planned !== receiver) {
            // The person planned for this receiver gives up it; this giver's planned receiver is free.
            const displaced = receiverFrom[receiver]!;
            taken[receiver] = 1;
            receiverFrom[planned] = -1;
            seen = new Uint8Array(n);
            if (!reroute(displaced)) {
              taken[receiver] = 0;
              receiverFrom[planned] = giver;
              continue;
            }
            giverTo[giver] = receiver; receiverFrom[receiver] = giver;
          }
          taken[receiver] = 1;
          gives[giver] = receiver;
          drawn = true;
          break;
        }
        if (!drawn) throw new Error('secret-santa: the matching lost a giver');
      }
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
      // Two numbers at the end ("a, 1,5"): a decimal comma when a spaced separator comes before it and
      // the comma has no space around it and is not followed by 3 digits (1,500 may be thousands).
      if (/[,\t]\s*-?\d+$/.test(match[1]!)) {
        const decimal = /^(.*?)(\s*[,\t]\s*)(-?\d+),(\d+)$/.exec(line);
        if (!decimal || decimal[1] === '' || !/\s/.test(decimal[2]!) || decimal[4]!.length === 3) {
          throw new ToolError(`With ratings on, "${line}" ends in two numbers, so the name and rating are unclear; write the rating with a dot for decimals and no thousands separators, such as "Ada, 1.5"`);
        }
        return { name: decimal[1]!, rating: Number(`${decimal[3]}.${decimal[4]}`) };
      }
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
