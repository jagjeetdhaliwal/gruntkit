import { ToolError, type Engine } from '../../registry.ts';
import { relativeLuminance } from './color.ts';
import { NAMED_COLORS } from './named.ts';
import { CHECKER, fill, inkOn, picture } from './preview.ts';
import { fromLinear, fromOklab, toLinear, toOklab, type Lab } from './spaces.ts';
import { escapeXml, inRange, parseColor, readCssColor, round, splitList, toHex, type Rgba } from './util.ts';

// Colour names, mixing, 50-950 scales and accessible pairs. Perceptual work is done in
// OKLab (Björn Ottosson, 2020); the conversions live in spaces.ts.

/** A CSS colour (hex, a colour function or a CSS name). */
export function readColor(text: string, label: string): Rgba {
  return readCssColor(String(text), label).color;
}

export { fromOklab, toOklab, type Lab };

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
    const own = hex6(color);
    // Exact when the hex shown is the name's, even if the unrounded colour is a hair away.
    const headline = best.hex === own ? `${own} is ${best.name} (${best.hex}): an exact CSS named colour.`
      : best.distance < 2 ? `${own} is nearly ${best.name} (${best.hex}): hard to tell apart from it.`
        : best.distance < 5 ? `Nearest named colour to ${own}: ${best.name} (${best.hex}), close to it.`
          : `Nearest named colour to ${own}: ${best.name} (${best.hex}), but clearly different.`;
    const width = Math.max(...ranked.map((r) => r.name.length));
    const rows = ranked.map((r) => `${r.name.padEnd(width)} ${r.hex} ${r.distance.toFixed(2)}`);
    const text = [headline, '', ...rows, '', 'The number is the colour difference (OKLab ΔE x 100): under 2 is hard to see, 5 or more is clearly different.'].join('\n');
    return { text, data: { input: own, name: best.name, matches: ranked, svg: nameSwatches(color, ranked) } };
  },
};

/** The colour beside each of its nearest names. */
function nameSwatches(color: Rgba, ranked: Array<{ name: string; hex: string }>): string {
  const own = hex6(color);
  const cell = (x: number, hex: string, label: string) => {
    const c = parseColor(hex);
    return `<rect x="${x}" width="140" height="96" ${fill(c)}/><text x="${x + 70}" y="54" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="${inkOn(c)}">${escapeXml(label)}</text>`;
  };
  const body = cell(0, own, `${own} (yours)`) + ranked.map((r, i) => cell(152 + i * 140, r.hex, r.name)).join('');
  return picture(152 + ranked.length * 140, 96, `${own} beside the nearest CSS named colours: ${ranked.map((r) => r.name).join(', ')}`, `<rect width="${152 + ranked.length * 140}" height="96" fill="#ffffff"/>${body}`);
}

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
      // A hex value or a colour function (rgb(255 0 0), hsl(...)) is looked up as a colour.
      let hex = '';
      if (/^#?([0-9a-f]{3}|[0-9a-f]{6})$/.test(query) || /^[a-z]+\(.*\)$/.test(query)) {
        try { hex = hex6(parseColor(String(search))); } catch { /* not a colour: search names only */ }
      }
      list = list.filter((c) => c.name.includes(query) || (hex && c.hex === hex));
    }
    if (sort === 'lightness') list.sort((x, y) => y.lab.L - x.lab.L || x.name.localeCompare(y.name));
    if (sort === 'hue') {
      const hue = (c: { lab: { a: number; b: number } }) => Math.hypot(c.lab.a, c.lab.b) < 0.02 ? 1000 : ((Math.atan2(c.lab.b, c.lab.a) * 180) / Math.PI + 360) % 360;
      list.sort((x, y) => hue(x) - hue(y) || y.lab.L - x.lab.L || x.name.localeCompare(y.name));
    }
    if (!list.length) return { text: `No CSS named colour matches "${search}".`, data: { count: 0, colors: [] } };
    const colors = list.map(({ name, hex, r, g, b }) => ({ name, hex, rgb: `rgb(${r}, ${g}, ${b})` }));
    // Rows short enough not to wrap: names padded to the longest shown, rgb() without spaces.
    const width = Math.max(...colors.map((c) => c.name.length));
    const text = list.map((c) => `${c.name.padEnd(width)} ${c.hex} rgb(${c.r},${c.g},${c.b})`).join('\n');
    return { text, data: { count: colors.length, colors, svg: nameGrid(list) } };
  },
};

/** A grid of swatches, each with its name and hex below. */
function nameGrid(list: Array<{ name: string; hex: string; r: number; g: number; b: number }>): string {
  const [cols, w, h] = [Math.min(4, list.length), 150, 76];
  const cells = list.map((c, i) => {
    const [x, y] = [(i % cols) * w, Math.floor(i / cols) * h];
    return `<rect x="${x + 4}" y="${y + 4}" width="${w - 8}" height="36" rx="4" ${fill({ ...c, a: 1 })} stroke="#d4d4d8"/>`
      + `<text x="${x + 4}" y="${y + 55}" font-size="12.5" fill="#18181b">${escapeXml(c.name)}</text>`
      + `<text x="${x + 4}" y="${y + 70}" font-size="11" fill="#52525b">${c.hex}</text>`;
  }).join('');
  const rows = Math.ceil(list.length / cols);
  return picture(cols * w, rows * h, list.length === 1 ? `Swatch of ${list[0]!.name}` : `Swatches of ${list.length} CSS named colours`,
    `<rect width="${cols * w}" height="${rows * h}" fill="#ffffff"/><g font-family="system-ui, sans-serif">${cells}</g>`);
}

// ------------------------------------------------------------------ mixing

const SPACES = ['oklab', 'srgb', 'srgb-linear'] as const;

type Vec3 = [number, number, number];
const INTO: Record<string, (c: Rgba) => Vec3> = {
  srgb: (c) => [c.r, c.g, c.b],
  'srgb-linear': (c) => [toLinear(c.r), toLinear(c.g), toLinear(c.b)],
  oklab: (c) => { const lab = toOklab(c); return [lab.L, lab.a, lab.b]; },
};
const OUT_OF: Record<string, (v: Vec3) => { r: number; g: number; b: number }> = {
  srgb: ([r, g, b]) => ({ r, g, b }),
  'srgb-linear': ([r, g, b]) => ({ r: fromLinear(r), g: fromLinear(g), b: fromLinear(b) }),
  oklab: ([L, a, b]) => fromOklab({ L, a, b }),
};

/** Mix as CSS color-mix() does: channels weighted by alpha (premultiplied), alpha mixed on its own. */
function mixIn(space: string, x: Rgba, y: Rgba, t: number): Rgba {
  const a = x.a + (y.a - x.a) * t;
  if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  const [p, q] = [INTO[space]!(x), INTO[space]!(y)];
  const v = p.map((value, i) => (value * x.a * (1 - t) + q[i]! * y.a * t) / a) as Vec3;
  return { ...opaque(OUT_OF[space]!(v)), a };
}

export const colorMix: Engine = {
  id: 'color-mix',
  params: {
    input: { type: 'string', description: 'First colour, as hex, rgb(), hsl() or a CSS name.', required: true },
    with: { type: 'string', description: 'Second colour.', required: true },
    amount: { type: 'number', description: 'How much of the second colour, in percent (0-100).', default: 50 },
    space: { type: 'enum', values: SPACES, description: 'Where to blend: oklab looks even to the eye, srgb matches simple averaging of the hex values, srgb-linear mixes like light.', default: 'oklab' },
    steps: { type: 'number', description: '0 for none, or 2-20 to also list that many colours from the first to the second, evenly spaced.', default: 0 },
  },
  run(args) {
    inRange('amount', args.amount, 0, 100);
    // 0 and 1 both mean no steps.
    const count = args.steps === 0 || args.steps === 1 ? 0 : inRange('steps', args.steps, 2, 20, true);
    const [x, y] = [readColor(args.input, 'first colour'), readColor(args.with, 'second colour')];
    const blend = mixIn(args.space, x, y, args.amount / 100);
    const mixed = toHex(blend);
    const css = `color-mix(in ${args.space}, ${toHex(x)}, ${toHex(y)} ${round(args.amount, 2)}%)`;
    const shades = Array.from({ length: count }, (_, i) => mixIn(args.space, x, y, i / (count - 1)));
    const scale = shades.map(toHex);
    const lines = [`${mixed}  (${round(100 - args.amount, 2)}% ${toHex(x)} + ${round(args.amount, 2)}% ${toHex(y)} in ${args.space})`, `CSS: ${css}`];
    if (x.a < 1 || y.a < 1) lines.push('Transparency is mixed too, as CSS color-mix() does: each colour counts in proportion to its opacity.');
    if (scale.length) lines.push('', 'Steps:', ...scale);
    return { text: lines.join('\n'), data: { mixed, css, steps: scale, svg: mixPicture(x, y, blend, shades) } };
  },
};

/** The two colours with the mix between them, and the steps as a strip below, over a checkerboard. */
function mixPicture(x: Rgba, y: Rgba, mixed: Rgba, steps: Rgba[]): string {
  const width = 480;
  const label = (cx: number, top: number, text: string, c: Rgba) => {
    // Over the checkerboard the label sits on roughly the colour blended with white.
    const on = { r: c.r * c.a + 255 * (1 - c.a), g: c.g * c.a + 255 * (1 - c.a), b: c.b * c.a + 255 * (1 - c.a) };
    return `<text x="${cx}" y="${top}" text-anchor="middle" font-size="14" fill="${inkOn(on)}">${escapeXml(text)}</text>`;
  };
  let body = `<rect x="0" y="0" width="120" height="120" ${fill(x)}/>${label(60, 112, toHex(x), x)}`
    + `<rect x="120" y="0" width="240" height="120" ${fill(mixed)}/>${label(240, 66, `mix ${toHex(mixed)}`, mixed)}`
    + `<rect x="360" y="0" width="120" height="120" ${fill(y)}/>${label(420, 112, toHex(y), y)}`;
  const height = steps.length ? 176 : 120;
  if (steps.length) {
    const each = width / steps.length;
    body += `<rect y="120" width="${width}" height="8" fill="#ffffff"/>` + steps.map((c, i) => `<rect x="${round(i * each, 2)}" y="128" width="${round(each, 2) + 0.5}" height="48" ${fill(c)}/>`).join('');
  }
  const title = `${toHex(x)} and ${toHex(y)} mixed: ${toHex(mixed)}${steps.length ? `, with ${steps.length} steps` : ''}`;
  return picture(width, height, title, `${CHECKER}<rect width="${width}" height="${height}" fill="url(#check)"/><g font-family="system-ui, sans-serif">${body}</g>`);
}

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
    level: { type: 'enum', values: Object.keys(LEVELS), description: 'Minimum WCAG 2 contrast: aa (4.5:1, body text), aa-large (3:1, large text and UI parts) or aaa (7:1).', default: 'aa', valueLabels: { 'aa-large': `AA, large text (${LEVELS['aa-large']}:1)`, aa: `AA (${LEVELS.aa}:1)`, aaa: `AAA (${LEVELS.aaa}:1)` }, hint: 'Minimum WCAG 2 contrast: AA for body text, AA large text for large text and parts of the interface, or AAA.' },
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
    const one = pairs.length === 1;
    const head = `${pairs.length} text-on-background pair${one ? ' reaches' : 's reach'} ${need}:1 (${LEVEL_NAMES[level]}) from ${colors.length} colour${colors.length === 1 ? '' : 's'}${extra.length ? ' plus black and white text' : ''}.`;
    const text = [head, ...(pairs.length ? ['', ...pairs.map((p) => `${p.text} on ${p.background}  ${p.ratio.toFixed(2)}:1`)] : [])].join('\n');
    return { text, data: { level, minimum: need, count: pairs.length, pairs, ...(pairs.length ? { svg: pairSamples(pairs) } : {}) } };
  },
};

const LEVEL_NAMES: Record<string, string> = { 'aa-large': 'AA large text', aa: 'AA', aaa: 'AAA' };
const SAMPLES = 60;

/** Each pair as a small sample of text on its background, with the ratio, best first. */
function pairSamples(pairs: Array<{ text: string; background: string; ratio: number }>): string {
  const shown = pairs.slice(0, SAMPLES);
  const [cols, w, h] = [Math.min(3, shown.length), 200, 64];
  const cells = shown.map((p, i) => {
    const [x, y] = [(i % cols) * w + 4, Math.floor(i / cols) * h + 4];
    return `<rect x="${x}" y="${y}" width="${w - 8}" height="${h - 8}" rx="6" fill="${p.background}" stroke="#d4d4d8"/>`
      + `<text x="${x + 12}" y="${y + 38}" font-size="26" font-weight="600" fill="${p.text}">Aa</text>`
      + `<text x="${x + 60}" y="${y + 24}" font-size="13" fill="${p.text}">${p.ratio.toFixed(2)}:1</text>`
      + `<text x="${x + 60}" y="${y + 42}" font-size="11" fill="${p.text}">${p.text} on ${p.background}</text>`;
  }).join('');
  const rows = Math.ceil(shown.length / cols);
  const title = pairs.length > SAMPLES ? `The ${SAMPLES} best of ${pairs.length} text-on-background pairs` : `${pairs.length} text-on-background pair${pairs.length === 1 ? '' : 's'}`;
  return picture(cols * w, rows * h, title, `<rect width="${cols * w}" height="${rows * h}" fill="#ffffff"/><g font-family="system-ui, sans-serif">${cells}</g>`);
}
