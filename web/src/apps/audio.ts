// Sound generators built on the Web Audio API. Each app owns one AudioContext,
// opened on the first button press and closed when the app is unmounted.
import type { WebApp } from './types.ts';
import { Scope, button, check, field, h, note, numberInput, rangeInput, readNumber, row, select, setStatus, statusLine } from './dom.ts';

class Rig {
  ctx: AudioContext | undefined;
  private master: GainNode | undefined;
  private volume = 0.2;
  constructor(scope: Scope) {
    scope.add(() => { void this.ctx?.close(); this.ctx = undefined; });
  }
  /** Call from a click handler; browsers only let sound start after a user action. */
  open(): { ctx: AudioContext; out: GainNode } {
    if (!this.ctx || !this.master) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
    }
    // Closing the app while this is pending rejects it (Firefox: "Closed before resume completed"); that is fine.
    this.ctx.resume().catch(() => {});
    return { ctx: this.ctx, out: this.master };
  }
  setVolume(volume: number): void {
    this.volume = volume;
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.02);
  }
  volumeControl(): HTMLElement {
    // Squared, because loudness is not heard linearly.
    const slider = rangeInput(45, 0, 100);
    slider.addEventListener('input', () => this.setVolume((Number(slider.value) / 100) ** 2));
    return field('Volume', slider, 'Starts low. Turn it up slowly, especially with headphones.');
  }
}

/** Fade a voice out and stop its sources, so stopping does not click. */
function release(ctx: AudioContext, gain: GainNode, sources: AudioScheduledSourceNode[]): void {
  const now = ctx.currentTime;
  gain.gain.cancelScheduledValues(now);
  gain.gain.setTargetAtTime(0, now, 0.015);
  for (const source of sources) {
    try { source.stop(now + 0.12); } catch { /* already stopped */ }
  }
  setTimeout(() => gain.disconnect(), 300);
}

const WAVES = [['sine', 'Sine'], ['square', 'Square'], ['sawtooth', 'Sawtooth'], ['triangle', 'Triangle']] as const;
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

function nearestNote(hz: number): string {
  const midi = 69 + 12 * Math.log2(hz / 440);
  const nearest = Math.round(midi);
  const cents = Math.round((midi - nearest) * 100);
  const name = `${NOTE_NAMES[((nearest % 12) + 12) % 12]}${Math.floor(nearest / 12) - 1}`;
  return cents === 0 ? name : `${name} ${cents > 0 ? '+' : '−'}${Math.abs(cents)} cents`;
}

/** A Play/Stop button wired to start and stop callbacks. */
function playToggle(start: () => (() => void) | undefined, status: HTMLElement, label = 'Play') {
  let stop: (() => void) | undefined;
  const el = button(label, () => (stop ? halt('Stopped.') : begin()), 'primary');
  function begin() {
    stop = start();
    if (stop) {
      el.textContent = 'Stop';
      setStatus(status, 'Playing.');
    }
  }
  function halt(message?: string) {
    stop?.();
    stop = undefined;
    el.textContent = label;
    if (message) setStatus(status, message);
  }
  return { el, halt, get playing() { return stop !== undefined; }, restart() { if (stop) { halt(); begin(); } } };
}

export const toneGenerator: WebApp = {
  id: 'tone-generator',
  name: 'Tone Generator',
  description: 'Play a steady tone at any frequency from 20 Hz to 20 kHz, as a sine, square, sawtooth or triangle wave.',
  category: 'media',
  keywords: ['frequency', 'hz', 'sine wave', 'test tone', 'oscillator', 'tuning', '440'],
  features: [
    'Any frequency from 20 Hz to 20 kHz, typed or on a logarithmic slider',
    'Sine, square, sawtooth or triangle wave',
    'Shows the nearest note and how many cents off it is',
    'Octave up and octave down buttons',
    'Frequency and waveform change while it plays',
    'Fades in and out, so starting and stopping do not click',
    'Volume slider that starts low',
  ],
  mount(root) {
    const scope = new Scope();
    const rig = new Rig(scope);
    const status = statusLine('Silent.');
    const hz = numberInput(440, 20, 20000, 'any');
    // The slider is logarithmic, the way pitch is heard.
    const toSlider = (f: number) => Math.round((Math.log(f / 20) / Math.log(1000)) * 1000);
    const fromSlider = (v: number) => 20 * 1000 ** (v / 1000);
    const slider = rangeInput(toSlider(440), 0, 1000);
    slider.setAttribute('aria-label', 'Frequency, coarse');
    const wave = select(WAVES, 'sine');
    const pitch = h('p', { className: 'wa-note' });
    let osc: OscillatorNode | undefined;
    const frequency = () => readNumber(hz, 440, 20, 20000);
    const apply = () => {
      const f = frequency();
      pitch.textContent = `Nearest note: ${nearestNote(f)}`;
      slider.setAttribute('aria-valuetext', `${f} hertz`);
      if (osc && rig.ctx) osc.frequency.setTargetAtTime(f, rig.ctx.currentTime, 0.01);
    };
    hz.addEventListener('input', () => { slider.value = String(toSlider(frequency())); apply(); });
    // Once the box is left, it shows the frequency that is really played.
    hz.addEventListener('change', () => {
      const typed = hz.value.trim();
      const f = frequency();
      if (typed !== '' && Number(typed) === f) return;
      const why = typed === '' ? 'An empty box plays' : Number(typed) > 20000 ? 'The highest this plays is' : Number(typed) < 20 ? 'The lowest this plays is' : 'Playing';
      hz.value = String(f);
      setStatus(status, `${why} ${f} Hz.`);
    });
    slider.addEventListener('input', () => {
      const f = fromSlider(Number(slider.value));
      hz.value = String(f < 100 ? Math.round(f * 10) / 10 : Math.round(f));
      apply();
    });
    wave.addEventListener('change', () => { if (osc) osc.type = wave.value as OscillatorType; });
    const toggle = playToggle(() => {
      const { ctx, out } = rig.open();
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, ctx.currentTime);
      gain.gain.setTargetAtTime(1, ctx.currentTime, 0.015);
      const node = ctx.createOscillator();
      node.type = wave.value as OscillatorType;
      node.frequency.value = frequency();
      node.connect(gain).connect(out);
      node.start();
      osc = node;
      return () => { release(ctx, gain, [node]); osc = undefined; };
    }, status);
    scope.add(() => toggle.halt());
    const octave = (factor: number) => button(factor > 1 ? 'Octave up' : 'Octave down', () => {
      hz.value = String(Math.min(20000, Math.max(20, Math.round(frequency() * factor * 100) / 100)));
      slider.value = String(toSlider(frequency()));
      apply();
    });
    apply();
    root.append(
      row(toggle.el, octave(0.5), octave(2)), status,
      h('div', { className: 'wa-cols' },
        h('div', {}, field('Frequency (Hz)', hz), slider, pitch),
        h('div', {}, field('Waveform', wave), rig.volumeControl())),
    );
    return scope.dispose;
  },
};

type NoiseColour = 'white' | 'pink' | 'brown';

function noiseBuffer(ctx: AudioContext, colour: NoiseColour): AudioBuffer {
  const length = ctx.sampleRate * 4;
  const fade = Math.floor(ctx.sampleRate * 0.25);
  const raw = new Float32Array(length + fade);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  for (let i = 0; i < raw.length; i++) {
    const white = Math.random() * 2 - 1;
    if (colour === 'white') raw[i] = white * 0.6;
    else if (colour === 'pink') {
      // Paul Kellet's filter: white noise shaped to fall 3 dB per octave.
      b0 = 0.99886 * b0 + white * 0.0555179; b1 = 0.99332 * b1 + white * 0.0750759; b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856; b4 = 0.55 * b4 + white * 0.5329522; b5 = -0.7616 * b5 - white * 0.016898;
      raw[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    } else {
      // Brown noise is integrated white noise: 6 dB per octave.
      last = (last + 0.02 * white) / 1.02;
      raw[i] = last * 3.5;
    }
  }
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  data.set(raw.subarray(0, length));
  // Blend the start with what would have followed the end, so the loop has no seam.
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    data[i] = data[i]! * t + raw[length + i]! * (1 - t);
  }
  return buffer;
}

export const noiseGenerator: WebApp = {
  id: 'noise-generator',
  name: 'Noise Generator',
  description: 'Play continuous white, pink or brown noise for masking sound or testing speakers.',
  category: 'media',
  keywords: ['white noise', 'pink noise', 'brown noise', 'brownian', 'masking', 'sleep', 'static'],
  features: [
    'White, pink or brown noise',
    'Plays a 4-second loop with no gap at the join',
    'Changing the colour while playing switches straight away',
    'Fades in, so starting does not click',
    'Volume slider that starts low',
  ],
  mount(root) {
    const scope = new Scope();
    const rig = new Rig(scope);
    const status = statusLine('Silent.');
    const colour = select([['white', 'White: equal energy at every frequency (hiss)'], ['pink', 'Pink: equal energy per octave (rain)'], ['brown', 'Brown: weighted to the bass (rumble)']], 'pink');
    const toggle = playToggle(() => {
      const { ctx, out } = rig.open();
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, ctx.currentTime);
      gain.gain.setTargetAtTime(1, ctx.currentTime, 0.05);
      const source = ctx.createBufferSource();
      source.buffer = noiseBuffer(ctx, colour.value as NoiseColour);
      source.loop = true;
      source.connect(gain).connect(out);
      source.start();
      return () => release(ctx, gain, [source]);
    }, status);
    colour.addEventListener('change', () => toggle.restart());
    scope.add(() => toggle.halt());
    root.append(row(toggle.el), status, h('div', { className: 'wa-cols' }, field('Colour', colour), rig.volumeControl()));
    return scope.dispose;
  },
};

export const frequencySweep: WebApp = {
  id: 'frequency-sweep',
  name: 'Frequency Sweep',
  description: 'Play a tone that glides from one frequency to another, to find rattles, resonances or the limits of speakers and hearing.',
  category: 'media',
  keywords: ['sweep', 'chirp', 'glide', 'speaker test', 'hearing test', 'hz'],
  features: [
    'Glide between any two frequencies from 1 Hz to 22 kHz, up or down',
    'Length from 0.5 to 300 seconds',
    'Logarithmic or linear glide',
    'Sine, square, sawtooth or triangle wave',
    'Shows the current frequency as it plays',
    'Refuses an empty or out-of-range value instead of guessing',
    'Volume slider that starts low',
  ],
  mount(root) {
    const scope = new Scope();
    const rig = new Rig(scope);
    const status = statusLine('Silent.');
    const from = numberInput(20, 1, 22000, 'any');
    const to = numberInput(20000, 1, 22000, 'any');
    const seconds = numberInput(10, 0.5, 300, 'any');
    const curve = select([['log', 'Logarithmic: equal time per octave'], ['linear', 'Linear: equal time per hertz']], 'log');
    const wave = select(WAVES, 'sine');
    const now = h('p', { className: 'wa-value', textContent: '— Hz', attrs: { 'aria-label': 'Current frequency' } });
    // Refuse an empty or out-of-range box rather than play a hidden default.
    const valid = (input: HTMLInputElement, name: string, min: number, max: number, unit: string): number | undefined => {
      const value = Number(input.value);
      if (input.value.trim() !== '' && Number.isFinite(value) && value >= min && value <= max) return value;
      setStatus(status, `${name}: enter a number from ${min} to ${max} ${unit}.`, 'error');
      return undefined;
    };
    const toggle = playToggle(() => {
      const f0 = valid(from, 'From', 1, 22000, 'Hz');
      const f1 = f0 === undefined ? undefined : valid(to, 'To', 1, 22000, 'Hz');
      const length = f1 === undefined ? undefined : valid(seconds, 'Length', 0.5, 300, 'seconds');
      if (f0 === undefined || f1 === undefined || length === undefined) return undefined;
      const logarithmic = curve.value === 'log';
      const { ctx, out } = rig.open();
      const begin = ctx.currentTime + 0.05;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, ctx.currentTime);
      gain.gain.setTargetAtTime(1, begin, 0.015);
      gain.gain.setTargetAtTime(0, begin + length - 0.06, 0.015);
      const osc = ctx.createOscillator();
      osc.type = wave.value as OscillatorType;
      osc.frequency.setValueAtTime(f0, begin);
      if (logarithmic) osc.frequency.exponentialRampToValueAtTime(f1, begin + length);
      else osc.frequency.linearRampToValueAtTime(f1, begin + length);
      osc.connect(gain).connect(out);
      osc.start(begin);
      osc.stop(begin + length);
      const stopClock = scope.interval(() => {
        const t = Math.min(1, Math.max(0, (ctx.currentTime - begin) / length));
        const f = logarithmic ? f0 * (f1 / f0) ** t : f0 + (f1 - f0) * t;
        now.textContent = `${f < 100 ? f.toFixed(1) : Math.round(f)} Hz`;
      }, 60);
      let stopped = false;
      osc.onended = () => {
        if (stopped) return;
        toggle.halt('Sweep finished.');
        // The 60 ms clock stops before it reaches the end; show where the sweep ended.
        now.textContent = `${f1 < 100 ? f1.toFixed(1) : Math.round(f1)} Hz`;
      };
      return () => {
        stopped = true;
        stopClock();
        release(ctx, gain, [osc]);
      };
    }, status, 'Play sweep');
    scope.add(() => toggle.halt());
    // A sweep is planned when it starts, so say that changes wait for the next one.
    for (const control of [from, to, seconds, curve, wave]) {
      control.addEventListener(control instanceof HTMLSelectElement ? 'change' : 'input', () => {
        if (toggle.playing) setStatus(status, 'Playing. Changes apply to the next sweep.');
      });
    }
    root.append(
      row(toggle.el), now, status,
      h('div', { className: 'wa-row end' }, field('From (Hz)', from, '1 to 22000.'), field('To (Hz)', to, '1 to 22000.'), field('Length (seconds)', seconds, '0.5 to 300.')),
      h('div', { className: 'wa-cols' }, h('div', {}, field('Glide', curve), field('Waveform', wave)), rig.volumeControl()),
    );
    return scope.dispose;
  },
};

export const binauralBeats: WebApp = {
  id: 'binaural-beats',
  name: 'Binaural Beats',
  description: 'Play two slightly different tones, one in each ear, so the difference between them is heard as a slow beat. Needs headphones.',
  category: 'media',
  keywords: ['binaural', 'beat frequency', 'stereo', 'headphones', 'left right'],
  features: [
    'Centre tone from 40 to 1000 Hz and beat from 0.5 to 40 Hz',
    'A separate tone in each ear',
    'Shows the left and right ear frequencies',
    'Frequencies change while it plays',
    'Volume slider that starts low',
  ],
  mount(root) {
    const scope = new Scope();
    const rig = new Rig(scope);
    const status = statusLine('Silent.');
    const carrier = numberInput(200, 40, 1000, 'any');
    const beat = numberInput(10, 0.5, 40, 'any');
    const summary = h('p', { className: 'wa-note' });
    let pair: [OscillatorNode, OscillatorNode] | undefined;
    const read = () => {
      const base = readNumber(carrier, 200, 40, 1000);
      const diff = readNumber(beat, 10, 0.5, 40);
      return [base - diff / 2, base + diff / 2, base, diff] as const;
    };
    // Say when a box's value is not the one being played (empty, or outside the range).
    const unused = (input: HTMLInputElement, name: string, used: number, range: string) => {
      if (input.value.trim() === '') return ` ${name} is empty: using ${used} Hz.`;
      return Number(input.value) === used ? '' : ` ${name} must be ${range}: using ${used} Hz.`;
    };
    const apply = () => {
      const [left, right, base, diff] = read();
      summary.textContent = `Left ear ${left.toFixed(2)} Hz, right ear ${right.toFixed(2)} Hz.`
        + unused(carrier, 'Centre tone', base, '40 to 1000 Hz') + unused(beat, 'Beat', diff, '0.5 to 40 Hz');
      if (pair && rig.ctx) {
        pair[0].frequency.setTargetAtTime(left, rig.ctx.currentTime, 0.02);
        pair[1].frequency.setTargetAtTime(right, rig.ctx.currentTime, 0.02);
      }
    };
    carrier.addEventListener('input', apply);
    beat.addEventListener('input', apply);
    const toggle = playToggle(() => {
      const { ctx, out } = rig.open();
      const [left, right] = read();
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, ctx.currentTime);
      gain.gain.setTargetAtTime(1, ctx.currentTime, 0.05);
      const merger = ctx.createChannelMerger(2);
      const oscs = [left, right].map((f, channel) => {
        const osc = ctx.createOscillator();
        osc.frequency.value = f;
        osc.connect(merger, 0, channel);
        osc.start();
        return osc;
      }) as [OscillatorNode, OscillatorNode];
      merger.connect(gain).connect(out);
      pair = oscs;
      return () => { release(ctx, gain, oscs); pair = undefined; };
    }, status);
    scope.add(() => toggle.halt());
    apply();
    root.append(
      row(toggle.el), status,
      h('div', { className: 'wa-row end' },
        field('Centre tone (Hz)', carrier, '40 to 1000. Low tones (100 to 250) are the most comfortable.'),
        field('Beat (Hz)', beat, '0.5 to 40. Roughly: under 4 slow (delta), 4 to 8 theta, 8 to 13 alpha, 13 to 30 beta.')),
      summary, rig.volumeControl(),
      note('The beat exists only when each ear gets its own tone, so use headphones; through speakers the two tones mix in the air and you hear an ordinary wobble.'),
    );
    return scope.dispose;
  },
};

const DTMF_ROWS = [697, 770, 852, 941] as const;
const DTMF_COLS = [1209, 1336, 1477, 1633] as const;
const DTMF_KEYS = ['123A', '456B', '789C', '*0#D'] as const;

function dtmfPair(key: string): [number, number] | undefined {
  for (const [r, keys] of DTMF_KEYS.entries()) {
    const c = keys.indexOf(key.toUpperCase());
    if (c >= 0) return [DTMF_ROWS[r]!, DTMF_COLS[c]!];
  }
  return undefined;
}

export const dtmfGenerator: WebApp = {
  id: 'dtmf-generator',
  name: 'DTMF Tone Generator',
  description: 'Play the touch-tone signals of a telephone keypad, one key at a time or as a dialled sequence.',
  category: 'media',
  keywords: ['dtmf', 'touch tone', 'phone', 'keypad', 'dial', 'telephone'],
  features: [
    'All 16 keypad tones: 0 to 9, *, # and A to D',
    'Each key shows its two frequencies',
    'Press a keypad character on your keyboard to play it',
    'Play a typed sequence; other characters are skipped',
    'Tone length from 40 to 1000 ms and gap from 20 to 1000 ms',
    'Keys light up as they sound',
    'Volume slider that starts low',
  ],
  keys: [{ on: ['Enter'], does: 'in the sequence box: play the sequence' }],
  mount(root) {
    const scope = new Scope();
    const rig = new Rig(scope);
    const status = statusLine('Press a key, or type a sequence and play it.');
    // Each sounding key: its two oscillators and their gain. A key's nodes are disconnected once both of its
    // oscillators have ended, or when the sound is cut short.
    const voices = new Set<{ oscs: OscillatorNode[]; gain: GainNode }>();
    const finish = (voice: { oscs: OscillatorNode[]; gain: GainNode }) => {
      voices.delete(voice);
      for (const osc of voice.oscs) { osc.onended = null; osc.disconnect(); }
      voice.gain.disconnect();
    };
    const play = (key: string, at: number, length: number): boolean => {
      const pair = dtmfPair(key);
      if (!pair) return false;
      const { ctx, out } = rig.open();
      const start = Math.max(at, ctx.currentTime + 0.01);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.5, start + 0.005);
      gain.gain.setValueAtTime(0.5, start + length - 0.005);
      gain.gain.linearRampToValueAtTime(0, start + length);
      gain.connect(out);
      const voice = { oscs: [] as OscillatorNode[], gain };
      voices.add(voice);
      let playing = pair.length;
      for (const f of pair) {
        const osc = ctx.createOscillator();
        osc.frequency.value = f;
        osc.connect(gain);
        osc.start(start);
        osc.stop(start + length + 0.01);
        voice.oscs.push(osc);
        osc.onended = () => { if (--playing === 0) finish(voice); };
      }
      return true;
    };
    const silence = () => {
      for (const voice of voices) {
        for (const osc of voice.oscs) {
          try { osc.stop(); } catch { /* not started */ }
        }
        finish(voice);
      }
    };
    scope.add(silence);

    // Timers that light keys during a sequence; cleared with the sound.
    const lights = new Set<number>();
    const later = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => { lights.delete(id); fn(); }, ms);
      lights.add(id);
    };
    const keyButtons = new Map<string, HTMLButtonElement>();
    const light = (key: string, ms: number) => {
      const b = keyButtons.get(key.toUpperCase());
      if (!b) return;
      b.classList.add('on');
      later(() => b.classList.remove('on'), ms);
    };
    const pad = h('div', { className: 'wa-pad', attrs: { role: 'group', 'aria-label': 'Keypad' } });
    const press = (key: string) => {
      const [low, high] = dtmfPair(key)!;
      play(key, 0, 0.18);
      light(key, 180);
      setStatus(status, `${key}: ${low} Hz + ${high} Hz`);
    };
    for (const key of DTMF_KEYS.join('')) {
      const [low, high] = dtmfPair(key)!;
      const label = key === '*' ? 'star' : key === '#' ? 'hash' : key;
      const b = button(key, () => press(key));
      b.setAttribute('aria-label', `${label}, ${low} and ${high} hertz`);
      keyButtons.set(key, b);
      pad.append(b);
    }
    // Typing 0-9, *, # or A-D presses the keypad, except while typing in a box.
    scope.on(document, 'keydown', (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      if (target?.closest('input, textarea, select, [contenteditable]')) return;
      if (event.key.length !== 1 || !dtmfPair(event.key)) return;
      event.preventDefault();
      press(event.key.toUpperCase());
    });
    const sequence = h('input', { type: 'text', value: '555 0123', spellcheck: false, autocomplete: 'off' });
    const toneMs = numberInput(120, 40, 1000);
    const gapMs = numberInput(80, 20, 1000);
    const quiet = () => {
      silence();
      for (const id of lights) clearTimeout(id);
      lights.clear();
      for (const b of keyButtons.values()) b.classList.remove('on');
    };
    scope.add(quiet);
    const playSequence = button('Play sequence', () => {
      quiet();
      const keys = [...sequence.value].filter((ch) => dtmfPair(ch));
      if (keys.length === 0) return setStatus(status, 'Nothing to play: use 0-9, *, # and A-D.', 'error');
      const tone = readNumber(toneMs, 120, 40, 1000) / 1000;
      const gap = readNumber(gapMs, 80, 20, 1000) / 1000;
      const { ctx } = rig.open();
      const begin = ctx.currentTime + 0.05;
      const lead = (begin - ctx.currentTime) * 1000;
      keys.forEach((key, i) => {
        play(key, begin + i * (tone + gap), tone);
        // Light each key as its tone sounds, then say when the last one has played.
        later(() => light(key, tone * 1000), lead + i * (tone + gap) * 1000);
      });
      later(() => setStatus(status, `Done: played ${keys.length} tones.`), lead + (keys.length * (tone + gap) - gap) * 1000);
      setStatus(status, `Playing ${keys.length} tones: ${keys.join('').toUpperCase()}`);
    }, 'primary');
    sequence.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); playSequence.click(); }
    });
    const stop = button('Stop', () => { quiet(); setStatus(status, 'Stopped.'); });
    root.append(
      pad, status,
      field('Sequence', sequence, 'Digits, * and #, and the letters A to D. Anything else is skipped.'),
      h('div', { className: 'wa-row end' }, field('Tone length (ms)', toneMs), field('Gap (ms)', gapMs)),
      row(playSequence, stop),
      rig.volumeControl(),
    );
    return scope.dispose;
  },
};

export const metronome: WebApp = {
  id: 'metronome',
  name: 'Metronome',
  description: 'Keep a steady beat at a tempo you set, with an accent on the first beat of each bar and a tap-tempo button.',
  category: 'media',
  keywords: ['bpm', 'tempo', 'beat', 'click track', 'tap tempo', 'music practice'],
  features: [
    'Tempo from 30 to 300 beats per minute, typed or on a slider',
    '1 to 12 beats in a bar, shown as dots that light on each beat',
    'Accented first beat at a higher pitch, can be turned off',
    'Tap tempo, averaged over your last taps',
    'Clicks timed on the audio clock so the beat does not drift',
    'Volume slider that starts low',
  ],
  mount(root) {
    const scope = new Scope();
    const rig = new Rig(scope);
    const status = statusLine('Stopped.');
    const bpm = numberInput(100, 30, 300);
    const slider = rangeInput(100, 30, 300);
    slider.setAttribute('aria-label', 'Tempo slider');
    const perBar = numberInput(4, 1, 12);
    const accent = check('Accent the first beat', true);
    const dots = h('ol', { className: 'wa-beats', attrs: { 'aria-hidden': 'true' } });
    const tempo = () => readNumber(bpm, 100, 30, 300);
    const beats = () => Math.round(readNumber(perBar, 4, 1, 12));
    const drawDots = () => dots.replaceChildren(...Array.from({ length: beats() }, () => h('li')));
    const light = (index: number) => {
      [...dots.children].forEach((dot, i) => dot.classList.toggle('on', i === index));
    };
    bpm.addEventListener('input', () => { slider.value = String(tempo()); });
    slider.addEventListener('input', () => { bpm.value = slider.value; });
    perBar.addEventListener('input', drawDots);
    // When typing is done, write back the number actually used and say why it differs.
    const settle = (input: HTMLInputElement, used: () => number, name: string, rule: string) => {
      const typed = input.value.trim();
      const value = used();
      if (typed === String(value)) return;
      input.value = String(value);
      setStatus(status, typed === '' ? `${name} was empty, so ${value} is used.` : `${rule}, so ${value} is used.`, 'error');
    };
    bpm.addEventListener('change', () => { settle(bpm, tempo, 'Tempo', 'Tempo must be 30 to 300 beats per minute'); slider.value = bpm.value; });
    perBar.addEventListener('change', () => { settle(perBar, beats, 'Beats in a bar', 'Beats in a bar must be a whole number from 1 to 12'); drawDots(); });

    const pending = new Set<number>();
    const toggle = playToggle(() => {
      const { ctx, out } = rig.open();
      let next = ctx.currentTime + 0.08;
      let beat = 0;
      const click = (at: number, strong: boolean) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = strong ? 1568 : 1047;
        gain.gain.setValueAtTime(strong ? 1 : 0.6, at);
        gain.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
        osc.connect(gain).connect(out);
        osc.start(at);
        osc.stop(at + 0.06);
        osc.onended = () => gain.disconnect();
      };
      // Clicks are placed on the audio clock a little ahead of time; a timer alone would wander.
      const schedule = () => {
        while (next < ctx.currentTime + 0.15) {
          const index = beat % beats();
          click(next, accent.input.checked && index === 0);
          const id = window.setTimeout(() => { pending.delete(id); light(index); }, Math.max(0, (next - ctx.currentTime) * 1000));
          pending.add(id);
          next += 60 / tempo();
          beat = index + 1;
        }
      };
      schedule();
      const stopTimer = scope.interval(schedule, 25);
      return () => {
        stopTimer();
        for (const id of pending) clearTimeout(id);
        pending.clear();
        light(-1);
      };
    }, status, 'Start');
    scope.add(() => toggle.halt());

    let taps: number[] = [];
    const tap = button('Tap tempo', () => {
      const now = performance.now();
      taps = [...taps.filter((t) => now - t < 2500), now].slice(-6);
      if (taps.length < 2) return setStatus(status, 'Keep tapping…');
      const average = (taps.at(-1)! - taps[0]!) / (taps.length - 1);
      const value = Math.min(300, Math.max(30, Math.round(60_000 / average)));
      bpm.value = slider.value = String(value);
      setStatus(status, `Tempo set to ${value} beats per minute.`);
    });
    drawDots();
    root.append(
      dots, row(toggle.el, tap), status,
      h('div', { className: 'wa-cols' },
        h('div', {}, field('Tempo (beats per minute)', bpm), slider),
        h('div', {}, field('Beats in a bar', perBar), row(accent.el))),
      rig.volumeControl(),
    );
    return scope.dispose;
  },
};
