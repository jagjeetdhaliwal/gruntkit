import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { toBase64 } from '../files/base64.ts';

// glTF 2.0 comes as JSON (.gltf) with separate .bin and image files, or as one
// binary .glb holding the JSON and a single buffer. This packs one into the other.

const GLB_MAGIC = 0x46546c67; // "glTF"
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const pad4 = (n: number) => (n + 3) & ~3;
const stem = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'model';

export function readGlb(bytes: Uint8Array): { json: any; bin?: Uint8Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 20 || view.getUint32(0, true) !== GLB_MAGIC) throw new ToolError('This is not a GLB file');
  if (view.getUint32(4, true) !== 2) throw new ToolError(`This is glTF version ${view.getUint32(4, true)}; only version 2 is supported`);
  let at = 12;
  let json: any;
  let bin: Uint8Array | undefined;
  while (at + 8 <= bytes.length) {
    const length = view.getUint32(at, true);
    const type = view.getUint32(at + 4, true);
    const data = bytes.subarray(at + 8, at + 8 + length);
    if (type === JSON_CHUNK) json = JSON.parse(new TextDecoder().decode(data));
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
  return m[1] ? Uint8Array.from(atob(m[2]!), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(m[2]!));
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', ktx2: 'image/ktx2' };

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
      const { json, bin } = readGlb(glb.bytes);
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
      if (!file) throw new ToolError(`The model needs ${what} "${uri}"; add that file too`);
      return file.bytes;
    };
    // Lay every buffer, then every image file, end to end in one binary chunk.
    const parts: Uint8Array[] = [];
    let length = 0;
    const append = (bytes: Uint8Array) => { const at = length; parts.push(bytes); length = pad4(length + bytes.length); if (length > at + bytes.length) parts.push(new Uint8Array(length - at - bytes.length)); return at; };
    const offsets = (json.buffers ?? []).map((buffer: any, i: number) => (buffer.uri === undefined ? (() => { throw new ToolError(`Buffer ${i} has no uri`); })() : append(resolve(buffer.uri, 'the buffer'))));
    for (const view of json.bufferViews ?? []) { view.byteOffset = (view.byteOffset ?? 0) + offsets[view.buffer]; view.buffer = 0; }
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
