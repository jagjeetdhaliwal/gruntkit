import { pdfOrganizerMeta } from './meta.ts';
// PDF page organiser: thumbnails drawn with pdf.js, the new file written with pdf-lib.
// Pages are copied between documents, never redrawn, so text stays text.
// Both libraries are loaded only when a file is opened.
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import type { PDFDocument } from 'pdf-lib';
import type { WebApp } from './types.ts';
import { Scope, button, field, h, note, saveBlob, setStatus, statusLine } from './dom.ts';
import './pdf-edit.css';

type PdfJs = typeof import('pdfjs-dist');
export type PdfLib = typeof import('pdf-lib');

let reader: Promise<PdfJs> | undefined;
let writer: Promise<PdfLib> | undefined;

/** pdf.js with its worker, fetched on first use. */
export function loadPdfJs(): Promise<PdfJs> {
  reader ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([lib, worker]) => {
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    return lib;
  });
  reader.catch(() => { reader = undefined; });
  return reader;
}

/** pdf-lib, fetched on first use. */
export function loadPdfLib(): Promise<PdfLib> {
  writer ??= import('pdf-lib');
  writer.catch(() => { writer = undefined; });
  return writer;
}

/** A canvas larger than this is scaled down rather than risking a blank page. */
export const MAX_CANVAS_PIXELS = 32_000_000;

/** An error whose message is already written for the person using the page. */
export class PdfOpenError extends Error {}

export interface OpenedPdf {
  name: string;
  bytes: Uint8Array;
  /** The pdf.js document, for drawing. The caller must destroy it. */
  view: PDFDocumentProxy;
  /** The pdf-lib document, for copying pages out of. */
  parsed: PDFDocument;
}

/** Open a file with both libraries, so nothing is offered that cannot be saved later. */
export async function openPdf(file: File): Promise<OpenedPdf> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const [js, lib] = await Promise.all([loadPdfJs(), loadPdfLib()]);
  let view: PDFDocumentProxy;
  try {
    // pdf.js hands its buffer to the worker, so it gets a copy.
    view = await js.getDocument({ data: bytes.slice() }).promise;
  } catch (error) {
    const name = (error as Error)?.name;
    if (name === 'PasswordException') throw new PdfOpenError(`${file.name} is locked with a password. Unlock it first, then open the unlocked copy.`);
    if (name === 'InvalidPDFException') throw new PdfOpenError(`${file.name} is not a PDF, or it is damaged.`);
    throw new PdfOpenError(`Could not open ${file.name}: ${(error as Error)?.message ?? String(error)}`);
  }
  try {
    const parsed = await lib.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    if (parsed.isEncrypted) throw new PdfOpenError(`${file.name} is encrypted, so its pages cannot be rewritten here. Remove the protection first, then open the unlocked copy.`);
    if (parsed.getPageCount() !== view.numPages) throw new PdfOpenError(`${file.name} has a damaged page list (it reads as ${view.numPages} pages one way and ${parsed.getPageCount()} another), so it cannot be saved safely.`);
    return { name: file.name, bytes, view, parsed };
  } catch (error) {
    void view.loadingTask.destroy();
    if (error instanceof PdfOpenError) throw error;
    throw new PdfOpenError(`${file.name} can be shown but not rewritten: ${(error as Error)?.message ?? String(error)}`);
  }
}

export const baseName = (name: string | undefined): string => (name ?? 'document').replace(/\.pdf$/i, '');
/** Name to save under: drops an -organised or -edited added by an earlier save, so round trips do not stack suffixes. */
export const outputStem = (name: string | undefined): string => baseName(name).replace(/(?:-(?:organised|edited))+$/i, '') || 'document';
export const isPdfFile = (file: File): boolean => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

/** A labelled file input that reports every chosen file and can be chosen from again. */
export function filesInput(label: string, accept: string, multiple: boolean, onFiles: (files: File[]) => void, hint?: string): { el: HTMLDivElement; input: HTMLInputElement } {
  const input = h('input', { type: 'file', accept, multiple });
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])];
    // Cleared so choosing the same file again still reports a change.
    input.value = '';
    if (files.length) onFiles(files);
  });
  return { el: field(label, input, hint), input };
}

/** Another app that can take the finished PDF (used when two apps share a page). */
export interface HandOff { label: string; take(file: File): void }
export interface Mounted { dispose(): void; open(files: File[]): Promise<void> }

interface Source { name: string; view: PDFDocumentProxy; parsed: PDFDocument }
/** One page of the result: which page of which file, and how far it has been turned here. */
interface Leaf { key: number; source: number; index: number; turn: number }
interface Tile { el: HTMLLIElement; canvas: HTMLCanvasElement; caption: HTMLSpanElement; number: HTMLSpanElement; leaf: Leaf; visible: boolean; painted: number | undefined; task: RenderTask | undefined; job: number }

const THUMB = 150;
const MAX_UNDO = 200;

export function mountOrganizer(root: HTMLElement, options: { handOff?: HandOff } = {}): Mounted {
  const scope = new Scope();
  const sources: Source[] = [];
  let pages: Leaf[] = [];
  let past: Leaf[][] = [];
  let future: Leaf[][] = [];
  const selected = new Set<number>();
  let nextKey = 1;
  let anchor: number | undefined;
  let current: number | undefined; // the key of the tile in the tab order
  let firstName: string | undefined;
  let busy = false;

  const status = statusLine('Choose one or more PDFs, or drop them here.');
  const grid = h('ul', { className: 'po-grid', hidden: true, attrs: { role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': 'Pages, in the order they will be saved' } });
  const tiles = new Map<number, Tile>();
  root.classList.add('pe-root');
  scope.add(() => root.classList.remove('pe-root'));

  // ----- thumbnails, drawn only while a tile is near the screen -----
  let running = 0;
  const waiting: (() => void)[] = [];
  const takeSlot = async () => {
    if (running >= 2) await new Promise<void>((resolve) => waiting.push(resolve));
    running++;
  };
  const freeSlot = () => {
    running--;
    waiting.shift()?.();
  };
  const blank = (tile: Tile) => {
    tile.job++;
    tile.task?.cancel();
    tile.task = undefined;
    tile.painted = undefined;
    tile.canvas.width = tile.canvas.height = 0;
  };
  const paint = async (tile: Tile) => {
    const turn = tile.leaf.turn;
    if (!tile.visible || tile.painted === turn) return;
    const job = ++tile.job;
    tile.task?.cancel();
    await takeSlot();
    try {
      const source = sources[tile.leaf.source];
      if (scope.done || job !== tile.job || !tile.visible || !source) return;
      const page = await source.view.getPage(tile.leaf.index + 1);
      if (scope.done || job !== tile.job) return;
      const rotation = (((page.rotate + turn) % 360) + 360) % 360;
      const natural = page.getViewport({ scale: 1, rotation });
      const scale = (THUMB / Math.max(natural.width, natural.height)) * Math.min(2, devicePixelRatio || 1);
      const viewport = page.getViewport({ scale, rotation });
      // Drawn off screen and swapped in whole, so a turn never shows a half-drawn page.
      const buffer = h('canvas', { width: Math.max(1, Math.round(viewport.width)), height: Math.max(1, Math.round(viewport.height)) });
      const task = page.render({ canvas: buffer, viewport });
      tile.task = task;
      try {
        await task.promise;
      } finally {
        if (tile.task === task) tile.task = undefined;
      }
      if (scope.done || job !== tile.job) return;
      tile.canvas.width = buffer.width;
      tile.canvas.height = buffer.height;
      tile.canvas.getContext('2d')?.drawImage(buffer, 0, 0);
      tile.painted = turn;
    } catch (error) {
      if ((error as Error)?.name !== 'RenderingCancelledException' && !scope.done) tile.el.dataset.failed = 'true';
    } finally {
      freeSlot();
    }
  };
  const watcher = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const tile = tiles.get(Number((entry.target as HTMLElement).dataset.key));
      if (!tile) continue;
      tile.visible = entry.isIntersecting;
      if (tile.visible) void paint(tile);
      else blank(tile); // gives the memory back for long documents
    }
  }, { rootMargin: '500px' });
  scope.add(() => {
    watcher.disconnect();
    for (const tile of tiles.values()) blank(tile);
    tiles.clear();
    for (const source of sources.splice(0)) void source.view.loadingTask.destroy();
  });

  // ----- drawing the grid from the state -----
  const describe = (leaf: Leaf, position: number): string => {
    const source = sources[leaf.source];
    const turned = leaf.turn ? `, turned ${leaf.turn}°` : '';
    return `Position ${position} of ${pages.length}: page ${leaf.index + 1} of ${source?.name ?? 'file'}${turned}`;
  };
  const makeTile = (leaf: Leaf): Tile => {
    const canvas = h('canvas', { attrs: { 'aria-hidden': 'true' } });
    canvas.width = canvas.height = 0;
    const number = h('span', { className: 'po-num' });
    const caption = h('span', { className: 'po-src' });
    const el = h('li', { className: 'po-tile', tabIndex: -1, draggable: true, attrs: { role: 'option', 'data-key': String(leaf.key) } },
      h('div', { className: 'po-thumb' }, canvas), number, caption);
    const tile: Tile = { el, canvas, caption, number, leaf, visible: false, painted: undefined, task: undefined, job: 0 };
    watcher.observe(el);
    return tile;
  };
  const sync = (focusKey?: number) => {
    const hadFocus = grid.contains(document.activeElement);
    const keep = new Set(pages.map((leaf) => leaf.key));
    for (const [key, tile] of tiles) {
      if (keep.has(key)) continue;
      watcher.unobserve(tile.el);
      blank(tile);
      tiles.delete(key);
    }
    for (const key of [...selected]) if (!keep.has(key)) selected.delete(key);
    if (current === undefined || !keep.has(current)) current = pages[0]?.key;
    if (focusKey !== undefined && keep.has(focusKey)) current = focusKey;
    const ordered: HTMLLIElement[] = [];
    pages.forEach((leaf, i) => {
      let tile = tiles.get(leaf.key);
      if (!tile) {
        tile = makeTile(leaf);
        tiles.set(leaf.key, tile);
      }
      tile.leaf = leaf;
      tile.el.setAttribute('aria-selected', String(selected.has(leaf.key)));
      tile.el.setAttribute('aria-label', describe(leaf, i + 1));
      tile.el.tabIndex = leaf.key === current ? 0 : -1;
      tile.number.textContent = String(i + 1);
      const source = sources[leaf.source];
      tile.caption.textContent = `${sources.length > 1 ? `${source?.name ?? ''} ` : ''}p${leaf.index + 1}${leaf.turn ? ` ↻${leaf.turn}°` : ''}`;
      if (tile.visible && tile.painted !== leaf.turn) void paint(tile);
      ordered.push(tile.el);
    });
    // Only touch the DOM when the order changed: moving a node drops its focus.
    const now = [...grid.children];
    if (now.length !== ordered.length || now.some((el, i) => el !== ordered[i])) grid.replaceChildren(...ordered);
    if (hadFocus || focusKey !== undefined) tiles.get(current ?? -1)?.el.focus({ preventScroll: focusKey === undefined });
    const any = pages.length > 0;
    grid.hidden = !any;
    tools.hidden = saveRow.hidden = hint.hidden = !sources.length;
    undoButton.disabled = !past.length;
    redoButton.disabled = !future.length;
    saveButton.disabled = !any;
    if (sendButton) sendButton.disabled = !any;
    counter.textContent = any ? `${pages.length} page${pages.length === 1 ? '' : 's'}, ${selected.size} selected` : 'No pages left';
  };
  const say = (text: string, state: 'ok' | 'error' | '' = '') => setStatus(status, text, state);

  // ----- edits, each one step in the undo list -----
  const commit = (next: Leaf[], message: string, focusKey?: number) => {
    past.push(pages);
    if (past.length > MAX_UNDO) past.shift();
    future = [];
    pages = next;
    sync(focusKey);
    say(message);
  };
  const undo = () => {
    const previous = past.pop();
    if (!previous) return say('Nothing to undo.');
    future.push(pages);
    pages = previous;
    sync();
    say('Undone.');
  };
  const redo = () => {
    const next = future.pop();
    if (!next) return say('Nothing to redo.');
    past.push(pages);
    pages = next;
    sync();
    say('Redone.');
  };
  /** The pages an action applies to: the selection, or else the tile that has focus. */
  const targets = (): Set<number> => {
    if (selected.size) return new Set(selected);
    const focused = (document.activeElement as HTMLElement | null)?.closest?.('.po-tile') as HTMLElement | null;
    if (focused && grid.contains(focused)) return new Set([Number(focused.dataset.key)]);
    say('Select one or more pages first.', 'error');
    return new Set();
  };
  const count = (n: number) => `${n} page${n === 1 ? '' : 's'}`;
  const rotate = (by: number) => {
    const keys = targets();
    if (!keys.size) return;
    commit(pages.map((leaf) => (keys.has(leaf.key) ? { ...leaf, turn: (leaf.turn + by + 360) % 360 } : leaf)), `Turned ${count(keys.size)} ${by > 0 ? 'right' : 'left'}.`);
  };
  const duplicate = () => {
    const keys = targets();
    if (!keys.size) return;
    const next: Leaf[] = [];
    for (const leaf of pages) {
      next.push(leaf);
      if (keys.has(leaf.key)) next.push({ ...leaf, key: nextKey++ });
    }
    commit(next, `Duplicated ${count(keys.size)}. Each copy sits after its original.`);
  };
  const remove = () => {
    const keys = targets();
    if (!keys.size) return;
    const firstGone = pages.findIndex((leaf) => keys.has(leaf.key));
    const next = pages.filter((leaf) => !keys.has(leaf.key));
    const focus = next[Math.min(firstGone, next.length - 1)]?.key;
    const hadFocus = grid.contains(document.activeElement);
    commit(next, `Deleted ${count(keys.size)}.${next.length ? '' : ' Nothing is left to save; undo to bring pages back.'}`, hadFocus ? focus : undefined);
    if (!next.length && hadFocus) undoButton.focus();
  };
  const step = (direction: -1 | 1) => {
    const keys = targets();
    if (!keys.size) return;
    const next = [...pages];
    const order = direction < 0 ? next.map((_, i) => i) : next.map((_, i) => next.length - 1 - i);
    let moved = 0;
    for (const i of order) {
      const here = next[i];
      const there = next[i + direction];
      if (!here || !there || !keys.has(here.key) || keys.has(there.key)) continue;
      next[i] = there;
      next[i + direction] = here;
      moved++;
    }
    if (!moved) return say(`Already at the ${direction < 0 ? 'start' : 'end'}.`);
    commit(next, `Moved ${count(keys.size)} ${direction < 0 ? 'earlier' : 'later'}.`);
  };
  /** Move the given pages, keeping their order, so they sit before position `at` of the current list. */
  const moveTo = (keys: Set<number>, at: number, message: string) => {
    const moving = pages.filter((leaf) => keys.has(leaf.key));
    const rest = pages.filter((leaf) => !keys.has(leaf.key));
    const before = pages.slice(0, at).filter((leaf) => !keys.has(leaf.key)).length;
    const next = [...rest.slice(0, before), ...moving, ...rest.slice(before)];
    if (next.every((leaf, i) => leaf === pages[i])) return;
    commit(next, message);
  };
  const jump = (toEnd: boolean) => {
    const keys = targets();
    if (keys.size) moveTo(keys, toEnd ? pages.length : 0, `Moved ${count(keys.size)} to the ${toEnd ? 'end' : 'start'}.`);
  };
  const select = (keys: Iterable<number>, on: boolean) => {
    for (const key of keys) {
      if (on) selected.add(key);
      else selected.delete(key);
    }
    sync();
  };

  // ----- files -----
  const read = async (files: File[]): Promise<number[]> => {
    const added: number[] = [];
    const problems: string[] = [];
    for (const file of files) {
      try {
        const opened = await openPdf(file);
        if (scope.done) {
          void opened.view.loadingTask.destroy();
          return [];
        }
        sources.push({ name: opened.name, view: opened.view, parsed: opened.parsed });
        added.push(sources.length - 1);
      } catch (error) {
        problems.push(error instanceof PdfOpenError ? error.message : `Could not open ${file.name}.`);
      }
    }
    if (problems.length) say(problems.join(' '), 'error');
    return added;
  };
  const leavesOf = (added: number[]): Leaf[] => added.flatMap((source) =>
    Array.from({ length: sources[source]?.view.numPages ?? 0 }, (_, index) => ({ key: nextKey++, source, index, turn: 0 })));
  const guard = async (work: () => Promise<void>) => {
    if (busy) return;
    busy = true;
    try {
      await work();
    } finally {
      busy = false;
    }
  };
  const open = (files: File[]) => guard(async () => {
    say(`Opening ${files.length === 1 ? files[0]?.name : `${files.length} files`}…`);
    const from = sources.length;
    const added = await read(files);
    if (scope.done || !added.length) return;
    // The new files replace the old ones, which are closed.
    for (let i = 0; i < from; i++) {
      const old = sources[i];
      if (old) void old.view.loadingTask.destroy();
    }
    for (const tile of tiles.values()) {
      watcher.unobserve(tile.el);
      blank(tile);
    }
    tiles.clear();
    sources.splice(0, from);
    firstName = sources[0]?.name;
    selected.clear();
    past = [];
    future = [];
    current = undefined;
    pages = leavesOf(added.map((i) => i - from));
    sync();
    if (status.dataset.state !== 'error') say(`${pages.length} page${pages.length === 1 ? '' : 's'} from ${added.length} file${added.length === 1 ? '' : 's'}. Drag pages, or focus one and use the keys listed below.`, 'ok');
  });
  const insert = (files: File[]) => guard(async () => {
    if (!sources.length) {
      busy = false;
      return open(files);
    }
    say('Reading the pages to insert…');
    const added = await read(files);
    if (scope.done || !added.length) return;
    const fresh = leavesOf(added);
    let at = pages.length;
    pages.forEach((leaf, i) => { if (selected.has(leaf.key)) at = i + 1; });
    const where = at === pages.length ? 'at the end' : `after position ${at}`;
    commit([...pages.slice(0, at), ...fresh, ...pages.slice(at)], `Inserted ${count(fresh.length)} ${where}.`);
  });

  const build = async (): Promise<Uint8Array> => {
    const lib = await loadPdfLib();
    const out = await lib.PDFDocument.create();
    const made = new Map<number, Awaited<ReturnType<typeof out.copyPages>>[number]>();
    for (let s = 0; s < sources.length; s++) {
      const wanted = pages.filter((leaf) => leaf.source === s);
      const source = sources[s];
      if (!wanted.length || !source) continue;
      const copies = await out.copyPages(source.parsed, wanted.map((leaf) => leaf.index));
      wanted.forEach((leaf, i) => {
        const copy = copies[i];
        if (copy) made.set(leaf.key, copy);
      });
    }
    for (const leaf of pages) {
      const page = made.get(leaf.key);
      if (!page) throw new Error('a page could not be copied');
      if (leaf.turn) page.setRotation(lib.degrees((((page.getRotation().angle + leaf.turn) % 360) + 360) % 360));
      out.addPage(page);
    }
    return out.save();
  };
  const outputName = () => `${outputStem(firstName)}-organised.pdf`;
  const produce = async (then: (bytes: Uint8Array) => void) => {
    if (!pages.length) return say('There are no pages to save.', 'error');
    await guard(async () => {
      say('Writing the PDF…');
      try {
        const bytes = await build();
        if (!scope.done) then(bytes);
      } catch (error) {
        if (!scope.done) say(`Could not write the PDF: ${(error as Error)?.message ?? String(error)}`, 'error');
      }
    });
  };
  const blobOf = (bytes: Uint8Array) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });

  // ----- controls -----
  const undoButton = button('Undo', undo);
  const redoButton = button('Redo', redo);
  const counter = h('span', { className: 'wa-note po-count' });
  const saveButton = button('Save as a new PDF', () => void produce((bytes) => {
    saveBlob(blobOf(bytes), outputName());
    say(`Saved ${outputName()} with ${count(pages.length)}.`, 'ok');
  }), 'primary');
  const handOff = options.handOff;
  const sendButton = handOff ? button(handOff.label, () => void produce((bytes) => {
    handOff.take(new File([blobOf(bytes)], outputName(), { type: 'application/pdf' }));
    say(`Passed on ${count(pages.length)}.`, 'ok');
  })) : undefined;
  const tools = h('div', { className: 'wa-row', hidden: true, attrs: { role: 'toolbar', 'aria-label': 'Page actions' } },
    undoButton, redoButton,
    button('Select all', () => select(pages.map((leaf) => leaf.key), true)),
    button('Select none', () => select([...selected], false)),
    button('Move to start', () => jump(false)),
    button('Move earlier', () => step(-1)),
    button('Move later', () => step(1)),
    button('Move to end', () => jump(true)),
    button('Turn left', () => rotate(-90)),
    button('Turn right', () => rotate(90)),
    button('Duplicate', duplicate),
    button('Delete', remove),
  );
  const saveRow = h('div', { className: 'wa-row', hidden: true }, saveButton, sendButton, counter);
  const hint = note('Click or press Space on a page to select it; Shift-click selects a run. Arrow keys move between pages. Alt + ← or → moves the selected pages one place, R turns them right, Shift + R left, D duplicates, Delete removes, Ctrl or ⌘ + Z undoes, Ctrl or ⌘ + Shift + Z redoes, Ctrl or ⌘ + A selects everything. With nothing selected, an action applies to the page that has focus.');
  hint.hidden = true;

  // ----- pointer and keyboard on the grid -----
  const tileOf = (target: EventTarget | null): Tile | undefined => {
    const el = (target as HTMLElement | null)?.closest?.('.po-tile') as HTMLElement | null;
    return el ? tiles.get(Number(el.dataset.key)) : undefined;
  };
  const indexOf = (key: number | undefined) => pages.findIndex((leaf) => leaf.key === key);
  grid.addEventListener('click', (event) => {
    const tile = tileOf(event.target);
    if (!tile) return;
    const key = tile.leaf.key;
    const from = indexOf(anchor);
    if (event.shiftKey && from >= 0) {
      const to = indexOf(key);
      for (const leaf of pages.slice(Math.min(from, to), Math.max(from, to) + 1)) selected.add(leaf.key);
    } else {
      if (selected.has(key)) selected.delete(key);
      else selected.add(key);
      anchor = key;
    }
    sync(key);
  });
  grid.addEventListener('focusin', (event) => {
    const tile = tileOf(event.target);
    if (!tile || tile.leaf.key === current) return;
    tiles.get(current ?? -1)?.el.setAttribute('tabindex', '-1');
    current = tile.leaf.key;
    tile.el.tabIndex = 0;
  });
  const columns = (): number => {
    const first = grid.firstElementChild as HTMLElement | null;
    if (!first) return 1;
    let n = 0;
    for (const el of grid.children) {
      if ((el as HTMLElement).offsetTop !== first.offsetTop) break;
      n++;
    }
    return Math.max(1, n);
  };
  grid.addEventListener('keydown', (event) => {
    const tile = tileOf(event.target);
    if (!tile) return;
    const key = event.key;
    const command = event.ctrlKey || event.metaKey;
    const at = indexOf(tile.leaf.key);
    const focusAt = (i: number) => {
      const leaf = pages[Math.min(pages.length - 1, Math.max(0, i))];
      if (leaf) tiles.get(leaf.key)?.el.focus();
    };
    if (command && key.toLowerCase() === 'z') (event.shiftKey ? redo : undo)();
    else if (command && key.toLowerCase() === 'y') redo();
    else if (command && key.toLowerCase() === 'a') select(pages.map((leaf) => leaf.key), true);
    else if (command) return;
    else if (event.altKey && key === 'ArrowLeft') step(-1);
    else if (event.altKey && key === 'ArrowRight') step(1);
    else if (event.altKey) return;
    else if (key === 'ArrowLeft') focusAt(at - 1);
    else if (key === 'ArrowRight') focusAt(at + 1);
    else if (key === 'ArrowUp') focusAt(at - columns());
    else if (key === 'ArrowDown') focusAt(at + columns());
    else if (key === 'Home') focusAt(0);
    else if (key === 'End') focusAt(pages.length - 1);
    else if (key === ' ' || key === 'Enter') {
      if (selected.has(tile.leaf.key)) selected.delete(tile.leaf.key);
      else selected.add(tile.leaf.key);
      anchor = tile.leaf.key;
      sync();
    }
    else if (key === 'Delete' || key === 'Backspace') remove();
    else if (key === 'r' || key === 'R') rotate(event.shiftKey ? -90 : 90);
    else if (key === 'd' || key === 'D') duplicate();
    else if (key === 'Escape' && selected.size) select([...selected], false);
    else return;
    event.preventDefault();
  });

  // Drag and drop of pages inside the grid. Dropped files are handled on the root below.
  let dragging: Set<number> | undefined;
  let mark: { tile: Tile; after: boolean } | undefined;
  const clearMark = () => {
    if (mark) delete mark.tile.el.dataset.drop;
    mark = undefined;
  };
  grid.addEventListener('dragstart', (event) => {
    const tile = tileOf(event.target);
    if (!tile || !event.dataTransfer) return;
    dragging = selected.has(tile.leaf.key) ? new Set(selected) : new Set([tile.leaf.key]);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', `${dragging.size} page(s)`);
    for (const key of dragging) tiles.get(key)?.el.classList.add('dragging');
  });
  grid.addEventListener('dragover', (event) => {
    if (!dragging) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const tile = tileOf(event.target);
    if (!tile) return;
    const box = tile.el.getBoundingClientRect();
    const after = event.clientX > box.left + box.width / 2;
    if (mark?.tile === tile && mark.after === after) return;
    clearMark();
    mark = { tile, after };
    tile.el.dataset.drop = after ? 'after' : 'before';
  });
  grid.addEventListener('drop', (event) => {
    if (!dragging) return;
    event.preventDefault();
    event.stopPropagation();
    const keys = dragging;
    const target = mark;
    clearMark();
    if (target) moveTo(keys, indexOf(target.tile.leaf.key) + (target.after ? 1 : 0), `Moved ${count(keys.size)}.`);
  });
  grid.addEventListener('dragend', () => {
    clearMark();
    for (const tile of tiles.values()) tile.el.classList.remove('dragging');
    dragging = undefined;
  });
  const hasFiles = (event: DragEvent) => !dragging && [...(event.dataTransfer?.types ?? [])].includes('Files');
  scope.on(root, 'dragover', (event: DragEvent) => { if (hasFiles(event)) event.preventDefault(); });
  scope.on(root, 'drop', (event: DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    const files = [...(event.dataTransfer?.files ?? [])].filter(isPdfFile);
    if (!files.length) return say('Only PDF files can be dropped here.', 'error');
    void (sources.length ? insert(files) : open(files));
  });

  const opener = filesInput('PDF files', '.pdf,application/pdf', true, (files) => void open(files), 'Opened in this page and not uploaded. Choosing files here starts again with them.');
  const inserter = filesInput('Insert pages from another PDF', '.pdf,application/pdf', true, (files) => void insert(files), 'They go after the last selected page, or at the end when nothing is selected. Dropping a PDF on the page does the same.');
  const insertRow = h('div', { className: 'wa-row' }, inserter.el);
  root.append(
    opener.el, status, tools, grid, saveRow, insertRow, hint,
    note('Pages are copied into the new file as they are, so text stays selectable and pictures keep their quality. What belongs to a whole document rather than to a page is not carried over: bookmarks, the form that fillable fields report to, attachments and document properties.'),
  );
  sync();
  return { dispose: scope.dispose, open };
}

export const pdfOrganizer: WebApp = {
  ...pdfOrganizerMeta,
  mount: (root) => mountOrganizer(root).dispose,
};
