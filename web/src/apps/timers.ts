// Stopwatch, countdown and pomodoro. All three keep time from the clock, not
// from counting ticks, so a throttled background tab does not make them drift.
import type { WebApp } from './types.ts';
import { Scope, button, check, clock, copyButton, field, h, note, numberInput, readNumber, row, setStatus, statusLine } from './dom.ts';
import { namedPageTitle } from '../dom.ts';

/** A short alarm. `arm` must be called from a button press so the browser allows sound later. */
export function makeChime(scope: Scope) {
  let ctx: AudioContext | undefined;
  scope.add(() => { void ctx?.close(); });
  return {
    arm() {
      ctx ??= new AudioContext();
      ctx.resume().catch(() => {}); // rejects if the app closes before it completes
    },
    play(beeps = 3) {
      if (!ctx) return;
      const start = ctx.currentTime + 0.03;
      for (let i = 0; i < beeps; i++) {
        const at = start + i * 0.32;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = 880;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.25, at + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.24);
        osc.connect(gain).connect(ctx.destination);
        osc.start(at);
        osc.stop(at + 0.26);
      }
    },
  };
}

/** Counts down to a wall-clock deadline. */
function makeCountdown(scope: Scope, onTick: (remaining: number) => void, onDone: () => void) {
  let remaining = 0;
  let endAt: number | null = null;
  let stop: (() => void) | undefined;
  const halt = () => { stop?.(); stop = undefined; };
  const tick = () => {
    if (endAt === null) return;
    remaining = Math.max(0, endAt - Date.now());
    onTick(remaining);
    if (remaining === 0) {
      endAt = null;
      halt();
      onDone();
    }
  };
  scope.add(halt);
  return {
    get running() { return endAt !== null; },
    get remaining() { return remaining; },
    set(ms: number) {
      halt();
      endAt = null;
      remaining = ms;
      onTick(remaining);
    },
    start() {
      if (endAt !== null || remaining <= 0) return;
      endAt = Date.now() + remaining;
      stop = scope.interval(tick, 200);
    },
    pause() {
      if (endAt === null) return;
      remaining = Math.max(0, endAt - Date.now());
      endAt = null;
      halt();
      onTick(remaining);
    },
  };
}

/** Show the time in the tab title while an app is open, and put the title back afterwards. */
export function titleKeeper(scope: Scope) {
  const original = document.title;
  // The time goes in front of the page's name, not of the longer title written for search results.
  const named = namedPageTitle();
  scope.add(() => { document.title = original; });
  return (prefix: string | null) => { document.title = prefix === null ? original : `${prefix} · ${named}`; };
}

export const stopwatch: WebApp = {
  id: 'stopwatch',
  name: 'Stopwatch',
  description: 'Time something to a hundredth of a second and note lap times along the way.',
  category: 'utilities',
  keywords: ['timer', 'lap', 'split', 'chronometer', 'elapsed'],
  mount(root) {
    const scope = new Scope();
    let banked = 0;
    let startedAt: number | null = null;
    const laps: number[] = [];
    const elapsed = () => banked + (startedAt === null ? 0 : performance.now() - startedAt);

    const display = h('div', { className: 'wa-big', textContent: clock(0, true), attrs: { role: 'timer', 'aria-label': 'Elapsed time' } });
    const status = statusLine('Ready.');
    const lapBody = h('tbody');
    const lapTable = h('div', { className: 'wa-table-wrap', hidden: true },
      h('table', { className: 'wa-table' },
        h('caption', { className: 'skip', textContent: 'Laps, newest first' }),
        h('thead', {}, h('tr', {}, h('th', { scope: 'col', textContent: 'Lap' }), h('th', { scope: 'col', textContent: 'Lap time' }), h('th', { scope: 'col', textContent: 'Total' }))),
        lapBody));

    let frame = 0;
    const paint = () => {
      display.textContent = clock(elapsed(), true);
      if (startedAt !== null) frame = requestAnimationFrame(paint);
    };
    scope.add(() => cancelAnimationFrame(frame));

    const lapLines = () => laps.map((total, i) => `${i + 1}\t${clock(total - (laps[i - 1] ?? 0), true)}\t${clock(total, true)}`).join('\n');
    const copyLaps = copyButton(lapLines, 'Copy laps');
    const startButton = button('Start', () => {
      if (startedAt === null) {
        startedAt = performance.now();
        frame = requestAnimationFrame(paint);
        setStatus(status, 'Running.');
      } else {
        banked = elapsed();
        startedAt = null;
        cancelAnimationFrame(frame);
        paint();
        setStatus(status, `Paused at ${clock(banked, true)}.`);
      }
      sync();
    }, 'primary');
    const lapButton = button('Lap', () => {
      const total = elapsed();
      const previous = laps.at(-1) ?? 0;
      laps.push(total);
      lapBody.prepend(h('tr', {},
        h('th', { scope: 'row', textContent: String(laps.length) }),
        h('td', { className: 'num', textContent: clock(total - previous, true) }),
        h('td', { className: 'num', textContent: clock(total, true) })));
      setStatus(status, `Lap ${laps.length}: ${clock(total - previous, true)}.`);
      sync();
    });
    const resetButton = button('Reset', () => {
      banked = 0;
      startedAt = null;
      laps.length = 0;
      cancelAnimationFrame(frame);
      lapBody.replaceChildren();
      paint();
      setStatus(status, 'Ready.');
      sync();
    });
    function sync() {
      startButton.textContent = startedAt !== null ? 'Pause' : banked > 0 ? 'Resume' : 'Start';
      lapButton.disabled = startedAt === null;
      lapTable.hidden = copyLaps.hidden = laps.length === 0;
    }
    sync();
    root.append(display, row(startButton, lapButton, resetButton, copyLaps), status, lapTable);
    return scope.dispose;
  },
};

export const timer: WebApp = {
  id: 'timer',
  name: 'Countdown Timer',
  description: 'Count down from a length of time you set, with an alarm sound at the end.',
  category: 'utilities',
  keywords: ['countdown', 'alarm', 'egg timer', 'minutes', 'seconds'],
  mount(root, preset = {}) {
    const scope = new Scope();
    const chime = makeChime(scope);
    const setTitle = titleKeeper(scope);
    const display = h('div', { className: 'wa-big', attrs: { role: 'timer', 'aria-label': 'Time left' } });
    const status = statusLine('Set a time and press Start.');
    // An alias page such as /30-minute-timer starts at its own length.
    const start = (key: string, fallback: number, max: number) => {
      const value = preset[key];
      return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max ? value : fallback;
    };
    const named = ['hours', 'minutes', 'seconds'].some((key) => key in preset);
    const hours = numberInput(start('hours', 0, 99), 0, 99);
    const minutes = numberInput(start('minutes', named ? 0 : 5, 59), 0, 59);
    const seconds = numberInput(start('seconds', 0, 59), 0, 59);
    const sound = check('Sound when it ends', true);
    const chosen = () => (readNumber(hours, 0, 0, 99) * 3600 + readNumber(minutes, 0, 0, 5999) * 60 + readNumber(seconds, 0, 0, 359_999)) * 1000;

    const countdown = makeCountdown(scope, (remaining) => {
      display.textContent = clock(remaining);
      if (countdown?.running) setTitle(clock(remaining));
    }, () => {
      if (sound.input.checked) chime.play();
      setTitle('Time is up');
      setStatus(status, 'Time is up.', 'ok');
      sync();
    });
    let pristine = true;
    const startButton = button('Start', () => {
      if (countdown.running) {
        countdown.pause();
        setTitle(null);
        setStatus(status, 'Paused.');
      } else {
        if (pristine || countdown.remaining === 0) countdown.set(chosen());
        if (countdown.remaining === 0) return setStatus(status, 'Set a time longer than zero.', 'error');
        pristine = false;
        chime.arm();
        countdown.start();
        setStatus(status, 'Counting down.');
      }
      sync();
    }, 'primary');
    const reset = () => {
      pristine = true;
      countdown.set(chosen());
      setTitle(null);
      setStatus(status, 'Set a time and press Start.');
      sync();
    };
    function sync() {
      startButton.textContent = countdown.running ? 'Pause' : pristine || countdown.remaining === 0 ? 'Start' : 'Resume';
      // A mis-tap on a quick length would throw a running countdown away, so they wait until it is paused.
      for (const preset of presets) preset.disabled = countdown.running;
    }
    for (const input of [hours, minutes, seconds]) input.addEventListener('input', () => { if (!countdown.running) reset(); });
    const presets = [1, 3, 5, 10, 15, 30].map((m) => button(`${m} min`, () => {
      if (countdown.running) return;
      hours.value = '0';
      minutes.value = String(m);
      seconds.value = '0';
      reset();
    }));
    reset();
    root.append(
      display,
      row(startButton, button('Reset', () => { if (countdown.running) countdown.pause(); reset(); })),
      status,
      h('div', { className: 'wa-row end' }, field('Hours', hours), field('Minutes', minutes), field('Seconds', seconds)),
      h('div', { className: 'wa-row', attrs: { role: 'group', 'aria-label': 'Quick lengths' } }, ...presets),
      row(sound.el),
    );
    return scope.dispose;
  },
};

type Phase = 'focus' | 'short' | 'long';
const PHASE_NAME: Record<Phase, string> = { focus: 'Focus', short: 'Short break', long: 'Long break' };

export const pomodoroTimer: WebApp = {
  id: 'pomodoro-timer',
  name: 'Pomodoro Timer',
  description: 'Alternate focused work with short breaks, and take a longer break after every few rounds.',
  category: 'utilities',
  keywords: ['pomodoro', 'focus', 'break', 'productivity', 'work timer', 'interval'],
  mount(root) {
    const scope = new Scope();
    const chime = makeChime(scope);
    const setTitle = titleKeeper(scope);
    const lengths: Record<Phase, HTMLInputElement> = { focus: numberInput(25, 1, 180), short: numberInput(5, 1, 60), long: numberInput(15, 1, 120) };
    const every = numberInput(4, 2, 12);
    const auto = check('Start the next phase by itself', true);
    const sound = check('Sound at each change', true);
    let phase: Phase = 'focus';
    let finished = 0; // focus rounds completed
    let fresh = true; // the current phase has not been started yet

    const label = h('p', { className: 'wa-phase' });
    const display = h('div', { className: 'wa-big', attrs: { role: 'timer', 'aria-label': 'Time left in this phase' } });
    const rounds = h('p', { className: 'wa-note' });
    const status = statusLine('Press Start to begin a focus round.');
    const DEFAULT_LENGTH: Record<Phase, number> = { focus: 25, short: 5, long: 15 };
    // Each box keeps to its own range (focus up to 180 minutes, and so on).
    const phaseLength = (p: Phase) => readNumber(lengths[p], DEFAULT_LENGTH[p], Number(lengths[p].min), Number(lengths[p].max)) * 60_000;
    const perSet = () => readNumber(every, 4, 2, 12);

    const countdown = makeCountdown(scope, (remaining) => {
      display.textContent = clock(remaining);
      if (countdown?.running) setTitle(`${clock(remaining)} ${PHASE_NAME[phase]}`);
    }, () => {
      if (sound.input.checked) chime.play(phase === 'focus' ? 3 : 2);
      advance(true);
    });

    function load(next: Phase) {
      phase = next;
      fresh = true;
      countdown.set(phaseLength(phase));
      label.textContent = PHASE_NAME[phase];
      rounds.textContent = `Focus rounds finished: ${finished}. Long break after every ${perSet()}.`;
    }
    function advance(completed: boolean) {
      const was = phase;
      if (was === 'focus' && completed) finished++;
      const next: Phase = was !== 'focus' ? 'focus' : finished > 0 && finished % perSet() === 0 ? 'long' : 'short';
      load(next);
      if (completed && auto.input.checked) {
        fresh = false;
        countdown.start();
        setStatus(status, `${PHASE_NAME[was]} finished. ${PHASE_NAME[next]} started.`, 'ok');
      } else {
        setTitle(null);
        setStatus(status, completed ? `${PHASE_NAME[was]} finished. Press Start for ${PHASE_NAME[next].toLowerCase()}.` : `Skipped to ${PHASE_NAME[next].toLowerCase()}.`, completed ? 'ok' : '');
      }
      sync();
    }
    const startButton = button('Start', () => {
      if (countdown.running) {
        countdown.pause();
        setTitle(null);
        setStatus(status, 'Paused.');
      } else {
        chime.arm();
        fresh = false;
        countdown.start();
        setStatus(status, `${PHASE_NAME[phase]} running.`);
      }
      sync();
    }, 'primary');
    function sync() {
      startButton.textContent = countdown.running ? 'Pause' : fresh ? 'Start' : 'Resume';
    }
    const skip = button('Skip', () => {
      if (countdown.running) countdown.pause();
      advance(false);
    });
    const reset = button('Reset', () => {
      if (countdown.running) countdown.pause();
      finished = 0;
      load('focus');
      setTitle(null);
      setStatus(status, 'Press Start to begin a focus round.');
      sync();
    });
    /** Says so when a box held something outside its range, and shows the number used instead. */
    const checkRange = (input: HTMLInputElement, what: string, fallback: number) => {
      const min = Number(input.min);
      const max = Number(input.max);
      const value = Number(input.value);
      if (input.value.trim() !== '' && Number.isFinite(value) && value >= min && value <= max) return;
      const used = readNumber(input, fallback, min, max);
      input.value = String(used);
      setStatus(status, `Enter ${what} from ${min} to ${max}. Using ${used}.`, 'error');
    };
    for (const p of ['focus', 'short', 'long'] as const) {
      lengths[p].addEventListener('input', () => { if (p === phase && fresh) load(phase); });
      lengths[p].addEventListener('change', () => {
        checkRange(lengths[p], `${PHASE_NAME[p].toLowerCase()} minutes`, DEFAULT_LENGTH[p]);
        if (p === phase && fresh) load(phase);
      });
    }
    every.addEventListener('change', () => checkRange(every, 'a number of rounds', 4));
    every.addEventListener('input', () => { rounds.textContent = `Focus rounds finished: ${finished}. Long break after every ${perSet()}.`; });
    load('focus');
    sync();
    root.append(
      label, display, row(startButton, skip, reset), status, rounds,
      h('h3', { textContent: 'Lengths' }),
      h('div', { className: 'wa-row end' },
        field('Focus (minutes)', lengths.focus), field('Short break (minutes)', lengths.short),
        field('Long break (minutes)', lengths.long), field('Rounds before a long break', every)),
      row(auto.el, sound.el),
      note('A changed length applies the next time that phase starts.'),
    );
    return scope.dispose;
  },
};
