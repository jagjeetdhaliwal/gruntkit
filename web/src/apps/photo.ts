import { photoEditorMeta } from './meta.ts';
// Photo editor. The picture is edited through a stack of plain settings
// (photo-stack.ts), never by changing pixels in place, so every step can be
// undone and the full-size picture is only computed when it is exported.
// The preview works on a smaller copy; both run in a Worker when the browser
// allows it, and in the page otherwise.
import type { WebApp } from './types.ts';
import { Scope, button, check, field, filePicker, formatBytes, h, note, numberInput, rangeInput, readNumber, row, select, setStatus, statusLine, uid } from './dom.ts';
import { NEUTRAL, PRESETS, createPhotoHost, geometrySize, insideRotated, outputSize, type EditState, type Rect, type Reply, type Request } from './photo-stack.ts';
import './editors.css';

/** Longest side of the copy the preview is computed from. */
const PREVIEW_SIDE = 1600;
const FORMATS = [['png', 'PNG'], ['jpeg', 'JPEG'], ['webp', 'WebP'], ['avif', 'AVIF']] as const;
type Format = (typeof FORMATS)[number][0];

const RATIOS = [
  ['free', 'Free'], ['original', 'Original'], ['1:1', '1:1 square'], ['4:3', '4:3'], ['3:4', '3:4'], ['3:2', '3:2'], ['2:3', '2:3'],
  ['16:9', '16:9'], ['9:16', '9:16'], ['4:5', '4:5'], ['5:4', '5:4'],
] as const;

type Slider = 'exposure' | 'brightness' | 'contrast' | 'saturation' | 'temperature' | 'vignette' | 'blur' | 'sharpen';
const SLIDERS: readonly { key: Slider; label: string; min: number; max: number; step: number; hint: string }[] = [
  { key: 'exposure', label: 'Exposure (stops)', min: -3, max: 3, step: 0.05, hint: 'Each channel is multiplied by 2 to this power.' },
  { key: 'brightness', label: 'Brightness', min: -100, max: 100, step: 1, hint: 'Adds this percentage of full scale.' },
  { key: 'contrast', label: 'Contrast', min: -100, max: 100, step: 1, hint: 'Scales values about mid-grey.' },
  { key: 'saturation', label: 'Saturation', min: -100, max: 100, step: 1, hint: '-100 is grey, 100 doubles the colour.' },
  { key: 'temperature', label: 'Temperature', min: -100, max: 100, step: 1, hint: 'Negative is cooler (bluer), positive warmer.' },
  { key: 'vignette', label: 'Vignette', min: 0, max: 100, step: 1, hint: 'Darkens the corners.' },
  { key: 'blur', label: 'Blur (pixels)', min: 0, max: 50, step: 0.1, hint: 'Gaussian blur radius in pixels of the exported picture.' },
  { key: 'sharpen', label: 'Sharpen', min: 0, max: 300, step: 1, hint: 'Percentage of a standard 3 × 3 sharpening kernel.' },
];

/** Named looks: a filter preset with some slider values. */
const LOOKS: readonly { name: string; set: Partial<EditState> }[] = [
  { name: 'Vivid', set: { preset: 'none', contrast: 15, saturation: 35, vignette: 0 } },
  { name: 'Matte', set: { preset: 'none', contrast: -20, brightness: 6, saturation: -15 } },
  { name: 'Black and white', set: { preset: 'grayscale', contrast: 15, saturation: 0 } },
  { name: 'Noir', set: { preset: 'noir', vignette: 45 } },
  { name: 'Vintage', set: { preset: 'vintage', vignette: 30, temperature: 15 } },
  { name: 'Warm', set: { preset: 'none', temperature: 45, saturation: 10 } },
  { name: 'Cool', set: { preset: 'none', temperature: -45 } },
];

const COLOUR_KEYS = ['exposure', 'brightness', 'contrast', 'saturation', 'temperature', 'vignette', 'blur', 'sharpen', 'preset'] as const;

const same = (a: EditState, b: EditState) => JSON.stringify(a) === JSON.stringify(b);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function parseRatio(value: string, width: number, height: number): number | null {
  if (value === 'free') return null;
  if (value === 'original') return width / height;
  const [a, b] = value.split(':').map(Number);
  return a! / b!;
}

/** The largest centred rectangle with this aspect ratio inside a width × height picture (as image-crop computes it). */
function largest(ratio: number, width: number, height: number): Rect {
  const wide = width / height > ratio;
  const w = wide ? Math.max(1, Math.min(width, Math.round(height * ratio))) : width;
  const hgt = wide ? height : Math.max(1, Math.min(height, Math.round(width / ratio)));
  return { x: Math.floor((width - w) / 2), y: Math.floor((height - hgt) / 2), width: w, height: hgt };
}

/** What the editor says when its Worker stops without answering (its code did not arrive, or the browser ended it). */
export const EDITOR_STOPPED = 'The photo editor stopped before it finished. Reload the page to go on editing.';

/**
 * Talks to the edit host, in a Worker if one can be started. `onStopped` is called if the Worker fails outside any
 * request it can answer for: whatever was asked of it then gets no answer, and the page must not wait for one.
 */
function startHost(onReply: (reply: Reply) => void, onStopped: () => void): { send(request: Request, transfer?: Transferable[]): void; stop(): void; inWorker: boolean } {
  try {
    const worker = new Worker(new URL('./photo-worker.ts', import.meta.url), { type: 'module' });
    // Once stopped it answers nothing more, so each later request is told so at once.
    let stopped = false;
    worker.onmessage = (event: MessageEvent<Reply>) => onReply(event.data);
    worker.onerror = (event) => { event.preventDefault(); stopped = true; onStopped(); };
    return {
      send: (request, transfer = []) => { if (stopped) queueMicrotask(onStopped); else worker.postMessage(request, transfer); },
      stop: () => worker.terminate(),
      inWorker: true,
    };
  } catch {
    const handle = createPhotoHost((reply) => queueMicrotask(() => onReply(reply)));
    let stopped = false;
    return { send: (request) => { if (!stopped) void handle(request); }, stop: () => { stopped = true; }, inWorker: false };
  }
}

export const photoEditor: WebApp = {
  ...photoEditorMeta,
  mount(root) {
    const scope = new Scope();
    const status = statusLine('Choose an image, drop one here, or paste one from the clipboard.');
    root.classList.add('ph-app');

    // ------------------------------------------------------------ state
    let full = { width: 0, height: 0 };
    let name = 'photo';
    /** The file's own name, without the extension, for the status line. */
    let shownName = 'photo';
    let exportFormat: Format = 'jpeg';
    let state: EditState = { ...NEUTRAL };
    let committed: EditState = { ...NEUTRAL };
    const undo: EditState[] = [];
    const redo: EditState[] = [];
    let cropping = false;
    let comparing = false;
    let zoom = 1;
    let fitted = true;
    let ready = false;
    let rendered: { before: ImageBitmap; after: ImageBitmap; uncropped: boolean } | null = null;
    let exportUrl: string | null = null;

    // ------------------------------------------------------------ host
    let sequence = 0;
    let inFlight = 0;
    let queued = false;
    let exportId = 0;
    const host = startHost((reply) => {
      if (scope.done) return;
      switch (reply.type) {
        case 'loaded':
          full = { width: reply.width, height: reply.height };
          ready = true;
          editing.hidden = false;
          fitted = true;
          syncControls();
          requestRender();
          setStatus(status, `Opened ${shownName}: ${full.width} × ${full.height} pixels. ${host.inWorker ? '' : 'Edits run in the page because a Worker could not be started. '}`, 'ok');
          break;
        case 'rendered':
          if (reply.id !== inFlight) { reply.before.close(); reply.after.close(); break; }
          inFlight = 0;
          if (rendered) { rendered.before.close(); rendered.after.close(); }
          rendered = { before: reply.before, after: reply.after, uncropped: renderedUncropped };
          draw();
          if (queued) { queued = false; requestRender(); }
          break;
        case 'progress':
          if (reply.id === exportId) setStatus(status, `Exporting at full size: ${reply.label} (step ${reply.step} of ${reply.total})…`);
          break;
        case 'exported': {
          if (reply.id !== exportId) break;
          exportButton.disabled = false;
          if (exportUrl) URL.revokeObjectURL(exportUrl);
          exportUrl = URL.createObjectURL(reply.blob);
          const format = exportFormat;
          const file = `${name}-edited.${format === 'jpeg' ? 'jpg' : format}`;
          exportResult.replaceChildren(
            h('a', { href: exportUrl, download: file, className: 'btn primary ph-download', textContent: `Download ${file}` }),
            h('span', { className: 'ph-size', textContent: `${reply.width} × ${reply.height} ${format.toUpperCase()}, ${formatBytes(reply.blob.size)} (${reply.blob.size.toLocaleString('en')} bytes)` }));
          exportResult.dataset.width = String(reply.width);
          exportResult.dataset.height = String(reply.height);
          setStatus(status, `Exported ${reply.width} × ${reply.height} in ${Math.round(reply.ms)} ms: ${formatBytes(reply.blob.size)}.`, 'ok');
          break;
        }
        case 'error':
          if (reply.id === exportId && exportId) exportButton.disabled = false;
          if (reply.id === inFlight) inFlight = 0;
          setStatus(status, reply.id === 0 ? `Could not open the image: ${reply.message}` : reply.message, 'error');
          break;
      }
    }, () => {
      if (scope.done) return;
      inFlight = 0;
      exportId = 0;
      exportButton.disabled = false;
      setStatus(status, EDITOR_STOPPED, 'error');
    });
    scope.add(() => host.stop());
    scope.add(() => { if (rendered) { rendered.before.close(); rendered.after.close(); } });
    scope.add(() => { if (exportUrl) URL.revokeObjectURL(exportUrl); });

    let renderedUncropped = false;
    const requestRender = () => {
      if (!ready) return;
      if (inFlight) { queued = true; return; }
      inFlight = ++sequence;
      renderedUncropped = cropping;
      host.send({ type: 'render', id: inFlight, state, uncropped: cropping });
    };

    // ------------------------------------------------------------ stage
    const canvas = h('canvas', { className: 'ph-canvas', width: 1, height: 1, attrs: { role: 'img', 'aria-label': 'Edited picture' } });
    const cropBox = h('div', { className: 'ph-crop', tabIndex: 0, hidden: true, attrs: { role: 'group', 'aria-label': 'Crop rectangle. Drag it or its handles; arrow keys move it, Shift with arrows moves 10 pixels, Alt with arrows resizes.' } });
    const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
    type Handle = (typeof HANDLES)[number] | 'move';
    for (const handle of HANDLES) cropBox.append(h('span', { className: `ph-handle ph-${handle}`, attrs: { 'data-handle': handle, 'aria-hidden': 'true' } }));
    const sheet = h('div', { className: 'ph-sheet' }, canvas, cropBox);
    const stage = h('div', { className: 'ph-stage', tabIndex: 0, attrs: { role: 'region', 'aria-label': 'Picture. Plus and minus zoom, 0 fits.' } }, sheet);
    const zoomReadout = h('span', { className: 'ph-zoom', attrs: { 'aria-live': 'off' } });

    /** Size, in pixels of the full picture, of what the stage shows. */
    const shownSize = () => (rendered?.uncropped ? geometrySize(full.width, full.height, state) : outputSize(full.width, full.height, state));

    const draw = () => {
      if (!rendered) return;
      const bitmap = comparing ? rendered.before : rendered.after;
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
      canvas.setAttribute('aria-label', comparing ? 'Picture before the colour adjustments' : 'Edited picture');
      layout();
    };
    const layout = () => {
      if (!rendered) return;
      const size = shownSize();
      if (fitted) {
        const room = Math.max(120, stage.clientWidth - 26);
        const tall = Math.max(160, Math.min(window.innerHeight * 0.7, 900));
        zoom = Math.min(1, room / size.width, tall / size.height);
      }
      const width = Math.max(1, Math.round(size.width * zoom));
      const height = Math.max(1, Math.round(size.height * zoom));
      sheet.style.width = `${width}px`;
      sheet.style.height = `${height}px`;
      zoomReadout.textContent = `${Math.round(zoom * 100)}%`;
      placeCrop();
    };
    const setZoom = (value: number) => {
      fitted = false;
      zoom = clamp(value, 0.02, 8);
      layout();
    };
    scope.on(window, 'resize', () => { if (fitted) layout(); });
    scope.on(stage, 'keydown', (event: KeyboardEvent) => {
      if (event.target !== stage) return;
      if (event.key === '+' || event.key === '=') { setZoom(zoom * 1.25); event.preventDefault(); }
      else if (event.key === '-') { setZoom(zoom / 1.25); event.preventDefault(); }
      else if (event.key === '0') { fitted = true; layout(); event.preventDefault(); }
    });

    // ------------------------------------------------------------ history
    const syncHistory = () => {
      undoButton.disabled = undo.length === 0;
      redoButton.disabled = redo.length === 0;
      resetButton.disabled = same(state, NEUTRAL);
    };
    /** Change the settings. `commit` records an undo step; slider drags record one step when released. */
    const change = (next: EditState, commit = true) => {
      if (!same(next, state)) staleExport();
      state = next;
      if (commit && !same(state, committed)) {
        undo.push(committed);
        if (undo.length > 200) undo.shift();
        redo.length = 0;
        committed = state;
      }
      syncControls();
      requestRender();
    };
    const commitPending = () => change(state, true);
    const travel = (from: EditState[], to: EditState[]) => {
      const target = from.pop();
      if (!target) return;
      to.push(committed);
      state = committed = target;
      staleExport();
      syncControls();
      requestRender();
    };
    const undoButton = button('Undo', () => travel(undo, redo));
    const redoButton = button('Redo', () => travel(redo, undo));
    const resetButton = button('Reset all', () => { cropping = false; change({ ...NEUTRAL }); setStatus(status, 'All edits removed. Undo brings them back.'); });
    undoButton.title = 'Undo (Ctrl+Z or Cmd+Z)';
    redoButton.title = 'Redo (Ctrl+Shift+Z, Cmd+Shift+Z or Ctrl+Y)';
    const compareButton = button('Compare with original', () => {
      comparing = !comparing;
      compareButton.setAttribute('aria-pressed', String(comparing));
      draw();
    });
    compareButton.setAttribute('aria-pressed', 'false');
    compareButton.title = 'Shows the picture with crop and rotation but without colour adjustments (key: \\)';

    scope.on(root, 'keydown', (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      const typing = target instanceof HTMLInputElement && target.type !== 'range' && target.type !== 'checkbox' && target.type !== 'file';
      const mod = event.ctrlKey || event.metaKey;
      if (!ready || typing) return;
      if (mod && event.key.toLowerCase() === 'z') { travel(event.shiftKey ? redo : undo, event.shiftKey ? undo : redo); event.preventDefault(); }
      else if (mod && event.key.toLowerCase() === 'y') { travel(redo, undo); event.preventDefault(); }
      else if (!mod && event.key === '\\') { compareButton.click(); event.preventDefault(); }
    });

    // ------------------------------------------------------------ geometry
    /** Geometry of the turned picture before straightening, used for the straighten crop. */
    const turnedSize = (s: EditState) => (s.turns % 2 === 1 ? { width: full.height, height: full.width } : { ...full });
    const fitResize = (s: EditState): EditState => {
      if (!s.resize) return s;
      const size = outputSize(full.width, full.height, { ...s, resize: null });
      const width = Math.min(s.resize.width, 20000);
      return { ...s, resize: { width, height: Math.max(1, Math.round(width * size.height / size.width)) } };
    };
    /** Turn the picture as it is seen a quarter turn clockwise (direction 1) or anticlockwise (-1); the crop turns with it. */
    const turn = (direction: 1 | -1) => {
      const before = geometrySize(full.width, full.height, state);
      const turns = (state.turns + (state.mirror ? -direction : direction) + 4) % 4;
      let crop = state.crop;
      if (crop) {
        crop = direction === 1
          ? { x: before.height - crop.y - crop.height, y: crop.x, width: crop.height, height: crop.width }
          : { x: crop.y, y: before.width - crop.x - crop.width, width: crop.height, height: crop.width };
      }
      const resize = state.resize ? { width: state.resize.height, height: state.resize.width } : null;
      change({ ...state, turns, crop, resize });
    };
    const flip = (vertical: boolean) => {
      const size = geometrySize(full.width, full.height, state);
      let crop = state.crop;
      if (crop) crop = vertical ? { ...crop, y: size.height - crop.y - crop.height } : { ...crop, x: size.width - crop.x - crop.width };
      // A vertical flip is a half turn and a mirror; mirroring also reverses the straightening angle.
      change({ ...state, mirror: !state.mirror, turns: vertical ? (state.turns + 2) % 4 : state.turns, straighten: state.straighten === 0 ? 0 : -state.straighten, crop });
    };
    const autoCrop = check('Crop away the empty corners', true);
    const straightenTo = (angle: number, commit: boolean) => {
      const turned = turnedSize(state);
      const next: EditState = { ...state, straighten: angle };
      next.crop = angle !== 0 && autoCrop.input.checked ? insideRotated(turned.width, turned.height, angle) : angle === 0 && !state.straighten ? state.crop : null;
      change(fitResize(next), commit);
    };

    // ------------------------------------------------------------ crop
    const ratioSelect = select(RATIOS, 'free');
    const cropFields = { x: numberInput(0, 0, 100000), y: numberInput(0, 0, 100000), width: numberInput(1, 1, 100000), height: numberInput(1, 1, 100000) };
    const cropButton = button('Draw crop', () => setCropping(!cropping));
    cropButton.setAttribute('aria-pressed', 'false');
    const clearCrop = button('Remove crop', () => { setCropping(false); change(fitResize({ ...state, crop: null })); });

    const space = () => geometrySize(full.width, full.height, state);
    const currentCrop = (): Rect => state.crop ?? { x: 0, y: 0, ...space() };
    const ratioValue = () => { const s = space(); return parseRatio(ratioSelect.value, s.width, s.height); };
    const setCrop = (rect: Rect, commit: boolean) => {
      const s = space();
      const x = clamp(Math.round(rect.x), 0, s.width - 1);
      const y = clamp(Math.round(rect.y), 0, s.height - 1);
      const crop = { x, y, width: clamp(Math.round(rect.width), 1, s.width - x), height: clamp(Math.round(rect.height), 1, s.height - y) };
      const whole = crop.x === 0 && crop.y === 0 && crop.width === s.width && crop.height === s.height;
      change(fitResize({ ...state, crop: whole ? null : crop }), commit);
    };
    function setCropping(on: boolean) {
      cropping = on;
      cropButton.setAttribute('aria-pressed', String(on));
      cropButton.textContent = on ? 'Done cropping' : 'Draw crop';
      requestRender();
      if (on) setStatus(status, 'Drag the rectangle or its handles, or type the numbers. Press Done cropping to see the result.');
      else if (ready) { const out = outputSize(full.width, full.height, state); setStatus(status, `Cropping done. Export will be ${out.width} × ${out.height}.`); }
    }
    ratioSelect.addEventListener('change', () => {
      const ratio = ratioValue();
      if (ratio === null) return;
      const s = space();
      setCrop(largest(ratio, s.width, s.height), true);
    });
    for (const [key, input] of Object.entries(cropFields) as [keyof Rect, HTMLInputElement][]) {
      input.addEventListener('change', () => {
        const rect = { ...currentCrop(), [key]: readNumber(input, currentCrop()[key], 0, 100000) };
        const ratio = ratioValue();
        if (ratio !== null && key === 'width') rect.height = rect.width / ratio;
        if (ratio !== null && key === 'height') rect.width = rect.height * ratio;
        setCrop(rect, true);
      });
    }

    const placeCrop = () => {
      const show = cropping && rendered?.uncropped === true;
      cropBox.hidden = !show;
      sheet.classList.toggle('ph-cropping', show);
      if (!show) return;
      const s = space();
      const rect = currentCrop();
      const kx = sheet.clientWidth / s.width;
      const ky = sheet.clientHeight / s.height;
      Object.assign(cropBox.style, { left: `${rect.x * kx}px`, top: `${rect.y * ky}px`, width: `${rect.width * kx}px`, height: `${rect.height * ky}px` });
    };

    let drag: { handle: Handle; start: { x: number; y: number }; rect: Rect; pointer: number } | null = null;
    const toImage = (event: PointerEvent) => {
      const box = sheet.getBoundingClientRect();
      const s = space();
      return { x: (event.clientX - box.left) * s.width / box.width, y: (event.clientY - box.top) * s.height / box.height };
    };
    /** The crop for a drag of `handle` to point `p`, keeping a fixed ratio when one is chosen. */
    const dragged = (handle: Handle, from: Rect, p: { x: number; y: number }, start: { x: number; y: number }): Rect => {
      const s = space();
      if (handle === 'move') {
        return { ...from, x: clamp(from.x + p.x - start.x, 0, s.width - from.width), y: clamp(from.y + p.y - start.y, 0, s.height - from.height) };
      }
      const px = clamp(p.x, 0, s.width);
      const py = clamp(p.y, 0, s.height);
      let left = from.x;
      let top = from.y;
      let right = from.x + from.width;
      let bottom = from.y + from.height;
      if (handle.includes('w')) left = Math.min(px, right - 1);
      if (handle.includes('e')) right = Math.max(px, left + 1);
      if (handle.includes('n')) top = Math.min(py, bottom - 1);
      if (handle.includes('s')) bottom = Math.max(py, top + 1);
      const ratio = ratioValue();
      if (ratio === null) return { x: left, y: top, width: right - left, height: bottom - top };
      // Fixed ratio: the opposite side (or corner) stays put.
      const horizontal = handle.includes('e') || handle.includes('w');
      const vertical = handle.includes('n') || handle.includes('s');
      let width = right - left;
      let height = bottom - top;
      if (horizontal && vertical) width = Math.max(width, height * ratio);
      else if (vertical) width = height * ratio;
      const anchorX = handle.includes('w') ? from.x + from.width : handle.includes('e') ? from.x : from.x + from.width / 2;
      const anchorY = handle.includes('n') ? from.y + from.height : handle.includes('s') ? from.y : from.y + from.height / 2;
      const roomX = handle.includes('w') ? anchorX : handle.includes('e') ? s.width - anchorX : 2 * Math.min(anchorX, s.width - anchorX);
      const roomY = handle.includes('n') ? anchorY : handle.includes('s') ? s.height - anchorY : 2 * Math.min(anchorY, s.height - anchorY);
      width = Math.max(1, Math.min(width, roomX, roomY * ratio));
      height = width / ratio;
      const x = handle.includes('w') ? anchorX - width : handle.includes('e') ? anchorX : anchorX - width / 2;
      const y = handle.includes('n') ? anchorY - height : handle.includes('s') ? anchorY : anchorY - height / 2;
      return { x, y, width, height };
    };
    cropBox.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      const handle = ((event.target as HTMLElement).dataset.handle ?? 'move') as Handle;
      drag = { handle, start: toImage(event), rect: currentCrop(), pointer: event.pointerId };
      cropBox.setPointerCapture(event.pointerId);
      cropBox.focus({ preventScroll: true });
      event.preventDefault();
    });
    cropBox.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.pointer) return;
      setCrop(dragged(drag.handle, drag.rect, toImage(event), drag.start), false);
    });
    const endDrag = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointer) return;
      drag = null;
      commitPending();
    };
    cropBox.addEventListener('pointerup', endDrag);
    cropBox.addEventListener('pointercancel', endDrag);
    cropBox.addEventListener('keydown', (event) => {
      const step = event.shiftKey ? 10 : 1;
      const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      const move = moves[event.key];
      if (!move) return;
      event.preventDefault();
      const rect = currentCrop();
      const s = space();
      if (event.altKey) {
        const ratio = ratioValue();
        let width = rect.width + move[0];
        let height = rect.height + move[1];
        if (ratio !== null) { if (move[0]) height = width / ratio; else width = height * ratio; }
        if (width > s.width - rect.x || height > s.height - rect.y) return;
        setCrop({ ...rect, width, height }, true);
      } else setCrop({ ...rect, x: clamp(rect.x + move[0], 0, s.width - rect.width), y: clamp(rect.y + move[1], 0, s.height - rect.height) }, true);
    });

    // ------------------------------------------------------------ straighten
    const angleRange = rangeInput(0, -45, 45, 0.1);
    const angleNumber = numberInput(0, -45, 45, 'any');
    angleRange.id = uid();
    angleRange.setAttribute('aria-label', 'Straighten angle in degrees');
    angleRange.addEventListener('input', () => straightenTo(Number(angleRange.value), false));
    angleRange.addEventListener('change', commitPending);
    angleNumber.addEventListener('change', () => straightenTo(readNumber(angleNumber, state.straighten, -45, 45), true));
    autoCrop.input.addEventListener('change', () => straightenTo(state.straighten, true));

    // ------------------------------------------------------------ resize
    const resizeWidth = numberInput(1, 1, 20000);
    const resizeHeight = numberInput(1, 1, 20000);
    const keepRatio = check('Keep the aspect ratio', true);
    const applyResize = (from: 'width' | 'height') => {
      const natural = outputSize(full.width, full.height, { ...state, resize: null });
      let width = Math.round(readNumber(resizeWidth, natural.width, 1, 20000));
      let height = Math.round(readNumber(resizeHeight, natural.height, 1, 20000));
      if (keepRatio.input.checked) {
        if (from === 'width') height = Math.max(1, Math.round(width * natural.height / natural.width));
        else width = Math.max(1, Math.round(height * natural.width / natural.height));
      }
      if (width * height > 100_000_000) { setStatus(status, 'That size is over 100 megapixels; choose a smaller one.', 'error'); syncControls(); return; }
      change({ ...state, resize: width === natural.width && height === natural.height ? null : { width, height } });
    };
    resizeWidth.addEventListener('change', () => applyResize('width'));
    resizeHeight.addEventListener('change', () => applyResize('height'));
    const halfSize = button('50%', () => {
      const natural = outputSize(full.width, full.height, { ...state, resize: null });
      change({ ...state, resize: { width: Math.max(1, Math.round(natural.width / 2)), height: Math.max(1, Math.round(natural.height / 2)) } });
    });
    const noResize = button('Original size', () => change({ ...state, resize: null }));

    // ------------------------------------------------------------ adjustments
    const sliderInputs = new Map<Slider, { range: HTMLInputElement; number: HTMLInputElement }>();
    const sliderFields = SLIDERS.map((spec) => {
      const range = rangeInput(0, spec.min, spec.max, spec.step);
      const number = numberInput(0, spec.min, spec.max, spec.step === 1 ? 1 : 'any');
      range.setAttribute('aria-label', `${spec.label} slider`);
      sliderInputs.set(spec.key, { range, number });
      range.addEventListener('input', () => change({ ...state, [spec.key]: Number(range.value) }, false));
      range.addEventListener('change', commitPending);
      number.addEventListener('change', () => change({ ...state, [spec.key]: readNumber(number, state[spec.key], spec.min, spec.max) }));
      range.addEventListener('dblclick', () => change({ ...state, [spec.key]: 0 }));
      const box = field(spec.label, number, spec.hint);
      box.classList.add('ph-slider');
      box.insertBefore(range, number);
      return box;
    });
    const presetSelect = select(PRESETS.map((preset) => [preset, preset === 'none' ? 'None' : preset[0]!.toUpperCase() + preset.slice(1)] as const), 'none');
    presetSelect.addEventListener('change', () => change({ ...state, preset: presetSelect.value }));
    const looks = h('div', { className: 'ph-looks', attrs: { role: 'group', 'aria-label': 'Named looks' } },
      ...LOOKS.map((look) => button(look.name, () => {
        const reset = Object.fromEntries(COLOUR_KEYS.map((key) => [key, NEUTRAL[key]]));
        change({ ...state, ...reset, ...look.set });
        setStatus(status, `Applied the ${look.name} look. Every slider can still be changed.`);
      })),
      button('No adjustments', () => change({ ...state, ...Object.fromEntries(COLOUR_KEYS.map((key) => [key, NEUTRAL[key]])) })));

    // ------------------------------------------------------------ export
    const formatSelect = select(FORMATS, 'jpeg');
    const quality = rangeInput(90, 1, 100, 1);
    const qualityNumber = numberInput(90, 1, 100);
    quality.setAttribute('aria-label', 'Quality slider');
    quality.addEventListener('input', () => { qualityNumber.value = quality.value; staleExport(); });
    qualityNumber.addEventListener('change', () => { quality.value = String(Math.round(readNumber(qualityNumber, 90, 1, 100))); qualityNumber.value = quality.value; staleExport(); });
    const syncQuality = () => { quality.disabled = qualityNumber.disabled = formatSelect.value === 'png'; };
    formatSelect.addEventListener('change', () => { syncQuality(); staleExport(); });
    syncQuality();
    const exportResult = h('div', { className: 'ph-export-result' });
    /** An export no longer matches once the picture or its format changes: take the link away. */
    function staleExport() {
      exportResult.replaceChildren();
      if (exportId && exportButton.disabled) {
        // An export still running would come back out of date: drop it.
        exportId = 0;
        exportButton.disabled = false;
        setStatus(status, 'Export stopped because the picture changed. Export again when ready.');
      }
    }
    const exportButton = button('Export at full size', () => {
      if (!ready) return;
      exportId = ++sequence;
      exportButton.disabled = true;
      exportResult.replaceChildren();
      const size = outputSize(full.width, full.height, state);
      setStatus(status, `Exporting ${size.width} × ${size.height}…`);
      exportFormat = formatSelect.value as Format;
      host.send({ type: 'export', id: exportId, state, format: exportFormat, quality: Number(quality.value) });
    }, 'primary');

    // ------------------------------------------------------------ syncing
    const sizeLine = h('p', { className: 'ph-dims', attrs: { 'aria-live': 'polite' } });
    function syncControls() {
      for (const spec of SLIDERS) {
        const pair = sliderInputs.get(spec.key)!;
        const value = String(state[spec.key]);
        if (pair.range !== document.activeElement) pair.range.value = value;
        if (pair.number !== document.activeElement || pair.number.value !== value) pair.number.value = value;
      }
      presetSelect.value = state.preset;
      if (angleRange !== document.activeElement) angleRange.value = String(state.straighten);
      angleNumber.value = String(state.straighten);
      const rect = currentCrop();
      cropFields.x.value = String(rect.x);
      cropFields.y.value = String(rect.y);
      cropFields.width.value = String(rect.width);
      cropFields.height.value = String(rect.height);
      const out = outputSize(full.width, full.height, state);
      resizeWidth.value = String(out.width);
      resizeHeight.value = String(out.height);
      sizeLine.textContent = full.width ? `Original ${full.width} × ${full.height}. Export will be ${out.width} × ${out.height}.` : '';
      syncHistory();
    }

    // ------------------------------------------------------------ opening
    const open = async (file: Blob, label: string) => {
      if (!file.type.startsWith('image/') && file.type !== '') { setStatus(status, `${label} is not an image.`, 'error'); return; }
      setStatus(status, `Opening ${label}…`);
      let bitmap: ImageBitmap;
      try {
        bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      } catch {
        setStatus(status, `${label}: this browser cannot decode it as an image.`, 'error');
        return;
      }
      if (scope.done) { bitmap.close(); return; }
      if (bitmap.width * bitmap.height > 100_000_000) { bitmap.close(); setStatus(status, `${label} is over 100 megapixels, which is more than this editor handles.`, 'error'); return; }
      shownName = label.replace(/\.[^.]+$/, '') || 'photo';
      name = shownName.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '') || 'photo';
      ready = false;
      state = committed = { ...NEUTRAL };
      undo.length = redo.length = 0;
      cropping = false;
      cropButton.setAttribute('aria-pressed', 'false');
      cropButton.textContent = 'Draw crop';
      exportResult.replaceChildren();
      ratioSelect.value = 'free';
      host.send({ type: 'load', bitmap, previewSide: PREVIEW_SIDE }, [bitmap]);
    };
    scope.on(document, 'paste', (event: ClipboardEvent) => {
      const file = [...(event.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (file) { event.preventDefault(); void open(file, file.name || 'pasted.png'); }
    });

    // ------------------------------------------------------------ layout
    const group = (title: string, ...children: (Node | string)[]) => h('section', { className: 'ph-group', attrs: { 'aria-label': title } }, h('h3', { textContent: title }), ...children);
    const editing = h('div', { className: 'ph-layout', hidden: true },
      h('div', { className: 'ph-main' },
        h('div', { className: 'ph-toolbar', attrs: { role: 'toolbar', 'aria-label': 'Edit history and view' } },
          undoButton, redoButton, resetButton, compareButton,
          button('Zoom out', () => setZoom(zoom / 1.25)), button('Zoom in', () => setZoom(zoom * 1.25)),
          button('Fit', () => { fitted = true; layout(); }), button('100%', () => setZoom(1)), zoomReadout),
        stage, sizeLine),
      h('div', { className: 'ph-side' },
        group('Crop',
          field('Aspect ratio', ratioSelect),
          h('div', { className: 'ph-btns2' }, cropButton, clearCrop),
          h('div', { className: 'ph-grid4' }, field('Left (x)', cropFields.x), field('Top (y)', cropFields.y), field('Width', cropFields.width), field('Height', cropFields.height))),
        group('Rotate and flip',
          h('div', { className: 'ph-btns2' }, button('Rotate left', () => turn(-1)), button('Rotate right', () => turn(1)), button('Flip horizontal', () => flip(false)), button('Flip vertical', () => flip(true))),
          (() => { const box = field('Straighten (degrees)', angleNumber, 'From -45 to 45. The canvas grows to hold the turned picture.'); box.classList.add('ph-slider'); box.insertBefore(angleRange, angleNumber); return box; })(),
          autoCrop.el),
        group('Resize',
          h('div', { className: 'ph-grid2' }, field('Width (pixels)', resizeWidth), field('Height (pixels)', resizeHeight)),
          keepRatio.el,
          h('div', { className: 'ph-btns2' }, halfSize, noResize)),
        group('Adjust', ...sliderFields),
        group('Looks', field('Filter', presetSelect), looks),
        group('Export',
          h('div', { className: 'ph-grid2' }, field('Format', formatSelect), field('Quality', qualityNumber)),
          quality,
          row(exportButton),
          exportResult,
          note('PNG is lossless and keeps transparency. JPEG has no transparency, so transparent areas become white.'))));

    root.append(
      filePicker('Image', 'image/*', (file) => void open(file, file.name), root, 'Choose, drop or paste a PNG, JPEG, WebP, GIF (first frame) or AVIF. The file stays in this page and is not uploaded.'),
      status,
      editing,
      note('The preview is computed from a copy at most 1600 pixels on its longest side; the export applies the same edits to the full picture with the same code as the image-crop, image-rotate, image-resize, image-effects and compose-filters tools. Sharpening is a 3 × 3 kernel, so on a large picture the smaller preview only approximates it.'),
    );
    syncControls();
    return scope.dispose;
  },
};
