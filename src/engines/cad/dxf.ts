import { ToolError, type Engine, type FileData } from '../../registry.ts';

// DXF drawings (the ASCII form AutoCAD, LibreCAD, QCAD, Inkscape and laser
// software exchange) drawn as SVG. 2D entities are read: lines, polylines with
// bulges, circles, arcs, ellipses, splines, points, text and block inserts.

type Pair = [number, string];
interface Entity { type: string; codes: Pair[]; layer: string }
type Pt = [number, number];
interface Shape { kind: 'path' | 'text'; points?: Pt[]; closed?: boolean; text?: string; x?: number; y?: number; size?: number; angle?: number; layer: string; color?: number }

const r = (n: number) => +n.toFixed(4);
const stem = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'drawing';

// Code pages a DXF before AutoCAD 2007 names in $DWGCODEPAGE, as TextDecoder labels.
const CODE_PAGES: Record<string, string> = {
  ANSI_874: 'windows-874', ANSI_932: 'shift_jis', ANSI_936: 'gbk', ANSI_949: 'euc-kr', ANSI_950: 'big5', ANSI_1250: 'windows-1250', ANSI_1251: 'windows-1251',
  ANSI_1252: 'windows-1252', ANSI_1253: 'windows-1253', ANSI_1254: 'windows-1254', ANSI_1255: 'windows-1255', ANSI_1256: 'windows-1256', ANSI_1257: 'windows-1257', ANSI_1258: 'windows-1258',
};

/**
 * A DXF file's text. From AutoCAD 2007 ($ACADVER AC1021) DXF is UTF-8; older files are in the drawing's
 * code page ($DWGCODEPAGE, usually ANSI_1252). Text that is valid UTF-8 is read as UTF-8 either way.
 */
export function decodeDxf(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    const head = new TextDecoder('windows-1252').decode(bytes.subarray(0, 16384));
    const page = /\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n\s*(\S+)/i.exec(head)?.[1]?.toUpperCase() ?? '';
    try { return new TextDecoder(CODE_PAGES[page] ?? 'windows-1252').decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
  }
}

// \M+nXXXX: a double-byte character in an Asian code page, n naming the page.
const MBCS: Record<string, string> = { 1: 'shift_jis', 2: 'big5', 3: 'euc-kr', 5: 'gbk' };

/** AutoCAD's escapes for characters outside the code page: \U+00DF and \M+1XXXX. */
function unescapeDxf(value: string): string {
  if (!value.includes('\\')) return value;
  return value.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/\\M\+([1-5])([0-9A-Fa-f]{4})/g, (whole, page: string, hex: string) => {
      const label = MBCS[page];
      if (!label) return whole;
      try { return new TextDecoder(label, { fatal: true }).decode(Uint8Array.of(parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2), 16))); } catch { return whole; }
    });
}

function pairs(text: string): Pair[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i]!.trim());
    if (!Number.isInteger(code)) throw new ToolError(`The DXF is malformed near line ${i + 1} (expected a group code)`);
    out.push([code, unescapeDxf(lines[i + 1]!.trim())]);
  }
  return out;
}

function sections(all: Pair[]) {
  const result: Record<string, Pair[]> = {};
  for (let i = 0; i < all.length; i++) {
    if (all[i]![0] === 0 && all[i]![1] === 'SECTION' && all[i + 1]?.[0] === 2) {
      const name = all[i + 1]![1];
      const start = i + 2;
      let end = start;
      while (end < all.length && !(all[end]![0] === 0 && all[end]![1] === 'ENDSEC')) end++;
      result[name] = all.slice(start, end);
      i = end;
    }
  }
  return result;
}

function entities(list: Pair[]): Entity[] {
  const out: Entity[] = [];
  for (const [code, value] of list) {
    if (code === 0) out.push({ type: value, codes: [], layer: '0' });
    else if (out.length) { out.at(-1)!.codes.push([code, value]); if (code === 8) out.at(-1)!.layer = value; }
  }
  return out;
}

/**
 * The entity's object coordinate system (OCS) as a matrix to world X and Y, from its extrusion direction
 * (codes 210, 220, 230) by AutoCAD's arbitrary axis algorithm, with the elevation `z`. MIRROR in AutoCAD
 * gives arcs and circles the direction 0,0,-1, which flips X. Undefined for the usual 0,0,1.
 */
function ocsMatrix(e: Entity, z: number): Matrix | undefined {
  if (!e.codes.some((c) => c[0] === 230 || c[0] === 210)) return undefined;
  let [nx, ny, nz] = [num(e, 210), num(e, 220), num(e, 230, 1)];
  const length = Math.hypot(nx, ny, nz);
  if (!(length > 0)) return undefined;
  [nx, ny, nz] = [nx / length, ny / length, nz / length];
  if (Math.abs(nx) < 1e-12 && Math.abs(ny) < 1e-12 && nz > 0) return undefined;
  // Ax = (Wy or Wz) x N, Ay = N x Ax.
  let [ax, ay, az] = Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64 ? [nz, 0, -nx] : [-ny, nx, 0];
  const al = Math.hypot(ax, ay, az);
  [ax, ay, az] = [ax / al, ay / al, az / al];
  const [bx, by] = [ny * az - nz * ay, nz * ax - nx * az];
  return [ax, ay, bx, by, z * nx, z * ny];
}

const num = (e: Entity, code: number, fallback = 0) => { const v = e.codes.find((c) => c[0] === code); return v ? Number(v[1]) : fallback; };
const str = (e: Entity, code: number) => e.codes.find((c) => c[0] === code)?.[1] ?? '';
const all = (e: Entity, code: number) => e.codes.filter((c) => c[0] === code).map((c) => Number(c[1]));

/** Points along an arc from a to b with the given bulge (tan of a quarter of the included angle). */
function bulgePoints(a: Pt, b: Pt, bulge: number): Pt[] {
  if (Math.abs(bulge) < 1e-9) return [b];
  const theta = 4 * Math.atan(bulge);
  const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (chord === 0) return [b];
  const radius = chord / (2 * Math.sin(theta / 2));
  const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const dist = radius * Math.cos(theta / 2);
  const nx = -(b[1] - a[1]) / chord, ny = (b[0] - a[0]) / chord;
  const c: Pt = [mid[0] + nx * dist, mid[1] + ny * dist];
  const start = Math.atan2(a[1] - c[1], a[0] - c[0]);
  const steps = Math.max(2, Math.ceil(Math.abs(theta) / (Math.PI / 36)));
  return Array.from({ length: steps }, (_, i) => {
    const t = start + (theta * (i + 1)) / steps;
    return i === steps - 1 ? b : [c[0] + Math.abs(radius) * Math.cos(t), c[1] + Math.abs(radius) * Math.sin(t)] as Pt;
  });
}

function arcPoints(cx: number, cy: number, rx: number, ry: number, rot: number, start: number, end: number): Pt[] {
  while (end <= start) end += 2 * Math.PI;
  const steps = Math.max(4, Math.ceil((end - start) / (Math.PI / 36)));
  const [c, s] = [Math.cos(rot), Math.sin(rot)];
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = start + ((end - start) * i) / steps;
    const [x, y] = [rx * Math.cos(t), ry * Math.sin(t)];
    return [cx + x * c - y * s, cy + x * s + y * c] as Pt;
  });
}

/** A B-spline evaluated with de Boor's algorithm. */
function splinePoints(degree: number, knots: number[], control: Pt[]): Pt[] {
  const n = control.length;
  if (n < 2) return control;
  if (knots.length !== n + degree + 1) {
    knots = Array.from({ length: n + degree + 1 }, (_, i) => Math.min(Math.max(i - degree, 0), n - degree));
  }
  const lo = knots[degree]!, hi = knots[n]!;
  const steps = Math.max(16, n * 8);
  const out: Pt[] = [];
  for (let s = 0; s <= steps; s++) {
    const t = s === steps ? hi - 1e-9 * (hi - lo || 1) : lo + ((hi - lo) * s) / steps;
    let k = degree;
    while (k < n - 1 && t >= knots[k + 1]!) k++;
    const d = Array.from({ length: degree + 1 }, (_, j) => [...control[j + k - degree]!] as Pt);
    for (let rr = 1; rr <= degree; rr++) {
      for (let j = degree; j >= rr; j--) {
        const i = j + k - degree;
        const denom = knots[i + degree - rr + 1]! - knots[i]!;
        const alpha = denom === 0 ? 0 : (t - knots[i]!) / denom;
        d[j] = [(1 - alpha) * d[j - 1]![0] + alpha * d[j]![0], (1 - alpha) * d[j - 1]![1] + alpha * d[j]![1]];
      }
    }
    out.push(d[degree]!);
  }
  return out;
}

type Matrix = [number, number, number, number, number, number];
const apply = (m: Matrix, p: Pt): Pt => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
const compose = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
// SVG has Y down, so Y is negated.
const pathOf = (points: Pt[], closed: boolean) => points.length ? `M${points.map((p) => `${r(p[0])} ${r(-p[1])}`).join('L')}${closed ? 'Z' : ''}` : '';

export interface Drawing { shapes: Shape[]; skipped: Map<string, number>; counts: Map<string, number>; units: string; layers: Set<string>; bounds: [number, number, number, number] }

const UNITS: Record<number, string> = { 0: 'unitless', 1: 'inches', 2: 'feet', 4: 'millimetres', 5: 'centimetres', 6: 'metres' };

export function readDxf(text: string): Drawing {
  if (text.startsWith('AutoCAD Binary DXF')) throw new ToolError('This is a binary DXF; save it as ASCII DXF and try again');
  const secs = sections(pairs(text));
  if (!secs.ENTITIES) throw new ToolError('This is not a DXF drawing (it has no ENTITIES section)');
  const header = secs.HEADER ?? [];
  const insIndex = header.findIndex((p) => p[0] === 9 && p[1] === '$INSUNITS');
  const units = insIndex >= 0 ? UNITS[Number(header[insIndex + 1]?.[1])] ?? 'unitless' : 'unitless';
  const blocks = new Map<string, { base: Pt; items: Entity[] }>();
  if (secs.BLOCKS) {
    let current: { name: string; base: Pt; items: Entity[] } | undefined;
    for (const e of entities(secs.BLOCKS)) {
      if (e.type === 'BLOCK') current = { name: str(e, 2), base: [num(e, 10), num(e, 20)], items: [] };
      else if (e.type === 'ENDBLK') { if (current) blocks.set(current.name, current); current = undefined; }
      else current?.items.push(e);
    }
  }
  const shapes: Shape[] = [];
  const skipped = new Map<string, number>();
  const counts = new Map<string, number>();
  const layers = new Set<string>();
  const bounds: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const grow = (p: Pt) => { bounds[0] = Math.min(bounds[0], p[0]); bounds[1] = Math.min(bounds[1], p[1]); bounds[2] = Math.max(bounds[2], p[0]); bounds[3] = Math.max(bounds[3], p[1]); };
  const add = (points: Pt[], closed: boolean, m: Matrix, e: Entity, color?: number) => {
    const placed = points.map((p) => apply(m, p));
    placed.forEach(grow);
    shapes.push({ kind: 'path', points: placed, closed, layer: e.layer, color });
  };

  const draw = (list: Entity[], m: Matrix, depth: number, layerOverride?: string) => {
    for (let i = 0; i < list.length; i++) {
      const e = list[i]!;
      if (layerOverride && e.layer === '0') e.layer = layerOverride;
      layers.add(e.layer);
      const color = e.codes.some((c) => c[0] === 62) ? num(e, 62) : undefined;
      counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
      // Arcs, circles, 2D polylines, text and inserts are in the entity's own coordinate system.
      const ocs = ocsMatrix(e, num(e, e.type === 'LWPOLYLINE' ? 38 : 30));
      const om = ocs ? compose(m, ocs) : m;
      switch (e.type) {
        case 'LINE': add([[num(e, 10), num(e, 20)], [num(e, 11), num(e, 21)]], false, m, e, color); break;
        case 'POINT': { const p: Pt = [num(e, 10), num(e, 20)]; add([p, [p[0] + 1e-3, p[1]]], false, m, e, color); break; }
        case 'CIRCLE': add(arcPoints(num(e, 10), num(e, 20), num(e, 40), num(e, 40), 0, 0, 2 * Math.PI), true, om, e, color); break;
        case 'ARC': add(arcPoints(num(e, 10), num(e, 20), num(e, 40), num(e, 40), 0, (num(e, 50) * Math.PI) / 180, (num(e, 51) * Math.PI) / 180), false, om, e, color); break;
        case 'ELLIPSE': {
          // Centre and major axis are in world coordinates; the minor axis is extrusion x major (so 0,0,-1 turns the other way).
          const [cx, cy] = [num(e, 10), num(e, 20)];
          const major: [number, number, number] = [num(e, 11), num(e, 21), num(e, 31)];
          let [nx, ny, nz] = [num(e, 210), num(e, 220), num(e, 230, 1)];
          const nl = Math.hypot(nx, ny, nz) || 1;
          [nx, ny, nz] = [nx / nl, ny / nl, nz / nl];
          const ratio = num(e, 40, 1);
          const minor: Pt = [(ny * major[2] - nz * major[1]) * ratio, (nz * major[0] - nx * major[2]) * ratio];
          let [t0, t1] = [num(e, 41), num(e, 42, 2 * Math.PI)];
          while (t1 <= t0) t1 += 2 * Math.PI;
          const full = Math.abs(t1 - t0 - 2 * Math.PI) < 1e-6;
          const steps = Math.max(4, Math.ceil((t1 - t0) / (Math.PI / 36)));
          const points = Array.from({ length: steps + 1 }, (_, k) => {
            const t = t0 + ((t1 - t0) * k) / steps;
            return [cx + major[0] * Math.cos(t) + minor[0] * Math.sin(t), cy + major[1] * Math.cos(t) + minor[1] * Math.sin(t)] as Pt;
          });
          add(points, full, m, e, color);
          break;
        }
        case 'LWPOLYLINE': {
          const pts: { p: Pt; bulge: number }[] = [];
          for (const [code, value] of e.codes) {
            if (code === 10) pts.push({ p: [Number(value), 0], bulge: 0 });
            else if (code === 20 && pts.length) pts.at(-1)!.p[1] = Number(value);
            else if (code === 42 && pts.length) pts.at(-1)!.bulge = Number(value);
          }
          const closed = (num(e, 70) & 1) === 1;
          add(withBulges(pts, closed), closed, om, e, color);
          break;
        }
        case 'POLYLINE': {
          const pts: { p: Pt; bulge: number }[] = [];
          let j = i + 1;
          for (; j < list.length && list[j]!.type === 'VERTEX'; j++) pts.push({ p: [num(list[j]!, 10), num(list[j]!, 20)], bulge: num(list[j]!, 42) });
          if (list[j]?.type === 'SEQEND') j++;
          i = j - 1;
          if (num(e, 70) & (16 | 64)) { skipped.set('POLYLINE (3D mesh)', (skipped.get('POLYLINE (3D mesh)') ?? 0) + 1); break; }
          const closed = (num(e, 70) & 1) === 1;
          // A 3D polyline (flag 8) has world coordinates; a 2D one is in its OCS.
          add(withBulges(pts, closed), closed, num(e, 70) & 8 ? m : om, e, color);
          break;
        }
        case 'SPLINE': {
          const xs = all(e, 10), ys = all(e, 20);
          const fx = all(e, 11), fy = all(e, 21);
          const control: Pt[] = xs.map((x, k) => [x, ys[k] ?? 0]);
          const closed = (num(e, 70) & 1) === 1;
          add(control.length >= 2 ? splinePoints(num(e, 71, 3), all(e, 40), control) : fx.map((x, k) => [x, fy[k] ?? 0] as Pt), closed, m, e, color);
          break;
        }
        case 'TEXT': case 'MTEXT': {
          // TEXT is placed in its OCS, MTEXT in world coordinates. The text stays readable either way.
          const p = apply(e.type === 'TEXT' ? om : m, [num(e, 10), num(e, 20)]);
          grow(p);
          const raw = e.codes.filter((c) => c[0] === 3 || c[0] === 1).map((c) => c[1]).join('');
          // MTEXT: \P starts a new paragraph (a line here); other \X...; codes and braces are formatting.
          const textValue = e.type === 'MTEXT' ? raw.replace(/\\P/g, '\n').replace(/\\[A-Za-z][^;\n]*;/g, '').replace(/[{}]/g, '') : raw;
          const scale = Math.hypot(m[0], m[1]);
          shapes.push({ kind: 'text', text: textValue.replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±'), x: p[0], y: p[1], size: num(e, 40, 2.5) * scale, angle: num(e, 50) + (Math.atan2(m[1], m[0]) * 180) / Math.PI, layer: e.layer, color });
          break;
        }
        case 'INSERT': {
          const block = blocks.get(str(e, 2));
          if (!block || depth > 8) { skipped.set('INSERT (missing block)', (skipped.get('INSERT (missing block)') ?? 0) + 1); break; }
          const a = (num(e, 50) * Math.PI) / 180;
          const [sx, sy] = [num(e, 41, 1), num(e, 42, 1)];
          const local: Matrix = compose(compose([1, 0, 0, 1, num(e, 10), num(e, 20)], [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]), [sx, 0, 0, sy, -block.base[0] * sx, -block.base[1] * sy]);
          draw(block.items.map((item) => ({ ...item, codes: item.codes })), compose(om, local), depth + 1, e.layer);
          break;
        }
        case 'VERTEX': case 'SEQEND': case 'ATTDEF': case 'ATTRIB': case 'VIEWPORT': break;
        default: skipped.set(e.type, (skipped.get(e.type) ?? 0) + 1);
      }
    }
  };
  draw(entities(secs.ENTITIES), [1, 0, 0, 1, 0, 0], 0);
  if (!Number.isFinite(bounds[0])) throw new ToolError(`The drawing has nothing that can be drawn${skipped.size ? ` (only ${[...skipped.keys()].join(', ')})` : ''}`);
  return { shapes, skipped, counts, units, layers, bounds };
}

function withBulges(pts: { p: Pt; bulge: number }[], closed: boolean): Pt[] {
  if (!pts.length) return [];
  const out: Pt[] = [pts[0]!.p];
  for (let k = 0; k + 1 < pts.length; k++) out.push(...bulgePoints(pts[k]!.p, pts[k + 1]!.p, pts[k]!.bulge));
  if (closed && pts.length > 1 && pts.at(-1)!.bulge) out.push(...bulgePoints(pts.at(-1)!.p, pts[0]!.p, pts.at(-1)!.bulge).slice(0, -1));
  return out;
}

// AutoCAD colour index: the first nine, and grey for the rest. Colour 7 is black on a white page.
const ACI: Record<number, string> = { 1: '#ff0000', 2: '#c8b400', 3: '#00a000', 4: '#00a0a0', 5: '#0000ff', 6: '#c000c0', 7: '#000000', 8: '#808080', 9: '#a0a0a0' };

export function drawingSvg(d: Drawing, strokeWidth: number): string {
  const [x0, y0, x1, y1] = d.bounds;
  const w = Math.max(x1 - x0, 1e-6), h = Math.max(y1 - y0, 1e-6);
  const margin = Math.max(w, h) * 0.02;
  const vb = [x0 - margin, -(y1 + margin), w + 2 * margin, h + 2 * margin].map(r);
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const byLayer = new Map<string, Shape[]>();
  for (const s of d.shapes) { const list = byLayer.get(s.layer) ?? []; list.push(s); byLayer.set(s.layer, list); }
  const groups = [...byLayer].map(([layer, shapes]) => `<g id="${escape(layer).replace(/"/g, '')}">${shapes.map((s) => {
    const stroke = s.color !== undefined && ACI[s.color] ? ` stroke="${ACI[s.color]}"` : '';
    if (s.kind === 'path') return `<path d="${pathOf(s.points!, !!s.closed)}"${stroke}/>`;
    // Each MTEXT paragraph on a line of its own, 1.4 text heights apart.
    const lines = (s.text ?? '').split('\n');
    const body = lines.length === 1 ? escape(lines[0]!) : lines.map((line, k) => `<tspan x="${r(s.x!)}"${k ? ` dy="${r(s.size! * 1.4)}"` : ''}>${escape(line)}</tspan>`).join('');
    return `<text x="${r(s.x!)}" y="${r(-s.y!)}" font-size="${r(s.size!)}"${s.angle ? ` transform="rotate(${r(-s.angle)} ${r(s.x!)} ${r(-s.y!)})"` : ''} fill="${s.color !== undefined && ACI[s.color] ? ACI[s.color] : '#000'}" stroke="none">${body}</text>`;
  }).join('')}</g>`).join('\n');
  const unit = d.units === 'millimetres' ? 'mm' : d.units === 'centimetres' ? 'cm' : d.units === 'inches' ? 'in' : '';
  const size = unit ? ` width="${r(vb[2]!)}${unit}" height="${r(vb[3]!)}${unit}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.join(' ')}"${size}>\n<rect x="${vb[0]}" y="${vb[1]}" width="${vb[2]}" height="${vb[3]}" fill="#fff"/>\n<g fill="none" stroke="#000" stroke-width="${strokeWidth}" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round" font-family="sans-serif">\n${groups}\n</g>\n</svg>\n`;
}

export const dxfView: Engine = {
  id: 'dxf-view',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'An ASCII DXF drawing.', required: true, accept: ['.dxf', 'image/vnd.dxf', 'application/dxf'] },
    strokeWidth: { type: 'number', description: 'Line width in the SVG, in drawing units.', default: 0.25 },
  },
  run({ input, strokeWidth }) {
    const file = input as FileData;
    const d = readDxf(decodeDxf(file.bytes));
    const svg = drawingSvg(d, strokeWidth);
    const [x0, y0, x1, y1] = d.bounds;
    const lines = [
      `${file.name}: ${d.shapes.length} shapes on ${d.layers.size} layer${d.layers.size === 1 ? '' : 's'}; units: ${d.units}`,
      `extent: ${r(x1 - x0)} x ${r(y1 - y0)} (X ${r(x0)} to ${r(x1)}, Y ${r(y0)} to ${r(y1)})`,
      `entities: ${[...d.counts].map(([k, v]) => `${k} ${v}`).join(', ')}`,
      `layers: ${[...d.layers].join(', ')}`,
      ...(d.skipped.size ? [`not drawn: ${[...d.skipped].map(([k, v]) => `${k} ${v}`).join(', ')}`] : []),
    ];
    return {
      text: lines.join('\n'),
      data: { shapes: d.shapes.length, units: d.units, extent: [r(x1 - x0), r(y1 - y0)], layers: [...d.layers], entities: Object.fromEntries(d.counts), skipped: Object.fromEntries(d.skipped) },
      files: [{ name: `${stem(file.name)}.svg`, type: 'image/svg+xml', bytes: new TextEncoder().encode(svg) }],
    };
  },
};
