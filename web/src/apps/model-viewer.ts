// A 3D model viewer drawn with WebGL: STL, OBJ, PLY, GLB and self-contained
// glTF. Drag to turn the model, scroll or pinch to zoom. Nothing is uploaded.
import { readGlb } from '../../../src/engines/cad/gltf.ts';
import { measure, readMesh, type Mesh } from '../../../src/engines/cad/mesh.ts';
import { Scope, button, check, filePicker, h, setStatus, statusLine } from './dom.ts';
import { modelViewerMeta } from './files-meta.ts';
import type { WebApp } from './types.ts';

type M4 = number[];
const identity = (): M4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mul(a: M4, b: M4): M4 {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r]! * b[c * 4 + k]!;
  return out;
}
const perspective = (fov: number, aspect: number, near: number, far: number): M4 => {
  const f = 1 / Math.tan(fov / 2);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
};
const rotX = (a: number): M4 => [1, 0, 0, 0, 0, Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1];
const rotY = (a: number): M4 => [Math.cos(a), 0, -Math.sin(a), 0, 0, 1, 0, 0, Math.sin(a), 0, Math.cos(a), 0, 0, 0, 0, 1];
const translate = (x: number, y: number, z: number): M4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

/** Meshes of a glTF scene, with node transforms applied, merged into one triangle list. */
function gltfMesh(json: any, buffers: Uint8Array[]): Mesh {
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
  const local = (node: any): M4 => {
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
  const visit = (n: number, parent: M4, depth: number) => {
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
  if (triangles.length === 0) throw new Error('The glTF has no triangle meshes');
  return { positions, triangles, name: '' };
}

function loadModel(name: string, bytes: Uint8Array): Mesh & { format: string } {
  const magic = new TextDecoder('latin1').decode(bytes.subarray(0, 4));
  if (magic === 'glTF') {
    const { json, bin } = readGlb(bytes);
    return { ...gltfMesh(json, bin ? [bin] : []), format: 'GLB' };
  }
  if (/\.gltf$/i.test(name)) {
    const json = JSON.parse(new TextDecoder().decode(bytes));
    const buffers = (json.buffers ?? []).map((b: any) => {
      const m = /^data:[^,]*;base64,(.*)$/s.exec(b.uri ?? '');
      if (!m) throw new Error('This .gltf refers to separate files; pack it into a .glb with the glTF to GLB tool first');
      return Uint8Array.from(atob(m[1]!), (c) => c.charCodeAt(0));
    });
    return { ...gltfMesh(json, buffers), format: 'glTF' };
  }
  return readMesh({ name, type: '', bytes });
}

const VERTEX = `attribute vec3 position; attribute vec3 normal; uniform mat4 mvp; uniform mat4 model; varying vec3 vNormal;
void main() { vNormal = mat3(model) * normal; gl_Position = mvp * vec4(position, 1.0); }`;
const FRAGMENT = `precision mediump float; varying vec3 vNormal; uniform vec3 colour; uniform float flat_;
void main() { vec3 n = normalize(vNormal); float light = 0.35 + 0.65 * max(dot(n, normalize(vec3(0.4, 0.7, 0.6))), 0.0) + 0.15 * max(dot(n, vec3(-0.5, -0.3, -0.4)), 0.0);
  gl_FragColor = vec4(mix(colour * light, colour, flat_), 1.0); }`;

export const modelViewer: WebApp = {
  ...modelViewerMeta,
  mount(root) {
    const scope = new Scope();
    const status = statusLine('Open an STL, OBJ, PLY or GLB model. It is drawn in this page and not uploaded.');
    const canvas = h('canvas', { attrs: { role: 'img', 'aria-label': '3D model view' } });
    canvas.style.width = '100%';
    canvas.style.height = '60vh';
    canvas.style.touchAction = 'none';
    canvas.style.background = '#20242a';
    canvas.hidden = true;
    const facts = h('div');
    const wire = check('Wireframe');
    const upZ = check('Z is up (3D printing and CAD)', true);
    let draw: (() => void) | undefined;
    let yaw = -0.6, pitch = 0.5, distance = 2.6;

    const gl = canvas.getContext('webgl', { antialias: true, preserveDrawingBuffer: true });
    let program: WebGLProgram | undefined;
    if (gl) {
      const shader = (type: number, source: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, source); gl.compileShader(s); return s; };
      program = gl.createProgram()!;
      gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
      gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
      gl.linkProgram(program);
    }

    const show = (mesh: Mesh) => {
      const s = measure(mesh);
      const centre = [0, 1, 2].map((k) => (s.min[k]! + s.max[k]!) / 2);
      const radius = Math.max(1e-9, Math.hypot(...s.size) / 2);
      // Flat shading: every triangle gets its own three vertices and face normal.
      const tri = mesh.triangles.length / 3;
      const pos = new Float32Array(tri * 9);
      const nor = new Float32Array(tri * 9);
      const lines = new Float32Array(tri * 18);
      const p = mesh.positions;
      for (let t = 0; t < tri; t++) {
        const v = [0, 1, 2].map((k) => { const i = mesh.triangles[t * 3 + k]!; return [(p[i * 3]! - centre[0]!) / radius, (p[i * 3 + 1]! - centre[1]!) / radius, (p[i * 3 + 2]! - centre[2]!) / radius]; });
        const u = [v[1]![0]! - v[0]![0]!, v[1]![1]! - v[0]![1]!, v[1]![2]! - v[0]![2]!], w = [v[2]![0]! - v[0]![0]!, v[2]![1]! - v[0]![1]!, v[2]![2]! - v[0]![2]!];
        const n = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
        const len = Math.hypot(...n) || 1;
        for (let k = 0; k < 3; k++) { pos.set(v[k]!, t * 9 + k * 3); nor.set(n.map((x) => x / len), t * 9 + k * 3); }
        [[0, 1], [1, 2], [2, 0]].forEach(([a, b], e) => { lines.set(v[a!]!, t * 18 + e * 6); lines.set(v[b!]!, t * 18 + e * 6 + 3); });
      }
      const unit = 'units (mm for most 3D-printing files)';
      facts.replaceChildren(h('div', { className: 'wa-table-wrap' }, h('table', { className: 'wa-table' }, h('tbody', {},
        ...([
          ['Triangles', s.triangles.toLocaleString('en')], ['Size', `${s.size.map((n) => +n.toFixed(2)).join(' × ')} ${unit}`],
          ['Volume', s.closed ? `${+(s.volume).toFixed(2)} cubic units` : 'not closed, so no volume'], ['Surface area', `${+s.area.toFixed(2)} square units`],
          ['Closed surface', s.closed ? 'yes' : `no (${s.openEdges} open edges)`],
        ] as [string, string][]).map(([k, v]) => h('tr', {}, h('th', { scope: 'row', textContent: k }), h('td', { textContent: v })))))));
      if (!gl || !program) { draw = undefined; return false; }
      const buffer = (data: Float32Array) => { const b = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b; };
      const [posBuf, norBuf, lineBuf] = [buffer(pos), buffer(nor), buffer(lines)];
      const zeroNormals = buffer(new Float32Array(lines.length));
      draw = () => {
        const dpr = Math.min(2, devicePixelRatio || 1);
        const [w, hgt] = [Math.max(1, canvas.clientWidth * dpr), Math.max(1, canvas.clientHeight * dpr)];
        if (canvas.width !== w || canvas.height !== hgt) { canvas.width = w; canvas.height = hgt; }
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0.125, 0.14, 0.165, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.useProgram(program!);
        const model = mul(mul(rotX(pitch), rotY(yaw)), upZ.input.checked ? rotX(-Math.PI / 2) : identity());
        const mvp = mul(mul(perspective(0.8, canvas.width / canvas.height, 0.01, 100), translate(0, 0, -distance)), model);
        gl.uniformMatrix4fv(gl.getUniformLocation(program!, 'mvp'), false, mvp);
        gl.uniformMatrix4fv(gl.getUniformLocation(program!, 'model'), false, model);
        const attrib = (name: string, buf: WebGLBuffer) => { const loc = gl.getAttribLocation(program!, name); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0); };
        if (wire.input.checked) {
          attrib('position', lineBuf); attrib('normal', zeroNormals);
          gl.uniform3f(gl.getUniformLocation(program!, 'colour'), 0.95, 0.6, 0.3);
          gl.uniform1f(gl.getUniformLocation(program!, 'flat_'), 1);
          gl.drawArrays(gl.LINES, 0, lines.length / 3);
        } else {
          attrib('position', posBuf); attrib('normal', norBuf);
          gl.uniform3f(gl.getUniformLocation(program!, 'colour'), 0.9, 0.55, 0.25);
          gl.uniform1f(gl.getUniformLocation(program!, 'flat_'), 0);
          gl.drawArrays(gl.TRIANGLES, 0, pos.length / 3);
        }
      };
      draw();
      return true;
    };

    // Drag to turn, wheel or two fingers to zoom.
    const pointers = new Map<number, [number, number]>();
    let pinch = 0;
    scope.on(canvas, 'pointerdown', (e: PointerEvent) => { canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, [e.clientX, e.clientY]); });
    scope.on(canvas, 'pointerup', (e: PointerEvent) => { pointers.delete(e.pointerId); pinch = 0; });
    scope.on(canvas, 'pointercancel', (e: PointerEvent) => { pointers.delete(e.pointerId); pinch = 0; });
    scope.on(canvas, 'pointermove', (e: PointerEvent) => {
      const last = pointers.get(e.pointerId);
      if (!last) return;
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a![0] - b![0], a![1] - b![1]);
        if (pinch) distance = Math.min(20, Math.max(0.8, distance * (pinch / d)));
        pinch = d;
      } else {
        yaw += (e.clientX - last[0]) * 0.01;
        pitch = Math.max(-1.55, Math.min(1.55, pitch + (e.clientY - last[1]) * 0.01));
      }
      draw?.();
    });
    scope.on(canvas, 'wheel', (e: WheelEvent) => { e.preventDefault(); distance = Math.min(20, Math.max(0.8, distance * Math.exp(e.deltaY * 0.001))); draw?.(); }, { passive: false });
    scope.on(window, 'resize', () => draw?.());
    wire.input.addEventListener('change', () => draw?.());
    upZ.input.addEventListener('change', () => draw?.());

    const open = async (file: File) => {
      try {
        const mesh = loadModel(file.name, new Uint8Array(await file.arrayBuffer()));
        if (scope.done) return;
        canvas.hidden = controls.hidden = false;
        [yaw, pitch, distance] = [-0.6, 0.5, 2.6];
        const drawn = show(mesh);
        setStatus(status, drawn ? `${file.name} (${mesh.format}): ${(mesh.triangles.length / 3).toLocaleString('en')} triangles.` : `${file.name} (${mesh.format}) was read, but this browser cannot draw WebGL.`, drawn ? 'ok' : 'error');
      } catch (error) {
        setStatus(status, `${file.name}: ${(error as Error).message}`, 'error');
      }
    };
    const controls = h('div', { className: 'wa-row', hidden: true },
      button('Reset view', () => { [yaw, pitch, distance] = [-0.6, 0.5, 2.6]; draw?.(); }), wire.el, upZ.el,
      button('Save picture', () => { if (draw) { draw(); canvas.toBlob((blob) => { if (blob) { const a = h('a', { href: scope.url(blob), download: 'model.png' }); a.click(); } }); } }));
    root.append(filePicker('Model file', '.stl,.obj,.ply,.glb,.gltf', (file) => void open(file), root, 'STL, OBJ, PLY, GLB, or a .gltf with its data embedded. Drag to turn, scroll to zoom.'), status, controls, canvas, facts);
    return scope.dispose;
  },
};
