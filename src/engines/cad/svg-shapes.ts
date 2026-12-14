import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { ellipse, multiply, numbers, parsePath, parseTransform, parseXml, type Matrix, type Node, type Segment } from '../images/svg-geometry.ts';
import { checkMeasurable, MAX_COORDINATE, measure, weld, writeStl } from './mesh.ts';
import { pushAll } from '../extremes.ts';

// SVG shapes flattened to outlines in millimetres, then written as a DXF for
// laser cutters and CNC, or extruded into a solid STL for 3D printing.

type Pt = [number, number];
export interface Outline { points: Pt[]; closed: boolean }

const r = (n: number, d = 4) => +n.toFixed(d);
const stem = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'drawing';
const UNIT_MM: Record<string, number> = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96, '': 25.4 / 96 };
const SKIP = new Set(['defs', 'clipPath', 'mask', 'symbol', 'marker', 'pattern', 'linearGradient', 'radialGradient', 'style', 'title', 'desc', 'metadata', 'filter', 'script']);

const apply = (m: Matrix, x: number, y: number): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** Path segments as polylines, curves cut into straight pieces no further than `tolerance` from the curve. */
function flatten(segments: Segment[], m: Matrix, tolerance: number): Outline[] {
  const out: Outline[] = [];
  let current: Pt[] = [];
  let [x, y] = [0, 0];
  let [sx, sy] = [0, 0];
  const close = (closed: boolean) => { if (current.length > 1) out.push({ points: current, closed }); current = []; };
  for (const s of segments) {
    if (s[0] === 'M') { close(false); [x, y] = [s[1], s[2]]; [sx, sy] = [x, y]; current = [apply(m, x, y)]; }
    else if (s[0] === 'L') { [x, y] = [s[1], s[2]]; if (!current.length) current = [apply(m, sx, sy)]; current.push(apply(m, x, y)); }
    else if (s[0] === 'C') {
      const p0 = apply(m, x, y), p1 = apply(m, s[1], s[2]), p2 = apply(m, s[3], s[4]), p3 = apply(m, s[5], s[6]);
      const span = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) + Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) + Math.hypot(p3[0] - p2[0], p3[1] - p2[1]);
      const steps = Math.min(200, Math.max(2, Math.ceil(Math.sqrt(span / tolerance))));
      if (!current.length) current = [p0];
      for (let i = 1; i <= steps; i++) {
        const t = i / steps, u = 1 - t;
        current.push([u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]);
      }
      [x, y] = [s[5], s[6]];
    } else if (s[0] === 'Z') {
      // Drop a repeated last point so the ring does not double back on itself.
      const first = current[0], last = current.at(-1);
      if (first && last && current.length > 1 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-9) current.pop();
      close(true);
      [x, y] = [sx, sy];
    }
  }
  close(false);
  return out;
}

const attrNum = (node: Node, name: string, fallback = 0) => { const v = node.attrs[name]; return v === undefined ? fallback : numbers(v)[0] ?? fallback; };

function shapeSegments(node: Node): Segment[] | undefined {
  const a = node.attrs;
  switch (node.name) {
    case 'path': return a.d ? parsePath(a.d) : [];
    case 'rect': {
      const [x, y, w, h] = [attrNum(node, 'x'), attrNum(node, 'y'), attrNum(node, 'width'), attrNum(node, 'height')];
      if (w <= 0 || h <= 0) return [];
      const rx = Math.min(attrNum(node, 'rx', attrNum(node, 'ry')), w / 2);
      const ry = Math.min(attrNum(node, 'ry', attrNum(node, 'rx')), h / 2);
      if (rx <= 0 || ry <= 0) return [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']];
      const k = 0.5522847498;
      return [['M', x + rx, y], ['L', x + w - rx, y], ['C', x + w - rx + k * rx, y, x + w, y + ry - k * ry, x + w, y + ry], ['L', x + w, y + h - ry],
        ['C', x + w, y + h - ry + k * ry, x + w - rx + k * rx, y + h, x + w - rx, y + h], ['L', x + rx, y + h], ['C', x + rx - k * rx, y + h, x, y + h - ry + k * ry, x, y + h - ry],
        ['L', x, y + ry], ['C', x, y + ry - k * ry, x + rx - k * rx, y, x + rx, y], ['Z']];
    }
    case 'circle': return attrNum(node, 'r') > 0 ? ellipse(attrNum(node, 'cx'), attrNum(node, 'cy'), attrNum(node, 'r'), attrNum(node, 'r')) : [];
    case 'ellipse': return attrNum(node, 'rx') > 0 && attrNum(node, 'ry') > 0 ? ellipse(attrNum(node, 'cx'), attrNum(node, 'cy'), attrNum(node, 'rx'), attrNum(node, 'ry')) : [];
    case 'line': return [['M', attrNum(node, 'x1'), attrNum(node, 'y1')], ['L', attrNum(node, 'x2'), attrNum(node, 'y2')]];
    case 'polyline': case 'polygon': {
      const v = numbers(a.points ?? '');
      const segs: Segment[] = [];
      for (let i = 0; i + 1 < v.length; i += 2) segs.push([i ? 'L' : 'M', v[i]!, v[i + 1]!] as Segment);
      if (node.name === 'polygon' && segs.length) segs.push(['Z']);
      return segs;
    }
    default: return undefined;
  }
}

export function svgOutlines(source: string, tolerance = 0.05): { outlines: Outline[]; skipped: Map<string, number>; mmPerUnit: number } {
  const root = parseXml(source.replace(/^﻿/, ''));
  const svg = root.children.find((c) => c.name === 'svg' || c.name.endsWith(':svg'));
  if (!svg) throw new ToolError('This is not an SVG file (no <svg> element)');
  // Size: when the SVG gives a width in real units and a viewBox, use their ratio; otherwise 96 user units per inch, as browsers do.
  const viewBox = numbers(svg.attrs.viewBox ?? '');
  const width = /^\s*([\d.]+)\s*(mm|cm|in|pt|pc|px)?\s*$/.exec(svg.attrs.width ?? '');
  const mmPerUnit = width && viewBox.length === 4 && viewBox[2]! > 0 ? (Number(width[1]) * UNIT_MM[width[2] ?? '']!) / viewBox[2]! : width && viewBox.length !== 4 ? UNIT_MM[width[2] ?? '']! : 25.4 / 96;
  const ids = new Map<string, Node>();
  const index = (n: Node) => { if (n.attrs.id) ids.set(n.attrs.id, n); n.children.forEach(index); };
  index(svg);
  const outlines: Outline[] = [];
  const skipped = new Map<string, number>();
  // Flatten in user units with the tolerance converted, then scale to millimetres and flip Y so the drawing is upright.
  const top: Matrix = [mmPerUnit, 0, 0, -mmPerUnit, -(viewBox[0] ?? 0) * mmPerUnit, ((viewBox[1] ?? 0) + (viewBox[3] ?? 0)) * mmPerUnit];
  const walk = (node: Node, m: Matrix, depth: number) => {
    if (SKIP.has(node.name) || depth > 30) return;
    if (node.attrs.display === 'none' || /display\s*:\s*none/.test(node.attrs.style ?? '')) return;
    const here = node.attrs.transform ? multiply(m, parseTransform(node.attrs.transform)) : m;
    if (node.name === 'use') {
      const ref = ids.get((node.attrs.href ?? node.attrs['xlink:href'] ?? '').replace(/^#/, ''));
      if (ref) walk(ref, multiply(here, [1, 0, 0, 1, attrNum(node, 'x'), attrNum(node, 'y')]), depth + 1);
      return;
    }
    const segs = shapeSegments(node);
    if (segs) { pushAll(outlines, flatten(segs, here, tolerance)); return; }
    if (node.name === 'text' || node.name === 'image' || node.name === 'foreignObject') { skipped.set(node.name, (skipped.get(node.name) ?? 0) + 1); return; }
    for (const child of node.children) walk(child, here, depth + 1);
  };
  for (const child of svg.children) walk(child, top, 0);
  return { outlines, skipped, mmPerUnit };
}

const skippedNote = (skipped: Map<string, number>) => skipped.size ? [`left out: ${[...skipped].map(([k, v]) => `${v} <${k}>`).join(', ')}${skipped.has('text') ? ' (convert text to paths in your editor first)' : ''}`] : [];

function boundsOf(outlines: Outline[]) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const o of outlines) for (const [x, y] of o.points) { b[0] = Math.min(b[0]!, x); b[1] = Math.min(b[1]!, y); b[2] = Math.max(b[2]!, x); b[3] = Math.max(b[3]!, y); }
  return b as [number, number, number, number];
}

/** Move to the origin and optionally scale to a target width. */
function place(outlines: Outline[], targetWidth: number): number {
  const [x0, y0, x1] = boundsOf(outlines);
  const k = targetWidth > 0 && x1 > x0 ? targetWidth / (x1 - x0) : 1;
  for (const o of outlines) o.points = o.points.map(([x, y]) => [(x - x0) * k, (y - y0) * k]);
  return k;
}

// ------------------------------------------------------------------ SVG to DXF

export function writeDxf(outlines: Outline[]): string {
  const [x0, y0, x1, y1] = outlines.length ? boundsOf(outlines) : [0, 0, 0, 0];
  const out: (string | number)[] = [0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$INSUNITS', 70, 4, 9, '$EXTMIN', 10, r(x0), 20, r(y0), 9, '$EXTMAX', 10, r(x1), 20, r(y1), 0, 'ENDSEC',
    0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, 1, 0, 'LAYER', 2, '0', 70, 0, 62, 7, 6, 'CONTINUOUS', 0, 'ENDTAB', 0, 'ENDSEC',
    0, 'SECTION', 2, 'ENTITIES'];
  for (const o of outlines) {
    if (o.points.length === 2 && !o.closed) {
      out.push(0, 'LINE', 8, '0', 10, r(o.points[0]![0]), 20, r(o.points[0]![1]), 30, 0, 11, r(o.points[1]![0]), 21, r(o.points[1]![1]), 31, 0);
      continue;
    }
    out.push(0, 'POLYLINE', 8, '0', 66, 1, 10, 0, 20, 0, 30, 0, 70, o.closed ? 1 : 0);
    for (const [x, y] of o.points) out.push(0, 'VERTEX', 8, '0', 10, r(x), 20, r(y), 30, 0);
    out.push(0, 'SEQEND', 8, '0');
  }
  out.push(0, 'ENDSEC', 0, 'EOF');
  const lines: string[] = [];
  for (let i = 0; i < out.length; i += 2) lines.push(String(out[i]).padStart(3), String(out[i + 1]));
  return `${lines.join('\r\n')}\r\n`;
}

export const svgToDxf: Engine = {
  id: 'svg-to-dxf',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'An SVG drawing. Text must be converted to paths first.', required: true, accept: ['.svg', 'image/svg+xml'] },
    width: { type: 'number', description: 'Scale the drawing to this width in millimetres; 0 keeps the size the SVG states (96 pixels per inch when it gives none).', default: 0 },
    tolerance: { type: 'number', description: 'How closely straight segments follow curves, in millimetres. Smaller is smoother and larger.', default: 0.05 },
  },
  run({ input, width, tolerance }) {
    const file = input as FileData;
    if (!(tolerance > 0)) throw new ToolError('"tolerance" must be greater than 0');
    const { outlines, skipped, mmPerUnit } = svgOutlines(new TextDecoder().decode(file.bytes), tolerance);
    if (outlines.length === 0) throw new ToolError(`The SVG has no shapes to convert${skipped.size ? ` (only ${[...skipped.keys()].join(', ')})` : ''}`);
    const k = place(outlines, width);
    const [, , x1, y1] = boundsOf(outlines);
    const dxf = writeDxf(outlines);
    const closed = outlines.filter((o) => o.closed).length;
    return {
      text: [
        `${file.name} -> ${stem(file.name)}.dxf: ${outlines.length} outlines (${closed} closed, ${outlines.length - closed} open), ${outlines.reduce((s, o) => s + o.points.length, 0)} points`,
        `size: ${r(x1, 2)} x ${r(y1, 2)} mm${k !== 1 ? ` (scaled ${r(k, 4)}x)` : ` (${r(mmPerUnit, 4)} mm per SVG unit)`}`,
        'DXF R12 in millimetres, all on layer 0, curves as short straight lines',
        ...skippedNote(skipped),
      ].join('\n'),
      data: { outlines: outlines.length, closed, size: [r(x1, 2), r(y1, 2)] },
      files: [{ name: `${stem(file.name)}.dxf`, type: 'image/vnd.dxf', bytes: new TextEncoder().encode(dxf) }],
    };
  },
};

// ------------------------------------------------------------------ SVG to STL

const area = (ring: Pt[]) => { let a = 0; for (let i = 0; i < ring.length; i++) { const p = ring[i]!, q = ring[(i + 1) % ring.length]!; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };

function inside(p: Pt, ring: Pt[]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}

/** Join a hole into its outer ring with a two-way bridge (Eberly's method), giving one simple polygon. */
function bridge(outer: Pt[], hole: Pt[]): Pt[] {
  let hi = 0;
  hole.forEach((p, i) => { if (p[0] > hole[hi]![0]) hi = i; });
  const m = hole[hi]!;
  let best = -1;
  let bestX = Infinity;
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i]!, b = outer[(i + 1) % outer.length]!;
    if ((a[1] <= m[1] && b[1] >= m[1]) || (b[1] <= m[1] && a[1] >= m[1])) {
      if (a[1] === b[1]) continue;
      const x = a[0] + ((m[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
      if (x >= m[0] && x < bestX) { bestX = x; best = a[0] > b[0] ? i : (i + 1) % outer.length; }
    }
  }
  if (best < 0) best = outer.reduce((k, p, i) => (Math.hypot(p[0] - m[0], p[1] - m[1]) < Math.hypot(outer[k]![0] - m[0], outer[k]![1] - m[1]) ? i : k), 0);
  // Prefer a reflex vertex inside the triangle (m, hit, candidate) with the smallest angle, so the bridge does not cross the outline.
  const p = outer[best]!;
  const hit: Pt = [bestX === Infinity ? p[0] : bestX, m[1]];
  let chosen = best;
  let bestAngle = Infinity;
  for (let i = 0; i < outer.length; i++) {
    const q = outer[i]!;
    if (q[0] < m[0]) continue;
    if (i !== best && !inTriangle(q, m, hit, p)) continue;
    const angle = Math.abs(Math.atan2(q[1] - m[1], q[0] - m[0]));
    const dist = Math.hypot(q[0] - m[0], q[1] - m[1]);
    if (angle < bestAngle - 1e-12 || (Math.abs(angle - bestAngle) < 1e-12 && dist < Math.hypot(outer[chosen]![0] - m[0], outer[chosen]![1] - m[1]))) { bestAngle = angle; chosen = i; }
  }
  const holeLoop = [...hole.slice(hi), ...hole.slice(0, hi + 1)];
  return [...outer.slice(0, chosen + 1), ...holeLoop, outer[chosen]!, ...outer.slice(chosen + 1)];
}

function inTriangle(p: Pt, a: Pt, b: Pt, c: Pt): boolean {
  const d1 = (p[0] - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (p[1] - b[1]);
  const d2 = (p[0] - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (p[1] - c[1]);
  const d3 = (p[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (p[1] - a[1]);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

/** Ear clipping of a counter-clockwise simple polygon (bridged holes allowed). Returns index triples. */
export function triangulate(poly: Pt[]): number[] {
  const idx = poly.map((_, i) => i);
  const out: number[] = [];
  const cross = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  let guard = 0;
  while (idx.length > 3 && guard++ < poly.length * poly.length + 10) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const [ia, ib, ic] = [idx[(i + idx.length - 1) % idx.length]!, idx[i]!, idx[(i + 1) % idx.length]!];
      const [a, b, c] = [poly[ia]!, poly[ib]!, poly[ic]!];
      if (cross(a, b, c) <= 1e-12) continue;
      let ear = true;
      for (const j of idx) {
        if (j === ia || j === ib || j === ic) continue;
        const p = poly[j]!;
        if ((p[0] === a[0] && p[1] === a[1]) || (p[0] === b[0] && p[1] === b[1]) || (p[0] === c[0] && p[1] === c[1])) continue;
        if (inTriangle(p, a, b, c)) { ear = false; break; }
      }
      if (!ear) continue;
      out.push(ia, ib, ic);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) {
      // A degenerate or slightly self-touching outline: drop the flattest vertex and carry on.
      let flattest = 0;
      let least = Infinity;
      for (let i = 0; i < idx.length; i++) {
        const v = Math.abs(cross(poly[idx[(i + idx.length - 1) % idx.length]!]!, poly[idx[i]!]!, poly[idx[(i + 1) % idx.length]!]!));
        if (v < least) { least = v; flattest = i; }
      }
      idx.splice(flattest, 1);
    }
  }
  if (idx.length === 3 && cross(poly[idx[0]!]!, poly[idx[1]!]!, poly[idx[2]!]!) > 1e-12) out.push(idx[0]!, idx[1]!, idx[2]!);
  return out;
}

export const svgToStl: Engine = {
  id: 'svg-to-stl',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'An SVG with filled, closed shapes, such as a logo. Shapes inside shapes become holes.', required: true, accept: ['.svg', 'image/svg+xml'] },
    height: { type: 'number', description: 'How tall to extrude, in millimetres.', default: 3 },
    width: { type: 'number', description: 'Scale the drawing to this width in millimetres; 0 keeps the size the SVG states.', default: 50 },
    tolerance: { type: 'number', description: 'How closely the outline follows curves, in millimetres.', default: 0.05 },
  },
  run({ input, height, width, tolerance }) {
    const file = input as FileData;
    if (!(height > 0 && height <= MAX_COORDINATE)) throw new ToolError('"height" must be greater than 0 and at most 1,000,000,000 mm');
    if (!(width >= 0 && width <= MAX_COORDINATE)) throw new ToolError('"width" must be 0 (keep the SVG\'s size) or a width up to 1,000,000,000 mm');
    if (!(tolerance > 0)) throw new ToolError('"tolerance" must be greater than 0');
    const { outlines, skipped } = svgOutlines(new TextDecoder().decode(file.bytes), tolerance);
    const rings = outlines.filter((o) => o.closed && o.points.length >= 3 && Math.abs(area(o.points)) > 1e-9);
    if (rings.length === 0) {
      // Say what the SVG does hold: open lines, or only text and pictures that are left out.
      const left = [...skipped].map(([k, v]) => `${v} <${k}>`).join(', ');
      if (outlines.length) throw new ToolError(`The SVG has no closed shapes to extrude: its ${outlines.length} line${outlines.length === 1 ? ' is' : 's are'} open, and open lines have no inside${left ? ` (left out: ${left})` : ''}`);
      throw new ToolError(`The SVG has no shapes to extrude${left ? `: ${left} ${[...skipped.values()].reduce((a, b) => a + b, 0) === 1 ? 'was' : 'were'} left out${skipped.has('text') ? '; convert text to paths in your editor first (Object to Path in Inkscape, Create Outlines in Illustrator)' : ''}` : ''}`);
    }
    const open = outlines.length - rings.length;
    place(rings, width);
    // Even-odd nesting: a ring inside an odd number of others is a hole in the smallest one around it.
    const polys = rings.map((o) => o.points);
    const depth = polys.map((p, i) => polys.filter((q, j) => j !== i && inside(p[0]!, q)).length);
    const solids = polys.map((p, i) => ({ outer: area(p) < 0 ? [...p].reverse() : p, holes: [] as Pt[][], i })).filter((s) => depth[s.i]! % 2 === 0);
    polys.forEach((p, i) => {
      if (depth[i]! % 2 === 0) return;
      const parent = solids.filter((s) => depth[s.i] === depth[i]! - 1 && inside(p[0]!, s.outer)).sort((a, b) => Math.abs(area(a.outer)) - Math.abs(area(b.outer)))[0];
      parent?.holes.push(area(p) > 0 ? [...p].reverse() : p);
    });
    const positions: number[] = [];
    const triangles: number[] = [];
    const vertex = (p: Pt, z: number) => { positions.push(p[0], p[1], z); return positions.length / 3 - 1; };
    let points = 0;
    for (const solid of solids) {
      // Bridge holes from right to left so each bridge reaches the outline.
      const holes = [...solid.holes].sort((a, b) => Math.max(...b.map((p) => p[0])) - Math.max(...a.map((p) => p[0])));
      let poly = solid.outer;
      for (const hole of holes) poly = bridge(poly, hole);
      const tris = triangulate(poly);
      const bottom = poly.map((p) => vertex(p, 0));
      const top = poly.map((p) => vertex(p, height));
      for (let t = 0; t < tris.length; t += 3) {
        triangles.push(top[tris[t]!]!, top[tris[t + 1]!]!, top[tris[t + 2]!]!);
        triangles.push(bottom[tris[t]!]!, bottom[tris[t + 2]!]!, bottom[tris[t + 1]!]!);
      }
      // Walls: each ring's edges, outward for the counter-clockwise outline and into the hole for clockwise holes.
      for (const ring of [solid.outer, ...solid.holes]) {
        points += ring.length;
        for (let k = 0; k < ring.length; k++) {
          const a = ring[k]!, b = ring[(k + 1) % ring.length]!;
          const [a0, b0, b1, a1] = [vertex(a, 0), vertex(b, 0), vertex(b, height), vertex(a, height)];
          triangles.push(a0, b0, b1, a0, b1, a1);
        }
      }
    }
    const mesh = weld({ positions, triangles, name: stem(file.name) });
    const stats = measure(mesh);
    checkMeasurable(stats, 'The extruded shape');
    const bytes = writeStl(mesh);
    const holes = solids.reduce((s, x) => s + x.holes.length, 0);
    return {
      text: [
        `${file.name} -> ${stem(file.name)}.stl: ${solids.length} solid${solids.length === 1 ? '' : 's'} with ${holes} hole${holes === 1 ? '' : 's'}, ${stats.triangles} triangles`,
        `size: ${r(stats.size[0], 2)} x ${r(stats.size[1], 2)} x ${r(stats.size[2], 2)} mm; volume ${r(stats.volume / 1000, 3)} cm³`,
        ...(open ? [`${open} open path${open === 1 ? ' was' : 's were'} left out (only closed shapes have an inside)`] : []),
        ...skippedNote(skipped),
      ].join('\n'),
      data: { solids: solids.length, holes, closed: stats.closed, triangles: stats.triangles, outlinePoints: points, size: stats.size.map((n) => r(n, 3)), volumeMm3: r(stats.volume, 1) },
      files: [{ name: `${stem(file.name)}.stl`, type: 'model/stl', bytes }],
    };
  },
};
