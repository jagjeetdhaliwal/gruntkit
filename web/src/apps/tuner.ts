// An instrument tuner: the microphone feeds an AnalyserNode, and every few frames
// the latest stretch of samples goes through the YIN pitch detector in
// src/engines/media/notes.ts. Nothing is recorded or sent anywhere.
import { centsBetween, detectPitch, midiToHz, nearestNote, nearestString, noteMidi, TUNINGS, tuningById, type Tuning } from '../../../src/engines/media/notes.ts';
import type { WebApp } from './types.ts';
import './tuner.css';
import { Scope, button, field, h, note, numberInput, readNumber, row, select, setStatus, statusLine } from './dom.ts';

const CHROMATIC = 'chromatic';
/** Within this many cents counts as in tune. */
const IN_TUNE = 5;
/** Readings kept for the median, which steadies the display without lagging much. */
const KEEP = 7;
/** Readings less clear than this (YIN dip depth) are skipped: a dropout or a pluck's first noisy moment. */
const CLEAR = 0.9;

function explain(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Microphone permission was not given. Allow it in the browser prompt or the site settings, then try again.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone was found.';
  if (name === 'NotReadableError' || name === 'AbortError') return 'The microphone could not be opened. Another program may be using it.';
  return `Could not start: ${error instanceof Error ? error.message : String(error)}`;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
};

export const guitarTuner: WebApp = {
  id: 'guitar-tuner',
  name: 'Guitar Tuner',
  description: 'Tune a guitar, bass, ukulele or violin with your microphone: standard and alternate tunings or any note, with cents sharp or flat. The sound is analysed in your browser and never leaves your device.',
  category: 'media',
  keywords: ['guitar tuner', 'online tuner', 'tuner', 'microphone', 'pitch', 'drop d', 'dadgad', 'bass tuner', 'ukulele tuner', 'chromatic tuner', 'cents'],
  features: [
    '13 tunings for guitar, bass, ukulele and violin, plus any note (chromatic)',
    'A4 reference adjustable from 415 to 466 Hz',
    'Shows the note, frequency, cents off and whether to tune up or down',
    'Needle gauge of ±50 cents; within 5 cents counts as in tune',
    'Follows the nearest string, or holds to the string you press',
    'Readings steadied by the median of the last 7',
    "Turns off the browser's echo cancelling, noise suppression and automatic gain",
  ],
  mount(root, preset = {}) {
    const scope = new Scope();
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) {
      root.append(h('p', { className: 'wa-status', textContent: 'This browser cannot open a microphone here. The page must be served over HTTPS.', attrs: { role: 'status', 'data-state': 'error' } }));
      return scope.dispose;
    }
    const startTuning = typeof preset.tuning === 'string' && tuningById(preset.tuning) ? preset.tuning : 'guitar-standard';
    const tuningSelect = select([...TUNINGS.map((t) => [t.id, t.label] as const), [CHROMATIC, 'Any note (chromatic)']], startTuning);
    const a4Input = numberInput(440, 415, 466, 'any');
    const status = statusLine('The microphone stays off until you press Start.');
    const noteOut = h('output', { className: 'wa-big wa-tuner-note', textContent: '–', attrs: { 'aria-label': 'Note', 'aria-live': 'off' } });
    const hzOut = h('output', { className: 'wa-value', textContent: '', attrs: { 'aria-label': 'Frequency', 'aria-live': 'off' } });
    const centsOut = h('output', { className: 'wa-value', textContent: '', attrs: { 'aria-label': 'Cents', 'aria-live': 'off' } });
    const adviceOut = h('output', { className: 'wa-phase', textContent: '', attrs: { 'aria-label': 'Advice', 'aria-live': 'off' } });
    const needle = h('span', { className: 'wa-tuner-needle' });
    const gauge = h('div', { className: 'wa-tuner-gauge', attrs: { role: 'meter', 'aria-label': 'Cents off pitch', 'aria-valuemin': '-50', 'aria-valuemax': '50', 'aria-valuenow': '0' } },
      h('span', { className: 'wa-tuner-zone' }), needle);
    const strings = h('div', { className: 'wa-row', attrs: { role: 'group', 'aria-label': 'Strings' } });

    let tuning: Tuning | undefined;
    let stringButtons: HTMLElement[] = [];
    let target: number | undefined;
    const a4 = () => readNumber(a4Input, 440, 415, 466);
    const drawStrings = () => {
      tuning = tuningById(tuningSelect.value);
      target = undefined;
      stringButtons = (tuning?.strings ?? []).map((name, index) => {
        const hz = midiToHz(noteMidi(name), a4());
        const el = button(`${name} ${hz.toFixed(1)} Hz`, () => {
          // Pressing a string holds the tuner to it; pressing it again lets it follow the nearest string.
          target = target === index ? undefined : index;
          stringButtons.forEach((other, i) => other.setAttribute('aria-pressed', String(i === target)));
        });
        el.setAttribute('aria-pressed', 'false');
        el.dataset.string = name;
        return el;
      });
      strings.replaceChildren(...stringButtons);
      strings.hidden = !tuning;
    };
    tuningSelect.addEventListener('change', drawStrings);
    a4Input.addEventListener('input', drawStrings);
    drawStrings();

    let stream: MediaStream | undefined;
    let ctx: AudioContext | undefined;
    let stopLoop: (() => void) | undefined;
    const readings: number[] = [];
    let lastHeard = 0;

    const show = (hz: number) => {
      const near = nearestNote(hz, a4());
      let name = near.note;
      let cents = near.cents;
      let current: number | undefined;
      if (tuning) {
        const match = target === undefined ? nearestString(hz, tuning, a4()) : { index: target, note: tuning.strings[target]!, cents: centsBetween(hz, midiToHz(noteMidi(tuning.strings[target]!), a4())) };
        current = match.index;
        name = match.note;
        cents = match.cents;
      }
      stringButtons.forEach((el, i) => el.classList.toggle('wa-tuner-on', i === current));
      noteOut.textContent = name;
      hzOut.textContent = `${hz.toFixed(1)} Hz`;
      const shown = Math.round(cents);
      centsOut.textContent = `${shown > 0 ? '+' : shown < 0 ? '−' : ''}${Math.abs(shown)} cents`;
      const inTune = Math.abs(cents) <= IN_TUNE;
      adviceOut.textContent = inTune ? 'In tune' : Math.abs(cents) > 300 ? `Far ${cents > 0 ? 'above' : 'below'} ${name}` : cents > 0 ? 'Tune down' : 'Tune up';
      const clamped = Math.max(-50, Math.min(50, cents));
      needle.style.left = `${50 + clamped}%`;
      gauge.setAttribute('aria-valuenow', String(Math.round(clamped)));
      gauge.dataset.state = inTune ? 'ok' : '';
    };

    const release = () => {
      stopLoop?.();
      stopLoop = undefined;
      stream?.getTracks().forEach((track) => track.stop());
      stream = undefined;
      void ctx?.close().catch(() => {});
      ctx = undefined;
      readings.length = 0;
    };
    scope.add(release);

    const power = button('Start', () => (stream ? stop() : void start()), 'primary');
    function stop() {
      release();
      power.textContent = 'Start';
      noteOut.textContent = '–';
      hzOut.textContent = centsOut.textContent = adviceOut.textContent = '';
      setStatus(status, 'Stopped. The microphone is off.');
    }
    async function start() {
      power.disabled = true;
      setStatus(status, 'Waiting for permission…');
      try {
        const opened = await media.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        if (scope.done) { opened.getTracks().forEach((track) => track.stop()); return; }
        stream = opened;
        ctx = new AudioContext();
        await ctx.resume().catch(() => {});
        const source = ctx.createMediaStreamSource(opened);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 8192;
        // Some browsers only run a graph that reaches the speakers; a silent gain keeps it running without playing anything.
        const silent = ctx.createGain();
        silent.gain.value = 0;
        source.connect(analyser).connect(silent).connect(ctx.destination);
        const buffer = new Float32Array(analyser.fftSize);
        const rate = ctx.sampleRate;
        stopLoop = scope.interval(() => {
          analyser.getFloatTimeDomainData(buffer);
          const low = tuning ? Math.max(25, midiToHz(noteMidi(tuning.strings[0]!), a4()) * 0.6) : 30;
          // Three periods of the lowest note are enough, and a shorter stretch keeps the work small.
          const span = Math.min(buffer.length, Math.ceil((3 * rate) / low));
          const found = detectPitch(buffer.subarray(buffer.length - span), rate, low, 2000);
          const now = performance.now();
          if (found && found.clarity >= CLEAR) {
            readings.push(found.hz);
            if (readings.length > KEEP) readings.shift();
            lastHeard = now;
            show(median(readings));
          } else if (now - lastHeard > 1200) {
            readings.length = 0;
            adviceOut.textContent = 'Play a string';
            gauge.dataset.state = '';
          }
        }, 60);
        power.textContent = 'Stop';
        setStatus(status, 'Listening. Play one string at a time and let it ring.');
      } catch (error) {
        release();
        setStatus(status, explain(error), 'error');
      } finally {
        power.disabled = false;
      }
    }

    root.append(
      row(field('Tuning', tuningSelect), field('A4 reference (Hz)', a4Input, 'Concert pitch is 440.')),
      row(power),
      status,
      h('div', { className: 'wa-panel wa-tuner' }, noteOut, gauge, row(adviceOut, centsOut, hzOut)),
      strings,
      note('Press a string to tune to it alone; otherwise the tuner follows the nearest string. The microphone sound is analysed in this page and is never recorded or sent anywhere.'),
    );
    return scope.dispose;
  },
};
