// Presenting apps: a teleprompter and Markdown slides. Scripts and decks are kept in
// this browser's localStorage; nothing is sent anywhere.
import { renderMarkdown } from '../../../src/engines/text/markdown.ts';
import { KEYS, readSetting, writeSetting } from '../storage.ts';
import { Scope, button, check, controlKeys, field, h, note, rangeInput, readNumber, numberInput, row, saveBlob, setStatus, statusLine } from './dom.ts';
import { markdownSlidesMeta, teleprompterMeta } from './planner-meta.ts';
import type { WebApp } from './types.ts';
import './planner.css';

// ----- teleprompter -----

interface Prompter { script: string; wpm: number; size: number; mirror: boolean; flip: boolean; countdown: boolean }
const SAMPLE_SCRIPT = 'Hello, and thanks for watching.\n\nPaste your own script here. Press Start, or the space bar, and the words will scroll up past the yellow lines at the pace you set.\n\nThe up and down arrow keys change the speed while you read. Press the space bar again to pause.';

function readPrompter(): Prompter {
  const fallback: Prompter = { script: SAMPLE_SCRIPT, wpm: 130, size: 48, mirror: false, flip: false, countdown: true };
  try {
    const saved = JSON.parse(readSetting(KEYS.teleprompter) ?? 'null') as Partial<Prompter> | null;
    if (!saved || typeof saved !== 'object') return fallback;
    return {
      script: typeof saved.script === 'string' ? saved.script : fallback.script,
      wpm: Number.isFinite(saved.wpm) ? Math.min(400, Math.max(40, saved.wpm!)) : fallback.wpm,
      size: Number.isFinite(saved.size) ? Math.min(120, Math.max(20, saved.size!)) : fallback.size,
      mirror: saved.mirror === true, flip: saved.flip === true, countdown: saved.countdown !== false,
    };
  } catch {
    return fallback;
  }
}

const words = (text: string) => (text.match(/\S+/g) ?? []).length;
const duration = (seconds: number) => (seconds >= 60 ? `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s` : `${Math.round(seconds)} s`);

export const teleprompter: WebApp = {
  ...teleprompterMeta,
  mount(root) {
    const scope = new Scope();
    const state = readPrompter();
    const script = h('textarea', { rows: 8, value: state.script, attrs: { 'aria-label': 'Script' } });
    const wpm = numberInput(state.wpm, 40, 400, 5);
    const size = rangeInput(state.size, 20, 120, 2);
    const mirror = check('Mirror (for a prompter glass)', state.mirror);
    const flip = check('Upside down', state.flip);
    const countdown = check('Count down 3 seconds first', state.countdown);
    const text = h('div', { className: 'wa-prompter-text' });
    const count = h('div', { className: 'wa-prompter-count', hidden: true, attrs: { 'aria-live': 'assertive' } });
    const band = h('div', { className: 'wa-prompter-line', attrs: { 'aria-hidden': 'true' } });
    const stage = h('div', { className: 'wa-prompter', tabIndex: 0, attrs: { role: 'region', 'aria-label': 'Prompter' } }, text, band, count);
    const status = statusLine('');
    let offset = 0;
    let running = false;
    let last = 0;
    let frame = 0;
    let counting = 0;

    const save = () => writeSetting(KEYS.teleprompter, JSON.stringify({ script: script.value, wpm: readNumber(wpm, 130, 40, 400), size: Number(size.value), mirror: mirror.input.checked, flip: flip.input.checked, countdown: countdown.input.checked } satisfies Prompter));
    const travel = () => {
      const style = getComputedStyle(text);
      return Math.max(1, text.scrollHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom));
    };
    // The script ends when its last line has reached the bottom of the yellow reading band.
    const end = () => Math.max(1, text.scrollHeight - parseFloat(getComputedStyle(text).paddingBottom) - band.offsetTop - band.offsetHeight);
    const place = () => { text.style.transform = `translateY(${-offset}px)`; };
    const describe = () => {
      const n = words(script.value);
      const rate = readNumber(wpm, 130, 40, 400);
      setStatus(status, running ? `Scrolling at ${rate} words a minute.` : `${n} word${n === 1 ? '' : 's'}: about ${duration((n / rate) * 60)} at ${rate} words a minute.`);
    };
    const paint = () => {
      text.textContent = script.value;
      text.style.fontSize = `${size.value}px`;
      stage.dataset.mirror = String(mirror.input.checked);
      stage.dataset.flip = String(flip.input.checked);
      offset = Math.min(offset, end());
      place();
      describe();
    };
    const tick = (now: number) => {
      if (!running) return;
      const n = Math.max(1, words(script.value));
      const perMs = (travel() / n) * (readNumber(wpm, 130, 40, 400) / 60000);
      offset = Math.min(end(), offset + perMs * (now - last));
      last = now;
      place();
      if (offset >= end()) { stop(); setStatus(status, 'End of script.'); return; }
      frame = requestAnimationFrame(tick);
    };
    const go = () => {
      running = true;
      startButton.textContent = 'Pause';
      describe();
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };
    const start = () => {
      if (running || counting) return stop();
      if (offset >= end()) offset = 0;
      if (!countdown.input.checked) return go();
      let left = 3;
      count.hidden = false;
      count.textContent = String(left);
      startButton.textContent = 'Cancel';
      counting = window.setInterval(() => {
        left--;
        if (left > 0) { count.textContent = String(left); return; }
        clearInterval(counting);
        counting = 0;
        count.hidden = true;
        go();
      }, 1000);
    };
    const stop = () => {
      running = false;
      cancelAnimationFrame(frame);
      clearInterval(counting);
      counting = 0;
      count.hidden = true;
      startButton.textContent = 'Start';
      describe();
    };
    scope.add(stop);
    const startButton = button('Start', start, 'primary');
    const top = button('Back to the top', () => { offset = 0; place(); });
    const full = button('Full screen', () => { if (document.fullscreenElement) void document.exitFullscreen(); else void stage.requestFullscreen?.().then(() => stage.focus()).catch(() => {}); });
    const nudge = (by: number) => { wpm.value = String(Math.min(400, Math.max(40, readNumber(wpm, 130, 40, 400) + by))); save(); describe(); };
    const ownKey = controlKeys(scope, root);
    scope.on(window, 'keydown', (event: KeyboardEvent) => {
      if (ownKey(event) && event.target !== stage) return;
      if (event.key === ' ') { event.preventDefault(); start(); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); nudge(10); }
      else if (event.key === 'ArrowDown') { event.preventDefault(); nudge(-10); }
      else if (event.key === 'Home') { event.preventDefault(); offset = 0; place(); }
    });
    // While paused, the wheel moves the script by hand; at either end, or while it runs, the page scrolls instead.
    stage.addEventListener('wheel', (event) => {
      if (running || counting) return;
      const next = Math.min(end(), Math.max(0, offset + event.deltaY * (flip.input.checked ? -1 : 1)));
      if (next === offset) return;
      event.preventDefault();
      offset = next;
      place();
    }, { passive: false });
    for (const control of [script, wpm, size, mirror.input, flip.input, countdown.input]) control.addEventListener('input', () => { save(); paint(); });
    scope.on(window, 'resize', paint);
    queueMicrotask(paint);
    root.append(
      stage, status,
      row(startButton, top, full),
      h('div', { className: 'wa-row end' }, field('Words a minute', wpm, 'Arrow keys change it by 10'), field('Text size', size), mirror.el, flip.el, countdown.el),
      field('Script', script),
      note('Space starts and pauses; the arrow keys change the speed; Home goes back to the top. Your script is kept in this browser only.'),
    );
    return scope.dispose;
  },
};

// ----- Markdown slides -----

const ALLOWED = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'ul', 'ol', 'li', 'strong', 'em', 'b', 'i', 'code', 'pre', 'blockquote', 'a', 'img', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'br', 'del', 's', 'sup', 'sub', 'span', 'div', 'input']);
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'form', 'svg', 'math', 'template', 'noscript', 'base']);

/** Keep only plain document markup from rendered Markdown: no scripts, handlers, styles or javascript: links. */
export function cleanHtml(html: string): DocumentFragment {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const walk = (el: Element) => {
    for (const child of [...el.children]) {
      const tag = child.tagName.toLowerCase();
      if (DROP.has(tag)) { child.remove(); continue; }
      if (!ALLOWED.has(tag)) { walk(child); child.replaceWith(...child.childNodes); continue; }
      for (const attr of [...child.attributes]) {
        const name = attr.name.toLowerCase();
        const value = attr.value.trim();
        const keep = (name === 'href' && /^(https?:|mailto:|#)/i.test(value))
          || (name === 'src' && /^(https?:|data:image\/(png|jpeg|gif|webp);)/i.test(value))
          || ['alt', 'title', 'start', 'align', 'colspan', 'rowspan'].includes(name)
          || (tag === 'input' && ['type', 'checked', 'disabled'].includes(name) && (name !== 'type' || value === 'checkbox'));
        if (!keep) child.removeAttribute(attr.name);
      }
      if (tag === 'input' && child.getAttribute('type') !== 'checkbox') { child.remove(); continue; }
      if (tag === 'a') { child.setAttribute('target', '_blank'); child.setAttribute('rel', 'noopener noreferrer'); }
      walk(child);
    }
  };
  walk(doc.body);
  const fragment = document.createDocumentFragment();
  fragment.append(...[...doc.body.childNodes].map((node) => document.importNode(node, true)));
  return fragment;
}

/** Split a deck on lines that hold only --- (outside fenced code). */
export function splitSlides(source: string): string[] {
  const slides: string[] = [];
  let current: string[] = [];
  let fence: string | undefined;
  for (const line of source.replace(/\r\n?/g, '\n').split('\n')) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker && (!fence || marker[0] === fence[0])) fence = fence ? undefined : marker;
    if (!fence && /^\s{0,3}---\s*$/.test(line)) { slides.push(current.join('\n')); current = []; continue; }
    current.push(line);
  }
  slides.push(current.join('\n'));
  return slides.filter((s) => s.trim() !== '');
}

const SAMPLE_DECK = '# Quarterly update\n\nTeam Atlas · December\n\n---\n\n## What we shipped\n\n- New sign-up flow\n- Faster search (**2x**)\n- Dark mode\n\n---\n\n## Next quarter\n\n1. Mobile app beta\n2. Billing clean-up\n\n> Small steps, every week.\n\n---\n\n# Thank you\n\nQuestions?';

const DECK_CSS = 'html,body{margin:0;height:100%;background:#000}body{display:grid;place-items:center;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}'
  + 'section{display:none;box-sizing:border-box;width:min(100vw,calc(100vh*16/9));aspect-ratio:16/9;background:#fff;color:#1d1d1f;padding:4% 7%;flex-direction:column;justify-content:center;font-size:min(2.6vw,4.6vh);line-height:1.35;overflow:hidden}'
  + 'section.on{display:flex}h1{font-size:2.1em;margin:0 0 .3em}h2{font-size:1.6em;margin:0 0 .4em}pre{font-size:.75em;background:#f3f3f3;padding:.6em}img{max-width:100%;max-height:60vh}'
  + 'table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:.2em .5em}#n{position:fixed;right:12px;bottom:8px;color:#888;font:12px system-ui}';
const DECK_JS = 'var s=document.querySelectorAll("section"),i=0;function go(n){i=Math.max(0,Math.min(s.length-1,n));s.forEach(function(e,k){e.classList.toggle("on",k===i)});document.getElementById("n").textContent=(i+1)+" / "+s.length}'
  + 'document.addEventListener("keydown",function(e){if(["ArrowRight","PageDown"," "].indexOf(e.key)>=0){e.preventDefault();go(i+1)}else if(["ArrowLeft","PageUp"].indexOf(e.key)>=0){e.preventDefault();go(i-1)}else if(e.key==="Home")go(0);else if(e.key==="End")go(s.length-1);else if(e.key==="f")document.documentElement.requestFullscreen()});'
  + 'document.addEventListener("click",function(e){if(!e.target.closest("a"))go(e.clientX<innerWidth/3?i-1:i+1)});go(0);';

export const markdownSlides: WebApp = {
  ...markdownSlidesMeta,
  mount(root) {
    const scope = new Scope();
    const area = h('textarea', { rows: 18, value: readSetting(KEYS.slides) ?? SAMPLE_DECK, spellcheck: true, attrs: { 'aria-label': 'Slides in Markdown' } });
    const preview = h('div', { className: 'wa-slide-body' });
    const show = h('div', { className: 'wa-slides-show', tabIndex: -1 });
    const showSlide = h('div', { className: 'wa-slide-body' });
    show.append(h('div', { className: 'wa-slide' }, showSlide));
    const position = h('span', { className: 'wa-habit-range', attrs: { 'aria-live': 'polite' } });
    const status = statusLine('');
    let slides: string[] = [];
    let index = 0;
    const render = (target: HTMLElement, i: number) => target.replaceChildren(cleanHtml(renderMarkdown(slides[i] ?? '', true).html));
    const draw = () => {
      slides = splitSlides(area.value);
      index = Math.min(index, Math.max(0, slides.length - 1));
      render(preview, index);
      if (document.fullscreenElement === show) render(showSlide, index);
      position.textContent = slides.length ? `Slide ${index + 1} of ${slides.length}` : 'No slides';
      prev.disabled = index === 0;
      next.disabled = index >= slides.length - 1;
    };
    let pending = 0;
    // A slide chosen while an edit waits to be drawn is chosen from the deck as typed, and the cursor no longer decides.
    const go = (to: number) => {
      if (pending) { clearTimeout(pending); pending = 0; slides = splitSlides(area.value); }
      index = Math.max(0, Math.min(slides.length - 1, to));
      draw();
    };
    // The preview follows the slide the cursor is in.
    const follow = () => {
      const before = area.value.slice(0, area.selectionStart);
      const at = splitSlides(`${before}\u0000`).length - 1;
      if (at !== index && at >= 0) { index = at; draw(); }
    };
    area.addEventListener('input', () => {
      writeSetting(KEYS.slides, area.value === SAMPLE_DECK ? null : area.value);
      clearTimeout(pending);
      pending = window.setTimeout(() => { pending = 0; draw(); follow(); }, 120);
    });
    area.addEventListener('click', follow);
    area.addEventListener('keyup', follow);
    scope.add(() => clearTimeout(pending));
    const prev = button('← Previous', () => go(index - 1));
    const next = button('Next →', () => go(index + 1));
    const present = button('Present', async () => {
      if (!show.requestFullscreen) return setStatus(status, 'This browser cannot show a page full screen.', 'error');
      render(showSlide, index);
      try { await show.requestFullscreen(); show.focus(); } catch { setStatus(status, 'Full screen was refused.', 'error'); }
    }, 'primary');
    show.addEventListener('click', (event) => { if (!(event.target as HTMLElement).closest('a')) go(event.clientX < innerWidth / 3 ? index - 1 : index + 1); });
    const ownKey = controlKeys(scope, root);
    scope.on(window, 'keydown', (event: KeyboardEvent) => {
      if (document.fullscreenElement !== show && ownKey(event)) return;
      if (['ArrowRight', 'PageDown', ' '].includes(event.key) && (document.fullscreenElement === show || event.key !== ' ')) { event.preventDefault(); go(index + 1); }
      else if (['ArrowLeft', 'PageUp'].includes(event.key)) { event.preventDefault(); go(index - 1); }
      else if (event.key === 'Home' && document.fullscreenElement === show) go(0);
      else if (event.key === 'End' && document.fullscreenElement === show) go(slides.length - 1);
    });
    const exportDeck = button('Save as HTML', () => {
      const sections = slides.map((slide) => {
        const holder = document.createElement('div');
        holder.append(cleanHtml(renderMarkdown(slide, true).html));
        return `<section>${holder.innerHTML}</section>`;
      }).join('\n');
      const title = (/^#{1,2}\s+(.+)$/m.exec(slides[0] ?? '')?.[1] ?? 'Slides').replace(/[<>&"]/g, '');
      const html = `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${title}</title>\n<style>${DECK_CSS}</style>\n</head>\n<body>\n${sections}\n<div id="n"></div>\n<script>${DECK_JS}</script>\n</body>\n</html>\n`;
      saveBlob(new Blob([html], { type: 'text/html' }), 'slides.html');
      setStatus(status, `Saved ${slides.length} slide${slides.length === 1 ? '' : 's'} as slides.html: open it in any browser and use the arrow keys (f for full screen).`, 'ok');
    });
    const reset = button('Start again', () => {
      if (area.value !== SAMPLE_DECK && !confirm('Start again from the sample deck? Your slides will be replaced.')) return;
      area.value = SAMPLE_DECK; writeSetting(KEYS.slides, null); index = 0; draw(); });
    draw();
    root.append(
      h('div', { className: 'wa-slides-layout' }, field('Markdown, slides separated by a line with ---', area),
        h('div', {}, h('div', { className: 'wa-slide', attrs: { role: 'region', 'aria-label': 'Slide preview' } }, preview), row(prev, position, next))),
      status, row(present, exportDeck, reset), show,
      note('Present shows the slides full screen: arrow keys, space or a click move on, Escape ends. Your deck is kept in this browser only.'),
    );
    return scope.dispose;
  },
};
