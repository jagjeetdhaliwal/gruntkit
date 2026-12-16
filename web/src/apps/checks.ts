// Device checks (reaction time, dead pixels, refresh rate, mouse buttons, gamepads),
// a breathing pacer and a webcam photo booth. All of it runs in the page: the camera
// opens only from a button press and nothing is uploaded.
import { Scope, button, check, downloadLink, field, fileStamp, h, note, row, select, setStatus, statusLine } from './dom.ts';
import { breathingMeta, deadPixelMeta, gamepadTesterMeta, mouseTestMeta, photoBoothMeta, reactionTimeMeta, refreshRateMeta } from './checks-meta.ts';
import type { WebApp } from './types.ts';
import './checks.css';

// ----- reaction time -----

const TRIES = 5;

export const reactionTimeTest: WebApp = {
  ...reactionTimeMeta,
  mount(root) {
    const scope = new Scope();
    const pad = h('button', { type: 'button', className: 'wa-react', attrs: { 'data-state': 'idle' } });
    const results = h('ol', { className: 'wa-react-list', attrs: { 'aria-label': 'Times' } });
    const status = statusLine('Five tries. Wait for green, then click as fast as you can.');
    let state: 'idle' | 'wait' | 'go' | 'early' | 'shown' = 'idle';
    let timeout = 0;
    let shownAt = 0;
    let times: number[] = [];
    const show = (next: typeof state, text: string) => { state = next; pad.dataset.state = next; pad.textContent = text; };
    const arm = () => {
      show('wait', 'Wait for green…');
      setStatus(status, `Try ${times.length + 1} of ${TRIES}: wait for green…`);
      timeout = window.setTimeout(() => { show('go', 'Click!'); shownAt = performance.now(); }, 1500 + Math.random() * 2500);
    };
    const summary = () => {
      const avg = Math.round(times.reduce((a, b) => a + b, 0) / times.length);
      return `Average ${avg} ms, best ${Math.min(...times)} ms over ${times.length} tries.`;
    };
    const hit = (at: number) => {
      if (state === 'idle' || state === 'early' || state === 'shown') {
        if (state === 'shown' && times.length >= TRIES) { times = []; results.replaceChildren(); }
        return arm();
      }
      if (state === 'wait') {
        clearTimeout(timeout);
        show('early', 'Too soon! Click to try again.');
        return setStatus(status, 'That was before the green. This try does not count.', 'error');
      }
      const ms = Math.round(at - shownAt);
      times.push(ms);
      results.append(h('li', { textContent: `${ms} ms` }));
      if (times.length >= TRIES) {
        show('shown', `${ms} ms. Click to start again.`);
        setStatus(status, summary(), 'ok');
      } else {
        show('shown', `${ms} ms. Click for try ${times.length + 1} of ${TRIES}.`);
        setStatus(status, `Try ${times.length} of ${TRIES}: ${ms} ms.`);
      }
    };
    // pointerdown is the moment of the press, earlier than click.
    pad.addEventListener('pointerdown', (event) => { event.preventDefault(); hit(event.timeStamp || performance.now()); });
    pad.addEventListener('keydown', (event) => { if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) { event.preventDefault(); hit(event.timeStamp || performance.now()); } });
    pad.addEventListener('click', (event) => event.preventDefault());
    // Space or Enter works anywhere on the page, not only with the panel focused, except where those keys
    // already do something (a text box, a button, a link).
    scope.on(window, 'keydown', (event: KeyboardEvent) => {
      if ((event.key !== ' ' && event.key !== 'Enter') || event.repeat || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target === pad || target?.closest('input, textarea, select, button, a[href], summary, [contenteditable], [role=button]')) return;
      event.preventDefault();
      hit(event.timeStamp || performance.now());
    });
    scope.add(() => clearTimeout(timeout));
    show('idle', 'Click or press Space to start');
    root.append(pad, status, results, note('Most people score 200 to 300 ms with a mouse. Screen lag and the mouse add a little to every time.'));
    return scope.dispose;
  },
};

// ----- dead pixels -----

const COLOURS: [string, string][] = [['#000000', 'Black'], ['#ffffff', 'White'], ['#ff0000', 'Red'], ['#00ff00', 'Green'], ['#0000ff', 'Blue'], ['#808080', 'Grey'], ['#00ffff', 'Cyan'], ['#ff00ff', 'Magenta'], ['#ffff00', 'Yellow']];

export const deadPixelTest: WebApp = {
  ...deadPixelMeta,
  mount(root) {
    const scope = new Scope();
    let index = 0;
    const screen = h('div', { className: 'wa-pixels', tabIndex: 0, attrs: { role: 'img' } });
    const label = h('p', { className: 'wa-pixels-label', attrs: { 'aria-live': 'polite' } });
    const status = statusLine('');
    const paint = () => {
      const [colour, name] = COLOURS[index]!;
      screen.style.background = colour;
      screen.setAttribute('aria-label', `${name} screen`);
      label.textContent = `${name} (${index + 1} of ${COLOURS.length})`;
      swatches.forEach((b, i) => b.setAttribute('aria-pressed', String(i === index)));
    };
    const go = (to: number) => { index = (to + COLOURS.length) % COLOURS.length; paint(); };
    const swatches = COLOURS.map(([colour, name], i) => {
      const b = button(name, () => go(i), 'wa-swatch');
      b.style.setProperty('--swatch', colour);
      return b;
    });
    screen.addEventListener('click', () => go(index + 1));
    scope.on(window, 'keydown', (event: KeyboardEvent) => {
      if (document.fullscreenElement !== screen && event.target !== screen) return;
      if (event.key === 'ArrowRight' || event.key === ' ') { event.preventDefault(); go(index + 1); }
      else if (event.key === 'ArrowLeft') { event.preventDefault(); go(index - 1); }
    });
    const full = button('Full screen', async () => {
      try { await screen.requestFullscreen(); screen.focus(); } catch { setStatus(status, 'Full screen was refused. Make the window as large as you can instead.', 'error'); }
    }, 'primary');
    paint();
    root.append(full, h('div', { className: 'wa-swatches', attrs: { role: 'group', 'aria-label': 'Colour' } }, ...swatches), screen, label, status,
      note('Go full screen, then click or press the arrow keys to step through the colours. A dot that stays black on white is dead; one that stays lit on black is stuck. Check the edges on black for backlight bleed.'));
    return scope.dispose;
  },
};

// ----- refresh rate -----

/** The refresh rate a run of frame times points to, snapped to a common rate when close. */
export function refreshRate(intervals: readonly number[]): { hz: number; common?: number; jitter: number } {
  const sorted = [...intervals].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const hz = median > 0 ? 1000 / median : 0;
  const mean = intervals.reduce((a, b) => a + b, 0) / Math.max(1, intervals.length);
  const jitter = Math.sqrt(intervals.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, intervals.length));
  const common = [24, 30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 170, 180, 200, 240, 280, 360, 480, 500].find((r) => Math.abs(r - hz) / r < 0.03);
  return { hz, common, jitter };
}

export const refreshRateTest: WebApp = {
  ...refreshRateMeta,
  mount(root) {
    const scope = new Scope();
    // The figures change twice a second, so only the status line is announced, and only when the reading changes.
    const value = h('p', { className: 'wa-big', textContent: '– Hz' });
    const detail = h('p', { className: 'wa-note' });
    const status = statusLine('Measuring… keep this tab in front and the mouse still.');
    const bar = h('div', { className: 'wa-refresh-bar' }, h('span'));
    let frame = 0;
    let last = 0;
    let intervals: number[] = [];
    let shown = 0;
    const tick = (now: number) => {
      if (last) intervals.push(now - last);
      last = now;
      if (intervals.length > 240) intervals = intervals.slice(-240);
      bar.style.setProperty('--x', String((now / 1000) % 1));
      if (now - shown > 500 && intervals.length >= 30) {
        shown = now;
        const { hz, common, jitter } = refreshRate(intervals);
        const reading = `${common ?? Math.round(hz)} Hz`;
        if (value.textContent !== reading) value.textContent = reading;
        detail.textContent = `Frames arrive every ${(1000 / hz).toFixed(2)} ms (±${jitter.toFixed(2)} ms), about ${hz.toFixed(1)} a second.`;
        // Announce once the run is long enough to have settled (about 2 s at 60 Hz).
        const said = common ? `About ${common} frames a second: a ${common} Hz screen.` : `About ${Math.round(hz)} frames a second.`;
        if (intervals.length >= 120 && status.textContent !== said) setStatus(status, said, 'ok');
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    scope.on(document, 'visibilitychange', () => { intervals = []; last = 0; });
    scope.add(() => cancelAnimationFrame(frame));
    const again = button('Measure again', () => { intervals = []; last = 0; value.textContent = '– Hz'; detail.textContent = ''; setStatus(status, 'Measuring…'); });
    root.append(value, bar, status, detail, row(again),
      note('Browsers draw once per screen refresh, so counting frames gives the rate. Battery saving, a hidden tab or a busy computer can show less than the screen can do; on a variable-rate (ProMotion) screen the browser may run slower when nothing moves.'));
    return scope.dispose;
  },
};

// ----- mouse buttons -----

const BUTTONS = ['Left', 'Middle', 'Right', 'Back', 'Forward'];

export const mouseTest: WebApp = {
  ...mouseTestMeta,
  mount(root) {
    const scope = new Scope();
    const threshold = select([['80', '80 ms'], ['50', '50 ms'], ['120', '120 ms']], '80');
    const pad = h('div', { className: 'wa-mouse-pad', tabIndex: 0, attrs: { role: 'application', 'aria-label': 'Test area: click, right-click and scroll here' }, textContent: 'Click, right-click and scroll here' });
    const cells = BUTTONS.map((name) => h('li', { attrs: { 'data-button': name } }, h('strong', { textContent: name }), h('span', { textContent: '0 clicks' })));
    const wheel = h('li', {}, h('strong', { textContent: 'Wheel' }), h('span', { textContent: 'up 0 · down 0' }));
    const status = statusLine('Nothing pressed yet.');
    const counts = BUTTONS.map(() => 0);
    const doubles = BUTTONS.map(() => 0);
    const lastUp = BUTTONS.map(() => -Infinity);
    let up = 0;
    let down = 0;
    const draw = (i: number) => {
      cells[i]!.querySelector('span')!.textContent = `${counts[i]} click${counts[i] === 1 ? '' : 's'}${doubles[i] ? ` · ${doubles[i]} too fast` : ''}`;
      cells[i]!.dataset.warn = String(doubles[i]! > 0);
    };
    // The buttons' bits in PointerEvent.buttons, in the order of PointerEvent.button (left, middle, right, back, forward).
    const BITS = [1, 4, 2, 8, 16];
    const held = BUTTONS.map(() => false);
    const press = (i: number, at: number) => {
      held[i] = true;
      cells[i]!.classList.add('down');
      const gap = at - lastUp[i]!;
      counts[i]!++;
      if (gap < Number(threshold.value)) {
        doubles[i]!++;
        setStatus(status, `${BUTTONS[i]} pressed again ${Math.round(gap)} ms after letting go: faster than a finger, so the switch may be bouncing.`, 'error');
      } else setStatus(status, `${BUTTONS[i]} button works.`);
      draw(i);
    };
    const release = (i: number, at: number) => {
      held[i] = false;
      cells[i]!.classList.remove('down');
      lastUp[i] = at;
    };
    pad.addEventListener('pointerdown', (event) => {
      if (event.pointerType !== 'mouse') return;
      const i = event.button;
      if (i < 0 || i >= BUTTONS.length) return;
      event.preventDefault();
      press(i, event.timeStamp);
    });
    // A button pressed or let go while another is held comes as a pointermove that names the button, not as a
    // pointerdown or pointerup: the pointer is already down.
    pad.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'mouse') return;
      const i = event.button;
      if (i < 0 || i >= BUTTONS.length) return;
      const down = (event.buttons & BITS[i]!) !== 0;
      if (down && !held[i]) press(i, event.timeStamp);
      else if (!down && held[i]) release(i, event.timeStamp);
    });
    pad.addEventListener('pointerup', (event) => {
      const i = event.button;
      if (i < 0 || i >= BUTTONS.length) return;
      release(i, event.timeStamp);
    });
    pad.addEventListener('contextmenu', (event) => event.preventDefault());
    pad.addEventListener('auxclick', (event) => event.preventDefault());
    pad.addEventListener('wheel', (event) => {
      event.preventDefault();
      if (event.deltaY < 0) up++; else if (event.deltaY > 0) down++;
      wheel.querySelector('span')!.textContent = `up ${up} · down ${down}`;
    }, { passive: false });
    // Back and forward would otherwise leave the page.
    scope.on(window, 'mouseup', (event: MouseEvent) => { if (event.button === 3 || event.button === 4) event.preventDefault(); });
    const reset = button('Reset', () => {
      counts.fill(0); doubles.fill(0); up = 0; down = 0;
      BUTTONS.forEach((_, i) => draw(i));
      wheel.querySelector('span')!.textContent = 'up 0 · down 0';
      setStatus(status, 'Counts reset.');
    });
    root.append(pad, h('ul', { className: 'wa-keys wa-mouse-list', attrs: { 'aria-label': 'Buttons' } }, ...cells, wheel), status,
      row(field('Count a press as a double click when it comes within', threshold), reset),
      note('A worn switch sends two clicks for one press, a few milliseconds apart. Click steadily: a "too fast" count that grows means the switch is going. Some browsers keep the back and forward buttons for themselves.'));
    return scope.dispose;
  },
};

// ----- gamepad -----

/** Button names in the browser's standard layout (Xbox name / PlayStation name). */
const STANDARD_BUTTONS = ['A / Cross', 'B / Circle', 'X / Square', 'Y / Triangle', 'LB / L1', 'RB / R1', 'LT / L2', 'RT / R2',
  'Back / Share', 'Start / Options', 'L3', 'R3', 'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right', 'Home'];

export const gamepadTester: WebApp = {
  ...gamepadTesterMeta,
  mount(root) {
    const scope = new Scope();
    const status = statusLine('Connect a controller and press any button on it.');
    const pads = h('div', { className: 'wa-gamepads' });
    if (!('getGamepads' in navigator)) {
      setStatus(status, 'This browser cannot read game controllers.', 'error');
      root.append(status);
      return scope.dispose;
    }
    let frame = 0;
    let seen = '';
    // The panels are built once per set of controllers and then updated in place, so screen readers keep their
    // place and the text can be selected; each frame only touches what changed.
    type View = { update: (p: Gamepad) => void };
    let views: View[] = [];
    const stick = (label: string) => {
      const dot = h('span', { className: 'wa-stick-dot' });
      const ring = h('div', { className: 'wa-stick-ring', attrs: { role: 'img' } }, dot);
      const caption = h('figcaption');
      let last = '';
      const el = h('figure', { className: 'wa-stick' }, ring, caption);
      const update = (x: number, y: number) => {
        const text = `${label} x ${x.toFixed(3)} y ${y.toFixed(3)}`;
        if (text === last) return;
        last = text;
        dot.style.left = `${50 + x * 50}%`;
        dot.style.top = `${50 + y * 50}%`;
        const drift = Math.hypot(x, y);
        ring.setAttribute('aria-label', `${label}: x ${x.toFixed(3)}, y ${y.toFixed(3)}`);
        caption.textContent = `${text}${drift > 0.05 && drift < 0.3 ? ' (drift?)' : ''}`;
      };
      return { el, update };
    };
    const view = (p: Gamepad): { el: HTMLElement; view: View } => {
      const sticks: ReturnType<typeof stick>[] = [];
      for (let a = 0; a + 1 < p.axes.length; a += 2) sticks.push(stick(a === 0 ? 'Left stick' : a === 2 ? 'Right stick' : `Axes ${a}–${a + 1}`));
      const keys = p.buttons.map((_, i) => {
        const name = p.mapping === 'standard' ? STANDARD_BUTTONS[i] : undefined;
        // Pressed shows as colour on screen and as hidden words for screen readers.
        const state = h('span', { className: 'wa-sr' });
        const li = h('li', { textContent: name ? `${name} ` : `${i}` }, name ? h('small', { textContent: String(i) }) : null, state);
        return { li, state, last: '' };
      });
      const el = h('section', { className: 'wa-panel wa-gamepad', attrs: { 'aria-label': p.id } },
        h('h3', { textContent: `${p.index + 1}. ${p.id}` }),
        h('p', { className: 'wa-note', textContent: `Mapping: ${p.mapping || 'not standard'} · ${p.buttons.length} buttons · ${p.axes.length} axes` }),
        h('div', { className: 'wa-row' }, ...sticks.map((s) => s.el)),
        h('ul', { className: 'wa-keys' }, ...keys.map((k) => k.li)));
      const update = (pad: Gamepad) => {
        sticks.forEach((s, n) => s.update(pad.axes[n * 2] ?? 0, pad.axes[n * 2 + 1] ?? 0));
        pad.buttons.forEach((b, i) => {
          const key = keys[i];
          if (!key) return;
          const down = b.pressed || b.value > 0.05;
          const partial = b.value > 0 && b.value < 1 ? ` ${Math.round(b.value * 100)}%` : '';
          const now = `${down}${partial}`;
          if (now === key.last) return;
          key.last = now;
          key.li.classList.toggle('down', down);
          key.state.textContent = down ? ', pressed' : '';
          key.li.dataset.value = partial.trim();
        });
      };
      return { el, view: { update } };
    };
    const tick = () => {
      const list = [...navigator.getGamepads()].filter((p): p is Gamepad => p !== null);
      const key = list.map((p) => `${p.index}:${p.id}:${p.mapping}`).join('|');
      if (key !== seen) {
        seen = key;
        setStatus(status, list.length ? `${list.length} controller${list.length === 1 ? '' : 's'} connected.` : 'Connect a controller and press any button on it.', list.length ? 'ok' : '');
        const built = list.map(view);
        views = built.map((b) => b.view);
        pads.replaceChildren(...built.map((b) => b.el));
      }
      list.forEach((p, i) => views[i]?.update(p));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    scope.add(() => cancelAnimationFrame(frame));
    const rumble = button('Test rumble', () => {
      const p = [...navigator.getGamepads()].find((g): g is Gamepad => g !== null);
      const actuator = (p as (Gamepad & { vibrationActuator?: { playEffect?: (type: string, params: object) => Promise<unknown> } }) | undefined)?.vibrationActuator;
      if (!actuator?.playEffect) return setStatus(status, 'No controller that can rumble was found here.', 'error');
      actuator.playEffect('dual-rumble', { duration: 600, strongMagnitude: 1, weakMagnitude: 1 }).then(
        () => setStatus(status, `Rumble sent to controller ${p!.index + 1} for 0.6 s. If it did not shake, its motors may not work.`, 'ok'),
        () => setStatus(status, `Controller ${p!.index + 1} refused the rumble.`, 'error'));
    });
    root.append(status, pads, row(rumble),
      note('Browsers show a controller only after one of its buttons is pressed. A stick at rest should read close to 0; a value that stays above about 0.05 is drift.'));
    return scope.dispose;
  },
};

// ----- breathing -----

interface Pattern { name: string; steps: [label: string, seconds: number][] }
const PATTERNS: Record<string, Pattern> = {
  box: { name: 'Box breathing (4-4-4-4)', steps: [['Breathe in', 4], ['Hold', 4], ['Breathe out', 4], ['Hold', 4]] },
  '478': { name: '4-7-8 breathing', steps: [['Breathe in', 4], ['Hold', 7], ['Breathe out', 8]] },
  even: { name: 'Slow even breaths (5-5)', steps: [['Breathe in', 5], ['Breathe out', 5]] },
  calm: { name: 'Longer out-breath (4-6)', steps: [['Breathe in', 4], ['Breathe out', 6]] },
};

export const breathingExercise: WebApp = {
  ...breathingMeta,
  mount(root) {
    const scope = new Scope();
    const pattern = select(Object.entries(PATTERNS).map(([id, p]) => [id, p.name] as const), 'box');
    const minutes = select([['1', '1 minute'], ['3', '3 minutes'], ['5', '5 minutes'], ['10', '10 minutes']], '3');
    const circle = h('div', { className: 'wa-breath-circle' });
    const phase = h('p', { className: 'wa-phase', textContent: 'Ready', attrs: { 'aria-live': 'polite' } });
    const count = h('p', { className: 'wa-value', textContent: '' });
    const status = statusLine('Pick a pace and press Start.');
    let timer = 0;
    let running = false;
    const stop = (text = 'Stopped.') => {
      clearInterval(timer);
      running = false;
      startButton.textContent = 'Start';
      circle.style.transitionDuration = '1s';
      circle.dataset.size = 'small';
      phase.textContent = 'Ready';
      count.textContent = '';
      setStatus(status, text);
    };
    const start = () => {
      if (running) return stop();
      running = true;
      startButton.textContent = 'Stop';
      const steps = PATTERNS[pattern.value]!.steps;
      const end = Date.now() + Number(minutes.value) * 60_000;
      let step = -1;
      let left = 0;
      let cycles = 0;
      const next = () => {
        step = (step + 1) % steps.length;
        if (step === 0) cycles++;
        const [label, seconds] = steps[step]!;
        left = seconds;
        phase.textContent = label;
        count.textContent = String(left);
        circle.style.transitionDuration = `${seconds}s`;
        if (label === 'Breathe in') circle.dataset.size = 'big';
        else if (label === 'Breathe out') circle.dataset.size = 'small';
      };
      next();
      setStatus(status, `Breathing: ${PATTERNS[pattern.value]!.name}.`);
      timer = window.setInterval(() => {
        left--;
        if (left > 0) { count.textContent = String(left); return; }
        if (step === steps.length - 1 && Date.now() >= end) return stop(`Done: ${cycles} round${cycles === 1 ? '' : 's'}. Well done.`);
        next();
      }, 1000);
    };
    const startButton = button('Start', start, 'primary');
    // A new pace or length mid-session starts the session again with it, rather than being ignored until Stop.
    for (const choice of [pattern, minutes]) choice.addEventListener('change', () => { if (running) { stop(); start(); } });
    scope.add(() => clearInterval(timer));
    circle.dataset.size = 'small';
    root.append(row(field('Pace', pattern), field('Length', minutes)), h('div', { className: 'wa-breath' }, circle, h('div', { className: 'wa-breath-text' }, phase, count)), status, row(startButton),
      note('Breathe in as the circle grows, hold while it stays still, and breathe out as it shrinks. Stop if you feel dizzy.'));
    return scope.dispose;
  },
};

// ----- photo booth -----

const FILTERS: Record<string, string> = { colour: 'none', mono: 'grayscale(1) contrast(1.1)', sepia: 'sepia(0.85) contrast(1.05)', warm: 'saturate(1.3) sepia(0.2) brightness(1.05)', cool: 'saturate(0.9) hue-rotate(-10deg) brightness(1.05)' };

export const photoBooth: WebApp = {
  ...photoBoothMeta,
  mount(root) {
    const scope = new Scope();
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) {
      root.append(h('p', { className: 'wa-status', textContent: 'This browser cannot open a camera here. The page must be served over HTTPS.', attrs: { role: 'status', 'data-state': 'error' } }));
      return scope.dispose;
    }
    const status = statusLine('The camera stays off until you press the button.');
    const preview = h('video', { muted: true, playsInline: true, hidden: true, className: 'wa-mirror' });
    preview.setAttribute('aria-label', 'Camera preview');
    const flash = h('div', { className: 'wa-booth-count', hidden: true, attrs: { 'aria-live': 'assertive' } });
    const stage = h('div', { className: 'wa-booth' }, preview, flash);
    const shots = select([['3', '3 photos'], ['4', '4 photos'], ['6', '6 photos']], '4');
    const layout = select([['strip', 'Strip (one column)'], ['grid', 'Grid (two columns)']], 'strip');
    const filter = select([['colour', 'Colour'], ['mono', 'Black and white'], ['sepia', 'Sepia'], ['warm', 'Warm'], ['cool', 'Cool']], 'colour');
    const caption = h('input', { type: 'text', maxLength: 40, placeholder: 'Sam\'s birthday', attrs: { 'aria-label': 'Caption' } });
    const mirror = check('Mirror the picture', true);
    const takes = h('ul', { className: 'wa-takes', attrs: { 'aria-label': 'Strips' } });
    let stream: MediaStream | undefined;
    let busy = false;
    let count = 0;
    let cancelled = false;
    const timers = new Map<number, () => void>();
    const wait = (ms: number) => new Promise<void>((resolve) => { const t = window.setTimeout(() => { timers.delete(t); resolve(); }, ms); timers.set(t, resolve); });
    /** Ends a strip in progress: the pending wait returns at once and the loop sees the flag. */
    const cancel = () => {
      cancelled = true;
      for (const [t, resolve] of timers) { clearTimeout(t); resolve(); }
      timers.clear();
    };
    const off = () => {
      cancel();
      stream?.getTracks().forEach((t) => t.stop());
      stream = undefined;
      preview.srcObject = null;
      preview.hidden = true;
    };
    scope.add(off);
    const sync = () => {
      power.textContent = stream ? 'Turn off camera' : 'Turn on camera';
      shoot.textContent = busy ? 'Stop' : 'Take photos';
      shoot.disabled = !stream;
      power.disabled = busy;
    };
    filter.addEventListener('change', () => { preview.style.filter = FILTERS[filter.value]!; });
    mirror.input.addEventListener('change', () => preview.classList.toggle('wa-mirror', mirror.input.checked));
    const power = button('Turn on camera', async () => {
      if (stream) { off(); setStatus(status, 'Camera off.'); return sync(); }
      power.disabled = true;
      setStatus(status, 'Waiting for permission…');
      try {
        const opened = await media.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
        if (scope.done) { opened.getTracks().forEach((t) => t.stop()); return; }
        stream = opened;
        preview.srcObject = opened;
        preview.hidden = false;
        await preview.play().catch(() => {});
        setStatus(status, 'Camera on.');
      } catch (error) {
        off();
        const name = error instanceof Error ? error.name : '';
        setStatus(status, name === 'NotAllowedError' ? 'Permission was not given. Allow the camera in the browser prompt or site settings, then try again.' : name === 'NotFoundError' ? 'No camera was found.' : 'The camera could not be opened.', 'error');
      }
      sync();
    }, 'primary');
    const grab = (): HTMLCanvasElement => {
      const w = preview.videoWidth;
      const ht = preview.videoHeight;
      // Crop to 4:3 so every frame of the strip has the same shape.
      const cw = Math.min(w, Math.round((ht * 4) / 3));
      const ch = Math.round((cw * 3) / 4);
      const canvas = h('canvas', { width: 640, height: 480 });
      const c = canvas.getContext('2d')!;
      c.filter = FILTERS[filter.value]!;
      if (mirror.input.checked) { c.translate(640, 0); c.scale(-1, 1); }
      c.drawImage(preview, (w - cw) / 2, (ht - ch) / 2, cw, ch, 0, 0, 640, 480);
      return canvas;
    };
    const shoot = button('Take photos', async () => {
      if (busy) return cancel();
      if (!stream || preview.videoWidth === 0) return setStatus(status, 'The camera is not ready yet.', 'error');
      busy = true;
      cancelled = false;
      sync();
      const stopped = () => {
        flash.hidden = true;
        flash.classList.remove('flash');
        busy = false;
        sync();
        if (cancelled && !scope.done) setStatus(status, 'Stopped. No strip was made.');
      };
      const frames: HTMLCanvasElement[] = [];
      const n = Number(shots.value);
      for (let i = 0; i < n; i++) {
        flash.hidden = false;
        for (let s = 3; s > 0; s--) {
          flash.textContent = String(s);
          setStatus(status, `Photo ${i + 1} of ${n} in ${s}…`);
          await wait(1000);
          if (!stream || scope.done || cancelled) return stopped();
        }
        flash.textContent = '';
        flash.classList.add('flash');
        frames.push(grab());
        await wait(250);
        flash.classList.remove('flash');
        if (cancelled) return stopped();
      }
      flash.hidden = true;
      const cols = layout.value === 'grid' ? 2 : 1;
      const rows = Math.ceil(n / cols);
      const pad = 24;
      const foot = caption.value.trim() ? 70 : pad;
      const out = h('canvas', { width: cols * 640 + (cols + 1) * pad, height: rows * 480 + rows * pad + pad + (foot - pad) });
      const c = out.getContext('2d')!;
      c.fillStyle = '#fbf8f1';
      c.fillRect(0, 0, out.width, out.height);
      frames.forEach((frame, i) => c.drawImage(frame, pad + (i % cols) * (640 + pad), pad + Math.floor(i / cols) * (480 + pad)));
      if (caption.value.trim()) {
        c.fillStyle = '#222';
        c.font = '600 34px system-ui, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(caption.value.trim(), out.width / 2, out.height - foot / 2 - 4, out.width - 2 * pad);
      }
      const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/jpeg', 0.92));
      busy = false;
      sync();
      if (!blob) return setStatus(status, 'The strip could not be made.', 'error');
      count++;
      const url = scope.url(blob);
      const name = `gruntkit-photo-strip-${fileStamp()}-${count}.jpg`;
      takes.prepend(h('li', {}, h('img', { src: url, alt: `Photo strip ${count}` }), downloadLink(url, name, 'Download strip')));
      setStatus(status, `Strip ${count} ready. Download it to keep it.`, 'ok');
    });
    sync();
    root.append(stage, status, row(power, shoot),
      h('div', { className: 'wa-row end' }, field('Photos', shots), field('Layout', layout), field('Look', filter), field('Caption', caption), mirror.el),
      takes, note('Each photo has a 3-second countdown; Stop ends a strip early. The strips stay in this page until you download them; nothing is uploaded.'));
    return scope.dispose;
  },
};
