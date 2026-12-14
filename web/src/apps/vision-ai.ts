// The AI image apps: the object remover (paint over what should go, and LaMa fills it in) and the
// live webcam background (MODNet finds you in each frame). Both run their model through the
// inference capability (web/src/vision-ai.ts): in a worker, with the model downloaded once.
import { personMatte } from '../../../src/engines/vision-ai/background.ts';
import { begin } from '../../../src/engines/vision-ai/client.ts';
import { removeObject } from '../../../src/engines/vision-ai/inpaint.ts';
import { MODELS, modelMegabytes } from '../../../src/engines/vision-ai/models.ts';
import { MAX_MODEL_PIXELS } from '../../../src/engines/vision-ai/pixels.ts';
import { ToolError } from '../../../src/errors.ts';
import type { Surface } from '../../../src/platform.ts';
import { browserPlatform } from '../platform.ts';
import { browserInference } from '../vision-ai.ts';
import { Scope, button, field, fileStamp, filePicker, h, note, rangeInput, row, select, setStatus, statusLine } from './dom.ts';
import type { WebApp } from './types.ts';
import { removeObjectMeta, webcamBackgroundMeta } from './vision-ai-meta.ts';

const graphics = browserPlatform.graphics!;

/** Shows the download progress and other news the inference capability announces, while `work` runs. */
async function withProgress<T>(status: HTMLElement, work: () => Promise<T>): Promise<T> {
  const listen = (event: Event) => setStatus(status, (event as CustomEvent<{ text: string }>).detail.text);
  addEventListener('gruntkit:media', listen);
  try {
    return await work();
  } finally {
    removeEventListener('gruntkit:media', listen);
  }
}

const credit = (model: (typeof MODELS)[keyof typeof MODELS]) =>
  h('p', { className: 'note' }, `Runs ${model.title} (${model.licence}) on this device. The model (about ${modelMegabytes(model)} MB) is downloaded once, then kept in this browser. Source: `, h('a', { href: model.source, textContent: model.source.replace('https://', '') }), '.');

export const removeObjectApp: WebApp = {
  ...removeObjectMeta,
  mount(root) {
    const scope = new Scope();
    const status = statusLine(`Choose a photo, then paint over what should go. The first Remove downloads the LaMa model (about ${modelMegabytes(MODELS.lama)} MB) once.`);
    const view = h('canvas', { className: 'ai-paint', hidden: true, attrs: { 'aria-label': 'Photo: drag over it to mark what to remove' } });
    const ctx = view.getContext('2d')!;
    const brush = rangeInput(24, 4, 120);
    const regions = h('input', { type: 'text', placeholder: '120,40,60,80', spellcheck: false });
    const stage = h('div', { className: 'ai-stage' }, view);
    let photo: Surface | undefined;
    let marks: Surface | undefined;
    let name = 'photo';
    // Each step keeps its own result file, so after Undo the download is the picture shown.
    type Step = { photo: Surface; url?: string; file?: string };
    const history: Step[] = [];
    let current: Omit<Step, 'photo'> = {};
    const save = h('a', { className: 'btn', textContent: 'Download PNG', hidden: true });
    const showSave = () => {
      save.hidden = !current.url;
      if (current.url) { save.href = current.url; save.download = current.file!; }
    };
    const forget = () => {
      for (const step of [...history, current]) if (step.url) URL.revokeObjectURL(step.url);
      history.length = 0;
      current = {};
    };

    // Marks are shown as black and white stripes, which stand out on any colour (red marks vanish on a red shirt).
    const overlay = h('canvas');
    let stripes: { size: number; pattern: CanvasPattern } | undefined;
    const stripePattern = (size: number): CanvasPattern => {
      if (stripes?.size === size) return stripes.pattern;
      const tile = h('canvas', { width: size, height: size });
      const t = tile.getContext('2d')!;
      t.fillStyle = '#ffffff';
      t.fillRect(0, 0, size, size);
      t.fillStyle = '#000000';
      t.beginPath();
      t.moveTo(0, size / 2); t.lineTo(size / 2, 0); t.lineTo(size, 0); t.lineTo(0, size); t.closePath();
      t.moveTo(size / 2, size); t.lineTo(size, size / 2); t.lineTo(size, size); t.closePath();
      t.fill();
      stripes = { size, pattern: ctx.createPattern(tile, 'repeat')! };
      return stripes.pattern;
    };
    const draw = () => {
      if (!photo || !marks) return;
      ctx.clearRect(0, 0, view.width, view.height);
      ctx.drawImage(photo.source, 0, 0);
      if (overlay.width !== view.width || overlay.height !== view.height) { overlay.width = view.width; overlay.height = view.height; }
      const o = overlay.getContext('2d')!;
      o.clearRect(0, 0, overlay.width, overlay.height);
      o.drawImage(marks.source, 0, 0);
      o.globalCompositeOperation = 'source-in';
      o.fillStyle = stripePattern(Math.max(8, Math.round(10 * view.width / Math.max(1, view.getBoundingClientRect().width))));
      o.fillRect(0, 0, overlay.width, overlay.height);
      o.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 0.6;
      ctx.drawImage(overlay, 0, 0);
      ctx.globalAlpha = 1;
    };
    const freshMarks = () => { marks = graphics.create(photo!.width, photo!.height); };
    const sync = () => {
      remove.disabled = !photo;
      undo.disabled = history.length === 0;
      clear.disabled = !photo;
    };
    const showPhoto = (surface: Surface) => {
      photo = surface;
      view.width = surface.width;
      view.height = surface.height;
      view.hidden = false;
      freshMarks();
      draw();
      sync();
    };

    const load = async (file: File) => {
      try {
        const surface = await graphics.decode(new Uint8Array(await file.arrayBuffer()));
        if (scope.done) return;
        // Refused now, before any painting, rather than when Remove is pressed.
        if (surface.width * surface.height > MAX_MODEL_PIXELS) {
          status.replaceChildren(`The picture is ${surface.width} x ${surface.height} pixels; this tool takes up to ${MAX_MODEL_PIXELS / 1e6} million pixels. Make it smaller first with `, h('a', { href: '/image-resize', textContent: 'Image Resize' }), '.');
          status.dataset.state = 'error';
          return;
        }
        name = file.name.replace(/\.[^.]+$/, '') || 'photo';
        forget();
        showSave();
        showPhoto(surface);
        setStatus(status, `${surface.width} x ${surface.height}. Paint over what should go (or type rectangles), then press Remove.`);
      } catch {
        setStatus(status, 'That file is not an image this browser can read.', 'error');
      }
    };

    // Painting: pointer positions are turned into picture pixels, whatever size the canvas is shown at.
    let last: [number, number] | undefined;
    const at = (event: PointerEvent): [number, number] => {
      const box = view.getBoundingClientRect();
      return [((event.clientX - box.left) / box.width) * view.width, ((event.clientY - box.top) / box.height) * view.height];
    };
    const stroke = (to: [number, number]) => {
      if (!marks) return;
      const m = marks.context;
      const scale = view.width / Math.max(1, view.getBoundingClientRect().width);
      m.strokeStyle = m.fillStyle = '#ff2d55';
      m.lineCap = 'round';
      m.lineWidth = Number(brush.value) * scale;
      m.beginPath();
      m.moveTo(...(last ?? to));
      m.lineTo(...to);
      m.stroke();
      last = to;
      draw();
    };
    scope.on(view, 'pointerdown', (event: PointerEvent) => { if (!photo) return; view.setPointerCapture(event.pointerId); last = undefined; stroke(at(event)); });
    scope.on(view, 'pointermove', (event: PointerEvent) => { if (last) stroke(at(event)); });
    scope.on(view, 'pointerup', () => { last = undefined; });
    scope.on(view, 'pointercancel', () => { last = undefined; });

    // Stops the model download or the run; Remove then ends with "Stopped…".
    const stop = button('Cancel', () => browserInference.cancel());
    stop.hidden = true;
    const remove = button('Remove', async () => {
      if (!photo || !marks) return;
      remove.disabled = true;
      try {
        // The painted marks become a mask: every touched pixel white, the rest transparent.
        const mask = graphics.create(photo.width, photo.height);
        mask.context.drawImage(marks.source, 0, 0);
        mask.context.globalCompositeOperation = 'source-in';
        mask.context.fillStyle = '#ffffff';
        mask.context.fillRect(0, 0, photo.width, photo.height);
        const painted = mask.context.getImageData(0, 0, photo.width, photo.height).data.some((v, i) => i % 4 === 3 && v > 0);
        const typed = regions.value.trim();
        if (!painted && !typed) { setStatus(status, 'Paint over what should go first, or type a rectangle.', 'error'); return; }
        setStatus(status, 'Removing…');
        const input = { name: `${name}.png`, type: 'image/png', bytes: await graphics.encode(photo, 'png') };
        const maskFile = painted ? { name: 'mask.png', type: 'image/png', bytes: await graphics.encode(mask, 'png') } : undefined;
        stop.hidden = false;
        const result = await withProgress(status, async () => removeObject.run({ input, mask: maskFile, regions: typed, format: 'png', quality: 90 }, browserPlatform)).finally(() => { stop.hidden = true; });
        if (scope.done) return;
        const bytes = result.files![0]!.bytes;
        history.push({ photo, ...current });
        showPhoto(await graphics.decode(bytes));
        regions.value = '';
        current = { url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/png' })), file: `${name}-removed-${fileStamp()}.png` };
        showSave();
        setStatus(status, `Removed. ${(result.data as { filledPixels: number }).filledPixels} pixels filled by LaMa; mark more, undo, or download it.`, 'ok');
      } catch (error) {
        const message = (error as Error).message;
        // A wrong file (an error page, say) fails the hash check: say plainly that the download went wrong.
        if (/did not match its pinned SHA-256/.test(message)) {
          console.warn(message);
          setStatus(status, 'The LaMa model could not be downloaded correctly (the server sent an unexpected file). Try again later.', 'error');
        } else setStatus(status, error instanceof ToolError ? message : `Could not remove it: ${message}`, 'error');
      } finally {
        sync();
      }
    }, 'primary');
    const undo = button('Undo', () => {
      const previous = history.pop();
      if (previous) {
        if (current.url) URL.revokeObjectURL(current.url);
        const { photo: shown, ...rest } = previous;
        current = rest;
        showPhoto(shown);
        setStatus(status, 'Went back one step.');
      }
      showSave();
      sync();
    });
    const clear = button('Clear marks', () => { if (photo) { freshMarks(); draw(); regions.value = ''; } });
    scope.add(forget);
    sync();

    root.append(
      filePicker('Photo', 'image/*', (file) => void load(file), stage),
      row(field('Brush size', brush), field('Or rectangles (x,y,width,height; …)', regions)),
      row(remove, stop, undo, clear, save),
      status,
      stage,
      note('Mark a little beyond the edges of what should go. Large areas work less well than small ones; you can remove a few things one after another.'),
      credit(MODELS.lama),
    );
    return scope.dispose;
  },
};

type Mode = 'blur' | 'colour' | 'picture';

export const webcamBackgroundApp: WebApp = {
  ...webcamBackgroundMeta,
  mount(root) {
    const scope = new Scope();
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) {
      root.append(h('p', { className: 'wa-status', textContent: 'This browser cannot open a camera here. The page must be served over HTTPS.', attrs: { role: 'status', 'data-state': 'error' } }));
      return scope.dispose;
    }
    const status = statusLine('The camera stays off until you press the button. Nothing is recorded or sent anywhere.');
    const video = h('video', { muted: true, playsInline: true, hidden: true });
    const out = h('canvas', { className: 'ai-live', hidden: true, attrs: { 'aria-label': 'Camera with the new background' } });
    const octx = out.getContext('2d')!;
    const mode = select([['blur', 'Blur'], ['colour', 'Colour'], ['picture', 'Picture']] as const, 'blur');
    const colour = h('input', { type: 'color', value: '#2b6cb0' });
    const strength = rangeInput(14, 2, 40);
    let picture: ImageBitmap | undefined;
    const rate = h('span', { className: 'small', attrs: { 'aria-live': 'off' } });
    let stream: MediaStream | undefined;
    let running = false;

    const off = () => {
      running = false;
      stream?.getTracks().forEach((track) => track.stop());
      stream = undefined;
      video.srcObject = null;
      out.hidden = true;
      rate.textContent = '';
    };
    scope.add(off);
    scope.add(() => picture?.close());

    // The matte is worked out on a small copy of each frame; the picture shown is the camera's own size.
    const matteCanvas = document.createElement('canvas');
    const layer = document.createElement('canvas');

    const frame = async () => {
      const w = video.videoWidth, hgt = video.videoHeight;
      if (!w || !hgt) return;
      const side = 256;
      const scale = side / Math.min(w, hgt);
      const sw = Math.round(w * scale), sh = Math.round(hgt * scale);
      const copy = graphics.create(sw, sh);
      copy.context.drawImage(video, 0, 0, sw, sh);
      const matte = await personMatte(graphics, browserInference, copy, side);
      if (!running) return;
      matteCanvas.width = sw; matteCanvas.height = sh;
      const mctx = matteCanvas.getContext('2d')!;
      const alpha = mctx.createImageData(sw, sh);
      for (let i = 0; i < matte.length; i++) alpha.data[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, matte[i]!)) * 255);
      mctx.putImageData(alpha, 0, 0);
      out.width = layer.width = w; out.height = layer.height = hgt;
      // The background.
      const chosen = mode.value as Mode;
      if (chosen === 'blur') {
        octx.filter = `blur(${(Number(strength.value) * w) / 640}px)`;
        octx.drawImage(video, 0, 0, w, hgt);
        octx.filter = 'none';
      } else if (chosen === 'picture' && picture) {
        const cover = Math.max(w / picture.width, hgt / picture.height);
        octx.drawImage(picture, (w - picture.width * cover) / 2, (hgt - picture.height * cover) / 2, picture.width * cover, picture.height * cover);
      } else {
        octx.fillStyle = colour.value;
        octx.fillRect(0, 0, w, hgt);
      }
      // The person, cut out by the matte, laid over it.
      const lctx = layer.getContext('2d')!;
      lctx.globalCompositeOperation = 'source-over';
      lctx.clearRect(0, 0, w, hgt);
      lctx.drawImage(video, 0, 0, w, hgt);
      lctx.globalCompositeOperation = 'destination-in';
      lctx.imageSmoothingQuality = 'high';
      lctx.drawImage(matteCanvas, 0, 0, w, hgt);
      octx.drawImage(layer, 0, 0);
      out.hidden = false;
    };

    const loop = async () => {
      let frames = 0;
      let since = performance.now();
      while (running && !scope.done) {
        try {
          await frame();
        } catch (error) {
          off();
          setStatus(status, error instanceof ToolError ? error.message : `The model stopped: ${(error as Error).message}`, 'error');
          return sync();
        }
        frames++;
        const now = performance.now();
        if (now - since > 1000) { rate.textContent = `${(frames / ((now - since) / 1000)).toFixed(1)} frames a second`; frames = 0; since = now; }
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
    };

    const power = button('Turn on camera', async () => {
      if (stream) { off(); setStatus(status, 'Camera off.'); return sync(); }
      power.disabled = true;
      setStatus(status, 'Waiting for permission…');
      try {
        const opened = await media.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
        if (scope.done) { opened.getTracks().forEach((t) => t.stop()); return; }
        stream = opened;
        video.srcObject = opened;
        await video.play().catch(() => {});
        running = true;
        begin();
        setStatus(status, 'Loading the model…');
        await withProgress(status, async () => { await frame(); });
        if (!running) return;
        setStatus(status, 'Camera on. Everything happens on this device.', 'ok');
        void loop();
      } catch (error) {
        off();
        const reason = error instanceof DOMException && error.name === 'NotAllowedError' ? 'Permission was not given. Allow it in the browser prompt or in the site settings, then try again.' : error instanceof ToolError ? error.message : `Could not start: ${(error as Error).message}`;
        setStatus(status, reason, 'error');
      } finally {
        sync();
      }
    }, 'primary');

    const snap = button('Take photo', () => {
      out.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const link = h('a', { href: url, download: `gruntkit-background-${fileStamp()}.png` });
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }, 'image/png');
    });
    const sync = () => {
      power.disabled = false;
      power.textContent = stream ? 'Turn off camera' : 'Turn on camera';
      snap.disabled = !stream;
    };
    sync();

    const pictureField = filePicker('Background picture', 'image/*', async (file) => {
      picture?.close();
      picture = undefined;
      try {
        picture = await createImageBitmap(file);
        mode.value = 'picture';
        setStatus(status, `Background picture ready (${picture.width} × ${picture.height}).`, 'ok');
      } catch {
        setStatus(status, 'That file is not an image this browser can read.', 'error');
      }
    });
    // Picture with nothing chosen falls back to the colour, so say what is missing.
    mode.addEventListener('change', () => { if (mode.value === 'picture' && !picture) setStatus(status, 'Choose a background picture below; until then the colour is used.'); });
    root.append(
      row(power, snap, rate),
      row(field('Background', mode), field('Colour', colour), field('Blur', strength)),
      pictureField,
      status,
      h('div', { className: 'ai-stage' }, out),
      note('To use it in a video call, share this window or tab in the call. The camera picture is never recorded or uploaded.'),
      credit(MODELS.modnet),
    );
    return scope.dispose;
  },
};
