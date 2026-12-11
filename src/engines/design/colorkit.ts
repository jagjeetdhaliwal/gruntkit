import { ToolError, type Engine } from '../../registry.ts';
import { relativeLuminance } from './color.ts';
import { NAMED_COLORS, namedColor } from './named.ts';
import { inRange, parseColor, round, splitList, toHex, type Rgba } from './util.ts';

// Colour names, mixing, 50-950 scales and accessible pairs. Perceptual work is done in
// OKLab (Björn Ottosson, 2020), whose matrices are given below.

/** A hex, rgb(), hsl() or CSS named colour, as an opaque colour. */
export function readColor(text: string, label: string): Rgba {
  const named = namedColor(String(text));
  if (named) return { r: named.r, g: named.g, b: named.b, a: 1 };
  const color = parseColor(String(text), label);
  return color;
}

const toLinear = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const fromLinear = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

export interface Lab { L: number; a: number; b: number }

export function toOklab(c: { r: number; g: number; b: number }): Lab {
  const [r, g, b] = [toLinear(c.r), toLinear(c.g), toLinear(c.b)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  };
}

/** OKLab to sRGB channels 0-255, unclamped (values outside 0-255 are out of gamut). */
export function fromOklab({ L, a, b }: Lab): { r: number; g: number; b: number } {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return {
    r: fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s),
  };
}

const inGamut = (c: { r: number; g: number; b: number }) => [c.r, c.g, c.b].every((v) => v >= -0.5 && v <= 255.5);
const opaque = (c: { r: number; g: number; b: number }): Rgba => ({ r: Math.min(255, Math.max(0, c.r)), g: Math.min(255, Math.max(0, c.g)), b: Math.min(255, Math.max(0, c.b)), a: 1 });

/** OKLCH (lightness 0-1, chroma, hue in degrees) to an sRGB colour, lowering chroma until it fits the gamut. */
function fromOklch(L: number, C: number, h: number): Rgba {
  const rad = (h * Math.PI) / 180;
  const at = (chroma: number) => fromOklab({ L, a: chroma * Math.cos(rad), b: chroma * Math.sin(rad) });
  let rgb = at(C);
  if (!inGamut(rgb)) {
    let [low, high] = [0, C];
    for (let i = 0; i < 30; i++) { const mid = (low + high) / 2; if (inGamut(at(mid))) low = mid; else high = mid; }
    rgb = at(low);
  }
  return opaque(rgb);
}

const deltaE = (x: Lab, y: Lab) => Math.hypot(x.L - y.L, x.a - y.a, x.b - y.b);
const hex6 = (c: Rgba) => toHex({ ...c, a: 1 });

// ------------------------------------------------------------------ names

export const colorName: Engine = {
  id: 'color-name',
  params: {
    input: { type: 'string', description: 'The colour, as hex, rgb() or hsl().', required: true },
    count: { type: 'number', description: 'How many of the nearest CSS named colours to list (1-20).', default: 3 },
  },
  run({ input, count }) {
    inRange('count', count, 1, 20, true);
    const color = readColor(input, 'colour');
    const lab = toOklab(color);
    // Spelling variants (gray and grey) are the same colour: keep the first.
    const seen = new Set<string>();
    const ranked = NAMED_COLORS.map((named) => ({ ...named, distance: deltaE(lab, toOklab(named)) }))
      .sort((x, y) => x.distance - y.distance)
      .filter((named) => !seen.has(named.hex + named.name.replace('grey', 'gray')) && seen.add(named.hex + named.name.replace('grey', 'gray')))
      .slice(0, count)
      .map(({ name, hex, distance }) => ({ name, hex, distance: round(distance * 100, 2) }));
    const best = ranked[0]!;
    const verdict = best.distance === 0 ? 'an exact CSS named colour' : best.distance < 2 ? 'hard to tell apart from it' : best.distance < 5 ? 'close to it' : 'the nearest, but clearly different';
    const text = [`${hex6(color)} is ${best.name} (${best.hex}): ${verdict}.`, '', ...ranked.map((r) => `${r.name.padEnd(22)} ${r.hex}  ΔE ${r.distance.toFixed(2)}`)].join('\n');
    return { text, data: { input: hex6(color), name: best.name, matches: ranked } };
  },
};

export const cssColorNames: Engine = {
  id: 'css-color-names',
  params: {
    search: { type: 'string', description: 'Part of a name (such as "blue") or a hex value to look up; empty lists all 148.', default: '' },
    sort: { type: 'enum', values: ['name', 'hue', 'lightness'], description: 'Order of the list.', default: 'name' },
  },
  run({ search, sort }) {
    const query = String(search).trim().toLowerCase().replace(/\s+/g, '');
    let list = NAMED_COLORS.map((c) => ({ ...c, lab: toOklab(c) }));
    if (query) {
      const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.test(query) ? toHex(parseColor(query)) : '';
      list = list.filter((c) => c.name.includes(query) || (hex && c.hex === hex));
    }
    if (sort === 'lightness') list.sort((x, y) => y.lab.L - x.lab.L || x.name.localeCompare(y.name));
    if (sort === 'hue') {
      const hue = (c: { lab: { a: number; b: number } }) => Math.hypot(c.lab.a, c.lab.b) < 0.02 ? 1000 : ((Math.atan2(c.lab.b, c.lab.a) * 180) / Math.PI + 360) % 360;
      list.sort((x, y) => hue(x) - hue(y) || y.lab.L - x.lab.L || x.name.localeCompare(y.name));
    }
    if (!list.length) return { text: `No CSS named colour matches "${search}".`, data: { count: 0, colors: [] } };
    const colors = list.map(({ name, hex, r, g, b }) => ({ name, hex, rgb: `rgb(${r}, ${g}, ${b})` }));
    return { text: colors.map((c) => `${c.name.padEnd(22)} ${c.hex}  ${c.rgb}`).join('\n'), data: { count: colors.length, colors } };
  },
};

// ------------------------------------------------------------------ mixing

const SPACES = ['oklab', 'srgb', 'srgb-linear'] as const;

function mixIn(space: string, x: Rgba, y: Rgba, t: number): Rgba {
  const lerp = (p: number, q: number) => p + (q - p) * t;
  if (space === 'srgb') return { r: lerp(x.r, y.r), g: lerp(x.g, y.g), b: lerp(x.b, y.b), a: 1 };
  if (space === 'srgb-linear') return opaque({ r: fromLinear(lerp(toLinear(x.r), toLinear(y.r))), g: fromLinear(lerp(toLinear(x.g), toLinear(y.g))), b: fromLinear(lerp(toLinear(x.b), toLinear(y.b))) });
  const [p, q] = [toOklab(x), toOklab(y)];
  return opaque(fromOklab({ L: lerp(p.L, q.L), a: lerp(p.a, q.a), b: lerp(p.b, q.b) }));
}

export const colorMix: Engine = {
  id: 'color-mix',
  params: {
    input: { type: 'string', description: 'First colour, as hex, rgb(), hsl() or a CSS name.', required: true },
    with: { type: 'string', description: 'Second colour.', required: true },
    amount: { type: 'number', description: 'How much of the second colour, in percent (0-100).', default: 50 },
    space: { type: 'enum', values: SPACES, description: 'Where to blend: oklab looks even to the eye, srgb matches simple averaging of the hex values, srgb-linear mixes like light.', default: 'oklab' },
    steps: { type: 'number', description: 'Above 1, also list this many colours from the first to the second (2-20), evenly spaced.', default: 0 },
  },
  run(args) {
    inRange('amount', args.amount, 0, 100);
    if (args.steps !== 0) inRange('steps', args.steps, 2, 20, true);
    const [x, y] = [readColor(args.input, 'first colour'), readColor(args.with, 'second colour')];
    const mixed = hex6(mixIn(args.space, x, y, args.amount / 100));
    const css = `color-mix(in ${args.space}, ${hex6(x)}, ${hex6(y)} ${round(args.amount, 2)}%)`;
    const scale = args.steps ? Array.from({ length: args.steps }, (_, i) => hex6(mixIn(args.space, x, y, i / (args.steps - 1)))) : [];
    const lines = [`${mixed}  (${round(100 - args.amount, 2)}% ${hex6(x)} + ${round(args.amount, 2)}% ${hex6(y)} in ${args.space})`, `CSS: ${css}`];
    if (scale.length) lines.push('', 'Steps:', ...scale);
    return { text: lines.join('\n'), data: { mixed, css, steps: scale } };
  },
};

// ------------------------------------------------------------------ 50-950 scale

const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;
/** OKLCH lightness each step aims for, and how much of the base chroma it keeps. */
const TARGET_L = [0.975, 0.94, 0.885, 0.81, 0.715, 0.625, 0.54, 0.46, 0.39, 0.33, 0.255];
const CHROMA = [0.12, 0.25, 0.45, 0.68, 0.9, 1, 1, 0.92, 0.8, 0.68, 0.52];

export const colorScale: Engine = {
  id: 'color-scale',
  params: {
    input: { type: 'string', description: 'The brand colour, as hex, rgb(), hsl() or a CSS name.', required: true },
    name: { type: 'string', description: 'Name for the colour in the CSS and config output, such as brand or primary.', default: 'brand' },
    anchor: { type: 'enum', values: ['auto', ...STEPS.map(String)], description: 'Which step is exactly your colour: auto picks the step whose lightness is closest; or name one, such as 500.', default: 'auto' },
    format: { type: 'enum', values: ['list', 'css', 'tailwind'], description: 'list, CSS custom properties, or a Tailwind v4 @theme block.', default: 'list' },
  },
  run({ input, name, anchor, format }) {
    const label = String(name).trim();
    if (!/^[a-z][a-z0-9-]*$/i.test(label)) throw new ToolError('name must start with a letter and use letters, digits and hyphens only');
    const base = readColor(input, 'colour');
    const lab = toOklab(base);
    const C = Math.hypot(lab.a, lab.b);
    const h = ((Math.atan2(lab.b, lab.a) * 180) / Math.PI + 360) % 360;
    const at = anchor === 'auto' ? TARGET_L.reduce((best, L, i) => (Math.abs(L - lab.L) < Math.abs(TARGET_L[best]! - lab.L) ? i : best), 0) : STEPS.indexOf(Number(anchor) as typeof STEPS[number]);
    // Shift the lightness curve so the anchor step lands on the colour, easing back to the fixed ends.
    const shift = lab.L - TARGET_L[at]!;
    const colors = STEPS.map((step, i) => {
      if (i === at) return { step, hex: hex6(base) };
      const weight = i < at ? i / at : (STEPS.length - 1 - i) / (STEPS.length - 1 - at);
      const L = Math.min(0.99, Math.max(0.12, TARGET_L[i]! + shift * weight));
      return { step, hex: hex6(fromOklch(L, (C * CHROMA[i]!) / CHROMA[at]!, h)) };
    });
    const text = format === 'css'
      ? `:root {\n${colors.map((c) => `  --color-${label}-${c.step}: ${c.hex};`).join('\n')}\n}`
      : format === 'tailwind'
        ? `@theme {\n${colors.map((c) => `  --color-${label}-${c.step}: ${c.hex};`).join('\n')}\n}`
        : colors.map((c) => `${String(c.step).padStart(3)}  ${c.hex}${c.step === STEPS[at] ? '  (your colour)' : ''}`).join('\n');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${STEPS.length * 48}" height="64" viewBox="0 0 ${STEPS.length * 48} 64"><title>${label} 50 to 950</title>${colors.map((c, i) => `<rect x="${i * 48}" width="48" height="64" fill="${c.hex}"/>`).join('')}</svg>`;
    return { text, data: { anchor: STEPS[at], colors, svg } };
  },
};

// ------------------------------------------------------------------ accessible pairs

const LEVELS: Record<string, number> = { 'aa-large': 3, aa: 4.5, aaa: 7 };

export const accessiblePairs: Engine = {
  id: 'accessible-pairs',
  params: {
    input: { type: 'text', description: 'Your palette: colours as hex, rgb(), hsl() or CSS names, one per line or separated by commas.', required: true },
    level: { type: 'enum', values: Object.keys(LEVELS), description: 'Minimum WCAG 2 contrast: aa (4.5:1, body text), aa-large (3:1, large text and UI parts) or aaa (7:1).', default: 'aa' },
    blackWhite: { type: 'boolean', description: 'Also try each colour with black and white text.', default: true },
  },
  run({ input, level, blackWhite }) {
    const items = splitList(String(input));
    if (items.length < 1) throw new ToolError('Give at least one colour');
    if (items.length > 40) throw new ToolError('Give at most 40 colours');
    const colors = [...new Set(items.map((item) => hex6(readColor(item, `colour "${item}"`))))];
    const extra = blackWhite ? ['#000000', '#ffffff'].filter((c) => !colors.includes(c)) : [];
    const all = [...colors, ...extra];
    const lum = new Map(all.map((hex) => [hex, relativeLuminance(parseColor(hex))]));
    const need = LEVELS[level]!;
    const pairs: { text: string; background: string; ratio: number }[] = [];
    for (const background of colors) {
      for (const text of all) {
        if (text === background) continue;
        const [a, b] = [lum.get(text)!, lum.get(background)!];
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        if (ratio >= need) pairs.push({ text, background, ratio: round(ratio, 2) });
      }
    }
    pairs.sort((x, y) => y.ratio - x.ratio || x.background.localeCompare(y.background) || x.text.localeCompare(y.text));
    const head = `${pairs.length} text-on-background pair${pairs.length === 1 ? '' : 's'} reach ${need}:1 (${level.toUpperCase()}) from ${colors.length} colour${colors.length === 1 ? '' : 's'}${extra.length ? ' plus black and white text' : ''}.`;
    const text = [head, ...(pairs.length ? ['', ...pairs.map((p) => `${p.text} on ${p.background}  ${p.ratio.toFixed(2)}:1`)] : [])].join('\n');
    return { text, data: { level, minimum: need, count: pairs.length, pairs } };
  },
};
