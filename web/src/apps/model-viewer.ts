// A 3D model viewer drawn with WebGL: STL, OBJ, PLY, GLB and self-contained
// glTF, and through the converters FBX, Collada and 3DS (Assimp) and, as the
// STEP viewer, STEP and IGES (Open CASCADE). Drag to turn the model, scroll or
// pinch to zoom. Nothing is uploaded.
import { gltfMesh, readGlb } from '../../../src/engines/cad/gltf.ts';
import { measure, readMesh, type Mesh } from '../../../src/engines/cad/mesh.ts';
import { runTool, type FileData } from '../../../src/registry.ts';
// The two converters are in src/tools/cad.ts. (Imported from src/tools.ts, the whole registry, they brought every
// tool on the site with them: opening this page fetched 5 MB of script.)
import { cadTools } from '../../../src/tools/cad.ts';
import { browserPlatform } from '../platform.ts';
import { Scope, button, check, filePicker, h, setStatus, statusLine } from './dom.ts';
import { modelViewerMeta, stepViewerMeta } from './files-meta.ts';
import type { AppMeta, WebApp } from './types.ts';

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

/** Runs a converter tool on a file and returns the model file it makes (GLB, or STL for CAD files, kept in millimetres). */
async function convertModel(toolId: string, file: File, args: Record<string, unknown>): Promise<FileData> {
  const data: FileData = { name: file.name, type: file.type || 'application/octet-stream', bytes: new Uint8Array(await file.arrayBuffer()) };
  const tool = cadTools.find((each) => each.id === toolId)!;
  const key = Object.keys(tool.params).find((k) => tool.params[k]!.type === 'file')!;
  const result = await runTool(tool, { ...args, [key]: tool.params[key]!.multiple ? [data] : data }, browserPlatform);
  return result.files![0]!;
}

interface ViewerOptions {
  /** The file picker's accept list and hint, and the first status line. */
  accept: string;
  hint: string;
  prompt: string;
  /** Extensions read by a converter tool first, with the tool, its arguments and, if known, the unit of the model it makes. */
  converters: Record<string, [string, Record<string, unknown>, string?]>;
}

function viewerApp(meta: AppMeta, options: ViewerOptions): WebApp {
  return { ...meta, mount: (root) => mountViewer(root, options) };
}

function mountViewer(root: HTMLElement, options: ViewerOptions) {
  const scope = new Scope();
  const status = statusLine(options.prompt);
  const canvas = h('canvas', { tabIndex: 0, attrs: { role: 'img', 'aria-label': '3D model view. Arrow keys turn it, + and - zoom.' } });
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
  let pictureName = 'model.png';

  const gl = canvas.getContext('webgl', { antialias: true, preserveDrawingBuffer: true });
  let program: WebGLProgram | undefined;
  if (gl) {
    const shader = (type: number, source: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, source); gl.compileShader(s); return s; };
    program = gl.createProgram()!;
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
  }

  const show = (mesh: Mesh, known?: string) => {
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
    // Mesh files carry no unit; CAD files do, and the converter keeps millimetres.
    const [unit, cubic, square] = known ? [known, `${known}³`, `${known}²`] : ['units (mm for most 3D-printing files)', 'cubic units', 'square units'];
    facts.replaceChildren(h('div', { className: 'wa-table-wrap' }, h('table', { className: 'wa-table' }, h('tbody', {},
      ...([
        ['Triangles', s.triangles.toLocaleString('en')], ['Size', `${s.size.map((n) => +n.toFixed(2)).join(' × ')} ${unit}`],
        ['Volume', s.closed ? `${+(s.volume).toFixed(2)} ${cubic}` : 'not closed, so no volume'], ['Surface area', `${+s.area.toFixed(2)} ${square}`],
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
      // On a tall view the width is the tighter fit, so step back further.
      const back = distance * Math.max(1, canvas.height / canvas.width);
      const mvp = mul(mul(perspective(0.8, canvas.width / canvas.height, 0.01, 100), translate(0, 0, -back)), model);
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
  // The keyboard does the same: arrows turn, + and - zoom.
  scope.on(canvas, 'keydown', (e: KeyboardEvent) => {
    const turn: Record<string, [number, number]> = { ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0], ArrowUp: [0, -0.1], ArrowDown: [0, 0.1] };
    const zoom: Record<string, number> = { '+': 0.9, '=': 0.9, '-': 1.1, _: 1.1 };
    if (turn[e.key]) {
      yaw += turn[e.key]![0];
      pitch = Math.max(-1.55, Math.min(1.55, pitch + turn[e.key]![1]));
    } else if (zoom[e.key]) distance = Math.min(20, Math.max(0.8, distance * zoom[e.key]!));
    else return;
    e.preventDefault();
    draw?.();
  });
  scope.on(window, 'resize', () => draw?.());
  wire.input.addEventListener('change', () => draw?.());
  upZ.input.addEventListener('change', () => draw?.());

  const open = async (file: File) => {
    try {
      const ext = /\.([^.]+)$/.exec(file.name)?.[1]?.toLowerCase() ?? '';
      const converter = options.converters[ext];
      if (converter) setStatus(status, `Reading ${file.name}…`);
      const mesh = converter
        ? await convertModel(converter[0], file, converter[1]).then((made) => ({ ...loadModel(made.name, made.bytes), format: ext === 'stp' ? 'STEP' : ext === 'igs' ? 'IGES' : ext.toUpperCase() }))
        : loadModel(file.name, new Uint8Array(await file.arrayBuffer()));
      if (scope.done) return;
      canvas.hidden = controls.hidden = false;
      [yaw, pitch, distance] = [-0.6, 0.5, 2.6];
      pictureName = `${file.name.replace(/\.[^.]*$/, '') || 'model'}.png`;
      const drawn = show(mesh, converter?.[2]);
      setStatus(status, drawn ? `${file.name} (${mesh.format}): ${(mesh.triangles.length / 3).toLocaleString('en')} triangles.` : `${file.name} (${mesh.format}) was read, but this browser cannot draw WebGL.`, drawn ? 'ok' : 'error');
    } catch (error) {
      // Clear the last model, so its figures are not taken for this file's.
      canvas.hidden = controls.hidden = true;
      facts.replaceChildren();
      draw = undefined;
      setStatus(status, `${file.name}: ${(error as Error).message}`, 'error');
    }
  };
  const controls = h('div', { className: 'wa-row', hidden: true },
    button('Reset view', () => { [yaw, pitch, distance] = [-0.6, 0.5, 2.6]; draw?.(); }), wire.el, upZ.el,
    button('Save picture', () => { if (draw) { draw(); canvas.toBlob((blob) => { if (blob) { const a = h('a', { href: scope.url(blob), download: pictureName }); a.click(); } }); } }));
  root.append(filePicker('Model file', options.accept, (file) => void open(file), root, options.hint), status, controls, canvas, facts);
  return scope.dispose;
}

export const modelViewer = viewerApp(modelViewerMeta, {
  accept: '.stl,.obj,.ply,.glb,.gltf,.fbx,.dae,.3ds',
  hint: 'STL, OBJ, PLY, GLB, a .gltf with its data embedded, or FBX, Collada (.dae) and 3DS. Drag to turn, scroll to zoom, or use the arrow keys and + and - on the view.',
  prompt: 'Open an STL, OBJ, PLY, GLB, FBX, DAE or 3DS model. It is drawn in this page and not uploaded.',
  converters: { fbx: ['fbx-to-glb', {}], dae: ['fbx-to-glb', {}], '3ds': ['fbx-to-glb', {}] },
});

export const stepViewer = viewerApp(stepViewerMeta, {
  accept: '.step,.stp,.iges,.igs',
  hint: 'A STEP (.step, .stp) or IGES (.iges, .igs) CAD file. Drag to turn, scroll to zoom, or use the arrow keys and + and - on the view.',
  prompt: 'Open a STEP or IGES CAD file. It is read and drawn in this page and not uploaded.',
  converters: { step: ['step-to-glb', { to: 'stl' }, 'mm'], stp: ['step-to-glb', { to: 'stl' }, 'mm'], iges: ['step-to-glb', { to: 'stl' }, 'mm'], igs: ['step-to-glb', { to: 'stl' }, 'mm'] },
});
