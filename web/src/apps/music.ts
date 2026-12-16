// Sound tests, meters and small instruments on the Web Audio API: a speaker and
// headphone test, a sound level meter, a hearing test, a spectrum analyser, a
// piano, a drum machine and an interval ear trainer. Sound only starts from a
// click or key press, the microphone is only opened by a Start button, and
// nothing heard is recorded or sent anywhere.
import type { WebApp } from './types.ts';
import { speakerTestMeta, soundMeterMeta, hearingTestMeta, spectrumAnalyzerMeta, virtualPianoMeta, drumMachineMeta, earTrainerMeta } from './music-meta.ts';
import { KEYS as STORED, readSetting, writeSetting } from '../storage.ts';
import { Scope, button, check, cssVar, field, h, note, numberInput, rangeInput, readNumber, row, select, setStatus, statusLine, uid } from './dom.ts';
import './music.css';

/** One AudioContext per app, opened on the first user action and closed on unmount. */
class Speakers {
  ctx: AudioContext | undefined;
  out: GainNode | undefined;
  private level: number;
  constructor(scope: Scope, level = 0.25) {
    this.level = level;
    scope.add(() => { void this.ctx?.close().catch(() => {}); this.ctx = undefined; });
  }
  open(): { ctx: AudioContext; out: GainNode } {
    if (!this.ctx || !this.out) {
      this.ctx = new AudioContext();
      this.out = this.ctx.createGain();
      this.out.gain.value = this.level;
      this.out.connect(this.ctx.destination);
    }
    this.ctx.resume().catch(() => {});
    return { ctx: this.ctx, out: this.out };
  }
  setLevel(level: number): void {
    this.level = level;
    if (this.ctx && this.out) this.out.gain.setTargetAtTime(level, this.ctx.currentTime, 0.02);
  }
  control(start = 50): HTMLElement {
    const slider = rangeInput(start, 0, 100);
    this.level = (start / 100) ** 2;
    slider.addEventListener('input', () => this.setLevel((Number(slider.value) / 100) ** 2));
    return field('Volume', slider, 'Starts low. Turn it up slowly, especially with headphones.');
  }
}

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const noteName = (midi: number) => `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
const midiHz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** A tone with a short fade in and out, so it starts and stops without a click. */
function tone(ctx: AudioContext, out: AudioNode, hz: number, start: number, seconds: number, opts: { type?: OscillatorType; pan?: number; level?: number; invert?: boolean } = {}): () => void {
  const osc = ctx.createOscillator();
  osc.type = opts.type ?? 'sine';
  osc.frequency.value = hz;
  const gain = ctx.createGain();
  const level = (opts.level ?? 1) * (opts.invert ? -1 : 1);
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(level, start + 0.02);
  gain.gain.setValueAtTime(level, start + Math.max(0.02, seconds - 0.05));
  gain.gain.linearRampToValueAtTime(0, start + seconds);
  let last: AudioNode = gain;
  if (opts.pan !== undefined) {
    const pan = ctx.createStereoPanner();
    pan.pan.value = opts.pan;
    gain.connect(pan);
    last = pan;
  }
  osc.connect(gain);
  last.connect(out);
  osc.start(start);
  osc.stop(start + seconds + 0.01);
  osc.onended = () => { gain.disconnect(); last.disconnect(); };
  return () => { try { osc.stop(); } catch { /* not started or already stopped */ } };
}

function explainMic(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Microphone permission was not given. Allow it in the browser prompt or the site settings, then try again.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone was found.';
  if (name === 'NotReadableError' || name === 'AbortError') return 'The microphone could not be opened. Another program may be using it.';
  if (name === 'NotSupportedError') return 'This browser cannot use a microphone here.';
  return `Could not start: ${error instanceof Error ? error.message : String(error)}`;
}

/** A Start/Stop button that opens the microphone into an AnalyserNode and calls `tick` while it runs. */
function micControl(scope: Scope, status: HTMLElement, opts: { fftSize: number; listening: string; tick: (analyser: AnalyserNode, rate: number) => void; stopped: () => void }) {
  let stream: MediaStream | undefined;
  let ctx: AudioContext | undefined;
  let stopLoop: (() => void) | undefined;
  const release = () => {
    stopLoop?.();
    stopLoop = undefined;
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    void ctx?.close().catch(() => {});
    ctx = undefined;
  };
  scope.add(release);
  const power = button('Start', () => (stream ? stop() : void start()), 'primary');
  function stop() {
    release();
    power.textContent = 'Start';
    opts.stopped();
    setStatus(status, 'Stopped. The microphone is off.');
  }
  async function start() {
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) return setStatus(status, 'This browser cannot use a microphone here (it needs a secure https page).', 'error');
    power.disabled = true;
    setStatus(status, 'Waiting for permission…');
    try {
      // Processing off: echo cancellation and gain control would change the levels being measured.
      const opened = await media.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      if (scope.done) { opened.getTracks().forEach((track) => track.stop()); return; }
      stream = opened;
      ctx = new AudioContext();
      await ctx.resume().catch(() => {});
      const source = ctx.createMediaStreamSource(opened);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = opts.fftSize;
      analyser.smoothingTimeConstant = 0.5;
      const silent = ctx.createGain();
      silent.gain.value = 0;
      source.connect(analyser).connect(silent).connect(ctx.destination);
      const rate = ctx.sampleRate;
      stopLoop = scope.interval(() => opts.tick(analyser, rate), 100);
      power.textContent = 'Stop';
      setStatus(status, opts.listening);
    } catch (error) {
      release();
      setStatus(status, explainMic(error), 'error');
    } finally {
      power.disabled = false;
    }
  }
  return power;
}

// Readouts change many times a second, so they are not live regions: a screen reader would never stop talking.
const readout = (label: string, className = 'wa-big') => h('output', { className, attrs: { 'aria-label': label, 'aria-live': 'off' } }, '–');

// Speaker test

export const speakerTest: WebApp = {
  ...speakerTestMeta,
  mount(root) {
    const scope = new Scope();
    const speakers = new Speakers(scope, 0.25);
    const status = statusLine('Press a button to play a test sound.');
    let stopAll: (() => void)[] = [];
    const halt = () => { stopAll.forEach((stop) => stop()); stopAll = []; };
    scope.add(halt);
    // `seconds` is how long the sound lasts, so the status can say when it is over (0: the sound says so itself).
    const play = (label: string, seconds: number, run: (ctx: AudioContext, out: GainNode, at: number) => (() => void)[]) => button(label, () => {
      halt();
      const { ctx, out } = speakers.open();
      stopAll = run(ctx, out, ctx.currentTime + 0.05);
      if (seconds > 0) {
        const done = window.setTimeout(() => setStatus(status, 'Done. Press a button to play another sound.'), (seconds + 0.1) * 1000);
        stopAll.push(() => clearTimeout(done));
      }
      setStatus(status, `Playing: ${label.toLowerCase()}.`);
    });
    // Three short bursts of a 440 Hz tone from one side.
    const side = (pan: number) => (ctx: AudioContext, out: GainNode, at: number) => [0, 0.5, 1].map((t) => tone(ctx, out, 440, at + t, 0.35, { pan }));
    root.append(
      note('Play each sound and check where it comes from. With headphones, start with the volume low.'),
      row(play('Left', 1.4, side(-1)), play('Centre', 1.4, side(0)), play('Right', 1.4, side(1))),
      row(
        play('Sweep left to right', 3.1, (ctx, out, at) => {
          const osc = ctx.createOscillator();
          osc.frequency.value = 330;
          const pan = ctx.createStereoPanner();
          pan.pan.setValueAtTime(-1, at);
          pan.pan.linearRampToValueAtTime(1, at + 3);
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0, at);
          gain.gain.linearRampToValueAtTime(1, at + 0.05);
          gain.gain.setValueAtTime(1, at + 2.95);
          gain.gain.linearRampToValueAtTime(0, at + 3);
          osc.connect(gain).connect(pan).connect(out);
          osc.start(at);
          osc.stop(at + 3.05);
          osc.onended = () => pan.disconnect();
          return [() => { try { osc.stop(); } catch { /* done */ } }];
        }),
        // In phase, both sides push together and the sound seems centred; out of phase it sounds hollow and hard to place.
        play('In phase', 2.1, (ctx, out, at) => [tone(ctx, out, 110, at, 2, { pan: -1, type: 'sawtooth', level: 0.5 }), tone(ctx, out, 110, at, 2, { pan: 1, type: 'sawtooth', level: 0.5 })]),
        play('Out of phase', 2.1, (ctx, out, at) => [tone(ctx, out, 110, at, 2, { pan: -1, type: 'sawtooth', level: 0.5 }), tone(ctx, out, 110, at, 2, { pan: 1, type: 'sawtooth', level: 0.5, invert: true })]),
      ),
      row(play('Bass sweep 200 to 20 Hz', 0, (ctx, out, at) => {
        const osc = ctx.createOscillator();
        osc.frequency.setValueAtTime(200, at);
        osc.frequency.exponentialRampToValueAtTime(20, at + 8);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(1, at + 0.1);
        gain.gain.setValueAtTime(1, at + 7.9);
        gain.gain.linearRampToValueAtTime(0, at + 8);
        osc.connect(gain).connect(out);
        osc.start(at);
        osc.stop(at + 8.05);
        // Show the frequency as it falls, so you can note where the bass fades out.
        const started = performance.now();
        const stopShow = scope.interval(() => {
          const t = (performance.now() - started) / 1000 - 0.05;
          if (t >= 8) { stopShow(); setStatus(status, 'Bass sweep finished. Note the frequency where you stopped hearing it.'); return; }
          if (t > 0) setStatus(status, `Bass sweep: ${Math.round(200 * (20 / 200) ** (t / 8))} Hz`);
        }, 200);
        return [() => { try { osc.stop(); } catch { /* done */ } }, stopShow];
      }), button('Stop', () => { halt(); setStatus(status, 'Stopped.'); })),
      status,
      speakers.control(45),
      note('In phase sounds solid and centred; out of phase sounds thin and seems to come from everywhere. If "In phase" sounds hollow, one speaker\'s wires are swapped.'),
    );
    return scope.dispose;
  },
};

// Sound level meter

export const soundMeter: WebApp = {
  ...soundMeterMeta,
  mount(root) {
    const scope = new Scope();
    const status = statusLine('Stopped.');
    const now = readout('Level');
    const peakOut = readout('Peak', 'wa-mid');
    const avgOut = readout('Average', 'wa-mid');
    const fsOut = readout('Digital level', 'wa-mid');
    const bar = h('div', { className: 'wa-meter-fill' });
    const meter = h('div', { className: 'wa-meter', attrs: { role: 'meter', 'aria-label': 'Sound level', 'aria-valuemin': '0', 'aria-valuemax': '120', 'aria-valuenow': '0' } }, bar);
    const SAVED = STORED.soundMeter;
    const offset = numberInput(Number(readSetting(SAVED)) || 100, 60, 140);
    // Keep the calibration, as the ruler keeps its own: it belongs to this device's microphone.
    offset.addEventListener('change', () => { const value = readNumber(offset, 100, 60, 140); offset.value = String(value); writeSetting(SAVED, value === 100 ? null : String(value)); });
    const describe = h('p', { className: 'wa-hint' });
    let peak = -Infinity, energy = 0, blocks = 0;
    const reset = () => { peak = -Infinity; energy = 0; blocks = 0; peakOut.textContent = avgOut.textContent = '–'; };
    // Typical levels; a reading is compared with the nearest one.
    const LOUD: [number, string][] = [[10, 'near silence'], [30, 'a quiet bedroom'], [45, 'a quiet office'], [60, 'normal conversation'], [70, 'a busy street'], [85, 'heavy traffic'], [100, 'a loud concert'], [120, 'something painfully loud']];
    const likeness = (db: number) => {
      const [, like] = LOUD.reduce((best, entry) => (Math.abs(entry[0] - db) < Math.abs(best[0] - db) ? entry : best));
      return `About as loud as ${like}.${db >= 85 ? ' Long exposure at this level can harm hearing.' : ''}`;
    };
    let buffer = new Float32Array(0);
    const power = micControl(scope, status, {
      fftSize: 4096,
      listening: 'Listening. Levels are estimates: phone and laptop microphones are not calibrated.',
      tick(analyser) {
        if (buffer.length !== analyser.fftSize) buffer = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(buffer);
        let sum = 0;
        for (const v of buffer) sum += v * v;
        const rms = Math.sqrt(sum / buffer.length);
        const dbfs = rms > 1e-9 ? 20 * Math.log10(rms) : -180;
        const db = Math.max(0, dbfs + readNumber(offset, 100, 60, 140));
        peak = Math.max(peak, db);
        energy += 10 ** (db / 10);
        blocks++;
        const avg = 10 * Math.log10(energy / blocks);
        now.textContent = `${db.toFixed(0)} dB`;
        fsOut.textContent = `${dbfs.toFixed(1)} dBFS`;
        peakOut.textContent = `${peak.toFixed(0)} dB`;
        avgOut.textContent = `${avg.toFixed(0)} dB`;
        bar.style.width = `${Math.min(100, (db / 120) * 100)}%`;
        meter.setAttribute('aria-valuenow', String(Math.round(db)));
        meter.dataset.level = db >= 85 ? 'loud' : '';
        describe.textContent = likeness(db);
      },
      stopped() { now.textContent = fsOut.textContent = '–'; bar.style.width = '0'; describe.textContent = ''; },
    });
    root.append(
      row(power, button('Reset peak and average', reset)), status,
      h('div', { className: 'wa-readouts' }, h('div', {}, h('span', {}, 'Now'), now), h('div', {}, h('span', {}, 'Peak'), peakOut), h('div', {}, h('span', {}, 'Average'), avgOut), h('div', {}, h('span', {}, 'Digital'), fsOut)),
      meter, describe,
      field('Calibration (dB added to the digital level)', offset, 'Most phones read about 100 dB at full scale. Compare with a real meter and adjust; this browser remembers it.'),
      note('The average is an energy average (like Leq) since you pressed Start or Reset.'),
    );
    return scope.dispose;
  },
};

// Hearing test

const HEARING = [125, 250, 500, 1000, 2000, 4000, 8000, 10000, 12000, 13000, 14000, 15000, 16000, 17000, 18000, 19000, 20000];
/** Rough upper limits by age, for context only. Below 8 kHz the result points at the setup or a hearing check instead. */
const AGES: [number, string][] = [[12000, 'which is common for people over 50'], [14000, 'which is typical for people in their 40s'], [15000, 'which is typical for people in their 30s'], [17000, 'which is typical up to about 25'], [Infinity, 'which is typical of children and teenagers']];

export const hearingTest: WebApp = {
  ...hearingTestMeta,
  mount(root) {
    const scope = new Scope();
    const speakers = new Speakers(scope, 0.1);
    const status = statusLine('Press Start, then say whether you hear each tone.');
    const ear = select([['both', 'Both ears'], ['left', 'Left ear'], ['right', 'Right ear']], 'both');
    const current = readout('Frequency');
    const result = h('p', { className: 'wa-result', attrs: { 'aria-live': 'polite' } });
    let index = -1;
    let heard: number | undefined;
    let stop: (() => void) | undefined;
    scope.add(() => stop?.());
    const pan = () => (ear.value === 'left' ? -1 : ear.value === 'right' ? 1 : 0);
    const playCurrent = () => {
      stop?.();
      const { ctx, out } = speakers.open();
      stop = tone(ctx, out, HEARING[index]!, ctx.currentTime + 0.05, 1.5, { pan: pan() });
    };
    const yes = button('I hear it', () => answer(true), 'primary');
    const no = button('I can\'t hear it', () => answer(false));
    const again = button('Play again', () => playCurrent());
    const startButton = button('Start', () => begin(), 'primary');
    const answering = (on: boolean) => { yes.disabled = no.disabled = again.disabled = !on; };
    answering(false);
    function show() {
      const hz = HEARING[index]!;
      current.textContent = hz >= 1000 ? `${hz / 1000} kHz` : `${hz} Hz`;
      setStatus(status, `Tone ${index + 1} of ${HEARING.length}: ${current.textContent}. Do you hear it?`);
      playCurrent();
    }
    function begin() {
      index = 0;
      heard = undefined;
      result.textContent = '';
      answering(true);
      show();
    }
    function finish() {
      stop?.();
      // Move focus off the answer buttons before they are disabled, so the keyboard is not lost.
      if ([yes, no, again].includes(document.activeElement as HTMLButtonElement)) startButton.focus();
      answering(false);
      current.textContent = '–';
      const where = ear.value === 'both' ? '' : ` in your ${ear.value} ear`;
      if (heard === undefined) {
        result.textContent = `You did not hear the lowest tone${where}. Check the volume and that sound is playing, then start again.`;
      } else {
        const label = heard >= 1000 ? `${heard / 1000} kHz` : `${heard} Hz`;
        result.textContent = heard < 8000
          ? `The highest tone you heard${where} was ${label}. That is well below normal at any age: check the volume and the headphones, and if they are right, consider seeing a hearing professional.`
          : `The highest tone you heard${where} was ${label}, ${AGES.find(([limit]) => heard! < limit)![1]}.`;
      }
      setStatus(status, 'Done. This is a rough check: speakers and headphones often cannot play the highest tones.');
    }
    function answer(yesHeard: boolean) {
      if (index < 0) return;
      if (!yesHeard) return finish();
      heard = HEARING[index];
      index++;
      if (index >= HEARING.length) return finish();
      show();
    }
    root.append(
      note('Use headphones in a quiet room. Set a comfortable volume on the first tone and do not raise it later: high tones can be loud without being heard.'),
      row(field('Ear', ear), speakers.control(30), startButton),
      current, row(yes, no, again), status, result,
    );
    return scope.dispose;
  },
};

// Spectrum analyser

export const spectrumAnalyzer: WebApp = {
  ...spectrumAnalyzerMeta,
  mount(root) {
    const scope = new Scope();
    const status = statusLine('Stopped.');
    const canvas = h('canvas', { className: 'wa-spectrum', width: 720, height: 260, attrs: { role: 'img', 'aria-label': 'Frequency spectrum' } });
    const peakOut = readout('Strongest frequency');
    const noteOut = readout('Nearest note', 'wa-mid');
    const scale = select([['log', 'Logarithmic (like hearing)'], ['linear', 'Linear']], 'log');
    const hold = check('Hold peaks');
    let data = new Float32Array(0);
    let held = new Float32Array(0);
    let lastRate = 0;
    const draw = (rate: number) => {
      lastRate = rate;
      const g = canvas.getContext('2d');
      if (!g) return;
      // Draw at the size shown, so the labels stay readable on a narrow screen.
      const w = canvas.clientWidth || 720, hgt = Math.round((w * 260) / 720);
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(hgt * dpr);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = cssVar('--bg') || '#fff';
      g.fillRect(0, 0, w, hgt);
      const binHz = rate / 2 / data.length;
      const lo = 20, hi = Math.min(20000, rate / 2);
      const xOf = (hz: number) => (scale.value === 'log' ? (Math.log(hz / lo) / Math.log(hi / lo)) * w : ((hz - lo) / (hi - lo)) * w);
      const yOf = (db: number) => hgt - ((Math.max(-110, Math.min(0, db)) + 110) / 110) * hgt;
      // Labels every octave from 31.25 Hz (log) or every 2 kHz (linear).
      g.fillStyle = cssVar('--dim') || '#888';
      g.font = '11px sans-serif';
      const marks = scale.value === 'log' ? [31.25, 62.5, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] : [2000, 4000, 6000, 8000, 10000, 12000, 14000, 16000, 18000];
      for (const hz of marks) if (hz < hi) g.fillText(hz >= 1000 ? `${hz / 1000}k` : String(Math.round(hz)), xOf(hz) + 2, hgt - 4);
      g.fillStyle = cssVar('--accent') || '#36c';
      for (let i = 1; i < data.length; i++) {
        const hz = i * binHz;
        if (hz < lo || hz > hi) continue;
        const x0 = xOf(hz - binHz / 2), x1 = xOf(hz + binHz / 2);
        const y = yOf(data[i]!);
        g.fillRect(x0, y, Math.max(1, x1 - x0), hgt - y);
      }
      if (hold.input.checked) {
        g.fillStyle = cssVar('--text') || '#000';
        for (let i = 1; i < held.length; i++) {
          const hz = i * binHz;
          if (hz >= lo && hz <= hi) g.fillRect(xOf(hz), yOf(held[i]!), 1.5, 1.5);
        }
      }
    };
    const power = micControl(scope, status, {
      fftSize: 8192,
      listening: 'Listening. Make a sound near the microphone.',
      tick(analyser, rate) {
        if (data.length !== analyser.frequencyBinCount) { data = new Float32Array(analyser.frequencyBinCount); held = new Float32Array(data.length).fill(-200); }
        analyser.getFloatFrequencyData(data);
        // The strongest bin above the lowest two (0 Hz and the bin next to it are not a pitch); the search starts there
        // too, so a loud 0 Hz bin cannot hide a clear tone.
        let best = 2;
        for (let i = 3; i < data.length; i++) if (data[i]! > data[best]!) best = i;
        for (let i = 0; i < data.length; i++) held[i] = Math.max(held[i]!, data[i]!);
        if (best > 0 && data[best]! > -85) {
          // Parabolic interpolation between the bins either side of the peak.
          const a = data[best - 1]!, b = data[best]!, c = data[best + 1] ?? b;
          const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
          const hz = (best + shift) * (rate / analyser.fftSize);
          peakOut.textContent = `${hz.toFixed(hz < 1000 ? 1 : 0)} Hz`;
          const midi = 69 + 12 * Math.log2(hz / 440);
          const nearest = Math.round(midi);
          const cents = Math.round((midi - nearest) * 100);
          noteOut.textContent = `${noteName(nearest)} ${cents >= 0 ? '+' : '−'}${Math.abs(cents)} cents`;
        } else {
          peakOut.textContent = '–';
          noteOut.textContent = '';
        }
        draw(rate);
      },
      stopped() { peakOut.textContent = '–'; noteOut.textContent = ''; },
    });
    // Once stopped, setting changes still redraw the last spectrum.
    const redraw = () => { if (data.length && lastRate) draw(lastRate); };
    scale.addEventListener('change', redraw);
    hold.input.addEventListener('change', redraw);
    root.append(
      row(power, field('Frequency scale', scale), hold.el, button('Clear peaks', () => { held.fill(-200); redraw(); })), status,
      h('div', { className: 'wa-readouts' }, h('div', {}, h('span', {}, 'Strongest'), peakOut), h('div', {}, h('span', {}, 'Note'), noteOut)),
      canvas,
      note('Levels are in dB relative to the loudest the microphone can take. Browsers may filter very low and very high frequencies.'),
    );
    return scope.dispose;
  },
};

// Virtual piano

const SOUNDS: Record<string, { label: string; type: OscillatorType; decay: number; sustain: number }> = {
  piano: { label: 'Piano', type: 'triangle', decay: 1.2, sustain: 0 },
  organ: { label: 'Organ', type: 'sine', decay: 0, sustain: 1 },
  synth: { label: 'Synth', type: 'sawtooth', decay: 0.4, sustain: 0.5 },
  chip: { label: 'Chiptune', type: 'square', decay: 0.2, sustain: 0.6 },
};
/** Computer keys for two octaves: the home row and the row above, then the bottom rows. */
const KEYS = ['a', 'w', 's', 'e', 'd', 'f', 't', 'g', 'y', 'h', 'u', 'j', 'k', 'o', 'l', 'p', ';', "'", ']', 'z', 'x', 'c', 'v', 'b'];

export const virtualPiano: WebApp = {
  ...virtualPianoMeta,
  mount(root) {
    const scope = new Scope();
    const speakers = new Speakers(scope, 0.2);
    const sound = select(Object.entries(SOUNDS).map(([k, v]) => [k, v.label] as const), 'piano');
    const octave = numberInput(4, 1, 7);
    const sustainBox = check('Sustain (notes ring after release)');
    const status = statusLine('Click the keys, or play with your computer keyboard: A W S E D F T G Y H U J K…');
    const keyboard = h('div', { className: 'wa-piano', attrs: { role: 'group', 'aria-label': 'Piano keys' } });
    const voices = new Map<number, { gain: GainNode; osc: OscillatorNode[] }>();
    const base = () => (Math.round(readNumber(octave, 4, 1, 7)) + 1) * 12;
    const keyFor = (i: number) => keyboard.children[i] as HTMLButtonElement | undefined;

    function down(i: number) {
      const midi = base() + i;
      if (voices.has(i)) up(i, true);
      const { ctx, out } = speakers.open();
      const s = SOUNDS[sound.value]!;
      const at = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.5, at + 0.005);
      if (s.decay) gain.gain.setTargetAtTime(0.5 * s.sustain, at + 0.005, s.decay / 3);
      const osc = [ctx.createOscillator()];
      osc[0]!.type = s.type;
      osc[0]!.frequency.value = midiHz(midi);
      if (sound.value === 'organ') {
        const upper = ctx.createOscillator();
        upper.frequency.value = midiHz(midi) * 2;
        const half = ctx.createGain();
        half.gain.value = 0.35;
        upper.connect(half).connect(gain);
        osc.push(upper);
      }
      osc[0]!.connect(gain);
      gain.connect(out);
      osc.forEach((o) => o.start(at));
      voices.set(i, { gain, osc });
      keyFor(i)?.classList.add('on');
      setStatus(status, `${noteName(midi)} (${midiHz(midi).toFixed(1)} Hz)`);
    }
    function up(i: number, now = false) {
      const voice = voices.get(i);
      keyFor(i)?.classList.remove('on');
      if (!voice || !speakers.ctx) return;
      if (sustainBox.input.checked && !now) return;
      voices.delete(i);
      const at = speakers.ctx.currentTime;
      voice.gain.gain.cancelScheduledValues(at);
      voice.gain.gain.setTargetAtTime(0, at, now ? 0.005 : 0.08);
      voice.osc.forEach((o) => o.stop(at + (now ? 0.05 : 0.5)));
      voice.osc[0]!.onended = () => voice.gain.disconnect();
    }
    const draw = () => {
      for (const i of voices.keys()) up(i, true);
      keyboard.replaceChildren(...Array.from({ length: 24 }, (_, i) => {
        const midi = base() + i;
        const black = [1, 3, 6, 8, 10].includes(i % 12);
        const key = h('button', { type: 'button', className: black ? 'black' : 'white', attrs: { 'aria-label': noteName(midi), 'data-key': KEYS[i] ?? '' } }, h('span', {}, KEYS[i]?.toUpperCase() ?? ''));
        key.addEventListener('pointerdown', (event) => { event.preventDefault(); try { key.setPointerCapture(event.pointerId); } catch { /* a synthetic or finished pointer */ } down(i); });
        key.addEventListener('pointerup', () => up(i));
        key.addEventListener('pointercancel', () => up(i));
        key.addEventListener('keydown', (event) => { if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) { event.preventDefault(); down(i); } });
        key.addEventListener('keyup', (event) => { if (event.key === 'Enter' || event.key === ' ') up(i); });
        return key;
      }));
    };
    const typing = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.metaKey || event.ctrlKey || event.altKey || target?.closest('input, select, textarea')) return;
      const i = KEYS.indexOf(event.key.toLowerCase());
      if (i < 0) return;
      event.preventDefault();
      if (event.type === 'keydown') { if (!event.repeat) down(i); } else up(i);
    };
    scope.on(document, 'keydown', typing);
    scope.on(document, 'keyup', typing);
    scope.add(() => { for (const i of voices.keys()) up(i, true); });
    // A key held while the window loses focus never sends its keyup, so let every note go.
    const releaseAll = () => { for (const i of [...voices.keys()]) up(i, true); };
    scope.on(window, 'blur', releaseAll);
    scope.on(document, 'visibilitychange', () => { if (document.hidden) releaseAll(); });
    octave.addEventListener('input', draw);
    sustainBox.input.addEventListener('change', () => { if (!sustainBox.input.checked) for (const i of [...voices.keys()]) up(i); });
    draw();
    root.append(
      keyboard, status,
      h('div', { className: 'wa-row end' }, field('Sound', sound), field('Lowest octave', octave), sustainBox.el),
      speakers.control(50),
    );
    return scope.dispose;
  },
};

// Drum machine

const DRUMS = ['kick', 'snare', 'hat', 'clap'] as const;
type Drum = (typeof DRUMS)[number];
const DRUM_NAMES: Record<Drum, string> = { kick: 'Kick', snare: 'Snare', hat: 'Hi-hat', clap: 'Clap' };
const PATTERNS: Record<string, { label: string; bpm: number; steps: Record<Drum, string> }> = {
  rock: { label: 'Rock', bpm: 110, steps: { kick: 'x.......x.x.....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.', clap: '................' } },
  'four-on-the-floor': { label: 'Four on the floor', bpm: 124, steps: { kick: 'x...x...x...x...', snare: '................', hat: '..x...x...x...x.', clap: '....x.......x...' } },
  'hip-hop': { label: 'Hip-hop', bpm: 90, steps: { kick: 'x......x..x.....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.xx', clap: '................' } },
  empty: { label: 'Empty', bpm: 100, steps: { kick: '................', snare: '................', hat: '................', clap: '................' } },
};

/** Synthesised drums: a falling sine for the kick, filtered noise for the rest. */
function hit(ctx: AudioContext, out: AudioNode, drum: Drum, at: number, noise: AudioBuffer): void {
  const gain = ctx.createGain();
  gain.connect(out);
  if (drum === 'kick') {
    const osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(150, at);
    osc.frequency.exponentialRampToValueAtTime(45, at + 0.12);
    gain.gain.setValueAtTime(1, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.4);
    osc.connect(gain);
    osc.start(at);
    osc.stop(at + 0.42);
    osc.onended = () => gain.disconnect();
    return;
  }
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = drum === 'hat' ? 'highpass' : 'bandpass';
  filter.frequency.value = drum === 'hat' ? 7000 : drum === 'snare' ? 1800 : 1200;
  const length = drum === 'hat' ? 0.06 : drum === 'snare' ? 0.2 : 0.15;
  gain.gain.setValueAtTime(drum === 'hat' ? 0.5 : 0.9, at);
  if (drum === 'clap') {
    // Three quick slaps, then the tail.
    for (const d of [0.01, 0.02]) { gain.gain.setValueAtTime(0.2, at + d - 0.004); gain.gain.setValueAtTime(0.9, at + d); }
  }
  gain.gain.exponentialRampToValueAtTime(0.001, at + length);
  src.connect(filter).connect(gain);
  if (drum === 'snare') {
    const body = ctx.createOscillator();
    body.frequency.value = 190;
    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.5, at);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, at + 0.1);
    body.connect(bodyGain).connect(gain);
    body.start(at);
    body.stop(at + 0.12);
  }
  src.start(at);
  src.stop(at + length + 0.02);
  src.onended = () => gain.disconnect();
}

export const drumMachine: WebApp = {
  ...drumMachineMeta,
  mount(root, preset = {}) {
    const scope = new Scope();
    const speakers = new Speakers(scope, 0.3);
    const status = statusLine('Stopped.');
    const startPattern = typeof preset.pattern === 'string' && preset.pattern in PATTERNS ? preset.pattern : 'rock';
    const patternPick = select(Object.entries(PATTERNS).map(([k, v]) => [k, v.label] as const), startPattern);
    const bpm = numberInput(PATTERNS[startPattern]!.bpm, 40, 240);
    const swing = rangeInput(0, 0, 60);
    const grid: Record<Drum, boolean[]> = { kick: [], snare: [], hat: [], clap: [] };
    const cells: Record<Drum, HTMLButtonElement[]> = { kick: [], snare: [], hat: [], clap: [] };
    // Plain toggle buttons in one labelled group per drum: each says whether it is on, and Tab moves through them.
    const table = h('div', { className: 'wa-drums', attrs: { role: 'group', 'aria-label': 'Steps' } });
    // The beat lives in the address after #, so a reload or a shared link brings it back.
    const remember = () => {
      const params = new URLSearchParams();
      for (const drum of DRUMS) params.set(drum, grid[drum].map((on) => (on ? 'x' : '-')).join(''));
      params.set('bpm', bpm.value);
      params.set('swing', swing.value);
      history.replaceState(history.state, '', `${location.pathname}${location.search}#${params.toString()}`);
    };
    const load = (name: string) => {
      const p = PATTERNS[name]!;
      for (const drum of DRUMS) grid[drum] = [...p.steps[drum]].map((c) => c === 'x');
      bpm.value = String(p.bpm);
      paint();
    };
    const paint = () => {
      for (const drum of DRUMS) cells[drum].forEach((cell, i) => { cell.setAttribute('aria-pressed', String(grid[drum][i])); });
      remember();
    };
    table.append(...DRUMS.map((drum) => {
      const name = h('span', { id: uid(), textContent: DRUM_NAMES[drum] });
      return h('div', { className: 'wa-drum-row', attrs: { role: 'group', 'aria-labelledby': name.id } },
        name,
        ...Array.from({ length: 16 }, (_, i) => {
          const cell = h('button', { type: 'button', className: i % 4 === 0 ? 'beat' : '', attrs: { 'aria-label': `${DRUM_NAMES[drum]} step ${i + 1}`, 'aria-pressed': 'false' } });
          cell.addEventListener('click', () => { grid[drum][i] = !grid[drum][i]; paint(); });
          cells[drum].push(cell);
          return cell;
        }));
    }));
    patternPick.addEventListener('change', () => load(patternPick.value));
    bpm.addEventListener('input', remember);
    swing.addEventListener('input', remember);
    let noise: AudioBuffer | undefined;
    let stopLoop: (() => void) | undefined;
    const light = (step: number) => { for (const drum of DRUMS) cells[drum].forEach((cell, i) => cell.classList.toggle('now', i === step)); };
    const play = button('Play', () => (stopLoop ? stop() : start()), 'primary');
    function start() {
      const { ctx, out } = speakers.open();
      if (!noise) {
        noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        const data = noise.getChannelData(0);
        // A fixed generator, so the drums sound the same every time.
        let s = 12345;
        for (let i = 0; i < data.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; data[i] = s / 2 ** 31 - 1; }
      }
      let step = 0;
      let next = ctx.currentTime + 0.08;
      const timers = new Set<number>();
      const schedule = () => {
        while (next < ctx.currentTime + 0.12) {
          const sixteenth = 60 / readNumber(bpm, 100, 40, 240) / 4;
          // Swing delays every second sixteenth by up to 60% of half a step.
          const late = step % 2 === 1 ? (Number(swing.value) / 100) * sixteenth * 0.5 : 0;
          for (const drum of DRUMS) if (grid[drum][step]) hit(ctx, out, drum, next + late, noise!);
          const shown = step;
          const id = window.setTimeout(() => { timers.delete(id); light(shown); }, Math.max(0, (next - ctx.currentTime) * 1000));
          timers.add(id);
          next += sixteenth;
          step = (step + 1) % 16;
        }
      };
      schedule();
      const stopTimer = scope.interval(schedule, 25);
      stopLoop = () => { stopTimer(); timers.forEach(clearTimeout); light(-1); };
      play.textContent = 'Stop';
      setStatus(status, 'Playing.');
    }
    function stop() {
      stopLoop?.();
      stopLoop = undefined;
      play.textContent = 'Play';
      setStatus(status, 'Stopped.');
    }
    scope.add(() => stopLoop?.());
    load(startPattern);
    const saved = new URLSearchParams(location.hash.replace(/^#/, ''));
    if (DRUMS.every((drum) => /^[x-]{16}$/.test(saved.get(drum) ?? ''))) {
      for (const drum of DRUMS) grid[drum] = [...saved.get(drum)!].map((c) => c === 'x');
      if (/^\d{2,3}$/.test(saved.get('bpm') ?? '')) bpm.value = saved.get('bpm')!;
      if (/^\d{1,2}$/.test(saved.get('swing') ?? '')) swing.value = saved.get('swing')!;
      paint();
    }
    root.append(
      row(play, button('Clear', () => { for (const drum of DRUMS) grid[drum].fill(false); paint(); })), status,
      table,
      h('div', { className: 'wa-row end' }, field('Pattern', patternPick), field('Tempo (beats per minute)', bpm), field('Swing', swing)),
      speakers.control(50),
    );
    return scope.dispose;
  },
};

// Ear trainer

const INTERVALS: [number, string, string][] = [
  [1, 'm2', 'Minor 2nd'], [2, 'M2', 'Major 2nd'], [3, 'm3', 'Minor 3rd'], [4, 'M3', 'Major 3rd'], [5, 'P4', 'Perfect 4th'], [6, 'TT', 'Tritone'],
  [7, 'P5', 'Perfect 5th'], [8, 'm6', 'Minor 6th'], [9, 'M6', 'Major 6th'], [10, 'm7', 'Minor 7th'], [11, 'M7', 'Major 7th'], [12, 'P8', 'Octave'],
];

export const earTrainer: WebApp = {
  ...earTrainerMeta,
  mount(root) {
    const scope = new Scope();
    const speakers = new Speakers(scope, 0.2);
    const status = statusLine('Press New interval to hear two notes.');
    const direction = select([['up', 'Rising'], ['down', 'Falling'], ['together', 'Together (harmonic)']], 'up');
    const picks = INTERVALS.map(([n, , label]) => check(label, [3, 4, 5, 7, 12].includes(n)));
    const score = h('output', { className: 'wa-mid', attrs: { 'aria-label': 'Score' } }, '0 of 0');
    let right = 0, asked = 0;
    const resetScore = button('Reset score', () => { right = asked = 0; score.textContent = '0 of 0'; setStatus(status, 'Score reset.'); });
    // `heard` is the direction the notes were last played in; the answer names them in that order, even if the
    // setting has changed since.
    let question: { low: number; size: number; answered: boolean; heard: string } | undefined;
    const playQuestion = () => {
      if (!question) return;
      const { ctx, out } = speakers.open();
      const at = ctx.currentTime + 0.05;
      question.heard = direction.value;
      const first = question.heard === 'down' ? question.low + question.size : question.low;
      const second = question.heard === 'down' ? question.low : question.low + question.size;
      const together = question.heard === 'together';
      tone(ctx, out, midiHz(first), at, together ? 1.6 : 0.8, { type: 'triangle', level: 0.5 });
      tone(ctx, out, midiHz(second), together ? at : at + 0.9, together ? 1.6 : 0.8, { type: 'triangle', level: 0.5 });
    };
    const answers = h('div', { className: 'wa-row wa-answers' });
    const drawAnswers = () => answers.replaceChildren(...INTERVALS.filter((_, i) => picks[i]!.input.checked).map(([n, short, label]) => {
      const b = button(label, () => answer(n));
      b.title = short;
      return b;
    }));
    picks.forEach((p) => p.input.addEventListener('change', drawAnswers));
    function ask() {
      const sizes = INTERVALS.filter((_, i) => picks[i]!.input.checked).map(([n]) => n);
      if (!sizes.length) return setStatus(status, 'Pick at least one interval to practise.', 'error');
      const size = sizes[Math.floor(Math.random() * sizes.length)]!;
      // A low note from G3 to G4, so every interval stays in a comfortable range.
      const low = 55 + Math.floor(Math.random() * 13);
      question = { low, size, answered: false, heard: direction.value };
      setStatus(status, 'Which interval was that?');
      playQuestion();
    }
    function answer(n: number) {
      if (!question) return setStatus(status, 'Press New interval first.');
      const name = INTERVALS.find(([k]) => k === question!.size)![2];
      // The notes in the order they were heard.
      const low = noteName(question.low), high = noteName(question.low + question.size);
      const notes = question.heard === 'down' ? `${high} down to ${low}` : question.heard === 'together' ? `${low} with ${high}` : `${low} up to ${high}`;
      if (!question.answered) { asked++; if (n === question.size) right++; question.answered = true; }
      score.textContent = `${right} of ${asked}`;
      if (n === question.size) setStatus(status, `Correct: ${name} (${notes}).`, 'ok');
      else setStatus(status, `Not quite: that was ${/^[AEIOU]/.test(name) ? 'an' : 'a'} ${name} (${notes}). Listen again, or press New interval.`, 'error');
    }
    drawAnswers();
    root.append(
      row(button('New interval', ask, 'primary'), button('Play again', playQuestion), h('span', { className: 'wa-score-pair' }, 'Score: ', score), resetScore),
      status, answers,
      field('Direction', direction),
      h('fieldset', { className: 'wa-picks' }, h('legend', {}, 'Intervals to practise'), ...picks.map((p) => p.el)),
      speakers.control(50),
    );
    return scope.dispose;
  },
};
