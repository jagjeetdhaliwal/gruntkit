// Graphing calculator: plot several functions of x on one grid, pan and zoom it,
// read values at any x, and save the picture. Functions are parsed by the same
// expression engine as the scientific calculator, so 2x and sin(x) mean the same.
import { compileFunction, niceStep } from '../../../src/engines/calc/plot.ts';
import { ToolError } from '../../../src/registry.ts';
import { graphingCalculatorMeta } from './meta.ts';
import type { WebApp } from './types.ts';
import { Scope, button, cssVar, field, h, note, row, saveBlob, select, setStatus, statusLine } from './dom.ts';

const COLOURS = ['#c2410c', '#2563eb', '#15803d', '#7c3aed', '#be185d', '#0e7490'];
const MAX_FUNCTIONS = 6;
const HEIGHT = 420;

interface Line {
  input: HTMLInputElement;
  box: HTMLDivElement;
  colour: string;
  f?: (x: number) => number;
  error?: string;
}

const show = (value: number) => (Number.isFinite(value) ? String(Number(value.toPrecision(10)) + 0) : 'undefined');

export const graphingCalculator: WebApp = {
  ...graphingCalculatorMeta,
  mount(root, preset = {}) {
    const scope = new Scope();
    const view = { cx: 0, cy: 0, scale: 0 }; // centre in units, pixels per unit (0 until the first draw)
    let degrees = false;
    const lines: Line[] = [];

    const canvas = h('canvas', { tabIndex: 0, attrs: { role: 'img', 'aria-label': 'Graph' } });
    canvas.style.touchAction = 'none';
    canvas.style.display = 'block';
    canvas.style.cursor = 'grab';
    const stage = h('div', { className: 'wa-chart' }, canvas);
    const status = statusLine('');
    const readout = h('p', { className: 'wa-note', textContent: 'Point at the graph to read coordinates.' });
    const list = h('div');
    const atX = h('input', { type: 'text', value: '1', inputMode: 'decimal' });
    const values = h('p', { className: 'wa-note', attrs: { role: 'status', 'aria-label': 'Values at x' } });
    const angle = select([['rad', 'Radians'], ['deg', 'Degrees']], 'rad');
    const range = h('p', { className: 'wa-note' });

    const width = () => Math.max(200, Math.floor(stage.clientWidth || 640));
    const toX = (px: number) => view.cx + (px - width() / 2) / view.scale;
    const toPx = (x: number) => width() / 2 + (x - view.cx) * view.scale;
    const toPy = (y: number) => HEIGHT / 2 - (y - view.cy) * view.scale;

    function compileAll() {
      let drawn = 0;
      const problems: string[] = [];
      lines.forEach((line, i) => {
        line.f = undefined;
        line.error = undefined;
        const text = line.input.value.trim();
        line.input.removeAttribute('aria-invalid');
        if (!text) return;
        try {
          line.f = compileFunction(text, degrees);
          drawn++;
        } catch (error) {
          if (!(error instanceof ToolError)) throw error;
          line.error = error.message;
          line.input.setAttribute('aria-invalid', 'true');
          problems.push(`Function ${i + 1}: ${error.message}`);
        }
      });
      if (problems.length) setStatus(status, problems.join(' '), 'error');
      else setStatus(status, drawn === 0 ? 'Type a function such as x^2 - 2 or sin(x).' : `${drawn} function${drawn === 1 ? '' : 's'} drawn.`, drawn ? 'ok' : '');
      showValues();
      draw();
      remember();
    }

    // The functions and angle unit live in the address after #, so a reload or a shared link shows the same graph.
    function remember() {
      const params = new URLSearchParams();
      for (const line of lines) if (line.input.value.trim()) params.append('y', line.input.value.trim());
      if (degrees) params.set('angles', 'deg');
      history.replaceState(history.state, '', `${location.pathname}${location.search}#${params.toString()}`);
    }

    function showValues() {
      const x = Number(atX.value.trim());
      if (atX.value.trim() === '' || !Number.isFinite(x)) { values.textContent = 'Give a number for x.'; return; }
      const parts = lines.map((line, i) => (line.f ? `y${i + 1} = ${show(line.f(x))}` : '')).filter(Boolean);
      values.textContent = parts.length ? `At x = ${x}: ${parts.join(', ')}` : '';
    }

    function draw() {
      const w = width();
      const ratio = window.devicePixelRatio || 1;
      if (view.scale === 0) view.scale = w / 20; // x from -10 to 10 to start
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(HEIGHT * ratio);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${HEIGHT}px`;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const ink = cssVar('--text') || '#171915', dim = cssVar('--dim') || '#5e625a', grid = cssVar('--line') || '#e2ded4', panel = cssVar('--panel') || '#fff';
      ctx.fillStyle = panel;
      ctx.fillRect(0, 0, w, HEIGHT);
      const x0 = toX(0), x1 = toX(w);
      const y0 = view.cy - HEIGHT / 2 / view.scale, y1 = view.cy + HEIGHT / 2 / view.scale;
      const step = niceStep(x1 - x0, 10);
      ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
      ctx.lineWidth = 1;
      ctx.strokeStyle = grid;
      ctx.fillStyle = dim;
      const label = (value: number) => String(Number(value.toPrecision(6)) + 0);
      const axisY = Math.min(HEIGHT - 4, Math.max(12, toPy(0)));
      const axisX = Math.min(w - 4, Math.max(4, toPx(0)));
      for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) {
        const px = Math.round(toPx(x)) + 0.5;
        ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, HEIGHT); ctx.stroke();
        if (Math.abs(x) > step / 1e6) ctx.fillText(label(x), px + 3, axisY - 3);
      }
      for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) {
        const py = Math.round(toPy(y)) + 0.5;
        ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(w, py); ctx.stroke();
        if (Math.abs(y) > step / 1e6) ctx.fillText(label(y), axisX + 3, py - 3);
      }
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.25;
      ctx.beginPath(); ctx.moveTo(0, Math.round(toPy(0)) + 0.5); ctx.lineTo(w, Math.round(toPy(0)) + 0.5); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(Math.round(toPx(0)) + 0.5, 0); ctx.lineTo(Math.round(toPx(0)) + 0.5, HEIGHT); ctx.stroke();

      ctx.lineWidth = 2.25;
      for (const line of lines) {
        if (!line.f) continue;
        ctx.strokeStyle = line.colour;
        ctx.beginPath();
        let pen = false;
        let lastPy = 0;
        for (let px = 0; px <= w; px += 0.5) {
          const y = line.f(toX(px));
          if (!Number.isFinite(y)) { pen = false; continue; }
          const py = toPy(y);
          // A jump across far more than the view is an asymptote, not part of the curve.
          if (pen && Math.abs(py - lastPy) > HEIGHT * 3) pen = false;
          const clamped = Math.max(-HEIGHT * 4, Math.min(HEIGHT * 5, py));
          if (pen) ctx.lineTo(px, clamped); else ctx.moveTo(px, clamped);
          pen = true;
          lastPy = py;
        }
        ctx.stroke();
      }
      range.textContent = `Showing x from ${label(x0)} to ${label(x1)} and y from ${label(y0)} to ${label(y1)}.`;
      canvas.setAttribute('aria-label', `Graph of ${lines.filter((l) => l.f).map((l) => `y = ${l.input.value.trim()}`).join('; ') || 'nothing yet'}. ${range.textContent}`);
    }

    function addLine(text: string) {
      if (lines.length >= MAX_FUNCTIONS) return;
      const colour = COLOURS[lines.length % COLOURS.length]!;
      const input = h('input', { type: 'text', value: text, spellcheck: false, attrs: { autocomplete: 'off', autocapitalize: 'off' } });
      input.style.borderLeft = `6px solid ${colour}`;
      const line: Line = { input, colour, box: h('div') };
      const remove = button('Remove', () => {
        lines.splice(lines.indexOf(line), 1);
        line.box.remove();
        relabel();
        compileAll();
      });
      line.box = h('div', { className: 'wa-row end' }, field('', input), remove);
      input.addEventListener('input', compileAll);
      lines.push(line);
      list.append(line.box);
      relabel();
    }

    function relabel() {
      lines.forEach((line, i) => {
        const labelEl = line.box.querySelector('label');
        if (labelEl) labelEl.textContent = `y${i + 1} =`;
        const remove = line.box.querySelector('button');
        if (remove) {
          remove.hidden = lines.length === 1;
          remove.setAttribute('aria-label', `Remove function ${i + 1}`);
        }
      });
      addButton.disabled = lines.length >= MAX_FUNCTIONS;
    }

    const zoom = (factor: number, aboutPx = width() / 2, aboutPy = HEIGHT / 2) => {
      const x = toX(aboutPx);
      const y = view.cy - (aboutPy - HEIGHT / 2) / view.scale;
      view.scale = Math.min(1e7, Math.max(1e-4, view.scale * factor));
      view.cx = x - (aboutPx - width() / 2) / view.scale;
      view.cy = y + (aboutPy - HEIGHT / 2) / view.scale;
      draw();
    };
    const pan = (dxPx: number, dyPx: number) => {
      view.cx -= dxPx / view.scale;
      view.cy += dyPx / view.scale;
      draw();
    };

    // Drag to pan, wheel to zoom about the pointer, arrows and +/- from the keyboard.
    let drag: { x: number; y: number } | null = null;
    scope.on(canvas, 'pointerdown', (event: PointerEvent) => {
      drag = { x: event.clientX, y: event.clientY };
      canvas.setPointerCapture(event.pointerId);
      canvas.style.cursor = 'grabbing';
    });
    scope.on(canvas, 'pointermove', (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      if (drag) {
        pan(event.clientX - drag.x, event.clientY - drag.y);
        drag = { x: event.clientX, y: event.clientY };
      }
      const x = toX(px);
      const y = view.cy - (py - HEIGHT / 2) / view.scale;
      const digits = Math.max(2, Math.ceil(Math.log10(Math.max(1, view.scale))) + 1);
      readout.textContent = `x = ${x.toFixed(digits)}, y = ${y.toFixed(digits)}`;
    });
    const endDrag = () => { drag = null; canvas.style.cursor = 'grab'; };
    scope.on(canvas, 'pointerup', endDrag);
    scope.on(canvas, 'pointercancel', endDrag);
    scope.on(canvas, 'wheel', (event: WheelEvent) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      zoom(event.deltaY < 0 ? 1.15 : 1 / 1.15, event.clientX - rect.left, event.clientY - rect.top);
    }, { passive: false });
    scope.on(canvas, 'keydown', (event: KeyboardEvent) => {
      const moves: Record<string, [number, number]> = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] };
      if (moves[event.key]) { event.preventDefault(); pan(...moves[event.key]!); }
      else if (event.key === '+' || event.key === '=') { event.preventDefault(); zoom(1.25); }
      else if (event.key === '-') { event.preventDefault(); zoom(0.8); }
    });
    const resize = new ResizeObserver(() => draw());
    resize.observe(stage);
    scope.add(() => resize.disconnect());
    // The canvas takes its colours from the theme when drawn, so draw again when the theme changes.
    const themeWatch = new MutationObserver(() => draw());
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    scope.add(() => themeWatch.disconnect());
    scope.on(matchMedia('(prefers-color-scheme: dark)'), 'change', () => draw());

    const addButton = button('Add function', () => { addLine(''); lines.at(-1)?.input.focus(); });
    angle.addEventListener('change', () => { degrees = angle.value === 'deg'; compileAll(); });
    atX.addEventListener('input', showValues);
    const save = button('Save PNG', () => canvas.toBlob((blob) => { if (blob) saveBlob(blob, 'graph.png'); }, 'image/png'));

    const saved = new URLSearchParams(location.hash.replace(/^#/, ''));
    const savedLines = saved.getAll('y').map((text) => text.slice(0, 500)).slice(0, MAX_FUNCTIONS);
    if (saved.get('angles') === 'deg') { angle.value = 'deg'; degrees = true; }
    if (savedLines.length) for (const text of savedLines) addLine(text);
    else {
      const first = typeof preset.expression === 'string' ? preset.expression : 'x^2 - 2';
      addLine(first);
      addLine(first === 'x^2 - 2' ? 'sin(x)' : '');
    }
    root.append(
      list,
      row(addButton, field('Angles', angle)),
      status,
      stage,
      readout,
      row(button('Zoom in', () => zoom(1.5)), button('Zoom out', () => zoom(1 / 1.5)), button('Reset view', () => { view.cx = 0; view.cy = 0; view.scale = width() / 20; draw(); }), save),
      range,
      h('div', { className: 'wa-row end' }, field('Value at x', atX)),
      values,
      note('Write 2x, 3(x + 1), x^2, sqrt(x), sin(x), ln(x), abs(x) and the like; pi and e are constants. Drag the graph to move it, scroll or use + and - to zoom.'),
    );
    compileAll();
    return scope.dispose;
  },
};
