// A whiteboard: freehand pen, lines, arrows, boxes, ellipses and text on a fixed
// 1600 x 1000 board, an eraser that removes whole marks, undo and redo, and
// export as PNG or SVG. The drawing is a list of marks kept in localStorage, so
// it is still there next time; nothing leaves the browser.
import './whiteboard.css';
import { KEYS, readSetting, writeSetting } from '../storage.ts';
import type { WebApp } from './types.ts';
import { whiteboardMeta } from './meta.ts';
import { Scope, button, field, h, note, row, select, setStatus, statusLine } from './dom.ts';

export const BOARD_WIDTH = 1600;
export const BOARD_HEIGHT = 1000;
const FONT = 'Arial, Helvetica, sans-serif';
const HISTORY = 200;

type ShapeKind = 'line' | 'arrow' | 'rect' | 'ellipse';
export type Mark =
  | { kind: 'pen'; color: string; width: number; points: number[] }
  | { kind: ShapeKind; color: string; width: number; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'text'; color: string; size: number; x: number; y: number; text: string };

type Tool = 'pen' | ShapeKind | 'text' | 'eraser';
const TOOLS: [Tool, string][] = [['pen', 'Pen'], ['line', 'Line'], ['arrow', 'Arrow'], ['rect', 'Box'], ['ellipse', 'Ellipse'], ['text', 'Text'], ['eraser', 'Eraser']];
const SIZES = [['2', 'Fine'], ['4', 'Medium'], ['8', 'Thick'], ['16', 'Marker']] as const;
const TEXT_SIZE: Record<string, number> = { 2: 20, 4: 32, 8: 48, 16: 72 };
const COLOURS = ['#1f2937', '#dc2626', '#2563eb', '#16a34a', '#ea580c', '#9333ea', '#ffffff'];

const HEX = /^#[0-9a-f]{6}$/i;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Keep only well-formed marks from stored or imported data. */
export function cleanMarks(raw: unknown): Mark[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((m): m is Mark => {
    if (!m || typeof m !== 'object' || typeof m.color !== 'string' || !HEX.test(m.color)) return false;
    if (m.kind === 'pen') return finite(m.width) && Array.isArray(m.points) && m.points.length >= 2 && m.points.length % 2 === 0 && m.points.every(finite);
    if (m.kind === 'text') return finite(m.size) && finite(m.x) && finite(m.y) && typeof m.text === 'string' && m.text.length > 0 && m.text.length <= 500;
    if (['line', 'arrow', 'rect', 'ellipse'].includes(m.kind)) return finite(m.width) && [m.x1, m.y1, m.x2, m.y2].every(finite);
    return false;
  });
}

/** The two short strokes of an arrow head at (x2, y2). */
function arrowHead(m: { x1: number; y1: number; x2: number; y2: number; width: number }): [number, number, number, number] {
  const angle = Math.atan2(m.y2 - m.y1, m.x2 - m.x1);
  const length = Math.max(12, m.width * 4);
  const spread = Math.PI / 7;
  return [
    m.x2 - length * Math.cos(angle - spread), m.y2 - length * Math.sin(angle - spread),
    m.x2 - length * Math.cos(angle + spread), m.y2 - length * Math.sin(angle + spread),
  ];
}

const box = (m: { x1: number; y1: number; x2: number; y2: number }) => ({ x: Math.min(m.x1, m.x2), y: Math.min(m.y1, m.y2), w: Math.abs(m.x2 - m.x1), h: Math.abs(m.y2 - m.y1) });

export function drawMark(ctx: CanvasRenderingContext2D, m: Mark): void {
  ctx.strokeStyle = m.color;
  ctx.fillStyle = m.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (m.kind === 'text') {
    ctx.font = `${m.size}px ${FONT}`;
    ctx.textBaseline = 'alphabetic';
    m.text.split('\n').forEach((line, i) => ctx.fillText(line, m.x, m.y + i * m.size * 1.2));
    return;
  }
  ctx.lineWidth = m.width;
  ctx.beginPath();
  if (m.kind === 'pen') {
    const p = m.points;
    if (p.length === 2) {
      // A single tap is a dot.
      ctx.arc(p[0]!, p[1]!, m.width / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.moveTo(p[0]!, p[1]!);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i]!, p[i + 1]!);
  } else if (m.kind === 'line' || m.kind === 'arrow') {
    ctx.moveTo(m.x1, m.y1);
    ctx.lineTo(m.x2, m.y2);
    if (m.kind === 'arrow') {
      const [ax, ay, bx, by] = arrowHead(m);
      ctx.moveTo(ax, ay); ctx.lineTo(m.x2, m.y2); ctx.lineTo(bx, by);
    }
  } else if (m.kind === 'rect') {
    const b = box(m);
    ctx.rect(b.x, b.y, b.w, b.h);
  } else {
    const b = box(m);
    ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2);
  }
  ctx.stroke();
}

const r1 = (value: number) => String(Math.round(value * 10) / 10);
const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The drawing as a standalone SVG document. `background` is a colour or "" for none. */
export function toSvg(marks: Mark[], background: string): string {
  const body = marks.map((m) => {
    if (m.kind === 'text') {
      return `<text x="${r1(m.x)}" y="${r1(m.y)}" font-family="${FONT}" font-size="${r1(m.size)}" fill="${m.color}">${m.text.split('\n').map((line, i) => `<tspan x="${r1(m.x)}" dy="${i === 0 ? 0 : r1(m.size * 1.2)}">${xml(line)}</tspan>`).join('')}</text>`;
    }
    const stroke = `fill="none" stroke="${m.color}" stroke-width="${r1(m.width)}" stroke-linecap="round" stroke-linejoin="round"`;
    if (m.kind === 'pen') {
      const p = m.points;
      if (p.length === 2) return `<circle cx="${r1(p[0]!)}" cy="${r1(p[1]!)}" r="${r1(m.width / 2)}" fill="${m.color}"/>`;
      const d = p.reduce((out, value, i) => out + (i % 2 === 0 ? `${i === 0 ? 'M' : ' L'}${r1(value)}` : ` ${r1(value)}`), '');
      return `<path d="${d}" ${stroke}/>`;
    }
    if (m.kind === 'line') return `<line x1="${r1(m.x1)}" y1="${r1(m.y1)}" x2="${r1(m.x2)}" y2="${r1(m.y2)}" ${stroke}/>`;
    if (m.kind === 'arrow') {
      const [ax, ay, bx, by] = arrowHead(m);
      return `<path d="M${r1(m.x1)} ${r1(m.y1)} L${r1(m.x2)} ${r1(m.y2)} M${r1(ax)} ${r1(ay)} L${r1(m.x2)} ${r1(m.y2)} L${r1(bx)} ${r1(by)}" ${stroke}/>`;
    }
    const b = box(m);
    if (m.kind === 'rect') return `<rect x="${r1(b.x)}" y="${r1(b.y)}" width="${r1(b.w)}" height="${r1(b.h)}" ${stroke}/>`;
    return `<ellipse cx="${r1(b.x + b.w / 2)}" cy="${r1(b.y + b.h / 2)}" rx="${r1(b.w / 2)}" ry="${r1(b.h / 2)}" ${stroke}/>`;
  });
  const back = background ? `<rect width="100%" height="100%" fill="${background}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${BOARD_WIDTH}" height="${BOARD_HEIGHT}" viewBox="0 0 ${BOARD_WIDTH} ${BOARD_HEIGHT}">${back}${body.join('')}</svg>\n`;
}

/** Distance from (px, py) to the segment (ax, ay)-(bx, by). */
function toSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Whether the eraser at (x, y) with this reach touches a mark's ink. */
export function touches(m: Mark, x: number, y: number, reach: number, measure: (m: Mark & { kind: 'text' }) => number): boolean {
  if (m.kind === 'text') {
    const lines = m.text.split('\n').length;
    return x >= m.x - reach && x <= m.x + measure(m) + reach && y >= m.y - m.size - reach && y <= m.y + (lines - 1) * m.size * 1.2 + m.size * 0.3 + reach;
  }
  const near = reach + (m.width ?? 0) / 2;
  if (m.kind === 'pen') {
    const p = m.points;
    if (p.length === 2) return Math.hypot(x - p[0]!, y - p[1]!) <= near;
    for (let i = 2; i < p.length; i += 2) if (toSegment(x, y, p[i - 2]!, p[i - 1]!, p[i]!, p[i + 1]!) <= near) return true;
    return false;
  }
  if (m.kind === 'line' || m.kind === 'arrow') return toSegment(x, y, m.x1, m.y1, m.x2, m.y2) <= near;
  const b = box(m);
  if (m.kind === 'rect') {
    const corners = [b.x, b.y, b.x + b.w, b.y, b.x + b.w, b.y + b.h, b.x, b.y + b.h, b.x, b.y];
    for (let i = 2; i < corners.length; i += 2) if (toSegment(x, y, corners[i - 2]!, corners[i - 1]!, corners[i]!, corners[i + 1]!) <= near) return true;
    return false;
  }
  // The ellipse outline, as 72 short segments.
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  let lx = cx + b.w / 2, ly = cy;
  for (let i = 1; i <= 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const nx = cx + (b.w / 2) * Math.cos(a), ny = cy + (b.h / 2) * Math.sin(a);
    if (toSegment(x, y, lx, ly, nx, ny) <= near) return true;
    lx = nx; ly = ny;
  }
  return false;
}

function load(): Mark[] {
  try {
    const parsed = JSON.parse(readSetting(KEYS.whiteboard) ?? 'null') as { version?: number; marks?: unknown } | null;
    return parsed?.version === 1 ? cleanMarks(parsed.marks) : [];
  } catch {
    return [];
  }
}

export const whiteboard: WebApp = {
  ...whiteboardMeta,
  mount(root) {
    const scope = new Scope();
    let marks = load();
    const undoStack: Mark[][] = [];
    const redoStack: Mark[][] = [];

    const canvas = h('canvas', { width: BOARD_WIDTH, height: BOARD_HEIGHT, className: 'wa-board', attrs: { role: 'img', 'aria-label': 'Whiteboard drawing area' } });
    const ctx = canvas.getContext('2d')!;
    const status = statusLine();
    let tool: Tool = 'pen';
    let colour = COLOURS[0]!;
    const sizeSelect = select(SIZES, '4');
    const textInput = h('input', { type: 'text', value: '', placeholder: 'Type, then click the board', maxLength: 500 });
    const textField = field('Text to place', textInput);
    textField.hidden = true;
    const backSelect = select([['#ffffff', 'White'], ['transparent', 'Transparent']], '#ffffff');

    const toolButtons = TOOLS.map(([id, label]) => {
      const el = button(label, () => { tool = id; sync(); });
      el.dataset.tool = id;
      return el;
    });
    const swatches = COLOURS.map((c) => {
      const el = button('', () => { colour = c; picker.value = c; sync(); }, 'wa-swatch');
      el.style.setProperty('--swatch', c);
      el.setAttribute('aria-label', `Colour ${c}`);
      return el;
    });
    const picker = h('input', { type: 'color', value: colour });
    picker.setAttribute('aria-label', 'Any colour');
    picker.addEventListener('input', () => { colour = picker.value; sync(); });

    const undoButton = button('Undo', () => undo());
    const redoButton = button('Redo', () => redo());
    const clearButton = button('Clear', () => { if (marks.length) commit([]); });

    let draft: Mark | undefined;
    const render = () => {
      ctx.clearRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);
      for (const m of marks) drawMark(ctx, m);
      if (draft) drawMark(ctx, draft);
    };

    let saveFailed = false;
    function sync() {
      toolButtons.forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.tool === tool)));
      swatches.forEach((el, i) => el.setAttribute('aria-pressed', String(COLOURS[i] === colour)));
      textField.hidden = tool !== 'text';
      canvas.dataset.tool = tool;
      undoButton.disabled = undoStack.length === 0;
      redoButton.disabled = redoStack.length === 0;
      clearButton.disabled = marks.length === 0;
      const count = `${marks.length} mark${marks.length === 1 ? '' : 's'}`;
      setStatus(status, saveFailed ? `${count}. Could not save in this browser (storage is full or switched off).` : `${count}, saved in this browser.`, saveFailed ? 'error' : '');
    }
    function save() {
      writeSetting(KEYS.whiteboard, marks.length ? JSON.stringify({ version: 1, marks }) : null);
      saveFailed = marks.length > 0 && readSetting(KEYS.whiteboard) === null;
    }
    function commit(next: Mark[]) {
      undoStack.push(marks);
      if (undoStack.length > HISTORY) undoStack.shift();
      redoStack.length = 0;
      marks = next;
      save(); render(); sync();
    }
    function undo() {
      const previous = undoStack.pop();
      if (!previous) return;
      redoStack.push(marks);
      marks = previous;
      save(); render(); sync();
    }
    function redo() {
      const next = redoStack.pop();
      if (!next) return;
      undoStack.push(marks);
      marks = next;
      save(); render(); sync();
    }

    const at = (event: PointerEvent): [number, number] => {
      const rect = canvas.getBoundingClientRect();
      return [Math.round(((event.clientX - rect.left) * BOARD_WIDTH) / rect.width * 10) / 10, Math.round(((event.clientY - rect.top) * BOARD_HEIGHT) / rect.height * 10) / 10];
    };
    // On a narrow screen the board is shrunk a lot, so sizes grow to stay readable (as if it were at least 800 px wide).
    const zoom = () => Math.max(1, 800 / (canvas.getBoundingClientRect().width || 800));
    const width = () => Math.round(Number(sizeSelect.value) * zoom() * 10) / 10;
    const measure = (m: Mark & { kind: 'text' }) => {
      ctx.font = `${m.size}px ${FONT}`;
      return Math.max(...m.text.split('\n').map((line) => ctx.measureText(line).width));
    };

    let erasing: Mark[] | undefined;
    const erase = (x: number, y: number) => {
      const reach = Math.max(6, width() * 2);
      const kept = erasing!.filter((m) => !touches(m, x, y, reach, measure));
      if (kept.length !== erasing!.length) { erasing = kept; draftMarks(kept); }
    };
    // While erasing, the board shows what is left without committing each step.
    const draftMarks = (list: Mark[]) => {
      ctx.clearRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);
      for (const m of list) drawMark(ctx, m);
    };

    scope.on(canvas, 'pointerdown', (event: PointerEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const [x, y] = at(event);
      if (tool === 'text') {
        const text = textInput.value.trim();
        if (!text) { setStatus(status, 'Type the text to place first, then click the board.', 'error'); textInput.focus(); return; }
        commit([...marks, { kind: 'text', color: colour, size: Math.round(TEXT_SIZE[sizeSelect.value]! * zoom()), x, y, text }]);
        return;
      }
      canvas.setPointerCapture(event.pointerId);
      if (tool === 'eraser') { erasing = marks; erase(x, y); return; }
      draft = tool === 'pen' ? { kind: 'pen', color: colour, width: width(), points: [x, y] } : { kind: tool, color: colour, width: width(), x1: x, y1: y, x2: x, y2: y };
      render();
    });
    scope.on(canvas, 'pointermove', (event: PointerEvent) => {
      if (!draft && !erasing) return;
      const [x, y] = at(event);
      if (erasing) { erase(x, y); return; }
      if (draft!.kind === 'pen') {
        const p = draft!.points;
        if (Math.hypot(x - p[p.length - 2]!, y - p[p.length - 1]!) >= 1.5) p.push(x, y);
      } else if (draft!.kind !== 'text') {
        draft!.x2 = x; draft!.y2 = y;
      }
      render();
    });
    const finish = () => {
      if (erasing) {
        const kept = erasing;
        erasing = undefined;
        if (kept.length !== marks.length) commit(kept);
        else render();
        return;
      }
      if (!draft) return;
      const done = draft;
      draft = undefined;
      // A shape dragged no distance is a stray click.
      if (done.kind !== 'pen' && done.kind !== 'text' && Math.hypot(done.x2 - done.x1, done.y2 - done.y1) < 2) { render(); return; }
      commit([...marks, done]);
    };
    scope.on(canvas, 'pointerup', finish);
    scope.on(canvas, 'pointercancel', finish);

    scope.on(document, 'keydown', (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) { event.preventDefault(); undo(); }
      else if ((key === 'z' && event.shiftKey) || key === 'y') { event.preventDefault(); redo(); }
    });

    const download = (blob: Blob, name: string) => {
      const link = h('a', { href: scope.url(blob), download: name });
      link.click();
    };
    const exportPng = button('Save PNG', () => {
      const out = h('canvas', { width: BOARD_WIDTH, height: BOARD_HEIGHT });
      const octx = out.getContext('2d')!;
      if (backSelect.value !== 'transparent') { octx.fillStyle = backSelect.value; octx.fillRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT); }
      for (const m of marks) drawMark(octx, m);
      out.toBlob((blob) => { if (blob) download(blob, 'whiteboard.png'); }, 'image/png');
    });
    const exportSvg = button('Save SVG', () => {
      download(new Blob([toSvg(marks, backSelect.value === 'transparent' ? '' : backSelect.value)], { type: 'image/svg+xml' }), 'whiteboard.svg');
    });

    root.append(
      h('div', { className: 'wa-row', attrs: { role: 'group', 'aria-label': 'Drawing tools' } }, ...toolButtons),
      h('div', { className: 'wa-row', attrs: { role: 'group', 'aria-label': 'Colours' } }, ...swatches, picker),
      row(field('Size', sizeSelect), textField),
      h('div', { className: 'wa-board-wrap' }, canvas),
      row(undoButton, redoButton, clearButton, field('Background when saved', backSelect), exportPng, exportSvg),
      status,
      note('Drag to draw; the eraser removes any mark it touches. Undo with Ctrl+Z or Cmd+Z, redo with Shift as well. The drawing is kept in this browser only.'),
    );
    render();
    sync();
    return scope.dispose;
  },
};
