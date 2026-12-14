import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { toBase64 } from '../files/base64.ts';
import type { Mesh } from './mesh.ts';

// glTF 2.0 comes as JSON (.gltf) with separate .bin and image files, or as one
// binary .glb holding the JSON and a single buffer. This packs one into the other.

const GLB_MAGIC = 0x46546c67; // "glTF"
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const pad4 = (n: number) => (n + 3) & ~3;
const stem = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'model';

export function readGlb(bytes: Uint8Array, name = 'The GLB'): { json: any; bin?: Uint8Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 20 || view.getUint32(0, true) !== GLB_MAGIC) throw new ToolError(bytes.length >= 4 && view.getUint32(0, true) === GLB_MAGIC ? `${name} is cut short: it has only ${bytes.length} bytes; download it again` : 'This is not a GLB file');
  if (view.getUint32(4, true) !== 2) throw new ToolError(`This is glTF version ${view.getUint32(4, true)}; only version 2 is supported`);
  // The header gives the whole file's length, each chunk its own: a download cut short has fewer bytes.
  const declared = view.getUint32(8, true);
  if (declared > bytes.length) throw new ToolError(`${name} is cut short: it says ${declared} bytes but has ${bytes.length}; download it again`);
  let at = 12;
  let json: any;
  let bin: Uint8Array | undefined;
  while (at + 8 <= bytes.length) {
    const length = view.getUint32(at, true);
    const type = view.getUint32(at + 4, true);
    if (at + 8 + length > bytes.length) throw new ToolError(`${name} is cut short: a chunk says ${length} bytes but the file ends ${bytes.length - at - 8} bytes in; download it again`);
    const data = bytes.subarray(at + 8, at + 8 + length);
    if (type === JSON_CHUNK) {
      try { json = JSON.parse(new TextDecoder().decode(data)); } catch { throw new ToolError(`${name} is damaged: its JSON part does not read`); }
    }
    else if (type === BIN_CHUNK && !bin) bin = data;
    at += 8 + pad4(length);
  }
  if (!json) throw new ToolError('The GLB has no JSON chunk');
  return { json, bin };
}

export function writeGlb(json: unknown, bin: Uint8Array | undefined): Uint8Array {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = pad4(jsonBytes.length);
  const binLength = bin ? pad4(bin.length) : 0;
  const total = 12 + 8 + jsonLength + (bin ? 8 + binLength : 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true); view.setUint32(4, 2, true); view.setUint32(8, total, true);
  view.setUint32(12, jsonLength, true); view.setUint32(16, JSON_CHUNK, true);
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.length, 20 + jsonLength);
  if (bin) {
    const at = 20 + jsonLength;
    view.setUint32(at, binLength, true); view.setUint32(at + 4, BIN_CHUNK, true);
    out.set(bin, at + 8);
  }
  return out;
}

function dataUri(uri: string): Uint8Array | undefined {
  const m = /^data:[^;,]*(;base64)?,(.*)$/s.exec(uri);
  if (!m) return undefined;
  try {
    return m[1] ? Uint8Array.from(atob(m[2]!), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(m[2]!));
  } catch {
    throw new ToolError(`A data URI in the model is damaged: its ${m[1] ? 'Base64' : 'percent-encoded'} content does not decode`);
  }
}

/** Image MIME types glTF viewers accept, by file extension. */
export const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', ktx2: 'image/ktx2' };

export const gltfConvert: Engine = {
  id: 'gltf-convert',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, description: 'A .glb file, or a .gltf file together with the .bin and texture files it names.', required: true, accept: ['.gltf', '.glb', '.bin', 'image/*', 'model/gltf+json', 'model/gltf-binary'] },
  },
  run({ inputs }) {
    const files = inputs as FileData[];
    const glb = files.find((f) => f.bytes.length >= 4 && new DataView(f.bytes.buffer, f.bytes.byteOffset).getUint32(0, true) === GLB_MAGIC);
    if (glb) {
      // GLB to a single self-contained .gltf: the binary chunk becomes a Base64 data URI.
      const { json, bin } = readGlb(glb.bytes, glb.name);
      if (bin && json.buffers?.[0] && json.buffers[0].uri === undefined) json.buffers[0].uri = `data:application/octet-stream;base64,${toBase64(bin)}`;
      const name = `${stem(glb.name)}.gltf`;
      const bytes = new TextEncoder().encode(`${JSON.stringify(json, null, 2)}\n`);
      return {
        text: `${glb.name} (GLB, ${glb.bytes.length} bytes) -> ${name}, ${bytes.length} bytes, with the binary data embedded\n${summary(json)}`,
        data: { direction: 'glb-to-gltf', ...counts(json) },
        files: [{ name, type: 'model/gltf+json', bytes }],
      };
    }
    const gltfFile = files.find((f) => /\.gltf$/i.test(f.name)) ?? files.find((f) => /^\s*\{/.test(new TextDecoder().decode(f.bytes.subarray(0, 64))));
    if (!gltfFile) throw new ToolError('Give a .glb file, or a .gltf file (with its .bin and textures)');
    let json: any;
    try { json = JSON.parse(new TextDecoder().decode(gltfFile.bytes)); } catch { throw new ToolError(`${gltfFile.name} is not valid JSON`); }
    if (!String(json.asset?.version ?? '').startsWith('2')) throw new ToolError('Only glTF 2.0 is supported (asset.version must be "2.0")');
    const byName = new Map(files.map((f) => [f.name.replace(/^.*[\\/]/, ''), f]));
    const resolve = (uri: string, what: string): Uint8Array => {
      const inline = dataUri(uri);
      if (inline) return inline;
      let name = uri.replace(/^.*\//, '');
      try { name = decodeURIComponent(name); } catch { /* keep as written */ }
      const file = byName.get(name);
      if (!file) {
        // Name it as it is on disk ("Farbe 1.png"), not percent-encoded as the JSON writes it.
        let shown = uri;
        try { shown = decodeURIComponent(uri); } catch { /* keep as written */ }
        throw new ToolError(`The model needs ${what} "${shown}"; add that file too`);
      }
      return file.bytes;
    };
    // Lay every buffer, then every image file, end to end in one binary chunk.
    const parts: Uint8Array[] = [];
    let length = 0;
    const append = (bytes: Uint8Array) => { const at = length; parts.push(bytes); length = pad4(length + bytes.length); if (length > at + bytes.length) parts.push(new Uint8Array(length - at - bytes.length)); return at; };
    const sizes: number[] = [];
    const offsets = (json.buffers ?? []).map((buffer: any, i: number) => {
      if (buffer.uri === undefined) throw new ToolError(`Buffer ${i} has no uri`);
      const bytes = resolve(buffer.uri, 'the buffer');
      // The accessors index into byteLength bytes; a shorter file would leave them pointing past the data.
      if (typeof buffer.byteLength === 'number' && bytes.length < buffer.byteLength) {
        throw new ToolError(`Buffer ${i} ("${String(buffer.uri).slice(0, 80)}") is ${bytes.length} bytes, but the .gltf says it is ${buffer.byteLength}; the file is cut short or is the wrong one`);
      }
      sizes.push(bytes.length);
      return append(bytes);
    });
    (json.bufferViews ?? []).forEach((view: any, i: number) => {
      const size = sizes[view.buffer ?? 0];
      if (size === undefined) throw new ToolError(`Buffer view ${i} names buffer ${view.buffer}, which the .gltf does not have`);
      if ((view.byteOffset ?? 0) + (view.byteLength ?? 0) > size) throw new ToolError(`Buffer view ${i} reaches byte ${(view.byteOffset ?? 0) + (view.byteLength ?? 0)} of buffer ${view.buffer ?? 0}, which has only ${size} bytes`);
    });
    for (const view of json.bufferViews ?? []) { view.byteOffset = (view.byteOffset ?? 0) + offsets[view.buffer ?? 0]; view.buffer = 0; }
    json.bufferViews ??= [];
    let images = 0;
    for (const image of json.images ?? []) {
      if (image.uri === undefined) continue;
      const bytes = resolve(image.uri, 'the texture');
      const ext = /^data:([^;,]+)/.exec(image.uri)?.[1] ?? MIME[String(image.uri).split('.').pop()!.toLowerCase()] ?? 'image/png';
      const at = append(bytes);
      json.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: bytes.length });
      image.bufferView = json.bufferViews.length - 1;
      image.mimeType ??= ext;
      delete image.uri;
      images++;
    }
    const bin = new Uint8Array(length);
    let at = 0;
    for (const p of parts) { bin.set(p, at); at += p.length; }
    json.buffers = length ? [{ byteLength: length }] : undefined;
    if (!json.buffers) delete json.buffers;
    const bytes = writeGlb(json, length ? bin : undefined);
    const name = `${stem(gltfFile.name)}.glb`;
    return {
      text: `${gltfFile.name} + ${offsets.length} buffer${offsets.length === 1 ? '' : 's'} and ${images} texture${images === 1 ? '' : 's'} -> ${name}, ${bytes.length} bytes\n${summary(json)}`,
      data: { direction: 'gltf-to-glb', ...counts(json), bytes: bytes.length },
      files: [{ name, type: 'model/gltf-binary', bytes }],
    };
  },
};

const counts = (json: any) => ({ meshes: (json.meshes ?? []).length, nodes: (json.nodes ?? []).length, materials: (json.materials ?? []).length, textures: (json.textures ?? []).length, animations: (json.animations ?? []).length });
function summary(json: any): string {
  const c = counts(json);
  return `${c.meshes} meshes, ${c.nodes} nodes, ${c.materials} materials, ${c.textures} textures, ${c.animations} animations${json.asset?.generator ? `; made by ${json.asset.generator}` : ''}`;
}

// ------------------------------------------------------------------ geometry of a scene

const identity = (): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** Column-major 4 x 4 product. */
function mul(a: number[], b: number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return out;
}

/** Meshes of a glTF scene, with node transforms applied, merged into one triangle list. */
export function gltfMesh(json: any, buffers: Uint8Array[]): Mesh {
  const positions: number[] = [];
  const triangles: number[] = [];
  const view = (index: number) => {
    const bv = json.bufferViews[index];
    const b = buffers[bv.buffer ?? 0]!;
    return { bytes: b.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength), stride: bv.byteStride as number | undefined };
  };
  const SIZES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
  const accessor = (index: number): number[] => {
    const a = json.accessors[index];
    const comps = ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 } as Record<string, number>)[a.type] ?? 1;
    const size = SIZES[a.componentType] ?? 4;
    if (a.bufferView === undefined) return new Array(a.count * comps).fill(0);
    const { bytes, stride } = view(a.bufferView);
    const dv = new DataView(bytes.buffer, bytes.byteOffset + (a.byteOffset ?? 0));
    const step = stride ?? comps * size;
    const out: number[] = [];
    for (let i = 0; i < a.count; i++) for (let c = 0; c < comps; c++) {
      const at = i * step + c * size;
      out.push(a.componentType === 5126 ? dv.getFloat32(at, true) : a.componentType === 5125 ? dv.getUint32(at, true) : a.componentType === 5123 ? dv.getUint16(at, true) : a.componentType === 5121 ? dv.getUint8(at) : a.componentType === 5122 ? dv.getInt16(at, true) : dv.getInt8(at));
    }
    return out;
  };
  const local = (node: any): number[] => {
    if (node.matrix) return node.matrix;
    const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
    const [sx, sy, sz] = node.scale ?? [1, 1, 1];
    const [tx, ty, tz] = node.translation ?? [0, 0, 0];
    return [
      (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
      2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
      2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
      tx, ty, tz, 1,
    ];
  };
  const visit = (n: number, parent: number[], depth: number) => {
    const node = json.nodes?.[n];
    if (!node || depth > 64) return;
    const m = mul(parent, local(node));
    if (node.mesh !== undefined) {
      for (const prim of json.meshes[node.mesh].primitives ?? []) {
        if ((prim.mode ?? 4) !== 4 || prim.attributes?.POSITION === undefined) continue;
        const pos = accessor(prim.attributes.POSITION);
        const base = positions.length / 3;
        for (let i = 0; i < pos.length; i += 3) {
          const [x, y, z] = [pos[i]!, pos[i + 1]!, pos[i + 2]!];
          positions.push(m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!);
        }
        const idx = prim.indices !== undefined ? accessor(prim.indices) : Array.from({ length: pos.length / 3 }, (_, i) => i);
        for (const i of idx) triangles.push(base + i);
      }
    }
    for (const child of node.children ?? []) visit(child, m, depth + 1);
  };
  const scene = json.scenes?.[json.scene ?? 0];
  const roots: number[] = scene?.nodes ?? (json.nodes ?? []).map((_: unknown, i: number) => i);
  for (const n of roots) visit(n, identity(), 0);
  if (triangles.length === 0) throw new ToolError('The glTF has no triangle meshes');
  return { positions, triangles, name: '' };
}
