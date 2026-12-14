// Drawing boxes on the chosen picture, for the tools that take areas as pixel numbers (red eye, redact, pixelate,
// inpaint, crop): drag over the picture and the box is written into the form. The text fields stay for typing.
import { h } from './dom.ts';

interface Controls {
  file: HTMLInputElement;
  /** A box per line in "x,y,width,height" form (redact, red eye)… */
  regions?: HTMLTextAreaElement | HTMLInputElement;
  /** …or one rectangle in four number fields (crop). */
  rect?: { x: HTMLInputElement; y: HTMLInputElement; width: HTMLInputElement; height: HTMLInputElement };
}

type Box = [number, number, number, number];

/** The boxes typed in pixels (percent boxes are left out of the drawing). */
const typedBoxes = (text: string): Box[] => text.split(/[;\n]/).map((part) => part.split(',').map((v) => v.trim()))
  .filter((parts) => parts.length === 4 && parts.every((v) => /^\d+(\.\d+)?$/.test(v))).map((parts) => parts.map(Number) as Box);

export function regionPicker({ file, regions, rect }: Controls): HTMLElement {
  const canvas = h('canvas', { className: 'pick-canvas region-canvas', hidden: true, attrs: { 'aria-label': 'The chosen picture: drag over it to mark an area' } });
  const first = rect ? 'Choose a picture above, then drag over it to mark the area to keep.' : 'Choose a picture above, then drag over it to mark each area.';
  const hint = h('p', { className: 'hint', textContent: first });
  const undo = h('button', { type: 'button', className: 'link-btn', textContent: 'Remove the last box', hidden: true });
  const box = h('div', { className: 'pick-box' }, hint, canvas, undo);
  let picture: ImageBitmap | undefined;
  let dragging: { from: [number, number]; to: [number, number] } | undefined;
  let turn = 0;

  const current = (): Box[] => {
    if (regions) return typedBoxes(regions.value);
    const values = [rect!.x, rect!.y, rect!.width, rect!.height].map((input) => Number(input.value));
    return rect!.width.value && rect!.height.value && values.every(Number.isFinite) ? [values as Box] : [];
  };
  const draw = () => {
    if (!picture) return;
    const context = canvas.getContext('2d')!;
    context.drawImage(picture, 0, 0);
    const line = Math.max(2, Math.round(canvas.width / 300));
    const boxes = current();
    if (dragging) boxes.push(toBox(dragging.from, dragging.to));
    for (const [x, y, w, hgt] of boxes) {
      context.lineWidth = line * 2; context.strokeStyle = '#000000'; context.strokeRect(x, y, w, hgt);
      context.lineWidth = line; context.strokeStyle = '#ff8a4c'; context.strokeRect(x, y, w, hgt);
    }
    undo.hidden = !regions || current().length === 0;
  };
  const toBox = (a: [number, number], b: [number, number]): Box =>
    [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];

  const show = async () => {
    const chosen = file.files?.[0];
    const mine = ++turn;
    picture?.close();
    picture = undefined;
    if (!chosen) { canvas.hidden = true; hint.textContent = first; undo.hidden = true; return; }
    try {
      const bitmap = await createImageBitmap(chosen);
      if (mine !== turn) return bitmap.close();
      picture = bitmap;
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.hidden = false;
      hint.textContent = `${canvas.width} x ${canvas.height} pixels. Drag over the picture to mark ${rect ? 'the area to keep' : 'an area; each drag adds a box'}.`;
      draw();
    } catch {
      if (mine !== turn) return;
      canvas.hidden = true;
      hint.textContent = 'This browser could not show that picture here; type the numbers instead.';
    }
  };
  file.addEventListener('change', () => void show());
  if (file.files?.length) void show();
  (regions ?? rect?.width)?.addEventListener('input', draw);

  // A point on the picture, in its own pixels, measured inside the border.
  const at = (event: PointerEvent): [number, number] => {
    const r = canvas.getBoundingClientRect();
    const px = ((event.clientX - r.left - canvas.clientLeft) * canvas.width) / canvas.clientWidth;
    const py = ((event.clientY - r.top - canvas.clientTop) * canvas.height) / canvas.clientHeight;
    return [Math.round(Math.min(canvas.width, Math.max(0, px))), Math.round(Math.min(canvas.height, Math.max(0, py)))];
  };
  canvas.addEventListener('pointerdown', (event) => {
    if (!picture) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    dragging = { from: at(event), to: at(event) };
  });
  canvas.addEventListener('pointermove', (event) => { if (dragging) { dragging.to = at(event); draw(); } });
  const finish = (event: PointerEvent) => {
    if (!dragging) return;
    const [x, y, w, hgt] = toBox(dragging.from, at(event));
    dragging = undefined;
    // A click without a drag is no box.
    if (w >= 2 && hgt >= 2) {
      const put = (input: HTMLInputElement | HTMLTextAreaElement, value: string) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
      if (regions) put(regions, [regions.value.trim(), `${x},${y},${w},${hgt}`].filter(Boolean).join('\n'));
      else { put(rect!.x, String(x)); put(rect!.y, String(y)); put(rect!.width, String(w)); put(rect!.height, String(hgt)); }
    }
    draw();
  };
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', () => { dragging = undefined; draw(); });
  undo.addEventListener('click', () => {
    if (!regions) return;
    const lines = regions.value.split(/[;\n]/).map((line) => line.trim()).filter(Boolean);
    regions.value = lines.slice(0, -1).join('\n');
    regions.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return box;
}
