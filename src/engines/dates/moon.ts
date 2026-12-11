// Moon phases from Jean Meeus, "Astronomical Algorithms" (2nd ed.): the times of
// new moon, first quarter, full moon and last quarter from chapter 49 with all
// its periodic and planetary terms (good to well under a minute), converted from
// Terrestrial Time to UT with the Espenak and Meeus polynomials for delta T; the
// lit fraction from the phase angle of chapter 48.
import { ToolError, type Engine } from '../../registry.ts';
import { formatDate, instantFromWall, wallInZone, type CalendarDate } from '../convert/time-core.ts';
import { julianDay } from './sun.ts';
import { clockIn, offsetLabel, readDay, resolveZone } from './common.ts';

const RAD = Math.PI / 180;
const sin = (deg: number) => Math.sin(deg * RAD);
const cos = (deg: number) => Math.cos(deg * RAD);
const DAY = 86_400_000;

export const PHASES = ['New moon', 'First quarter', 'Full moon', 'Last quarter'] as const;
export type Phase = (typeof PHASES)[number];

/** Delta T = TT - UT in seconds (Espenak and Meeus, 2006), for a decimal year. */
export function deltaT(year: number): number {
  if (year >= 2005 && year < 2050) { const t = year - 2000; return 62.92 + 0.32217 * t + 0.005589 * t * t; }
  if (year >= 1986 && year < 2005) { const t = year - 2000; return 63.86 + 0.3345 * t - 0.060374 * t ** 2 + 0.0017275 * t ** 3 + 0.000651814 * t ** 4 + 0.00002373599 * t ** 5; }
  if (year >= 1961 && year < 1986) { const t = year - 1975; return 45.45 + 1.067 * t - t ** 2 / 260 - t ** 3 / 718; }
  if (year >= 1941 && year < 1961) { const t = year - 1950; return 29.07 + 0.407 * t - t ** 2 / 233 + t ** 3 / 2547; }
  if (year >= 1920 && year < 1941) { const t = year - 1920; return 21.2 + 0.84493 * t - 0.0761 * t ** 2 + 0.0020936 * t ** 3; }
  if (year >= 1900 && year < 1920) { const t = year - 1900; return -2.79 + 1.494119 * t - 0.0598939 * t ** 2 + 0.0061966 * t ** 3 - 0.000197 * t ** 4; }
  const u = (year - 1820) / 100;
  if (year >= 2050 && year < 2150) return -20 + 32 * u * u - 0.5628 * (2150 - year);
  return -20 + 32 * u * u;
}

// Terms shared by new and full moon after the first fifteen (Meeus table 49.A).
const SHARED_TAIL = (Mp: number, M: number, F: number) =>
  -0.00007 * sin(Mp + 2 * M) + 0.00004 * sin(2 * Mp - 2 * F) + 0.00004 * sin(3 * M) + 0.00003 * sin(Mp + M - 2 * F)
  + 0.00003 * sin(2 * Mp + 2 * F) - 0.00003 * sin(Mp + M + 2 * F) + 0.00003 * sin(Mp - M + 2 * F) - 0.00002 * sin(Mp - M - 2 * F)
  - 0.00002 * sin(3 * Mp + M) + 0.00002 * sin(4 * Mp);

/**
 * Julian Ephemeris Day of the phase with lunation number `k`: whole numbers are
 * new moons (k = 0 is 6 January 2000), +0.25 first quarter, +0.5 full, +0.75 last quarter.
 */
export function phaseJDE(k: number): number {
  const T = k / 1236.85;
  let jde = 2451550.09766 + 29.530588861 * k + 0.00015437 * T ** 2 - 0.00000015 * T ** 3 + 0.00000000073 * T ** 4;
  const E = 1 - 0.002516 * T - 0.0000074 * T * T;
  const M = 2.5534 + 29.1053567 * k - 0.0000014 * T ** 2 - 0.00000011 * T ** 3;
  const Mp = 201.5643 + 385.81693528 * k + 0.0107582 * T ** 2 + 0.00001238 * T ** 3 - 0.000000058 * T ** 4;
  const F = 160.7108 + 390.67050284 * k - 0.0016118 * T ** 2 - 0.00000227 * T ** 3 + 0.000000011 * T ** 4;
  const O = 124.7746 - 1.56375588 * k + 0.0020672 * T ** 2 + 0.00000215 * T ** 3;
  const kind = Math.round((k - Math.floor(k)) * 4) % 4;
  if (kind === 0 || kind === 2) {
    const full = kind === 2;
    jde += (full ? -0.40614 : -0.4072) * sin(Mp) + (full ? 0.17302 : 0.17241) * E * sin(M) + (full ? 0.01614 : 0.01608) * sin(2 * Mp)
      + (full ? 0.01043 : 0.01039) * sin(2 * F) + (full ? 0.00734 : 0.00739) * E * sin(Mp - M) + (full ? -0.00515 : -0.00514) * E * sin(Mp + M)
      + (full ? 0.00209 : 0.00208) * E * E * sin(2 * M) - 0.00111 * sin(Mp - 2 * F) - 0.00057 * sin(Mp + 2 * F) + 0.00056 * E * sin(2 * Mp + M)
      - 0.00042 * sin(3 * Mp) + 0.00042 * E * sin(M + 2 * F) + 0.00038 * E * sin(M - 2 * F) - 0.00024 * E * sin(2 * Mp - M) - 0.00017 * sin(O)
      + SHARED_TAIL(Mp, M, F);
  } else {
    jde += -0.62801 * sin(Mp) + 0.17172 * E * sin(M) - 0.01183 * E * sin(Mp + M) + 0.00862 * sin(2 * Mp) + 0.00804 * sin(2 * F)
      + 0.00454 * E * sin(Mp - M) + 0.00204 * E * E * sin(2 * M) - 0.0018 * sin(Mp - 2 * F) - 0.0007 * sin(Mp + 2 * F) - 0.0004 * sin(3 * Mp)
      - 0.00034 * E * sin(2 * Mp - M) + 0.00032 * E * sin(M + 2 * F) + 0.00032 * E * sin(M - 2 * F) - 0.00028 * E * E * sin(Mp + 2 * M)
      + 0.00027 * E * sin(2 * Mp + M) - 0.00017 * sin(O) - 0.00005 * sin(Mp - M - 2 * F) + 0.00004 * sin(2 * Mp + 2 * F)
      - 0.00004 * sin(Mp + M + 2 * F) + 0.00004 * sin(Mp - 2 * M) + 0.00003 * sin(Mp + M - 2 * F) + 0.00003 * sin(3 * M)
      + 0.00002 * sin(2 * Mp - 2 * F) + 0.00002 * sin(Mp - M + 2 * F) - 0.00002 * sin(3 * Mp + M);
    const W = 0.00306 - 0.00038 * E * cos(M) + 0.00026 * cos(Mp) - 0.00002 * cos(Mp - M) + 0.00002 * cos(Mp + M) + 0.00002 * cos(2 * F);
    jde += kind === 1 ? W : -W;
  }
  const A = [
    [299.77 + 0.107408 * k - 0.009173 * T * T, 0.000325], [251.88 + 0.016321 * k, 0.000165], [251.83 + 26.651886 * k, 0.000164],
    [349.42 + 36.412478 * k, 0.000126], [84.66 + 18.206239 * k, 0.00011], [141.74 + 53.303771 * k, 0.000062], [207.14 + 2.453732 * k, 0.00006],
    [154.84 + 7.30686 * k, 0.000056], [34.52 + 27.261239 * k, 0.000047], [207.19 + 0.121824 * k, 0.000042], [291.34 + 1.844379 * k, 0.00004],
    [161.72 + 24.198154 * k, 0.000037], [239.56 + 25.513099 * k, 0.000035], [331.55 + 3.592518 * k, 0.000023],
  ] as const;
  for (const [angle, amplitude] of A) jde += amplitude * sin(angle);
  return jde;
}

/** Unix milliseconds (UT) of the phase with lunation number k. */
export function phaseMs(k: number): number {
  const jde = phaseJDE(k);
  const year = 2000 + (jde - 2451545) / 365.25;
  return (jde - 2440587.5) * DAY - deltaT(year) * 1000;
}

/** The lunation number of the last new moon at or before an instant. */
export function newMoonBefore(ms: number): number {
  let k = Math.floor((julianDay(ms) - 2451550.09766) / 29.530588861);
  while (phaseMs(k + 1) <= ms) k++;
  while (phaseMs(k) > ms) k--;
  return k;
}

/** The fraction of the Moon's disc that is lit (0 to 1) and whether it is waxing, at an instant. */
export function illumination(ms: number): { fraction: number; waxing: boolean; phaseAngle: number } {
  const T = (julianDay(ms) - 2451545) / 36525;
  const D = 297.8501921 + 445267.1114034 * T - 0.0018819 * T * T;
  const M = 357.5291092 + 35999.0502909 * T - 0.0001536 * T * T;
  const Mp = 134.9633964 + 477198.8675055 * T + 0.0087414 * T * T;
  const i = 180 - D - 6.289 * sin(Mp) + 2.1 * sin(M) - 1.274 * sin(2 * D - Mp) - 0.658 * sin(2 * D) - 0.214 * sin(2 * Mp) - 0.11 * sin(D);
  const phaseAngle = ((i % 360) + 360) % 360;
  return { fraction: (1 + cos(phaseAngle)) / 2, waxing: phaseAngle < 180, phaseAngle };
}

export interface PhaseEvent { phase: Phase; ms: number }

/** Principal phases from the first one at or after `fromMs`, `count` of them. */
export function phasesFrom(fromMs: number, count: number): PhaseEvent[] {
  const k = newMoonBefore(fromMs);
  const events: PhaseEvent[] = [];
  for (let quarter = 0; events.length < count; quarter++) {
    const ms = phaseMs(k + quarter / 4);
    if (ms >= fromMs) events.push({ phase: PHASES[quarter % 4]!, ms });
  }
  return events;
}

const sameDay = (ms: number, zone: string, date: CalendarDate) => {
  const { wall } = wallInZone(ms, zone);
  return wall.year === date.year && wall.month === date.month && wall.day === date.day;
};

export const moonPhase: Engine = {
  id: 'moon-phase',
  params: {
    date: { type: 'string', description: 'The date, YYYY-MM-DD, or "today" in the time zone used. The phase is given for noon that day.', default: 'today' },
    timeZone: { type: 'string', description: '"local" (this device), UTC, or an IANA zone such as Europe/London; phase times are shown in it.', default: 'local' },
    list: { type: 'enum', values: ['next', 'full-moons', 'new-moons', 'all'], description: 'Which phases to list: the next 8 principal phases, or every full moon, new moon or principal phase in the date\'s year.', default: 'next' },
  },
  run({ date: dateText, timeZone, list }) {
    const zone = resolveZone(timeZone);
    const date = readDay(dateText, 'date', zone);
    if (date.year < 1900 || date.year > 2100) throw new ToolError('date must be between the years 1900 and 2100');
    const noon = instantFromWall({ ...date, hour: 12, minute: 0, second: 0, ms: 0 }, zone).ms;
    const k = newMoonBefore(noon);
    const age = (noon - phaseMs(k)) / DAY;
    const { fraction, waxing } = illumination(noon);
    // A principal phase that falls on this local date names the day; otherwise the quarter of the cycle does.
    const startOfDay = instantFromWall({ ...date, hour: 0, minute: 0, second: 0, ms: 0 }, zone).ms;
    const today = phasesFrom(startOfDay - DAY, 6).find((event) => sameDay(event.ms, zone, date));
    const name = today?.phase ?? (fraction < 0.5 ? (waxing ? 'Waxing crescent' : 'Waning crescent') : (waxing ? 'Waxing gibbous' : 'Waning gibbous'));
    const when = (ms: number) => `${formatDate(wallInZone(Math.round(ms / 60_000) * 60_000, zone).wall)} ${clockIn(ms, zone)}`;

    let events: PhaseEvent[];
    if (list === 'next') events = phasesFrom(startOfDay, 8);
    else {
      const yearStart = instantFromWall({ year: date.year, month: 1, day: 1, hour: 0, minute: 0, second: 0, ms: 0 }, zone).ms;
      const yearEnd = instantFromWall({ year: date.year + 1, month: 1, day: 1, hour: 0, minute: 0, second: 0, ms: 0 }, zone).ms;
      events = phasesFrom(yearStart, 60).filter((event) => event.ms < yearEnd);
      if (list === 'full-moons') events = events.filter((event) => event.phase === 'Full moon');
      if (list === 'new-moons') events = events.filter((event) => event.phase === 'New moon');
    }
    const next = (phase: Phase) => phasesFrom(noon, 4).find((event) => event.phase === phase)!;
    const data = {
      date: formatDate(date), timeZone: zone, utcOffset: offsetLabel(noon, zone),
      phase: name,
      illuminationPercent: Math.round(fraction * 1000) / 10,
      ageDays: Math.round(age * 10) / 10,
      waxing,
      nextNewMoon: when(next('New moon').ms),
      nextFullMoon: when(next('Full moon').ms),
      phases: events.map((event) => ({ phase: event.phase, time: when(event.ms) })),
    };
    const heading = list === 'next' ? 'next phases' : `${list === 'all' ? 'phases' : list.replace('-', ' ')} in ${date.year}`;
    const text = [
      `${data.phase} on ${data.date} (at noon, ${zone}, ${data.utcOffset})`,
      `lit: ${data.illuminationPercent}%, ${waxing ? 'waxing' : 'waning'}`,
      `age: ${data.ageDays} days since the new moon`,
      `${heading}:`,
      ...data.phases.map((event) => `${event.time}  ${event.phase}`),
    ].join('\n');
    return { text, data };
  },
};
