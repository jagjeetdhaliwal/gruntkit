import { ToolError, type Engine, type ToolResult } from '../../registry.ts';
import { cssValue, inRange, num, parseColor, randomSource, splitList, toHex, toRgbString, type Rgba } from './util.ts';

type Declarations = Array<[property: string, value: string]>;

const declare = (declarations: Declarations): ToolResult => ({
  text: declarations.map(([property, value]) => `${property}: ${value};`).join('\n'),
  data: { declarations: Object.fromEntries(declarations) },
});

const px = (value: number) => (value === 0 ? '0' : `${num(value)}px`);

/** A colour with its alpha multiplied by `opacity`, as CSS. */
function tinted(color: string, opacity: number, label: string): string {
  inRange('opacity', opacity, 0, 1);
  const parsed = parseColor(color, label);
  return toRgbString({ ...parsed, a: parsed.a * opacity });
}

export const gradient: Engine = {
  id: 'css-gradient',
  params: {
    input: { type: 'text', description: 'Colour stops, one per line (or comma-separated on one line), each a CSS colour with an optional position, e.g. "#ff0080 0%".', required: true },
    type: { type: 'enum', values: ['linear', 'radial', 'conic'], description: 'Gradient kind.', default: 'linear' },
    angle: { type: 'number', description: 'Direction in degrees for linear (0 = to top, 90 = to right) or start angle for conic; ignored by radial.', default: 90 },
    shape: { type: 'enum', values: ['circle', 'ellipse'], description: 'Shape of a radial gradient.', default: 'circle' },
    repeating: { type: 'boolean', description: 'Emit the repeating-* form.', default: false },
  },
  run({ input, type, angle, shape, repeating }) {
    const stops = splitList(input).map((stop, i) => cssValue(stop, `stop ${i + 1}`));
    if (stops.length < 2) throw new ToolError('A gradient needs at least two colour stops, one per line');
    const lead = type === 'linear' ? `${num(angle)}deg` : type === 'radial' ? `${shape}` : `from ${num(angle)}deg`;
    const value = `${repeating ? 'repeating-' : ''}${type}-gradient(${lead}, ${stops.join(', ')})`;
    return { text: `background: ${value};`, data: { value, stops } };
  },
};

export const boxShadow: Engine = {
  id: 'css-box-shadow',
  params: {
    x: { type: 'number', description: 'Horizontal offset in px.', default: 0 },
    y: { type: 'number', description: 'Vertical offset in px.', default: 4 },
    blur: { type: 'number', description: 'Blur radius in px (0 or more).', default: 12 },
    spread: { type: 'number', description: 'Spread radius in px.', default: 0 },
    color: { type: 'string', description: 'Shadow colour as hex, rgb() or hsl().', default: '#000000' },
    opacity: { type: 'number', description: 'Shadow opacity from 0 to 1, multiplied into the colour.', default: 0.25 },
    inset: { type: 'boolean', description: 'Draw the shadow inside the box.', default: false },
  },
  run({ x, y, blur, spread, color, opacity, inset }) {
    inRange('blur', blur, 0, 10000);
    const value = `${inset ? 'inset ' : ''}${px(x)} ${px(y)} ${px(blur)} ${px(spread)} ${tinted(color, opacity, 'color')}`;
    return { text: `box-shadow: ${value};`, data: { value } };
  },
};

export const textShadow: Engine = {
  id: 'css-text-shadow',
  params: {
    x: { type: 'number', description: 'Horizontal offset in px.', default: 1 },
    y: { type: 'number', description: 'Vertical offset in px.', default: 1 },
    blur: { type: 'number', description: 'Blur radius in px (0 or more).', default: 2 },
    color: { type: 'string', description: 'Shadow colour as hex, rgb() or hsl().', default: '#000000' },
    opacity: { type: 'number', description: 'Shadow opacity from 0 to 1, multiplied into the colour.', default: 0.5 },
  },
  run({ x, y, blur, color, opacity }) {
    inRange('blur', blur, 0, 10000);
    const value = `${px(x)} ${px(y)} ${px(blur)} ${tinted(color, opacity, 'color')}`;
    return { text: `text-shadow: ${value};`, data: { value } };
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
    return { text: `border-radius: ${value};`, data: { value, topLeft: tl, topRight: tr, bottomRight: br, bottomLeft: bl } };
  },
};

export const glass: Engine = {
  id: 'css-glassmorphism',
  params: {
    color: { type: 'string', description: 'Tint colour of the panel as hex, rgb() or hsl().', default: '#ffffff' },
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
    return declare(declarations);
  },
};

export const neumorphism: Engine = {
  id: 'css-neumorphism',
  params: {
    color: { type: 'string', description: 'Surface colour (use the same colour for the parent background) as hex, rgb() or hsl().', default: '#e0e0e0' },
    shape: { type: 'enum', values: ['flat', 'pressed', 'concave', 'convex'], description: 'Flat raised surface, pressed-in (inset shadows), or a raised surface with a concave or convex gradient.', default: 'flat' },
    distance: { type: 'number', description: 'Shadow offset in px.', default: 10 },
    blur: { type: 'number', description: 'Shadow blur in px.', default: 20 },
    intensity: { type: 'number', description: 'How far the shadows move from the surface colour, 0.01 to 0.6: dark = colour x (1 - intensity), light = colour + (white - colour) x intensity.', default: 0.15 },
    radius: { type: 'number', description: 'Corner radius in px.', default: 20 },
  },
  run({ color, shape, distance, blur, intensity, radius }) {
    inRange('distance', distance, 0, 1000);
    inRange('blur', blur, 0, 10000);
    inRange('intensity', intensity, 0.01, 0.6);
    inRange('radius', radius, 0, 10000);
    const surface = { ...parseColor(color, 'color'), a: 1 };
    const shift = (target: number): Rgba => ({
      r: surface.r + (target - surface.r) * intensity, g: surface.g + (target - surface.g) * intensity, b: surface.b + (target - surface.b) * intensity, a: 1,
    });
    const [dark, light, base] = [toHex(shift(0)), toHex(shift(255)), toHex(surface)];
    const inset = shape === 'pressed' ? 'inset ' : '';
    const background = shape === 'concave' ? `linear-gradient(145deg, ${dark}, ${light})`
      : shape === 'convex' ? `linear-gradient(145deg, ${light}, ${dark})` : base;
    const result = declare([
      ['background', background],
      ['border-radius', px(radius)],
      ['box-shadow', `${inset}${px(distance)} ${px(distance)} ${px(blur)} ${dark}, ${inset}${px(-distance)} ${px(-distance)} ${px(blur)} ${light}`],
    ]);
    return { text: result.text, data: { ...(result.data as object), surface: base, dark, light } };
  },
};

export const neoBrutalism: Engine = {
  id: 'css-neo-brutalism',
  params: {
    background: { type: 'string', description: 'Fill colour (any CSS colour).', default: '#ffde59' },
    borderColor: { type: 'string', description: 'Border and shadow colour (any CSS colour).', default: '#000000' },
    borderWidth: { type: 'number', description: 'Border width in px.', default: 3 },
    offset: { type: 'number', description: 'Hard shadow offset to the right and down, in px.', default: 6 },
    radius: { type: 'number', description: 'Corner radius in px.', default: 0 },
  },
  run({ background, borderColor, borderWidth, offset, radius }) {
    inRange('borderWidth', borderWidth, 0, 1000);
    inRange('radius', radius, 0, 10000);
    const edge = cssValue(borderColor, 'borderColor');
    return declare([
      ['background', cssValue(background, 'background')],
      ['border', `${px(borderWidth)} solid ${edge}`],
      ['border-radius', px(radius)],
      ['box-shadow', `${px(offset)} ${px(offset)} 0 0 ${edge}`],
    ]);
  },
};

export const button: Engine = {
  id: 'css-button',
  params: {
    selector: { type: 'string', description: 'CSS selector for the button.', default: '.button' },
    background: { type: 'string', description: 'Background colour as hex, rgb() or hsl().', default: '#2563eb' },
    color: { type: 'string', description: 'Text colour (any CSS colour).', default: '#ffffff' },
    paddingY: { type: 'number', description: 'Vertical padding in px.', default: 10 },
    paddingX: { type: 'number', description: 'Horizontal padding in px.', default: 20 },
    radius: { type: 'number', description: 'Corner radius in px.', default: 8 },
    fontSize: { type: 'number', description: 'Font size in px.', default: 16 },
    fontWeight: { type: 'number', description: 'Font weight, 100 to 900.', default: 600 },
    hoverDarken: { type: 'number', description: 'How much darker the hover background is, 0 to 1 (each RGB channel x (1 - value)).', default: 0.1 },
  },
  run({ selector, background, color, paddingY, paddingX, radius, fontSize, fontWeight, hoverDarken }) {
    const name = selector.trim();
    if (name === '' || /[{};<>]/.test(name)) throw new ToolError('selector must be a plain CSS selector such as .button');
    inRange('paddingY', paddingY, 0, 1000);
    inRange('paddingX', paddingX, 0, 1000);
    inRange('radius', radius, 0, 10000);
    inRange('fontSize', fontSize, 1, 1000);
    inRange('fontWeight', fontWeight, 1, 1000);
    inRange('hoverDarken', hoverDarken, 0, 1);
    const fill = parseColor(background, 'background');
    const hover = toHex({ r: fill.r * (1 - hoverDarken), g: fill.g * (1 - hoverDarken), b: fill.b * (1 - hoverDarken), a: fill.a });
    const base: Declarations = [
      ['display', 'inline-block'],
      ['padding', `${px(paddingY)} ${px(paddingX)}`],
      ['border', 'none'],
      ['border-radius', px(radius)],
      ['background', toHex(fill)],
      ['color', cssValue(color, 'color')],
      ['font-size', px(fontSize)],
      ['font-weight', num(fontWeight)],
      ['line-height', '1.25'],
      ['text-decoration', 'none'],
      ['cursor', 'pointer'],
      ['transition', 'background-color 0.15s ease'],
    ];
    const rule = (suffix: string, declarations: Declarations) =>
      `${name}${suffix} {\n${declarations.map(([property, value]) => `  ${property}: ${value};`).join('\n')}\n}`;
    const text = [
      rule('', base),
      rule(':hover', [['background', hover]]),
      rule(':focus-visible', [['outline', `2px solid ${toHex(fill)}`], ['outline-offset', '2px']]),
      rule(':disabled', [['opacity', '0.5'], ['cursor', 'not-allowed']]),
    ].join('\n\n');
    return { text, data: { selector: name, background: toHex(fill), hoverBackground: hover } };
  },
};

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
    return { text: `border-radius: ${value};`, data: { value, points: { top, right, bottom, left } } };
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
  frequency: { type: 'number', description: 'feTurbulence base frequency, 0.001 to 10; higher is finer grain.', default: 0.8 },
  octaves: { type: 'number', description: 'Number of noise octaves, 1 to 10.', default: 4 },
  seed: { type: 'number', description: 'feTurbulence seed (whole number); the same seed gives the same noise.', default: 0 },
  type: { type: 'enum', values: ['fractalNoise', 'turbulence'], description: 'Noise function.', default: 'fractalNoise' },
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
    const svg = noiseSvg({ width: size, height: size, frequency, octaves, seed, type, opacity, monochrome });
    const uri = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    const result = declare([
      ['background-image', `url("${uri}")`],
      ['background-size', `${size}px ${size}px`],
      ['background-repeat', 'repeat'],
    ]);
    return { text: result.text, data: { ...(result.data as object), svg } };
  },
};
