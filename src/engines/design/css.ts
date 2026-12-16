import { ToolError, type Engine, type ToolResult } from '../../registry.ts';
import { CHECKER_CSS, element, html, inkOn, picture, type Declarations } from './preview.ts';
import { fromLab, toLab } from './spaces.ts';
import { cssValue, escapeXml, inRange, num, readCssColor, randomSource, splitList, toHex, toRgbString, type Rgba } from './util.ts';

/** The declarations as CSS text, and in data with a picture of them applied. */
const declare = (declarations: Declarations, svg?: string): ToolResult => ({
  text: declarations.map(([property, value]) => `${property}: ${value};`).join('\n'),
  data: { declarations: Object.fromEntries(declarations), ...(svg ? { svg } : {}) },
});

const px = (value: number) => (value === 0 ? '0' : `${num(value)}px`);

/** A colour with its alpha multiplied by `opacity`, as CSS. */
function tinted(color: string, opacity: number, label: string): string {
  inRange('opacity', opacity, 0, 1);
  const parsed = readCssColor(color, label).color;
  return toRgbString({ ...parsed, a: parsed.a * opacity });
}

// Previews: a 480 px wide picture with the CSS applied to a sample element.
const WIDE = 480;
/** A sample element centred in a backdrop. */
const centred = (backdrop: string, height: number, content: string) =>
  html(0, 0, WIDE, height, content, `${backdrop}; display: flex; align-items: center; justify-content: center; gap: 32px`);

/** A length or angle after a colour in a gradient stop: 50%, 10px, 0, 90deg, or calc(); only 0 may omit the unit. */
const POSITION = /^([+-]?(\d+\.?\d*|\.\d+)(%|[a-z]+)|[+-]?0*\.?0+|calc\([^()]*\))$/i;

/** One gradient stop: a colour with up to two positions, or a bare position (a hint between colours). */
function stopOf(text: string, label: string): string {
  const value = cssValue(text, label);
  if (POSITION.test(value)) return value;
  const [, color, rest] = /^([a-z-]+\([^()]*\)|\S+)\s*(.*)$/i.exec(value)!;
  const css = readCssColor(color!, label).css;
  const positions = rest!.match(/calc\([^()]*\)|\S+/gi) ?? [];
  const bad = positions.find((position) => !POSITION.test(position));
  if (bad !== undefined || positions.length > 2) {
    throw new ToolError(`${label} "${value}" should be a colour followed by at most two positions such as 50% or 10px${bad === undefined ? '' : `; "${bad}" is not one`}`);
  }
  return [css, ...positions].join(' ');
}

export const gradient: Engine = {
  id: 'css-gradient',
  params: {
    input: { type: 'text', description: 'Colour stops, one per line (or comma-separated on one line), each a colour (hex, a CSS name, rgb(), hsl(), oklch()...) with up to two optional positions, e.g. "#ff0080 0%".', required: true },
    type: { type: 'enum', values: ['linear', 'radial', 'conic'], description: 'Gradient kind.', default: 'linear' },
    angle: { type: 'number', description: 'Direction in degrees for linear (0 = to top, 90 = to right) or start angle for conic; ignored by radial.', default: 90 },
    shape: { type: 'enum', values: ['circle', 'ellipse'], description: 'Shape of a radial gradient.', default: 'circle' },
    repeating: { type: 'boolean', description: 'Emit the repeating-* form.', default: false },
  },
  run({ input, type, angle, shape, repeating }) {
    const stops = splitList(input).map((stop, i) => stopOf(stop, `stop ${i + 1}`));
    if (stops.length < 2) throw new ToolError('A gradient needs at least two colour stops, one per line');
    const lead = type === 'linear' ? `${num(angle)}deg` : type === 'radial' ? `${shape}` : `from ${num(angle)}deg`;
    const value = `${repeating ? 'repeating-' : ''}${type}-gradient(${lead}, ${stops.join(', ')})`;
    const svg = picture(WIDE, 200, `Preview of the ${type} gradient`, html(0, 0, WIDE, 200, '', `${CHECKER_CSS}`) + html(0, 0, WIDE, 200, '', [['background', value]]));
    return { text: `background: ${value};`, data: { value, stops, svg } };
  },
};

export const boxShadow: Engine = {
  id: 'css-box-shadow',
  params: {
    x: { type: 'number', description: 'Horizontal offset in px.', default: 0 },
    y: { type: 'number', description: 'Vertical offset in px.', default: 4 },
    blur: { type: 'number', description: 'Blur radius in px (0 or more).', default: 12 },
    spread: { type: 'number', description: 'Spread radius in px.', default: 0 },
    color: { type: 'string', description: 'Shadow colour as hex, a CSS name, rgb(), hsl() or oklch().', default: '#000000' },
    opacity: { type: 'number', description: 'Shadow opacity from 0 to 1, multiplied into the colour.', default: 0.25 },
    inset: { type: 'boolean', description: 'Draw the shadow inside the box.', default: false },
  },
  run({ x, y, blur, spread, color, opacity, inset }) {
    inRange('blur', blur, 0, 10000);
    const value = `${inset ? 'inset ' : ''}${px(x)} ${px(y)} ${px(blur)} ${px(spread)} ${tinted(color, opacity, 'color')}`;
    const card = element([['width', '200px'], ['height', '120px'], ['background', '#ffffff'], ['border-radius', '8px'], ['box-shadow', value]]);
    return { text: `box-shadow: ${value};`, data: { value, svg: picture(WIDE, 240, 'Preview of the box shadow on a white card', centred('background: #e5e7eb', 240, card)) } };
  },
};

export const textShadow: Engine = {
  id: 'css-text-shadow',
  params: {
    x: { type: 'number', description: 'Horizontal offset in px.', default: 1 },
    y: { type: 'number', description: 'Vertical offset in px.', default: 1 },
    blur: { type: 'number', description: 'Blur radius in px (0 or more).', default: 2 },
    color: { type: 'string', description: 'Shadow colour as hex, a CSS name, rgb(), hsl() or oklch().', default: '#000000' },
    opacity: { type: 'number', description: 'Shadow opacity from 0 to 1, multiplied into the colour.', default: 0.5 },
  },
  run({ x, y, blur, color, opacity }) {
    inRange('blur', blur, 0, 10000);
    const value = `${px(x)} ${px(y)} ${px(blur)} ${tinted(color, opacity, 'color')}`;
    const words = (ink: string) => element([['font-size', '44px'], ['font-weight', '700'], ['color', ink], ['text-shadow', value]], 'Shadow');
    const half = (back: string, ink: string) => element([['flex', '1'], ['height', '100%'], ['background', back], ['display', 'flex'], ['align-items', 'center'], ['justify-content', 'center']], words(ink));
    const svg = picture(WIDE, 140, 'Preview of the text shadow on dark text on white and white text on dark', html(0, 0, WIDE, 140, half('#ffffff', '#111827') + half('#1f2937', '#ffffff'), 'display: flex'));
    return { text: `text-shadow: ${value};`, data: { value, svg } };
  },
};

export const borderRadius: Engine = {
  id: 'css-border-radius',
  params: {
    radius: { type: 'number', description: 'Radius for every corner that is not set individually.', default: 8 },
    topLeft: { type: 'number', description: 'Top-left radius; defaults to radius.' },
    topRight: { type: 'number', description: 'Top-right radius; defaults to radius.' },
    bottomRight: { type: 'number', description: 'Bottom-right radius; defaults to radius.' },
    bottomLeft: { type: 'number', description: 'Bottom-left radius; defaults to radius.' },
    unit: { type: 'enum', values: ['px', '%', 'rem', 'em'], description: 'Unit for all values.', default: 'px' },
  },
  run({ radius, topLeft, topRight, bottomRight, bottomLeft, unit }) {
    const corners = [topLeft ?? radius, topRight ?? radius, bottomRight ?? radius, bottomLeft ?? radius] as number[];
    for (const corner of corners) if (corner < 0) throw new ToolError('A border radius cannot be negative');
    const [tl, tr, br, bl] = corners.map((corner) => (corner === 0 ? '0' : `${num(corner)}${unit}`)) as [string, string, string, string];
    // Shortest equivalent shorthand: the 2nd value also sets bottom-left, the 1st also sets bottom-right.
    const parts = tr !== bl ? [tl, tr, br, bl] : tl !== br ? [tl, tr, br] : tl !== tr ? [tl, tr] : [tl];
    const value = parts.join(' ');
    const box = element([['width', '240px'], ['height', '160px'], ['background', '#6366f1'], ['border-radius', value]]);
    const svg = picture(WIDE, 220, 'Preview of the border radius on a 240 by 160 px box', centred('background: #f4f4f5', 220, box));
    return { text: `border-radius: ${value};`, data: { value, topLeft: tl, topRight: tr, bottomRight: br, bottomLeft: bl, svg } };
  },
};

export const glass: Engine = {
  id: 'css-glassmorphism',
  params: {
    color: { type: 'string', description: 'Tint colour of the panel as hex, a CSS name, rgb(), hsl() or oklch().', default: '#ffffff' },
    opacity: { type: 'number', description: 'Opacity of the tint, 0 to 1.', default: 0.2 },
    blur: { type: 'number', description: 'Backdrop blur in px.', default: 10 },
    saturation: { type: 'number', description: 'Backdrop saturation in percent; 100 leaves it unchanged.', default: 100 },
    borderOpacity: { type: 'number', description: 'Opacity of the 1px border in the tint colour, 0 to 1; 0 omits the border.', default: 0.3 },
    radius: { type: 'number', description: 'Corner radius in px.', default: 16 },
  },
  run({ color, opacity, blur, saturation, borderOpacity, radius }) {
    inRange('blur', blur, 0, 1000);
    inRange('saturation', saturation, 0, 1000);
    inRange('radius', radius, 0, 10000);
    inRange('borderOpacity', borderOpacity, 0, 1);
    const filter = `blur(${px(blur)})${saturation === 100 ? '' : ` saturate(${num(saturation)}%)`}`;
    const declarations: Declarations = [
      ['background', tinted(color, opacity, 'color')],
      ['backdrop-filter', filter],
      ['-webkit-backdrop-filter', filter],
    ];
    if (borderOpacity > 0) declarations.push(['border', `1px solid ${tinted(color, borderOpacity, 'color')}`]);
    declarations.push(['border-radius', px(radius)]);
    // Glass only shows over something busy: coloured circles behind the panel.
    const circle = (left: number, top: number, size: number, color: string) => element([['position', 'absolute'], ['left', `${left}px`], ['top', `${top}px`], ['width', `${size}px`], ['height', `${size}px`], ['border-radius', '50%'], ['background', color]]);
    const panel = element([['position', 'absolute'], ['left', '110px'], ['top', '40px'], ['width', '260px'], ['height', '160px'], ['display', 'flex'], ['align-items', 'center'], ['justify-content', 'center'], ['font-size', '20px'], ['font-weight', '600'], ['color', '#ffffff'], ...declarations], 'Glass panel');
    const scene = circle(60, 10, 160, '#f43f5e') + circle(280, 90, 170, '#3b82f6') + circle(190, 150, 110, '#facc15') + element([['position', 'absolute'], ['left', '0'], ['top', '110px'], ['width', '480px'], ['height', '8px'], ['background', '#111827']]) + panel;
    return declare(declarations, picture(WIDE, 240, 'Preview of the glass panel over coloured shapes', html(0, 0, WIDE, 240, scene, 'position: relative; overflow: hidden; background: linear-gradient(135deg, #7c3aed, #06b6d4)')));
  },
};

export const neumorphism: Engine = {
  id: 'css-neumorphism',
  params: {
    color: { type: 'string', description: 'Surface colour (use the same colour for the parent background) as hex, a CSS name, rgb(), hsl() or oklch().', default: '#e0e0e0' },
    shape: { type: 'enum', values: ['flat', 'pressed', 'concave', 'convex'], description: 'Flat raised surface, pressed-in (inset shadows), or a raised surface with a concave or convex gradient.', default: 'flat' },
    distance: { type: 'number', description: 'Shadow offset in px.', default: 10 },
    blur: { type: 'number', description: 'Shadow blur in px.', default: 20 },
    intensity: { type: 'number', description: 'How far each shadow moves from the surface in lightness, 0.01 to 0.6: 0.15 makes the dark shadow 15 points darker and the light one 15 points lighter on the CIE L* scale (0 black, 100 white), stopping at black and white.', default: 0.15 },
    radius: { type: 'number', description: 'Corner radius in px.', default: 20 },
  },
  run({ color, shape, distance, blur, intensity, radius }) {
    inRange('distance', distance, 0, 1000);
    inRange('blur', blur, 0, 10000);
    inRange('intensity', intensity, 0.01, 0.6);
    inRange('radius', radius, 0, 10000);
    const surface: Rgba = { ...readCssColor(color, 'color').color, a: 1 };
    // The same lightness step both ways, so light surfaces still get a visible dark shadow and dark ones a light one.
    const lab = toLab(surface);
    const shift = (step: number): Rgba => {
      const c = fromLab({ ...lab, L: Math.min(100, Math.max(0, lab.L + step)) });
      const fit = (v: number) => Math.min(255, Math.max(0, v));
      return { r: fit(c.r), g: fit(c.g), b: fit(c.b), a: 1 };
    };
    const [dark, light, base] = [toHex(shift(-100 * intensity)), toHex(shift(100 * intensity)), toHex(surface)];
    const inset = shape === 'pressed' ? 'inset ' : '';
    const background = shape === 'concave' ? `linear-gradient(145deg, ${dark}, ${light})`
      : shape === 'convex' ? `linear-gradient(145deg, ${light}, ${dark})` : base;
    const result = declare([
      ['background', background],
      ['border-radius', px(radius)],
      ['box-shadow', `${inset}${px(distance)} ${px(distance)} ${px(blur)} ${dark}, ${inset}${px(-distance)} ${px(-distance)} ${px(blur)} ${light}`],
    ]);
    const lost = light === base ? 'light' : dark === base ? 'dark' : '';
    const note = lost && `${base} is already as ${lost === 'light' ? 'light' : 'dark'} as a colour gets, so the ${lost} shadow cannot differ from it and only the ${lost === 'light' ? 'dark' : 'light'} one shows; a slightly ${lost === 'light' ? 'darker surface such as #f0f0f0' : 'lighter surface such as #1a1a1a'} gives the full effect.`;
    const declarations = Object.entries((result.data as { declarations: Record<string, string> }).declarations);
    const sample = element([['width', '160px'], ['height', '160px'], ...declarations]);
    const svg = picture(WIDE, 260, `Preview of the ${shape} surface on a ${base} background`, centred(`background: ${base}`, 260, sample));
    return { text: result.text, data: { ...(result.data as object), surface: base, dark, light, svg }, ...(note ? { note } : {}) };
  },
};

export const neoBrutalism: Engine = {
  id: 'css-neo-brutalism',
  params: {
    background: { type: 'string', description: 'Fill colour: hex, a CSS name, rgb(), hsl() or oklch().', default: '#ffde59' },
    borderColor: { type: 'string', description: 'Border and shadow colour: hex, a CSS name, rgb(), hsl() or oklch().', default: '#000000' },
    borderWidth: { type: 'number', description: 'Border width in px.', default: 3 },
    offset: { type: 'number', description: 'Hard shadow offset to the right and down, in px (-1000 to 1000; negative goes up and left).', default: 6 },
    radius: { type: 'number', description: 'Corner radius in px.', default: 0 },
  },
  run({ background, borderColor, borderWidth, offset, radius }) {
    inRange('borderWidth', borderWidth, 0, 1000);
    inRange('offset', offset, -1000, 1000);
    inRange('radius', radius, 0, 10000);
    const edge = readCssColor(borderColor, 'borderColor').css;
    const fill = readCssColor(background, 'background');
    const declarations: Declarations = [
      ['background', fill.css],
      ['border', `${px(borderWidth)} solid ${edge}`],
      ['border-radius', px(radius)],
      ['box-shadow', `${px(offset)} ${px(offset)} 0 0 ${edge}`],
    ];
    const ink = fill.color.a < 0.5 ? '#000000' : inkOn(fill.color);
    const card = element([['box-sizing', 'border-box'], ['width', '220px'], ['height', '120px'], ['display', 'flex'], ['align-items', 'center'], ['justify-content', 'center'], ['font-size', '22px'], ['font-weight', '800'], ['color', ink], ...declarations], 'Card');
    return declare(declarations, picture(WIDE, 240, 'Preview of the neo-brutalist card', centred('background: #f5f5f4', 240, card)));
  },
};

export const button: Engine = {
  id: 'css-button',
  params: {
    selector: { type: 'string', description: 'CSS selector for the button.', default: '.button' },
    background: { type: 'string', description: 'Background colour as hex, a CSS name, rgb(), hsl() or oklch(); written out as hex.', default: '#2563eb' },
    color: { type: 'string', description: 'Text colour as hex, a CSS name, rgb(), hsl() or oklch().', default: '#ffffff' },
    paddingY: { type: 'number', description: 'Vertical padding in px.', default: 10 },
    paddingX: { type: 'number', description: 'Horizontal padding in px.', default: 20 },
    radius: { type: 'number', description: 'Corner radius in px.', default: 8 },
    fontSize: { type: 'number', description: 'Font size in px.', default: 16 },
    fontWeight: { type: 'number', description: 'Font weight, 100 to 900.', default: 600 },
    hoverDarken: { type: 'number', description: 'How far the hover background moves from the background, 0 to 1: darker (each RGB channel x (1 - value)), or for a dark background (CIE lightness under 40, such as navy or black) lighter (each channel moves that fraction of the way to 255).', default: 0.1 },
  },
  run({ selector, background, color, paddingY, paddingX, radius, fontSize, fontWeight, hoverDarken }) {
    const name = selector.trim();
    if (name === '' || /[{};<>]/.test(name)) throw new ToolError('selector must be a plain CSS selector such as .button');
    const selectors = selectorList(name);
    inRange('paddingY', paddingY, 0, 1000);
    inRange('paddingX', paddingX, 0, 1000);
    inRange('radius', radius, 0, 10000);
    inRange('fontSize', fontSize, 1, 1000);
    inRange('fontWeight', fontWeight, 1, 1000);
    inRange('hoverDarken', hoverDarken, 0, 1);
    const fill = readCssColor(background, 'background').color;
    const ink = readCssColor(color, 'color').css;
    // Darkening black or navy changes almost nothing, so dark buttons get lighter on hover instead.
    const lighten = toLab(fill).L < 40;
    const move = (v: number) => (lighten ? v + (255 - v) * hoverDarken : v * (1 - hoverDarken));
    const hover = toHex({ r: move(fill.r), g: move(fill.g), b: move(fill.b), a: fill.a });
    const base: Declarations = [
      ['display', 'inline-block'],
      ['padding', `${px(paddingY)} ${px(paddingX)}`],
      ['border', 'none'],
      ['border-radius', px(radius)],
      ['background', toHex(fill)],
      ['color', ink],
      ['font-size', px(fontSize)],
      ['font-weight', num(fontWeight)],
      ['line-height', '1.25'],
      ['text-decoration', 'none'],
      ['cursor', 'pointer'],
      ['transition', 'background-color 0.15s ease'],
    ];
    // Each state applies to every selector in a list: "a.btn, button.btn" gives "a.btn:hover, button.btn:hover".
    const rule = (suffix: string, declarations: Declarations) =>
      `${suffix ? selectors.map((part) => `${part}${suffix}`).join(', ') : name} {\n${declarations.map(([property, value]) => `  ${property}: ${value};`).join('\n')}\n}`;
    const text = [
      rule('', base),
      rule(':hover', [['background', hover]]),
      rule(':focus-visible', [['outline', `2px solid ${toHex(fill)}`], ['outline-offset', '2px']]),
      rule(':disabled', [['opacity', '0.5'], ['cursor', 'not-allowed']]),
    ].join('\n\n');
    const sample = (fillColor: string, caption: string) => element([['display', 'flex'], ['flex-direction', 'column'], ['align-items', 'center'], ['gap', '10px'], ['font-size', '13px'], ['color', '#52525b']],
      element([...base.filter(([property]) => property !== 'transition'), ['background', fillColor]], 'Button', 'span') + element('', escapeXml(caption)));
    const svg = picture(WIDE, 200, 'Preview of the button, normal and on hover', centred('background: #ffffff', 200, sample(toHex(fill), 'Normal') + sample(hover, 'Hover')));
    return { text, data: { selector: name, background: toHex(fill), hoverBackground: hover, hover: lighten ? 'lighter' : 'darker', svg } };
  },
};

/** The selectors of a list, split at commas outside brackets and quotes. */
function selectorList(text: string): string[] {
  const parts: string[] = [];
  let [depth, quote, current] = [0, '', ''];
  for (const ch of text) {
    if (quote) { if (ch === quote) quote = ''; }
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === ',' && depth === 0) { parts.push(current.trim()); current = ''; continue; }
    current += ch;
  }
  parts.push(current.trim());
  if (parts.some((part) => part === '')) throw new ToolError('selector has an empty part between commas; give selectors such as a.btn, button.btn');
  return parts;
}

export const blob: Engine = {
  id: 'css-blob',
  params: {
    seed: { type: 'string', description: 'Any text; the same seed always gives the same shape. Leave empty for a random shape.', default: '' },
    irregularity: { type: 'number', description: 'How far each edge point may move from the middle of its side, 0 to 45 (percent). 0 gives an ellipse.', default: 25 },
  },
  run({ seed, irregularity }) {
    inRange('irregularity', irregularity, 0, 45, true);
    const random = randomSource(seed);
    const point = () => 50 - irregularity + Math.floor(random() * (2 * irregularity + 1));
    // One point on each side splits that side between its two corners, so every radius pair sums to 100%.
    const [top, right, bottom, left] = [point(), point(), point(), point()];
    const value = `${top}% ${100 - top}% ${100 - bottom}% ${bottom}% / ${left}% ${right}% ${100 - right}% ${100 - left}%`;
    const shape = element([['width', '220px'], ['height', '220px'], ['background', 'linear-gradient(135deg, #8b5cf6, #ec4899)'], ['border-radius', value]]);
    const svg = picture(WIDE, 260, 'Preview of the blob shape on a 220 px square', centred('background: #f4f4f5', 260, shape));
    return { text: `border-radius: ${value};`, data: { value, points: { top, right, bottom, left }, svg } };
  },
};

/** SVG of fractal noise, shared by the CSS noise background and the noise texture tool. */
export function noiseSvg(o: { width: number; height: number; frequency: number; octaves: number; seed: number; type: string; opacity: number; monochrome: boolean }): string {
  inRange('width', o.width, 1, 10000, true);
  inRange('height', o.height, 1, 10000, true);
  inRange('frequency', o.frequency, 0.001, 10);
  inRange('octaves', o.octaves, 1, 10, true);
  inRange('seed', o.seed, 0, 1000000, true);
  inRange('opacity', o.opacity, 0, 1);
  const grey = o.monochrome ? '<feColorMatrix type="saturate" values="0"/>' : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${o.width}" height="${o.height}" viewBox="0 0 ${o.width} ${o.height}">`
    + `<filter id="n" x="0" y="0" width="100%" height="100%"><feTurbulence type="${o.type}" baseFrequency="${num(o.frequency)}" numOctaves="${o.octaves}" seed="${o.seed}" stitchTiles="stitch"/>${grey}</filter>`
    + `<rect width="100%" height="100%" filter="url(#n)" opacity="${num(o.opacity)}"/></svg>`;
}

export const NOISE_PARAMS = {
  frequency: { type: 'number', description: 'How fine the grain is, 0.001 to 10: about 0.3 gives soft clouds, 0.8 a typical film grain and 1.5 or more a fine speckle.', default: 0.8 },
  octaves: { type: 'number', description: 'Number of noise octaves, 1 to 10.', default: 4 },
  seed: { type: 'number', description: 'Any whole number from 0 to 1000000: the same seed always gives the same noise, another seed a different pattern.', default: 0 },
  type: { type: 'enum', values: ['fractalNoise', 'turbulence'], description: 'Noise function.', default: 'fractalNoise', asWritten: true },
  opacity: { type: 'number', description: 'Opacity of the noise layer, 0 to 1.', default: 0.25 },
  monochrome: { type: 'boolean', description: 'Desaturate the noise to grey.', default: true },
} as const;

export const cssNoise: Engine = {
  id: 'css-noise',
  params: {
    size: { type: 'number', description: 'Width and height of the repeating tile in px.', default: 200 },
    ...NOISE_PARAMS,
  },
  run({ size, frequency, octaves, seed, type, opacity, monochrome }) {
    inRange('size', size, 1, 10000, true);
    const tile = noiseSvg({ width: size, height: size, frequency, octaves, seed, type, opacity, monochrome });
    const uri = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;
    const declarations: Declarations = [
      ['background-image', `url("${uri(tile)}")`],
      ['background-size', `${size}px ${size}px`],
      ['background-repeat', 'repeat'],
    ];
    // Grain at a low opacity hardly shows on white: the preview tiles it over a mid grey, and beside
    // that shows the same noise at full strength so its pattern can be judged.
    const strong = noiseSvg({ width: size, height: size, frequency, octaves, seed, type, opacity: 1, monochrome });
    const panel = (layers: Declarations, caption: string) => element([['flex', '1'], ['height', '100%'], ['display', 'flex'], ['align-items', 'flex-end'], ['padding', '8px'], ['box-sizing', 'border-box'], ['background-color', '#808080'], ...layers],
      element([['background', '#ffffff'], ['color', '#111827'], ['font-size', '12px'], ['padding', '2px 6px'], ['border-radius', '4px']], escapeXml(caption)));
    const svg = picture(WIDE, 240, 'Preview of the noise tiled over mid grey: as set, and at full strength', html(0, 0, WIDE, 240,
      panel(declarations, `As set (opacity ${num(opacity)})`) + panel([['background-image', `url("${uri(strong)}")`], ['background-size', `${size}px ${size}px`]], 'Full strength, preview only'), 'display: flex; gap: 4px; background: #ffffff'));
    const result = declare(declarations);
    return { text: result.text, data: { ...(result.data as object), tile, svg } };
  },
};
