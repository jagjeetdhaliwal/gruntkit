// Scores and ratings for sports and games: golf handicaps (WHS), ten-pin bowling,
// baseball averages, cricket run rates, climbing grades and Elo ratings.
import { ToolError, type Engine, parseDecimal } from '../../registry.ts';
import { clean, need, num, out, roundTo } from '../calc/util.ts';

// ---------------------------------------------------------------- golf

/** How many of the lowest differentials count, and the adjustment, for 3 to 20 scores (WHS rule 5.2). */
function whsTable(n: number): [number, number] {
  if (n === 3) return [1, -2];
  if (n === 4) return [1, -1];
  if (n === 5) return [1, 0];
  if (n === 6) return [2, -1];
  if (n <= 8) return [2, 0];
  if (n <= 11) return [3, 0];
  if (n <= 14) return [4, 0];
  if (n <= 16) return [5, 0];
  if (n <= 18) return [6, 0];
  if (n === 19) return [7, 0];
  return [8, 0];
}

export const golfHandicap: Engine = {
  id: 'golf-handicap',
  params: {
    rounds: {
      type: 'text', required: true,
      description: 'One round per line, oldest first: "adjusted gross score, course rating, slope rating" such as 88, 71.8, 131, with an optional fourth number for the playing conditions calculation (PCC). A line with one number is a score differential already worked out.',
    },
    slope: num('Optional: the slope rating of the tees you will play, to work out a course handicap (0 to skip).', 0),
    rating: num('Optional: the course rating of those tees.', 0),
    par: num('Optional: the par of those tees.', 0),
  },
  run({ rounds, slope, rating, par }) {
    const lines = String(rounds).split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean);
    need(lines.length >= 3, 'A handicap index needs at least 3 rounds');
    const diffs = lines.map((line) => {
      const nums = line.split(/[\s,;]+/).filter(Boolean).map((t) => parseDecimal(t) ?? NaN);
      need(nums.every(Number.isFinite), `"${line}" is not a list of numbers`);
      if (nums.length === 1) return nums[0]!;
      need(nums.length === 3 || nums.length === 4, `"${line}": write score, course rating, slope (and optionally PCC)`);
      const [score, cr, sl, pcc = 0] = nums as [number, number, number, number?];
      need(sl! >= 55 && sl! <= 155, `"${line}": slope ratings run from 55 to 155`);
      return roundTo((113 / sl!) * (score! - cr! - pcc), 1);
    });
    const recent = diffs.slice(-20);
    const [count, adjustment] = whsTable(recent.length);
    const lowest = [...recent].sort((a, b) => a - b).slice(0, count);
    const average = lowest.reduce((s, d) => s + d, 0) / count;
    const index = Math.min(54, roundTo(average + adjustment, 1));
    const record: Record<string, unknown> = {
      handicapIndex: index.toFixed(1),
      used: `the lowest ${count} of the last ${recent.length} differentials${adjustment ? `, then ${adjustment.toFixed(1)}` : ''}`,
      lowest: lowest.map((d) => d.toFixed(1)).join(', '),
      differentials: recent.map((d) => d.toFixed(1)).join(', '),
      // Below scratch the index is a plus handicap, written +6.0 on the card and in club lists.
      ...(index < 0 ? { asWritten: `+${(-index).toFixed(1)} (a plus handicap: strokes are added to your score, not taken off)` } : {}),
    };
    if (slope > 0) {
      need(slope >= 55 && slope <= 155, '"slope" must be from 55 to 155');
      need(rating > 0 && par > 0, 'Give the course rating and par too, for a course handicap');
      record.courseHandicap = Math.round(index * (slope / 113) + (rating - par));
    }
    record.note = 'World Handicap System: differential = (113 / slope) × (score - course rating - PCC). Your club\'s official index may also apply caps over the last year.';
    return out(record);
  },
};

// ---------------------------------------------------------------- bowling

function bowlingRolls(input: string): number[] {
  const text = String(input).trim();
  need(text !== '', 'Give the rolls, such as "X 7/ 9- X 81 ..." or numbers such as "10 7 3 9 0"');
  if (/^[\d\s,]+$/.test(text) && /[\s,]/.test(text)) {
    return text.split(/[\s,]+/).filter(Boolean).map((t) => {
      const n = parseDecimal(t) ?? NaN;
      need(Number.isInteger(n) && n >= 0 && n <= 10, `"${t}" is not a number of pins (0 to 10)`);
      return n;
    });
  }
  const rolls: number[] = [];
  for (const c of text.replace(/[\s|,]/g, '').toUpperCase()) {
    if (c === 'X') rolls.push(10);
    else if (c === '-' || c === 'F' || c === 'G') rolls.push(0);
    else if (c === '/') {
      const prev = rolls[rolls.length - 1];
      need(prev !== undefined && prev < 10, '"/" (a spare) must follow a first ball that left pins standing');
      rolls.push(10 - prev!);
    } else if (/\d/.test(c)) rolls.push(Number(c));
    else throw new ToolError(`"${c}" is not a bowling mark; use X, /, - and digits`);
  }
  return rolls;
}

export const bowlingScore: Engine = {
  id: 'bowling-score',
  params: { rolls: { type: 'string', required: true, description: 'The rolls in order: X for a strike, / for a spare, - for a miss, digits for pins, as in "X 7/ 9- X X X X X X XXX"; or pin counts such as "10 7 3 9 0".' } },
  run({ rolls: input }) {
    const r = bowlingRolls(input);
    const frames: { frame: number; marks: string; score?: number; total?: number }[] = [];
    let i = 0, total = 0, complete = true;
    const at = (k: number) => r[k];
    for (let f = 1; f <= 10 && i < r.length; f++) {
      const a = at(i)!;
      if (f < 10) {
        if (a === 10) {
          const b = at(i + 1), c = at(i + 2);
          const ok = b !== undefined && c !== undefined;
          if (ok) total += 10 + b + c;
          frames.push({ frame: f, marks: 'X', score: ok ? 10 + b + c : undefined, total: ok ? total : undefined });
          i += 1;
          if (!ok) complete = false;
          continue;
        }
        const b = at(i + 1);
        if (b === undefined) { frames.push({ frame: f, marks: `${a || '-'}` }); complete = false; i += 1; break; }
        need(a + b <= 10, `Frame ${f}: ${a} + ${b} is more than 10 pins`);
        const spare = a + b === 10;
        const c = at(i + 2);
        const ok = !spare || c !== undefined;
        if (ok) total += a + b + (spare ? c! : 0);
        frames.push({ frame: f, marks: `${a || '-'}${spare ? '/' : b || '-'}`, score: ok ? a + b + (spare ? c! : 0) : undefined, total: ok ? total : undefined });
        if (!ok) complete = false;
        i += 2;
      } else {
        const tenth = r.slice(i);
        const [x, y, z] = tenth;
        const needed = y === undefined ? 2 : x === 10 || x! + y === 10 ? 3 : 2;
        if (x !== 10 && y !== undefined) need(x! + y <= 10, `Frame 10: ${x} + ${y} is more than 10 pins`);
        if (x === 10 && y !== undefined && y !== 10 && z !== undefined) need(y + z <= 10, `Frame 10: ${y} + ${z} is more than 10 pins`);
        need(tenth.length <= needed, `There are ${tenth.length - needed} roll(s) too many after the tenth frame`);
        const d = (v: number) => (v === 10 ? 'X' : v === 0 ? '-' : String(v));
        // A ball is a spare when it clears what the ball before left standing.
        const fresh2 = x === 10, fresh3 = y !== undefined && (x === 10 ? y === 10 : x! + y === 10);
        const marks = [
          x === undefined ? '' : d(x),
          y === undefined ? '' : !fresh2 && x! + y === 10 ? '/' : d(y),
          z === undefined ? '' : !fresh3 && y! + z === 10 ? '/' : d(z),
        ].join('');
        const ok = tenth.length === needed;
        if (ok) total += tenth.reduce((s, v) => s + v, 0);
        frames.push({ frame: 10, marks, score: ok ? tenth.reduce((s, v) => s + v, 0) : undefined, total: ok ? total : undefined });
        if (!ok) complete = false;
        i = r.length;
      }
    }
    if (frames.length < 10) complete = false;
    need(i >= r.length, `There are rolls left over after frame 10`);
    const lines = frames.map((f) => `frame ${f.frame}: ${f.marks.padEnd(3)} ${f.total === undefined ? '(waiting for bonus balls)' : `${f.score} → ${f.total}`}`);
    lines.push(complete ? `final score: ${total}` : `score so far: ${total} (game not finished)`);
    return { text: lines.join('\n'), data: { score: total, complete, frames } };
  },
};

// ---------------------------------------------------------------- baseball

const avg3 = (x: number) => (Number.isFinite(x) ? x.toFixed(3).replace(/^0(?=\.)/, '') : '-');

/** Innings pitched as written in box scores: 6.1 is 6⅓, 6.2 is 6⅔. */
function innings(text: string): number {
  const m = /^(\d+)(?:\.([012]))?$/.exec(String(text).trim());
  need(m, `"${text}" is not innings pitched; write whole innings plus .1 or .2 for thirds, such as 6.2`);
  return Number(m[1]) + Number(m[2] ?? 0) / 3;
}

export const battingAverage: Engine = {
  id: 'baseball-stats',
  params: {
    mode: { type: 'enum', values: ['batting', 'pitching'], default: 'batting', description: 'batting: AVG, OBP, SLG and OPS; pitching: ERA, WHIP and strikeouts per nine.' },
    atBats: num('Batting: at-bats (AB).', 0), hits: num('Hits (H), for batting or hits allowed for pitching.', 0),
    doubles: num('Batting: doubles (2B).', 0), triples: num('Batting: triples (3B).', 0), homeRuns: num('Batting: home runs (HR).', 0),
    walks: num('Walks (BB), drawn or allowed.', 0), hitByPitch: num('Batting: times hit by a pitch (HBP).', 0), sacrificeFlies: num('Batting: sacrifice flies (SF).', 0),
    inningsPitched: { type: 'string', default: '0', description: 'Pitching: innings pitched, such as 6.2 for six and two-thirds.' },
    earnedRuns: num('Pitching: earned runs (ER).', 0), strikeouts: num('Pitching: strikeouts (K).', 0),
  },
  run(a) {
    for (const k of ['atBats', 'hits', 'doubles', 'triples', 'homeRuns', 'walks', 'hitByPitch', 'sacrificeFlies', 'earnedRuns', 'strikeouts']) {
      need(Number.isInteger(a[k]) && a[k] >= 0, `"${k}" must be a whole number, 0 or more`);
    }
    if (a.mode === 'pitching') {
      const ip = innings(a.inningsPitched);
      need(ip > 0, 'Give the innings pitched');
      return out({
        era: (9 * a.earnedRuns / ip).toFixed(2),
        whip: ((a.walks + a.hits) / ip).toFixed(2),
        strikeoutsPerNine: (9 * a.strikeouts / ip).toFixed(2),
        innings: `${roundTo(ip, 2)} (${a.inningsPitched})`,
        formulas: 'ERA = 9 × ER / IP; WHIP = (BB + H) / IP',
      });
    }
    need(a.atBats > 0, 'Give the at-bats');
    need(a.hits <= a.atBats, 'Hits cannot be more than at-bats');
    const extra = a.doubles + a.triples + a.homeRuns;
    need(extra <= a.hits, 'Doubles, triples and home runs together cannot be more than hits');
    const singles = a.hits - extra;
    const total = singles + 2 * a.doubles + 3 * a.triples + 4 * a.homeRuns;
    const obp = (a.hits + a.walks + a.hitByPitch) / (a.atBats + a.walks + a.hitByPitch + a.sacrificeFlies);
    const slg = total / a.atBats;
    return out({
      avg: avg3(a.hits / a.atBats), obp: avg3(obp), slg: avg3(slg), ops: avg3(obp + slg), totalBases: total,
      formulas: 'AVG = H / AB; OBP = (H + BB + HBP) / (AB + BB + HBP + SF); SLG = total bases / AB',
    });
  },
};

// ---------------------------------------------------------------- cricket

/** Overs as written, 45.3 = 45 overs and 3 balls, as a count of balls. */
function balls(text: string, name: string, perOver: number): number {
  const m = /^(\d+)(?:\.(\d))?$/.exec(String(text).trim());
  need(m && Number(m[2] ?? 0) < perOver, `"${name}" must be overs and balls such as 45.3 (the part after the dot is balls, 0 to ${perOver - 1})`);
  return Number(m![1]) * perOver + Number(m![2] ?? 0);
}

export const cricketRunRate: Engine = {
  id: 'cricket-run-rate',
  params: {
    mode: { type: 'enum', values: ['run-rate', 'required', 'net'], default: 'run-rate', description: 'run-rate: runs per over; required: the rate needed to chase a target; net: net run rate for a table.' },
    runs: num('Runs scored (for net run rate: runs scored in all matches).', 0),
    overs: { type: 'string', default: '0', description: 'Overs faced, such as 32.4 (for net run rate: all overs faced; use the full quota when all out).' },
    target: num('required: the target to win (the opponents\' total plus one).', 0),
    totalOvers: num('Overs in the innings, a whole number such as 50 or 20.', 50),
    runsAgainst: num('net: runs conceded in all matches.', 0),
    oversBowled: { type: 'string', default: '0', description: 'net: overs bowled in all matches (the full quota when the other side was all out).' },
    ballsPerOver: num('Balls in an over: 6, or 5 in some short formats.', 6),
  },
  run({ mode, runs, overs, target, totalOvers, runsAgainst, oversBowled, ballsPerOver: bpo }) {
    need(bpo === 6 || bpo === 5 || bpo === 8, '"ballsPerOver" must be 5, 6 or 8');
    const faced = balls(overs, 'overs', bpo);
    // An innings is a whole number of overs (20, 50, or 46 when reduced); 20.5 would be read as 20.5 × 6 balls.
    need(Number.isInteger(totalOvers) && totalOvers > 0, '"totalOvers" must be a whole number of overs, such as 50 or 20');
    const rate = (r: number, b: number) => (r * bpo) / b;
    if (mode === 'run-rate') {
      need(faced > 0, 'Give the overs faced');
      return out({ runRate: roundTo(rate(runs, faced), 2), projected: `${Math.round(rate(runs, faced) * totalOvers)} in ${clean(totalOvers)} overs at this rate` });
    }
    if (mode === 'required') {
      need(target > 0, 'Give the target');
      const left = totalOvers * bpo - faced;
      need(left >= 0, 'More overs faced than the innings has');
      const needed = target - runs;
      if (needed <= 0) return out({ result: 'target reached', runsNeeded: 0 });
      need(left > 0, 'No balls left: the chase is over');
      return out({
        runsNeeded: needed, ballsLeft: left,
        requiredRate: roundTo(rate(needed, left), 2),
        currentRate: faced > 0 ? roundTo(rate(runs, faced), 2) : undefined,
        summary: `${needed} needed from ${left} balls`,
      });
    }
    const bowled = balls(oversBowled, 'oversBowled', bpo);
    need(faced > 0 && bowled > 0, 'Give the overs faced and the overs bowled');
    const nrr = rate(runs, faced) - rate(runsAgainst, bowled);
    return out({
      netRunRate: `${nrr >= 0 ? '+' : ''}${nrr.toFixed(3)}`,
      runRateFor: roundTo(rate(runs, faced), 3), runRateAgainst: roundTo(rate(runsAgainst, bowled), 3),
      formula: 'runs scored / overs faced - runs conceded / overs bowled',
    });
  },
};

// ---------------------------------------------------------------- climbing grades

// Approximate equivalents as commonly published in climbing guidebooks; tables differ by about a grade.
const BOULDER: [string, string][] = [
  ['VB', '3'], ['V0', '4'], ['V1', '5'], ['V2', '5+'], ['V3', '6A'], ['V3', '6A+'], ['V4', '6B'], ['V4', '6B+'], ['V5', '6C'], ['V5', '6C+'], ['V6', '7A'], ['V7', '7A+'],
  ['V8', '7B'], ['V8', '7B+'], ['V9', '7C'], ['V10', '7C+'], ['V11', '8A'], ['V12', '8A+'], ['V13', '8B'], ['V14', '8B+'], ['V15', '8C'], ['V16', '8C+'], ['V17', '9A'],
];
const ROUTES: [string, string, string][] = [
  ['5.5', '4a', 'IV'], ['5.6', '4b', 'V-'], ['5.7', '4c', 'V'], ['5.8', '5a', 'VI-'], ['5.9', '5b', 'VI'], ['5.10a', '5c', 'VI+'], ['5.10b', '6a', 'VII-'], ['5.10c', '6a+', 'VII'],
  ['5.10d', '6b', 'VII+'], ['5.11a', '6b+', 'VIII-'], ['5.11b', '6c', 'VIII'], ['5.11c', '6c+', 'VIII'], ['5.11d', '7a', 'VIII+'], ['5.12a', '7a+', 'IX-'], ['5.12b', '7b', 'IX-'],
  ['5.12c', '7b+', 'IX'], ['5.12d', '7c', 'IX+'], ['5.13a', '7c+', 'X-'], ['5.13b', '8a', 'X-'], ['5.13c', '8a+', 'X'], ['5.13d', '8b', 'X+'], ['5.14a', '8b+', 'XI-'],
  ['5.14b', '8c', 'XI'], ['5.14c', '8c+', 'XI+'], ['5.14d', '9a', 'XI+'], ['5.15a', '9a+', 'XII-'], ['5.15b', '9b', 'XII'], ['5.15c', '9b+', 'XII+'], ['5.15d', '9c', 'XII+'],
];

export const climbingGrades: Engine = {
  id: 'climbing-grades',
  params: { grade: { type: 'string', required: true, description: 'A grade in any common system: V5, 6C or f6c (bouldering), 5.11a, 5.12, 6b+ or VIII- (routes).' } },
  run({ grade }) {
    const g = String(grade).trim();
    need(g !== '', 'Give a grade, such as V4, 7A, 5.10c or 6b+');
    const up = g.toUpperCase();
    const uniq = (xs: string[]) => [...new Set(xs)].join(' / ');
    const note = 'Approximate: grade tables differ by about a grade.';
    // An f or F in front marks a Font boulder grade in any case: f7a, F7A.
    const prefixed = /^f\s*([3-9](?:[abc]\+?|\+)?)$/i.exec(g);
    const fontText = prefixed ? prefixed[1]!.toUpperCase() : g;
    // Bouldering: V grades, or Font grades written with a capital letter (6A); route grades use lower case (6a).
    const v = BOULDER.filter(([vg]) => vg === up.replace(/^V(\d+)[+-]?$/, 'V$1'));
    const font = /^[3-9][ABC]?\+?$/.test(fontText) && (prefixed || /[ABC]/.test(fontText) || /^[3-5]\+?$/.test(fontText)) ? BOULDER.filter(([, f]) => f === fontText) : [];
    if (v.length || font.length) {
      const hits = v.length ? v : font;
      // Only the letter's case tells 7A (boulder) from 7a (route); say what the other reading gives.
      const route = !v.length && !prefixed ? ROUTES.filter(([, f]) => f === g.toLowerCase()) : [];
      return out({
        system: v.length ? 'V scale (Hueco), bouldering' : 'Fontainebleau, bouldering', vScale: uniq(hits.map(([a]) => a)), font: hits.map(([, f]) => f).join(' / '),
        ...(route.length ? { asRoute: `read as a French sport route (${g.toLowerCase()}, in lower case) it is ${uniq(route.map((r) => r[0]))} YDS, ${uniq(route.map((r) => r[2]))} UIAA` } : {}),
        note,
      });
    }
    // A YDS grade with no letter (5.12) spans its a to d.
    const span = /^5\.1[0-5]$/.test(g) ? ROUTES.filter(([y]) => y.slice(0, -1) === g) : [];
    const yds = span.length ? span : ROUTES.filter(([y]) => y === g.toLowerCase());
    const french = ROUTES.filter(([, f]) => f === g.toLowerCase());
    const uiaa = ROUTES.filter(([, , u]) => u === up);
    const hits = yds.length ? yds : french.length ? french : uiaa;
    if (!hits.length) throw new ToolError(`"${g}" is not a grade this tool knows; try V0 to V17, 3 to 9A or f7a Font, 5.5 to 5.15d, 4a to 9c or IV to XII+`);
    const system = yds.length ? 'Yosemite Decimal System, routes' : french.length ? 'French sport grade, routes' : 'UIAA, routes';
    const range = (xs: string[]) => span.length ? `${xs[0]} to ${xs[xs.length - 1]}` : uniq(xs);
    const boulder = !yds.length && french.length ? BOULDER.filter(([, f]) => f === up) : [];
    return out({
      system, yds: range(hits.map((h) => h[0])), french: range(hits.map((h) => h[1])), uiaa: range(hits.map((h) => h[2])),
      ...(span.length ? { span: `${g} with no letter covers ${span[0]![0]} to ${span[span.length - 1]![0]}` } : {}),
      ...(boulder.length ? { asBoulder: `read as a Font boulder grade (${up}, or f${g.toLowerCase()}) it is ${uniq(boulder.map(([a]) => a))}` } : {}),
      note,
    });
  },
};

// ---------------------------------------------------------------- Elo

export const eloRating: Engine = {
  id: 'elo-rating',
  params: {
    ratingA: num('Rating of player A.'),
    ratingB: num('Rating of player B.'),
    result: { type: 'enum', values: ['A wins', 'draw', 'B wins'], default: 'A wins', description: 'How the game ended.' },
    k: num('K-factor: how far one game moves a rating (FIDE uses 40 for new players, 20 for most, 10 at 2400 and above).', 32),
  },
  run({ ratingA, ratingB, result, k }) {
    need(k > 0 && k <= 100, '"k" must be above 0 and at most 100');
    const expectedA = 1 / (1 + 10 ** ((ratingB - ratingA) / 400));
    const scoreA = result === 'A wins' ? 1 : result === 'draw' ? 0.5 : 0;
    const change = k * (scoreA - expectedA);
    return out({
      newRatingA: roundTo(ratingA + change, 1), newRatingB: roundTo(ratingB - change, 1),
      change: `${change >= 0 ? '+' : ''}${roundTo(change, 1)} for A, ${change <= 0 ? '+' : ''}${roundTo(-change, 1)} for B`,
      expectedScoreA: roundTo(expectedA, 4), expectedScoreB: roundTo(1 - expectedA, 4),
      formula: 'expected = 1 / (1 + 10^((Rb - Ra) / 400)); new = old + K × (score - expected)',
    });
  },
};
