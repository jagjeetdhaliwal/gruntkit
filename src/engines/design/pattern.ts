import { ToolError, type Engine } from '../../registry.ts';
import { NOISE_PARAMS, noiseSvg } from './css.ts';
import { html, picture } from './preview.ts';
import { escapeXml, inRange, num, parseColor, randomSource, readCssColor, splitList, toHex } from './util.ts';
import { encodeComponent } from '../uri.ts';

/** The declarations as CSS text, and in data with a 480 x 240 picture of a box that has them. */
const lines = (declarations: Array<[string, string]>, title: string) => ({
  text: declarations.map(([property, value]) => `${property}: ${value};`).join('\n'),
  data: { declarations: Object.fromEntries(declarations), svg: picture(480, 240, title, html(0, 0, 480, 240, '', declarations)) },
});

export const pattern: Engine = {
  id: 'css-pattern',
  params: {
    pattern: { type: 'enum', values: ['dots', 'grid', 'stripes', 'checkerboard'], description: 'Pattern to draw.', default: 'dots' },
    foreground: { type: 'string', description: 'Colour of the dots, lines, stripes or dark squares: hex, a CSS name, rgb(), hsl() or oklch().', default: '#94a3b8' },
    background: { type: 'string', description: 'Colour behind the pattern: hex, a CSS name, rgb(), hsl() or oklch().', default: '#ffffff' },
    size: { type: 'number', description: 'Size of one repeat in px: dot or line spacing, stripe period, or two checkerboard squares.', default: 20 },
    thickness: { type: 'number', description: 'Dot radius, grid line width or stripe width in px; must be smaller than size. Ignored by checkerboard.', default: 2 },
    angle: { type: 'number', description: 'Stripe direction in degrees (stripes only): 0 gives horizontal bands, 90 vertical, 45 diagonal.', default: 45 },
  },
  run({ pattern: kind, foreground, background, size, thickness, angle }) {
    const fg = readCssColor(foreground, 'foreground').css;
    const bg = readCssColor(background, 'background').css;
    const title = `Preview of the ${kind} pattern`;
    inRange('size', size, 1, 2000);
    if (kind !== 'checkerboard' && (thickness <= 0 || thickness >= size)) throw new ToolError('thickness must be above 0 and smaller than size');
    const tile = `${num(size)}px ${num(size)}px`;
    const t = `${num(thickness)}px`;
    switch (kind as string) {
      case 'dots':
        return lines([
          ['background-color', bg],
          ['background-image', `radial-gradient(circle, ${fg} ${t}, transparent ${t})`],
          ['background-size', tile],
        ], title);
      case 'grid':
        return lines([
          ['background-color', bg],
          ['background-image', `linear-gradient(${fg} ${t}, transparent ${t}), linear-gradient(90deg, ${fg} ${t}, transparent ${t})`],
          ['background-size', tile],
        ], title);
      case 'stripes':
        return lines([
          ['background', `repeating-linear-gradient(${num(angle)}deg, ${fg} 0, ${fg} ${t}, ${bg} ${t}, ${bg} ${num(size)}px)`],
        ], title);
      default:
        return lines([
          ['background-image', `conic-gradient(${fg} 90deg, ${bg} 90deg 180deg, ${fg} 180deg 270deg, ${bg} 270deg)`],
          ['background-size', tile],
        ], title);
    }
  },
};

// Corner, edge and centre anchors, used in this order when no seed is given.
const MESH_ANCHORS: ReadonlyArray<readonly [number, number]> = [[0, 0], [100, 0], [100, 100], [0, 100], [50, 50], [50, 0], [100, 50], [50, 100], [0, 50]];

export const meshGradient: Engine = {
  id: 'mesh-gradient',
  params: {
    input: { type: 'text', description: 'Two to nine colours as hex, CSS names, rgb(), hsl() or oklch(), one per line (or comma-separated on one line). The first is also the base colour.', required: true },
    seed: { type: 'string', description: 'Any text: places the colour blobs pseudo-randomly, the same way for the same seed. Empty uses fixed corner, centre and edge positions.', default: '' },
    spread: { type: 'number', description: 'How far each colour reaches before fading out, in percent (10-100).', default: 50 },
  },
  run({ input, seed, spread }) {
    const colors = splitList(input).map((item, i) => toHex(readCssColor(item, `colour ${i + 1}`).color));
    if (colors.length < 2 || colors.length > 9) throw new ToolError('Give two to nine colours, one per line');
    inRange('spread', spread, 10, 100);
    const random = seed === '' ? undefined : randomSource(seed);
    const layers = colors.map((color, i) => {
      const [x, y] = random ? [Math.floor(random() * 101), Math.floor(random() * 101)] : MESH_ANCHORS[i]!;
      return { color, x, y };
    });
    const image = layers.map(({ color, x, y }) => `radial-gradient(at ${x}% ${y}%, ${color} 0px, transparent ${num(spread)}%)`).join(', ');
    const result = lines([['background-color', colors[0]!], ['background-image', image]], 'Preview of the mesh gradient');
    return { text: result.text, data: { ...result.data, layers } };
  },
};

export const noiseTexture: Engine = {
  id: 'noise-texture',
  params: {
    width: { type: 'number', description: 'Width in px.', default: 400 },
    height: { type: 'number', description: 'Height in px.', default: 400 },
    ...NOISE_PARAMS,
    opacity: { ...NOISE_PARAMS.opacity, default: 1 },
  },
  run({ width, height, frequency, octaves, seed, type, opacity, monochrome }) {
    const svg = noiseSvg({ width, height, frequency, octaves, seed, type, opacity, monochrome });
    return { text: svg, data: { width, height, bytes: new TextEncoder().encode(svg).length } };
  },
};

export const placeholder: Engine = {
  id: 'placeholder-image',
  params: {
    width: { type: 'number', description: 'Width in px (1-10000).', default: 600 },
    height: { type: 'number', description: 'Height in px (1-10000).', default: 400 },
    input: { type: 'text', label: 'Label text', description: 'Label drawn in the centre; defaults to the dimensions, e.g. "600 × 400".', default: '' },
    background: { type: 'string', label: 'Background colour', description: 'Background colour as hex, rgb() or hsl().', default: '#cccccc' },
    color: { type: 'string', label: 'Text colour', description: 'Label colour as hex, rgb() or hsl().', default: '#666666' },
    fontSize: { type: 'number', description: 'Label size in px; 0 picks one that fits (a fifth of the shorter side, narrowed for long labels).', default: 0 },
    format: { type: 'enum', values: ['svg', 'data-uri'], description: 'Raw SVG markup, or a data: URI usable as an image source.', default: 'svg' },
  },
  run({ width, height, input, background, color, fontSize, format }) {
    inRange('width', width, 1, 10000, true);
    inRange('height', height, 1, 10000, true);
    inRange('fontSize', fontSize, 0, 5000);
    const label = input.trim() === '' ? `${width} × ${height}` : input.trim().replace(/\s+/g, ' ');
    const length = [...label].length;
    // Assume about 0.6em per character so the label stays inside 90% of the width.
    const size = fontSize > 0 ? fontSize : Math.max(1, Math.floor(Math.min(Math.min(width, height) / 5, (width * 0.9) / (length * 0.6))));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(label)}">`
      + `<rect width="100%" height="100%" fill="${toHex(parseColor(background, 'background'))}"/>`
      + `<text x="50%" y="50%" fill="${toHex(parseColor(color, 'color'))}" font-family="sans-serif" font-size="${num(size)}" text-anchor="middle" dominant-baseline="central">${escapeXml(label)}</text></svg>`;
    const text = format === 'svg' ? svg : `data:image/svg+xml,${encodeComponent(svg, 'The label')}`;
    // data.svg lets the page show the picture for a data: URI too.
    return { text, data: { width, height, label, fontSize: size, format, svg } };
  },
};
