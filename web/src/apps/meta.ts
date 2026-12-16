// Names and descriptions of the larger apps, kept apart from their code so the
// build can list them without loading it (see index.ts).
import type { AppMeta } from './types.ts';

export const photoEditorMeta: AppMeta = {
  id: 'photo-editor',
  name: 'Photo Editor',
  description: 'Crop, straighten, rotate, flip, resize and adjust a photo with a live preview, undo and before/after, then export it as PNG, JPEG, WebP or AVIF at full resolution.',
  category: 'images',
  keywords: ['photo editor', 'crop', 'rotate', 'straighten', 'brightness', 'contrast', 'saturation', 'exposure', 'vignette', 'sharpen', 'filter', 'resize'],
  features: [
    'Crop by dragging or by numbers, at a free ratio or one of 10 fixed ones',
    'Rotate, flip, and straighten by up to 45 degrees, cropping away the empty corners',
    'Resize up to 20,000 pixels wide, or to half size in one step',
    'Exposure, brightness, contrast, saturation, temperature, vignette, blur and sharpen',
    'Seven filters and seven named looks',
    'Up to 200 undo steps, and a before and after comparison',
    'Edits a preview up to 1600 pixels, then applies them to the full-size picture on export',
    'Export quality from 1 to 100 for lossy formats',
  ],
  keys: [
    { on: ['z'], does: 'with Ctrl or Cmd: undo; with Shift as well: redo' },
    { on: ['y'], does: 'with Ctrl or Cmd: redo' },
    { on: ['\\'], does: 'compare with the original' },
    { on: ['+', '='], does: 'zoom in' },
    { on: ['-'], does: 'zoom out' },
    { on: ['0'], does: 'fit the picture' },
    { on: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'], does: 'move the crop; with Shift 10 pixels, with Alt resize it' },
  ],
  opens: ['image/*'],
  saves: ['PNG', 'JPEG', 'WebP', 'AVIF'],
};

export const latexEditorMeta: AppMeta = {
  id: 'latex-editor',
  name: 'LaTeX Editor',
  description: 'Write LaTeX and see a live preview of a stated subset: structure, lists, tables, references and maths. Anything outside the subset is flagged, not guessed.',
  category: 'text',
  keywords: ['latex', 'tex', 'equation editor', 'math preview', 'mathml', 'overleaf', 'formula', 'typeset', 'document'],
  features: [
    'Live preview of a LaTeX subset, with maths drawn as MathML',
    'Numbered sections and equations, \\label and \\ref, footnotes, lists and tables',
    'Your own macros with \\newcommand',
    'Anything outside the subset is marked and listed, not typeset as if understood',
    'Problems listed by line, with a button that jumps to the line',
    'Insert one of 25 snippets at the cursor',
    "Print or save the preview as PDF through the browser's print dialog",
  ],
  opens: ['.tex,.ltx,.txt,text/plain,text/x-tex,application/x-tex'],
  saves: ['TEX'],
};

export const pdfOrganizerMeta: AppMeta = {
  id: 'pdf-organizer',
  name: 'PDF Page Organiser',
  description: 'Open one or more PDFs and rearrange their pages as thumbnails: reorder by dragging or with the keyboard, turn, duplicate, delete, insert pages from other PDFs, then save a new PDF.',
  category: 'pdf',
  keywords: ['reorder pdf pages', 'rearrange', 'sort pages', 'rotate page', 'delete page', 'merge pdf', 'combine pdf', 'thumbnails', 'drag and drop', 'duplicate page'],
  features: [
    'Open several PDFs at once and see every page as a thumbnail',
    'Reorder by dragging a page or a whole selection',
    'Move selected pages earlier, later, to the start or to the end',
    'Turn pages left or right a quarter turn at a time',
    'Duplicate or delete pages',
    'Insert pages from other PDFs after the last selected page',
    'Undo and redo, up to 200 steps',
    'Pages are copied, not redrawn, so text stays selectable',
  ],
  keys: [
    { on: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'], does: 'move between pages; with Alt, move the selected pages' },
    { on: ['Home', 'End'], does: 'first or last page' },
    { on: [' ', 'Enter'], does: 'select or unselect the page' },
    { on: ['r'], does: 'turn right (with Shift: left)' },
    { on: ['d'], does: 'duplicate' },
    { on: ['Delete', 'Backspace'], does: 'delete' },
    { on: ['Escape'], does: 'clear the selection' },
    { on: ['z'], does: 'with Ctrl or Cmd: undo (with Shift: redo)' },
    { on: ['y'], does: 'with Ctrl or Cmd: redo' },
    { on: ['a'], does: 'with Ctrl or Cmd: select all' },
  ],
  opens: ['.pdf,application/pdf'],
  saves: ['PDF'],
};

const EDIT_KEYWORDS = ['edit pdf', 'add text to pdf', 'sign pdf', 'signature', 'fill in pdf', 'draw on pdf', 'highlight pdf', 'whiteout', 'cover text', 'arrow', 'shapes', 'stamp image'];

export const pdfEditorMeta: AppMeta = {
  id: 'pdf-editor',
  name: 'PDF Editor',
  description: 'Open a PDF and add to its pages: typed text, freehand drawing, highlights, lines, arrows, rectangles, ellipses, pictures such as a signature, and whiteout boxes. Saves a new PDF with the additions as real text and vector content. It does not change the PDF’s existing text.',
  category: 'pdf',
  keywords: EDIT_KEYWORDS,
  features: [
    'Typed text in Helvetica, Helvetica bold, Times or Courier, 4 to 400 pt',
    'Freehand drawing with a mouse, pen or finger',
    'Highlights, lines, arrows, rectangles and ellipses, filled or outlined',
    'Add a PNG or JPEG picture such as a signature, turned upright if the camera stored it sideways',
    'Whiteout boxes to cover part of a page',
    'Move and resize by dragging, or type the position and size in points',
    'Undo and redo, up to 100 steps',
    'Additions are written into the page as real text and vector shapes, not comments',
  ],
  keys: [
    { on: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'], does: 'move the focused object 1 pt (with Shift 10 pt); with Alt: resize it' },
    { on: ['Delete', 'Backspace'], does: 'delete the focused object' },
    { on: ['Enter'], does: "edit the focused text, or place the chosen tool's object in the middle of the page" },
    { on: ['Escape'], does: 'cancel a drag, or let go of the object' },
    { on: ['PageDown', 'PageUp'], does: 'next or previous page' },
    { on: ['z'], does: 'with Ctrl or Cmd: undo (with Shift: redo)' },
    { on: ['y'], does: 'with Ctrl or Cmd: redo' },
  ],
  opens: ['.pdf,application/pdf', '.png,.jpg,.jpeg,image/png,image/jpeg'],
  saves: ['PDF'],
};

export const pdfAnnotateMeta: AppMeta = {
  id: 'pdf-annotate',
  name: 'PDF Annotator',
  description: 'Mark up a PDF: highlight passages, draw freehand, add arrows, boxes and typed notes on any page, then save a new PDF with the marks drawn into the pages. Starts with the highlighter; the tools are those of the PDF editor.',
  category: 'pdf',
  keywords: ['annotate pdf', 'mark up', 'markup', 'highlight pdf', 'comment on pdf', 'draw on pdf', 'pen', 'notes on pdf', 'review pdf'],
  features: [
    'Starts with the highlighter ready',
    'Freehand drawing, arrows, lines, rectangles and ellipses',
    'Typed notes in four standard fonts',
    'Add a PNG or JPEG picture such as a signature',
    'Move and resize marks by dragging or by typing points',
    'Undo and redo, up to 100 steps',
    'Marks are written into the page, so they print and show in every reader',
  ],
  keys: [
    { on: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'], does: 'move the focused object 1 pt (with Shift 10 pt); with Alt: resize it' },
    { on: ['Delete', 'Backspace'], does: 'delete the focused object' },
    { on: ['Enter'], does: "edit the focused text, or place the chosen tool's object in the middle of the page" },
    { on: ['Escape'], does: 'cancel a drag, or let go of the object' },
    { on: ['PageDown', 'PageUp'], does: 'next or previous page' },
    { on: ['z'], does: 'with Ctrl or Cmd: undo (with Shift: redo)' },
    { on: ['y'], does: 'with Ctrl or Cmd: redo' },
  ],
  opens: ['.pdf,application/pdf', '.png,.jpg,.jpeg,image/png,image/jpeg'],
  saves: ['PDF'],
};

export const pdfStudioMeta: AppMeta = {
  id: 'pdf-studio',
  name: 'PDF Studio',
  description: 'One page for both jobs on a PDF: arrange its pages (reorder, turn, duplicate, delete, insert from other PDFs) and add to them (text, drawing, highlights, shapes, pictures, whiteout), passing the result from one step to the other before saving.',
  category: 'pdf',
  keywords: ['pdf workspace', 'pdf toolkit', 'organise and edit pdf', 'reorder pages', 'annotate', 'sign pdf', 'merge pdf', ...EDIT_KEYWORDS.slice(0, 2)],
  features: [
    'Two steps on one page: arrange pages, then add to them',
    'Arrange: reorder, turn, duplicate, delete and insert pages from other PDFs',
    'Add: text, drawing, highlights, shapes, pictures and whiteout',
    'Carry the result of one step into the other with one button',
    'Save from whichever step you finish in',
  ],
  keys: [
    { on: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'], does: 'move between pages, or move the focused object' },
    { on: ['Delete', 'Backspace'], does: 'delete the selected pages, or the focused object' },
    { on: ['z'], does: 'with Ctrl or Cmd: undo (with Shift: redo)' },
    { on: ['y'], does: 'with Ctrl or Cmd: redo' },
  ],
  opens: ['.pdf,application/pdf', '.png,.jpg,.jpeg,image/png,image/jpeg'],
  saves: ['PDF'],
};

export const graphingCalculatorMeta: AppMeta = {
  id: 'graphing-calculator',
  name: 'Graphing Calculator',
  description: 'Plot one or more functions y = f(x) on a grid you can drag and zoom, read their values at any x, and save the graph as a PNG.',
  category: 'utilities',
  keywords: ['graph', 'plot', 'function', 'grapher', 'y = mx + b', 'parabola', 'sine wave', 'desmos'],
  features: [
    'Plot up to 6 functions of x at once, each in its own colour',
    'Write 2x, x^2, sqrt(x), sin(x), ln(x), abs(x), with pi and e as constants',
    'Drag to pan, and scroll to zoom about the pointer',
    'Read coordinates under the pointer',
    'Values of every function at an x you type',
    'Radians or degrees',
    'The graph is kept in the page address, so a link shows the same functions',
    'Breaks the curve at asymptotes instead of joining across them',
  ],
  keys: [
    { on: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'], does: 'pan the graph' },
    { on: ['+', '='], does: 'zoom in' },
    { on: ['-'], does: 'zoom out' },
  ],
  saves: ['PNG'],
};

export const whiteboardMeta: AppMeta = {
  id: 'whiteboard',
  name: 'Whiteboard',
  description: 'Sketch ideas on a blank board with a pen, lines, arrows, boxes, ellipses and text; erase, undo and redo, then save it as PNG or SVG. The drawing stays in your browser.',
  category: 'images',
  keywords: ['whiteboard', 'online whiteboard', 'drawing board', 'sketch', 'draw', 'diagram', 'doodle', 'paint', 'blackboard', 'svg'],
  features: [
    'Pen, line, arrow, box, ellipse and text tools on a 1600 × 1000 board',
    'Eraser that removes any whole mark it touches',
    'Seven colour swatches and a picker for any colour',
    'Fine, medium, thick and marker sizes',
    'Up to 200 undo steps, with redo',
    'Save with a white or transparent background',
  ],
  keys: [
    { on: ['z'], does: 'with Ctrl or Cmd: undo; with Shift as well: redo' },
    { on: ['y'], does: 'with Ctrl or Cmd: redo' },
  ],
  saves: ['PNG', 'SVG'],
};

export const gpxViewerMeta: AppMeta = {
  id: 'gpx-viewer',
  name: 'GPX Viewer',
  description: 'See a GPX, KML or GeoJSON track on a world map, with its distance, climb, elevation profile and bounds. The file stays on your device.',
  category: 'data',
  keywords: ['gpx viewer', 'view gpx', 'open gpx file', 'gpx map', 'kml viewer', 'geojson viewer', 'track viewer', 'elevation profile', 'route map'],
  features: [
    'Track drawn on a world map with zoom and pan',
    'Distance, climb and descent, elevation range',
    'Elevation profile',
    'Moving time and start and end times when the file has them',
    'Bounds, and waypoints listed by name (up to 50)',
    'Kilometres and metres or miles and feet',
    'Click a waypoint to see its name',
  ],
  opens: ['.gpx,.kml,.kmz,.geojson,.json'],
  online: 'The world map behind the track is fetched as you move around it, so it needs a connection; without one the track is drawn on a plain background.',
};

export const diagramEditorMeta: AppMeta = {
  id: 'diagram-editor',
  name: 'Diagram Editor',
  description: 'Type a diagram in Mermaid syntax and watch it drawn beside the text: flowcharts, sequence, class, state and ER diagrams, Gantt charts and more. Save it as SVG or PNG.',
  category: 'images',
  keywords: ['mermaid', 'mermaid editor', 'diagram as code', 'flowchart', 'sequence diagram', 'gantt chart', 'er diagram', 'uml', 'org chart', 'text to diagram'],
  features: [
    'Live drawing of Mermaid text as you type',
    '10 templates: flowchart, sequence, class, state, ER, Gantt, org chart, mind map, pie and timeline',
    'Default, neutral, forest or dark colours',
    'Keeps the last good drawing while you fix an error',
    'Bring back your own diagram after picking a template',
    'Click actions and HTML in labels switched off',
  ],
  saves: ['SVG', 'PNG'],
};

export const pythonPlaygroundMeta: AppMeta = {
  id: 'python-playground',
  name: 'Python Playground',
  description: 'Run Python 3 in your browser with Pyodide, its standard library included, and read the output. A Stop button ends a run that takes too long; nothing is sent anywhere.',
  category: 'developer',
  keywords: ['python online', 'run python', 'python interpreter', 'python repl', 'pyodide', 'python sandbox', 'try python', 'python 3'],
  features: [
    'Python 3 with the standard library, in a worker so the page never freezes',
    'Stop ends a run at once',
    'Shows the value of the last line',
    'Tracebacks point at lines of your code',
    'Download progress the first time',
    'Output kept to the last 2000 lines',
  ],
  keys: [
    { on: ['Enter'], does: 'with Ctrl or Cmd: run' },
    { on: ['Tab'], does: 'indent four spaces' },
    { on: ['Escape'], does: 'let the next Tab leave the editor' },
  ],
  saves: ['PY'],
};

export const csvSqlQueryMeta: AppMeta = {
  id: 'csv-sql-query',
  name: 'Query CSV with SQL',
  description: 'Load CSV files as tables and query them with SQL (joins, GROUP BY, window functions) in DuckDB, running in your browser. Download any result as CSV.',
  category: 'data',
  keywords: ['sql on csv', 'query csv', 'duckdb', 'csv sql', 'sql editor', 'join csv files', 'group by', 'csv database'],
  features: [
    'Each CSV or TSV becomes a table named after its file',
    'Add several files at once',
    'SQL in the DuckDB dialect',
    'Column names and types listed for each table',
    'A sample cities table to try queries on',
    'First 500 rows shown; the CSV download has them all',
  ],
  keys: [{ on: ['Enter'], does: 'with Ctrl or Cmd: run the query' }],
  opens: ['.csv,.tsv,.txt,text/csv'],
  saves: ['CSV'],
};

export const parquetViewerMeta: AppMeta = {
  id: 'parquet-viewer',
  name: 'Parquet Viewer',
  description: 'Open an Apache Parquet file to see its columns, types and rows page by page, and save it as CSV. Read by DuckDB in your browser; the file stays on your device.',
  category: 'data',
  keywords: ['parquet viewer', 'open parquet', 'parquet to csv', 'view parquet file', 'parquet reader', 'duckdb', 'columnar', 'arrow'],
  features: [
    'File size, row count and column count',
    'Column names and types',
    'Rows page by page, 50, 100 or 500 at a time',
    'Rows numbered across pages',
  ],
  opens: ['.parquet,.parq,application/vnd.apache.parquet'],
  saves: ['CSV'],
};
