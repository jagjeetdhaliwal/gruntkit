// SVG parsing shared by the SVG converters: a forgiving XML reader, transform
// matrices, and path data turned into absolute moves, lines and cubic curves.
import { ToolError } from '../../registry.ts';

// --------------------------------------------------------------------- XML

export interface Node { name: string; attrs: Record<string, string>; children: Node[]; text: string }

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

// ------------------------------------------------------------------- maths

export type Matrix = [number, number, number, number, number, number];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
export const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

export const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;
export const numbers = (text: string): number[] => (text.match(NUMBER) ?? []).map(Number);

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
export type Segment = ['M', number, number] | ['L', number, number] | ['C', number, number, number, number, number, number] | ['Z'];

/** An SVG arc as cubic curves (the endpoint-to-centre conversion of SVG 1.1, appendix F.6). */
export function arcToCubics(x1: number, y1: number, rxIn: number, ryIn: number, angle: number, large: boolean, sweep: boolean, x2: number, y2: number): Segment[] {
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

export const ellipse = (cx: number, cy: number, rx: number, ry: number): Segment[] => {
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
