import { defineTool, type Tool } from '../registry.ts';
import { dxfView } from '../engines/cad/dxf.ts';
import { gcodeView } from '../engines/cad/gcode.ts';
import { gltfConvert } from '../engines/cad/gltf.ts';
import { meshConvert, printCost } from '../engines/cad/mesh.ts';
import { cadConvert, dwgToDxf, modelToGlb } from '../engines/cad/models.ts';
import { svgToDxf, svgToStl } from '../engines/cad/svg-shapes.ts';

export const cadTools: Tool[] = [
  defineTool(meshConvert, { id: 'stl-to-obj', name: 'STL, OBJ and PLY Converter', category: 'files',
    description: 'Convert 3D models between STL (binary or ASCII), OBJ and PLY, with an optional scale, and see whether the surface is closed.',
    keywords: ['stl to obj', 'obj to stl', 'ply to stl', 'ascii stl', 'binary stl', '3d model converter', 'mesh'] }),
  defineTool(gltfConvert, { id: 'gltf-to-glb', name: 'glTF to GLB and Back', category: 'files',
    description: 'Pack a .gltf with its .bin and textures into a single .glb, or unpack a .glb into one self-contained .gltf file.',
    keywords: ['gltf to glb', 'glb to gltf', 'gltf', 'glb', 'pack textures', '3d web model'] }),
  defineTool(printCost, { id: 'stl-print-cost', name: '3D Print Cost and Volume', category: 'files',
    description: 'Work out a model\'s volume, surface area and size, then the filament or resin it needs, its weight and cost at your infill and price.',
    keywords: ['3d print cost', 'stl volume', 'filament weight', 'print price', 'grams of filament', 'resin volume'] }),
  defineTool(gcodeView, { id: 'gcode-viewer', name: 'G-code Viewer', category: 'files',
    description: 'Check a sliced 3D print: layers, size, filament used, temperatures and a time estimate, with a picture of any layer or the whole print.',
    keywords: ['gcode viewer', 'g-code', 'gcode preview', 'slicer', 'layer view', 'print time', 'filament used'] }),
  defineTool(dxfView, { id: 'dxf-viewer', name: 'DXF Viewer and DXF to SVG', category: 'files',
    description: 'Open a DXF drawing and save it as SVG: lines, polylines, arcs, circles, splines, text and blocks, with layers and extent listed.',
    keywords: ['dxf viewer', 'dxf to svg', 'cad', 'autocad', 'open dxf', 'laser cutting drawing'] }),
  defineTool(svgToDxf, { id: 'svg-to-dxf', name: 'SVG to DXF', category: 'files',
    description: 'Turn an SVG into a DXF in millimetres for laser cutters, vinyl cutters and CNC, with curves as fine straight segments.',
    keywords: ['svg to dxf', 'laser cutter', 'cnc', 'vinyl cutter', 'cad export', 'lightburn'] }),
  defineTool(svgToStl, { id: 'svg-to-stl', name: 'SVG to STL (Extrude)', category: 'files',
    description: 'Extrude the filled shapes of an SVG, such as a logo, into a solid STL for 3D printing; shapes inside shapes become holes.',
    keywords: ['svg to stl', 'extrude svg', 'logo to 3d', '3d print logo', 'cookie cutter', 'keyring'] }),
  defineTool(modelToGlb, { id: 'fbx-to-glb', name: 'FBX to GLB', category: 'files',
    description: 'Convert FBX, OBJ (with its .mtl and textures), Collada and 3DS models to one binary glTF (.glb) with Assimp, ready for the web, three.js and AR.',
    keywords: ['fbx to glb', 'fbx to gltf', 'obj to glb', 'dae to glb', '3ds to glb', 'collada', 'assimp', 'convert fbx'] }),
  defineTool(cadConvert, { id: 'step-to-glb', name: 'STEP to GLB or STL', category: 'files',
    description: 'Turn a STEP or IGES CAD model into a GLB (with part names and colours) or an STL for printing, meshed by Open CASCADE; reports bodies, size and volume.',
    keywords: ['step to stl', 'step to glb', 'stp to stl', 'iges to stl', 'igs to stl', 'cad to mesh', 'open cascade', 'step converter'] }),
  defineTool(dwgToDxf, { id: 'dwg-to-dxf', name: 'DWG to DXF', category: 'files',
    description: 'Convert an AutoCAD DWG drawing to DXF with LibreDWG, listing its layers, entities and extent, with an optional SVG picture.',
    keywords: ['dwg to dxf', 'open dwg', 'dwg converter', 'autocad dwg', 'libredwg', 'dwg viewer', 'dwg to svg'] }),
];
