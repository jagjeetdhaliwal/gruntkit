import { ToolError, type Engine } from '../../registry.ts';
import { CHECKER, fill, inkOn, picture } from './preview.ts';
import { toOklab } from './spaces.ts';
import { escapeXml, hslToRgb, hueOf, inRange, num, readCssColor, rgbToHsl, round, toHex, toRgbString, type Rgba } from './util.ts';

const withAlpha = (name: string, body: string, a: number) => (a < 1 ? `${name}a(${body}, ${num(a)})` : `${name}(${body})`);

export const colorConvert: Engine = {
  id: 'color-convert',
  params: {
    input: { type: 'string', description: 'A colour as hex (#36c, #3366cc, #3366cc80), a CSS name, rgb(), hsl(), hwb(), oklch(), oklab(), lab(), lch() or color(), or three numbers 0-255 for red, green and blue (255, 99, 71).', required: true },
  },
  run({ input }) {
    // Three bare numbers, as copied from a design tool's R, G and B boxes ("255, 99, 71" or "255 99 71"), are rgb().
    const bare = /^\s*(\d{1,3})\s*(?:,\s*|\s+)(\d{1,3})\s*(?:,\s*|\s+)(\d{1,3})\s*$/.exec(input);
    const channels = bare?.slice(1).map(Number);
    if (channels?.some((value) => value > 255)) throw new ToolError(`Red, green and blue each go from 0 to 255; "${input.trim()}" has ${channels.find((value) => value > 255)}`);
    const asRgb = channels ? `rgb(${channels.join(', ')})` : undefined;
    const color = readCssColor(asRgb ?? input).color;
    const [rn, gn, bn] = [color.r / 255, color.g / 255, color.b / 255];
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const hsl = rgbToHsl(color);
    const hue = round(hueOf(rn, gn, bn, max, max - min)) % 360;
    const pct = (value: number) => round(value * 100);
    const key = 1 - max;
    const ink = (value: number) => (max === 0 ? 0 : pct((max - value) / max));
    const data = {
      hex: toHex(color),
      rgb: { r: round(color.r), g: round(color.g), b: round(color.b) },
      hsl: { h: hue, s: pct(hsl.s), l: pct(hsl.l) },
      hsv: { h: hue, s: max === 0 ? 0 : pct((max - min) / max), v: pct(max) },
      hwb: { h: hue, w: pct(min), b: pct(1 - max) },
      cmyk: { c: ink(rn), m: ink(gn), y: ink(bn), k: pct(key) },
      oklch: oklchOf(color),
      alpha: round(color.a, 3),
    };
    const text = [
      `hex: ${data.hex}`,
      `rgb: ${toRgbString(color)}`,
      `hsl: ${withAlpha('hsl', `${data.hsl.h}, ${data.hsl.s}%, ${data.hsl.l}%`, color.a)}`,
      `hsv: ${withAlpha('hsv', `${data.hsv.h}, ${data.hsv.s}%, ${data.hsv.v}%`, color.a)}`,
      `hwb: hwb(${data.hwb.h} ${data.hwb.w}% ${data.hwb.b}%${color.a < 1 ? ` / ${num(color.a)}` : ''})`,
      `cmyk: cmyk(${data.cmyk.c}%, ${data.cmyk.m}%, ${data.cmyk.y}%, ${data.cmyk.k}%)`,
      `oklch: oklch(${data.oklch.l}% ${data.oklch.c} ${data.oklch.h}${color.a < 1 ? ` / ${num(color.a)}` : ''})`,
    ].join('\n');
    const note = color.clipped ? `${input.trim()} is outside the sRGB range screens show everywhere, so it was clipped to the nearest sRGB colour, ${toHex(color)}.`
      : asRgb ? `Read the three numbers as red, green and blue from 0 to 255: ${asRgb}.` : undefined;
    return { text, data: { ...data, clipped: color.clipped === true, svg: swatch(color) }, ...(note ? { note } : {}) };
  },
};

/** OKLCH lightness in percent, chroma and hue in degrees; a grey's hue is 0. */
function oklchOf(color: { r: number; g: number; b: number }): { l: number; c: number; h: number } {
  const lab = toOklab(color);
  const c = round(Math.hypot(lab.a, lab.b), 4);
  const h = c === 0 ? 0 : round(((Math.atan2(lab.b, lab.a) * 180) / Math.PI + 360) % 360, 2) % 360;
  return { l: round(lab.L * 100, 2), c, h };
}

/** The colour as a swatch: opaque on the left, as given (over a checkerboard) on the right when see-through. */
function swatch(color: Rgba): string {
  const hex = toHex(color);
  const label = (x: number, width: number, text: string, on: { r: number; g: number; b: number }) =>
    `<text x="${x + width / 2}" y="100" text-anchor="middle" font-family="system-ui, sans-serif" font-size="15" fill="${inkOn(on)}">${escapeXml(text)}</text>`;
  if (color.a >= 1) return picture(240, 120, `Swatch of ${hex}`, `<rect width="240" height="120" ${fill(color)}/>${label(0, 240, hex, color)}`);
  // Over the checkerboard the label sits on roughly the colour blended with white.
  const blended = { r: color.r * color.a + 255 * (1 - color.a), g: color.g * color.a + 255 * (1 - color.a), b: color.b * color.a + 255 * (1 - color.a) };
  return picture(320, 120, `Swatch of ${hex}: opaque, and at ${round(color.a * 100)}% opacity`, `${CHECKER}<rect width="320" height="120" fill="url(#check)"/>`
    + `<rect width="160" height="120" ${fill({ ...color, a: 1 })}/>${label(0, 160, 'opaque', color)}`
    + `<rect x="160" width="160" height="120" ${fill(color)}/>${label(160, 160, `${round(color.a * 100)}% opacity`, blended)}`);
}

const HUE_OFFSETS: Record<string, number[]> = {
  complementary: [0, 180],
  analogous: [-30, 0, 30],
  triadic: [0, 120, 240],
  'split-complementary': [0, 150, 210],
  tetradic: [0, 60, 180, 240],
  square: [0, 90, 180, 270],
};
const schemes = [...Object.keys(HUE_OFFSETS), 'monochromatic', 'tints', 'shades'] as const;

export const colorPalette: Engine = {
  id: 'color-palette',
  params: {
    input: { type: 'string', description: 'Base colour as hex, a CSS name, rgb(), hsl() or oklch().', required: true },
    scheme: { type: 'enum', values: schemes, description: 'Harmony rule. Hue schemes rotate the HSL hue; tints, shades and monochromatic mix towards white and/or black.', default: 'analogous' },
    count: { type: 'number', description: 'Steps per direction for tints, shades and monochromatic (1-20); ignored by hue schemes.', default: 4 },
  },
  run({ input, scheme, count }) {
    const base = readCssColor(input).color;
    const opaque = { ...base, a: 1 };
    let colors: Rgba[];
    const offsets = HUE_OFFSETS[scheme as string];
    if (offsets) {
      const { h, s, l } = rgbToHsl(base);
      colors = offsets.map((offset) => (offset === 0 ? opaque : { ...hslToRgb(h + offset, s, l), a: 1 }));
    } else {
      inRange('count', count, 1, 20, true);
      const mix = (target: number, step: number): Rgba => {
        const t = step / (count + 1);
        return { r: base.r + (target - base.r) * t, g: base.g + (target - base.g) * t, b: base.b + (target - base.b) * t, a: 1 };
      };
      const steps = Array.from({ length: count }, (_, i) => i + 1);
      const tints = steps.map((step) => mix(255, step));
      const shades = steps.map((step) => mix(0, step));
      colors = scheme === 'tints' ? [opaque, ...tints] : scheme === 'shades' ? [opaque, ...shades] : [...shades.reverse(), opaque, ...tints];
    }
    const hexes = colors.map(toHex);
    const grey = offsets && rgbToHsl(base).s === 0;
    return {
      text: hexes.join('\n'),
      data: { scheme, base: toHex(opaque), colors: hexes, svg: swatches(colors, `${scheme} palette from ${toHex(opaque)}`) },
      ...(grey ? { note: 'A grey has no hue, so every hue-based scheme repeats it; try tints, shades or monochromatic instead.' } : {}),
    };
  },
};

/** A row of swatches, each labelled with its hex when there is room. */
export function swatches(colors: Rgba[], title: string): string {
  const width = Math.max(24, Math.min(120, Math.floor(720 / colors.length)));
  const labelled = width >= 72;
  const body = colors.map((color, i) => `<rect x="${i * width}" width="${width}" height="96" ${fill(color)}/>`
    + (labelled ? `<text x="${i * width + width / 2}" y="84" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="${inkOn(color)}">${toHex(color)}</text>` : '')).join('');
  return picture(width * colors.length, 96, title, body);
}

/** WCAG 2.x relative luminance of an sRGB colour with 0-255 channels. */
export function relativeLuminance(color: { r: number; g: number; b: number }): number {
  const linear = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b);
}

export const contrast: Engine = {
  id: 'contrast',
  params: {
    input: { type: 'string', description: 'Foreground (text) colour as hex, a CSS name, rgb(), hsl() or oklch(). If it has alpha, it is blended over the background first.', required: true },
    background: { type: 'string', description: 'Background colour as hex, a CSS name, rgb(), hsl() or oklch(); must be opaque.', default: '#ffffff' },
    method: { type: 'enum', values: ['wcag2', 'apca'], description: 'wcag2 gives the WCAG 2.x ratio with AA and AAA verdicts; apca gives the APCA lightness contrast (Lc, version 0.0.98G-4g), the method proposed for WCAG 3.', default: 'wcag2' },
  },
  run({ input, background, method }) {
    const fg = readCssColor(input, 'foreground colour').color;
    const bg = readCssColor(background, 'background colour').color;
    if (bg.a < 1) throw new ToolError('background must be opaque: contrast against a see-through background depends on what is behind it');
    // 8-bit channels, as a screen would show them.
    const blend = (top: number, bottom: number) => round(top * fg.a + bottom * (1 - fg.a));
    const shown = { r: blend(fg.r, bg.r), g: blend(fg.g, bg.g), b: blend(fg.b, bg.b), a: 1 };
    const back = { r: round(bg.r), g: round(bg.g), b: round(bg.b), a: 1 };
    if (method === 'apca') return apcaResult(shown, back);
    const [l1, l2] = [relativeLuminance(shown), relativeLuminance(back)];
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    const data = {
      ratio: round(ratio, 2),
      foreground: toHex(shown),
      background: toHex(back),
      luminance: { foreground: round(l1, 4), background: round(l2, 4) },
      aaNormalText: ratio >= 4.5,
      aaLargeText: ratio >= 3,
      aaaNormalText: ratio >= 7,
      aaaLargeText: ratio >= 4.5,
      aaUiComponents: ratio >= 3,
    };
    const mark = (pass: boolean) => (pass ? 'pass' : 'fail');
    const text = [
      `Contrast ratio: ${data.ratio.toFixed(2)}:1 (${data.foreground} on ${data.background})`,
      `AA normal text (4.5:1): ${mark(data.aaNormalText)}`,
      `AA large text (3:1): ${mark(data.aaLargeText)}`,
      `AAA normal text (7:1): ${mark(data.aaaNormalText)}`,
      `AAA large text (4.5:1): ${mark(data.aaaLargeText)}`,
      `AA UI components and graphics (3:1): ${mark(data.aaUiComponents)}`,
    ].join('\n');
    const badges = [`AA normal text: ${mark(data.aaNormalText)}`, `AA large text: ${mark(data.aaLargeText)}`, `AAA normal text: ${mark(data.aaaNormalText)}`, `AAA large text: ${mark(data.aaaLargeText)}`];
    return { text, data: { ...data, svg: sample(shown, back, `${data.ratio.toFixed(2)}:1`, badges) } };
  },
};

/** Sample text in the text colour on the background, at body and large size, with the score under it. */
function sample(text: Rgba, background: Rgba, score: string, verdicts: string[]): string {
  const [fg, bg] = [toHex(text), toHex(background)];
  const words = (y: number, size: number, weight: number, line: string) => `<text x="20" y="${y}" font-family="system-ui, sans-serif" font-size="${size}" font-weight="${weight}" fill="${fg}">${escapeXml(line)}</text>`;
  return picture(480, 200, `${fg} text on ${bg}: ${score}`, `<rect width="480" height="140" fill="${bg}"/>`
    + words(48, 24, 400, 'Large text, 24 px')
    + words(80, 16, 400, 'Normal text, 16 px: the size of most paragraphs.')
    + words(110, 12, 400, 'Small text, 12 px: captions and footnotes.')
    + `<rect y="140" width="480" height="60" fill="#ffffff"/><line x1="0" y1="140" x2="480" y2="140" stroke="#d4d4d8"/>`
    + `<text x="20" y="180" font-family="system-ui, sans-serif" font-size="26" font-weight="700" fill="#111827">${escapeXml(score)}</text>`
    + `<text x="150" y="168" font-family="system-ui, sans-serif" font-size="13" fill="#374151">${escapeXml(verdicts.slice(0, 2).join('  ·  '))}</text>`
    + `<text x="150" y="188" font-family="system-ui, sans-serif" font-size="13" fill="#374151">${escapeXml(verdicts.slice(2).join('  ·  '))}</text>`);
}

// APCA 0.0.98G-4g (Accessible Perceptual Contrast Algorithm, Myndex), from its published constants:
// screen luminance with a 2.4 exponent, a soft clamp near black, and separate exponents for each polarity.
function apcaY(c: { r: number; g: number; b: number }): number {
  const y = 0.2126729 * (c.r / 255) ** 2.4 + 0.7151522 * (c.g / 255) ** 2.4 + 0.072175 * (c.b / 255) ** 2.4;
  return y < 0.022 ? y + (0.022 - y) ** 1.414 : y;
}

export function apcaContrast(text: { r: number; g: number; b: number }, background: { r: number; g: number; b: number }): number {
  const [yt, yb] = [apcaY(text), apcaY(background)];
  if (Math.abs(yb - yt) < 0.0005) return 0;
  if (yb > yt) {
    const sapc = (yb ** 0.56 - yt ** 0.57) * 1.14;
    return sapc < 0.1 ? 0 : (sapc - 0.027) * 100;
  }
  const sapc = (yb ** 0.65 - yt ** 0.62) * 1.14;
  return sapc > -0.1 ? 0 : (sapc + 0.027) * 100;
}

const APCA_USES: [number, string][] = [
  [90, 'preferred for body text'],
  [75, 'body text (minimum)'],
  [60, 'other content text, such as captions'],
  [45, 'large or bold headings and icons'],
  [30, 'placeholder and disabled text, the least for any text'],
  [15, 'non-text parts such as dividers and outlines'],
];

function apcaResult(shown: Rgba, back: Rgba) {
  const lc = round(apcaContrast(shown, back), 1);
  const size = Math.abs(lc);
  const polarity = lc > 0 ? 'dark text on a light background' : lc < 0 ? 'light text on a dark background' : 'no usable contrast';
  const uses = APCA_USES.filter(([min]) => size >= min).map(([min, use]) => `Lc ${min}+: ${use}`);
  const text = [
    `APCA contrast: Lc ${lc.toFixed(1)} (${toHex(shown)} on ${toHex(back)}), ${polarity}`,
    uses.length ? `Good enough for: ${APCA_USES.find(([min]) => size >= min)![1]}` : 'Below Lc 15: too faint for anything you need to see.',
    '',
    'APCA levels (bronze guide): Lc 90 preferred body text, 75 body text, 60 other text, 45 large headings, 30 any text, 15 non-text.',
  ].join('\n');
  const best = APCA_USES.find(([min]) => size >= min);
  const svg = sample(shown, back, `Lc ${lc.toFixed(1)}`, [best ? `Good for ${best[1]}` : 'Too faint for anything you need to see']);
  return { text, data: { method: 'apca', lc, polarity, foreground: toHex(shown), background: toHex(back), passes: Object.fromEntries(APCA_USES.map(([min]) => [`lc${min}`, size >= min])), svg } };
}
