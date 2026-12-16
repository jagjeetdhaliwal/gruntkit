import { ToolError, type Engine, parseDecimal } from '../../registry.ts';
import { num, parseColor, randomSource, readCssColor, round, toHex, type Rgba } from '../design/util.ts';
import { cssPreview, escapeXml, identRule, isIdent, rule } from './preview.ts';
import { namedColor } from '../design/named.ts';

// Generators for single CSS effects: shapes, motion, loaders, text fills,
// filters, scrollbars, switches and triangles; and a specificity calculator.

const className = (value: string, fallback: string): string => {
  const name = String(value).trim().replace(/^\./, '') || fallback;
  if (!isIdent(name)) throw new ToolError(`"${value}" is not a class name: ${identRule(name)}`);
  return name;
};
const colour = (text: string, label: string): string => toHex(parseColor(text, label));

/** A colour for CSS: names, transparent and currentColor stay words, anything else becomes hex. */
function cssColour(text: string, label: string): { css: string; rgba?: Rgba } {
  if (/^\s*currentcolor\s*$/i.test(text)) return { css: 'currentColor' };
  const { color, css } = readCssColor(text, label);
  return { css: /^[a-z]+$/i.test(css) ? css.toLowerCase() : toHex(color), rgba: color };
}
const REDUCED = (selector: string) => `@media (prefers-reduced-motion: reduce) {\n  ${selector} { animation: none; }\n}`;

// ------------------------------------------------------------------ clip-path

const SHAPES: Record<string, string> = {
  triangle: '50% 0%, 100% 100%, 0% 100%',
  trapezoid: '20% 0%, 80% 0%, 100% 100%, 0% 100%',
  parallelogram: '25% 0%, 100% 0%, 75% 100%, 0% 100%',
  rhombus: '50% 0%, 100% 50%, 50% 100%, 0% 50%',
  pentagon: '50% 0%, 100% 38%, 82% 100%, 18% 100%, 0% 38%',
  hexagon: '25% 0%, 75% 0%, 100% 50%, 75% 100%, 25% 100%, 0% 50%',
  heptagon: '50% 0%, 90% 20%, 100% 60%, 75% 100%, 25% 100%, 0% 60%, 10% 20%',
  octagon: '30% 0%, 70% 0%, 100% 30%, 100% 70%, 70% 100%, 30% 100%, 0% 70%, 0% 30%',
  star: '50% 0%, 61% 35%, 98% 35%, 68% 57%, 79% 91%, 50% 70%, 21% 91%, 32% 57%, 2% 35%, 39% 35%',
  cross: '35% 0%, 65% 0%, 65% 35%, 100% 35%, 100% 65%, 65% 65%, 65% 100%, 35% 100%, 35% 65%, 0% 65%, 0% 35%, 35% 35%',
  'arrow-right': '0% 30%, 60% 30%, 60% 0%, 100% 50%, 60% 100%, 60% 70%, 0% 70%',
  'arrow-left': '40% 0%, 40% 30%, 100% 30%, 100% 70%, 40% 70%, 40% 100%, 0% 50%',
  'chevron-right': '0% 0%, 75% 0%, 100% 50%, 75% 100%, 0% 100%, 25% 50%',
  'chevron-left': '25% 0%, 100% 0%, 75% 50%, 100% 100%, 25% 100%, 0% 50%',
  'speech-bubble': '0% 0%, 100% 0%, 100% 75%, 40% 75%, 20% 100%, 20% 75%, 0% 75%',
  frame: '0% 0%, 0% 100%, 15% 100%, 15% 15%, 85% 15%, 85% 85%, 15% 85%, 15% 100%, 100% 100%, 100% 0%',
  circle: 'circle(50% at 50% 50%)',
  ellipse: 'ellipse(50% 35% at 50% 50%)',
  inset: 'inset(10% 10% 10% 10% round 12px)',
};

const polygon = (list: [number, number][]): string => `polygon(${list.map(([x, y]) => `${num(x, 2)}% ${num(y, 2)}%`).join(', ')})`;

export const clipPath: Engine = {
  id: 'clip-path',
  params: {
    shape: { type: 'enum', values: [...Object.keys(SHAPES), 'custom', 'regular-polygon'], description: 'A ready shape, a regular polygon with any number of sides, or custom points.', default: 'hexagon' },
    points: { type: 'text', description: 'For custom: polygon points as "x y" percentages, one per line or separated by commas (50% 0%, 100% 100%, 0% 100%). A pasted polygon(), circle(), ellipse() or inset() value works too.', default: '' },
    sides: { type: 'number', description: 'For regular-polygon: number of sides (3-24).', default: 6 },
    rotate: { type: 'number', description: 'For regular-polygon: turn the shape by this many degrees.', default: 0 },
    selector: { type: 'string', description: 'Class name to put the rule on.', default: 'clipped' },
  },
  run({ shape, points, sides, rotate, selector }) {
    const name = className(selector, 'clipped');
    let value: string;
    let list: [number, number][] = [];
    if (shape === 'regular-polygon') {
      if (!Number.isInteger(sides) || sides < 3 || sides > 24) throw new ToolError('sides must be a whole number from 3 to 24');
      if (!Number.isFinite(rotate)) throw new ToolError('rotate must be a number of degrees');
      // Whole turns change nothing; taking them off first keeps a huge angle from losing all precision.
      const turn = rotate % 360;
      list = Array.from({ length: sides }, (_, i) => {
        const angle = ((-90 + turn + (360 / sides) * i) * Math.PI) / 180;
        return [50 + 50 * Math.cos(angle), 50 + 50 * Math.sin(angle)];
      });
      value = polygon(list);
    } else if (shape === 'custom') {
      // A value copied from a stylesheet or DevTools: clip-path: and a trailing ; come off, and so does polygon( ).
      const pasted = String(points).trim().replace(/^(-webkit-)?clip-path\s*:\s*/i, '').replace(/\s*;\s*$/, '');
      const fn = /^([a-z-]+)\(([\s\S]*)\)$/i.exec(pasted);
      const kind = fn?.[1]!.toLowerCase();
      if (kind === 'circle' || kind === 'ellipse' || kind === 'inset') {
        if (!/^[\w\s%.,+-]*$/.test(fn![2]!)) throw new ToolError(`"${pasted}" is not a ${kind}() value such as ${kind === 'inset' ? 'inset(10% round 12px)' : `${kind}(50% at 50% 50%)`}`);
        value = `${kind}(${fn![2]!.trim().replace(/\s+/g, ' ')})`;
      } else {
        if (kind && kind !== 'polygon') throw new ToolError(`${fn![1]}() is not a shape this tool reads; paste polygon(), circle(), ellipse() or inset(), or the points alone`);
        const inner = fn ? fn[2]!.replace(/^\s*(nonzero|evenodd)\s*,/i, '') : pasted;
        const tokens = inner.split(/[,\n]/).map((p) => p.trim()).filter(Boolean);
        if (tokens.length < 3) throw new ToolError('custom needs at least 3 points, such as "50% 0%, 100% 100%, 0% 100%"');
        list = tokens.map((token) => {
          const m = /^(-?\d*\.?\d+)%?\s+(-?\d*\.?\d+)%?$/.exec(token);
          if (!m) throw new ToolError(`"${token}" is not a point; write it as two percentages such as 25% 75%`);
          return [Number(m[1]), Number(m[2])];
        });
        value = polygon(list);
      }
    } else {
      const raw = SHAPES[shape]!;
      value = /^\w+\(/.test(raw) ? raw : `polygon(${raw})`;
      if (!/^\w+\(/.test(raw)) list = raw.split(', ').map((p) => p.split(' ').map((v) => parseFloat(v)) as [number, number]);
    }
    const css = rule(`.${name}`, [['clip-path', value]]);
    const svg = cssPreview(`.${name}{clip-path:${value};width:100%;height:100%;background:linear-gradient(135deg,#6366f1,#ec4899)}`, `<div class="${name}"></div>`, { title: `clip-path: ${shape}`, width: 240, height: 240 });
    return { text: css, data: { css, value, points: list.length ? list.map(([x, y]) => [Number(num(x, 2)), Number(num(y, 2))]) : null, svg } };
  },
};

// ------------------------------------------------------------------ easing curves

const NAMED_EASING: Record<string, [number, number, number, number]> = {
  linear: [0, 0, 1, 1], ease: [0.25, 0.1, 0.25, 1], 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1],
  'ease-in-sine': [0.12, 0, 0.39, 0], 'ease-out-sine': [0.61, 1, 0.88, 1], 'ease-in-out-sine': [0.37, 0, 0.63, 1],
  'ease-in-quad': [0.11, 0, 0.5, 0], 'ease-out-quad': [0.5, 1, 0.89, 1], 'ease-in-out-quad': [0.45, 0, 0.55, 1],
  'ease-in-cubic': [0.32, 0, 0.67, 0], 'ease-out-cubic': [0.33, 1, 0.68, 1], 'ease-in-out-cubic': [0.65, 0, 0.35, 1],
  'ease-in-expo': [0.7, 0, 0.84, 0], 'ease-out-expo': [0.16, 1, 0.3, 1], 'ease-in-out-expo': [0.87, 0, 0.13, 1],
  'ease-in-back': [0.36, 0, 0.66, -0.56], 'ease-out-back': [0.34, 1.56, 0.64, 1], 'ease-in-out-back': [0.68, -0.6, 0.32, 1.6],
  'ease-in-quart': [0.5, 0, 0.75, 0], 'ease-out-quart': [0.25, 1, 0.5, 1], 'ease-in-out-quart': [0.76, 0, 0.24, 1],
  'ease-in-quint': [0.64, 0, 0.78, 0], 'ease-out-quint': [0.22, 1, 0.36, 1], 'ease-in-out-quint': [0.83, 0, 0.17, 1],
  'ease-in-circ': [0.55, 0, 1, 0.45], 'ease-out-circ': [0, 0.55, 0.45, 1], 'ease-in-out-circ': [0.85, 0, 0.15, 1],
};

/** How far past 0 and 1 a curve's y values may go; CSS allows any number, but beyond this nothing usable is left. */
const MAX_BEZIER_Y = 1000;

/** Progress (y) at time x for a CSS cubic-bezier, solved by Newton's method with a bisection fallback. */
export function bezierAt(x: number, [x1, y1, x2, y2]: number[]): number {
  const curve = (t: number, a: number, b: number) => 3 * a * (1 - t) ** 2 * t + 3 * b * (1 - t) * t ** 2 + t ** 3;
  const slope = (t: number, a: number, b: number) => 3 * a * (1 - t) ** 2 + 6 * (b - a) * (1 - t) * t + 3 * (1 - b) * t ** 2;
  let t = x;
  for (let i = 0; i < 8; i++) {
    const error = curve(t, x1!, x2!) - x;
    const d = slope(t, x1!, x2!);
    if (Math.abs(error) < 1e-7) return curve(t, y1!, y2!);
    if (Math.abs(d) < 1e-6) break;
    t -= error / d;
  }
  let [lo, hi] = [0, 1];
  t = x;
  for (let i = 0; i < 60; i++) {
    const value = curve(t, x1!, x2!);
    if (Math.abs(value - x) < 1e-9) break;
    if (value < x) lo = t; else hi = t;
    t = (lo + hi) / 2;
  }
  return curve(t, y1!, y2!);
}

export const cubicBezier: Engine = {
  id: 'cubic-bezier',
  params: {
    curve: { type: 'string', description: 'Four numbers x1, y1, x2, y2 (0.25, 0.1, 0.25, 1), a cubic-bezier(...) value or a line containing one, or a name: ease, ease-in, ease-out-back, easeInOutCubic (easings.net) and others.', default: 'ease' },
    steps: { type: 'number', description: 'How many points of the curve to list, from 0 to 1 (2-41).', default: 11 },
    duration: { type: 'number', description: 'Duration in milliseconds for the sample transition.', default: 300 },
  },
  run({ curve, steps, duration }) {
    // easings.net names come in camelCase (easeInOutQuad); a whole declaration gives up its cubic-bezier(…).
    const raw = String(curve).trim();
    const text = (/cubic-bezier\([^)]*\)/i.exec(raw)?.[0] ?? raw.replace(/([a-z])([A-Z])/g, '$1-$2').replace(/;$/, '')).toLowerCase();
    if (/^ease-(in|out|in-out)-(elastic|bounce)$/.test(text)) throw new ToolError(`${raw} has no cubic-bezier() form: it bounces back and forth, which needs @keyframes or linear() steps`);
    let points = Object.hasOwn(NAMED_EASING, text) ? NAMED_EASING[text] : undefined;
    if (!points) {
      const numbers = text.replace(/^cubic-bezier\(|\)$/g, '').split(/[\s,]+/).filter(Boolean).map((t) => parseDecimal(t) ?? NaN);
      if (numbers.length !== 4 || numbers.some((n) => !Number.isFinite(n))) throw new ToolError(`Give four numbers such as 0.25, 0.1, 0.25, 1, or a name (${Object.keys(NAMED_EASING).slice(0, 6).join(', ')}...)`);
      points = numbers as [number, number, number, number];
    }
    if (points[0] < 0 || points[0] > 1 || points[2] < 0 || points[2] > 1) throw new ToolError('x1 and x2 must be between 0 and 1, or the curve would go back in time');
    if (Math.abs(points[1]) > MAX_BEZIER_Y || Math.abs(points[3]) > MAX_BEZIER_Y) throw new ToolError(`y1 and y2 must be from -${MAX_BEZIER_Y} to ${MAX_BEZIER_Y}; a curve that overshoots further than that cannot be drawn or used`);
    if (!Number.isInteger(steps) || steps < 2 || steps > 41) throw new ToolError('steps must be a whole number from 2 to 41');
    if (!(duration > 0) || duration > 60000) throw new ToolError('duration must be from 1 to 60000 milliseconds');
    const value = `cubic-bezier(${points.map((p) => num(p, 3)).join(', ')})`;
    const keyword = Object.entries(NAMED_EASING).find(([k, v]) => ['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out'].includes(k) && v.every((n, i) => n === points![i]))?.[0];
    const samples = Array.from({ length: steps }, (_, i) => {
      const x = i / (steps - 1);
      return { time: Number(num(x, 4)), progress: Number(num(bezierAt(x, points!), 4)) };
    });
    const overshoot = points[1] < 0 || points[1] > 1 || points[3] < 0 || points[3] > 1;
    const css = `transition: transform ${Math.round(duration)}ms ${keyword ?? value};`;
    // Picture: 200 x 200 unit square, y up, with room for overshoot.
    const [x1, y1, x2, y2] = points;
    const lo = Math.min(0, y1, y2);
    const hi = Math.max(1, y1, y2);
    const size = 200;
    const scale = size / (hi - lo);
    const px = (x: number) => num(20 + x * size, 2);
    const py = (y: number) => num(20 + (hi - y) * scale, 2);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="${num(size + 40, 0)}" viewBox="0 0 240 ${num(size + 40, 0)}"><title>${escapeXml(value)}</title>`
      + `<rect width="100%" height="100%" fill="#ffffff"/><rect x="20" y="${py(1)}" width="${size}" height="${num(scale, 2)}" fill="#f1f5f9" stroke="#cbd5e1"/>`
      + `<line x1="${px(0)}" y1="${py(0)}" x2="${px(x1)}" y2="${py(y1)}" stroke="#ec4899" stroke-width="2"/><line x1="${px(1)}" y1="${py(1)}" x2="${px(x2)}" y2="${py(y2)}" stroke="#0ea5e9" stroke-width="2"/>`
      + `<path d="M${px(0)} ${py(0)} C${px(x1)} ${py(y1)} ${px(x2)} ${py(y2)} ${px(1)} ${py(1)}" fill="none" stroke="#1e293b" stroke-width="3"/>`
      + `<circle cx="${px(x1)}" cy="${py(y1)}" r="5" fill="#ec4899"/><circle cx="${px(x2)}" cy="${py(y2)}" r="5" fill="#0ea5e9"/></svg>`;
    // Two decimals when every step lands on one (11 steps: 0.10), else three (41 steps: 0.025).
    const places = 100 % (steps - 1) === 0 ? 2 : 3;
    const table = samples.map((s) => `${s.time.toFixed(places).padStart(5)}  ${s.progress.toFixed(4)}`).join('\n');
    const lines = [value, ...(keyword && keyword !== value ? [`same as the keyword: ${keyword}`] : []), ...(overshoot ? ['overshoots: goes past the start or end value'] : []), '', css, '', 'time  progress', table];
    return { text: lines.join('\n'), data: { value, keyword: keyword ?? null, points, overshoot, css, samples, svg } };
  },
};

// ------------------------------------------------------------------ keyframe animations

const ANIMATIONS: Record<string, string> = {
  'fade-in': 'from { opacity: 0; }\n  to { opacity: 1; }',
  'fade-out': 'from { opacity: 1; }\n  to { opacity: 0; }',
  'slide-in-up': 'from { transform: translateY(100%); opacity: 0; }\n  to { transform: translateY(0); opacity: 1; }',
  'slide-in-down': 'from { transform: translateY(-100%); opacity: 0; }\n  to { transform: translateY(0); opacity: 1; }',
  'slide-in-left': 'from { transform: translateX(-100%); opacity: 0; }\n  to { transform: translateX(0); opacity: 1; }',
  'slide-in-right': 'from { transform: translateX(100%); opacity: 0; }\n  to { transform: translateX(0); opacity: 1; }',
  'zoom-in': 'from { transform: scale(0.5); opacity: 0; }\n  to { transform: scale(1); opacity: 1; }',
  'zoom-out': 'from { transform: scale(1); opacity: 1; }\n  to { transform: scale(0.5); opacity: 0; }',
  spin: 'from { transform: rotate(0deg); }\n  to { transform: rotate(360deg); }',
  pulse: '0%, 100% { transform: scale(1); }\n  50% { transform: scale(1.08); }',
  bounce: '0%, 20%, 53%, 100% { transform: translateY(0); animation-timing-function: cubic-bezier(0.2, 0.6, 0.35, 1); }\n  40%, 43% { transform: translateY(-30px); animation-timing-function: cubic-bezier(0.7, 0, 0.85, 0.05); }\n  70% { transform: translateY(-15px); animation-timing-function: cubic-bezier(0.7, 0, 0.85, 0.05); }\n  90% { transform: translateY(-4px); }',
  shake: '0%, 100% { transform: translateX(0); }\n  20%, 60% { transform: translateX(-8px); }\n  40%, 80% { transform: translateX(8px); }',
  wobble: '0%, 100% { transform: rotate(0deg); }\n  25% { transform: rotate(-6deg); }\n  75% { transform: rotate(6deg); }',
  flip: 'from { transform: perspective(400px) rotateY(0deg); }\n  to { transform: perspective(400px) rotateY(360deg); }',
  heartbeat: '0%, 28%, 70% { transform: scale(1); }\n  14%, 42% { transform: scale(1.2); }',
  blink: '0%, 100% { opacity: 1; }\n  50% { opacity: 0; }',
};

const TIMING = ['ease', 'linear', 'ease-in', 'ease-out', 'ease-in-out', 'steps(4)'] as const;

/** CSS Easing 1: cubic-bezier() takes four numbers with x1 and x2 in [0, 1]; steps() a positive whole number and a position. */
function checkEasingFunction(easing: string): void {
  const call = /^(cubic-bezier|steps)\((.*)\)$/i.exec(easing);
  if (!call) return;
  const args = call[2]!.split(',').map((a) => a.trim());
  if (call[1]!.toLowerCase() === 'cubic-bezier') {
    const n = args.map((a) => (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(a) ? Number(a) : NaN));
    if (n.length !== 4 || n.some((v) => !Number.isFinite(v))) throw new ToolError('cubic-bezier() needs four numbers: x1, y1, x2, y2');
    if (n[0]! < 0 || n[0]! > 1 || n[2]! < 0 || n[2]! > 1) throw new ToolError('In cubic-bezier(x1, y1, x2, y2), x1 and x2 must be between 0 and 1');
    return;
  }
  const position = (args[1] ?? 'end').toLowerCase();
  if (args.length > 2 || !['jump-start', 'jump-end', 'jump-none', 'jump-both', 'start', 'end'].includes(position)) throw new ToolError('steps() takes a whole number and an optional position: start, end, jump-start, jump-end, jump-none or jump-both');
  const least = position === 'jump-none' ? 2 : 1;
  if (!/^\d+$/.test(args[0]!) || Number(args[0]) < least) throw new ToolError(`steps() needs a whole number of at least ${least}${least === 2 ? ' with jump-none' : ''}`);
}

export const cssAnimation: Engine = {
  id: 'css-animation',
  params: {
    animation: { type: 'enum', values: Object.keys(ANIMATIONS), description: 'The movement.', default: 'fade-in' },
    duration: { type: 'number', description: 'Length of one cycle in milliseconds.', default: 600 },
    delay: { type: 'number', description: 'Wait before starting, in milliseconds.', default: 0 },
    timing: { type: 'string', description: `Easing: ${TIMING.join(', ')} or a cubic-bezier(...) value.`, default: 'ease' },
    iterations: { type: 'string', description: 'How many times to play: a number or infinite.', default: '1' },
    direction: { type: 'enum', values: ['normal', 'reverse', 'alternate', 'alternate-reverse'], description: 'Play forwards, backwards, or back and forth.', default: 'normal', asWritten: true },
    fillMode: { type: 'enum', values: ['none', 'forwards', 'backwards', 'both'], description: 'Whether the first and last frames apply before and after playing.', default: 'both', asWritten: true },
    name: { type: 'string', description: 'Class and keyframes name. Empty uses the animation name.', default: '' },
  },
  run({ animation, duration, delay, timing, iterations, direction, fillMode, name }) {
    const id = className(name, animation);
    // CSS Animations 1: a <keyframes-name> cannot be none, and CSS-wide keywords are not names either.
    if (/^(none|initial|inherit|unset|default|revert|revert-layer)$/i.test(id)) throw new ToolError(`"${id}" cannot name an animation: in the animation shorthand it is a keyword, not a name`);
    if (!(duration > 0) || duration > 600000) throw new ToolError('duration must be from 1 to 600000 milliseconds');
    if (!(delay >= -600000 && delay <= 600000)) throw new ToolError('delay must be from -600000 to 600000 milliseconds');
    const count = String(iterations).trim().toLowerCase();
    if (count !== 'infinite' && !(/^\d*\.?\d+$/.test(count))) throw new ToolError('iterations must be a number or infinite');
    const easing = String(timing).trim();
    if (!/^(ease|linear|ease-in|ease-out|ease-in-out|step-start|step-end)$|^(cubic-bezier|steps|linear)\([^;{}<>]*\)$/.test(easing)) throw new ToolError('timing must be ease, linear, ease-in, ease-out, ease-in-out, steps(n) or cubic-bezier(x1, y1, x2, y2)');
    checkEasingFunction(easing);
    const ms = (n: number) => (n % 1000 === 0 ? `${n / 1000}s` : `${num(n, 1)}ms`);
    const parts = [id, ms(duration), easing, ...(delay ? [ms(delay)] : []), ...(count !== '1' ? [count] : []), ...(direction !== 'normal' ? [direction] : []), ...(fillMode !== 'none' ? [fillMode] : [])];
    // The shorthand reads the first time as the duration and the first matching ident as the name, so the order above is safe.
    const css = `@keyframes ${id} {\n  ${ANIMATIONS[animation]}\n}\n\n.${id} {\n  animation: ${parts.join(' ')};\n}\n\n${REDUCED(`.${id}`)}`;
    const preview = `@keyframes ${id}{${ANIMATIONS[animation]!.replace(/\n\s*/g, '')}}.${id}{animation:${id} ${ms(duration)} ${easing} ${ms(Math.max(delay, 0))} infinite ${direction === 'normal' && !['spin', 'pulse', 'shake', 'wobble', 'heartbeat', 'blink', 'bounce', 'flip'].includes(animation) ? 'alternate' : direction} both;width:72px;height:72px;margin:52px auto;border-radius:12px;background:linear-gradient(135deg,#6366f1,#ec4899)}`;
    const svg = cssPreview(preview, `<div class="${id}"></div>`, { title: `${animation} animation`, width: 240, height: 200 });
    return { text: css, data: { css, shorthand: parts.join(' '), svg } };
  },
};

// ------------------------------------------------------------------ loaders

const LOADERS = ['ring', 'dots', 'bars', 'pulse', 'dual-ring'] as const;

export const cssLoader: Engine = {
  id: 'css-loader',
  params: {
    style: { type: 'enum', values: LOADERS, description: 'ring is a spinning arc; dots bounce in turn; bars rise and fall; pulse grows and fades; dual-ring has two arcs.', default: 'ring' },
    size: { type: 'number', description: 'Size in pixels (12-200).', default: 48 },
    color: { type: 'string', description: 'Main colour (hex, rgb() or hsl()).', default: '#4f46e5' },
    speed: { type: 'number', description: 'Duration of one cycle in milliseconds.', default: 1000 },
    name: { type: 'string', description: 'Class name.', default: 'loader' },
  },
  run({ style, size, color, speed, name }) {
    const id = className(name, 'loader');
    if (!(size >= 12 && size <= 200)) throw new ToolError('size must be from 12 to 200 pixels');
    if (!(speed >= 100 && speed <= 10000)) throw new ToolError('speed must be from 100 to 10000 milliseconds');
    const c = colour(color, 'color');
    const rgba = parseColor(c);
    const faint = `rgba(${round(rgba.r)}, ${round(rgba.g)}, ${round(rgba.b)}, 0.2)`;
    const s = Math.round(size);
    const t = `${num(speed / 1000, 3)}s`;
    const border = Math.max(2, Math.round(s / 8));
    let html = `<div class="${id}" role="status"><span class="${id}__label">Loading…</span></div>`;
    let css: string;
    if (style === 'ring' || style === 'dual-ring') {
      const colours = style === 'ring' ? `border: ${border}px solid ${faint};\n  border-top-color: ${c};` : `border: ${border}px solid transparent;\n  border-top-color: ${c};\n  border-bottom-color: ${c};`;
      // border-box keeps the border inside the size asked for.
      css = `.${id} {\n  box-sizing: border-box;\n  width: ${s}px;\n  height: ${s}px;\n  ${colours}\n  border-radius: 50%;\n  animation: ${id}-spin ${t} linear infinite;\n}\n@keyframes ${id}-spin {\n  to { transform: rotate(360deg); }\n}`;
    } else if (style === 'dots') {
      const dot = Math.round(s / 4);
      html = `<div class="${id}" role="status"><span></span><span></span><span></span><span class="${id}__label">Loading…</span></div>`;
      css = `.${id} {\n  display: inline-flex;\n  gap: ${Math.round(dot / 2)}px;\n  align-items: center;\n  height: ${s}px;\n}\n.${id} > span:not(.${id}__label) {\n  width: ${dot}px;\n  height: ${dot}px;\n  border-radius: 50%;\n  background: ${c};\n  animation: ${id}-bounce ${t} ease-in-out infinite both;\n}\n.${id} > span:nth-child(1) { animation-delay: -${num(speed * 0.32 / 1000, 3)}s; }\n.${id} > span:nth-child(2) { animation-delay: -${num(speed * 0.16 / 1000, 3)}s; }\n@keyframes ${id}-bounce {\n  0%, 80%, 100% { transform: scale(0); }\n  40% { transform: scale(1); }\n}`;
    } else if (style === 'bars') {
      const bar = Math.max(2, Math.round(s / 8));
      html = `<div class="${id}" role="status"><span></span><span></span><span></span><span></span><span class="${id}__label">Loading…</span></div>`;
      css = `.${id} {\n  display: inline-flex;\n  gap: ${bar}px;\n  align-items: center;\n  height: ${s}px;\n}\n.${id} > span:not(.${id}__label) {\n  width: ${bar}px;\n  height: 100%;\n  background: ${c};\n  animation: ${id}-bars ${t} ease-in-out infinite;\n}\n${[2, 3, 4].map((n) => `.${id} > span:nth-child(${n}) { animation-delay: ${num(speed * 0.12 * (n - 1) / 1000, 3)}s; }`).join('\n')}\n@keyframes ${id}-bars {\n  0%, 40%, 100% { transform: scaleY(0.4); }\n  20% { transform: scaleY(1); }\n}`;
    } else {
      css = `.${id} {\n  width: ${s}px;\n  height: ${s}px;\n  border-radius: 50%;\n  background: ${c};\n  animation: ${id}-pulse ${t} ease-in-out infinite;\n}\n@keyframes ${id}-pulse {\n  0% { transform: scale(0); opacity: 1; }\n  100% { transform: scale(1); opacity: 0; }\n}`;
    }
    css += `\n.${id}__label {\n  position: absolute;\n  width: 1px;\n  height: 1px;\n  overflow: hidden;\n  clip-path: inset(50%);\n  white-space: nowrap;\n}\n@media (prefers-reduced-motion: reduce) {\n  .${id}, .${id} > span { animation-duration: ${num(speed * 3 / 1000, 3)}s; }\n}`;
    const svg = cssPreview(`.gk-stage{display:flex;align-items:center;justify-content:center}${css.replace(/\n\s*/g, ' ')}`, html, { title: `${style} loader`, width: 160, height: 120, background: '#ffffff' });
    return { text: `${html}\n\n${css}`, data: { html, css, svg } };
  },
};

// ------------------------------------------------------------------ gradient text

/** Split a list of colours on commas and spaces outside parentheses; anything left over is reported, not dropped. */
function colourList(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(') depth++;
    if (ch === ')' && --depth < 0) throw new ToolError(`"${text.trim()}" has a ) without its (`);
    if (depth === 0 && (ch === ',' || /\s/.test(ch))) { if (current) out.push(current); current = ''; continue; }
    current += ch;
  }
  if (depth !== 0) throw new ToolError(`"${text.trim()}" has a ( that is never closed`);
  if (current) out.push(current);
  return out;
}

export const gradientText: Engine = {
  id: 'gradient-text',
  params: {
    colors: { type: 'string', description: 'Two or more colours, separated by commas or spaces.', default: '#6366f1, #ec4899' },
    angle: { type: 'number', description: 'Direction of the gradient in degrees (90 is left to right).', default: 90 },
    type: { type: 'enum', values: ['linear', 'radial', 'conic'], description: 'Gradient shape.', default: 'linear' },
    text: { type: 'string', description: 'Sample text for the preview and HTML.', default: 'Gradient text' },
    animate: { type: 'boolean', description: 'Slide the gradient slowly across the text.', default: false },
    name: { type: 'string', description: 'Class name.', default: 'gradient-text' },
  },
  run({ colors, angle, type, text, animate, name }) {
    const id = className(name, 'gradient-text');
    if (!Number.isFinite(angle) || Math.abs(angle) > 360) throw new ToolError('angle must be from -360 to 360 degrees');
    const stops = colourList(String(colors)).map((c) => (namedColor(c) && /^[a-z]+$/i.test(c) ? namedColor(c)!.hex : colour(c, 'colour')));
    if (stops.length < 2) throw new ToolError('Give at least two colours, such as #6366f1, #ec4899');
    const all = animate ? [...stops, stops[0]!] : stops;
    const image = type === 'linear' ? `linear-gradient(${num(angle, 2)}deg, ${all.join(', ')})` : type === 'radial' ? `radial-gradient(circle, ${all.join(', ')})` : `conic-gradient(from ${num(angle, 2)}deg, ${[...all, ...(animate ? [] : [all[0]!])].join(', ')})`;
    const declarations: [string, string | undefined][] = [
      ['color', stops[0]],
      ['background-image', image],
      ['background-size', animate ? '200% auto' : undefined],
      ['-webkit-background-clip', 'text'],
      ['background-clip', 'text'],
      ['-webkit-text-fill-color', 'transparent'],
      ['animation', animate ? `${id}-shift 4s linear infinite` : undefined],
    ];
    let css = `/* color is the fallback where background-clip: text is not supported. */\n${rule(`.${id}`, declarations)}`;
    if (animate) css += `\n@keyframes ${id}-shift {\n  to { background-position: 200% center; }\n}\n${REDUCED(`.${id}`)}`;
    const html = `<h1 class="${id}">${escapeXml(text)}</h1>`;
    const svg = cssPreview(`.gk-stage{display:flex;align-items:center;justify-content:center;background:#ffffff}.${id}{font:800 40px system-ui,sans-serif;margin:0;text-align:center}${css.replace(/\/\*.*?\*\//, '').replace(/\n\s*/g, ' ')}`, html, { title: 'Gradient text preview', width: 360, height: 120 });
    return { text: `${css}\n\n${html}`, data: { css, html, svg } };
  },
};

// ------------------------------------------------------------------ filters

/**
 * cos and sin of an angle in degrees, from + - * / only. Browsers' Math.sin and Math.cos differ in the last bit from
 * Node's (and from each other), and the seeded tint search amplifies one bit into a different filter; plain arithmetic
 * is the same everywhere, so a seed gives the same filter in every browser and on the command line.
 */
function cosSinDegrees(degrees: number): [number, number] {
  let d = degrees % 360;
  if (d < 0) d += 360;
  // Fold into a quarter turn, then [0, 45] degrees, where the series below converge fast.
  const quadrant = Math.floor(d / 90);
  let rest = d - quadrant * 90;
  const swap = rest > 45;
  if (swap) rest = 90 - rest;
  const x = (rest * 3.141592653589793) / 180;
  const x2 = x * x;
  let c = 1, s = x, termC = 1, termS = x;
  for (let n = 1; n <= 12; n++) {
    termC = (-termC * x2) / ((2 * n - 1) * (2 * n));
    termS = (-termS * x2) / ((2 * n) * (2 * n + 1));
    c += termC;
    s += termS;
  }
  let [cos, sin] = swap ? [s, c] : [c, s];
  for (let q = 0; q < quadrant; q++) [cos, sin] = [-sin, cos];
  return [cos, sin];
}

/** Apply a CSS filter chain (Filter Effects spec matrices) to an RGB colour in 0-255. */
function applyFilters(rgb: [number, number, number], f: { invert: number; sepia: number; saturate: number; hueRotate: number; brightness: number; contrast: number }): [number, number, number] {
  let [r, g, b] = rgb;
  const clamp = (v: number) => Math.min(255, Math.max(0, v));
  const matrix = (m: number[]) => { [r, g, b] = [clamp(r * m[0]! + g * m[1]! + b * m[2]!), clamp(r * m[3]! + g * m[4]! + b * m[5]!), clamp(r * m[6]! + g * m[7]! + b * m[8]!)]; };
  const linear = (slope: number, intercept: number) => { [r, g, b] = [r, g, b].map((v) => clamp(v * slope + intercept * 255)) as [number, number, number]; };
  linear(1 - 2 * f.invert / 100, f.invert / 100);
  const s = f.sepia / 100;
  matrix([0.393 + 0.607 * (1 - s), 0.769 - 0.769 * (1 - s), 0.189 - 0.189 * (1 - s), 0.349 - 0.349 * (1 - s), 0.686 + 0.314 * (1 - s), 0.168 - 0.168 * (1 - s), 0.272 - 0.272 * (1 - s), 0.534 - 0.534 * (1 - s), 0.131 + 0.869 * (1 - s)]);
  const sat = f.saturate / 100;
  matrix([0.213 + 0.787 * sat, 0.715 - 0.715 * sat, 0.072 - 0.072 * sat, 0.213 - 0.213 * sat, 0.715 + 0.285 * sat, 0.072 - 0.072 * sat, 0.213 - 0.213 * sat, 0.715 - 0.715 * sat, 0.072 + 0.928 * sat]);
  const [cos, sin] = cosSinDegrees(f.hueRotate);
  matrix([0.213 + cos * 0.787 - sin * 0.213, 0.715 - cos * 0.715 - sin * 0.715, 0.072 - cos * 0.072 + sin * 0.928, 0.213 - cos * 0.213 + sin * 0.143, 0.715 + cos * 0.285 + sin * 0.14, 0.072 - cos * 0.072 - sin * 0.283, 0.213 - cos * 0.213 - sin * 0.787, 0.715 - cos * 0.715 + sin * 0.715, 0.072 + cos * 0.928 + sin * 0.072]);
  linear(f.brightness / 100, 0);
  linear(f.contrast / 100, -(0.5 * f.contrast / 100) + 0.5);
  return [r, g, b];
}

function hsl([r, g, b]: number[]): [number, number, number] {
  const [rn, gn, bn] = [r! / 255, g! / 255, b! / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l * 100];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === rn ? (gn - bn) / d + (gn < bn ? 6 : 0) : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
  return [h * 60, s * 100, l * 100];
}

const FILTER_KEYS = ['invert', 'sepia', 'saturate', 'hueRotate', 'brightness', 'contrast'] as const;
type FilterSet = Record<(typeof FILTER_KEYS)[number], number>;

/** Search for a filter chain that turns black into the target colour (simultaneous perturbation search, seeded). */
function solveTint(target: Rgba, seed: string): { filters: FilterSet; loss: number } {
  const random = randomSource(seed || 'tint');
  const goal = [target.r, target.g, target.b] as [number, number, number];
  const goalHsl = hsl(goal);
  const toSet = (v: number[]): FilterSet => ({ invert: v[0]!, sepia: v[1]!, saturate: v[2]!, hueRotate: v[3]! * 3.6, brightness: v[4]!, contrast: v[5]! });
  const loss = (v: number[]) => {
    const out = applyFilters([0, 0, 0], toSet(v));
    const h = hsl(out);
    return Math.abs(out[0] - goal[0]) + Math.abs(out[1] - goal[1]) + Math.abs(out[2] - goal[2])
      + Math.abs(h[0] - goalHsl[0]) / 3.6 + Math.abs(h[1] - goalHsl[1]) + Math.abs(h[2] - goalHsl[2]);
  };
  const fix = (value: number, i: number) => {
    const max = i === 2 ? 7500 : i === 4 || i === 5 ? 200 : 100;
    if (i === 3) return ((value % max) + max) % max;
    return Math.min(max, Math.max(0, value));
  };
  const spsa = (A: number, a: number[], c: number, start: number[], iterations: number) => {
    const [alpha, gamma] = [1, 1 / 6];
    let best = start.slice();
    let bestLoss = Infinity;
    const values = start.slice();
    for (let k = 0; k < iterations; k++) {
      const ck = c / (k + 1) ** gamma;
      const delta = values.map(() => (random() > 0.5 ? 1 : -1));
      const high = values.map((v, i) => v + ck * delta[i]!);
      const low = values.map((v, i) => v - ck * delta[i]!);
      const diff = loss(high) - loss(low);
      for (let i = 0; i < values.length; i++) {
        const g = (diff / (2 * ck)) * delta[i]!;
        values[i] = fix(values[i]! - (a[i]! / (A + k + 1) ** alpha) * g, i);
      }
      const current = loss(values);
      if (current < bestLoss) { best = values.slice(); bestLoss = current; }
    }
    return { values: best, loss: bestLoss };
  };
  // Several attempts from the same start with fresh random steps; keep the best.
  let pick = { values: [50, 20, 3750, 50, 100, 100], loss: Infinity };
  for (let attempt = 0; attempt < 12 && pick.loss > 1; attempt++) {
    const wide = spsa(5, [60, 180, 18000, 600, 1.2, 1.2], 15, [50, 20, 3750, 50, 100, 100], 1000);
    const scale = wide.loss + 1;
    const narrow = spsa(wide.loss, [0.25 * scale, 0.25 * scale, scale, 0.25 * scale, 0.2 * scale, 0.2 * scale], 2, wide.values, 500);
    const best = narrow.loss < wide.loss ? narrow : wide;
    if (best.loss < pick.loss) pick = best;
  }
  return { filters: toSet(pick.values), loss: pick.loss };
}

export const cssFilter: Engine = {
  id: 'css-filter',
  params: {
    mode: { type: 'enum', values: ['build', 'tint'], description: 'build writes a filter from the values below; tint finds a filter that recolours a black icon or SVG to the target colour.', default: 'build' },
    blur: { type: 'number', description: 'Blur radius in pixels.', default: 0 },
    brightness: { type: 'number', description: 'Brightness in percent (100 is unchanged).', default: 100 },
    contrast: { type: 'number', description: 'Contrast in percent (100 is unchanged).', default: 100 },
    grayscale: { type: 'number', description: 'Greyscale in percent.', default: 0 },
    hueRotate: { type: 'number', description: 'Hue rotation in degrees.', default: 0 },
    invert: { type: 'number', description: 'Invert in percent.', default: 0 },
    opacity: { type: 'number', description: 'Opacity in percent (100 is opaque).', default: 100 },
    saturate: { type: 'number', description: 'Saturation in percent (100 is unchanged).', default: 100 },
    sepia: { type: 'number', description: 'Sepia in percent.', default: 0 },
    target: { type: 'string', description: 'For tint: the colour to reach.', default: '#e11d48' },
    seed: { type: 'string', description: 'For tint: the search is random; the same seed gives the same filter. Try another seed if the match is poor.', default: '' },
  },
  run(args) {
    if (args.mode === 'tint') {
      const goal = parseColor(args.target, 'target');
      if (goal.a === 0) throw new ToolError('target is fully transparent, so there is no colour to tint to; to hide the icon, use opacity: 0 or visibility: hidden');
      const { filters, loss } = solveTint(goal, String(args.seed));
      // The colour search is for the opaque colour; a see-through target gets an opacity() step on the end.
      const alpha = goal.a < 1 ? Math.round(goal.a * 100) : 100;
      const value = `brightness(0) saturate(100%) invert(${Math.round(filters.invert)}%) sepia(${Math.round(filters.sepia)}%) saturate(${Math.round(filters.saturate)}%) hue-rotate(${Math.round(filters.hueRotate)}deg) brightness(${Math.round(filters.brightness)}%) contrast(${Math.round(filters.contrast)}%)${alpha < 100 ? ` opacity(${alpha}%)` : ''}`;
      const rounded = { invert: Math.round(filters.invert), sepia: Math.round(filters.sepia), saturate: Math.round(filters.saturate), hueRotate: Math.round(filters.hueRotate), brightness: Math.round(filters.brightness), contrast: Math.round(filters.contrast) };
      const result = applyFilters([0, 0, 0], rounded);
      const got = toHex({ r: result[0], g: result[1], b: result[2], a: alpha / 100 });
      const quality = loss < 1 ? 'near exact' : loss < 5 ? 'very close' : loss < 15 ? 'close' : 'rough; try another seed';
      const css = `filter: ${value};`;
      const svg = cssPreview(`.gk-stage{display:flex;gap:24px;align-items:center;justify-content:center;background:#ffffff}.sw{width:80px;height:80px;border-radius:12px}.a{background:${toHex(goal)}}.b{background:#000;filter:${value}}figure{margin:0;text-align:center;font-size:12px;color:#475569}`, '<figure><div class="sw a"></div>target</figure><figure><div class="sw b"></div>result</figure>', { title: 'Target and filtered colour', width: 240, height: 130 });
      return { text: `${css}\n\ngives ${got} for target ${toHex(goal)} (${quality}, loss ${num(loss, 2)})\nThe leading brightness(0) saturate(100%) makes any icon black first.`, data: { css, value, result: got, loss: Number(num(loss, 3)), svg } };
    }
    const ranges: [string, number, number, number, string][] = [
      ['blur', args.blur, 0, 100, 'px'], ['brightness', args.brightness, 0, 500, '%'], ['contrast', args.contrast, 0, 500, '%'], ['grayscale', args.grayscale, 0, 100, '%'],
      ['hue-rotate', args.hueRotate, -360, 360, 'deg'], ['invert', args.invert, 0, 100, '%'], ['opacity', args.opacity, 0, 100, '%'], ['saturate', args.saturate, 0, 1000, '%'], ['sepia', args.sepia, 0, 100, '%'],
    ];
    const neutral: Record<string, number> = { blur: 0, brightness: 100, contrast: 100, grayscale: 0, 'hue-rotate': 0, invert: 0, opacity: 100, saturate: 100, sepia: 0 };
    const parts: string[] = [];
    for (const [fn, value, min, max, unit] of ranges) {
      if (!(value >= min && value <= max)) throw new ToolError(`${fn} must be from ${min} to ${max}`);
      if (value !== neutral[fn]) parts.push(`${fn}(${num(value, 2)}${unit})`);
    }
    const value = parts.length ? parts.join(' ') : 'none';
    const css = `filter: ${value};`;
    const svg = cssPreview(`.gk-stage{display:flex;align-items:center;justify-content:center}.ph{width:200px;height:120px;border-radius:10px;background:linear-gradient(120deg,#f59e0b,#ef4444 40%,#3b82f6 70%,#10b981);filter:${value}}`, '<div class="ph"></div>', { title: 'Filter preview', width: 240, height: 150 });
    return { text: css, data: { css, value, svg } };
  },
};

// ------------------------------------------------------------------ scrollbars

export const cssScrollbar: Engine = {
  id: 'css-scrollbar',
  params: {
    width: { type: 'number', description: 'Scrollbar thickness in pixels for Chrome, Edge and Safari (4-24). Firefox offers only thin or auto.', default: 10 },
    thumb: { type: 'string', description: 'Colour of the thumb (the part you drag): hex, rgb(), hsl(), a colour name or currentColor.', default: '#94a3b8' },
    thumbHover: { type: 'string', description: 'Thumb colour on hover. Empty darkens the thumb slightly.', default: '' },
    track: { type: 'string', description: 'Colour of the track; transparent lets the background show through.', default: '#f1f5f9' },
    radius: { type: 'number', description: 'Corner radius of the thumb in pixels.', default: 8 },
    scope: { type: 'string', description: 'Selector to style: html for the whole page, or a class such as .panel.', default: 'html' },
  },
  run({ width, thumb, thumbHover, track, radius, scope }) {
    if (!(width >= 4 && width <= 24)) throw new ToolError('width must be from 4 to 24 pixels');
    if (!(radius >= 0 && radius <= 24)) throw new ToolError('radius must be from 0 to 24 pixels');
    const selector = String(scope).trim() || 'html';
    if (!/^(html|body|:root|[.#]?[A-Za-z_-][\w-]*)$/.test(selector)) throw new ToolError('scope must be html, body or a single class or id such as .panel');
    const [thumbColour, trackColour] = [cssColour(thumb, 'thumb'), cssColour(track, 'track')];
    const [t, tr] = [thumbColour.css, trackColour.css];
    const base = thumbColour.rgba;
    // Darker, with the thumb's own opacity; currentColor cannot be darkened, so it stays.
    const hover = thumbHover.trim() ? cssColour(thumbHover, 'thumbHover').css : base ? toHex({ r: base.r * 0.8, g: base.g * 0.8, b: base.b * 0.8, a: base.a }) : t;
    // The track-coloured border insets the thumb; on a thin bar it would cover the thumb, so it shrinks.
    const inset = Math.max(0, Math.min(2, Math.floor((Math.round(width) - 4) / 2)));
    // A see-through track cannot paint the inset border, so the border is clear and the thumb's background stops inside it.
    const clear = inset > 0 && trackColour.rgba?.a !== 1;
    const inner = selector === 'html' || selector === ':root' ? '' : `${selector}`;
    const w = (part: string) => `${inner}::-webkit-scrollbar${part}`;
    const css = [
      '/* Firefox, and Chrome and Edge 121+ */',
      rule(selector, [['scrollbar-width', width <= 8 ? 'thin' : 'auto'], ['scrollbar-color', `${t} ${tr}`]]),
      '',
      '/* Safari, and older Chrome and Edge */',
      `@supports not (scrollbar-color: auto) {`,
      `  ${w('')} { width: ${Math.round(width)}px; height: ${Math.round(width)}px; }`,
      `  ${w('-track')} { background: ${tr}; }`,
      `  ${w('-thumb')} { background: ${t}; border-radius: ${Math.round(radius)}px;${!inset ? '' : clear ? ` border: ${inset}px solid transparent; background-clip: padding-box;` : ` border: ${inset}px solid ${tr};`} }`,
      // background-color, so the hover keeps the background-clip above.
      `  ${w('-thumb:hover')} { background${clear ? '-color' : ''}: ${hover}; }`,
      '}',
    ].join('\n');
    return { text: css, data: { css } };
  },
};

// ------------------------------------------------------------------ toggle switch

export const cssToggle: Engine = {
  id: 'css-toggle',
  params: {
    width: { type: 'number', description: 'Width of the switch in pixels (28-120). The height is a bit over half of it.', default: 48 },
    on: { type: 'string', description: 'Track colour when on.', default: '#16a34a' },
    off: { type: 'string', description: 'Track colour when off.', default: '#cbd5e1' },
    knob: { type: 'string', description: 'Knob colour.', default: '#ffffff' },
    label: { type: 'string', description: 'Visible label text next to the switch.', default: 'Notifications' },
    name: { type: 'string', description: 'Class name.', default: 'switch' },
  },
  run({ width, on, off, knob, label, name }) {
    const id = className(name, 'switch');
    if (!(width >= 28 && width <= 120)) throw new ToolError('width must be from 28 to 120 pixels');
    const w = Math.round(width);
    const h = Math.round(w * 0.56);
    const pad = Math.max(2, Math.round(h / 10));
    const k = h - pad * 2;
    const [onC, offC, knobC] = [colour(on, 'on'), colour(off, 'off'), colour(knob, 'knob')];
    // With no visible text the label gives the switch no name (WCAG 4.1.2), so the input gets one to replace.
    const named = String(label).trim() ? '' : ' aria-label="Toggle"';
    const html = `<label class="${id}">\n  <input type="checkbox" role="switch"${named}>\n  <span class="${id}__track" aria-hidden="true"></span>\n  ${named ? '<!-- Change aria-label to say what the switch turns on -->' : escapeXml(label)}\n</label>`;
    const css = `.${id} {\n  display: inline-flex;\n  align-items: center;\n  gap: 0.5em;\n  cursor: pointer;\n}\n.${id} input {\n  position: absolute;\n  opacity: 0;\n  width: 1px;\n  height: 1px;\n}\n.${id}__track {\n  position: relative;\n  flex: none;\n  width: ${w}px;\n  height: ${h}px;\n  border-radius: ${h}px;\n  background: ${offC};\n  transition: background-color 0.2s;\n}\n.${id}__track::after {\n  content: "";\n  position: absolute;\n  top: ${pad}px;\n  left: ${pad}px;\n  width: ${k}px;\n  height: ${k}px;\n  border-radius: 50%;\n  background: ${knobC};\n  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);\n  transition: transform 0.2s;\n}\n.${id} input:checked + .${id}__track {\n  background: ${onC};\n}\n.${id} input:checked + .${id}__track::after {\n  transform: translateX(${w - k - pad * 2}px);\n}\n.${id} input:focus-visible + .${id}__track {\n  outline: 2px solid ${onC};\n  outline-offset: 2px;\n}\n@media (prefers-reduced-motion: reduce) {\n  .${id}__track, .${id}__track::after { transition: none; }\n}`;
    const previewHtml = `<div style="display:flex;flex-direction:column;gap:16px">${html.replace(/(role="switch"[^>]*)>/, '$1 checked="checked"/>').replace(/\n\s*/g, '')}${html.replace(/(role="switch"[^>]*)>/, '$1/>').replace(/\n\s*/g, '')}</div>`;
    const svg = cssPreview(`.gk-stage{display:flex;align-items:center;justify-content:center;background:#fff}${css.replace(/\n\s*/g, ' ')}`, previewHtml, { title: 'Switch on and off', width: 240, height: 140 });
    return { text: `${html}\n\n${css}`, data: { html, css, svg } };
  },
};

// ------------------------------------------------------------------ triangles

const DIRECTIONS = ['up', 'down', 'left', 'right', 'up-left', 'up-right', 'down-left', 'down-right'] as const;

export const cssTriangle: Engine = {
  id: 'css-triangle',
  params: {
    direction: { type: 'enum', values: DIRECTIONS, description: 'Which way the point faces.', default: 'up' },
    width: { type: 'number', description: 'Width in pixels.', default: 40 },
    height: { type: 'number', description: 'Height in pixels.', default: 30 },
    color: { type: 'string', description: 'Fill colour.', default: '#4f46e5' },
    method: { type: 'enum', values: ['border', 'clip-path'], description: 'border uses the classic transparent-border trick and works everywhere; clip-path is simpler, and you can swap its background for a gradient or image afterwards.', default: 'border', asWritten: true },
    name: { type: 'string', description: 'Class name.', default: 'triangle' },
  },
  run({ direction, width, height, color, method, name }) {
    const id = className(name, 'triangle');
    if (!(width > 0 && width <= 2000) || !(height > 0 && height <= 2000)) throw new ToolError('width and height must be from 1 to 2000 pixels');
    const c = colour(color, 'color');
    const [w, h] = [num(width, 2), num(height, 2)];
    const [hw, hh] = [num(width / 2, 2), num(height / 2, 2)];
    let declarations: [string, string][];
    if (method === 'clip-path') {
      const polygons: Record<string, string> = {
        up: '50% 0, 100% 100%, 0 100%', down: '0 0, 100% 0, 50% 100%', left: '0 50%, 100% 0, 100% 100%', right: '0 0, 100% 50%, 0 100%',
        'up-left': '0 0, 100% 0, 0 100%', 'up-right': '0 0, 100% 0, 100% 100%', 'down-left': '0 0, 100% 100%, 0 100%', 'down-right': '100% 0, 100% 100%, 0 100%',
      };
      declarations = [['width', `${w}px`], ['height', `${h}px`], ['background', c], ['clip-path', `polygon(${polygons[direction]})`]];
    } else {
      const t = 'transparent';
      const borders: Record<string, [string, string][]> = {
        up: [['border-left', `${hw}px solid ${t}`], ['border-right', `${hw}px solid ${t}`], ['border-bottom', `${h}px solid ${c}`]],
        down: [['border-left', `${hw}px solid ${t}`], ['border-right', `${hw}px solid ${t}`], ['border-top', `${h}px solid ${c}`]],
        left: [['border-top', `${hh}px solid ${t}`], ['border-bottom', `${hh}px solid ${t}`], ['border-right', `${w}px solid ${c}`]],
        right: [['border-top', `${hh}px solid ${t}`], ['border-bottom', `${hh}px solid ${t}`], ['border-left', `${w}px solid ${c}`]],
        'up-left': [['border-top', `${h}px solid ${c}`], ['border-right', `${w}px solid ${t}`]],
        'up-right': [['border-top', `${h}px solid ${c}`], ['border-left', `${w}px solid ${t}`]],
        'down-left': [['border-bottom', `${h}px solid ${c}`], ['border-right', `${w}px solid ${t}`]],
        'down-right': [['border-bottom', `${h}px solid ${c}`], ['border-left', `${w}px solid ${t}`]],
      };
      declarations = [['width', '0'], ['height', '0'], ...borders[direction]!];
    }
    const css = rule(`.${id}`, declarations);
    const svg = cssPreview(`.gk-stage{display:flex;align-items:center;justify-content:center;background:#fff}${css.replace(/\n\s*/g, ' ')}`, `<div class="${id}"></div>`, { title: `Triangle pointing ${direction}`, width: Math.max(120, Math.min(400, width + 40)), height: Math.max(100, Math.min(400, height + 40)) });
    return { text: css, data: { css, svg } };
  },
};

// ------------------------------------------------------------------ specificity

type Spec = [number, number, number];

const LEGACY_PSEUDO_ELEMENTS = new Set(['before', 'after', 'first-line', 'first-letter']);

/** Split on commas that are not inside brackets or parentheses. */
function splitTop(text: string, separator = ','): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  let quote = '';
  for (const ch of text) {
    if (quote) { current += ch; if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === separator && depth === 0) { parts.push(current.trim()); current = ''; } else current += ch;
  }
  if (depth !== 0 || quote) throw new ToolError(`Unbalanced brackets or quotes in "${text.trim()}"`);
  parts.push(current.trim());
  return parts;
}

const add = (a: Spec, b: Spec): Spec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const compare = (a: Spec, b: Spec) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const maxOf = (list: string[]): Spec => list.map(specificity).reduce((best, s) => (compare(s, best) > 0 ? s : best), [0, 0, 0] as Spec);

/** Selectors Level 4 specificity of one complex selector. */
export function specificity(selector: string): Spec {
  let total: Spec = [0, 0, 0];
  const s = selector.trim();
  if (s === '') throw new ToolError('Empty selector');
  let i = 0;
  // An escape is a backslash and one character, or 1-6 hex digits and one optional white space
  // (CSS Syntax 3, 4.3.7): in .\31 23 the space ends the escape, so the class is "123".
  const readName = () => {
    const m = /^(?:\\[0-9a-fA-F]{1,6}(?:\r\n|[ \t\n\r\f])?|\\[^\n\r\f0-9a-fA-F]|[\w -￿-])+/.exec(s.slice(i));
    if (!m) throw new ToolError(`Unexpected "${s[i]}" in "${s}"`);
    i += m[0].length;
    return m[0];
  };
  const readArgs = () => {
    let depth = 0;
    const startAt = i + 1;
    for (; i < s.length; i++) {
      if (s[i] === '(') depth++;
      if (s[i] === ')' && --depth === 0) { i++; return s.slice(startAt, i - 1); }
    }
    throw new ToolError(`Missing ) in "${s}"`);
  };
  while (i < s.length) {
    const ch = s[i]!;
    if (/[\s>+~]/.test(ch) || (ch === '|' && s[i + 1] === '|')) { i += ch === '|' ? 2 : 1; continue; }
    if (ch === '#') { i++; readName(); total = add(total, [1, 0, 0]); continue; }
    if (ch === '.') { i++; readName(); total = add(total, [0, 1, 0]); continue; }
    if (ch === '[') { const end = s.indexOf(']', i); if (end < 0) throw new ToolError(`Missing ] in "${s}"`); i = end + 1; total = add(total, [0, 1, 0]); continue; }
    if (ch === '*') { i++; if (s[i] === '|') i++; continue; }
    if (ch === '&') { i++; continue; }
    if (ch === ':') {
      const element = s[i + 1] === ':';
      i += element ? 2 : 1;
      const fn = readName().toLowerCase();
      const args = s[i] === '(' ? readArgs() : null;
      if (element || LEGACY_PSEUDO_ELEMENTS.has(fn)) {
        // ::slotted(x), ::part() and ::highlight() count as a pseudo-element; slotted also adds its argument.
        total = add(total, [0, 0, 1]);
        if (fn === 'slotted' && args) total = add(total, maxOf(splitTop(args)));
        continue;
      }
      if (fn === 'where') continue;
      if (args !== null && ['is', 'not', 'has', 'matches', '-webkit-any', '-moz-any'].includes(fn)) { total = add(total, maxOf(splitTop(args))); continue; }
      if (args !== null && (fn === 'nth-child' || fn === 'nth-last-child')) {
        const of = /\bof\s+(.+)$/i.exec(args);
        total = add(total, [0, 1, 0]);
        if (of) total = add(total, maxOf(splitTop(of[1]!)));
        continue;
      }
      if (fn === 'host' || fn === 'host-context') { total = add(total, [0, 1, 0]); if (args) total = add(total, maxOf(splitTop(args))); continue; }
      total = add(total, [0, 1, 0]);
      continue;
    }
    if (ch === '|') { i++; continue; }
    readName();
    if (s[i] === '|' && s[i + 1] !== '|') { i++; if (s[i] === '*') { i++; continue; } readName(); }
    total = add(total, [0, 0, 1]);
  }
  return total;
}

/** At-rules whose blocks hold more rules, so their selectors are read. */
const GROUPING_RULE = /^@(media|supports|layer|container|scope|starting-style|document|-moz-document)\b/i;

/**
 * The selectors in a list or a stylesheet: each rule's prelude, read inside @media, @supports, @layer and
 * @container too. Declaration blocks and other at-rules (@font-face, @keyframes, @import) are skipped.
 */
function selectorsOf(text: string): string[] {
  const out: string[] = [];
  const take = (part: string) => { for (const line of part.split(/\r?\n/)) if (line.trim()) out.push(...splitTop(line).filter(Boolean)); };
  let prelude = '';
  let quote = '';
  let skip = 0; // depth inside a block that holds no selectors
  for (const ch of text.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (quote || ch === '"' || ch === "'") {
      if (!skip) prelude += ch;
      quote = quote ? (ch === quote ? '' : quote) : ch;
      continue;
    }
    if (skip) { if (ch === '{') skip++; else if (ch === '}') skip--; continue; }
    if (ch === '{') {
      const head = prelude.trim();
      prelude = '';
      if (!head.startsWith('@')) take(head);
      if (!GROUPING_RULE.test(head)) skip = 1;
    } else if (ch === '}') prelude = '';
    else if (ch === ';' && prelude.trim().startsWith('@')) prelude = '';
    else prelude += ch;
  }
  take(prelude);
  return out;
}

export const cssSpecificity: Engine = {
  id: 'css-specificity',
  params: {
    input: { type: 'text', description: 'CSS selectors, one per line. A selector list (a, b) is split into its parts. Whole rules or a stylesheet are fine: only the selectors before { are read, including those inside @media, @supports, @layer and @container.', required: true },
    sort: { type: 'boolean', description: 'Sort from highest to lowest specificity.', default: true },
  },
  run({ input, sort }) {
    const selectors = selectorsOf(String(input));
    if (selectors.length === 0) throw new ToolError('Enter at least one selector');
    const rows = selectors.map((selector, order) => ({ selector, specificity: specificity(selector), order }));
    if (sort) rows.sort((a, b) => compare(b.specificity, a.specificity) || a.order - b.order);
    const width = Math.max(...rows.map((r) => r.specificity.join(',').length));
    const text = rows.map((r) => `${r.specificity.join(',').padEnd(width)}  ${r.selector}`).join('\n');
    const note = '\n\n(ids, classes/attributes/pseudo-classes, elements/pseudo-elements). Inline styles beat all of these, and !important beats inline styles.';
    return { text: text + note, data: { selectors: rows.map(({ selector, specificity: s }) => ({ selector, specificity: s, value: `${s[0]},${s[1]},${s[2]}` })) } };
  },
};
