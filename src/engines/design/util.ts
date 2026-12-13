import { ToolError } from '../../registry.ts';

/** A colour as 0-255 channels (not yet rounded) and 0-1 alpha. */
export interface Rgba { r: number; g: number; b: number; a: number }

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Round after removing binary floating-point noise, so exact halves and wholes behave. */
export const round = (value: number, places = 0): number => {
  if (!Number.isFinite(value)) throw new ToolError('A value is too large (or not a number) to write out; check that the inputs are in a sensible range');
  const factor = 10 ** places;
  // A value this large has no decimals left to round (and scaling it up would overflow).
  if (!Number.isFinite(value * factor)) return value;
  const result = Math.round(Number((value * factor).toFixed(6))) / factor;
  return result === 0 ? 0 : result;
};

/** A number as CSS text: at most `places` decimals, no trailing zeros. */
export const num = (value: number, places = 3): string => String(round(value, places));

const COLOR_HELP = 'use hex (#36c, #3366cc, #3366cc80), rgb(51, 102, 204) or hsl(220, 60%, 50%)';

function channel(token: string, what: string): number {
  const percent = token.endsWith('%');
  const value = Number(percent ? token.slice(0, -1) : token);
  if (token === '' || !Number.isFinite(value)) throw new ToolError(`"${token}" is not a valid ${what}; ${COLOR_HELP}`);
  return percent ? value / 100 : value;
}

function alphaOf(token: string | undefined): number {
  if (token === undefined) return 1;
  return clamp(channel(token, 'alpha value'), 0, 1);
}

export function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  const hue = ((h % 360) + 360) % 360;
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - chroma / 2;
  const sector = Math.floor(hue / 60);
  const [r, g, b] = sector === 0 ? [chroma, x, 0] : sector === 1 ? [x, chroma, 0] : sector === 2 ? [0, chroma, x]
    : sector === 3 ? [0, x, chroma] : sector === 4 ? [x, 0, chroma] : [chroma, 0, x];
  return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
}

/** Hue in degrees [0, 360), saturation and lightness in [0, 1]. */
export function rgbToHsl({ r, g, b }: { r: number; g: number; b: number }): { h: number; s: number; l: number } {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const l = (max + min) / 2;
  const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));
  return { h: hueOf(rn, gn, bn, max, delta), s, l };
}

export function hueOf(rn: number, gn: number, bn: number, max: number, delta: number): number {
  if (delta === 0) return 0;
  const h = max === rn ? ((gn - bn) / delta) % 6 : max === gn ? (bn - rn) / delta + 2 : (rn - gn) / delta + 4;
  return ((h * 60) + 360) % 360;
}

/** Parse a hex, rgb()/rgba() or hsl()/hsla() colour. Named colours are not accepted. */
export function parseColor(text: string, label = 'colour'): Rgba {
  const input = text.trim().toLowerCase();
  const hex = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(input);
  if (hex) {
    let digits = hex[1]!;
    if (digits.length <= 4) digits = [...digits].map((ch) => ch + ch).join('');
    const part = (at: number) => parseInt(digits.slice(at, at + 2), 16);
    return { r: part(0), g: part(2), b: part(4), a: digits.length === 8 ? part(6) / 255 : 1 };
  }
  const fn = /^(rgb|hsl)a?\(([^()]*)\)$/.exec(input);
  if (!fn) throw new ToolError(`Cannot read ${label} "${text.trim()}"; ${COLOR_HELP}`);
  const tokens = fn[2]!.split(/[\s,/]+/).filter(Boolean);
  if (tokens.length !== 3 && tokens.length !== 4) throw new ToolError(`${label} "${text.trim()}" needs 3 channels and an optional alpha; ${COLOR_HELP}`);
  const a = alphaOf(tokens[3]);
  if (fn[1] === 'rgb') {
    const [r, g, b] = tokens.slice(0, 3).map((token) => clamp(token.endsWith('%') ? channel(token, 'RGB channel') * 255 : channel(token, 'RGB channel'), 0, 255));
    return { r: r!, g: g!, b: b!, a };
  }
  const h = channel(tokens[0]!.replace(/deg$/, ''), 'hue');
  const unit = (token: string) => clamp(channel(token.endsWith('%') ? token : `${token}%`, 'percentage'), 0, 1);
  return { ...hslToRgb(h, unit(tokens[1]!), unit(tokens[2]!)), a };
}

const hexPair = (value: number) => round(clamp(value, 0, 255)).toString(16).padStart(2, '0');

/** `#rrggbb`, or `#rrggbbaa` when the colour is not opaque. */
export const toHex = (c: Rgba): string => `#${hexPair(c.r)}${hexPair(c.g)}${hexPair(c.b)}${c.a < 1 ? hexPair(c.a * 255) : ''}`;

/** `rgb(r, g, b)`, or `rgba(r, g, b, a)` when the colour is not opaque. */
export function toRgbString(c: Rgba): string {
  const channels = `${round(c.r)}, ${round(c.g)}, ${round(c.b)}`;
  return c.a < 1 ? `rgba(${channels}, ${num(c.a)})` : `rgb(${channels})`;
}

/** Reject text that could break out of a CSS declaration; anything else is passed through as a CSS value. */
export function cssValue(text: string, label: string): string {
  const value = text.trim();
  if (value === '' || /[;{}<>"\\]|\/\*/.test(value)) throw new ToolError(`${label} must be a plain CSS value such as #1e293b or rgb(0 0 0 / 0.5)`);
  return value;
}

export function inRange(label: string, value: number, min: number, max: number, whole = false): number {
  if (value < min || value > max || (whole && !Number.isInteger(value))) {
    throw new ToolError(`${label} must be a ${whole ? 'whole ' : ''}number from ${min} to ${max}`);
  }
  return value;
}

export const escapeXml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Split a list given one item per line; a single line may use commas (outside parentheses) instead. */
export function splitList(input: string): string[] {
  const lines = input.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length !== 1) return lines;
  const items: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of lines[0]!) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { items.push(current.trim()); current = ''; } else current += ch;
  }
  items.push(current.trim());
  return items.filter(Boolean);
}

/** Random numbers in [0, 1): repeatable when a seed is given, otherwise from `crypto.getRandomValues`. */
export function randomSource(seed: string): () => number {
  if (seed === '') {
    return () => {
      const buffer = new Uint32Array(1);
      crypto.getRandomValues(buffer);
      return buffer[0]! / 0x100000000;
    };
  }
  let state = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(seed)) state = Math.imul(state ^ byte, 0x01000193) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}
