import { defineTool, type Tool } from '../registry.ts';
import { dxfView } from '../engines/cad/dxf.ts';
import { gcodeView } from '../engines/cad/gcode.ts';
import { gltfConvert } from '../engines/cad/gltf.ts';
import { meshConvert, printCost } from '../engines/cad/mesh.ts';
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
];
