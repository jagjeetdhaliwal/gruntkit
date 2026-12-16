import type { AppMeta } from './types.ts';

export const epubReaderMeta: AppMeta = {
  id: 'epub-reader',
  name: 'EPUB Reader',
  description: 'Read a DRM-free EPUB in your browser: contents, next and previous, text size and light, sepia or dark pages. The book stays on your device.',
  category: 'files',
  keywords: ['epub reader', 'read epub', 'ebook reader', 'open epub', 'epub viewer', 'online ebook reader'],
  features: [
    "Contents list from the book's table of contents",
    'Next and previous section',
    'Smaller or larger text, 60% to 240%',
    'Light, sepia or dark pages',
    'Opens each book where you left off (last 30 books)',
    'Links between sections work; links out of the book are not opened',
    'Book scripts removed; pictures and styles come only from the book',
  ],
  keys: [{ on: ['ArrowRight', 'PageDown'], does: 'next section' }, { on: ['ArrowLeft', 'PageUp'], does: 'previous section' }],
  opens: ['.epub,application/epub+zip'],
};

export const comicReaderMeta: AppMeta = {
  id: 'comic-reader',
  name: 'Comic Reader (CBZ, CBR)',
  description: 'Read CBZ, CBR and CB7 comics page by page or as two-page spreads, with right-to-left order for manga and arrow-key page turns.',
  category: 'files',
  keywords: ['cbz reader', 'cbr reader', 'comic reader', 'manga reader', 'open cbz', 'open cbr', 'comic book viewer', 'cb7'],
  features: [
    'One page or two-page spreads, the cover on its own',
    'Right-to-left order for manga',
    'Tap the right or left half of a page to turn it',
    'Jump to any page from a list',
  ],
  keys: [{ on: ['ArrowRight', 'ArrowLeft'], does: 'next or previous page (swapped in manga order)' }, { on: [' '], does: 'next page' }],
  opens: ['.cbz,.cbr,.cb7,.zip,.rar,.7z,application/vnd.comicbook+zip,application/vnd.comicbook-rar'],
};

export const modelViewerMeta: AppMeta = {
  id: 'model-viewer-3d',
  name: '3D Model Viewer',
  description: 'Look at STL, OBJ, PLY and GLB models from any side: drag to turn, scroll to zoom, wireframe, with size, volume and a closed-surface check.',
  category: 'files',
  keywords: ['stl viewer', '3d viewer', 'obj viewer', 'glb viewer', 'ply viewer', 'view 3d model', 'gltf viewer'],
  features: [
    'Drag to turn, scroll or pinch to zoom',
    'Wireframe view',
    'Z-up or Y-up orientation',
    'Triangle count, size, volume and surface area',
    'Closed-surface check with the number of open edges',
    'Reads FBX, Collada and 3DS through Assimp',
    'Reset the view',
  ],
  keys: [
    { on: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'], does: 'turn the model' },
    { on: ['+', '='], does: 'zoom in' },
    { on: ['-', '_'], does: 'zoom out' },
  ],
  opens: ['.stl,.obj,.ply,.glb,.gltf,.fbx,.dae,.3ds'],
  saves: ['PNG'],
};

export const stepViewerMeta: AppMeta = {
  id: 'step-viewer',
  name: 'STEP and IGES Viewer',
  description: 'Open a STEP or IGES CAD model in your browser and turn it around in 3D, with its size, volume and a closed-surface check.',
  category: 'files',
  keywords: ['step viewer', 'stp viewer', 'iges viewer', 'open step file', 'view stp online', 'cad viewer', 'step file viewer'],
  features: [
    'STEP and IGES meshed by Open CASCADE',
    'Drag to turn, scroll or pinch to zoom',
    'Wireframe view',
    'Size, volume and surface area in millimetres',
    'Closed-surface check with the number of open edges',
  ],
  keys: [
    { on: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'], does: 'turn the model' },
    { on: ['+', '='], does: 'zoom in' },
    { on: ['-', '_'], does: 'zoom out' },
  ],
  opens: ['.step,.stp,.iges,.igs'],
  saves: ['PNG'],
};
