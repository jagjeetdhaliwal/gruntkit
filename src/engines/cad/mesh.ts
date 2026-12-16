import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { detect } from '../files/detect.ts';

// Triangle meshes: reading and writing STL (binary and ASCII), OBJ and PLY,
// and measuring them (size, area, volume, whether they are closed).

export interface Mesh { positions: number[]; triangles: number[]; name: string }

const decoder = new TextDecoder();

function isAsciiStl(bytes: Uint8Array): boolean {
  if (bytes.length >= 84) {
    const count = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true);
    if (84 + count * 50 === bytes.length) return false;
  }
  const head = decoder.decode(bytes.subarray(0, 512)).trimStart();
  return head.startsWith('solid') && /facet|endsolid/.test(decoder.decode(bytes.subarray(0, Math.min(bytes.length, 4096))));
}

export function readStl(bytes: Uint8Array, name = 'This file'): Mesh {
  const positions: number[] = [];
  if (isAsciiStl(bytes)) {
    const text = decoder.decode(bytes);
    for (const m of text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) positions.push(Number(m[1]), Number(m[2]), Number(m[3]));
    if (positions.length % 9 !== 0 || positions.some((n) => !Number.isFinite(n))) throw new ToolError('The ASCII STL is malformed (a facet does not have three numeric vertices)');
  } else {
    if (bytes.length < 84) throw new ToolError('This is not an STL file (it is shorter than the 84-byte header)');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = view.getUint32(80, true);
    // A binary STL is 84 + 50 bytes per triangle. Off that, and with another format's signature or far too
    // short, it is some other file renamed .stl.
    if (84 + count * 50 !== bytes.length) {
      const found = detect(bytes).detected;
      if (found && found.mime !== 'text/plain') throw new ToolError(`${name} is not an STL model (it looks like ${/^[aeiou]/i.test(found.label) ? 'an' : 'a'} ${found.label})`);
    }
    if (84 + count * 50 > bytes.length) {
      if (count * 50 > bytes.length * 2) throw new ToolError(`${name} is not an STL model: it is neither an ASCII STL (starting with "solid") nor a binary STL (84 bytes plus 50 per triangle)`);
      throw new ToolError(`The STL says it has ${count} triangles but the file is too short for them; it may be cut short`);
    }
    for (let i = 0; i < count; i++) {
      const at = 84 + i * 50 + 12;
      for (let k = 0; k < 9; k++) positions.push(view.getFloat32(at + k * 4, true));
    }
  }
  return weld({ positions, triangles: Array.from({ length: positions.length / 3 }, (_, i) => i), name: '' });
}

/** Merge vertices with identical coordinates so edges can be matched. */
export function weld(mesh: Mesh): Mesh {
  const index = new Map<string, number>();
  const positions: number[] = [];
  const remap: number[] = [];
  for (let i = 0; i < mesh.positions.length / 3; i++) {
    const [x, y, z] = [mesh.positions[i * 3]!, mesh.positions[i * 3 + 1]!, mesh.positions[i * 3 + 2]!];
    const key = `${x},${y},${z}`;
    let n = index.get(key);
    if (n === undefined) { n = positions.length / 3; index.set(key, n); positions.push(x, y, z); }
    remap.push(n);
  }
  return { positions, triangles: mesh.triangles.map((t) => remap[t]!), name: mesh.name };
}

export function readObj(text: string): Mesh {
  const positions: number[] = [];
  const triangles: number[] = [];
  let name = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('v ')) {
      const [x, y, z] = line.slice(2).trim().split(/\s+/).map(Number);
      if (![x, y, z].every(Number.isFinite)) throw new ToolError(`The OBJ has a malformed vertex line: "${line.slice(0, 60)}"`);
      positions.push(x!, y!, z!);
    } else if (line.startsWith('f ')) {
      const count = positions.length / 3;
      const ids = line.slice(2).trim().split(/\s+/).map((part) => {
        const n = parseInt(part.split('/')[0]!, 10);
        return n < 0 ? count + n : n - 1;
      });
      if (ids.some((n) => !(n >= 0 && n < count))) throw new ToolError(`The OBJ face "${line.slice(0, 60)}" refers to a vertex that does not exist`);
      for (let k = 1; k + 1 < ids.length; k++) triangles.push(ids[0]!, ids[k]!, ids[k + 1]!);
    } else if ((line.startsWith('o ') || line.startsWith('g ')) && !name) name = line.slice(2).trim();
  }
  if (triangles.length === 0) throw new ToolError('The OBJ has no faces');
  return { positions, triangles, name };
}

const PLY_TYPES: Record<string, [number, (v: DataView, at: number, le: boolean) => number]> = {
  char: [1, (v, a) => v.getInt8(a)], int8: [1, (v, a) => v.getInt8(a)], uchar: [1, (v, a) => v.getUint8(a)], uint8: [1, (v, a) => v.getUint8(a)],
  short: [2, (v, a, le) => v.getInt16(a, le)], int16: [2, (v, a, le) => v.getInt16(a, le)], ushort: [2, (v, a, le) => v.getUint16(a, le)], uint16: [2, (v, a, le) => v.getUint16(a, le)],
  int: [4, (v, a, le) => v.getInt32(a, le)], int32: [4, (v, a, le) => v.getInt32(a, le)], uint: [4, (v, a, le) => v.getUint32(a, le)], uint32: [4, (v, a, le) => v.getUint32(a, le)],
  float: [4, (v, a, le) => v.getFloat32(a, le)], float32: [4, (v, a, le) => v.getFloat32(a, le)], double: [8, (v, a, le) => v.getFloat64(a, le)], float64: [8, (v, a, le) => v.getFloat64(a, le)],
};

export function readPly(bytes: Uint8Array): Mesh {
  const headText = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 8192)));
  const end = headText.indexOf('end_header');
  if (!headText.startsWith('ply') || end < 0) throw new ToolError('This is not a PLY file');
  const header = headText.slice(0, end).split(/\r?\n/).map((l) => l.trim());
  const format = header.find((l) => l.startsWith('format'))?.split(/\s+/)[1] ?? '';
  const elements: { name: string; count: number; props: { name: string; type: string; list?: [string, string] }[] }[] = [];
  for (const line of header) {
    const p = line.split(/\s+/);
    if (p[0] === 'element') elements.push({ name: p[1]!, count: Number(p[2]), props: [] });
    else if (p[0] === 'property' && elements.length) elements.at(-1)!.props.push(p[1] === 'list' ? { name: p[4]!, type: '', list: [p[2]!, p[3]!] } : { name: p[2]!, type: p[1]! });
  }
  let bodyStart = end + 'end_header'.length;
  while (bytes[bodyStart] === 0x0d || bytes[bodyStart] === 0x0a) { bodyStart++; if (bytes[bodyStart - 1] === 0x0a) break; }
  const positions: number[] = [];
  const triangles: number[] = [];
  const take = (element: string, values: Record<string, number | number[]>) => {
    if (element === 'vertex') positions.push(values.x as number, values.y as number, values.z as number);
    else if (element === 'face') {
      const ids = (values.vertex_indices ?? values.vertex_index) as number[] | undefined;
      if (ids) for (let k = 1; k + 1 < ids.length; k++) triangles.push(ids[0]!, ids[k]!, ids[k + 1]!);
    }
  };
  if (format === 'ascii') {
    const tokens = decoder.decode(bytes.subarray(bodyStart)).split(/\s+/).filter(Boolean).map(Number);
    let i = 0;
    for (const el of elements) for (let n = 0; n < el.count; n++) {
      const values: Record<string, number | number[]> = {};
      for (const prop of el.props) {
        if (prop.list) { const len = tokens[i++]!; values[prop.name] = tokens.slice(i, i + len); i += len; } else values[prop.name] = tokens[i++]!;
      }
      take(el.name, values);
    }
  } else if (format === 'binary_little_endian' || format === 'binary_big_endian') {
    const le = format === 'binary_little_endian';
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = bodyStart;
    const read = (type: string) => {
      const t = PLY_TYPES[type];
      if (!t) throw new ToolError(`Unknown PLY property type "${type}"`);
      if (at + t[0] > bytes.length) throw new ToolError('The PLY file is shorter than its header says');
      const v = t[1](view, at, le);
      at += t[0];
      return v;
    };
    for (const el of elements) for (let n = 0; n < el.count; n++) {
      const values: Record<string, number | number[]> = {};
      for (const prop of el.props) {
        if (prop.list) { const len = read(prop.list[0]); values[prop.name] = Array.from({ length: len }, () => read(prop.list![1])); } else values[prop.name] = read(prop.type);
      }
      take(el.name, values);
    }
  } else throw new ToolError(`Unknown PLY format "${format}"`);
  if (triangles.length === 0) throw new ToolError('The PLY has no faces (point clouds cannot be converted to a solid)');
  if (triangles.some((t) => t >= positions.length / 3)) throw new ToolError('The PLY has a face that refers to a missing vertex');
  return { positions, triangles, name: '' };
}

export function readMesh(file: FileData): Mesh & { format: string } {
  const b = file.bytes;
  const head = new TextDecoder('latin1').decode(b.subarray(0, 4));
  if (head === 'ply\n' || head === 'ply\r') return { ...readPly(b), format: 'PLY' };
  if (head === 'glTF') throw new ToolError('This is a GLB model; open it with the 3D viewer or the glTF converter');
  if (/\.obj$/i.test(file.name) || (!/\.stl$/i.test(file.name) && /^\s*(#|v |o |g |mtllib)/m.test(decoder.decode(b.subarray(0, 2048))) && !isAsciiStl(b))) return { ...readObj(decoder.decode(b)), format: 'OBJ' };
  return { ...readStl(b, file.name), format: isAsciiStl(b) ? 'ASCII STL' : 'binary STL' };
}

// ------------------------------------------------------------------ writing

const fmt = (n: number) => (Object.is(n, -0) ? 0 : +n.toPrecision(7)).toString();

function normal(p: number[], a: number, b: number, c: number): [number, number, number] {
  const ux = p[b * 3]! - p[a * 3]!, uy = p[b * 3 + 1]! - p[a * 3 + 1]!, uz = p[b * 3 + 2]! - p[a * 3 + 2]!;
  const vx = p[c * 3]! - p[a * 3]!, vy = p[c * 3 + 1]! - p[a * 3 + 1]!, vz = p[c * 3 + 2]! - p[a * 3 + 2]!;
  const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx] as [number, number, number];
  const len = Math.hypot(...n) || 1;
  return [n[0] / len, n[1] / len, n[2] / len];
}

export function writeStl(mesh: Mesh): Uint8Array {
  const count = mesh.triangles.length / 3;
  const out = new Uint8Array(84 + count * 50);
  const view = new DataView(out.buffer);
  out.set(new TextEncoder().encode(`binary STL ${mesh.name}`.slice(0, 80)));
  view.setUint32(80, count, true);
  for (let i = 0; i < count; i++) {
    const [a, b, c] = [mesh.triangles[i * 3]!, mesh.triangles[i * 3 + 1]!, mesh.triangles[i * 3 + 2]!];
    const at = 84 + i * 50;
    normal(mesh.positions, a, b, c).forEach((v, k) => view.setFloat32(at + k * 4, v, true));
    [a, b, c].forEach((v, j) => { for (let k = 0; k < 3; k++) view.setFloat32(at + 12 + j * 12 + k * 4, mesh.positions[v * 3 + k]!, true); });
  }
  return out;
}

export function writeAsciiStl(mesh: Mesh): string {
  const name = (mesh.name || 'model').replace(/\s+/g, '_');
  const lines = [`solid ${name}`];
  for (let i = 0; i < mesh.triangles.length; i += 3) {
    const t = [mesh.triangles[i]!, mesh.triangles[i + 1]!, mesh.triangles[i + 2]!];
    lines.push(`  facet normal ${normal(mesh.positions, t[0]!, t[1]!, t[2]!).map(fmt).join(' ')}`, '    outer loop');
    for (const v of t) lines.push(`      vertex ${fmt(mesh.positions[v * 3]!)} ${fmt(mesh.positions[v * 3 + 1]!)} ${fmt(mesh.positions[v * 3 + 2]!)}`);
    lines.push('    endloop', '  endfacet');
  }
  lines.push(`endsolid ${name}`, '');
  return lines.join('\n');
}

export function writeObj(mesh: Mesh): string {
  const lines = ['# written by Gruntkit', `o ${mesh.name || 'model'}`];
  for (let i = 0; i < mesh.positions.length; i += 3) lines.push(`v ${fmt(mesh.positions[i]!)} ${fmt(mesh.positions[i + 1]!)} ${fmt(mesh.positions[i + 2]!)}`);
  for (let i = 0; i < mesh.triangles.length; i += 3) lines.push(`f ${mesh.triangles[i]! + 1} ${mesh.triangles[i + 1]! + 1} ${mesh.triangles[i + 2]! + 1}`);
  return `${lines.join('\n')}\n`;
}

export function writePly(mesh: Mesh): Uint8Array {
  const vertices = mesh.positions.length / 3;
  const faces = mesh.triangles.length / 3;
  const header = new TextEncoder().encode(`ply\nformat binary_little_endian 1.0\ncomment written by Gruntkit\nelement vertex ${vertices}\nproperty float x\nproperty float y\nproperty float z\nelement face ${faces}\nproperty list uchar int vertex_indices\nend_header\n`);
  const out = new Uint8Array(header.length + vertices * 12 + faces * 13);
  out.set(header);
  const view = new DataView(out.buffer);
  let at = header.length;
  for (const v of mesh.positions) { view.setFloat32(at, v, true); at += 4; }
  for (let i = 0; i < mesh.triangles.length; i += 3) {
    view.setUint8(at, 3);
    for (let k = 0; k < 3; k++) view.setInt32(at + 1 + k * 4, mesh.triangles[i + k]!, true);
    at += 13;
  }
  return out;
}

// ------------------------------------------------------------------ measuring

export interface MeshStats {
  triangles: number; vertices: number;
  min: [number, number, number]; max: [number, number, number]; size: [number, number, number];
  area: number; volume: number; openEdges: number; nonManifoldEdges: number; closed: boolean;
}

export function measure(mesh: Mesh): MeshStats {
  const p = mesh.positions;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k]!, p[i + k]!); max[k] = Math.max(max[k]!, p[i + k]!); }
  let area = 0;
  let volume = 0;
  const edges = new Map<string, number>();
  const t = mesh.triangles;
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [t[i]!, t[i + 1]!, t[i + 2]!];
    const ax = p[a * 3]!, ay = p[a * 3 + 1]!, az = p[a * 3 + 2]!;
    const bx = p[b * 3]!, by = p[b * 3 + 1]!, bz = p[b * 3 + 2]!;
    const cx = p[c * 3]!, cy = p[c * 3 + 1]!, cz = p[c * 3 + 2]!;
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    // Signed volume of the tetrahedron to the origin; the sum is the enclosed volume of a closed mesh.
    volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    for (const [m, n] of [[a, b], [b, c], [c, a]] as const) { const key = m < n ? `${m},${n}` : `${n},${m}`; edges.set(key, (edges.get(key) ?? 0) + 1); }
  }
  let openEdges = 0;
  let nonManifoldEdges = 0;
  for (const n of edges.values()) { if (n === 1) openEdges++; else if (n > 2) nonManifoldEdges++; }
  const empty = !Number.isFinite(min[0]);
  return {
    triangles: t.length / 3, vertices: p.length / 3,
    min: empty ? [0, 0, 0] : min, max: empty ? [0, 0, 0] : max, size: empty ? [0, 0, 0] : [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    area, volume: Math.abs(volume), openEdges, nonManifoldEdges, closed: t.length > 0 && openEdges === 0 && nonManifoldEdges === 0,
  };
}

/** Largest coordinate accepted, in the model's units: 1000 km in millimetres, far past any real part. */
export const MAX_COORDINATE = 1e9;

/** Refuse a mesh whose (scaled) coordinates are so large that its measurements overflow. */
export function checkMeasurable(s: MeshStats, what = 'The model'): void {
  if (![...s.min, ...s.max].every((v) => Math.abs(v) <= MAX_COORDINATE) || !Number.isFinite(s.area) || !Number.isFinite(s.volume)) {
    throw new ToolError(`${what} is too large: coordinates (after scaling) must be within ±1,000,000,000 units (1000 km in millimetres)`);
  }
}

const r = (n: number, d = 2) => +n.toFixed(d);
export const sizeText = (s: MeshStats, unit = 'mm') => `${s.size.map((n) => r(n)).join(' x ')} ${unit}`;
const stem = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'model';

export const meshConvert: Engine = {
  id: 'mesh-convert',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'A 3D model: STL (binary or ASCII), OBJ or PLY.', required: true, accept: ['.stl', '.obj', '.ply', 'model/stl', 'model/obj'] },
    to: { type: 'enum', values: ['obj', 'stl', 'stl-ascii', 'ply'], description: 'Format to write. stl is binary STL, the usual choice for slicers.', default: 'obj' },
    scale: { type: 'number', description: 'Multiply every coordinate by this, such as 25.4 for inches to millimetres.', default: 1 },
  },
  run({ input, to, scale }) {
    const file = input as FileData;
    if (!(scale > 0)) throw new ToolError('"scale" must be greater than 0');
    const mesh = readMesh(file);
    mesh.name ||= stem(file.name);
    if (scale !== 1) mesh.positions = mesh.positions.map((v) => v * scale);
    const stats = measure(mesh);
    checkMeasurable(stats);
    const ext = to === 'stl-ascii' ? 'stl' : to;
    const name = `${stem(file.name)}${ext === file.name.split('.').pop()?.toLowerCase() ? '-converted' : ''}.${ext}`;
    const bytes = to === 'obj' ? new TextEncoder().encode(writeObj(mesh)) : to === 'stl' ? writeStl(mesh) : to === 'stl-ascii' ? new TextEncoder().encode(writeAsciiStl(mesh)) : writePly(mesh);
    const type = to === 'obj' ? 'model/obj' : to === 'ply' ? 'application/x-ply' : 'model/stl';
    return {
      text: [
        `${file.name} (${mesh.format}) -> ${name}, ${bytes.length} bytes`,
        `${stats.triangles} triangles, ${stats.vertices} distinct vertices; size ${sizeText(stats, 'units')}`,
        stats.closed ? 'closed (watertight) surface' : `not closed: ${stats.openEdges} open edges${stats.nonManifoldEdges ? `, ${stats.nonManifoldEdges} edges shared by more than two faces` : ''}`,
      ].join('\n'),
      data: { from: mesh.format, to, triangles: stats.triangles, vertices: stats.vertices, size: stats.size.map((n) => r(n, 4)), closed: stats.closed },
      files: [{ name, type, bytes }],
    };
  },
};

// ------------------------------------------------------------------ print cost

const DENSITY: Record<string, number> = { pla: 1.24, petg: 1.27, abs: 1.04, asa: 1.07, tpu: 1.21, nylon: 1.14, 'resin (SLA)': 1.12 };

export const printCost: Engine = {
  id: 'print-cost',
  params: {
    input: { type: 'file', description: 'A 3D model (STL, OBJ or PLY) in millimetres, as slicers assume.', required: true, accept: ['.stl', '.obj', '.ply'] },
    material: { type: 'enum', values: Object.keys(DENSITY), description: 'Material, which sets the density (g/cm³).', default: 'pla', valueLabels: { pla: 'PLA', petg: 'PETG', abs: 'ABS', asa: 'ASA', tpu: 'TPU', 'resin (SLA)': 'Resin (SLA)' } },
    infill: { type: 'number', description: 'Infill percentage for the inside of the part (100 for solid; resin prints are solid).', default: 20 },
    walls: { type: 'number', description: 'Thickness of the solid outer shell in mm (perimeters, top and bottom), such as 1.2 for three 0.4 mm lines.', default: 1.2 },
    pricePerKg: { type: 'number', description: 'What a kilogram (or litre, for resin) of material costs you.', default: 20 },
    diameter: { type: 'number', description: 'Filament diameter in mm, to give the length used.', default: 1.75 },
    scale: { type: 'number', description: 'Scale in percent, as set in the slicer.', default: 100 },
  },
  run({ input, material, infill, walls, pricePerKg, diameter, scale }) {
    const file = input as FileData;
    if (!(infill >= 0 && infill <= 100)) throw new ToolError('"infill" must be between 0 and 100');
    if (!(walls >= 0)) throw new ToolError('"walls" cannot be negative');
    if (!(scale > 0)) throw new ToolError('"scale" must be greater than 0');
    if (!(diameter >= 0.1 && diameter <= 100)) throw new ToolError('"diameter" must be from 0.1 to 100 mm (common filament is 1.75 or 2.85)');
    if (!(pricePerKg >= 0 && pricePerKg <= 1e9)) throw new ToolError('"pricePerKg" must be from 0 to 1,000,000,000');
    const mesh = readMesh(file);
    const k = scale / 100;
    if (k !== 1) mesh.positions = mesh.positions.map((v) => v * k);
    const s = measure(mesh);
    checkMeasurable(s);
    const resin = material === 'resin (SLA)';
    const solidCm3 = s.volume / 1000;
    // The shell is approximated as surface area times wall thickness, never more than the whole part.
    const shell = Math.min(s.volume, s.area * walls);
    const usedMm3 = resin ? s.volume : shell + (s.volume - shell) * (infill / 100);
    const grams = (usedMm3 / 1000) * DENSITY[material]!;
    const cost = resin ? (usedMm3 / 1e6) * pricePerKg : (grams / 1000) * pricePerKg;
    const metres = resin ? 0 : usedMm3 / (Math.PI * (diameter / 2) ** 2) / 1000;
    const lines = [
      `${file.name}: ${s.triangles} triangles, ${sizeText(s)}${k !== 1 ? ` at ${scale}%` : ''}`,
      `solid volume: ${r(solidCm3)} cm³; surface area: ${r(s.area / 100)} cm²`,
      resin ? `resin used: ${r(usedMm3 / 1000)} ml (solid), ${r(grams)} g` : `material used: about ${r(usedMm3 / 1000)} cm³ at ${infill}% infill with ${walls} mm walls = ${r(grams)} g, ${r(metres)} m of ${diameter} mm filament`,
      `material cost: ${r(cost)} at ${pricePerKg} per ${resin ? 'litre' : 'kg'}`,
      ...(s.closed ? [] : [`WARNING: the model is not closed (${s.openEdges} open edges), so the volume may be wrong; repair it before printing`]),
      'Supports, brims and purge lines are not included; a slicer gives exact figures.',
    ];
    return { text: lines.join('\n'), data: { volumeCm3: r(solidCm3, 3), areaCm2: r(s.area / 100, 3), size: s.size.map((n) => r(n, 3)), grams: r(grams), metres: r(metres), cost: r(cost), closed: s.closed } };
  },
};
