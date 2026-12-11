// The colour picker's own addition to its tool page: the chosen picture drawn at
// full size, where a click fills in x and y and runs the tool for that pixel.
import { h } from './dom.ts';

interface Controls {
  file: HTMLInputElement;
  x: HTMLInputElement;
  y: HTMLInputElement;
  form: HTMLFormElement;
}

export function pixelPicker({ file, x, y, form }: Controls): HTMLElement {
  const canvas = h('canvas', { className: 'pick-canvas', hidden: true, attrs: { 'aria-label': 'Picture to pick a colour from: click a point' } });
  const hint = h('p', { className: 'hint', textContent: 'Choose a picture above, then click it to read that pixel.' });
  const box = h('div', { className: 'pick-box' }, hint, canvas);
  let turn = 0;

  const show = async () => {
    const chosen = file.files?.[0];
    const mine = ++turn;
    if (!chosen) { canvas.hidden = true; hint.textContent = 'Choose a picture above, then click it to read that pixel.'; return; }
    try {
      const bitmap = await createImageBitmap(chosen);
      if (mine !== turn) return bitmap.close();
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
      bitmap.close();
      canvas.hidden = false;
      hint.textContent = `${canvas.width} x ${canvas.height} pixels. Click a point to pick its colour.`;
    } catch {
      if (mine !== turn) return;
      canvas.hidden = true;
      hint.textContent = 'This browser could not show that picture here; type x and y instead.';
    }
  };
  file.addEventListener('change', () => void show());
  // A file handed over from the home page is already in the field.
  if (file.files?.length) void show();

  canvas.addEventListener('click', (event) => {
    // Measured inside the border, where the picture is drawn.
    const rect = canvas.getBoundingClientRect();
    const left = rect.left + canvas.clientLeft, top = rect.top + canvas.clientTop;
    const px = Math.min(canvas.width - 1, Math.max(0, Math.floor(((event.clientX - left) * canvas.width) / canvas.clientWidth)));
    const py = Math.min(canvas.height - 1, Math.max(0, Math.floor(((event.clientY - top) * canvas.height) / canvas.clientHeight)));
    x.value = String(px);
    y.value = String(py);
    form.requestSubmit();
  });
  return box;
}
