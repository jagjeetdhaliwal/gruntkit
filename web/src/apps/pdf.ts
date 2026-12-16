// PDF viewer, presenter and read-aloud, drawn with pdf.js (already a project dependency).
// The library and its worker are loaded only when a file is opened.
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import type { WebApp } from './types.ts';
import { Scope, button, clock, field, filePicker, h, note, numberInput, readNumber, row, saveBlob, select, setStatus, statusLine } from './dom.ts';

type PdfLib = typeof import('pdfjs-dist');
let library: Promise<PdfLib> | undefined;

function loadLibrary(): Promise<PdfLib> {
  library ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([lib, worker]) => {
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    return lib;
  });
  library.catch(() => { library = undefined; });
  return library;
}

const MAX_CANVAS_PIXELS = 32_000_000;

/** One open document and the drawing in progress, both released on unmount. */
function makeSession(scope: Scope) {
  let doc: PDFDocumentProxy | undefined;
  let drawing: RenderTask | undefined;
  let generation = 0;
  const close = () => {
    drawing?.cancel();
    drawing = undefined;
    void doc?.loadingTask.destroy();
    doc = undefined;
  };
  scope.add(close);
  return {
    get doc() { return doc; },
    async open(file: File): Promise<PDFDocumentProxy> {
      const lib = await loadLibrary();
      const data = new Uint8Array(await file.arrayBuffer());
      const next = await lib.getDocument({ data }).promise;
      if (scope.done) {
        void next.loadingTask.destroy();
        throw new Error('closed');
      }
      close();
      doc = next;
      return next;
    },
    /** Draw a page. `scale` is in CSS pixels per PDF point; returns false if a newer draw replaced this one. */
    async draw(canvas: HTMLCanvasElement, pageNumber: number, scale: number, turn = 0, density = devicePixelRatio || 1): Promise<boolean> {
      if (!doc) return false;
      const mine = ++generation;
      drawing?.cancel();
      const page = await doc.getPage(pageNumber);
      // A newer draw started while the page was loading; two draws must not share a canvas.
      if (mine !== generation) return false;
      const rotation = (page.rotate + turn) % 360;
      const css = page.getViewport({ scale, rotation });
      const ratio = Math.min(density, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, css.width * css.height)));
      const viewport = page.getViewport({ scale: scale * ratio, rotation });
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      canvas.style.width = `${Math.floor(css.width)}px`;
      canvas.style.height = `${Math.floor(css.height)}px`;
      const task = page.render({ canvas, viewport });
      drawing = task;
      try {
        await task.promise;
        return true;
      } catch (error) {
        if ((error as Error).name === 'RenderingCancelledException') return false;
        throw error;
      } finally {
        if (drawing === task) drawing = undefined;
      }
    },
    async size(pageNumber: number, turn = 0): Promise<{ width: number; height: number }> {
      const page = await doc!.getPage(pageNumber);
      const { width, height } = page.getViewport({ scale: 1, rotation: (page.rotate + turn) % 360 });
      return { width, height };
    },
    async text(pageNumber: number): Promise<string> {
      const page = await doc!.getPage(pageNumber);
      const content = await page.getTextContent();
      return content.items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : '')).join('').trim();
    },
  };
}

function openError(error: unknown): string {
  const name = (error as Error)?.name;
  if (name === 'PasswordException') return 'This PDF is locked with a password, which this viewer cannot ask for.';
  if (name === 'InvalidPDFException') return 'This file is not a PDF, or it is damaged.';
  return `Could not open the file: ${(error as Error)?.message ?? String(error)}`;
}

const baseName = (file: File | undefined) => (file?.name ?? 'document').replace(/\.pdf$/i, '');

export const pdfViewer: WebApp = {
  id: 'pdf-viewer',
  name: 'PDF Viewer',
  description: 'Open a PDF to read it page by page, zoom and rotate, read the text of a page, and save any page as a PNG picture.',
  category: 'pdf',
  keywords: ['read pdf', 'open pdf', 'pdf page to png', 'pdf screenshot', 'page image', 'zoom'],
  features: [
    'Previous, next and a page number box to move through the pages',
    'Zoom from 10% to 600% in 25% steps, or fit the page to the width',
    'Rotate the page a quarter turn at a time',
    'Show the text of the current page in a fold-out panel',
    'Save the current page as a picture at 72, 144, 216 or 300 dpi',
    'Says when a PDF is locked with a password or damaged',
  ],
  opens: ['.pdf,application/pdf'],
  saves: ['PNG'],
  mount(root) {
    const scope = new Scope();
    const session = makeSession(scope);
    const status = statusLine('Choose a PDF or drop one here.');
    const canvas = h('canvas', { attrs: { role: 'img', 'aria-label': 'No page shown' } });
    const stage = h('div', { className: 'wa-stage', tabIndex: 0, hidden: true, attrs: { role: 'region', 'aria-label': 'Page', 'data-bg': 'none' } }, canvas);
    const pageInput = numberInput(1, 1, 1);
    const total = h('span', { className: 'wa-note', textContent: 'of 0' });
    const zoomText = h('span', { className: 'wa-note' });
    const pageText = h('pre', { className: 'wa-pre', tabIndex: 0 });
    const textBox = h('details', { hidden: true }, h('summary', { textContent: 'Text on this page' }), pageText);
    const pngScale = select([['1', '72 dpi (1×)'], ['2', '144 dpi (2×)'], ['3', '216 dpi (3×)'], ['4.1667', '300 dpi']], '2');
    let file: File | undefined;
    let page = 1;
    let pages = 0;
    let zoom = 1;
    let turn = 0;

    const show = async () => {
      if (!session.doc) return;
      pageInput.value = String(page);
      zoomText.textContent = `${Math.round(zoom * 100)}%`;
      try {
        const current = page;
        if (!(await session.draw(canvas, current, zoom * (96 / 72), turn)) || scope.done) return;
        canvas.setAttribute('aria-label', `Page ${current} of ${pages}`);
        setStatus(status, `Page ${current} of ${pages}.`);
        if (textBox.open) await loadText();
      } catch (error) {
        setStatus(status, `Could not draw page ${page}: ${(error as Error).message}`, 'error');
      }
    };
    const loadText = async () => {
      const current = page;
      const text = await session.text(current).catch(() => '');
      if (current === page && !scope.done) pageText.textContent = text || 'No text found on this page. It may be a scanned picture.';
    };
    textBox.addEventListener('toggle', () => { if (textBox.open) void loadText(); });
    const go = (next: number) => {
      const target = Math.min(pages, Math.max(1, Math.round(next)));
      if (!pages || target === page) return void (pageInput.value = String(page));
      page = target;
      stage.scrollTop = 0;
      void show();
    };
    const setZoom = (value: number) => {
      zoom = Math.min(6, Math.max(0.1, value));
      void show();
    };
    const fit = async () => {
      if (!session.doc) return;
      const { width } = await session.size(page, turn);
      setZoom((stage.clientWidth - 20) / (width * (96 / 72)));
    };
    pageInput.addEventListener('change', () => go(readNumber(pageInput, page)));
    pageInput.setAttribute('aria-label', 'Page number');
    pageInput.style.width = '90px';

    const open = async (chosen: File) => {
      setStatus(status, `Opening ${chosen.name}…`);
      try {
        const doc = await session.open(chosen);
        file = chosen;
        pages = doc.numPages;
        page = 1;
        turn = 0;
        pageInput.max = String(pages);
        total.textContent = `of ${pages}`;
        stage.hidden = controls.hidden = saveRow.hidden = textBox.hidden = false;
        await fit();
      } catch (error) {
        if (!scope.done) setStatus(status, openError(error), 'error');
      }
    };
    const savePng = button('Save this page as PNG', async () => {
      if (!session.doc) return;
      const factor = Number(pngScale.value);
      const current = page;
      const output = h('canvas');
      try {
        // Drawn again off screen at the chosen resolution, so the file does not depend on the zoom.
        if (!(await session.draw(output, current, factor, turn, 1))) return;
      } catch (error) {
        return setStatus(status, `Could not draw the page: ${(error as Error).message}`, 'error');
      } finally {
        void show();
      }
      output.toBlob((blob) => {
        if (!blob) return setStatus(status, 'The browser could not make the PNG.', 'error');
        saveBlob(blob, `${baseName(file)}-page-${current}.png`);
        setStatus(status, `Saved page ${current} as a ${output.width} × ${output.height} PNG.`, 'ok');
      }, 'image/png');
    });
    const controls = h('div', { className: 'wa-row', hidden: true },
      button('Previous', () => go(page - 1)), pageInput, total, button('Next', () => go(page + 1)),
      button('Zoom out', () => setZoom(zoom / 1.25)), button('Zoom in', () => setZoom(zoom * 1.25)), button('Fit width', () => void fit()),
      button('Rotate', () => { turn = (turn + 90) % 360; void show(); }), zoomText);
    const saveRow = h('div', { className: 'wa-row end', hidden: true }, field('PNG resolution', pngScale), savePng);
    root.append(
      filePicker('PDF file', '.pdf,application/pdf', (chosen) => void open(chosen), root, 'The file is opened in this page and not uploaded.'),
      status, controls, stage, saveRow, textBox,
      note('Drawn with pdf.js. PDFs that rely on fonts they do not carry may show substitute lettering.'),
    );
    return scope.dispose;
  },
};

export const pdfPresentation: WebApp = {
  id: 'pdf-presentation',
  name: 'PDF Presenter',
  description: 'Show a PDF as slides: one page at a time, full screen, moved with the arrow keys, with a clock for how long you have been talking.',
  category: 'pdf',
  keywords: ['slides', 'slideshow', 'full screen pdf', 'present', 'deck', 'presentation mode'],
  features: [
    'One page at a time, scaled to fit the slide area or the whole screen',
    'Full screen presenting',
    'A clock of how long you have been presenting, with a reset',
    'Blank the screen and bring it back',
    'Jump to the first or last slide',
    'Slide counter and previous and next buttons',
  ],
  keys: [
    { on: ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'], does: 'next slide' },
    { on: ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'], does: 'previous slide' },
    { on: ['Home'], does: 'first slide' },
    { on: ['End'], does: 'last slide' },
    { on: ['b'], does: 'blank or show the screen' },
    { on: ['f'], does: 'full screen on or off' },
  ],
  opens: ['.pdf,application/pdf'],
  mount(root) {
    const scope = new Scope();
    const session = makeSession(scope);
    const status = statusLine('Choose a PDF or drop one here.');
    const canvas = h('canvas', { attrs: { role: 'img', 'aria-label': 'No slide shown' } });
    const counter = h('span', { textContent: '0 / 0', attrs: { role: 'status' } });
    const timer = h('span', { textContent: '00:00', attrs: { role: 'timer', 'aria-label': 'Time presenting' } });
    const fullButton = button('Full screen', () => void toggleFull());
    const hud = h('div', { className: 'hud' },
      button('Previous', () => go(page - 1)), counter, button('Next', () => go(page + 1)), timer, fullButton);
    const stage = h('div', { className: 'wa-present', tabIndex: 0, hidden: true, attrs: { role: 'region', 'aria-label': 'Slide. Use the arrow keys to change slide.' } }, canvas, hud);
    let page = 1;
    let pages = 0;
    let blank = false;
    let startedAt = 0;

    const show = async () => {
      if (!session.doc || stage.hidden) return;
      counter.textContent = `${page} / ${pages}`;
      canvas.style.visibility = blank ? 'hidden' : '';
      try {
        const current = page;
        const size = await session.size(current);
        const full = document.fullscreenElement === stage;
        if (!full) stage.style.aspectRatio = `${size.width} / ${size.height}`;
        const box = stage.getBoundingClientRect();
        const scale = Math.max(0.05, Math.min(box.width / size.width, (full ? box.height : box.width * size.height / size.width) / size.height));
        if (await session.draw(canvas, current, scale)) canvas.setAttribute('aria-label', `Slide ${current} of ${pages}`);
      } catch (error) {
        if (!scope.done) setStatus(status, `Could not draw slide ${page}: ${(error as Error).message}`, 'error');
      }
    };
    function go(next: number) {
      const target = Math.min(pages, Math.max(1, next));
      if (!pages || (target === page && !blank)) return;
      page = target;
      blank = false;
      void show();
    }
    async function toggleFull() {
      try {
        if (document.fullscreenElement === stage) await document.exitFullscreen();
        else {
          await stage.requestFullscreen();
          stage.focus();
          if (!startedAt) startedAt = Date.now();
        }
      } catch {
        setStatus(status, 'This browser did not allow full screen. The slides still work in the page.', 'error');
      }
    }
    stage.addEventListener('keydown', (event) => {
      // Buttons in the bar keep their own Space and Enter.
      const onButton = event.target instanceof HTMLButtonElement;
      const key = event.key;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (['ArrowRight', 'ArrowDown', 'PageDown'].includes(key) || (!onButton && (key === ' ' || key === 'Enter'))) go(page + 1);
      else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(key) || (!onButton && key === 'Backspace')) go(page - 1);
      else if (key === 'Home') go(1);
      else if (key === 'End') go(pages);
      else if (key.toLowerCase() === 'b') { blank = !blank; void show(); }
      else if (key.toLowerCase() === 'f') void toggleFull();
      else return;
      event.preventDefault();
    });
    scope.on(document, 'fullscreenchange', () => {
      fullButton.textContent = document.fullscreenElement === stage ? 'Leave full screen' : 'Full screen';
      void show();
    });
    let resizing = 0;
    const observer = new ResizeObserver(() => {
      clearTimeout(resizing);
      resizing = window.setTimeout(() => void show(), 120);
    });
    observer.observe(stage);
    scope.add(() => {
      observer.disconnect();
      clearTimeout(resizing);
      if (document.fullscreenElement === stage) void document.exitFullscreen().catch(() => {});
    });
    scope.interval(() => { if (startedAt) timer.textContent = clock(Date.now() - startedAt, true).slice(0, -3); }, 500);

    const open = async (file: File) => {
      setStatus(status, `Opening ${file.name}…`);
      try {
        const doc = await session.open(file);
        pages = doc.numPages;
        page = 1;
        blank = false;
        startedAt = 0;
        timer.textContent = '00:00';
        stage.hidden = actions.hidden = false;
        await show();
        setStatus(status, `${file.name}: ${pages} slides. Press Start presenting, or click the slide and use the arrow keys.`, 'ok');
      } catch (error) {
        if (!scope.done) setStatus(status, openError(error), 'error');
      }
    };
    const actions = h('div', { className: 'wa-row', hidden: true },
      button('Start presenting', () => { startedAt = Date.now(); page = 1; blank = false; void (document.fullscreenElement === stage ? show() : toggleFull().then(show)); }, 'primary'),
      button('Reset clock', () => { startedAt = Date.now(); timer.textContent = '00:00'; }));
    root.append(
      filePicker('PDF file', '.pdf,application/pdf', (file) => void open(file), root, 'The file is opened in this page and not uploaded.'),
      status, actions, stage,
      note('Keys while the slide has focus: → ↓ Space Enter for the next slide, ← ↑ Backspace for the previous one, Home and End for the first and last, B to blank the screen, F for full screen, Escape to leave it.'),
    );
    return scope.dispose;
  },
};

/** Split page text into pieces short enough for every speech engine (some stop after about 200 characters). */
export function speechChunks(text: string, limit = 220): string[] {
  const sentences = text.replace(/-\n(?=\p{Ll})/gu, '').split(/(?<=[.!?:;])\s+|\n{2,}/u).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const chunks: string[] = [];
  for (const sentence of sentences) {
    let current = '';
    for (const word of sentence.split(' ')) {
      if (current && current.length + 1 + word.length > limit) {
        chunks.push(current);
        current = word;
      } else current = current ? `${current} ${word}` : word;
    }
    if (current) chunks.push(current);
  }
  return chunks;
}

export const pdfReadAloud: WebApp = {
  id: 'pdf-read-aloud',
  name: 'Read PDF Aloud',
  description: 'Hear a PDF read out loud by a voice installed on your device, from any page and at the speed you choose, with the sentence being read marked on screen.',
  category: 'pdf',
  keywords: ['pdf text to speech', 'read pdf aloud', 'pdf reader voice', 'listen to pdf', 'pdf tts', 'speak pdf'],
  features: [
    'Reads the pages in order from the page you choose to the end',
    'Uses only voices installed on the device, with your language listed first',
    'Five speeds from 0.75× to 2×',
    'Marks the sentence being read in the page text',
    'Pause, resume and stop',
    'Counts the pages and words when a file opens',
    'Says when a PDF has no text, as with scanned pages',
  ],
  opens: ['.pdf,application/pdf'],
  mount(root) {
    const scope = new Scope();
    const session = makeSession(scope);
    const speech = typeof speechSynthesis === 'undefined' ? undefined : speechSynthesis;
    const status = statusLine(speech ? 'Choose a PDF or drop one here.' : 'This browser cannot speak text, so it cannot read a PDF aloud.');
    if (!speech) status.dataset.state = 'error';
    const voiceSelect = select([]);
    const rate = select([['0.75', 'Slow (0.75×)'], ['1', 'Normal'], ['1.25', '1.25×'], ['1.5', '1.5×'], ['2', 'Fast (2×)']], '1');
    const startPage = numberInput(1, 1, 1);
    const pageTotal = h('span', { className: 'wa-note', textContent: 'of 0' });
    const textView = h('div', { className: 'wa-pre', tabIndex: 0, hidden: true, attrs: { role: 'region', 'aria-label': 'Text being read' } });
    const playButton = button('Read aloud', () => void play());
    const pauseButton = button('Pause', () => togglePause());
    const stopButton = button('Stop', () => stop('Stopped.'));
    let voices: SpeechSynthesisVoice[] = [];
    let texts: string[] = [];
    let run = 0;
    let playing = false;
    let paused = false;
    // The "opened" line depends on the voices, which can arrive after the file: it is said again when they change.
    let opened = '';
    let openedLine = '';
    const sayOpened = () => {
      if (!voices.length) setStatus(status, openedLine = `${opened}, but this device has no speech voices installed.`, 'error');
      else setStatus(status, openedLine = `${opened}. Choose Read aloud to start.`);
    };

    const updateButtons = () => {
      playButton.disabled = !speech || !voices.length || !texts.length || playing;
      pauseButton.disabled = stopButton.disabled = !playing;
      pauseButton.textContent = paused ? 'Resume' : 'Pause';
    };
    // Only voices that run on this device: a network voice would send the text to a speech service.
    const loadVoices = () => {
      if (!speech) return;
      const previous = voices[Number(voiceSelect.value)]?.voiceURI;
      const lang = (navigator.language || 'en').slice(0, 2).toLowerCase();
      const local = (voice: SpeechSynthesisVoice) => Number(voice.lang.toLowerCase().startsWith(lang));
      voices = speech.getVoices().filter((voice) => voice.localService)
        .sort((a, b) => local(b) - local(a) || Number(b.default) - Number(a.default) || a.name.localeCompare(b.name));
      voiceSelect.replaceChildren(...voices.map((voice, i) => h('option', { value: String(i), textContent: `${voice.name} (${voice.lang})` })));
      const keep = voices.findIndex((voice) => voice.voiceURI === previous);
      voiceSelect.value = String(Math.max(0, keep));
      voiceSelect.disabled = !voices.length;
      if (openedLine && status.textContent === openedLine) sayOpened();
      updateButtons();
    };
    const showPage = (pageNumber: number, chunks: string[], current = -1) => {
      textView.replaceChildren(...(chunks.length ? chunks.flatMap((chunk, i) => [i === current ? h('mark', { textContent: chunk }) : chunk, ' ']) : ['No text on this page.']));
      textView.dataset.page = String(pageNumber);
      textView.querySelector('mark')?.scrollIntoView({ block: 'nearest' });
    };
    const stop = (message?: string) => {
      run++;
      playing = paused = false;
      speech?.cancel();
      if (message) setStatus(status, message);
      updateButtons();
    };
    const togglePause = () => {
      if (!speech || !playing) return;
      paused = !paused;
      if (paused) speech.pause();
      else speech.resume();
      setStatus(status, paused ? 'Paused.' : 'Reading.');
      updateButtons();
    };
    const say = (text: string, voice: SpeechSynthesisVoice, mine: number) => new Promise<void>((resolve, reject) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = Number(rate.value);
      utterance.onend = () => resolve();
      utterance.onerror = (event) => (mine !== run || event.error === 'interrupted' || event.error === 'canceled' ? resolve() : reject(new Error(event.error)));
      speech!.speak(utterance);
    });
    async function play() {
      const voice = voices[Number(voiceSelect.value)];
      if (!speech || !voice || !texts.length || playing) return;
      speech.cancel();
      const mine = ++run;
      playing = true;
      paused = false;
      updateButtons();
      const first = readNumber(startPage, 1, 1, texts.length);
      try {
        for (let p = first; p <= texts.length; p++) {
          const chunks = speechChunks(texts[p - 1]!);
          startPage.value = String(p);
          setStatus(status, `Reading page ${p} of ${texts.length}.`);
          showPage(p, chunks);
          for (let i = 0; i < chunks.length; i++) {
            if (mine !== run || scope.done) return;
            showPage(p, chunks, i);
            await say(chunks[i]!, voice, mine);
          }
        }
        if (mine !== run || scope.done) return;
        stop();
        showPage(texts.length, speechChunks(texts.at(-1)!));
        setStatus(status, first === texts.length ? `Finished reading page ${first}.` : `Finished reading pages ${first} to ${texts.length}.`, 'ok');
      } catch (error) {
        if (mine !== run || scope.done) return;
        stop();
        setStatus(status, `The voice stopped with an error: ${(error as Error).message}.`, 'error');
      }
    }
    const open = async (chosen: File) => {
      stop();
      setStatus(status, `Opening ${chosen.name}…`);
      try {
        const doc = await session.open(chosen);
        const pages: string[] = [];
        for (let p = 1; p <= doc.numPages; p++) pages.push(await session.text(p));
        if (scope.done) return;
        const words = pages.join(' ').split(/\s+/).filter(Boolean).length;
        texts = words ? pages : [];
        startPage.max = String(pages.length);
        startPage.value = '1';
        pageTotal.textContent = `of ${pages.length}`;
        controls.hidden = textView.hidden = false;
        showPage(1, speechChunks(pages[0] ?? ''));
        const size = `${pages.length} ${pages.length === 1 ? 'page' : 'pages'}, ${words} ${words === 1 ? 'word' : 'words'}`;
        openedLine = '';
        if (!words) setStatus(status, 'No text found in this PDF. It may hold scanned pictures of pages, which need text recognition (OCR) first.', 'error');
        else if (!speech) setStatus(status, `${size}, but this browser cannot speak text.`, 'error');
        else {
          opened = size;
          sayOpened();
        }
        updateButtons();
      } catch (error) {
        if (!scope.done) setStatus(status, openError(error), 'error');
      }
    };
    startPage.addEventListener('change', () => {
      const p = readNumber(startPage, 1, 1, Math.max(1, texts.length));
      startPage.value = String(p);
      if (!playing && texts.length) showPage(p, speechChunks(texts[p - 1]!));
    });
    startPage.setAttribute('aria-label', 'Start at page');
    startPage.style.width = '90px';
    if (speech) {
      loadVoices();
      scope.on(speech, 'voiceschanged', loadVoices);
      scope.add(() => speech.cancel());
    }
    const controls = h('div', { hidden: true },
      row(field('Voice', voiceSelect), field('Speed', rate)),
      row(h('span', { textContent: 'Start at page' }), startPage, pageTotal, playButton, pauseButton, stopButton));
    updateButtons();
    root.append(
      filePicker('PDF file', '.pdf,application/pdf', (chosen) => void open(chosen), root, 'The file is opened in this page and not uploaded.'),
      status, controls, textView,
      note('Only voices installed on this device are listed, so the text is never sent to a speech service. Your system settings can add more voices.'),
    );
    return scope.dispose;
  },
};
