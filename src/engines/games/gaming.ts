// Numbers for video games: block circles and spheres, Nether portal coordinates,
// mouse sensitivity between games, frame rates and frame times, and drop chances.
import { ToolError, type Engine } from '../../registry.ts';
import { clean, need, num, out, roundTo } from '../calc/util.ts';

// ---------------------------------------------------------------- block circles and spheres

function circleGrid(diameter: number, filled: boolean, radiusAt?: number): boolean[][] {
  const r = radiusAt ?? diameter / 2;
  const c = diameter / 2;
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < diameter && y < diameter && (x + 0.5 - c) ** 2 + (y + 0.5 - c) ** 2 <= r * r;
  return Array.from({ length: diameter }, (_, y) => Array.from({ length: diameter }, (_, x) => {
    if (!inside(x, y)) return false;
    if (filled) return true;
    return !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
  }));
}

const gridText = (g: boolean[][]) => g.map((row) => row.map((b) => (b ? '#' : '.')).join('')).join('\n');
const blocks = (g: boolean[][]) => g.reduce((s, row) => s + row.filter(Boolean).length, 0);

function gridSvg(layers: boolean[][][], cell: number): string {
  const n = layers[0]!.length;
  const gap = cell * 2;
  const cols = Math.min(layers.length, Math.max(1, Math.floor(1200 / (n * cell + gap))));
  const rows = Math.ceil(layers.length / cols);
  const w = cols * (n * cell + gap), h = rows * (n * cell + gap);
  const parts: string[] = [];
  layers.forEach((g, i) => {
    const ox = (i % cols) * (n * cell + gap) + cell, oy = Math.floor(i / cols) * (n * cell + gap) + cell;
    g.forEach((row, y) => row.forEach((b, x) => { if (b) parts.push(`<rect x="${ox + x * cell}" y="${oy + y * cell}" width="${cell}" height="${cell}"/>`); }));
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><title>Block layout</title><rect width="100%" height="100%" fill="#fff"/><g fill="#3a6" stroke="#fff" stroke-width="0.5">${parts.join('')}</g></svg>`;
}

export const blockCircle: Engine = {
  id: 'block-circle',
  params: {
    diameter: num('Width of the circle or sphere in blocks.', 15),
    shape: { type: 'enum', values: ['circle', 'sphere'], default: 'circle', description: 'circle: one layer; sphere: one layer per block of height, bottom to top.' },
    filled: { type: 'boolean', default: false, description: 'Fill it in, rather than an outline or hollow shell.' },
  },
  run({ diameter, shape, filled }) {
    need(Number.isInteger(diameter) && diameter >= 1, '"diameter" must be a whole number of blocks');
    if (shape === 'circle') {
      need(diameter <= 128, 'Circles go up to 128 blocks across');
      const g = circleGrid(diameter, filled);
      const text = `${gridText(g)}\n\n${blocks(g)} blocks, ${diameter} across (# is a block)`;
      return { text, data: { blocks: blocks(g), rows: g.map((row) => row.map((b) => (b ? '#' : '.')).join('')), svg: gridSvg([g], Math.max(4, Math.min(16, Math.floor(640 / diameter)))) } };
    }
    need(diameter <= 64, 'Spheres go up to 64 blocks across');
    const r = diameter / 2;
    const solid = Array.from({ length: diameter }, (_, z) => {
      const dz = z + 0.5 - r;
      return dz * dz <= r * r ? circleGrid(diameter, true, Math.sqrt(r * r - dz * dz)) : circleGrid(diameter, true, 0);
    });
    const at = (x: number, y: number, z: number) => z >= 0 && z < diameter && y >= 0 && y < diameter && x >= 0 && x < diameter && solid[z]![y]![x]!;
    const layers = filled ? solid : solid.map((g, z) => g.map((row, y) => row.map((b, x) => b && (!at(x - 1, y, z) || !at(x + 1, y, z) || !at(x, y - 1, z) || !at(x, y + 1, z) || !at(x, y, z - 1) || !at(x, y, z + 1)))));
    const total = layers.reduce((s, g) => s + blocks(g), 0);
    const text = layers.map((g, z) => `layer ${z + 1} (${blocks(g)} blocks)\n${gridText(g)}`).join('\n\n') + `\n\n${total} blocks in ${diameter} layers`;
    return { text, data: { blocks: total, layers: layers.map((g) => blocks(g)), svg: gridSvg(layers, Math.max(3, Math.min(10, Math.floor(240 / diameter)))) } };
  },
};

// ---------------------------------------------------------------- Nether coordinates

export const netherCoordinates: Engine = {
  id: 'nether-coordinates',
  formula: [
    {
      title: 'From the Overworld to the Nether',
      when: { from: 'overworld' },
      lines: ['xₙ = floor(x ÷ 8)', 'zₙ = floor(z ÷ 8)', 'yₙ = floor(y)'],
      where: {
        xₙ: 'the X coordinate in the Nether', zₙ: 'the Z coordinate in the Nether', yₙ: 'the height in the Nether',
        x: 'the X coordinate in the Overworld', z: 'the Z coordinate in the Overworld', y: 'the height in the Overworld',
      },
      assumes: ['One block in the Nether is eight in the Overworld, across but not up: the height stays the same.', 'A coordinate is rounded down to the block it falls in, so an X of −3 becomes −1.'],
      inputs: { x: 'x', z: 'z', y: 'y' },
      results: { xₙ: 'converted.x', zₙ: 'converted.z', yₙ: 'converted.y' },
      cases: [{ x: 800, y: 70, z: -240 }, { x: 1003, y: 64, z: 17 }, { x: -3, y: 12.5, z: -17 }, { x: 0, y: 100, z: 7 }],
    },
    {
      title: 'From the Nether to the Overworld',
      when: { from: 'nether' },
      lines: ['x = xₙ × 8', 'z = zₙ × 8', 'y = floor(yₙ)'],
      where: {
        x: 'the X coordinate in the Overworld', z: 'the Z coordinate in the Overworld', y: 'the height in the Overworld',
        xₙ: 'the X coordinate in the Nether', zₙ: 'the Z coordinate in the Nether', yₙ: 'the height in the Nether',
      },
      assumes: ['One block in the Nether is eight in the Overworld, across but not up: the height stays the same.'],
      inputs: { xₙ: 'x', zₙ: 'z', yₙ: 'y' },
      results: { x: 'converted.x', z: 'converted.z', y: 'converted.y' },
      cases: [{ x: 100, y: 70, z: -30, from: 'nether' }, { x: -12.5, y: 64, z: 3, from: 'nether' }, { x: 0, y: 33.7, z: 125, from: 'nether' }, { x: 7, y: 40, z: -1, from: 'nether' }],
    },
  ],
  params: {
    x: num('X coordinate.'), y: num('Y coordinate (height; it stays the same).', 64), z: num('Z coordinate.'),
    from: { type: 'enum', values: ['overworld', 'nether'], default: 'overworld', description: 'The dimension the coordinates are in.' },
  },
  run({ x, y, z, from }) {
    const toNether = from === 'overworld';
    const f = (v: number) => (toNether ? Math.floor(v / 8) : v * 8);
    const base = out({
      [toNether ? 'nether' : 'overworld']: `${f(x)}, ${Math.floor(y)}, ${f(z)}`,
      [toNether ? 'overworld' : 'nether']: `${clean(x)}, ${clean(y)}, ${clean(z)}`,
      note: toNether ? 'One block in the Nether is eight in the Overworld: build the linked portal at these coordinates.' : 'Each Nether block is eight Overworld blocks: build the linked portal near these coordinates.',
    });
    // The converted coordinates as numbers, beside the text that writes them as "x, y, z".
    return { ...base, data: { ...(base.data as object), converted: { x: f(x), y: Math.floor(y), z: f(z) } } };
  },
};

// ---------------------------------------------------------------- mouse sensitivity

// Degrees the view turns per mouse count at a sensitivity of 1, as each game's engine uses.
const YAW: Record<string, number> = { 'cs2': 0.022, 'valorant': 0.07, 'apex-legends': 0.022, 'overwatch-2': 0.0066, 'tf2': 0.022, 'quake': 0.022 };

const GAME_NAME: Record<string, string> = { 'cs2': 'CS2', 'valorant': 'Valorant', 'apex-legends': 'Apex Legends', 'overwatch-2': 'Overwatch 2', 'tf2': 'Team Fortress 2', 'quake': 'Quake' };

export const sensitivityConverter: Engine = {
  id: 'mouse-sensitivity',
  formula: {
    title: 'From CS2 to Valorant',
    when: { from: 'cs2', to: 'valorant' },
    lines: [`new = s × ${YAW.cs2} × dpi ÷ (${YAW.valorant} × D)`, `cm = 360 ÷ (s × ${YAW.cs2} × dpi) × 2.54`, 'eDPI = s × dpi'],
    where: {
      new: 'the sensitivity to set in Valorant', cm: 'the centimetres the mouse moves for a full turn', eDPI: 'the sensitivity times the DPI in CS2',
      s: 'the sensitivity in CS2', dpi: 'the DPI of the mouse', D: 'the DPI to use in Valorant, which is the same DPI unless you give another',
    },
    assumes: [
      `For one count of the mouse at a sensitivity of 1, the view turns, in degrees: ${Object.entries(YAW).map(([game, yaw]) => `${GAME_NAME[game]} ${yaw}`).join(', ')}.`,
      `Another pair of games puts its own two angles in place of ${YAW.cs2} and ${YAW.valorant}.`,
      'An inch is 2.54 cm, and the sensitivity is rounded to four decimal places.',
    ],
    inputs: { s: 'sensitivity', dpi: 'dpi', D: 'newDpi' },
    results: { new: 'sensitivity', cm: 'cmPer360', eDPI: 'cs2 eDPI' },
    within: { new: 0.00005, cm: 0.005, eDPI: 0.05 },
    cases: [{ sensitivity: 2, dpi: 800, newDpi: 1600 }, { sensitivity: 0.85, dpi: 1600, newDpi: 800 }, { sensitivity: 1.4, dpi: 400, newDpi: 1200 }],
    // With no new DPI given the tool keeps the old one, and the 0 that says so is not a DPI to divide by.
    covers: (args) => args.newDpi > 0,
  },
  params: {
    sensitivity: num('In-game sensitivity in the game you come from.'),
    from: { type: 'enum', values: Object.keys(YAW), default: 'cs2', description: 'The game the sensitivity is from.', valueLabels: GAME_NAME },
    to: { type: 'enum', values: Object.keys(YAW), default: 'valorant', description: 'The game to convert to.', valueLabels: GAME_NAME },
    dpi: num('Mouse DPI (counts per inch).', 800),
    newDpi: num('DPI you will use in the new game; 0 keeps the same.', 0),
  },
  run({ sensitivity, from, to, dpi, newDpi }) {
    need(sensitivity > 0 && dpi > 0 && newDpi >= 0, 'Sensitivity and DPI must be greater than 0');
    const targetDpi = newDpi || dpi;
    const degPerInch = sensitivity * YAW[from]! * dpi;
    const target = degPerInch / (YAW[to]! * targetDpi);
    const inches = 360 / degPerInch;
    return out({
      sensitivity: roundTo(target, 4),
      [`${to} eDPI`]: roundTo(target * targetDpi, 1),
      [`${from} eDPI`]: roundTo(sensitivity * dpi, 1),
      cmPer360: roundTo(inches * 2.54, 2), inchesPer360: roundTo(inches, 2),
      note: 'Matches the turn for the same mouse movement (hipfire); scoped and aim-down-sights settings differ by game.',
    });
  },
};

// ---------------------------------------------------------------- frame rate

export const fpsFrameTime: Engine = {
  id: 'fps-frame-time',
  formula: [
    {
      title: 'From frames per second',
      when: { unit: 'fps' },
      lines: ['ms = 1000 ÷ fps', 'minute = fps × 60'],
      where: { ms: 'the time one frame is shown, in milliseconds', minute: 'the frames in a minute', fps: 'the frames per second' },
      assumes: ['The frame time is rounded to three decimal places.'],
      inputs: { fps: 'value' },
      results: { ms: 'frameTime', minute: 'framesPerMinute' },
      within: { ms: 0.0005, minute: 0.05 },
      cases: [{ value: 144 }, { value: 60 }, { value: 23.976 }],
    },
    {
      title: 'From a frame time',
      when: { unit: 'ms' },
      lines: ['fps = 1000 ÷ ms', 'minute = fps × 60'],
      where: { fps: 'the frames per second', minute: 'the frames in a minute', ms: 'the time one frame is shown, in milliseconds' },
      assumes: ['The frames per second are rounded to three decimal places.'],
      inputs: { ms: 'value' },
      results: { fps: 'fps', minute: 'framesPerMinute' },
      within: { fps: 0.0005, minute: 0.05 },
      cases: [{ value: 20, unit: 'ms' }, { value: 6.94, unit: 'ms' }, { value: 33.3, unit: 'ms' }],
    },
  ],
  params: {
    value: num('Frames per second, or a frame time in milliseconds.'),
    unit: { type: 'enum', values: ['fps', 'ms'], default: 'fps', description: 'Whether the value is in frames per second (or Hz) or milliseconds per frame.' },
  },
  run({ value, unit }) {
    need(value > 0, '"value" must be greater than 0');
    const fps = unit === 'fps' ? value : 1000 / value;
    const ms = 1000 / fps;
    return out({
      fps: roundTo(fps, 3), frameTime: `${roundTo(ms, 3)} ms`,
      framesPerMinute: roundTo(fps * 60, 1),
      common: [30, 60, 120, 144, 165, 240, 360].map((f) => `${f} fps = ${roundTo(1000 / f, 3)} ms`).join(', '),
    });
  },
};

// ---------------------------------------------------------------- drop chances

function parseChance(text: string): number {
  const t = String(text).trim();
  const frac = /^(\d+(?:\.\d+)?)\s*(?:\/|in)\s*(\d+(?:\.\d+)?)$/i.exec(t);
  const pct = /^(\d+(?:\.\d+)?)\s*%$/.exec(t);
  const p = frac ? Number(frac[1]) / Number(frac[2]) : pct ? Number(pct[1]) / 100 : /^(0?\.\d+|1|0|1\.0+)$/.test(t) ? Number(t) : NaN;
  if (!(p > 0 && p <= 1)) throw new ToolError(`"${text}" is not a chance; write 1/512, 1 in 100, 2.5% or 0.025`);
  return p;
}

const pct = (x: number) => `${roundTo(x * 100, 4)}%`;

export const dropChance: Engine = {
  id: 'drop-chance',
  formula: [
    {
      title: 'Chance of at least one drop',
      lines: ['P = (1 − (1 − p)^n) × 100', 'none = (1 − p)^n × 100'],
      where: { P: 'the chance of one drop or more, in percent', none: 'the chance of no drop at all, in percent', p: 'the chance of the drop on each try, from 0 to 1', n: 'the number of tries' },
      assumes: [
        'Every try is independent and has the same chance.',
        'A chance written 1/512 or 2.5% is turned into a number from 0 to 1 first.',
        'For two drops or more, the chances of every smaller number of drops are added up and taken from 100%.',
        'The chances are rounded to four decimal places.',
      ],
      inputs: { p: 'chance', n: 'tries' },
      results: { P: 'chanceOfAtLeast1', none: 'chanceOfNone' },
      within: 0.00005,
      cases: [{ chance: '0.025', tries: 100 }, { chance: '0.004', tries: 512 }, { chance: '0.15', tries: 30 }],
      // A chance written as a fraction or a percentage is not one number for the test to read.
      covers: (args) => /^0?\.\d+$/.test(String(args.chance).trim()) && args.drops === 1,
    },
    {
      title: 'Drops to expect',
      lines: ['expected = p × n', 'average = 1 ÷ p'],
      where: { expected: 'the drops to expect from all the tries', average: 'the tries one drop takes on average', p: 'the chance of the drop on each try, from 0 to 1', n: 'the number of tries' },
      assumes: ['Every try is independent and has the same chance.', 'A chance written 1/512 or 2.5% is turned into a number from 0 to 1 first.'],
      inputs: { p: 'chance', n: 'tries' },
      results: { expected: 'expectedDrops', average: 'averageTriesPerDrop' },
      within: { expected: 0.00005, average: 0.005 },
      cases: [{ chance: '0.025', tries: 100 }, { chance: '0.004', tries: 512 }, { chance: '0.15', tries: 30 }],
      // A chance written as a fraction or a percentage is not one number for the test to read.
      covers: (args) => /^0?\.\d+$/.test(String(args.chance).trim()),
    },
  ],
  params: {
    chance: { type: 'string', required: true, description: 'Chance of the drop on each try: 1/512, 1 in 100, 2.5% or 0.025.' },
    tries: num('Number of tries (kills, pulls, rolls).', 100),
    drops: num('How many drops you want at least.', 1),
  },
  run({ chance, tries, drops }) {
    const p = parseChance(chance);
    need(Number.isInteger(tries) && tries >= 1 && tries <= 1e7, '"tries" must be a whole number from 1 to 10 000 000');
    need(Number.isInteger(drops) && drops >= 1 && drops <= tries, '"drops" must be a whole number from 1 to the number of tries');
    // P(at least k) = 1 - P(fewer than k), summing the binomial terms in log space.
    // ln C(tries, k) is carried from one k to the next (times (tries - k + 1) / k), so the sum costs
    // one step per term rather than recomputing ln(n!) each time.
    let below = 0;
    if (drops > 1) {
      if (p < 1) {
        const lp = Math.log(p), lq = Math.log1p(-p);
        let logChoose = 0;
        for (let k = 0; k < drops; k++) {
          if (k > 0) logChoose += Math.log(tries - k + 1) - Math.log(k);
          below += Math.exp(logChoose + k * lp + (tries - k) * lq);
        }
      }
    } else below = p === 1 ? 0 : Math.exp(tries * Math.log1p(-p));
    const atLeast = Math.min(1, Math.max(0, 1 - below));
    const triesFor = (q: number) => (p === 1 ? 1 : Math.ceil(Math.log1p(-q) / Math.log1p(-p)));
    return out({
      [`chanceOfAtLeast${drops}`]: pct(atLeast),
      chanceOfNone: pct(p === 1 ? 0 : Math.exp(tries * Math.log1p(-p))),
      expectedDrops: roundTo(p * tries, 4),
      averageTriesPerDrop: roundTo(1 / p, 2),
      triesForAFirstDrop: `${triesFor(0.5)} for a 50% chance, ${triesFor(0.9)} for 90%, ${triesFor(0.99)} for 99%`,
      note: drops === 1 ? 'Each try is independent: past bad luck does not raise the next chance (unless the game has a pity system).' : undefined,
    });
  },
};
