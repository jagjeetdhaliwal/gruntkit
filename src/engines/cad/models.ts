// Conversions that need a large library, run through the `heavy` capability
// (engines/heavy/jobs.ts): FBX and other 3D formats to GLB with Assimp, STEP and IGES
// to GLB or STL with Open CASCADE, and DWG to DXF with LibreDWG.
import { need, type Platform } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import type { OcctMesh } from '../heavy/jobs.ts';
import { decodeDxf, readDxf, drawingSvg } from './dxf.ts';
import { gltfMesh, MIME, readGlb, writeGlb } from './gltf.ts';
import { measure, sizeText, weld, writeStl, type Mesh } from './mesh.ts';
import { pushAll } from '../extremes.ts';

const stem = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'model';
const ext = (name: string) => /\.([^.\\/]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
const plural = (n: number, word: string, many = `${word}s`) => `${n.toLocaleString('en')} ${n === 1 ? word : many}`;
const r = (n: number) => +n.toFixed(2);
/** Plain file names only, as the converters see them. */
const safeName = (name: string, i: number) => name.replace(/^.*[\\/]/, '').replace(/[^\p{L}\p{N}._ -]+/gu, '_') || `file${i}`;

// ------------------------------------------------------------------ FBX and others to GLB

const MODEL_FORMATS: Record<string, string> = { fbx: 'FBX', obj: 'OBJ', dae: 'Collada', '3ds': '3DS', ply: 'PLY', stl: 'STL', x: 'DirectX', lwo: 'LightWave', ms3d: 'MilkShape 3D', ase: '3ds Max ASE', off: 'OFF' };
const MAX_MODEL_BYTES = 200 * 1024 * 1024;

/**
 * Assimp's GLB refers to textures by file name (images[].uri "tex.png"), which a lone .glb cannot
 * resolve. Put every texture the person gave into the binary chunk instead, as glTF's
 * bufferView + mimeType images; textures not given stay referred to by name and are listed.
 */
export function embedTextures(glb: Uint8Array, files: FileData[]): { glb: Uint8Array; embedded: number; missing: string[] } {
  const { json, bin } = readGlb(glb);
  const external = ((json.images ?? []) as { uri?: unknown }[]).filter((image) => typeof image.uri === 'string' && !image.uri.startsWith('data:'));
  if (external.length === 0) return { glb, embedded: 0, missing: [] };
  const byName = new Map(files.map((f) => [f.name.toLowerCase(), f]));
  const pad4 = (n: number) => (n + 3) & ~3;
  const parts: Uint8Array[] = bin ? [bin] : [];
  let length = bin ? pad4(bin.length) : 0;
  if (bin && length > bin.length) parts.push(new Uint8Array(length - bin.length));
  json.bufferViews ??= [];
  let embedded = 0;
  const missing: string[] = [];
  for (const image of external as { uri?: string; bufferView?: number; mimeType?: string }[]) {
    let base = image.uri!.replace(/^.*[\\/]/, '');
    try { base = decodeURIComponent(base); } catch { /* keep as written */ }
    const file = byName.get(base.toLowerCase()) ?? byName.get(safeName(base, 0).toLowerCase());
    const type = file && (MIME[ext(file.name)] ?? (file.type.startsWith('image/') ? file.type : undefined));
    if (!file || !type) { missing.push(base); continue; }
    json.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: file.bytes.length });
    parts.push(file.bytes);
    length += file.bytes.length;
    if (pad4(length) > length) { parts.push(new Uint8Array(pad4(length) - length)); length = pad4(length); }
    image.bufferView = json.bufferViews.length - 1;
    image.mimeType = type;
    delete image.uri;
    embedded++;
  }
  if (embedded === 0) return { glb, embedded, missing };
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  json.buffers = [{ ...(json.buffers?.[0] ?? {}), byteLength: length }, ...(json.buffers ?? []).slice(1)];
  return { glb: writeGlb(json, out), embedded, missing };
}

/** Triangles, vertices and size of a GLB's default scene. */
export function glbFacts(glb: Uint8Array): { json: any; mesh: Mesh } {
  const { json, bin } = readGlb(glb);
  return { json, mesh: gltfMesh(json, bin ? [bin] : []) };
}

export const modelToGlb: Engine = {
  id: 'model-to-glb',
  outputsFiles: true,
  params: {
    inputs: {
      type: 'file', multiple: true, required: true,
      accept: ['.fbx', '.obj', '.mtl', '.dae', '.3ds', '.x', '.lwo', '.ms3d', '.ase', '.off', 'image/*'],
      description: 'The model (FBX, OBJ, Collada .dae, 3DS and others Assimp reads), with any .mtl and texture files it names.',
    },
  },
  async run(args, platform) {
    const files = (args.inputs as FileData[]).map((f, i) => ({ ...f, name: safeName(f.name, i) }));
    const main = files.find((f) => MODEL_FORMATS[ext(f.name)]);
    if (!main) throw new ToolError(`Give a model file: ${Object.keys(MODEL_FORMATS).map((e) => `.${e}`).join(', ')}`);
    if (files.reduce((sum, f) => sum + f.bytes.length, 0) > MAX_MODEL_BYTES) throw new ToolError('The files add up to more than 200 MB');
    // The model goes first, as Assimp opens the first file it can read.
    const ordered = [main, ...files.filter((f) => f !== main)];
    const converted = await need(platform, 'heavy').run({ kind: 'assimp', files: ordered.map((f) => ({ name: f.name, bytes: f.bytes })) });
    const { glb, missing } = embedTextures(converted.glb, files);
    // An OBJ's colours and textures are in the .mtl it names (mtllib); without it the model comes out grey.
    const given = new Set(files.map((f) => f.name.toLowerCase()));
    const missingMtl = ext(main.name) !== 'obj' ? [] : [...new TextDecoder().decode(main.bytes).matchAll(/^[ \t]*mtllib[ \t]+(.+?)[ \t]*$/gm)]
      .map((m) => m[1]!.replace(/^.*[\\/]/, ''))
      .filter((n) => !given.has(safeName(n, 0).toLowerCase()) && !n.split(/\s+/).every((part) => given.has(safeName(part, 0).toLowerCase())));
    const { json, mesh } = glbFacts(glb);
    const s = measure(mesh);
    const name = `${stem(main.name)}.glb`;
    const counts = { meshes: (json.meshes ?? []).length, nodes: (json.nodes ?? []).length, materials: (json.materials ?? []).length, textures: (json.textures ?? []).length, animations: (json.animations ?? []).length };
    const generator = `Assimp ${/assimp v(\d+(?:\.\d+)*)/i.exec(json.asset?.generator ?? '')?.[1] ?? ''}`.trim();
    return {
      text: [
        `${main.name} (${MODEL_FORMATS[ext(main.name)]}) -> ${name}, ${glb.length.toLocaleString('en')} bytes, written by ${generator}`,
        `${plural(counts.meshes, 'mesh', 'meshes')}, ${plural(s.triangles, 'triangle')}, ${plural(counts.materials, 'material')}, ${plural(counts.textures, 'texture')}, ${plural(counts.animations, 'animation')}`,
        `size: ${sizeText(s, 'units')}`,
        ...(missingMtl.length ? [`not found: ${missingMtl.join(', ')} (add it to keep the colours and textures)`] : []),
        ...(missing.length ? [`not embedded (add these files to include them): ${missing.join(', ')}`] : []),
      ].join('\n'),
      data: { name, format: MODEL_FORMATS[ext(main.name)], bytes: glb.length, ...counts, triangles: s.triangles, size: s.size.map(r), ...(missing.length ? { missingTextures: missing } : {}), ...(missingMtl.length ? { missingMaterials: missingMtl } : {}) },
      files: [{ name, type: 'model/gltf-binary', bytes: glb }],
    };
  },
};

// ------------------------------------------------------------------ STEP and IGES

const QUALITY = { coarse: 0.003, normal: 0.001, fine: 0.0003 } as const;
const MAX_CAD_BYTES = 100 * 1024 * 1024;

export interface CadModel { format: 'STEP' | 'IGES'; meshes: OcctMesh[]; parts: string[] }

/** Reads a STEP or IGES file into triangle meshes with Open CASCADE. */
export async function readCad(platform: Platform, file: FileData, quality: keyof typeof QUALITY = 'normal'): Promise<CadModel> {
  if (file.bytes.length > MAX_CAD_BYTES) throw new ToolError('CAD files over 100 MB are not supported');
  const head = new TextDecoder('latin1').decode(file.bytes.subarray(0, 4096));
  // An IGES file is 80-column records; the first is in the Start section, marked "S" in column 73.
  const first = head.split(/\r?\n/)[0] ?? '';
  const format = /^\s*ISO-10303-21;/.test(head) ? 'step' : first.length >= 73 && /[SG]/.test(first[72]!) ? 'iges' : undefined;
  if (!format) throw new ToolError(`${file.name} is not a STEP file (it should start with "ISO-10303-21;") or an IGES file`);
  const { meshes, root } = await need(platform, 'heavy').run({ kind: 'occt', format, file: { name: format === 'step' ? 'model.step' : 'model.iges', bytes: file.bytes }, deflection: QUALITY[quality] });
  if (meshes.length === 0) throw new ToolError(`${file.name} was read but holds no solid or surface to draw`);
  const parts: string[] = [];
  const walk = (node: typeof root) => { if (node.meshes.length && node.name) parts.push(node.name); node.children.forEach(walk); };
  walk(root);
  return { format: format === 'step' ? 'STEP' : 'IGES', meshes, parts };
}

/** All of a CAD model's meshes as one welded triangle list. */
export function cadMesh(model: CadModel): Mesh {
  const positions: number[] = [];
  const triangles: number[] = [];
  for (const m of model.meshes) {
    const base = positions.length / 3;
    pushAll(positions, m.attributes.position.array);
    for (const i of m.index.array) triangles.push(base + i);
  }
  return weld({ positions, triangles, name: '' });
}

/** A GLB with one node and mesh per CAD body, keeping names, colours and normals. Units stay millimetres. */
export function cadGlb(model: CadModel): Uint8Array {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const bufferViews: object[] = [];
  const accessors: object[] = [];
  const addView = (data: Float32Array | Uint32Array, target: number) => {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, target });
    chunks.push(bytes);
    length += bytes.length; // Float32 and Uint32 data keep every view 4-byte aligned.
    return bufferViews.length - 1;
  };
  const materials: object[] = [];
  const colours = new Map<string, number>();
  const meshes = model.meshes.map((m, i) => {
    const pos = Float32Array.from(m.attributes.position.array);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < pos.length; k++) { min[k % 3] = Math.min(min[k % 3]!, pos[k]!); max[k % 3] = Math.max(max[k % 3]!, pos[k]!); }
    const attributes: Record<string, number> = {};
    accessors.push({ bufferView: addView(pos, 34962), componentType: 5126, count: pos.length / 3, type: 'VEC3', min, max });
    attributes.POSITION = accessors.length - 1;
    if (m.attributes.normal && m.attributes.normal.array.length === pos.length) {
      accessors.push({ bufferView: addView(Float32Array.from(m.attributes.normal.array), 34962), componentType: 5126, count: pos.length / 3, type: 'VEC3' });
      attributes.NORMAL = accessors.length - 1;
    }
    accessors.push({ bufferView: addView(Uint32Array.from(m.index.array), 34963), componentType: 5125, count: m.index.array.length, type: 'SCALAR' });
    const indices = accessors.length - 1;
    const colour = m.color ?? [0.8, 0.8, 0.8];
    const key = colour.join(',');
    if (!colours.has(key)) {
      colours.set(key, materials.length);
      materials.push({ name: `colour ${materials.length + 1}`, pbrMetallicRoughness: { baseColorFactor: [...colour, 1], metallicFactor: 0.1, roughnessFactor: 0.6 }, doubleSided: true });
    }
    return { name: m.name || `body ${i + 1}`, primitives: [{ attributes, indices, material: colours.get(key), mode: 4 }] };
  });
  const bin = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) { bin.set(c, at); at += c.length; }
  const json = {
    asset: { version: '2.0', generator: 'Gruntkit with Open CASCADE (occt-import-js)' },
    scene: 0,
    // CAD files are in millimetres with Z up; glTF is in metres with Y up.
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'model', children: meshes.map((_, i) => i + 1), scale: [0.001, 0.001, 0.001], rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2] }, ...meshes.map((m, i) => ({ name: m.name, mesh: i }))],
    meshes, materials, accessors, bufferViews,
    buffers: [{ byteLength: length }],
  };
  return writeGlb(json, bin);
}

export const cadConvert: Engine = {
  id: 'cad-convert',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.step', '.stp', '.iges', '.igs', 'model/step', 'model/iges'], description: 'A STEP (.step, .stp) or IGES (.iges, .igs) CAD file.' },
    to: { type: 'enum', values: ['glb', 'stl'], default: 'glb', description: 'glb: binary glTF with each body\'s name and colour (in metres, Y up, as glTF expects). stl: one binary STL in the file\'s own millimetres, for 3D printing.' },
    quality: { type: 'enum', values: ['coarse', 'normal', 'fine'], default: 'normal', description: 'How closely triangles follow curved faces: fine makes larger files.' },
  },
  async run(args, platform) {
    const file = args.input as FileData;
    const model = await readCad(platform, file, args.quality as keyof typeof QUALITY);
    const mesh = cadMesh(model);
    const s = measure(mesh);
    const to = args.to as 'glb' | 'stl';
    const name = `${stem(file.name)}.${to}`;
    const bytes = to === 'glb' ? cadGlb(model) : writeStl({ ...mesh, name: stem(file.name) });
    return {
      text: [
        `${file.name} (${model.format}) -> ${name}, ${bytes.length.toLocaleString('en')} bytes`,
        `${plural(model.meshes.length, 'body', 'bodies')}${model.parts.length ? ` (${model.parts.slice(0, 8).join(', ')}${model.parts.length > 8 ? ', …' : ''})` : ''}, ${plural(s.triangles, 'triangle')} at ${args.quality} quality`,
        `size: ${sizeText(s)}`,
        s.closed ? `closed surface; volume about ${r(s.volume).toLocaleString('en')} mm³ (from the triangles)` : `not closed: ${s.openEdges} open edges`,
      ].join('\n'),
      data: { name, format: model.format, bodies: model.meshes.length, parts: model.parts, triangles: s.triangles, size: s.size.map(r), closed: s.closed, ...(s.closed ? { volume: r(s.volume) } : {}) },
      files: [{ name, type: to === 'glb' ? 'model/gltf-binary' : 'model/stl', bytes }],
    };
  },
};

// ------------------------------------------------------------------ DWG to DXF

const DWG_VERSIONS: Record<string, string> = {
  AC1012: 'R13', AC1014: 'R14', AC1015: 'AutoCAD 2000', AC1018: 'AutoCAD 2004', AC1021: 'AutoCAD 2007', AC1024: 'AutoCAD 2010', AC1027: 'AutoCAD 2013', AC1032: 'AutoCAD 2018',
  AC1009: 'R11/R12', AC1006: 'R10', AC1004: 'R9',
};

export const dwgToDxf: Engine = {
  id: 'dwg-to-dxf',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.dwg', 'image/vnd.dwg', 'application/acad'], description: 'An AutoCAD DWG drawing (R13 to 2018 versions read best).' },
    svg: { type: 'boolean', default: false, description: 'Also draw the result as an SVG picture.' },
  },
  async run(args, platform) {
    const file = args.input as FileData;
    if (file.bytes.length > 100 * 1024 * 1024) throw new ToolError('DWG files over 100 MB are not supported');
    const magic = new TextDecoder('latin1').decode(file.bytes.subarray(0, 6));
    if (!/^AC\d{4}$/.test(magic)) throw new ToolError(`${file.name} is not a DWG file: it should start with a version such as "AC1015"`);
    const { dxf } = await need(platform, 'heavy').run({ kind: 'dwg', file: { name: 'in.dwg', bytes: file.bytes } });
    const name = `${stem(file.name)}.dxf`;
    const lines = [`${file.name} (DWG ${magic}, ${DWG_VERSIONS[magic] ?? 'unknown version'}) -> ${name}, ${dxf.length.toLocaleString('en')} bytes, by LibreDWG`];
    const files: FileData[] = [{ name, type: 'image/vnd.dxf', bytes: dxf }];
    const data: Record<string, unknown> = { name, version: magic, bytes: dxf.length };
    try {
      const d = readDxf(decodeDxf(dxf));
      const [x0, y0, x1, y1] = d.bounds;
      lines.push(
        `${plural(d.shapes.length, 'shape')} on ${plural(d.layers.size, 'layer')}; units: ${d.units}`,
        `entities: ${[...d.counts].map(([k, v]) => `${k} ${v}`).join(', ')}`,
        `extent: ${r(x1 - x0)} x ${r(y1 - y0)} (X ${r(x0)} to ${r(x1)}, Y ${r(y0)} to ${r(y1)})`,
      );
      Object.assign(data, { shapes: d.shapes.length, layers: [...d.layers], entities: Object.fromEntries(d.counts) });
      if (args.svg) files.push({ name: `${stem(file.name)}.svg`, type: 'image/svg+xml', bytes: new TextEncoder().encode(drawingSvg(d, 0.25)) });
    } catch (error) {
      if (args.svg) throw error;
      lines.push('The DXF was written, but its shapes could not be listed.');
    }
    return { text: lines.join('\n'), data, files };
  },
};
