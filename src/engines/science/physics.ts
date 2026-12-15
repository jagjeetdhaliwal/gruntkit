// Mechanics for school physics: the SUVAT equations, speed, distance and time, and
// projectile motion without air resistance.
import type { Engine } from '../../registry.ts';
import { clean, finite, need, num, optNum, out } from '../calc/util.ts';
import { missingOne } from './chemistry.ts';

type Suvat = { s?: number; u?: number; v?: number; a?: number; t?: number };

/**
 * x - y, or exactly 0 when the two agree to within rounding. Without this a dropped stone
 * (s = 44.145, a = 9.81, t = 3) starts at u = 2.4e-15 m/s instead of 0: 44.145 - ½ × 9.81 × 9 is
 * not exactly 0 in binary.
 */
const minus = (x: number, y: number) => (Math.abs(x - y) <= 8 * Number.EPSILON * Math.max(Math.abs(x), Math.abs(y)) ? 0 : x - y);

/** Solve the two unknowns from three knowns. Some cases have two solutions. */
function solveSuvat(k: Suvat): { solutions: Required<Suvat>[]; equations: string[] } {
  const { s, u, v, a, t } = k;
  const has = (key: keyof Suvat) => k[key] !== undefined;
  const one = (r: Required<Suvat>, ...equations: string[]) => ({ solutions: [r], equations });
  if (has('u') && has('a') && has('t')) return one({ s: u! * t! + 0.5 * a! * t! * t!, u: u!, v: u! + a! * t!, a: a!, t: t! }, 'v = u + at', 's = ut + ½at²');
  if (has('u') && has('v') && has('t')) return one({ s: ((u! + v!) / 2) * t!, u: u!, v: v!, a: minus(v!, u!) / t!, t: t! }, 'a = (v - u) / t', 's = (u + v)t / 2');
  if (has('v') && has('a') && has('t')) return one({ s: minus(v! * t!, 0.5 * a! * t! * t!), u: minus(v!, a! * t!), v: v!, a: a!, t: t! }, 'u = v - at', 's = vt - ½at²');
  if (has('s') && has('u') && has('t')) return one({ s: s!, u: u!, v: minus((2 * s!) / t!, u!), a: (2 * minus(s!, u! * t!)) / (t! * t!), t: t! }, 'a = 2(s - ut) / t²', 'v = 2s / t - u');
  if (has('s') && has('v') && has('t')) return one({ s: s!, u: minus((2 * s!) / t!, v!), v: v!, a: (2 * minus(v! * t!, s!)) / (t! * t!), t: t! }, 'u = 2s / t - v', 'a = 2(vt - s) / t²');
  if (has('s') && has('a') && has('t')) {
    const uu = minus(s!, 0.5 * a! * t! * t!) / t!;
    return one({ s: s!, u: uu, v: uu + a! * t!, a: a!, t: t! }, 'u = (s - ½at²) / t', 'v = u + at');
  }
  if (has('u') && has('v') && has('a')) {
    need(a !== 0, 'With a = 0, u and v must be equal and the time cannot be found; give s or t instead');
    return one({ s: minus(v! * v!, u! * u!) / (2 * a!), u: u!, v: v!, a: a!, t: minus(v!, u!) / a! }, 't = (v - u) / a', 's = (v² - u²) / 2a');
  }
  if (has('s') && has('u') && has('v')) {
    need(u! + v! !== 0, 'u + v is 0, so the time cannot be found');
    return one({ s: s!, u: u!, v: v!, a: s === 0 ? 0 : minus(v! * v!, u! * u!) / (2 * s!), t: (2 * s!) / (u! + v!) }, 't = 2s / (u + v)', 'a = (v² - u²) / 2s');
  }
  // With no acceleration the speed never changes: v = u, one answer, t = s / u.
  if (a === 0 && (has('u') || has('v'))) {
    const speed = (u ?? v)!;
    need(speed !== 0 || s === 0, 'With a = 0 and no speed, the object never moves; it cannot cover that distance');
    const time = speed === 0 ? 0 : s! / speed;
    need(time >= 0, 'With a = 0 the object moves the other way and never reaches that displacement');
    return one({ s: s!, u: speed, v: speed, a: 0, t: time }, has('u') ? 'v = u (a = 0)' : 'u = v (a = 0)', 't = s / u');
  }
  if (has('s') && has('u') && has('a')) {
    const v2 = minus(u! * u!, -2 * a! * s!);
    need(v2 >= 0, 'v² = u² + 2as is negative: the object never covers that distance');
    const roots = v2 === 0 ? [0] : [Math.sqrt(v2), -Math.sqrt(v2)];
    const solutions = roots.map((vv) => ({ s: s!, u: u!, v: vv, a: a!, t: minus(vv, u!) / a! })).filter((r) => r.t >= 0 && Number.isFinite(r.t));
    return { solutions, equations: ['v² = u² + 2as', 't = (v - u) / a'] };
  }
  if (has('s') && has('v') && has('a')) {
    const u2 = minus(v! * v!, 2 * a! * s!);
    need(u2 >= 0, 'u² = v² - 2as is negative: no starting speed fits');
    const roots = u2 === 0 ? [0] : [Math.sqrt(u2), -Math.sqrt(u2)];
    const solutions = roots.map((uu) => ({ s: s!, u: uu, v: v!, a: a!, t: minus(v!, uu) / a! })).filter((r) => r.t >= 0 && Number.isFinite(r.t));
    return { solutions, equations: ['u² = v² - 2as', 't = (v - u) / a'] };
  }
  throw new Error('unreachable');
}

export const suvat: Engine = {
  id: 'phys-suvat',
  params: {
    s: optNum('Displacement s (m).'),
    u: optNum('Initial velocity u (m/s).'),
    v: optNum('Final velocity v (m/s).'),
    a: optNum('Acceleration a (m/s²); -9.81 for something thrown upwards.'),
    t: optNum('Time t (s).'),
  },
  run({ s, u, v, a, t }) {
    const given = Object.entries({ s, u, v, a, t }).filter(([, x]) => x !== undefined);
    need(given.length === 3, `Give exactly three of s, u, v, a and t (${given.length} given)`);
    if (t !== undefined) need(t >= 0, '"t" cannot be negative');
    const { solutions, equations } = solveSuvat({ s, u, v, a, t });
    need(solutions.length > 0, 'No solution has a time of 0 or more');
    for (const r of solutions) for (const x of Object.values(r)) need(Number.isFinite(x), 'These values do not give a finite answer (a division by zero); check them');
    const fmt = (r: Required<Suvat>) => `s = ${clean(r.s)} m, u = ${clean(r.u)} m/s, v = ${clean(r.v)} m/s, a = ${clean(r.a)} m/s², t = ${clean(r.t)} s`;
    const first = solutions[0]!;
    const lines = [...(solutions.length > 1 ? solutions.map((r, i) => `solution ${i + 1}: ${fmt(r)}`) : [fmt(first)]), `equations: ${equations.join('; ')}`];
    return { text: lines.join('\n'), data: { solutions: solutions.map((r) => Object.fromEntries(Object.entries(r).map(([k, x]) => [k, clean(x)]))), equations } };
  },
};

const DISTANCE_M: Record<string, number> = { km: 1000, mi: 1609.344, m: 1, nmi: 1852, ft: 0.3048, yd: 0.9144 };
const SPEED_MS: Record<string, number> = { 'km/h': 1000 / 3600, mph: 1609.344 / 3600, 'm/s': 1, knots: 1852 / 3600, 'ft/s': 0.3048 };

/** "1:30:00", "1:30", "2h 15m", "45 min", "90s" or a plain number of hours, in seconds. */
export function parseDuration(text: string): number {
  const t = text.trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t) * 3600;
  const colon = /^(\d+):(\d{1,2})(?::(\d{1,2}(?:\.\d+)?))?$/.exec(t);
  if (colon) {
    need(Number(colon[2]) < 60 && Number(colon[3] ?? 0) < 60, `"${text}" is not a time: minutes and seconds run 0 to 59`);
    return Number(colon[1]) * 3600 + Number(colon[2]) * 60 + Number(colon[3] ?? 0);
  }
  let total = 0, matched = '';
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*(d|days?|h|hrs?|hours?|m|mins?|minutes?|s|secs?|seconds?)\b/g)) {
    const n = Number(m[1]);
    const unit = m[2]![0];
    total += n * (unit === 'd' ? 86400 : unit === 'h' ? 3600 : unit === 'm' ? 60 : 1);
    matched += m[0];
  }
  need(matched.replace(/\s/g, '').length === t.replace(/\s/g, '').length && matched !== '', `"${text}" is not a time; write 1:30:00, 1:30 (h:mm), 2h 15m, 45 min or a number of hours`);
  return total;
}

/**
 * h:mm:ss. Under ten minutes hundredths of a second are kept when there are any (a 9.58 s sprint
 * is 0:00:09.58, not 0:00:10); longer times are rounded to the second (a marathon is 3:30:59).
 */
export function hms(seconds: number): string {
  finite(seconds);
  const hundredths = seconds < 600 ? Math.round(seconds * 100) : Math.round(seconds) * 100;
  const whole = Math.floor(hundredths / 100), fraction = hundredths % 100;
  const h = Math.floor(whole / 3600), m = Math.floor((whole % 3600) / 60), s = whole % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${fraction ? `.${String(fraction).padStart(2, '0').replace(/0$/, '')}` : ''}`;
}

const pace = (secondsPerUnit: number) => { finite(secondsPerUnit); const m = Math.floor(Math.round(secondsPerUnit) / 60); return `${m}:${String(Math.round(secondsPerUnit) % 60).padStart(2, '0')}`; };

export const speedDistanceTime: Engine = {
  id: 'phys-speed-distance-time',
  formula: [
    {
      title: 'Speed',
      lines: ['v = d ÷ t'],
      where: { v: 'the average speed', d: 'the distance', t: 'the time taken, in hours' },
      assumes: ['The units go together: kilometres and hours give kilometres an hour, miles and hours give miles an hour.', 'Units that do not go together are converted first.'],
      inputs: { d: 'distance', t: 'time' },
      results: { v: 'speed' },
      cases: [{ distance: 120, time: '1.5' }, { distance: 26.2, time: '4.25', distanceUnit: 'mi', speedUnit: 'mph' }],
      covers: (args) => args.speed === undefined && ['km km/h', 'mi mph', 'nmi knots'].includes(`${args.distanceUnit} ${args.speedUnit}`),
    },
    {
      title: 'Distance',
      lines: ['d = v × t'],
      where: { d: 'the distance', v: 'the average speed', t: 'the time taken, in hours' },
      inputs: { v: 'speed', t: 'time' },
      results: { d: 'distance' },
      cases: [{ speed: 80, time: '1.5' }, { speed: 55, time: '3.2', distanceUnit: 'mi', speedUnit: 'mph' }],
      covers: (args) => args.distance === undefined && ['km km/h', 'mi mph', 'nmi knots'].includes(`${args.distanceUnit} ${args.speedUnit}`),
    },
    {
      title: 'Time',
      lines: ['t = d ÷ v'],
      where: { t: 'the time taken, in hours', d: 'the distance', v: 'the average speed' },
      inputs: { d: 'distance', v: 'speed' },
      results: { t: 'time' },
      cases: [{ distance: 120, speed: 80 }, { distance: 310, speed: 62, distanceUnit: 'mi', speedUnit: 'mph' }],
      covers: (args) => args.time === '' && ['km km/h', 'mi mph', 'nmi knots'].includes(`${args.distanceUnit} ${args.speedUnit}`),
    },
  ],
  params: {
    distance: optNum('Distance travelled.'),
    distanceUnit: { type: 'enum', values: Object.keys(DISTANCE_M), default: 'km', description: 'Unit of the distance.' },
    time: { type: 'string', default: '', description: 'Time taken: 1:30:00 (h:mm:ss), 1:30 (h:mm), 2h 15m, 45 min, or a number of hours.' },
    speed: optNum('Average speed.'),
    speedUnit: { type: 'enum', values: Object.keys(SPEED_MS), default: 'km/h', description: 'Unit of the speed.' },
  },
  run({ distance, distanceUnit, time, speed, speedUnit }) {
    const seconds = time.trim() === '' ? undefined : parseDuration(time);
    const missing = missingOne({ distance, time: seconds, speed });
    let d = (distance ?? 0) * DISTANCE_M[distanceUnit]!, t = seconds ?? 0, v = (speed ?? 0) * SPEED_MS[speedUnit]!;
    if (missing === 'distance') d = v * t;
    if (missing === 'time') t = d / v;
    if (missing === 'speed') v = d / t;
    need(d > 0 && t > 0 && v > 0, 'Distance, time and speed must be greater than 0');
    const answer = { distance: `${clean(d / DISTANCE_M[distanceUnit]!)} ${distanceUnit}`, time: `${hms(t)} (${clean(t / 3600)} h)`, speed: `${clean(v / SPEED_MS[speedUnit]!)} ${speedUnit}` };
    return out({
      [missing]: answer[missing as keyof typeof answer],
      ...answer,
      speeds: `${clean(v / SPEED_MS['km/h']!)} km/h, ${clean(v / SPEED_MS.mph!)} mph, ${clean(v)} m/s, ${clean(v / SPEED_MS.knots!)} knots`,
      distances: `${clean(d / 1000)} km, ${clean(d / 1609.344)} mi`,
      pace: `${pace(t / (d / 1000))} per km, ${pace(t / (d / 1609.344))} per mile`,
    });
  },
};

export const projectileMotion: Engine = {
  id: 'phys-projectile',
  params: {
    speed: num('Launch speed in m/s.'),
    angle: num('Launch angle above the horizontal, in degrees.'),
    height: num('Launch height above the landing ground, in metres.', 0),
    gravity: num('Gravitational acceleration in m/s² (9.80665 standard; 1.62 on the Moon).', 9.80665),
  },
  run({ speed, angle, height, gravity: g }) {
    need(speed > 0, '"speed" must be greater than 0');
    need(angle >= -90 && angle <= 90, '"angle" must be from -90 to 90 degrees');
    need(g > 0, '"gravity" must be greater than 0');
    const rad = (angle * Math.PI) / 180;
    const vx = Math.abs(angle) === 90 ? 0 : speed * Math.cos(rad), vy = speed * Math.sin(rad);
    const disc = vy * vy + 2 * g * height;
    need(disc >= 0, 'The projectile never reaches the ground level from this height');
    const flight = (vy + Math.sqrt(disc)) / g;
    need(flight > 0, 'The projectile starts at or below the ground and goes down; there is no flight');
    const apexTime = Math.max(0, vy / g);
    const maxHeight = height + (vy > 0 ? (vy * vy) / (2 * g) : 0);
    const impactVy = vy - g * flight;
    return out({
      range: `${clean(vx * flight)} m`,
      timeOfFlight: `${clean(flight)} s`,
      maxHeight: `${clean(maxHeight)} m`,
      timeToMaxHeight: `${clean(apexTime)} s`,
      impactSpeed: `${clean(Math.hypot(vx, impactVy))} m/s`,
      impactAngle: `${clean((Math.atan2(-impactVy, vx) * 180) / Math.PI)}° below the horizontal`,
      components: `vx ${clean(vx)} m/s, vy ${clean(vy)} m/s`,
      note: 'No air resistance; real objects fall short of this.',
    });
  },
};
