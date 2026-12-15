import { addFixture } from './fixtures.ts';
import type { Examples } from './types.ts';

// Fixtures for the converters that need a large library (Assimp, Open CASCADE, LibreDWG):
// a cube written by hand as ASCII FBX, a box written as STEP by the generator below, and a
// small DWG.

const text = (name: string, type: string, body: string) => async () => ({ name, type, bytes: new TextEncoder().encode(body) });
const base64 = (data: string) => Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));

// A 2 x 2 x 2 cube with six quad faces. In PolygonVertexIndex a negative number ends a face and stands for -(index + 1).
addFixture('fbx-cube', text('cube.fbx', 'application/octet-stream', `; FBX 7.4.0 project file
FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7400
}
Objects:  {
\tGeometry: 1000, "Geometry::Cube", "Mesh" {
\t\tVertices: *24 {
\t\t\ta: -1,-1,-1,1,-1,-1,1,1,-1,-1,1,-1,-1,-1,1,1,-1,1,1,1,1,-1,1,1
\t\t}
\t\tPolygonVertexIndex: *24 {
\t\t\ta: 0,3,2,-2,4,5,6,-8,0,1,5,-5,1,2,6,-6,2,3,7,-7,3,0,4,-8
\t\t}
\t\tGeometryVersion: 124
\t}
\tModel: 2000, "Model::Cube", "Mesh" {
\t\tVersion: 232
\t}
}
Connections:  {
\tC: "OO",1000,2000
\tC: "OO",2000,0
}
`));

/** A STEP AP214 file for an a x b x c mm box with a corner at the origin, written entity by entity. */
export function stepBox(a: number, b: number, c: number, name: string): string {
  const lines: string[] = [];
  let n = 0;
  const add = (text: string) => { n++; lines.push(`#${n}=${text};`); return `#${n}`; };
  const f = (v: number) => { const s = String(v); return s.includes('.') || s.includes('E') ? s : `${s}.`; };
  const pt = (p: number[]) => add(`CARTESIAN_POINT('',(${p.map(f).join(',')}))`);
  const dir = (d: number[]) => add(`DIRECTION('',(${d.map(f).join(',')}))`);
  const ctx = add("APPLICATION_CONTEXT('automotive design')");
  add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${ctx})`);
  const pctx = add(`PRODUCT_CONTEXT('',${ctx},'mechanical')`);
  const product = add(`PRODUCT('${name}','${name}','',(${pctx}))`);
  const formation = add(`PRODUCT_DEFINITION_FORMATION('','',${product})`);
  const dctx = add(`PRODUCT_DEFINITION_CONTEXT('part definition',${ctx},'design')`);
  const def = add(`PRODUCT_DEFINITION('design','',${formation},${dctx})`);
  const shape = add(`PRODUCT_DEFINITION_SHAPE('','',${def})`);
  const length = add('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))');
  const angle = add('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))');
  const solid = add('(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())');
  const unc = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-07),${length},'distance_accuracy_value','')`);
  const gctx = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${unc}))GLOBAL_UNIT_ASSIGNED_CONTEXT((${length},${angle},${solid}))REPRESENTATION_CONTEXT('',''))`);
  const corner = (i: number) => [i & 1 ? a : 0, i & 2 ? b : 0, i & 4 ? c : 0];
  const vertices = Array.from({ length: 8 }, (_, i) => add(`VERTEX_POINT('',${pt(corner(i))})`));
  const edges = new Map<string, string>();
  const edge = (i: number, j: number) => {
    const [lo, hi] = i < j ? [i, j] : [j, i];
    const key = `${lo}-${hi}`;
    if (!edges.has(key)) {
      const p = corner(lo!), q = corner(hi!);
      const d = q.map((v, k) => v - p[k]!);
      const len = Math.hypot(...d);
      const line = add(`LINE('',${pt(p)},${add(`VECTOR('',${dir(d.map((v) => v / len))},${f(len)})`)})`);
      edges.set(key, add(`EDGE_CURVE('',${vertices[lo!]},${vertices[hi!]},${line},.T.)`));
    }
    return add(`ORIENTED_EDGE('',*,*,${edges.get(key)},${i < j ? '.T.' : '.F.'})`);
  };
  const FACES: [number[], number[], number[]][] = [
    [[0, 2, 3, 1], [0, 0, -1], [1, 0, 0]], [[4, 5, 7, 6], [0, 0, 1], [1, 0, 0]],
    [[0, 1, 5, 4], [0, -1, 0], [1, 0, 0]], [[2, 6, 7, 3], [0, 1, 0], [1, 0, 0]],
    [[0, 4, 6, 2], [-1, 0, 0], [0, 1, 0]], [[1, 3, 7, 5], [1, 0, 0], [0, 1, 0]],
  ];
  const faces = FACES.map(([loop, normal, ref]) => {
    const oriented = loop.map((v, k) => edge(v, loop[(k + 1) % 4]!));
    const bound = add(`FACE_OUTER_BOUND('',${add(`EDGE_LOOP('',(${oriented.join(',')}))`)},.T.)`);
    const plane = add(`PLANE('',${add(`AXIS2_PLACEMENT_3D('',${pt(corner(loop[0]!))},${dir(normal)},${dir(ref)})`)})`);
    return add(`ADVANCED_FACE('',(${bound}),${plane},.T.)`);
  });
  const brep = add(`MANIFOLD_SOLID_BREP('${name}',${add(`CLOSED_SHELL('',(${faces.join(',')}))`)})`);
  const origin = add(`AXIS2_PLACEMENT_3D('',${pt([0, 0, 0])},${dir([0, 0, 1])},${dir([1, 0, 0])})`);
  const rep = add(`ADVANCED_BREP_SHAPE_REPRESENTATION('',(${brep},${origin}),${gctx})`);
  add(`SHAPE_DEFINITION_REPRESENTATION(${shape},${rep})`);
  return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('${name}'),'2;1');\nFILE_NAME('${name}.step','2026-01-01T00:00:00',(''),(''),'','','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`;
}
addFixture('step-box', text('box.step', 'model/step', stepBox(20, 10, 5, 'Block')));

/**
 * An IGES file for an a x b x c mm box with a corner at the origin, written line by line: six flat faces, each a
 * surface of its own (entity 128, a B-spline surface of degree 1 by 1 through its four corners). IGES is text in
 * 80 columns: the 73rd says which section a line is in (S, G, D, P, T) and the last seven count the lines of it.
 */
export function igesBox(a: number, b: number, c: number): string {
  const line = (body: string, section: string, n: number) => `${body.padEnd(72)}${section}${String(n).padStart(7)}`;
  const field = (value: string | number) => String(value).padStart(8);
  // A record is broken after a comma, never inside a number.
  const wrap = (record: string, width: number): string[] => {
    const rows: string[] = [];
    let row = '';
    for (const part of record.split(/(?<=[,;])/)) {
      if (row.length + part.length > width) { rows.push(row); row = ''; }
      row += part;
    }
    return row ? [...rows, row] : rows;
  };
  const start = [line('A box of six flat faces, written entity by entity.', 'S', 1)];
  // Comma and semicolon as the separators, the names, 32-bit numbers, millimetres (unit 2), version 5.3 (11).
  const global = wrap(`1H,,1H;,3Hbox,8Hbox.iges,8HGruntkit,8HGruntkit,32,38,6,308,15,3Hbox,1.0,2,2HMM,1,0.01,15H20260115.000000,0.001,${Math.max(a, b, c)}.0,,,11,0,15H20260115.000000;`, 72)
    .map((row, index) => line(row, 'G', index + 1));
  const corners = [[0, 0, 0], [a, 0, 0], [a, b, 0], [0, b, 0], [0, 0, c], [a, 0, c], [a, b, c], [0, b, c]];
  // Each face by its corners at (u0 v0), (u1 v0), (u0 v1), (u1 v1), turned so that it faces out of the box.
  const faces = [[0, 3, 1, 2], [4, 5, 7, 6], [0, 1, 4, 5], [1, 2, 5, 6], [2, 3, 6, 7], [3, 0, 7, 4]];
  const directory: string[] = [];
  const parameters: string[] = [];
  faces.forEach((face, index) => {
    const entry = index * 2 + 1;
    // Degree 1 in both directions, not closed, polynomial, not periodic; two knots a side, weights of 1, the four corners, and the span 0 to 1 each way.
    const rows = wrap(`128,1,1,1,1,0,0,1,0,0,0.0,0.0,1.0,1.0,0.0,0.0,1.0,1.0,1.0,1.0,1.0,1.0,${face.flatMap((corner) => corners[corner]!).map((value) => `${value}.0`).join(',')},0.0,1.0,0.0,1.0;`, 64);
    const first = parameters.length + 1;
    for (const row of rows) parameters.push(`${row.padEnd(64)} ${String(entry).padStart(7)}P${String(parameters.length + 1).padStart(7)}`);
    directory.push(`${field(128)}${field(first)}${field(0).repeat(6)}00000000D${String(entry).padStart(7)}`);
    directory.push(`${field(128)}${field(0)}${field(0)}${field(rows.length)}${field(0)}${field('')}${field('')}${field('FACE')}${field(index + 1)}D${String(entry + 1).padStart(7)}`);
  });
  const count = (section: string, lines: string[]) => `${section}${String(lines.length).padStart(7)}`;
  const end = line(count('S', start) + count('G', global) + count('D', directory) + count('P', parameters), 'T', 1);
  return [...start, ...global, ...directory, ...parameters, end].join('\n') + '\n';
}
addFixture('iges-box', text('box.iges', 'model/iges', igesBox(20, 10, 5)));

// A 100 x 50 plate outline (four LINEs), two circles of radius 10 and the text PLATE, saved as an
// AutoCAD 2000 (AC1015) DWG by LibreDWG's dwgadd from those instructions.
const PLATE_DWG = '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';
addFixture('dwg-plate', async () => ({ name: 'plate.dwg', type: 'image/vnd.dwg', bytes: base64(PLATE_DWG) }));

export const cadModelExamples: Examples = {
  'fbx-to-glb': [
    {
      args: { inputs: [{ fixture: 'fbx-cube' }] },
      expect: {
        contains: ['cube.fbx (FBX) -> cube.glb', 'written by Assimp 5.2', '1 mesh, 12 triangles, 1 material, 0 textures, 0 animations', 'size: 2 x 2 x 2 units'],
        data: { name: 'cube.glb', format: 'FBX', meshes: 1, triangles: 12, size: [2, 2, 2] },
        files: { count: 1, type: 'model/gltf-binary', contains: ['"version":"2.0"', '"name":"Cube"'] },
      },
      source: 'six quads from -1 to 1 on each axis: 12 triangles, 2 units a side',
    },
    { title: 'an OBJ box', args: { inputs: [{ fixture: 'obj-cube' }] }, expect: { contains: ['box.obj (OBJ) -> box.glb'], data: { format: 'OBJ', triangles: 12, size: [2, 2, 2] }, files: { count: 1, type: 'model/gltf-binary' } } },
    { title: 'not a model', args: { inputs: [{ fixture: 'txt' }] }, expect: { error: 'Give a model file' } },
  ],
  'step-to-glb': [
    {
      args: { input: { fixture: 'step-box' } },
      expect: {
        contains: ['box.step (STEP) -> box.glb', '1 body (Block), 12 triangles at normal quality', 'size: 20 x 10 x 5 mm', 'closed surface; volume about 1,000 mm³'],
        data: { format: 'STEP', bodies: 1, parts: ['Block'], triangles: 12, size: [20, 10, 5], closed: true, volume: 1000 },
        files: { count: 1, type: 'model/gltf-binary', contains: ['"name":"Block"', '"scale":[0.001,0.001,0.001]'] },
      },
      source: 'a 20 x 10 x 5 mm box: six flat faces of two triangles each, 1,000 mm³',
    },
    {
      title: 'to STL for printing',
      args: { input: { fixture: 'step-box' }, to: 'stl' },
      expect: { contains: ['box.step (STEP) -> box.stl, 684 bytes'], data: { name: 'box.stl', volume: 1000 }, files: { count: 1, type: 'model/stl' } },
      source: 'binary STL: 84-byte header and 50 bytes for each of 12 triangles',
    },
    {
      title: 'an IGES file of six separate faces',
      args: { input: { fixture: 'iges-box' }, to: 'stl' },
      expect: { contains: ['box.iges (IGES) -> box.stl, 684 bytes', '6 bodies', 'size: 20 x 10 x 5 mm'], data: { format: 'IGES', triangles: 12, size: [20, 10, 5] }, files: { count: 1, type: 'model/stl' } },
      source: 'the same box written as IGES: six flat faces, each a surface of its own, of two triangles each',
    },
    { title: 'not a CAD file', args: { input: { fixture: 'txt' } }, expect: { error: 'is not a STEP file' } },
  ],
  'dwg-to-dxf': [
    {
      args: { input: { fixture: 'dwg-plate' }, svg: true },
      expect: {
        text: 'plate.dwg (DWG AC1015, AutoCAD 2000) -> plate.dxf, 13,478 bytes, by LibreDWG\n7 shapes on 1 layer; units: millimetres\nentities: LINE 4, CIRCLE 2, TEXT 1\nextent: 100 x 50 (X 0 to 100, Y 0 to 50)',
        data: { version: 'AC1015', shapes: 7, layers: ['0'], entities: { LINE: 4, CIRCLE: 2, TEXT: 1 } },
        files: { count: 2, contains: ['PLATE'] },
      },
      source: 'the plate drawn with four lines, two circles and one text; the circles of radius 10 at x 25 and 75 stay inside the outline',
    },
    { title: 'not a DWG', args: { input: { fixture: 'txt' } }, expect: { error: 'is not a DWG file' } },
  ],
};
