// SVG to vector PDF. The SVG is parsed here and each shape is written as PDF
// path operators, so lines and curves stay sharp at any zoom and print size.
// Covered: paths (all commands, arcs included), basic shapes, groups, <use>,
// transforms, fill and stroke with their opacity, rules, caps, joins and dashes,
// simple <style> rules, plain text in the standard PDF fonts, and PNG or JPEG
// images given as data URLs. Gradients are drawn as the mean of their stops;
// filters, masks, clip paths and patterns are left out and reported.
import {
  appendBezierCurve, beginText, closePath, concatTransformationMatrix, drawObject, endText, lineTo, moveTo, PDFOperator, PDFOperatorNames,
  popGraphicsState, pushGraphicsState, setDashPattern, setFillingRgbColor, setFontAndSize, setGraphicsState, setLineCap, setLineJoin, setLineWidth,
  setStrokingRgbColor, setTextMatrix, showText, StandardFonts, PDFNumber, LineCapStyle, LineJoinStyle,
  type PDFDocument, type PDFFont, type PDFPage,
} from 'pdf-lib';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { newPdf, pdfResult, round2 } from '../pdf/util.ts';
import { parseColor } from '../design/util.ts';

// --------------------------------------------------------------------- XML

interface Node { name: string; attrs: Record<string, string>; children: Node[]; text: string }

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unescape = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, code: string) => {
  if (code[0] === '#') return String.fromCodePoint(code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1)));
  return ENTITIES[code] ?? whole;
});

export function parseXml(source: string): Node {
  const root: Node = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  let at = 0;
  while (at < source.length) {
    const lt = source.indexOf('<', at);
    const textEnd = lt === -1 ? source.length : lt;
    if (textEnd > at) stack.at(-1)!.text += unescape(source.slice(at, textEnd));
    if (lt === -1) break;
    if (source.startsWith('<!--', lt)) { const end = source.indexOf('-->', lt); at = end === -1 ? source.length : end + 3; continue; }
    if (source.startsWith('<![CDATA[', lt)) { const end = source.indexOf(']]>', lt); stack.at(-1)!.text += source.slice(lt + 9, end === -1 ? source.length : end); at = end === -1 ? source.length : end + 3; continue; }
    if (source[lt + 1] === '?' || source[lt + 1] === '!') {
      // Declarations and a DOCTYPE, which may hold an internal subset in brackets.
      let depth = 0;
      let i = lt + 1;
      for (; i < source.length; i++) { if (source[i] === '[') depth++; else if (source[i] === ']') depth--; else if (source[i] === '>' && depth <= 0) break; }
      at = i + 1;
      continue;
    }
    if (source[lt + 1] === '/') {
      const end = source.indexOf('>', lt);
      const name = source.slice(lt + 2, end).trim();
      while (stack.length > 1 && stack.at(-1)!.name !== name) stack.pop();
      if (stack.length > 1) stack.pop();
      at = end + 1;
      continue;
    }
    const tag = /^<([^\s/>]+)/.exec(source.slice(lt, lt + 200));
    if (!tag) { stack.at(-1)!.text += '<'; at = lt + 1; continue; }
    const node: Node = { name: tag[1]!, attrs: {}, children: [], text: '' };
    let i = lt + tag[0].length;
    for (;;) {
      while (/\s/.test(source[i] ?? '')) i++;
      if (source[i] === '>' || source[i] === '/' || i >= source.length) break;
      const nameMatch = /^[^\s=/>]+/.exec(source.slice(i, i + 200));
      if (!nameMatch) { i++; continue; }
      i += nameMatch[0].length;
      while (/\s/.test(source[i] ?? '')) i++;
      let value = '';
      if (source[i] === '=') {
        i++;
        while (/\s/.test(source[i] ?? '')) i++;
        const quote = source[i];
        if (quote === '"' || quote === "'") { const end = source.indexOf(quote, i + 1); value = source.slice(i + 1, end === -1 ? source.length : end); i = end === -1 ? source.length : end + 1; }
        else { const m = /^[^\s>]+/.exec(source.slice(i)); value = m?.[0] ?? ''; i += value.length; }
      }
      node.attrs[nameMatch[0]] = unescape(value);
    }
    const selfClosing = source[i] === '/';
    at = source.indexOf('>', i) + 1 || source.length;
    stack.at(-1)!.children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return root;
}

// ----------------------------------------------------------------- colours

const NAMED = 'aliceblue:f0f8ff,antiquewhite:faebd7,aqua:00ffff,aquamarine:7fffd4,azure:f0ffff,beige:f5f5dc,bisque:ffe4c4,black:000000,blanchedalmond:ffebcd,blue:0000ff,blueviolet:8a2be2,brown:a52a2a,burlywood:deb887,cadetblue:5f9ea0,chartreuse:7fff00,chocolate:d2691e,coral:ff7f50,cornflowerblue:6495ed,cornsilk:fff8dc,crimson:dc143c,cyan:00ffff,darkblue:00008b,darkcyan:008b8b,darkgoldenrod:b8860b,darkgray:a9a9a9,darkgreen:006400,darkgrey:a9a9a9,darkkhaki:bdb76b,darkmagenta:8b008b,darkolivegreen:556b2f,darkorange:ff8c00,darkorchid:9932cc,darkred:8b0000,darksalmon:e9967a,darkseagreen:8fbc8f,darkslateblue:483d8b,darkslategray:2f4f4f,darkslategrey:2f4f4f,darkturquoise:00ced1,darkviolet:9400d3,deeppink:ff1493,deepskyblue:00bfff,dimgray:696969,dimgrey:696969,dodgerblue:1e90ff,firebrick:b22222,floralwhite:fffaf0,forestgreen:228b22,fuchsia:ff00ff,gainsboro:dcdcdc,ghostwhite:f8f8ff,gold:ffd700,goldenrod:daa520,gray:808080,green:008000,greenyellow:adff2f,grey:808080,honeydew:f0fff0,hotpink:ff69b4,indianred:cd5c5c,indigo:4b0082,ivory:fffff0,khaki:f0e68c,lavender:e6e6fa,lavenderblush:fff0f5,lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6,lightcoral:f08080,lightcyan:e0ffff,lightgoldenrodyellow:fafad2,lightgray:d3d3d3,lightgreen:90ee90,lightgrey:d3d3d3,lightpink:ffb6c1,lightsalmon:ffa07a,lightseagreen:20b2aa,lightskyblue:87cefa,lightslategray:778899,lightslategrey:778899,lightsteelblue:b0c4de,lightyellow:ffffe0,lime:00ff00,limegreen:32cd32,linen:faf0e6,magenta:ff00ff,maroon:800000,mediumaquamarine:66cdaa,mediumblue:0000cd,mediumorchid:ba55d3,mediumpurple:9370db,mediumseagreen:3cb371,mediumslateblue:7b68ee,mediumspringgreen:00fa9a,mediumturquoise:48d1cc,mediumvioletred:c71585,midnightblue:191970,mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,navajowhite:ffdead,navy:000080,oldlace:fdf5e6,olive:808000,olivedrab:6b8e23,orange:ffa500,orangered:ff4500,orchid:da70d6,palegoldenrod:eee8aa,palegreen:98fb98,paleturquoise:afeeee,palevioletred:db7093,papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,pink:ffc0cb,plum:dda0dd,powderblue:b0e0e6,purple:800080,rebeccapurple:663399,red:ff0000,rosybrown:bc8f8f,royalblue:4169e1,saddlebrown:8b4513,salmon:fa8072,sandybrown:f4a460,seagreen:2e8b57,seashell:fff5ee,sienna:a0522d,silver:c0c0c0,skyblue:87ceeb,slateblue:6a5acd,slategray:708090,slategrey:708090,snow:fffafa,springgreen:00ff7f,steelblue:4682b4,tan:d2b48c,teal:008080,thistle:d8bfd8,tomato:ff6347,turquoise:40e0d0,violet:ee82ee,wheat:f5deb3,white:ffffff,whitesmoke:f5f5f5,yellow:ffff00,yellowgreen:9acd32';
const NAMED_COLORS = new Map(NAMED.split(',').map((pair) => pair.split(':') as [string, string]));

interface Paint { r: number; g: number; b: number; a: number }

// ------------------------------------------------------------------- maths

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;
const numbers = (text: string): number[] => (text.match(NUMBER) ?? []).map(Number);

export function parseTransform(text: string): Matrix {
  let m = IDENTITY;
  for (const part of text.matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const v = numbers(part[2]!);
    let n: Matrix = IDENTITY;
    switch (part[1]) {
      case 'matrix': if (v.length === 6) n = v as Matrix; break;
      case 'translate': n = [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0]; break;
      case 'scale': n = [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0]; break;
      case 'rotate': {
        const a = ((v[0] ?? 0) * Math.PI) / 180;
        const [cx, cy] = [v[1] ?? 0, v[2] ?? 0];
        n = multiply(multiply([1, 0, 0, 1, cx, cy], [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]), [1, 0, 0, 1, -cx, -cy]);
        break;
      }
      case 'skewX': n = [1, 0, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 1, 0, 0]; break;
      case 'skewY': n = [1, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0]; break;
    }
    m = multiply(m, n);
  }
  return m;
}

// ------------------------------------------------------------------- paths

/** A path as absolute moves, lines and cubic curves. */
type Segment = ['M', number, number] | ['L', number, number] | ['C', number, number, number, number, number, number] | ['Z'];

/** An SVG arc as cubic curves (the endpoint-to-centre conversion of SVG 1.1, appendix F.6). */
function arcToCubics(x1: number, y1: number, rxIn: number, ryIn: number, angle: number, large: boolean, sweep: boolean, x2: number, y2: number): Segment[] {
  if (x1 === x2 && y1 === y2) return [];
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) return [['L', x2, y2]];
  const phi = (angle * Math.PI) / 180;
  const [cos, sin] = [Math.cos(phi), Math.sin(phi)];
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const xp = cos * dx + sin * dy;
  const yp = -sin * dx + cos * dy;
  const lambda = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const sign = large === sweep ? -1 : 1;
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  const coef = sign * Math.sqrt(Math.max(0, num / (rx * rx * yp * yp + ry * ry * xp * xp)));
  const cxp = (coef * rx * yp) / ry;
  const cyp = (-coef * ry * xp) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const vector = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const a = Math.acos(Math.min(1, Math.max(-1, dot / len)));
    return ux * vy - uy * vx < 0 ? -a : a;
  };
  const theta = vector(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let delta = vector((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  const pieces = Math.ceil(Math.abs(delta) / (Math.PI / 2));
  const step = delta / pieces;
  const k = (4 / 3) * Math.tan(step / 4);
  const point = (t: number): [number, number] => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos];
  const derivative = (t: number): [number, number] => [-rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos];
  const out: Segment[] = [];
  for (let i = 0; i < pieces; i++) {
    const t1 = theta + i * step;
    const t2 = t1 + step;
    const [p1, d1, p2, d2] = [point(t1), derivative(t1), point(t2), derivative(t2)];
    out.push(['C', p1[0] + k * d1[0], p1[1] + k * d1[1], p2[0] - k * d2[0], p2[1] - k * d2[1], i === pieces - 1 ? x2 : p2[0], i === pieces - 1 ? y2 : p2[1]]);
  }
  return out;
}

export function parsePath(d: string): Segment[] {
  const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const out: Segment[] = [];
  let i = 0;
  let command = '';
  let [x, y, startX, startY] = [0, 0, 0, 0];
  let lastControl: [number, number] | undefined;
  let lastQuad: [number, number] | undefined;
  const num = () => { const t = tokens[i++]; if (t === undefined || /[a-z]/i.test(t)) throw new ToolError(`Path data "${d.slice(0, 60)}" is malformed`); return Number(t); };
  const flag = () => {
    // Arc flags may be written without separators ("a1 1 0 01 5 5"): take one digit.
    const t = tokens[i]!;
    if (t.length > 1 && (t[0] === '0' || t[0] === '1') && !t.startsWith('0.')) { tokens[i] = t.slice(1); return t[0] === '1'; }
    i++;
    return t === '1';
  };
  while (i < tokens.length) {
    if (/[a-z]/i.test(tokens[i]!)) command = tokens[i++]!;
    else if (!command) throw new ToolError(`Path data "${d.slice(0, 60)}" does not start with a command`);
    const rel = command === command.toLowerCase();
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    const upper = command.toUpperCase();
    let control: [number, number] | undefined;
    let quad: [number, number] | undefined;
    switch (upper) {
      case 'M':
        x = ox + num(); y = oy + num(); startX = x; startY = y;
        out.push(['M', x, y]);
        command = rel ? 'l' : 'L';
        break;
      case 'L': x = ox + num(); y = oy + num(); out.push(['L', x, y]); break;
      case 'H': x = ox + num(); out.push(['L', x, y]); break;
      case 'V': y = oy + num(); out.push(['L', x, y]); break;
      case 'C': {
        const c = [ox + num(), oy + num(), ox + num(), oy + num(), ox + num(), oy + num()] as const;
        out.push(['C', ...c]);
        control = [c[2], c[3]];
        [x, y] = [c[4], c[5]];
        break;
      }
      case 'S': {
        const [rx, ry] = lastControl ? [2 * x - lastControl[0], 2 * y - lastControl[1]] : [x, y];
        const c = [ox + num(), oy + num(), ox + num(), oy + num()] as const;
        out.push(['C', rx, ry, ...c]);
        control = [c[0], c[1]];
        [x, y] = [c[2], c[3]];
        break;
      }
      case 'Q': case 'T': {
        const q: [number, number] = upper === 'Q' ? [ox + num(), oy + num()] : lastQuad ? [2 * x - lastQuad[0], 2 * y - lastQuad[1]] : [x, y];
        const [ex, ey] = [ox + num(), oy + num()];
        out.push(['C', x + (2 / 3) * (q[0] - x), y + (2 / 3) * (q[1] - y), ex + (2 / 3) * (q[0] - ex), ey + (2 / 3) * (q[1] - ey), ex, ey]);
        quad = q;
        [x, y] = [ex, ey];
        break;
      }
      case 'A': {
        const [rx, ry, angle] = [num(), num(), num()];
        const large = flag();
        const sweep = flag();
        const [ex, ey] = [ox + num(), oy + num()];
        out.push(...arcToCubics(x, y, rx, ry, angle, large, sweep, ex, ey));
        [x, y] = [ex, ey];
        break;
      }
      case 'Z': out.push(['Z']); [x, y] = [startX, startY]; break;
      default: throw new ToolError(`Unknown path command "${command}"`);
    }
    lastControl = control;
    lastQuad = quad;
  }
  return out;
}

const ellipse = (cx: number, cy: number, rx: number, ry: number): Segment[] => {
  const k = 0.5522847498;
  return [
    ['M', cx + rx, cy],
    ['C', cx + rx, cy + k * ry, cx + k * rx, cy + ry, cx, cy + ry],
    ['C', cx - k * rx, cy + ry, cx - rx, cy + k * ry, cx - rx, cy],
    ['C', cx - rx, cy - k * ry, cx - k * rx, cy - ry, cx, cy - ry],
    ['C', cx + k * rx, cy - ry, cx + rx, cy - k * ry, cx + rx, cy],
    ['Z'],
  ];
};

// ----------------------------------------------------------------- styles

const INHERITED = new Set(['fill', 'stroke', 'stroke-width', 'fill-opacity', 'stroke-opacity', 'fill-rule', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'font-size', 'font-family', 'font-weight', 'font-style', 'text-anchor', 'visibility', 'color']);
const PROPERTIES = new Set([...INHERITED, 'opacity', 'display', 'clip-path', 'mask', 'filter']);

interface Rule { tag?: string; id?: string; classes: string[]; decls: Record<string, string> }

function parseCss(text: string): Rule[] {
  const rules: Rule[] = [];
  for (const block of text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const decls = declarations(block[2]!);
    for (const selector of block[1]!.split(',').map((s) => s.trim())) {
      const m = /^([a-zA-Z][\w-]*)?(#[\w-]+)?((?:\.[\w-]+)*)$/.exec(selector);
      if (!m || selector === '') continue;
      rules.push({ ...(m[1] ? { tag: m[1] } : {}), ...(m[2] ? { id: m[2].slice(1) } : {}), classes: m[3] ? m[3].split('.').filter(Boolean) : [], decls });
    }
  }
  return rules;
}

function declarations(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of text.split(';')) {
    const colon = part.indexOf(':');
    if (colon < 0) continue;
    out[part.slice(0, colon).trim().toLowerCase()] = part.slice(colon + 1).replace(/!important/i, '').trim();
  }
  return out;
}

// ------------------------------------------------------------------- units

const UNIT: Record<string, number> = { '': 0.75, px: 0.75, pt: 1, pc: 12, in: 72, cm: 72 / 2.54, mm: 72 / 25.4 };

/** A length in user units (px); `percentOf` resolves percentages. */
function length(value: string | undefined, percentOf = 0, fontSize = 16): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s*(px|pt|pc|in|cm|mm|em|ex|%)?\s*$/.exec(value);
  if (!m) return undefined;
  const n = Number(m[1]);
  const unit = m[2] ?? '';
  if (unit === '%') return (n / 100) * percentOf;
  if (unit === 'em') return n * fontSize;
  if (unit === 'ex') return n * fontSize * 0.5;
  return (n * UNIT[unit]!) / 0.75;
}

// ------------------------------------------------------------------ render

interface Style { [key: string]: string }

class Renderer {
  readonly notes = new Set<string>();
  shapes = 0;
  private readonly byId = new Map<string, Node>();
  private readonly rules: Rule[] = [];
  private states = 0;
  private readonly fonts = new Map<string, PDFFont>();
  private fontNames = 0;
  private images = 0;

  private readonly doc: PDFDocument;
  private readonly page: PDFPage;
  private readonly viewport: { width: number; height: number };

  constructor(doc: PDFDocument, page: PDFPage, root: Node, viewport: { width: number; height: number }) {
    this.doc = doc;
    this.page = page;
    this.viewport = viewport;
    const index = (node: Node) => {
      if (node.attrs.id) this.byId.set(node.attrs.id, node);
      if (node.name === 'style') this.rules.push(...parseCss(node.text));
      node.children.forEach(index);
    };
    index(root);
  }

  private ops(...list: PDFOperator[]) { this.page.pushOperators(...list); }

  private styleOf(node: Node, parent: Style): Style {
    const style: Style = {};
    for (const [key, value] of Object.entries(parent)) if (INHERITED.has(key)) style[key] = value;
    for (const [key, value] of Object.entries(node.attrs)) if (PROPERTIES.has(key)) style[key] = value.trim();
    const classes = (node.attrs.class ?? '').split(/\s+/).filter(Boolean);
    for (const rule of this.rules) {
      if ((rule.tag && rule.tag !== node.name) || (rule.id && rule.id !== node.attrs.id) || !rule.classes.every((c) => classes.includes(c))) continue;
      Object.assign(style, rule.decls);
    }
    Object.assign(style, declarations(node.attrs.style ?? ''));
    for (const [key, value] of Object.entries(style)) if (value === 'inherit') style[key] = parent[key] ?? '';
    return style;
  }

  private paint(value: string | undefined, style: Style): Paint | undefined {
    const text = (value ?? '').trim();
    if (text === '' || text === 'none' || text === 'transparent') return undefined;
    if (text === 'currentColor' || text === 'currentcolor') return this.paint(style.color ?? 'black', { ...style, color: 'black' });
    const url = /^url\(\s*['"]?#([^'")]+)['"]?\s*\)\s*(.*)$/.exec(text);
    if (url) {
      const target = this.byId.get(url[1]!);
      if (target && /gradient$/i.test(target.name)) {
        const stops = this.stops(target);
        if (stops.length) {
          this.notes.add('Gradients were drawn as the average of their colour stops');
          const n = stops.length;
          return { r: stops.reduce((s, c) => s + c.r, 0) / n, g: stops.reduce((s, c) => s + c.g, 0) / n, b: stops.reduce((s, c) => s + c.b, 0) / n, a: stops.reduce((s, c) => s + c.a, 0) / n };
        }
      }
      if (target) this.notes.add(`Fills of type <${target.name}> are not drawn`);
      return url[2] ? this.paint(url[2], style) : undefined;
    }
    const named = NAMED_COLORS.get(text.toLowerCase());
    try {
      const c = parseColor(named ? `#${named}` : text, 'colour');
      return { r: c.r / 255, g: c.g / 255, b: c.b / 255, a: c.a };
    } catch {
      this.notes.add(`Colour "${text}" was not understood and was drawn black`);
      return { r: 0, g: 0, b: 0, a: 1 };
    }
  }

  private stops(gradient: Node): Paint[] {
    let node: Node | undefined = gradient;
    for (let hops = 0; node && node.children.every((c) => c.name !== 'stop') && hops < 5; hops++) {
      const href: string = (node.attrs.href ?? node.attrs['xlink:href'] ?? '').replace(/^#/, '');
      node = href ? this.byId.get(href) : undefined;
    }
    return (node?.children ?? []).filter((c) => c.name === 'stop').map((stop) => {
      const style = { ...declarations(stop.attrs.style ?? '') };
      const color = this.paint(style['stop-color'] ?? stop.attrs['stop-color'] ?? 'black', {}) ?? { r: 0, g: 0, b: 0, a: 0 };
      const opacity = Number(style['stop-opacity'] ?? stop.attrs['stop-opacity'] ?? 1);
      return { ...color, a: color.a * (Number.isFinite(opacity) ? opacity : 1) };
    });
  }

  private opacityState(fill: number, stroke: number) {
    if (fill >= 1 && stroke >= 1) return;
    const dict = this.doc.context.obj({ Type: 'ExtGState', ca: Math.max(0, fill), CA: Math.max(0, stroke) });
    this.ops(setGraphicsState(this.page.node.newExtGState(`GKs${this.states++}`, dict)));
  }

  private number(value: string | undefined, fallback: number): number {
    const n = value === undefined ? NaN : Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  async render(node: Node, parent: Style, depth = 0): Promise<void> {
    if (depth > 64) return;
    const style = this.styleOf(node, parent);
    if (style.display === 'none') return;
    const skip = ['defs', 'symbol', 'clipPath', 'mask', 'linearGradient', 'radialGradient', 'pattern', 'marker', 'filter', 'style', 'title', 'desc', 'metadata', 'script'];
    if (skip.includes(node.name)) return;
    for (const key of ['clip-path', 'mask', 'filter'] as const) if (style[key] && style[key] !== 'none') this.notes.add(`${key} is not applied`);
    const transform = node.attrs.transform ? parseTransform(node.attrs.transform) : undefined;
    const opacity = this.number(style.opacity, 1);
    this.ops(pushGraphicsState());
    if (transform) this.ops(concatTransformationMatrix(...transform));
    const own = { ...style, 'fill-opacity': String(this.number(style['fill-opacity'], 1) * opacity), 'stroke-opacity': String(this.number(style['stroke-opacity'], 1) * opacity) };
    if (opacity < 1 && node.children.length > 0 && node.name !== 'text') this.notes.add('Group opacity was applied to each shape separately, so overlapping shapes inside a translucent group may look darker');
    const inherit = opacity < 1 ? own : style;
    switch (node.name) {
      case 'svg': case 'g': case 'a': case 'switch': case '#root': {
        if (node.name === 'svg' && depth > 0) {
          const x = length(node.attrs.x, this.viewport.width) ?? 0;
          const y = length(node.attrs.y, this.viewport.height) ?? 0;
          if (x || y) this.ops(concatTransformationMatrix(1, 0, 0, 1, x, y));
        }
        for (const child of node.children) await this.render(child, inherit, depth + 1);
        break;
      }
      case 'use': {
        const href = (node.attrs.href ?? node.attrs['xlink:href'] ?? '').replace(/^#/, '');
        const target = this.byId.get(href);
        const x = length(node.attrs.x, this.viewport.width) ?? 0;
        const y = length(node.attrs.y, this.viewport.height) ?? 0;
        if (x || y) this.ops(concatTransformationMatrix(1, 0, 0, 1, x, y));
        if (target && target !== node) {
          if (target.name === 'symbol') for (const child of target.children) await this.render(child, inherit, depth + 1);
          else await this.render(target, inherit, depth + 1);
        }
        break;
      }
      case 'text': this.ops(...(await this.textRuns(node, own, { x: numbers(node.attrs.x ?? '')[0] ?? 0, y: numbers(node.attrs.y ?? '')[0] ?? 0 }))); break;
      case 'image': this.ops(...(await this.imageOps(node))); break;
      default: {
        const segments = this.shape(node);
        if (segments) this.draw(segments, own);
        else if (!['tspan', 'textPath'].includes(node.name) && !node.name.includes(':')) this.notes.add(`<${node.name}> elements are not drawn`);
      }
    }
    this.ops(popGraphicsState());
  }

  private shape(node: Node): Segment[] | undefined {
    const a = node.attrs;
    const w = this.viewport.width;
    const h = this.viewport.height;
    const diag = Math.hypot(w, h) / Math.SQRT2;
    const L = (v: string | undefined, of: number) => length(v, of) ?? 0;
    switch (node.name) {
      case 'path': return a.d ? parsePath(a.d) : [];
      case 'rect': {
        const [x, y, width, height] = [L(a.x, w), L(a.y, h), L(a.width, w), L(a.height, h)];
        if (width <= 0 || height <= 0) return [];
        let rx = length(a.rx, w);
        let ry = length(a.ry, h);
        rx ??= ry; ry ??= rx;
        rx = Math.min(rx ?? 0, width / 2);
        ry = Math.min(ry ?? 0, height / 2);
        if (!rx || !ry) return [['M', x, y], ['L', x + width, y], ['L', x + width, y + height], ['L', x, y + height], ['Z']];
        const k = 0.5522847498;
        return [
          ['M', x + rx, y], ['L', x + width - rx, y], ['C', x + width - rx + k * rx, y, x + width, y + ry - k * ry, x + width, y + ry],
          ['L', x + width, y + height - ry], ['C', x + width, y + height - ry + k * ry, x + width - rx + k * rx, y + height, x + width - rx, y + height],
          ['L', x + rx, y + height], ['C', x + rx - k * rx, y + height, x, y + height - ry + k * ry, x, y + height - ry],
          ['L', x, y + ry], ['C', x, y + ry - k * ry, x + rx - k * rx, y, x + rx, y], ['Z'],
        ];
      }
      case 'circle': { const r = L(a.r, diag); return r > 0 ? ellipse(L(a.cx, w), L(a.cy, h), r, r) : []; }
      case 'ellipse': { const [rx, ry] = [L(a.rx, w), L(a.ry, h)]; return rx > 0 && ry > 0 ? ellipse(L(a.cx, w), L(a.cy, h), rx, ry) : []; }
      case 'line': return [['M', L(a.x1, w), L(a.y1, h)], ['L', L(a.x2, w), L(a.y2, h)]];
      case 'polyline': case 'polygon': {
        const v = numbers(a.points ?? '');
        const out: Segment[] = [];
        for (let i = 0; i + 1 < v.length; i += 2) out.push([i === 0 ? 'M' : 'L', v[i]!, v[i + 1]!] as Segment);
        if (node.name === 'polygon' && out.length) out.push(['Z']);
        return out;
      }
      default: return undefined;
    }
  }

  private draw(segments: Segment[], style: Style, isLine = false): void {
    if (segments.length === 0) return;
    const fill = isLine ? undefined : this.paint(style.fill ?? 'black', style);
    const stroke = this.paint(style.stroke, style);
    const width = length(style['stroke-width'] ?? '1', Math.hypot(this.viewport.width, this.viewport.height) / Math.SQRT2) ?? 1;
    const doStroke = stroke && width > 0;
    if (!fill && !doStroke) return;
    if (style.visibility === 'hidden' || style.visibility === 'collapse') return;
    this.shapes++;
    this.opacityState(fill ? fill.a * this.number(style['fill-opacity'], 1) : 1, doStroke ? stroke!.a * this.number(style['stroke-opacity'], 1) : 1);
    if (fill) this.ops(setFillingRgbColor(fill.r, fill.g, fill.b));
    if (doStroke) {
      this.ops(setStrokingRgbColor(stroke!.r, stroke!.g, stroke!.b), setLineWidth(width));
      const cap = style['stroke-linecap'];
      if (cap === 'round' || cap === 'square') this.ops(setLineCap(cap === 'round' ? LineCapStyle.Round : LineCapStyle.Projecting));
      const join = style['stroke-linejoin'];
      if (join === 'round' || join === 'bevel') this.ops(setLineJoin(join === 'round' ? LineJoinStyle.Round : LineJoinStyle.Bevel));
      this.ops(PDFOperator.of(PDFOperatorNames.SetLineMiterLimit, [PDFNumber.of(this.number(style['stroke-miterlimit'], 4))]));
      const dashes = numbers(style['stroke-dasharray'] ?? '').filter((n) => n >= 0);
      if (dashes.length && dashes.some((n) => n > 0)) this.ops(setDashPattern(dashes.length % 2 ? [...dashes, ...dashes] : dashes, this.number(style['stroke-dashoffset'], 0)));
    }
    for (const s of segments) {
      if (s[0] === 'M') this.ops(moveTo(s[1], s[2]));
      else if (s[0] === 'L') this.ops(lineTo(s[1], s[2]));
      else if (s[0] === 'C') this.ops(appendBezierCurve(s[1], s[2], s[3], s[4], s[5], s[6]));
      else this.ops(closePath());
    }
    const evenOdd = style['fill-rule'] === 'evenodd';
    const op = fill && doStroke ? (evenOdd ? PDFOperatorNames.FillEvenOddAndStroke : PDFOperatorNames.FillNonZeroAndStroke)
      : fill ? (evenOdd ? PDFOperatorNames.FillEvenOdd : PDFOperatorNames.FillNonZero) : PDFOperatorNames.StrokePath;
    this.ops(PDFOperator.of(op));
  }

  private async font(family: string, bold: boolean, italic: boolean): Promise<PDFFont> {
    const generic = /mono|courier|consol/i.test(family) ? 'Courier' : /serif|times|georgia|garamond/i.test(family) && !/sans/i.test(family) ? 'Times' : 'Helvetica';
    const names: Record<string, StandardFonts[]> = {
      Helvetica: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
      Times: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
      Courier: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
    };
    const name = names[generic]![(bold ? 1 : 0) + (italic ? 2 : 0)]!;
    let font = this.fonts.get(name);
    if (!font) { font = await this.doc.embedFont(name); this.fonts.set(name, font); }
    return font;
  }

  async textRuns(node: Node, style: Style, at: { x: number; y: number }): Promise<PDFOperator[]> {
    const ops: PDFOperator[] = [];
    const runs: { text: string; style: Style; x?: number; y?: number; dx: number; dy: number }[] = [];
    const walk = (n: Node, s: Style) => {
      const own = n === node ? s : this.styleOf(n, s);
      const x = numbers(n.attrs.x ?? '')[0];
      const y = numbers(n.attrs.y ?? '')[0];
      const dx = numbers(n.attrs.dx ?? '')[0] ?? 0;
      const dy = numbers(n.attrs.dy ?? '')[0] ?? 0;
      const text = (n.children.length ? n.text.split(/\n/)[0] ?? '' : n.text).replace(/\s+/g, ' ');
      if (text.trim() || x !== undefined || y !== undefined) runs.push({ text, style: own, ...(x !== undefined ? { x } : {}), ...(y !== undefined ? { y } : {}), dx, dy });
      for (const child of n.children) if (child.name === 'tspan') walk(child, own);
    };
    walk(node, style);
    let { x, y } = at;
    for (const run of runs) {
      if (run.x !== undefined) x = run.x;
      if (run.y !== undefined) y = run.y;
      x += run.dx;
      y += run.dy;
      const text = run.text.trim() === '' ? '' : run.text.replace(/^\s+/, x === at.x ? '' : ' ');
      if (!text) continue;
      const size = length(run.style['font-size'] ?? '16', 16) ?? 16;
      const font = await this.font(run.style['font-family'] ?? '', /bold|[6-9]00/.test(run.style['font-weight'] ?? ''), /italic|oblique/.test(run.style['font-style'] ?? ''));
      let encoded;
      let width: number;
      try { encoded = font.encodeText(text); width = font.widthOfTextAtSize(text, size); } catch { this.notes.add('Text with characters outside the standard PDF fonts (Western European) was left out'); continue; }
      const fill = this.paint(run.style.fill ?? 'black', run.style);
      if (!fill) continue;
      const anchor = run.style['text-anchor'];
      const startX = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x;
      const key = this.page.node.newFontDictionary(`GKf${this.fontNames++}`, font.ref);
      ops.push(pushGraphicsState());
      const alpha = fill.a * this.number(run.style['fill-opacity'], 1);
      if (alpha < 1) ops.push(setGraphicsState(this.page.node.newExtGState(`GKs${this.states++}`, this.doc.context.obj({ Type: 'ExtGState', ca: alpha }))));
      ops.push(setFillingRgbColor(fill.r, fill.g, fill.b), beginText(), setFontAndSize(key, size), setTextMatrix(1, 0, 0, -1, startX, y), showText(encoded), endText(), popGraphicsState());
      this.shapes++;
      x = startX + width;
    }
    this.notes.add('Text was set in the standard PDF fonts (Helvetica, Times or Courier) closest to the font named');
    return ops;
  }

  async imageOps(node: Node): Promise<PDFOperator[]> {
    const href = node.attrs.href ?? node.attrs['xlink:href'] ?? '';
    const m = /^data:image\/(png|jpe?g);base64,([\s\S]*)$/i.exec(href.trim());
    if (!m) { this.notes.add('Images that are not PNG or JPEG data URLs (such as links to other files) are left out'); return []; }
    let bytes: Uint8Array;
    try { bytes = Uint8Array.from(atob(m[2]!.replace(/\s+/g, '')), (c) => c.charCodeAt(0)); } catch { this.notes.add('An image data URL could not be decoded'); return []; }
    let image;
    try { image = m[1]!.toLowerCase() === 'png' ? await this.doc.embedPng(bytes) : await this.doc.embedJpg(bytes); } catch { this.notes.add('An embedded image could not be read'); return []; }
    const w = this.viewport.width;
    const h = this.viewport.height;
    const x = length(node.attrs.x, w) ?? 0;
    const y = length(node.attrs.y, h) ?? 0;
    let width = length(node.attrs.width, w) ?? image.width;
    let height = length(node.attrs.height, h) ?? image.height;
    // preserveAspectRatio's default, xMidYMid meet: fit inside the box, centred.
    const scale = Math.min(width / image.width, height / image.height);
    const [dw, dh] = (node.attrs.preserveAspectRatio ?? '').trim() === 'none' ? [width, height] : [image.width * scale, image.height * scale];
    const dx = x + (width - dw) / 2;
    const dy = y + (height - dh) / 2;
    width = dw; height = dh;
    const name = this.page.node.newXObject(`GKi${this.images++}`, image.ref);
    this.shapes++;
    return [pushGraphicsState(), concatTransformationMatrix(width, 0, 0, -height, dx, dy + height), drawObject(name), popGraphicsState()];
  }
}

/** Size and the user-to-page mapping of the outer <svg>. */
function viewportOf(svg: Node): { width: number; height: number; matrix: Matrix; viewBox?: number[] } {
  const viewBox = numbers(svg.attrs.viewBox ?? '');
  const vb = viewBox.length === 4 && viewBox[2]! > 0 && viewBox[3]! > 0 ? viewBox : undefined;
  let width = length(svg.attrs.width, vb ? vb[2]! : 300);
  let height = length(svg.attrs.height, vb ? vb[3]! : 150);
  if (width === undefined && height === undefined) { width = vb ? vb[2]! : 300; height = vb ? vb[3]! : 150; }
  else if (width === undefined) width = vb ? (height! * vb[2]!) / vb[3]! : 300;
  else if (height === undefined) height = vb ? (width * vb[3]!) / vb[2]! : 150;
  if (!(width! > 0 && height! > 0)) throw new ToolError('The SVG has no usable size: give it width and height or a viewBox');
  let matrix: Matrix = IDENTITY;
  if (vb) {
    const par = (svg.attrs.preserveAspectRatio ?? 'xMidYMid meet').trim().split(/\s+/);
    const align = par[0] ?? 'xMidYMid';
    let sx = width! / vb[2]!;
    let sy = height! / vb[3]!;
    if (align !== 'none') {
      const s = par[1] === 'slice' ? Math.max(sx, sy) : Math.min(sx, sy);
      sx = s; sy = s;
    }
    const free = [width! - vb[2]! * sx, height! - vb[3]! * sy];
    const ax = align.includes('xMid') ? 0.5 : align.includes('xMax') ? 1 : 0;
    const ay = align.includes('YMid') ? 0.5 : align.includes('YMax') ? 1 : 0;
    matrix = [sx, 0, 0, sy, free[0]! * (align === 'none' ? 0 : ax) - vb[0]! * sx, free[1]! * (align === 'none' ? 0 : ay) - vb[1]! * sy];
  }
  return { width: width!, height: height!, matrix, ...(vb ? { viewBox: vb } : {}) };
}

export async function svgToPdfBytes(source: string): Promise<{ doc: PDFDocument; widthPt: number; heightPt: number; shapes: number; notes: string[] }> {
  const root = parseXml(source.replace(/^﻿/, ''));
  const svg = root.children.find((node) => node.name === 'svg' || node.name.endsWith(':svg'));
  if (!svg) throw new ToolError('This file does not contain an <svg> element');
  const viewport = viewportOf(svg);
  const widthPt = viewport.width * 0.75;
  const heightPt = viewport.height * 0.75;
  if (widthPt > 14400 || heightPt > 14400) throw new ToolError(`The SVG is ${round2(widthPt)} x ${round2(heightPt)} points; PDF pages can be at most 14,400 points (200 inches) on a side`);
  const doc = await newPdf();
  const page = doc.addPage([widthPt, heightPt]);
  const userViewport = viewport.viewBox ? { width: viewport.viewBox[2]!, height: viewport.viewBox[3]! } : { width: viewport.width, height: viewport.height };
  const renderer = new Renderer(doc, page, svg, userViewport);
  // CSS pixels to points, then SVG's downward y to PDF's upward y.
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(0.75, 0, 0, -0.75, 0, heightPt), concatTransformationMatrix(...viewport.matrix));
  // The outer <svg> is drawn as a group: its own transform attribute is not part of SVG 1.1.
  await renderer.render({ ...svg, attrs: { ...svg.attrs, transform: '' }, name: 'g' }, {});
  page.pushOperators(popGraphicsState());
  return { doc, widthPt, heightPt, shapes: renderer.shapes, notes: [...renderer.notes] };
}

export const svgToPdf: Engine = {
  id: 'svg-to-pdf',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.svg', 'image/svg+xml'], description: 'SVG file' },
  },
  async run(args) {
    const file = args.input as FileData;
    const source = new TextDecoder().decode(file.bytes);
    const { doc, widthPt, heightPt, shapes, notes } = await svgToPdfBytes(source);
    const base = file.name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'drawing';
    const mmOf = (points: number) => round2((points / 72) * 25.4);
    return pdfResult(doc, `${base}.pdf`, { widthPt: round2(widthPt), heightPt: round2(heightPt), widthMm: mmOf(widthPt), heightMm: mmOf(heightPt), shapes, notes },
      [`One ${round2(widthPt)} x ${round2(heightPt)} pt page (${mmOf(widthPt)} x ${mmOf(heightPt)} mm, at 96 SVG pixels per inch) with ${shapes} vector item${shapes === 1 ? '' : 's'}.`, ...notes].join('\n'));
  },
};
