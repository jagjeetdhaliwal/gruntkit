// Names and descriptions of the larger apps, kept apart from their code so the
// site can list them without loading it (see lazy.ts).
import type { AppMeta } from './types.ts';

export const photoEditorMeta: AppMeta = {
  id: 'photo-editor',
  name: 'Photo Editor',
  description: 'Crop, straighten, rotate, flip, resize and adjust a photo with a live preview, undo and before/after, then export it as PNG, JPEG, WebP or AVIF at full resolution.',
  category: 'images',
  keywords: ['photo editor', 'crop', 'rotate', 'straighten', 'brightness', 'contrast', 'saturation', 'exposure', 'vignette', 'sharpen', 'filter', 'resize'],
};

export const latexEditorMeta: AppMeta = {
  id: 'latex-editor',
  name: 'LaTeX Editor',
  description: 'Write LaTeX and see a live preview of a stated subset: structure, lists, tables, references and maths. Anything outside the subset is flagged, not guessed.',
  category: 'text',
  keywords: ['latex', 'tex', 'equation editor', 'math preview', 'mathml', 'overleaf', 'formula', 'typeset', 'document'],
};

export const pdfOrganizerMeta: AppMeta = {
  id: 'pdf-organizer',
  name: 'PDF Page Organiser',
  description: 'Open one or more PDFs and rearrange their pages as thumbnails: reorder by dragging or with the keyboard, turn, duplicate, delete, insert pages from other PDFs, then save a new PDF.',
  category: 'pdf',
  keywords: ['reorder pdf pages', 'rearrange', 'sort pages', 'rotate page', 'delete page', 'merge pdf', 'combine pdf', 'thumbnails', 'drag and drop', 'duplicate page'],
};

const EDIT_KEYWORDS = ['edit pdf', 'add text to pdf', 'sign pdf', 'signature', 'fill in pdf', 'draw on pdf', 'highlight pdf', 'whiteout', 'cover text', 'arrow', 'shapes', 'stamp image'];

export const pdfEditorMeta: AppMeta = {
  id: 'pdf-editor',
  name: 'PDF Editor',
  description: 'Open a PDF and add to its pages: typed text, freehand drawing, highlights, lines, arrows, rectangles, ellipses, pictures such as a signature, and whiteout boxes. Saves a new PDF with the additions as real text and vector content. It does not change the PDF’s existing text.',
  category: 'pdf',
  keywords: EDIT_KEYWORDS,
};

export const pdfAnnotateMeta: AppMeta = {
  id: 'pdf-annotate',
  name: 'PDF Annotator',
  description: 'Mark up a PDF: highlight passages, draw freehand, add arrows, boxes and typed notes on any page, then save a new PDF with the marks drawn into the pages. Starts with the highlighter; the tools are those of the PDF editor.',
  category: 'pdf',
  keywords: ['annotate pdf', 'mark up', 'markup', 'highlight pdf', 'comment on pdf', 'draw on pdf', 'pen', 'notes on pdf', 'review pdf'],
};

export const pdfStudioMeta: AppMeta = {
  id: 'pdf-studio',
  name: 'PDF Studio',
  description: 'One page for both jobs on a PDF: arrange its pages (reorder, turn, duplicate, delete, insert from other PDFs) and add to them (text, drawing, highlights, shapes, pictures, whiteout), passing the result from one step to the other before saving.',
  category: 'pdf',
  keywords: ['pdf workspace', 'pdf toolkit', 'organise and edit pdf', 'reorder pages', 'annotate', 'sign pdf', 'merge pdf', ...EDIT_KEYWORDS.slice(0, 2)],
};

export const graphingCalculatorMeta: AppMeta = {
  id: 'graphing-calculator',
  name: 'Graphing Calculator',
  description: 'Plot one or more functions y = f(x) on a grid you can drag and zoom, read their values at any x, and save the graph as a PNG.',
  category: 'utilities',
  keywords: ['graph', 'plot', 'function', 'grapher', 'y = mx + b', 'parabola', 'sine wave', 'desmos'],
};

export const whiteboardMeta: AppMeta = {
  id: 'whiteboard',
  name: 'Whiteboard',
  description: 'Sketch ideas on a blank board with a pen, lines, arrows, boxes, ellipses and text; erase, undo and redo, then save it as PNG or SVG. The drawing stays in your browser.',
  category: 'images',
  keywords: ['whiteboard', 'online whiteboard', 'drawing board', 'sketch', 'draw', 'diagram', 'doodle', 'paint', 'blackboard', 'svg'],
};

export const gpxViewerMeta: AppMeta = {
  id: 'gpx-viewer',
  name: 'GPX Viewer',
  description: 'See a GPX, KML or GeoJSON track on a world map, with its distance, climb, elevation profile and bounds. The file stays on your device.',
  category: 'data',
  keywords: ['gpx viewer', 'view gpx', 'open gpx file', 'gpx map', 'kml viewer', 'geojson viewer', 'track viewer', 'elevation profile', 'route map'],
};

export const diagramEditorMeta: AppMeta = {
  id: 'diagram-editor',
  name: 'Diagram Editor',
  description: 'Type a diagram in Mermaid syntax and watch it drawn beside the text: flowcharts, sequence, class, state and ER diagrams, Gantt charts and more. Save it as SVG or PNG.',
  category: 'utilities',
  keywords: ['mermaid', 'mermaid editor', 'diagram as code', 'flowchart', 'sequence diagram', 'gantt chart', 'er diagram', 'uml', 'org chart', 'text to diagram'],
};

export const pythonPlaygroundMeta: AppMeta = {
  id: 'python-playground',
  name: 'Python Playground',
  description: 'Run Python 3 in your browser with Pyodide, its standard library included, and read the output. A Stop button ends a run that takes too long; nothing is sent anywhere.',
  category: 'developer',
  keywords: ['python online', 'run python', 'python interpreter', 'python repl', 'pyodide', 'python sandbox', 'try python', 'python 3'],
};

export const csvSqlQueryMeta: AppMeta = {
  id: 'csv-sql-query',
  name: 'Query CSV with SQL',
  description: 'Load CSV files as tables and query them with SQL (joins, GROUP BY, window functions) in DuckDB, running in your browser. Download any result as CSV.',
  category: 'data',
  keywords: ['sql on csv', 'query csv', 'duckdb', 'csv sql', 'sql editor', 'join csv files', 'group by', 'csv database'],
};

export const parquetViewerMeta: AppMeta = {
  id: 'parquet-viewer',
  name: 'Parquet Viewer',
  description: 'Open an Apache Parquet file to see its columns, types and rows page by page, and save it as CSV. Read by DuckDB in your browser; the file stays on your device.',
  category: 'data',
  keywords: ['parquet viewer', 'open parquet', 'parquet to csv', 'view parquet file', 'parquet reader', 'duckdb', 'columnar', 'arrow'],
};
