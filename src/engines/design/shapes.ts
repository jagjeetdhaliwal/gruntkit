import { ToolError, type Engine } from '../../registry.ts';
import { relativeLuminance } from './color.ts';
import { readColor } from './colorkit.ts';
import { escapeXml, inRange, num, parseColor, randomSource, toHex } from './util.ts';

// SVG shapes for page design: waves, section dividers, squircles and monograms. Each returns the
// SVG markup as text and in data.svg, so the site can show it.

const hexOf = (text: string, label: string) => toHex({ ...readColor(text, label), a: 1 });
const n2 = (value: number) => num(value, 2);

// ------------------------------------------------------------------ waves

/**
 * A smooth line through points spaced evenly across the width: each segment is a cubic Bezier
 * whose control points sit halfway along it at the heights of its two ends, so the curve is flat
 * at every crest and trough.
 */
function smoothLine(points: [number, number][]): string {
  let d = `M${n2(points[0]![0])} ${n2(points[0]![1])}`;
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1]!;
    const [x1, y1] = points[i]!;
    const mid = (x0 + x1) / 2;
    d += `C${n2(mid)} ${n2(y0)} ${n2(mid)} ${n2(y1)} ${n2(x1)} ${n2(y1)}`;
  }
  return d;
}

export const svgWave: Engine = {
  id: 'svg-wave',
  params: {
    width: { type: 'number', description: 'Width of the SVG in pixels (100-4000); it stretches to any width when used as a background.', default: 1440 },
    height: { type: 'number', description: 'Height in pixels (20-1000).', default: 240 },
    waves: { type: 'number', description: 'Crests across the width (1-20).', default: 3 },
    amplitude: { type: 'number', description: 'Height of the swell as a percentage of the height (5-100).', default: 40 },
    layers: { type: 'number', description: 'Stacked waves (1-5), each fainter and shifted.', default: 1 },
    color: { type: 'string', description: 'Fill colour.', default: '#3b82f6' },
    position: { type: 'enum', values: ['bottom', 'top'], description: 'bottom fills under the wave (for the foot of a section); top fills above it.', default: 'bottom' },
    seed: { type: 'string', description: 'Empty gives a regular wave; any text makes uneven crests, the same each time for the same seed.', default: '' },
  },
  run(args) {
    const width = inRange('width', args.width, 100, 4000, true);
    const height = inRange('height', args.height, 20, 1000, true);
    const waves = inRange('waves', args.waves, 1, 20, true);
    const amplitude = inRange('amplitude', args.amplitude, 5, 100) / 100;
    const layers = inRange('layers', args.layers, 1, 5, true);
    const fill = hexOf(args.color, 'color');
    const random = args.seed === '' ? () => 1 : randomSource(String(args.seed));
    const paths: string[] = [];
    for (let layer = 0; layer < layers; layer++) {
      // Each layer sits a little lower and is shifted by part of a crest.
      const swing = (height * amplitude) / 2;
      const middle = height / 2 + (layer - (layers - 1) / 2) * (height * 0.12);
      const shift = (layer / layers) * (width / waves / 2);
      const count = waves * 2 + 2;
      const step = width / (waves * 2);
      const points: [number, number][] = [];
      for (let i = 0; i < count; i++) {
        const scale = args.seed === '' ? 1 : 0.45 + 0.55 * random();
        const sign = i % 2 === 0 ? -1 : 1;
        points.push([i * step - shift, Math.min(height, Math.max(0, middle + sign * swing * scale))]);
      }
      const line = smoothLine(points);
      const close = args.position === 'bottom' ? `V${height}H${n2(points[0]![0])}Z` : `V0H${n2(points[0]![0])}Z`;
      const opacity = layers === 1 ? '' : ` fill-opacity="${num(1 - (layers - 1 - layer) * (0.6 / layers), 2)}"`;
      paths.push(`<path d="${line}${close}" fill="${fill}"${opacity}/>`);
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" preserveAspectRatio="none"><title>Wave</title>${paths.join('')}</svg>`;
    return { text: svg, data: { width, height, svg } };
  },
};

// ------------------------------------------------------------------ section dividers

const DIVIDERS = ['curve', 'curve-asymmetric', 'tilt', 'triangle', 'arrow', 'zigzag', 'scallops', 'book'] as const;

/** The divider's filled shape in a 1200 x 120 box, filled from the top edge down to the curve. */
function dividerPath(shape: string, teeth: number): string {
  const W = 1200;
  const H = 120;
  switch (shape) {
    case 'curve': return `M0 0H${W}V0C${W * 0.75} ${H * 1.3} ${W * 0.25} ${H * 1.3} 0 0Z`;
    case 'curve-asymmetric': return `M0 0H${W}V0C${W * 0.85} ${H * 1.6} ${W * 0.35} ${H * 0.4} 0 ${H * 0.6}Z`;
    case 'tilt': return `M0 0H${W}V${H}Z`;
    case 'triangle': return `M0 0H${W}L${W / 2} ${H}Z`;
    case 'arrow': return `M0 0H${W}V${H * 0.35}H${W / 2 + 40}L${W / 2} ${H}L${W / 2 - 40} ${H * 0.35}H0Z`;
    case 'book': return `M0 0H${W}V${H * 0.3}Q${W * 0.75} ${H * 0.3} ${W / 2} ${H}Q${W * 0.25} ${H * 0.3} 0 ${H * 0.3}Z`;
    case 'zigzag': {
      const step = W / teeth;
      let d = `M0 0H${W}V0`;
      for (let i = teeth - 1; i >= 0; i--) d += `L${n2(i * step + step / 2)} ${H}L${n2(i * step)} 0`;
      return `${d}Z`;
    }
    default: {
      // scallops: half circles hanging from the top edge.
      const step = W / teeth;
      let d = `M0 0H${W}`;
      for (let i = teeth - 1; i >= 0; i--) d += `A${n2(step / 2)} ${H} 0 0 1 ${n2(i * step)} 0`;
      return `${d}Z`;
    }
  }
}

export const shapeDivider: Engine = {
  id: 'shape-divider',
  params: {
    shape: { type: 'enum', values: DIVIDERS, description: 'The edge shape.', default: 'curve' },
    color: { type: 'string', description: 'Fill colour: the background of the section next to the edge.', default: '#ffffff' },
    height: { type: 'number', description: 'Height of the divider in CSS pixels (10-400).', default: 80 },
    position: { type: 'enum', values: ['top', 'bottom'], description: 'Which edge of the section it sits on.', default: 'bottom' },
    flip: { type: 'boolean', description: 'Mirror it left to right.', default: false },
    invert: { type: 'boolean', description: 'Fill the other side of the line, so the shape bites into the section instead of hanging from it.', default: false },
    teeth: { type: 'number', description: 'Points or scallops across the width, for zigzag and scallops (2-60).', default: 12 },
  },
  run(args) {
    const height = inRange('height', args.height, 10, 400, true);
    const teeth = inRange('teeth', args.teeth, 2, 60, true);
    const fill = hexOf(args.color, 'color');
    let d = dividerPath(args.shape, teeth);
    if (args.invert) d = `M0 0V120H1200V0Z${d}`;
    const transforms = [args.flip ? 'scale(-1 1)' : '', args.position === 'bottom' ? 'scale(1 -1)' : ''].filter(Boolean);
    const origin = transforms.length ? ` transform="translate(${args.flip ? 1200 : 0} ${args.position === 'bottom' ? 120 : 0}) ${transforms.join(' ')}"` : '';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 120" preserveAspectRatio="none" width="1200" height="${height}"><title>Divider</title><path${origin} d="${d}" fill="${fill}"${args.invert ? ' fill-rule="evenodd"' : ''}/></svg>`;
    const side = args.position;
    const html = `<div class="divider divider--${side}" aria-hidden="true">\n  ${svg.replace(/<title>.*?<\/title>/, '').replace(' width="1200"', '').replace(` height="${height}"`, '')}\n</div>`;
    const css = `.divider {\n  position: absolute;\n  left: 0;\n  width: 100%;\n  line-height: 0;\n  pointer-events: none;\n}\n.divider--${side} { ${side}: 0; }\n.divider svg {\n  display: block;\n  width: 100%;\n  height: ${height}px;\n}`;
    // The preview shows the edge between a sample section in a contrasting grey and the section in
    // the divider's colour, so a white divider on a white page is still visible.
    const backdrop = relativeLuminance(parseColor(fill)) > 0.4 ? '#475569' : '#e2e8f0';
    const band = 48;
    const total = height + 2 * band;
    const inner = svg.replace(/<title>.*?<\/title>/, '').replace('<svg xmlns="http://www.w3.org/2000/svg"', `<svg y="${band}"`);
    const preview = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="${total}" viewBox="0 0 1200 ${total}"><title>Preview: the ${escapeXml(args.shape)} divider in ${fill} at the ${side} of a grey sample section</title>`
      + (side === 'bottom'
        ? `<rect width="1200" height="${band + height}" fill="${backdrop}"/><rect y="${band + height - 1}" width="1200" height="${band + 1}" fill="${fill}"/>`
        : `<rect y="${band}" width="1200" height="${band + height}" fill="${backdrop}"/><rect width="1200" height="${band + 1}" fill="${fill}"/>`)
      + `${inner}</svg>`;
    return {
      text: `${html}\n\n/* The section needs position: relative. */\n${css}`,
      data: { shape: args.shape, divider: svg, svg: preview, html, css },
    };
  },
};

// ------------------------------------------------------------------ squircle

export const squircle: Engine = {
  id: 'squircle',
  params: {
    size: { type: 'number', description: 'Width and height in pixels (16-2048).', default: 512 },
    exponent: { type: 'number', description: 'Superellipse exponent n in |x|^n + |y|^n = 1 (2-12): 2 is a circle, about 5 is the soft app-icon shape, higher gets squarer.', default: 5 },
    color: { type: 'string', description: 'Fill colour.', default: '#3b82f6' },
    points: { type: 'number', description: 'Points around the outline (32-720); more is smoother and longer.', default: 128 },
  },
  run(args) {
    const size = inRange('size', args.size, 16, 2048, true);
    const exponent = inRange('exponent', args.exponent, 2, 12);
    const count = inRange('points', args.points, 32, 720, true);
    if (count % 4 !== 0) throw new ToolError('points must be a multiple of 4, so the shape stays symmetric');
    const fill = hexOf(args.color, 'color');
    const r = size / 2;
    const coords: string[] = [];
    for (let i = 0; i < count; i++) {
      const t = (i / count) * Math.PI * 2;
      const [c, s] = [Math.cos(t), Math.sin(t)];
      const x = r + r * Math.sign(c) * Math.abs(c) ** (2 / exponent);
      const y = r + r * Math.sign(s) * Math.abs(s) ** (2 / exponent);
      coords.push(`${n2(x)} ${n2(y)}`);
    }
    const d = `M${coords[0]}L${coords.slice(1).join(' ')}Z`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><title>Squircle</title><path d="${d}" fill="${fill}"/></svg>`;
    const css = `clip-path: path("${d}");`;
    return { text: `${svg}\n\n/* Clip a ${size}x${size} px element to the same shape: */\n${css}`, data: { size, exponent, path: d, svg, css } };
  },
};

// ------------------------------------------------------------------ monogram

const FONTS: Record<string, string> = {
  serif: "Georgia, 'Times New Roman', serif",
  sans: "'Helvetica Neue', Arial, sans-serif",
  mono: "'Courier New', monospace",
};

function frame(shape: string, size: number, fill: string, ring: string): string {
  const c = size / 2;
  const stroke = ring ? ` stroke="${ring}" stroke-width="${n2(size * 0.03)}"` : '';
  const inset = ring ? size * 0.015 : 0;
  // A mitred corner reaches half the stroke / sin(half the corner angle) beyond the point.
  const pointed = (halfAngle: number) => inset / Math.sin(halfAngle);
  switch (shape) {
    case 'circle': return `<circle cx="${c}" cy="${c}" r="${n2(c - inset)}" fill="${fill}"${stroke}/>`;
    case 'square': return `<rect x="${n2(inset)}" y="${n2(inset)}" width="${n2(size - 2 * inset)}" height="${n2(size - 2 * inset)}" fill="${fill}"${stroke}/>`;
    case 'rounded': return `<rect x="${n2(inset)}" y="${n2(inset)}" width="${n2(size - 2 * inset)}" height="${n2(size - 2 * inset)}" rx="${n2(size * 0.18)}" fill="${fill}"${stroke}/>`;
    case 'diamond': {
      const d = pointed(Math.PI / 4);
      return `<path d="M${c} ${n2(d)}L${n2(size - d)} ${c}L${c} ${n2(size - d)}L${n2(d)} ${c}Z" fill="${fill}"${stroke}/>`;
    }
    case 'hexagon': {
      const r = c - pointed(Math.PI / 3);
      const pts = Array.from({ length: 6 }, (_, i) => { const a = (Math.PI / 3) * i - Math.PI / 2; return `${n2(c + r * Math.cos(a))} ${n2(c + r * Math.sin(a))}`; });
      return `<path d="M${pts.join('L')}Z" fill="${fill}"${stroke}/>`;
    }
    default: return '';
  }
}

const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'mx', 'dr', 'prof', 'sir', 'dame', 'rev', 'jr', 'sr', 'ii', 'iii', 'iv', 'phd', 'md', 'esq']);
const PARTICLES = new Set(['van', 'von', 'der', 'den', 'de', 'del', 'della', 'di', 'da', 'du', 'des', 'la', 'le', 'dos', 'das', 'ter', 'ten', 'zu', 'af', 'av']);

/**
 * The words of a name whose initials make the monogram, given name first. Titles and suffixes
 * (Dr, Mrs, Jr, III) are dropped, "Surname, Given" is turned round, and lower-case particles
 * (van, der, de, von) are left out so the surname gives its main initial.
 */
function nameWords(raw: string): string[] {
  const split = (text: string) => text.split(/[\s.-]+/).filter(Boolean);
  const clean = (list: string[]) => list.filter((word) => !TITLES.has(word.toLowerCase()));
  const [head, ...rest] = raw.split(',');
  const after = clean(split(rest.join(' ')));
  let words = after.length && clean(split(head!)).length ? [...after, ...clean(split(head!))] : clean(split(raw));
  if (!words.length) return split(raw);
  const main = words.filter((word, i) => !(PARTICLES.has(word) && i < words.length - 1));
  if (main.length) words = main;
  return words;
}

export const monogram: Engine = {
  id: 'monogram',
  params: {
    input: { type: 'string', description: 'A name (its initials are used) or the letters themselves, up to 3.', required: true },
    style: { type: 'enum', values: ['initials', 'classic'], description: 'initials writes the letters in order; classic puts the surname initial in the middle, larger (first, LAST, middle), as on engraved monograms.', default: 'initials' },
    shape: { type: 'enum', values: ['circle', 'square', 'rounded', 'diamond', 'hexagon', 'none'], description: 'Shape behind the letters.', default: 'circle' },
    font: { type: 'enum', values: Object.keys(FONTS), description: 'Type style; the exact face is whatever the viewer has installed of that kind.', default: 'serif' },
    color: { type: 'string', description: 'Letter colour.', default: '#ffffff' },
    background: { type: 'string', description: 'Shape colour.', default: '#1e293b' },
    ring: { type: 'string', description: 'Outline colour for the shape; empty for none.', default: '' },
    size: { type: 'number', description: 'Width and height in pixels (32-2048).', default: 512 },
  },
  run(args) {
    const size = inRange('size', args.size, 32, 2048, true);
    const raw = String(args.input).trim();
    if (!raw) throw new ToolError('Give a name or up to 3 letters');
    const words = nameWords(raw);
    const firsts = words.map((w) => [...w][0]!);
    const one = [...words[0]!];
    let letters = words.length > 3 ? [firsts[0]!, firsts[1]!, firsts[firsts.length - 1]!] : words.length > 1 ? firsts : one.length <= 3 ? one : [one[0]!];
    letters = letters.map((l) => l.toLocaleUpperCase());
    const fg = hexOf(args.color, 'color');
    const bg = hexOf(args.background, 'background');
    const ring = String(args.ring).trim() ? hexOf(args.ring, 'ring') : '';
    const family = FONTS[args.font]!;
    const c = size / 2;
    const shapeScale = args.shape === 'diamond' ? 0.7 : args.shape === 'none' ? 1 : 0.85;
    let text: string;
    let order = letters;
    if (args.style === 'classic' && letters.length === 3) {
      // Given first, middle, last: show first, LAST, middle.
      order = [letters[0]!, letters[2]!, letters[1]!];
      const small = size * 0.26 * shapeScale;
      const big = size * 0.42 * shapeScale;
      const gap = size * 0.25 * shapeScale;
      text = `<text x="${n2(c - gap)}" y="${c}" font-size="${n2(small)}">${escapeXml(order[0]!)}</text><text x="${c}" y="${c}" font-size="${n2(big)}">${escapeXml(order[1]!)}</text><text x="${n2(c + gap)}" y="${c}" font-size="${n2(small)}">${escapeXml(order[2]!)}</text>`;
    } else {
      const fontSize = size * shapeScale * (letters.length === 1 ? 0.55 : letters.length === 2 ? 0.42 : 0.32);
      text = `<text x="${c}" y="${c}" font-size="${n2(fontSize)}" letter-spacing="${n2(fontSize * 0.02)}">${escapeXml(letters.join(''))}</text>`;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><title>Monogram ${escapeXml(order.join(''))}</title>${frame(args.shape, size, bg, ring)}<g fill="${fg}" font-family="${escapeXml(family)}" font-weight="600" text-anchor="middle" dominant-baseline="central">${text}</g></svg>`;
    return { text: svg, data: { letters: order.join(''), svg } };
  },
};
