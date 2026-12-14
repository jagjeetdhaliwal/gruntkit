import { ToolError } from '../../registry.ts';
import { namedColor } from './named.ts';
import { fromLab, fromOklab, fromP3, fromPolar, fromSrgbLinear, fromXyz50, fromXyz65 } from './spaces.ts';

/** A colour as 0-255 channels (not yet rounded) and 0-1 alpha; `clipped` when it was outside sRGB. */
export interface Rgba { r: number; g: number; b: number; a: number; clipped?: boolean }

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

const COLOR_HELP = 'use hex (#36c, #3366cc, #3366cc80), a CSS name (navy), rgb(51 102 204 / 0.5), hsl(220 60% 50%), hwb(220 20% 20%), oklch(62.8% 0.26 29), oklab(), lab(), lch() or color(display-p3 1 0 0)';

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/;

/** A channel: a number, or a percentage of `full`; `none` counts as 0. */
function channel(token: string, what: string, full: number): number {
  if (token === 'none') return 0;
  const percent = token.endsWith('%');
  const digits = percent ? token.slice(0, -1) : token;
  if (!NUMBER.test(digits)) throw new ToolError(`"${token}" is not a valid ${what}; ${COLOR_HELP}`);
  return percent ? (Number(digits) / 100) * full : Number(digits);
}

const HUE_UNITS: Record<string, number> = { '': 1, deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 };

/** A hue in degrees, from a number or an angle in deg, grad, rad or turn. */
function hue(token: string): number {
  if (token === 'none') return 0;
  const unit = /[a-z]*$/.exec(token)![0];
  const scale = HUE_UNITS[unit];
  if (scale === undefined || !NUMBER.test(token.slice(0, token.length - unit.length))) throw new ToolError(`"${token}" is not a valid hue; give degrees (220 or 220deg), turn, rad or grad`);
  return Number(token.slice(0, token.length - unit.length)) * scale;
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

/**
 * Parse a CSS colour: hex, rgb()/rgba(), hsl()/hsla(), hwb(), lab(), lch(), oklab(), oklch() or
 * color() in srgb, srgb-linear, display-p3, xyz-d50 or xyz-d65. Colours outside sRGB are clipped
 * to it, and `clipped` says so. Named colours are read by readCssColor.
 */
export function parseColor(text: string, label = 'colour'): Rgba {
  const input = text.trim().toLowerCase();
  const shown = text.trim();
  const hex = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(input);
  if (hex) {
    let digits = hex[1]!;
    if (digits.length <= 4) digits = [...digits].map((ch) => ch + ch).join('');
    const part = (at: number) => parseInt(digits.slice(at, at + 2), 16);
    return { r: part(0), g: part(2), b: part(4), a: digits.length === 8 ? part(6) / 255 : 1 };
  }
  const fn = /^([a-z-]+)\(([^()]*)\)$/.exec(input);
  if (!fn) throw new ToolError(`Cannot read ${label} "${shown}"; ${COLOR_HELP}`);
  const name = fn[1]!;
  if (!/^(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)$/.test(name)) throw new ToolError(`Cannot read ${label} "${shown}": ${name}() is not a colour function; ${COLOR_HELP}`);
  const body = fn[2]!.trim();
  const needs = `${label} "${shown}" needs 3 channels and an optional alpha; ${COLOR_HELP}`;
  let tokens: string[];
  let alphaToken: string | undefined;
  if (body.includes(',')) {
    // The older comma form exists only for rgb() and hsl(), and has no slash.
    if (!/^(rgba?|hsla?)$/.test(name) || body.includes('/')) throw new ToolError(`${label} "${shown}" mixes commas with the space-separated form; ${COLOR_HELP}`);
    const parts = body.split(',').map((part) => part.trim());
    if (parts.length !== 3 && parts.length !== 4) throw new ToolError(needs);
    if (parts.some((part) => part === '' || /\s/.test(part))) throw new ToolError(`${label} "${shown}" has an empty or doubled value between commas; ${COLOR_HELP}`);
    tokens = parts.slice(0, 3);
    alphaToken = parts[3];
  } else {
    const [main, after, extra] = body.split('/');
    if (extra !== undefined) throw new ToolError(`${label} "${shown}" has more than one "/"; only the alpha goes after a slash`);
    tokens = main!.trim().split(/\s+/).filter(Boolean);
    if (after !== undefined) {
      const alpha = after.trim().split(/\s+/).filter(Boolean);
      if (alpha.length !== 1) throw new ToolError(`${label} "${shown}" needs one alpha value after the "/"`);
      alphaToken = alpha[0];
    }
    const wanted = name === 'color' ? 4 : 3;
    if (tokens.length === wanted + 1 && after === undefined) throw new ToolError(`${label} "${shown}" has a fourth value without a slash; put the alpha after a slash, e.g. rgb(10 20 30 / 0.4)`);
    if (tokens.length !== wanted) throw new ToolError(needs);
  }
  const a = alphaToken === undefined ? 1 : clamp(channel(alphaToken, 'alpha value', 1), 0, 1);
  const [t0, t1, t2] = tokens as [string, string, string];
  let rgb: { r: number; g: number; b: number };
  let wide = true;
  switch (name) {
    case 'rgb': case 'rgba': {
      const [r, g, b] = tokens.map((token) => clamp(channel(token, 'RGB channel', 255), 0, 255));
      return { r: r!, g: g!, b: b!, a };
    }
    case 'hsl': case 'hsla': {
      const unit = (token: string) => clamp(channel(token, 'percentage', 100) / 100, 0, 1);
      return { ...hslToRgb(hue(t0), unit(t1), unit(t2)), a };
    }
    case 'hwb': {
      let [white, black] = [t1, t2].map((token) => clamp(channel(token, 'percentage', 100) / 100, 0, 1)) as [number, number];
      // Whiteness and blackness that add up past 100% give a grey.
      if (white + black >= 1) [white, black] = [white / (white + black), black / (white + black)];
      const pure = hslToRgb(hue(t0), 1, 0.5);
      const mix = (v: number) => v * (1 - white - black) + white * 255;
      rgb = { r: mix(pure.r), g: mix(pure.g), b: mix(pure.b) };
      wide = false;
      break;
    }
    case 'lab':
      rgb = fromLab({ L: clamp(channel(t0, 'lightness', 100), 0, 100), a: channel(t1, 'a value', 125), b: channel(t2, 'b value', 125) });
      break;
    case 'lch':
      rgb = fromLab(fromPolar(clamp(channel(t0, 'lightness', 100), 0, 100), Math.max(0, channel(t1, 'chroma', 150)), hue(t2)));
      break;
    case 'oklab':
      rgb = fromOklab({ L: clamp(channel(t0, 'lightness', 1), 0, 1), a: channel(t1, 'a value', 0.4), b: channel(t2, 'b value', 0.4) });
      break;
    case 'oklch':
      rgb = fromOklab(fromPolar(clamp(channel(t0, 'lightness', 1), 0, 1), Math.max(0, channel(t1, 'chroma', 0.4)), hue(t2)));
      break;
    case 'color': {
      const values = tokens.slice(1).map((token) => channel(token, 'channel', 1)) as [number, number, number];
      const space = tokens[0]!;
      if (space === 'srgb') rgb = { r: values[0] * 255, g: values[1] * 255, b: values[2] * 255 };
      else if (space === 'srgb-linear') rgb = fromSrgbLinear(values);
      else if (space === 'display-p3') rgb = fromP3(values);
      else if (space === 'xyz' || space === 'xyz-d65') rgb = fromXyz65(values);
      else if (space === 'xyz-d50') rgb = fromXyz50(values);
      else throw new ToolError(`${label} "${shown}": color() space "${space}" is not supported; use srgb, srgb-linear, display-p3, xyz-d50 or xyz-d65`);
      break;
    }
    default:
      throw new ToolError(`Cannot read ${label} "${shown}"; ${COLOR_HELP}`);
  }
  const outside = [rgb.r, rgb.g, rgb.b].some((v) => !(v >= -0.5 && v <= 255.5));
  const fit = (v: number) => (Number.isNaN(v) ? 0 : clamp(v, 0, 255));
  return { r: fit(rgb.r), g: fit(rgb.g), b: fit(rgb.b), a, ...(wide && outside ? { clipped: true } : {}) };
}

/**
 * The one colour check of the CSS generators: a colour parseColor reads, a CSS colour name or
 * transparent. Gives the colour and the text to write into CSS (names in their CSS spelling,
 * hex with its #, anything else as typed). Text that could end a declaration is refused first.
 */
export function readCssColor(text: string, label = 'colour'): { color: Rgba; css: string } {
  const value = cssValue(text, label);
  const named = namedColor(value);
  if (named) return { color: { r: named.r, g: named.g, b: named.b, a: 1 }, css: /^[a-z]+$/i.test(value) ? value : named.name };
  if (/^transparent$/i.test(value)) return { color: { r: 0, g: 0, b: 0, a: 0 }, css: value };
  const color = parseColor(value, label);
  return { color, css: /^[0-9a-f]+$/i.test(value) ? `#${value}` : value };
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
