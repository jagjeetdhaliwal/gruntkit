// A calibrated screen ruler, a protractor, a reading ruler and a responsive preview. The ruler's
// calibration is kept in this browser; nothing is sent anywhere.
import { KEYS, readSetting, writeSetting } from '../storage.ts';
import { Scope, button, check, field, h, note, numberInput, readNumber, row, select, setStatus, statusLine } from './dom.ts';
import { protractorMeta, readingRulerMeta, responsiveTesterMeta, rulerMeta } from './measure-meta.ts';
import type { WebApp } from './types.ts';
import './measure.css';

const SVG = 'http://www.w3.org/2000/svg';
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, text?: string): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  if (text !== undefined) el.textContent = text;
  return el;
}

// ----- ruler -----

/** A bank card (ISO/IEC 7810 ID-1) is 85.60 mm wide. */
const CARD_MM = 85.6;
/** CSS defines 96 px to the inch; a screen shows that size only if its scaling happens to match. */
const DEFAULT_PX_PER_MM = 96 / 25.4;

export const ruler: WebApp = {
  ...rulerMeta,
  mount(root) {
    const scope = new Scope();
    let saved = Number(readSetting(KEYS.ruler));
    let pxPerMm = saved > 1 && saved < 20 ? saved : DEFAULT_PX_PER_MM;
    const unit = select([['cm', 'Centimetres'], ['in', 'Inches']], 'cm');
    const holder = h('div', { className: 'wa-ruler', attrs: { role: 'img' } });
    const status = statusLine('');
    const cardWidth = numberInput(Math.round(CARD_MM * pxPerMm * 10) / 10, 150, 900, 0.1);
    const card = h('div', { className: 'wa-ruler-card', attrs: { 'aria-hidden': 'true' } }, 'Card');

    const draw = () => {
      const width = Math.max(200, holder.clientWidth || 800);
      const inches = unit.value === 'in';
      const step = inches ? (pxPerMm * 25.4) / 16 : pxPerMm; // a tick per 1/16 in or per mm
      const ticks = Math.floor((width - 2) / step);
      const art = svg('svg', { width, height: 72, viewBox: `0 0 ${width} 72` });
      art.append(svg('rect', { x: 0, y: 0, width, height: 72, class: 'wa-ruler-body' }));
      for (let i = 0; i <= ticks; i++) {
        const x = 1 + i * step;
        const major = inches ? i % 16 === 0 : i % 10 === 0;
        const half = inches ? i % 8 === 0 : i % 5 === 0;
        const length = major ? 30 : half ? 20 : inches && i % 4 === 0 ? 15 : inches && i % 2 === 0 ? 11 : 9;
        art.append(svg('line', { x1: x, y1: 0, x2: x, y2: length, class: 'wa-ruler-tick' }));
        if (major) art.append(svg('text', { x: x + (i === 0 ? 3 : 0), y: 46, 'text-anchor': i === 0 ? 'start' : 'middle', class: 'wa-ruler-label' }, String(inches ? i / 16 : i / 10)));
      }
      art.append(svg('text', { x: width - 6, y: 64, 'text-anchor': 'end', class: 'wa-ruler-unit' }, inches ? 'in' : 'cm'));
      holder.setAttribute('aria-label', `Ruler in ${inches ? 'inches' : 'centimetres'}`);
      holder.replaceChildren(art);
      card.style.width = `${CARD_MM * pxPerMm}px`;
      card.style.height = `${53.98 * pxPerMm}px`;
      const perCm = Math.round(pxPerMm * 100) / 10;
      setStatus(status, saved > 1 && pxPerMm === saved ? `Calibrated: 1 cm is ${perCm} CSS pixels on this screen.` : `Not calibrated: 1 cm is drawn as ${perCm} CSS pixels, which is only exact on some screens.`);
    };

    cardWidth.addEventListener('input', () => {
      pxPerMm = readNumber(cardWidth, CARD_MM * DEFAULT_PX_PER_MM, 150, 900) / CARD_MM;
      draw();
    });
    // Once typing is done, show the width actually used (5 becomes 150).
    cardWidth.addEventListener('change', () => { cardWidth.value = String(Math.round(CARD_MM * pxPerMm * 10) / 10); });
    const save = button('Save calibration', () => {
      writeSetting(KEYS.ruler, String(pxPerMm));
      saved = pxPerMm;
      draw();
      setStatus(status, `Saved: 1 cm is ${Math.round(pxPerMm * 100) / 10} CSS pixels on this screen.`, 'ok');
    }, 'primary');
    const reset = button('Forget calibration', () => {
      writeSetting(KEYS.ruler, null);
      saved = 0;
      pxPerMm = DEFAULT_PX_PER_MM;
      cardWidth.value = String(Math.round(CARD_MM * pxPerMm * 10) / 10);
      draw();
    });
    unit.addEventListener('change', draw);
    scope.on(window, 'resize', draw);
    root.append(
      row(field('Units', unit)),
      holder, status,
      h('h3', { textContent: 'Calibrate' }),
      note('Hold a bank card (or any ID-1 card, 85.6 mm wide) against the screen and change the width until the box below is exactly as wide as the card.'),
      row(field('Card width on screen (CSS pixels)', cardWidth, '150 to 900.'), save, reset),
      card,
    );
    draw();
    // The ruler fills the width it is given once it is on the page.
    requestAnimationFrame(draw);
    return scope.dispose;
  },
};

// ----- protractor -----

export const protractor: WebApp = {
  ...protractorMeta,
  mount(root) {
    const scope = new Scope();
    let angle = 45;
    const full = check('Full circle (0-360°)');
    const reading = h('div', { className: 'wa-big wa-angle', attrs: { 'aria-live': 'polite' } });
    const typed = numberInput(angle, 0, 360, 'any');
    const size = 360;
    const art = svg('svg', { viewBox: `0 0 ${size} ${size}`, class: 'wa-protractor' });
    const face = svg('g');
    const arm = svg('line', { class: 'wa-protractor-arm' });
    const base = svg('line', { class: 'wa-protractor-base' });
    const handle = svg('circle', { r: 10, class: 'wa-protractor-handle', tabindex: 0, role: 'slider', 'aria-label': 'Angle', 'aria-valuemin': 0 });
    art.append(face, base, arm, handle);
    const c = size / 2;
    const radius = 160;

    const drawFace = () => {
      const max = full.input.checked ? 360 : 180;
      face.replaceChildren(svg('path', { d: full.input.checked ? `M${c - radius} ${c}A${radius} ${radius} 0 1 1 ${c + radius} ${c}A${radius} ${radius} 0 1 1 ${c - radius} ${c}Z` : `M${c - radius} ${c}A${radius} ${radius} 0 0 1 ${c + radius} ${c}Z`, class: 'wa-protractor-face' }));
      for (let d = 0; d <= max; d++) {
        if (d === 360) break;
        const rad = (d * Math.PI) / 180;
        const len = d % 10 === 0 ? 16 : d % 5 === 0 ? 11 : 6;
        const [cos, sin] = [Math.cos(rad), -Math.sin(rad)];
        face.append(svg('line', { x1: c + cos * radius, y1: c + sin * radius, x2: c + cos * (radius - len), y2: c + sin * (radius - len), class: 'wa-protractor-tick' }));
        if (d % 10 === 0) face.append(svg('text', { x: c + cos * (radius - 30), y: c + sin * (radius - 30) + 4, 'text-anchor': 'middle', class: 'wa-protractor-label' }, String(d)));
      }
      handle.setAttribute('aria-valuemax', String(max));
      art.setAttribute('viewBox', full.input.checked ? `0 0 ${size} ${size}` : `0 ${c - radius - 10} ${size} ${radius + 30}`);
    };
    const set = (value: number) => {
      const max = full.input.checked ? 360 : 180;
      angle = Math.round(Math.min(max, Math.max(0, value)) * 10) / 10;
      const rad = (angle * Math.PI) / 180;
      const [x, y] = [c + Math.cos(rad) * radius, c - Math.sin(rad) * radius];
      base.setAttribute('x1', String(c)); base.setAttribute('y1', String(c)); base.setAttribute('x2', String(c + radius)); base.setAttribute('y2', String(c));
      arm.setAttribute('x1', String(c)); arm.setAttribute('y1', String(c)); arm.setAttribute('x2', String(x)); arm.setAttribute('y2', String(y));
      handle.setAttribute('cx', String(x)); handle.setAttribute('cy', String(y));
      handle.setAttribute('aria-valuenow', String(angle));
      handle.setAttribute('aria-valuetext', `${angle} degrees`);
      reading.textContent = `${angle}°`;
      if (document.activeElement !== typed) typed.value = String(angle);
    };
    const fromPointer = (event: PointerEvent) => {
      const box = art.getBoundingClientRect();
      const view = art.viewBox.baseVal;
      const x = view.x + ((event.clientX - box.left) / box.width) * view.width;
      const y = view.y + ((event.clientY - box.top) / box.height) * view.height;
      let deg = (Math.atan2(c - y, x - c) * 180) / Math.PI;
      if (deg < 0) deg = full.input.checked ? deg + 360 : deg < -90 ? 180 : 0;
      set(Math.round(deg));
    };
    let dragging = false;
    art.addEventListener('pointerdown', (event) => { dragging = true; art.setPointerCapture(event.pointerId); fromPointer(event); });
    art.addEventListener('pointermove', (event) => { if (dragging) fromPointer(event); });
    art.addEventListener('pointerup', () => { dragging = false; });
    handle.addEventListener('keydown', (event) => {
      const by = event.shiftKey ? 10 : 1;
      if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') set(angle + by);
      else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') set(angle - by);
      else if (event.key === 'Home') set(0);
      else if (event.key === 'End') set(full.input.checked ? 360 : 180);
      else return;
      event.preventDefault();
    });
    typed.addEventListener('input', () => {
      const value = readNumber(typed, angle, 0, 360);
      // Angles past 180° need the full circle, so turn it on rather than clamp.
      if (value > 180 && !full.input.checked) { full.input.checked = true; drawFace(); }
      set(value);
    });
    // Once typing is done, show the angle actually drawn (-5 becomes 0, 400 becomes 360).
    typed.addEventListener('change', () => { typed.value = String(angle); });
    full.input.addEventListener('change', () => { drawFace(); set(angle); });
    drawFace();
    set(angle);
    root.append(reading, art, row(field('Angle (degrees)', typed, '0 to 180, or up to 360 with Full circle.'), full.el),
      note('Drag anywhere on the protractor, or focus the round handle and use the arrow keys (Shift for 10° steps). The reflex angle is 360° minus the reading.'));
    return scope.dispose;
  },
};

// ----- reading ruler -----

const SAMPLE = 'Paste or type the text you want to read here. The band follows your pointer (tap a line on a touch screen), or use the arrow keys, Page Up and Page Down once the text has focus. Change the band height and tint below to suit you.';

export const readingRuler: WebApp = {
  ...readingRulerMeta,
  mount(root) {
    const scope = new Scope();
    const input = h('textarea', { rows: 5, value: SAMPLE, attrs: { 'aria-label': 'Text to read' } });
    const text = h('div', { className: 'wa-read-text', tabIndex: 0, attrs: { 'aria-label': 'Reading area; arrow keys move the band' } });
    const band = h('div', { className: 'wa-read-band', attrs: { 'aria-hidden': 'true' } });
    const above = h('div', { className: 'wa-read-shade', attrs: { 'aria-hidden': 'true' } });
    const below = h('div', { className: 'wa-read-shade', attrs: { 'aria-hidden': 'true' } });
    const stage = h('div', { className: 'wa-read' }, text, above, band, below);
    const height = numberInput(2, 1, 6);
    const tint = select([['#fde68a', 'Yellow'], ['#bfdbfe', 'Blue'], ['#bbf7d0', 'Green'], ['#fbcfe8', 'Pink'], ['transparent', 'None']], '#fde68a');
    const dim = check('Dim the other lines', true);
    const size = select([['18', 'Normal'], ['22', 'Large'], ['28', 'Extra large']], '22');
    let top = 0;

    const lineHeight = () => Number(size.value) * 1.6;
    const place = (y: number) => {
      const bandHeight = lineHeight() * readNumber(height, 2, 1, 6);
      top = Math.max(0, Math.min(text.scrollHeight - bandHeight, y));
      band.style.top = `${top}px`;
      band.style.height = `${bandHeight}px`;
      band.style.background = tint.value;
      above.style.top = '0px';
      above.style.height = `${top}px`;
      below.style.top = `${top + bandHeight}px`;
      below.style.height = `${Math.max(0, text.scrollHeight - top - bandHeight)}px`;
      above.hidden = below.hidden = !dim.input.checked;
      band.dataset.line = String(Math.round(top / lineHeight()) + 1);
    };
    const show = () => {
      text.style.fontSize = `${size.value}px`;
      text.style.lineHeight = `${lineHeight()}px`;
      text.replaceChildren(...input.value.split(/\n/).map((line) => h('p', { textContent: line || ' ' })));
      place(top);
    };
    const follow = (event: PointerEvent) => {
      const box = stage.getBoundingClientRect();
      place(event.clientY - box.top - (lineHeight() * readNumber(height, 2, 1, 6)) / 2);
    };
    stage.addEventListener('pointermove', follow);
    // A tap gives no pointermove on a touch screen, so a press also moves the band.
    stage.addEventListener('pointerdown', follow);
    text.addEventListener('keydown', (event) => {
      // A page step is most of the window, in whole lines.
      const pageStep = Math.max(1, Math.floor((window.innerHeight * 0.8) / lineHeight())) * lineHeight();
      if (event.key === 'ArrowDown') place(top + lineHeight());
      else if (event.key === 'ArrowUp') place(top - lineHeight());
      else if (event.key === 'PageDown') place(top + pageStep);
      else if (event.key === 'PageUp') place(top - pageStep);
      else if (event.key === 'Home') place(0);
      else if (event.key === 'End') place(text.scrollHeight);
      else return;
      event.preventDefault();
      // The page does not scroll by itself (the key's default is stopped), so bring the band into view.
      band.scrollIntoView({ block: 'nearest' });
    });
    input.addEventListener('input', show);
    for (const control of [height, tint, size]) control.addEventListener('input', show);
    for (const control of [tint, size, dim.input]) control.addEventListener('change', show);
    root.append(field('Text', input), row(field('Band height (lines)', height), field('Tint', tint), field('Text size', size), dim.el), stage,
      note('Nothing you paste leaves this page.'));
    show();
    return scope.dispose;
  },
};

// ----- responsive preview -----

const WIDTHS: [number, string][] = [[320, 'Small phone'], [375, 'Phone'], [414, 'Large phone'], [768, 'Tablet'], [1024, 'Small laptop'], [1280, 'Desktop']];
const STARTER = `<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body { font-family: system-ui, sans-serif; margin: 0; padding: 16px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
  .card { border: 1px solid #ccc; border-radius: 8px; padding: 12px; }
</style>
<h1>My page</h1>
<div class="cards">
  <div class="card">One</div><div class="card">Two</div><div class="card">Three</div>
</div>`;

export const responsiveTester: WebApp = {
  ...responsiveTesterMeta,
  mount(root) {
    const scope = new Scope();
    const source = h('textarea', { rows: 12, value: STARTER, spellcheck: false, wrap: 'off', attrs: { 'aria-label': 'HTML to preview' } });
    const picks = WIDTHS.map(([width, label]) => ({ width, box: check(`${label} ${width}`, width === 375 || width === 768 || width === 1280) }));
    const custom = numberInput(0, 0, 3840);
    const tall = numberInput(640, 200, 2000);
    const frames = h('div', { className: 'wa-resp' });
    const status = statusLine('');
    let pending = 0;
    let room = 0;
    // Wide frames are drawn smaller so they fit the space there is (at most 420 px, less on a phone);
    // the page inside still lays out at full width.
    const fit = () => {
      room = Math.min(420, (frames.clientWidth || 422) - 2);
      for (const item of frames.querySelectorAll<HTMLElement>('.wa-resp-item')) {
        const [width, height] = [Number(item.dataset.width), Number(item.dataset.height)];
        const scale = Math.min(1, room / width);
        const frame = item.querySelector('iframe')!;
        const box = item.querySelector<HTMLElement>('.wa-resp-box')!;
        frame.style.transform = `scale(${scale})`;
        box.style.width = `${Math.round(width * scale)}px`;
        box.style.height = `${Math.round(height * scale)}px`;
        item.querySelector('figcaption')!.textContent = `${width} px${scale < 1 ? ` (shown at ${Math.round(scale * 100)}%)` : ''}`;
      }
    };
    const render = () => {
      const extra = readNumber(custom, 0, 0, 3840);
      const widths = [...picks.filter((p) => p.box.input.checked).map((p) => p.width), ...(extra >= 200 ? [extra] : [])];
      const height = readNumber(tall, 640, 200, 2000);
      frames.replaceChildren(...widths.map((width) => {
        const frame = h('iframe', { title: `Preview at ${width} pixels wide`, referrerPolicy: 'no-referrer', width: String(width), height: String(height) });
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.srcdoc = source.value;
        const box = h('div', { className: 'wa-resp-box' }, frame);
        return h('figure', { className: 'wa-resp-item', attrs: { 'data-width': String(width), 'data-height': String(height) } }, h('figcaption'), box);
      }));
      fit();
      const parts = [widths.length ? `Showing ${widths.length} width${widths.length === 1 ? '' : 's'}.` : 'Pick at least one width.'];
      if (extra > 0 && extra < 200) parts.push('Widths under 200 px are not shown.');
      // A frame ignores the viewport tag, so a page without one would look better here than on a phone.
      if (!/<meta\b[^>]*name\s*=\s*["']?viewport/i.test(source.value)) parts.push('This HTML has no viewport meta tag: a real phone would lay it out about 980 px wide and shrink it, not as shown here.');
      setStatus(status, parts.join(' '));
    };
    const later = () => { clearTimeout(pending); pending = window.setTimeout(render, 400); };
    scope.add(() => clearTimeout(pending));
    source.addEventListener('input', later);
    for (const p of picks) p.box.input.addEventListener('change', render);
    custom.addEventListener('input', later);
    tall.addEventListener('input', later);
    scope.on(window, 'resize', () => { if (Math.min(420, frames.clientWidth - 2) !== room) fit(); });
    root.append(field('HTML', source), row(...picks.map((p) => p.box.el)), row(field('Another width (px)', custom, '200 to 3840.'), field('Frame height (px)', tall)), status, frames,
      note('Each frame is sandboxed: scripts run, but cannot reach this page, its storage or your cookies.'));
    render();
    // The frames fit the width they are given once they are on the page.
    requestAnimationFrame(fit);
    return scope.dispose;
  },
};
