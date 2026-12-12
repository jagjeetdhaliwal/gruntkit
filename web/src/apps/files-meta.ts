import type { AppMeta } from './types.ts';

export const epubReaderMeta: AppMeta = {
  id: 'epub-reader',
  name: 'EPUB Reader',
  description: 'Read a DRM-free EPUB in your browser: contents, next and previous, text size and light, sepia or dark pages. The book stays on your device.',
  category: 'files',
  keywords: ['epub reader', 'read epub', 'ebook reader', 'open epub', 'epub viewer', 'online ebook reader'],
};

export const comicReaderMeta: AppMeta = {
  id: 'comic-reader',
  name: 'Comic Reader (CBZ, CBR)',
  description: 'Read CBZ, CBR and CB7 comics page by page or as two-page spreads, with right-to-left order for manga and arrow-key page turns.',
  category: 'files',
  keywords: ['cbz reader', 'cbr reader', 'comic reader', 'manga reader', 'open cbz', 'open cbr', 'comic book viewer', 'cb7'],
};

export const modelViewerMeta: AppMeta = {
  id: 'model-viewer-3d',
  name: '3D Model Viewer',
  description: 'Look at STL, OBJ, PLY and GLB models from any side: drag to turn, scroll to zoom, wireframe, with size, volume and a closed-surface check.',
  category: 'files',
  keywords: ['stl viewer', '3d viewer', 'obj viewer', 'glb viewer', 'ply viewer', 'view 3d model', 'gltf viewer'],
};

export const stepViewerMeta: AppMeta = {
  id: 'step-viewer',
  name: 'STEP and IGES Viewer',
  description: 'Open a STEP or IGES CAD model in your browser and turn it around in 3D, with its size, volume and a closed-surface check.',
  category: 'files',
  keywords: ['step viewer', 'stp viewer', 'iges viewer', 'open step file', 'view stp online', 'cad viewer', 'step file viewer'],
};
