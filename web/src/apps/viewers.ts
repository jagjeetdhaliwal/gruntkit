// Image and SVG viewers. Files are read in the page; an SVG is shown through
// an <img>, where the browser does not run scripts or load outside resources.
import type { WebApp } from './types.ts';
import { Scope, button, field, filePicker, formatBytes, h, note, row, saveBlob, select, setStatus, statusLine } from './dom.ts';

const BACKGROUNDS = [['check', 'Checkerboard'], ['light', 'White'], ['dark', 'Black']] as const;

/** A scrollable stage holding one image, with zoom, rotation and a choice of backdrop. */
function makeStage(label: string) {
  const image = h('img', { alt: '' });
  const stage = h('div', { className: 'wa-stage', tabIndex: 0, hidden: true, attrs: { role: 'region', 'aria-label': label, 'data-bg': 'check' } }, image);
  const readout = h('span', { className: 'wa-note' });
  let zoom = 1;
  let fitted = true; // still at the fitted zoom, so turning the picture fits it again
  let turn = 0;
  let natural = { width: 0, height: 0 };
  const apply = () => {
    const sideways = turn % 180 !== 0;
    const width = natural.width * zoom;
    const height = natural.height * zoom;
    image.style.width = `${width}px`;
    image.style.height = `${height}px`;
    // A turned image keeps its unturned layout box, so it is shifted back into view.
    const shift = sideways ? (width - height) / 2 : 0;
    image.style.transform = turn ? `translate(${-shift}px, ${shift}px) rotate(${turn}deg)` : '';
    image.style.marginBottom = sideways ? `${width - height}px` : '';
    readout.textContent = `${Math.round(zoom * 100)}%`;
  };
  const setZoom = (value: number) => {
    zoom = Math.min(32, Math.max(0.02, value));
    fitted = false;
    apply();
  };
  const fit = () => {
    if (!natural.width) return;
    const sideways = turn % 180 !== 0;
    const room = Math.max(100, stage.clientWidth - 2);
    setZoom(Math.min(1, room / (sideways ? natural.height : natural.width)));
    fitted = true;
  };
  const background = select(BACKGROUNDS, 'check');
  background.style.width = 'auto';
  background.addEventListener('change', () => { stage.dataset.bg = background.value; });
  const backdrop = h('label', { className: 'wa-inline-field' }, 'Backdrop', background);
  const controls = h('div', { className: 'wa-row', hidden: true },
    button('Zoom out', () => setZoom(zoom / 1.25)), button('Zoom in', () => setZoom(zoom * 1.25)),
    button('Fit width', fit), button('Actual size', () => setZoom(1)),
    button('Rotate', () => { turn = (turn + 90) % 360; if (fitted) fit(); else apply(); }),
    backdrop, readout);
  return {
    stage, controls, image,
    show(url: string, alt: string, size?: { width: number; height: number }): Promise<{ width: number; height: number }> {
      return new Promise((resolve, reject) => {
        image.onload = () => {
          natural = size ?? { width: image.naturalWidth, height: image.naturalHeight };
          if (!natural.width || !natural.height) natural = { width: 300, height: 150 };
          turn = 0;
          stage.hidden = controls.hidden = false;
          fit();
          resolve(natural);
        };
        image.onerror = () => reject(new Error('The browser could not display this file.'));
        image.alt = alt;
        image.src = url;
      });
    },
    hide() { stage.hidden = controls.hidden = true; },
  };
}

function infoTable(rows: [string, string][]): HTMLElement {
  return h('div', { className: 'wa-table-wrap' }, h('table', { className: 'wa-table' },
    h('tbody', {}, ...rows.map(([label, value]) => h('tr', {}, h('th', { scope: 'row', textContent: label }), h('td', { textContent: value }))))));
}

export const imageViewer: WebApp = {
  id: 'image-viewer',
  name: 'Image Viewer',
  description: 'Open an image to look at it closely: zoom, rotate, change the backdrop, and read its size and type.',
  category: 'images',
  keywords: ['view image', 'zoom', 'png', 'jpeg', 'webp', 'gif', 'dimensions', 'inspect picture'],
  features: [
    'Open, drop or paste an image',
    'Zoom from 2% to 3200%, fit to width or actual size',
    'Rotate in quarter turns',
    'Checkerboard, white or black backdrop',
    'Name, type, file size, dimensions, megapixels and last modified date',
  ],
  opens: ['image/*'],
  mount(root) {
    const scope = new Scope();
    const view = makeStage('Image');
    const status = statusLine('Choose an image, drop one here, or paste one from the clipboard.');
    const info = h('div');
    let current: string | undefined;
    const open = async (file: File) => {
      if (current) URL.revokeObjectURL(current);
      const url = current = URL.createObjectURL(file);
      try {
        const size = await view.show(url, file.name);
        if (scope.done) return;
        info.replaceChildren(infoTable([
          ['Name', file.name], ['Type', file.type || 'unknown'], ['File size', `${formatBytes(file.size)} (${file.size.toLocaleString('en')} bytes)`],
          ['Dimensions', `${size.width} × ${size.height} pixels`], ['Megapixels', (size.width * size.height / 1e6).toFixed(2)],
          ['Last modified', file.lastModified ? new Date(file.lastModified).toLocaleString() : 'unknown'],
        ]));
        setStatus(status, `Showing ${file.name}.`, 'ok');
      } catch (error) {
        view.hide();
        info.replaceChildren();
        setStatus(status, `${file.name}: ${(error as Error).message}`, 'error');
      }
    };
    scope.add(() => { if (current) URL.revokeObjectURL(current); });
    scope.on(document, 'paste', (event: ClipboardEvent) => {
      const file = [...(event.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (file) void open(file);
    });
    root.append(
      filePicker('Image file', 'image/*', (file) => void open(file), root, 'PNG, JPEG, WebP, GIF, AVIF, SVG, or anything else this browser can display. The file is not uploaded.'),
      status, view.controls, view.stage, info,
    );
    return scope.dispose;
  },
};

/** CSS pixels per unit, for width and height written in physical units (as Inkscape and other design tools do). */
const PX_PER: Record<string, number> = { '': 1, px: 1, mm: 96 / 25.4, cm: 96 / 2.54, q: 96 / 101.6, in: 96, pt: 4 / 3, pc: 16, em: 16, ex: 8 };

/** The browser's XML error, which Chrome wraps in headings, as one plain line. */
function parseProblem(problem: Element): string {
  const text = (problem.querySelector('div')?.textContent ?? problem.textContent ?? '').trim().split('\n')[0]!.trim();
  return text.replace(/^error on line (\d+) at column (\d+):\s*/i, 'line $1, column $2: ');
}

const SAMPLE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="240" height="240">\n  <rect width="120" height="120" fill="#191d1a"/>\n  <path d="M20 20h40v40H20zM60 60h40v40H60z" fill="#ff6a1a"/>\n  <circle cx="80" cy="40" r="16" fill="none" stroke="#f2efe6" stroke-width="6"/>\n</svg>';

export const svgViewer: WebApp = {
  id: 'svg-tools',
  name: 'SVG Viewer',
  description: 'Paste or open SVG code to see it drawn, check its size and contents, and save it as a PNG at any scale.',
  category: 'design',
  keywords: ['svg preview', 'svg to png', 'vector', 'viewbox', 'render svg', 'icon'],
  features: [
    'Draws pasted or opened SVG code as you type',
    'Shows where the code fails to parse, by line and column',
    'Zoom, fit to width, actual size, rotate, and a checkerboard, white or black backdrop',
    'Drawn size, width and height attributes, viewBox, code size and a count of each element',
    'Counts scripts and event handlers, which do not run in the preview',
    'Save as PNG at 1×, 2×, 4× or 8×',
  ],
  opens: ['.svg,image/svg+xml'],
  saves: ['PNG', 'SVG'],
  mount(root) {
    const scope = new Scope();
    const view = makeStage('SVG preview');
    const status = statusLine('');
    const source = h('textarea', { value: SAMPLE_SVG, spellcheck: false, rows: 10 });
    const info = h('div');
    const scale = select([['1', '1×'], ['2', '2×'], ['4', '4×'], ['8', '8×']], '2');
    let current: string | undefined;
    let size = { width: 0, height: 0 };
    let name = 'drawing';
    let generation = 0;
    // While the code is not valid SVG there is nothing to save: not the last good drawing, nor the broken code.
    const drop = () => {
      if (current) URL.revokeObjectURL(current);
      current = undefined;
      size = { width: 0, height: 0 };
      savePng.disabled = saveSvg.disabled = true;
    };

    const render = async () => {
      const mine = ++generation;
      const text = source.value.trim();
      if (!text) {
        view.hide();
        info.replaceChildren();
        drop();
        return setStatus(status, 'Paste SVG code or open a file.');
      }
      const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
      const svg = doc.documentElement;
      const problem = doc.querySelector('parsererror');
      if (problem || svg.localName !== 'svg') {
        view.hide();
        info.replaceChildren();
        drop();
        return setStatus(status, problem ? `Not valid SVG: ${parseProblem(problem)}` : 'The outermost element is not <svg>.', 'error');
      }
      // The size the picture asks for: width and height, else the viewBox, else the browser's 300 × 150.
      const box = (svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
      const length = (attr: string) => {
        const m = /^\s*([\d.]+(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i.exec(svg.getAttribute(attr) ?? '');
        const v = m ? Number(m[1]) * (PX_PER[m[2]!.toLowerCase()] ?? NaN) : NaN;
        return v > 0 ? v : undefined;
      };
      const boxed = box.length === 4 && box.every(Number.isFinite) && box[2]! > 0 && box[3]! > 0;
      const width = length('width') ?? (boxed ? (length('height') ? length('height')! * box[2]! / box[3]! : box[2]!) : 300);
      const height = length('height') ?? (boxed ? width * box[3]! / box[2]! : 150);
      const declared = `${svg.getAttribute('width') ?? 'none'} / ${svg.getAttribute('height') ?? 'none'}`;
      if (!svg.getAttribute('xmlns')) svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      svg.setAttribute('width', String(width));
      svg.setAttribute('height', String(height));
      const blob = new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' });
      const url = URL.createObjectURL(blob);
      try {
        await view.show(url, 'Preview of the SVG', { width, height });
      } catch (error) {
        URL.revokeObjectURL(url);
        if (mine === generation && !scope.done) { view.hide(); drop(); setStatus(status, (error as Error).message, 'error'); }
        return;
      }
      if (mine !== generation || scope.done) return URL.revokeObjectURL(url);
      if (current) URL.revokeObjectURL(current);
      current = url;
      size = { width, height };
      savePng.disabled = saveSvg.disabled = false;
      const all = [...svg.querySelectorAll('*')];
      const counts = new Map<string, number>();
      for (const el of all) counts.set(el.localName, (counts.get(el.localName) ?? 0) + 1);
      // The <svg> element itself counts too: <svg onload="..."> is the usual place for a handler.
      const active = [svg, ...all].filter((el) => el.localName === 'script' || [...el.attributes].some((a) => /^on/i.test(a.name))).length;
      info.replaceChildren(infoTable([
        ['Drawn size', `${+width.toFixed(2)} × ${+height.toFixed(2)} pixels`],
        ['width / height attributes', declared],
        ['viewBox', svg.getAttribute('viewBox') ?? 'none'],
        ['Code size', formatBytes(new Blob([text]).size)],
        ['Elements', `${all.length}: ${[...counts].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([tag, n]) => `${tag} ${n}`).join(', ') || 'none'}`],
        ['Scripts and event handlers', active ? `${active} found. They do not run in this preview.` : 'none'],
      ]));
      setStatus(status, 'Drawn.', 'ok');
    };
    scope.add(() => { if (current) URL.revokeObjectURL(current); });
    let pending = 0;
    scope.add(() => clearTimeout(pending));
    source.addEventListener('input', () => {
      clearTimeout(pending);
      pending = window.setTimeout(() => void render(), 300);
    });

    const savePng = button('Save as PNG', () => {
      if (!current || !size.width) return setStatus(status, 'Nothing to save yet.', 'error');
      const factor = Number(scale.value);
      const canvas = h('canvas', { width: Math.max(1, Math.round(size.width * factor)), height: Math.max(1, Math.round(size.height * factor)) });
      if (canvas.width * canvas.height > 64_000_000) return setStatus(status, 'That PNG would be too large. Pick a smaller scale.', 'error');
      canvas.getContext('2d')!.drawImage(view.image, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        if (!blob) return setStatus(status, 'The browser could not make the PNG.', 'error');
        saveBlob(blob, `${name}-${canvas.width}x${canvas.height}.png`);
        setStatus(status, `Saved a ${canvas.width} × ${canvas.height} PNG.`, 'ok');
      }, 'image/png');
    });
    const saveSvg = button('Save as SVG', () => saveBlob(new Blob([source.value], { type: 'image/svg+xml' }), `${name}.svg`));
    const picker = filePicker('Open an SVG file', '.svg,image/svg+xml', async (file) => {
      const text = await file.text();
      if (scope.done) return;
      name = file.name.replace(/\.svg$/i, '') || 'drawing';
      source.value = text;
      void render();
    }, root, 'The file is read in this page and not uploaded.');
    root.append(
      h('div', { className: 'wa-cols' },
        h('div', {}, field('SVG code', source), picker),
        h('div', {}, view.controls, view.stage, status, h('div', { className: 'wa-row end' }, field('PNG scale', scale), savePng, saveSvg))),
      info,
      h('p', { className: 'wa-note' }, 'To shrink a file or list its contents as text, use ', h('a', { href: '/svg-optimizer', textContent: 'SVG Optimizer' }), ' and ', h('a', { href: '/svg-inspector', textContent: 'SVG Inspector' }), '.'),
    );
    void render();
    return scope.dispose;
  },
};
