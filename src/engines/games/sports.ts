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

// The table in words, for the formula: how many differentials count for 3 to 20 rounds, and what is taken off.
const WHS_ROUNDS = Array.from({ length: 18 }, (_, i) => i + 3);
const WHS_COUNTS = WHS_ROUNDS.map((n) => whsTable(n)[0]);
const WHS_ADJUSTED = WHS_ROUNDS.filter((n) => whsTable(n)[1] !== 0).map((n) => `${-whsTable(n)[1]} with ${n} rounds`).join(', ');

export const golfHandicap: Engine = {
  id: 'golf-handicap',
  formula: [
    {
      title: 'Handicap index',
      lines: ['index = min(Σ(d) ÷ count(d), 54)'],
      where: { index: 'the handicap index', d: 'the lowest score differentials: as many of the last 20 as count' },
      assumes: [
        `With 3 to 20 rounds in turn, the lowest differentials that count number ${WHS_COUNTS.slice(0, -1).join(', ')} and ${WHS_COUNTS.at(-1)}.`,
        `Something is then taken off the average for a few rounds: ${WHS_ADJUSTED}.`,
        'The index is rounded to one decimal place.',
      ],
      inputs: { d: 'data:lowest' },
      results: { index: 'handicapIndex' },
      within: 0.05,
      cases: [
        { rounds: '12.4\n15.1\n10.0\n18.2\n11.7\n14.0\n13.3\n16.6' },
        { rounds: '88, 71.8, 131\n92, 72.4, 125\n85, 70.1, 118\n90, 71.8, 131\n87, 70.1, 118' },
        { rounds: '24.6\n27.9\n22.3\n31.0\n26.4\n23.8\n29.5\n25.1\n28.2\n30.3\n21.9\n27.0' },
      ],
      covers: (args) => whsTable(Math.min(20, String(args.rounds).split(/\r\n|\r|\n/).filter((line) => line.trim()).length))[1] === 0,
    },
    {
      title: 'Course handicap',
      lines: ['course = round(index × (slope ÷ 113) + (rating − par))'],
      where: {
        course: 'the course handicap: the strokes you get on those tees', index: 'the handicap index', slope: 'the slope rating of the tees',
        rating: 'the course rating of the tees', par: 'the par of the tees',
      },
      assumes: [
        'The handicap index comes from the lowest of your last 20 score differentials, by the table in rule 5.2 of the World Handicap System.',
        'A slope rating of 113 is a course of standard difficulty.',
      ],
      inputs: { index: 'data:handicapIndex', slope: 'slope', rating: 'rating', par: 'par' },
      results: { course: 'courseHandicap' },
      cases: [
        { rounds: '12.4\n15.1\n10.0\n18.2\n11.7\n14.0\n13.3\n16.6', slope: 128, rating: 71.2, par: 72 },
        { rounds: '88, 71.8, 131\n92, 72.4, 125\n85, 70.1, 118\n90, 71.8, 131\n87, 70.1, 118', slope: 135, rating: 73.4, par: 71 },
        { rounds: '24.6\n27.9\n22.3', slope: 109, rating: 68.9, par: 70 },
      ],
      covers: (args) => args.slope > 0,
    },
  ],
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
  formula: [
    {
      title: 'Batting',
      when: { mode: 'batting' },
      lines: ['AVG = H ÷ AB', 'OBP = (H + BB + HBP) ÷ (AB + BB + HBP + SF)', 'SLG = TB ÷ AB', 'OPS = OBP + SLG', 'TB = H + D + 2 × T + 3 × HR'],
      where: {
        AVG: 'the batting average', OBP: 'the on-base percentage', SLG: 'the slugging percentage', OPS: 'on-base plus slugging', TB: 'the total bases',
        H: 'the hits', AB: 'the at-bats', BB: 'the walks', HBP: 'the times hit by a pitch', SF: 'the sacrifice flies', D: 'the doubles', T: 'the triples', HR: 'the home runs',
      },
      assumes: ['A single counts one base, a double two, a triple three and a home run four.', 'Each figure is rounded to three decimal places and written without its leading zero.'],
      inputs: { H: 'hits', AB: 'atBats', BB: 'walks', HBP: 'hitByPitch', SF: 'sacrificeFlies', D: 'doubles', T: 'triples', HR: 'homeRuns' },
      results: { AVG: 'avg', OBP: 'obp', SLG: 'slg', OPS: 'ops', TB: 'totalBases' },
      within: { AVG: 0.0005, OBP: 0.0005, SLG: 0.0005, OPS: 0.0005 },
      cases: [
        { atBats: 550, hits: 165, doubles: 35, triples: 3, homeRuns: 30, walks: 70, hitByPitch: 5, sacrificeFlies: 5 },
        { atBats: 412, hits: 118, doubles: 21, triples: 6, homeRuns: 9, walks: 33, hitByPitch: 2, sacrificeFlies: 4 },
        { atBats: 96, hits: 22, doubles: 4, triples: 0, homeRuns: 5, walks: 11 },
      ],
    },
    {
      title: 'Pitching',
      when: { mode: 'pitching' },
      lines: ['ERA = 9 × ER ÷ IP', 'WHIP = (BB + H) ÷ IP', 'K9 = 9 × K ÷ IP'],
      where: {
        ERA: 'the earned run average', WHIP: 'the walks and hits for each inning pitched', K9: 'the strikeouts for each nine innings',
        ER: 'the earned runs', IP: 'the innings pitched', BB: 'the walks allowed', H: 'the hits allowed', K: 'the strikeouts',
      },
      assumes: ['Innings written 6.1 and 6.2 are six and a third and six and two-thirds.', 'Each figure is rounded to two decimal places.'],
      inputs: { ER: 'earnedRuns', IP: 'inningsPitched', BB: 'walks', H: 'hits', K: 'strikeouts' },
      results: { ERA: 'era', WHIP: 'whip', K9: 'strikeoutsPerNine' },
      within: 0.005,
      cases: [
        { mode: 'pitching', inningsPitched: '200', earnedRuns: 60, hits: 170, walks: 50, strikeouts: 220 },
        { mode: 'pitching', inningsPitched: '7', earnedRuns: 2, hits: 5, walks: 1, strikeouts: 9 },
        { mode: 'pitching', inningsPitched: '64', earnedRuns: 31, hits: 58, walks: 27, strikeouts: 71 },
      ],
      // Thirds of an inning are written .1 and .2, which the test would read as tenths.
      covers: (args) => /^\d+$/.test(String(args.inningsPitched).trim()),
    },
  ],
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
  formula: [
    {
      title: 'Run rate',
      when: { mode: 'run-rate' },
      lines: ['rate = runs ÷ overs'],
      where: { rate: 'the runs for each over', runs: 'the runs scored', overs: 'the overs faced' },
      assumes: ['Overs written 32.4 are 32 overs and 4 balls: with six balls an over, 32 + 4 ÷ 6 overs.', 'The rate is rounded to two decimal places.'],
      inputs: { runs: 'runs', overs: 'overs' },
      results: { rate: 'runRate' },
      within: 0.005,
      cases: [{ runs: 245, overs: '45' }, { runs: 163, overs: '18' }, { runs: 88, overs: '13' }],
      // Balls after the dot (45.3) are sixths of an over, which the test would read as tenths.
      covers: (args) => /^\d+$/.test(String(args.overs).trim()),
    },
    {
      title: 'Required run rate',
      when: { mode: 'required' },
      lines: ['required = needed × b ÷ left', 'needed = target − runs', 'left = (T − overs) × b', 'current = runs ÷ overs'],
      where: {
        required: 'the runs needed for each over that is left', needed: 'the runs still needed', left: 'the balls left', current: 'the runs for each over so far', target: 'the target to win',
        runs: 'the runs scored so far', T: 'the overs in the innings', overs: 'the overs faced', b: 'the balls in an over',
      },
      assumes: ['Overs written 32.4 are 32 overs and 4 balls: with six balls an over, 32 + 4 ÷ 6 overs.', 'The rates are rounded to two decimal places.'],
      inputs: { target: 'target', runs: 'runs', T: 'totalOvers', overs: 'overs', b: 'ballsPerOver' },
      results: { required: 'requiredRate', needed: 'runsNeeded', left: 'ballsLeft', current: 'currentRate' },
      within: { required: 0.005, current: 0.005 },
      cases: [
        { mode: 'required', target: 281, runs: 150, overs: '30', totalOvers: 50 },
        { mode: 'required', target: 187, runs: 92, overs: '11', totalOvers: 20 },
        { mode: 'required', target: 143, runs: 61, overs: '44', totalOvers: 100, ballsPerOver: 5 },
      ],
      covers: (args) => /^\d+$/.test(String(args.overs).trim()) && args.target > args.runs,
    },
    {
      title: 'Net run rate',
      when: { mode: 'net' },
      lines: ['NRR = scored − conceded', 'scored = runs ÷ overs', 'conceded = against ÷ bowled'],
      where: {
        NRR: 'the net run rate', scored: 'the runs scored for each over faced', conceded: 'the runs conceded for each over bowled', runs: 'the runs scored in all matches',
        overs: 'the overs faced in all matches', against: 'the runs conceded in all matches', bowled: 'the overs bowled in all matches',
      },
      assumes: ['Overs written 32.4 are 32 overs and 4 balls: with six balls an over, 32 + 4 ÷ 6 overs.', 'A side that is all out counts the full quota of overs.', 'The rates are rounded to three decimal places.'],
      inputs: { runs: 'runs', overs: 'overs', against: 'runsAgainst', bowled: 'oversBowled' },
      results: { NRR: 'netRunRate', scored: 'runRateFor', conceded: 'runRateAgainst' },
      within: 0.0005,
      cases: [
        { mode: 'net', runs: 1200, overs: '200', runsAgainst: 1150, oversBowled: '195' },
        { mode: 'net', runs: 742, overs: '118', runsAgainst: 801, oversBowled: '120' },
        { mode: 'net', runs: 566, overs: '77', runsAgainst: 512, oversBowled: '80' },
      ],
      covers: (args) => /^\d+$/.test(String(args.overs).trim()) && /^\d+$/.test(String(args.oversBowled).trim()),
    },
  ],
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
  formula: [
    {
      title: 'When A wins',
      when: { result: 'A wins' },
      lines: ['newA = A + K × (1 − E)', 'newB = B + K × (0 − F)', 'E = 1 ÷ (1 + 10^((B − A) ÷ 400))', 'F = 1 − E'],
      where: {
        newA: 'the new rating of player A', newB: 'the new rating of player B', E: 'the score player A is expected to make, from 0 to 1',
        F: 'the score player B is expected to make', A: 'the rating of player A', B: 'the rating of player B', K: 'the K-factor: how far one game moves a rating',
      },
      assumes: ['A win scores 1, a draw 0.5 and a loss 0.', 'The new ratings are rounded to one decimal place and the expected scores to four.'],
      inputs: { A: 'ratingA', B: 'ratingB', K: 'k' },
      results: { newA: 'newRatingA', newB: 'newRatingB', E: 'expectedScoreA', F: 'expectedScoreB' },
      within: { newA: 0.05, newB: 0.05, E: 0.00005, F: 0.00005 },
      cases: [{ ratingA: 1500, ratingB: 1500 }, { ratingA: 1800, ratingB: 2000, k: 20 }, { ratingA: 2143, ratingB: 1987, k: 10 }],
    },
    {
      title: 'After a draw',
      when: { result: 'draw' },
      lines: ['newA = A + K × (0.5 − E)', 'newB = B + K × (0.5 − F)', 'E = 1 ÷ (1 + 10^((B − A) ÷ 400))', 'F = 1 − E'],
      where: {
        newA: 'the new rating of player A', newB: 'the new rating of player B', E: 'the score player A is expected to make, from 0 to 1',
        F: 'the score player B is expected to make', A: 'the rating of player A', B: 'the rating of player B', K: 'the K-factor: how far one game moves a rating',
      },
      assumes: ['A win scores 1, a draw 0.5 and a loss 0.', 'The new ratings are rounded to one decimal place and the expected scores to four.'],
      inputs: { A: 'ratingA', B: 'ratingB', K: 'k' },
      results: { newA: 'newRatingA', newB: 'newRatingB', E: 'expectedScoreA', F: 'expectedScoreB' },
      within: { newA: 0.05, newB: 0.05, E: 0.00005, F: 0.00005 },
      cases: [{ ratingA: 1800, ratingB: 2000, result: 'draw', k: 20 }, { ratingA: 1500, ratingB: 1420, result: 'draw' }, { ratingA: 2143, ratingB: 1987, result: 'draw', k: 10 }],
    },
    {
      title: 'When B wins',
      when: { result: 'B wins' },
      lines: ['newA = A + K × (0 − E)', 'newB = B + K × (1 − F)', 'E = 1 ÷ (1 + 10^((B − A) ÷ 400))', 'F = 1 − E'],
      where: {
        newA: 'the new rating of player A', newB: 'the new rating of player B', E: 'the score player A is expected to make, from 0 to 1',
        F: 'the score player B is expected to make', A: 'the rating of player A', B: 'the rating of player B', K: 'the K-factor: how far one game moves a rating',
      },
      assumes: ['A win scores 1, a draw 0.5 and a loss 0.', 'The new ratings are rounded to one decimal place and the expected scores to four.'],
      inputs: { A: 'ratingA', B: 'ratingB', K: 'k' },
      results: { newA: 'newRatingA', newB: 'newRatingB', E: 'expectedScoreA', F: 'expectedScoreB' },
      within: { newA: 0.05, newB: 0.05, E: 0.00005, F: 0.00005 },
      cases: [{ ratingA: 1500, ratingB: 1500, result: 'B wins' }, { ratingA: 1800, ratingB: 2000, result: 'B wins', k: 20 }, { ratingA: 2143, ratingB: 1987, result: 'B wins', k: 10 }],
    },
  ],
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
