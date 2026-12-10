import { ToolError, type Engine } from '../../registry.ts';
import { hslToRgb, hueOf, inRange, num, parseColor, rgbToHsl, round, toHex, toRgbString, type Rgba } from './util.ts';

const withAlpha = (name: string, body: string, a: number) => (a < 1 ? `${name}a(${body}, ${num(a)})` : `${name}(${body})`);

export const colorConvert: Engine = {
  id: 'color-convert',
  params: {
    input: { type: 'text', description: 'A colour as hex (#36c, #3366cc, #3366cc80), rgb()/rgba() or hsl()/hsla().', required: true },
  },
  run({ input }) {
    const color = parseColor(input);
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
      alpha: round(color.a, 3),
    };
    const text = [
      `hex: ${data.hex}`,
      `rgb: ${toRgbString(color)}`,
      `hsl: ${withAlpha('hsl', `${data.hsl.h}, ${data.hsl.s}%, ${data.hsl.l}%`, color.a)}`,
      `hsv: ${withAlpha('hsv', `${data.hsv.h}, ${data.hsv.s}%, ${data.hsv.v}%`, color.a)}`,
      `hwb: hwb(${data.hwb.h} ${data.hwb.w}% ${data.hwb.b}%${color.a < 1 ? ` / ${num(color.a)}` : ''})`,
      `cmyk: cmyk(${data.cmyk.c}%, ${data.cmyk.m}%, ${data.cmyk.y}%, ${data.cmyk.k}%)`,
    ].join('\n');
    return { text, data };
  },
};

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
    input: { type: 'text', description: 'Base colour as hex, rgb() or hsl().', required: true },
    scheme: { type: 'enum', values: schemes, description: 'Harmony rule. Hue schemes rotate the HSL hue; tints, shades and monochromatic mix towards white and/or black.', default: 'analogous' },
    count: { type: 'number', description: 'Steps per direction for tints, shades and monochromatic (1-20); ignored by hue schemes.', default: 4 },
  },
  run({ input, scheme, count }) {
    const base = parseColor(input);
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
    return { text: hexes.join('\n'), data: { scheme, base: toHex(opaque), colors: hexes } };
  },
};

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
    input: { type: 'text', description: 'Foreground (text) colour as hex, rgb() or hsl(). If it has alpha, it is blended over the background first.', required: true },
    background: { type: 'string', description: 'Background colour as hex, rgb() or hsl(); must be opaque.', default: '#ffffff' },
  },
  run({ input, background }) {
    const fg = parseColor(input, 'foreground colour');
    const bg = parseColor(background, 'background colour');
    if (bg.a < 1) throw new ToolError('background must be opaque: contrast against a see-through background depends on what is behind it');
    // 8-bit channels, as a screen would show them.
    const blend = (top: number, bottom: number) => Math.round(top * fg.a + bottom * (1 - fg.a));
    const shown = { r: blend(fg.r, bg.r), g: blend(fg.g, bg.g), b: blend(fg.b, bg.b), a: 1 };
    const back = { r: Math.round(bg.r), g: Math.round(bg.g), b: Math.round(bg.b), a: 1 };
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
    return { text, data };
  },
};
