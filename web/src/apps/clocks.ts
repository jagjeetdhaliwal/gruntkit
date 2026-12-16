// Alarm clock, interval (HIIT) timer, fullscreen clock and shareable event
// countdown. Like the other timers they read the wall clock on every tick, so a
// throttled background tab catches up instead of drifting.
import { canonicalZone, instantFromWall } from '../../../src/engines/convert/time-core.ts';
import { alarmClockMeta, eventCountdownMeta, fullscreenClockMeta, intervalTimerMeta } from './clocks-meta.ts';
import { Scope, button, check, clock, copyButton, field, h, note, numberInput, readNumber, row, setStatus, statusLine } from './dom.ts';
import { makeChime, titleKeeper } from './chime.ts';
import type { WebApp } from './types.ts';
import './clocks.css';

const two = (n: number) => String(n).padStart(2, '0');

/** "3 h 05 min" or "12 min" or "40 s". */
function span(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.ceil(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${two(minutes % 60)} min`;
}

/** Checks a zone name the visitor typed; empty means this device's zone. */
function zoneOrLocal(text: string): string | undefined {
  const value = text.trim();
  if (value === '' || value.toLowerCase() === 'local') return undefined;
  return canonicalZone(value);
}

// ----- alarm clock -----

export const alarmClock: WebApp = {
  ...alarmClockMeta,
  mount(root, preset = {}) {
    const scope = new Scope();
    const chime = makeChime(scope);
    const setTitle = titleKeeper(scope);
    const now = h('div', { className: 'wa-big', attrs: { role: 'timer', 'aria-label': 'Current time' } });
    const status = statusLine('No alarm set.');
    const time = h('input', { type: 'time', value: '07:00' });
    const presetMinutes = typeof preset.minutes === 'number' && preset.minutes > 0 ? preset.minutes : 20;
    const minutes = numberInput(presetMinutes, 1, 1440);
    let alarmAt: number | null = null;
    let ringingSince: number | null = null;
    let lastRing = 0;

    const show = (ms: number) => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
    function arm(at: number) {
      chime.arm();
      alarmAt = at;
      ringingSince = null;
      setTitle(`⏰ ${show(at)}`);
      tick();
    }
    function stop(message: string) {
      alarmAt = null;
      ringingSince = null;
      setTitle(null);
      setStatus(status, message);
      sync();
    }
    function tick() {
      const t = Date.now();
      const d = new Date(t);
      now.textContent = `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
      if (alarmAt === null) return;
      if (ringingSince === null && t >= alarmAt) {
        ringingSince = t;
        setTitle('⏰ Wake up');
        setStatus(status, `Ringing: it is ${show(alarmAt)}.`, 'ok');
        sync();
      }
      if (ringingSince !== null) {
        // Ring every two seconds for up to five minutes, then give up.
        if (t - lastRing >= 2000) { chime.play(4); lastRing = t; }
        if (t - ringingSince > 5 * 60_000) stop('The alarm rang for five minutes and stopped.');
      } else setStatus(status, `Alarm set for ${show(alarmAt)}, in ${span(alarmAt - t)}.`);
    }
    const setAt = button('Set alarm', () => {
      const [hh, mm] = time.value.split(':').map(Number);
      if (!Number.isInteger(hh) || !Number.isInteger(mm)) return setStatus(status, 'Choose a time first.', 'error');
      const target = new Date();
      target.setHours(hh!, mm!, 0, 0);
      if (target.getTime() <= Date.now()) target.setDate(target.getDate() + 1);
      arm(target.getTime());
      sync();
    }, 'primary');
    const setIn = button('Set', () => {
      // Refuse rather than fall back, so an emptied box never arms an alarm the person did not ask for.
      const value = Number(minutes.value);
      if (minutes.value.trim() === '' || !Number.isFinite(value) || value < 1 || value > 1440) {
        return setStatus(status, 'Enter minutes from 1 to 1440.', 'error');
      }
      arm(Date.now() + value * 60_000);
      sync();
    });
    const snooze = button('Snooze 5 min', () => { arm(Date.now() + 5 * 60_000); sync(); });
    const off = button('Stop', () => stop('Alarm off.'));
    function sync() {
      const ringing = ringingSince !== null;
      snooze.hidden = !ringing;
      off.hidden = alarmAt === null;
      // While ringing the clock flashes and Stop and Snooze become large, so a glance at the tab shows it.
      now.toggleAttribute('data-ringing', ringing);
      for (const b of [off, snooze]) b.classList.toggle('wa-alarm-act', ringing);
      off.classList.toggle('primary', ringing);
    }
    sync();
    tick();
    scope.interval(tick, 250);
    root.append(
      now, status, row(off, snooze),
      h('div', { className: 'wa-row end' }, field('Alarm time', time), setAt),
      h('div', { className: 'wa-row end' }, field('Or ring in (minutes)', minutes), setIn),
      note('The alarm rings in this tab only: keep it open, with the sound on and the device awake. Nothing is sent anywhere.'),
    );
    return scope.dispose;
  },
};

// ----- interval timer -----

type Step = { phase: 'Get ready' | 'Work' | 'Rest'; ms: number; round: number };

export const intervalTimer: WebApp = {
  ...intervalTimerMeta,
  mount(root, preset = {}) {
    const scope = new Scope();
    const chime = makeChime(scope);
    const setTitle = titleKeeper(scope);
    const start = (key: string, fallback: number) => (typeof preset[key] === 'number' ? preset[key] as number : fallback);
    const work = numberInput(start('work', 20), 1, 3600);
    const rest = numberInput(start('rest', 10), 0, 3600);
    const rounds = numberInput(start('rounds', 8), 1, 100);
    const prepare = numberInput(start('prepare', 10), 0, 300);
    const sound = check('Beep at each change', true);

    const label = h('p', { className: 'wa-phase' });
    const display = h('div', { className: 'wa-big', attrs: { role: 'timer', 'aria-label': 'Time left in this phase' } });
    const progress = h('p', { className: 'wa-note' });
    const status = statusLine('Set the lengths and press Start.');

    let steps: Step[] = [];
    let index = 0;
    let remaining = 0;
    let endAt: number | null = null;
    let stopTick: (() => void) | undefined;

    const build = () => {
      const list: Step[] = [];
      const n = readNumber(rounds, 8, 1, 100);
      if (readNumber(prepare, 10, 0, 300) > 0) list.push({ phase: 'Get ready', ms: readNumber(prepare, 10, 0, 300) * 1000, round: 1 });
      for (let r = 1; r <= n; r++) {
        list.push({ phase: 'Work', ms: readNumber(work, 20, 1, 3600) * 1000, round: r });
        if (r < n && readNumber(rest, 10, 0, 3600) > 0) list.push({ phase: 'Rest', ms: readNumber(rest, 10, 0, 3600) * 1000, round: r });
      }
      return list;
    };
    const paint = () => {
      const step = steps[index];
      const total = steps.slice(index + 1).reduce((sum, s) => sum + s.ms, 0) + remaining;
      label.textContent = step ? step.phase : 'Done';
      display.textContent = clock(remaining);
      // The round count comes from the workout being run, not the box, which may have changed since.
      progress.textContent = step ? `Round ${step.round} of ${steps[steps.length - 1]!.round} · ${clock(total)} left in the workout` : 'Workout finished.';
      if (endAt !== null && step) setTitle(`${clock(remaining)} ${step.phase}`);
    };
    const halt = () => { stopTick?.(); stopTick = undefined; };
    scope.add(halt);
    function tick() {
      if (endAt === null) return;
      remaining = Math.max(0, endAt - Date.now());
      while (remaining === 0 && endAt !== null) {
        index++;
        const next = steps[index];
        if (!next) {
          endAt = null;
          halt();
          if (sound.input.checked) chime.play(3);
          setTitle('Workout done');
          setStatus(status, 'Workout finished.', 'ok');
          sync();
          break;
        }
        if (sound.input.checked) chime.play(next.phase === 'Work' ? 2 : 1);
        endAt += next.ms;
        remaining = Math.max(0, endAt - Date.now());
        setStatus(status, `${next.phase}${next.phase === 'Get ready' ? '' : `, round ${next.round}`}.`);
      }
      paint();
    }
    const reset = () => {
      halt();
      endAt = null;
      steps = build();
      index = 0;
      remaining = steps[0]?.ms ?? 0;
      setTitle(null);
      setStatus(status, 'Set the lengths and press Start.');
      paint();
      sync();
    };
    const startButton = button('Start', () => {
      if (endAt !== null) {
        remaining = Math.max(0, endAt - Date.now());
        endAt = null;
        halt();
        setTitle(null);
        setStatus(status, 'Paused.');
      } else {
        if (index >= steps.length) reset();
        chime.arm();
        endAt = Date.now() + remaining;
        stopTick = scope.interval(tick, 100);
        setStatus(status, `${steps[index]!.phase}${steps[index]!.phase === 'Get ready' ? '' : `, round ${steps[index]!.round}`}.`);
      }
      paint();
      sync();
    }, 'primary');
    // Keep the screen on during a workout; the browser drops the lock when the tab is hidden, so ask again on return.
    let lock: WakeLockSentinel | null = null;
    const keepAwake = async () => {
      if (lock || endAt === null || document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      try {
        lock = await navigator.wakeLock.request('screen');
        lock.addEventListener('release', () => { lock = null; });
        if (endAt === null) { void lock.release(); lock = null; }
      } catch { /* Not allowed here (battery saver, no permission): the screen may sleep as usual. */ }
    };
    const letSleep = () => { void lock?.release(); lock = null; };
    scope.on(document, 'visibilitychange', () => void keepAwake());
    scope.add(letSleep);
    function sync() {
      const running = endAt !== null;
      startButton.textContent = running ? 'Pause' : index === 0 && remaining === steps[0]?.ms ? 'Start' : index >= steps.length ? 'Start again' : 'Resume';
      // The lengths cannot change mid-workout: a running workout keeps the plan it started with.
      for (const control of [work, rest, rounds, prepare, ...presets]) control.disabled = running;
      if (running) void keepAwake(); else letSleep();
    }
    const presets = ([['Tabata 20/10 × 8', 20, 10, 8], ['HIIT 40/20 × 10', 40, 20, 10], ['EMOM 60 × 10', 60, 0, 10]] as const).map(([name, w, r, n]) => button(name, () => {
      work.value = String(w);
      rest.value = String(r);
      rounds.value = String(n);
      reset();
    }));
    for (const input of [work, rest, rounds, prepare]) input.addEventListener('input', () => { if (endAt === null) reset(); });
    reset();
    root.append(
      label, display, progress, row(startButton, button('Reset', reset)), status,
      h('div', { className: 'wa-row end' }, field('Work (seconds)', work), field('Rest (seconds)', rest), field('Rounds', rounds), field('Get ready (seconds)', prepare)),
      h('div', { className: 'wa-row', attrs: { role: 'group', 'aria-label': 'Workouts' } }, ...presets),
      row(sound.el),
      note('Pause to change the lengths; a change starts the workout again. Keep this tab open: the screen stays on while the timer runs, where the browser allows it.'),
    );
    return scope.dispose;
  },
};

// ----- fullscreen clock -----

export const fullscreenClock: WebApp = {
  ...fullscreenClockMeta,
  mount(root) {
    const scope = new Scope();
    const time = h('div', { className: 'wa-clock-time', attrs: { role: 'timer', 'aria-label': 'Current time' } });
    const date = h('div', { className: 'wa-clock-date' });
    // Names the zone on the face itself, so a fullscreen clock never passes for local time.
    const place = h('div', { className: 'wa-clock-zone' });
    const face = h('div', { className: 'wa-clock-face' }, time, date, place);
    // The settings live in the address after #, so a reload or a saved link reopens the same clock.
    const saved = new URLSearchParams(location.hash.replace(/^#/, ''));
    const twentyFour = check('24-hour', saved.get('h') !== '12');
    const seconds = check('Seconds', saved.get('s') !== '0');
    const zone = h('input', { type: 'text', placeholder: 'local', spellcheck: false, value: (saved.get('z') ?? '').slice(0, 80) });
    const status = statusLine('');
    let formatter: { time: Intl.DateTimeFormat; date: Intl.DateTimeFormat } | undefined;
    const remember = () => {
      const params = new URLSearchParams();
      if (zone.value.trim()) params.set('z', zone.value.trim());
      if (!twentyFour.input.checked) params.set('h', '12');
      if (!seconds.input.checked) params.set('s', '0');
      const hash = params.toString();
      history.replaceState(history.state, '', `${location.pathname}${location.search}${hash ? `#${hash}` : ''}`);
    };
    const configure = () => {
      let timeZone: string | undefined;
      try {
        timeZone = zoneOrLocal(zone.value);
        setStatus(status, timeZone ? `Showing the time in ${timeZone}.` : 'Showing this device\'s time.');
      } catch {
        setStatus(status, `Unknown time zone "${zone.value.trim()}"; showing this device's time.`, 'error');
      }
      place.textContent = timeZone ? timeZone.replace(/_/g, ' ') : '';
      remember();
      formatter = {
        time: new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', second: seconds.input.checked ? '2-digit' : undefined, hourCycle: twentyFour.input.checked ? 'h23' : 'h12' }),
        date: new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      };
      tick();
    };
    function tick() {
      if (!formatter) return;
      const now = new Date();
      time.textContent = formatter.time.format(now).replace(/\s?(am|pm)$/i, (m) => ` ${m.trim().toUpperCase()}`);
      date.textContent = formatter.date.format(now);
    }
    for (const input of [twentyFour.input, seconds.input]) input.addEventListener('change', configure);
    zone.addEventListener('input', configure);
    const full = button('Fullscreen', () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void face.requestFullscreen?.().catch(() => setStatus(status, 'This browser did not allow fullscreen.', 'error'));
    }, 'primary');
    // Keep the screen on while the clock is fullscreen; the browser drops the lock when the tab is hidden, so ask again
    // when it comes back.
    let lock: WakeLockSentinel | null = null;
    const keepAwake = async () => {
      if (lock || document.fullscreenElement !== face || document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      try {
        lock = await navigator.wakeLock.request('screen');
        lock.addEventListener('release', () => { lock = null; });
      } catch { /* Not allowed here (battery saver, no permission): the screen may sleep as usual. */ }
    };
    const letSleep = () => { void lock?.release(); lock = null; };
    scope.on(document, 'fullscreenchange', () => { if (document.fullscreenElement === face) void keepAwake(); else letSleep(); });
    scope.on(document, 'visibilitychange', () => void keepAwake());
    scope.add(letSleep);
    configure();
    scope.interval(tick, 250);
    scope.add(() => { if (document.fullscreenElement === face) void document.exitFullscreen(); });
    root.append(face, row(full, twentyFour.el, seconds.el), h('div', { className: 'wa-row end' }, field('Time zone', zone, 'Empty for this device\'s zone, or an IANA name such as Asia/Tokyo.')), status);
    return scope.dispose;
  },
};

// ----- event countdown -----

/** The event lives in the address after #: t=2026-12-25T00:00, z=zone (optional), n=name. */
/** "5 years 11 months", "3 days" or "2 hours": how long ago, roughly. */
function ago(ms: number): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const days = Math.floor(ms / 86_400_000);
  if (days >= 365) {
    const years = Math.floor(days / 365.25);
    const months = Math.floor((days - years * 365.25) / 30.44);
    return months > 0 ? `${plural(years, 'year')} ${plural(months, 'month')}` : plural(years, 'year');
  }
  if (days >= 60) return plural(Math.floor(days / 30.44), 'month');
  if (days >= 1) return plural(days, 'day');
  return plural(Math.max(1, Math.floor(ms / 3_600_000)), 'hour');
}

function readFragment(hash: string): { title: string; at: string; zone: string } | undefined {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const at = params.get('t') ?? '';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at)) return undefined;
  return { title: (params.get('n') ?? '').slice(0, 120), at, zone: params.get('z') ?? '' };
}

export const eventCountdown: WebApp = {
  ...eventCountdownMeta,
  mount(root) {
    const scope = new Scope();
    const setTitle = titleKeeper(scope);
    const heading = h('p', { className: 'wa-phase' });
    const display = h('div', { className: 'wa-big', attrs: { role: 'timer', 'aria-label': 'Time left' } });
    const when = h('p', { className: 'wa-note' });
    const status = statusLine('');
    const name = h('input', { type: 'text', maxLength: 120, placeholder: 'New Year' });
    const day = h('input', { type: 'date' });
    const at = h('input', { type: 'time', value: '00:00' });
    const zone = h('input', { type: 'text', placeholder: 'local', spellcheck: false });
    const next = new Date();
    day.value = `${next.getFullYear() + 1}-01-01`;
    name.value = 'New Year';
    const shared = readFragment(location.hash);
    if (shared) {
      name.value = shared.title;
      day.value = shared.at.slice(0, 10);
      at.value = shared.at.slice(11);
      zone.value = shared.zone;
    }
    let target: number | null = null;
    // The tab's title counts down only to an event the visitor chose: one that came in the link, or one they
    // typed. Opened plain, the page counts to the New Year as an example, and its title stays the page's own:
    // a search engine that runs this script must read the same title as one that does not.
    let chosen = Boolean(shared);
    const title = (text: string) => { if (chosen) setTitle(text); };
    const link = () => {
      const params = new URLSearchParams();
      params.set('t', `${day.value}T${at.value || '00:00'}`);
      if (zone.value.trim()) params.set('z', zone.value.trim());
      if (name.value.trim()) params.set('n', name.value.trim());
      return `${location.origin}${location.pathname}#${params.toString().replace(/\+/g, '%20')}`;
    };
    const update = () => {
      const [y, m, d] = day.value.split('-').map(Number);
      const [hh, mm] = (at.value || '00:00').split(':').map(Number);
      target = null;
      // On an error, clear what describes the old event so nothing stale sits next to the message.
      const fail = (message: string) => { when.textContent = ''; setTitle(null); setStatus(status, message, 'error'); };
      if (!y || !m || !d) { fail('Choose a date.'); return; }
      try {
        const timeZone = zoneOrLocal(zone.value);
        target = timeZone
          ? instantFromWall({ year: y, month: m, day: d, hour: hh ?? 0, minute: mm ?? 0, second: 0, ms: 0 }, timeZone).ms
          : new Date(y, m - 1, d, hh ?? 0, mm ?? 0).getTime();
        setStatus(status, '');
      } catch (error) {
        fail(error instanceof Error ? error.message : 'That time zone is not known.');
        return;
      }
      heading.textContent = name.value.trim() || 'Countdown';
      when.textContent = `${new Date(target).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' })}${zone.value.trim() ? ` (${zone.value.trim()} ${day.value} ${at.value})` : ''}`;
      // Keep the address in step with a chosen event, so the page itself is the link; replaceState adds no history
      // entries. The example event stays out of the address: a reload of a plain visit is still a plain visit.
      if (chosen) history.replaceState(history.state, '', link());
      tick();
    };
    function tick() {
      if (target === null) { display.textContent = '–'; return; }
      const left = target - Date.now();
      if (left <= 0) {
        display.textContent = '0d 00:00:00';
        // Within the first hour it is happening now; long after, the date has passed (perhaps a mistyped year).
        if (left > -3_600_000) {
          title(`${heading.textContent} is here`);
          setStatus(status, `${heading.textContent} is here.`, 'ok');
        } else {
          title(`${heading.textContent} has passed`);
          setStatus(status, `${heading.textContent} was ${ago(-left)} ago. Check the date if that is not right.`);
        }
        return;
      }
      const s = Math.ceil(left / 1000);
      display.textContent = `${Math.floor(s / 86_400)}d ${two(Math.floor(s / 3600) % 24)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
      title(`${display.textContent} to ${heading.textContent}`);
    }
    for (const input of [name, day, at, zone]) input.addEventListener('input', () => { chosen = true; update(); });
    scope.on(window, 'hashchange', () => {
      const again = readFragment(location.hash);
      if (!again) return;
      name.value = again.title; day.value = again.at.slice(0, 10); at.value = again.at.slice(11); zone.value = again.zone;
      chosen = true;
      update();
    });
    update();
    scope.interval(tick, 250);
    root.append(
      heading, display, when, status,
      h('div', { className: 'wa-row end' }, field('Event', name), field('Date', day), field('Time', at), field('Time zone', zone, 'Empty for this device\'s zone, or an IANA name such as Europe/London.')),
      row(copyButton(link, 'Copy share link')),
      note('The event is kept in the link after the # sign. Browsers do not send that part to the server, so the name and date stay between you and whoever you share it with.'),
    );
    return scope.dispose;
  },
};
