// Listening to what the audio apps play. An init script reroutes every connection
// to an AudioContext's speakers through a recorder on the way, then silences it,
// so the tests hear exactly the signal the speakers would get and the machine
// running them stays quiet. The recorder is an AudioWorklet, so it runs on the
// audio thread and never drops a block however busy the page is. The analysis
// runs in Node on the recorded samples.
import type { Page } from '@playwright/test';

interface Tap {
  rate: number;
  ready: boolean;
  /** Record the next `frames` sample frames; the promise settles once the audio clock has played them. */
  record(frames: number): Promise<{ left: number[]; right: number[]; gaps: number }>;
  /** Settles once the recorder has begun. */
  started: Promise<void>;
}

declare global {
  interface Window { __audioTaps?: Tap[] }
}

/** Runs in the page before any of its scripts. */
function installTap(): void {
  // Collects the asked-for number of frames, then sends them. A block with no input is silence.
  const processor = `registerProcessor('test-tap', class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.wanted = 0;
      this.port.onmessage = (event) => { this.wanted = event.data; this.got = 0; this.left = []; this.right = []; this.times = []; this.port.postMessage({ started: currentTime }); };
    }
    process(inputs) {
      if (this.wanted > 0) {
        const input = inputs[0] ?? [];
        const left = input[0] ? input[0].slice() : new Float32Array(128);
        this.left.push(left);
        this.right.push(input[1] ? input[1].slice() : left);
        this.got += left.length;
        this.times.push(currentTime);
        if (this.got >= this.wanted) {
          this.wanted = 0;
          this.port.postMessage({ left: this.left, right: this.right, times: this.times });
        }
      }
      return true;
    }
  });`;
  const moduleUrl = URL.createObjectURL(new Blob([processor], { type: 'text/javascript' }));
  const inputs = new Map<BaseAudioContext, GainNode>();
  window.__audioTaps = [];
  const connect = AudioNode.prototype.connect as (this: AudioNode, ...args: unknown[]) => unknown;
  const inputOf = (context: BaseAudioContext): GainNode => {
    let input = inputs.get(context);
    if (input) return input;
    // Everything bound for the speakers is summed here, as stereo, the way the speakers would mix it.
    input = context.createGain();
    input.channelCount = 2;
    input.channelCountMode = 'explicit';
    input.channelInterpretation = 'speakers';
    const silence = context.createGain();
    silence.gain.value = 0;
    connect.call(input, silence);
    connect.call(silence, context.destination);
    inputs.set(context, input);
    let node: AudioWorkletNode | undefined;
    let finish: ((value: { left: number[]; right: number[]; gaps: number }) => void) | undefined;
    let begun: (() => void) | undefined;
    const tap: Tap = {
      rate: context.sampleRate,
      ready: false,
      record: (frames) => {
        tap.started = new Promise((resolve) => { begun = resolve; });
        return new Promise((resolve) => { finish = resolve; node!.port.postMessage(frames); });
      },
      started: Promise.resolve(),
    };
    void context.audioWorklet.addModule(moduleUrl).then(() => {
      node = new AudioWorkletNode(context, 'test-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' });
      node.port.onmessage = (event: MessageEvent<{ started?: number; left: Float32Array[]; right: Float32Array[]; times: number[] }>) => {
        if (event.data.started !== undefined) return begun?.();
        const join = (blocks: Float32Array[]) => blocks.flatMap((block) => Array.from(block));
        // Blocks the audio clock skipped (the machine fell behind) are counted, so a test can tell.
        const { times } = event.data;
        const gaps = times.slice(1).filter((t, i) => Math.abs(t - times[i]! - 128 / context.sampleRate) > 1e-6).length;
        finish?.({ left: join(event.data.left), right: join(event.data.right), gaps });
      };
      connect.call(input, node);
      connect.call(node, silence);
      tap.ready = true;
    });
    window.__audioTaps!.push(tap);
    return input;
  };
  AudioNode.prototype.connect = function (this: AudioNode, destination: unknown, output?: number) {
    if (destination instanceof AudioDestinationNode) {
      connect.call(this, inputOf(this.context), output ?? 0, 0);
      return destination;
    }
    return connect.apply(this, [destination, ...[...arguments].slice(1)]);
  } as typeof AudioNode.prototype.connect;
}

export async function tapAudio(page: Page): Promise<void> {
  await page.addInitScript(installTap);
}

export interface Recording { rate: number; left: Float64Array; right: Float64Array; gaps: number }

/**
 * Start recording the next `ms` of what the page's (most recent) audio context sends
 * to the speakers. The length is measured on the audio clock, which a busy machine
 * can slow down, so the recording always covers what was played in that stretch.
 */
export async function startRecording(page: Page, ms: number): Promise<void> {
  await page.waitForFunction(() => window.__audioTaps?.at(-1)?.ready === true);
  await page.evaluate((seconds) => {
    const tap = window.__audioTaps!.at(-1)!;
    (window as unknown as { __recording: Promise<unknown> }).__recording = tap.record(Math.round(seconds * tap.rate));
    return tap.started;
  }, ms / 1000);
}

/** Wait for the recording to fill and hand over the samples. */
export async function stopRecording(page: Page): Promise<Recording> {
  const raw = await page.evaluate(async () => {
    const tap = window.__audioTaps!.at(-1)!;
    const data = await (window as unknown as { __recording: Promise<{ left: number[]; right: number[]; gaps: number }> }).__recording;
    return { rate: tap.rate, ...data };
  });
  return { rate: raw.rate, left: Float64Array.from(raw.left), right: Float64Array.from(raw.right), gaps: raw.gaps };
}

/** Record `ms` (of audio time) of what the page sends to the speakers. */
export async function listen(page: Page, ms: number): Promise<Recording> {
  await startRecording(page, ms);
  return stopRecording(page);
}

// ----- analysis -----

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const step = (-2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < size / 2; k++) {
        const cos = Math.cos(step * k), sin = Math.sin(step * k);
        const a = start + k, b = a + size / 2;
        const tr = re[b]! * cos - im[b]! * sin;
        const ti = re[b]! * sin + im[b]! * cos;
        re[b] = re[a]! - tr; im[b] = im[a]! - ti;
        re[a] = re[a]! + tr; im[a] = im[a]! + ti;
      }
    }
  }
}

/** Power per frequency bin of a Hann-windowed stretch of samples (zero-padded to a power of two). */
export function spectrum(samples: Float64Array, rate: number, from = 0, length = samples.length - from): { power: Float64Array; binHz: number } {
  let n = 1;
  while (n < length) n <<= 1;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < length; i++) re[i] = (samples[from + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (length - 1)));
  fft(re, im);
  const power = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) power[i] = re[i]! ** 2 + im[i]! ** 2;
  return { power, binHz: rate / n };
}

/** The frequencies of the `count` strongest peaks, each refined between bins, strongest first. */
export function peaks(samples: Float64Array, rate: number, count = 1, from?: number, length?: number): number[] {
  const { power, binHz } = spectrum(samples, rate, from, length);
  const found: { hz: number; power: number }[] = [];
  for (let i = 2; i < power.length - 2; i++) {
    if (power[i]! > power[i - 1]! && power[i]! >= power[i + 1]!) {
      const [a, b, c] = [Math.log(power[i - 1]! + 1e-30), Math.log(power[i]! + 1e-30), Math.log(power[i + 1]! + 1e-30)];
      const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
      found.push({ hz: (i + shift) * binHz, power: power[i]! });
    }
  }
  found.sort((x, y) => y.power - x.power);
  // Keep peaks at least 3 % apart, so a peak's own skirt does not count twice.
  const kept: typeof found = [];
  for (const peak of found) {
    if (kept.every((other) => Math.abs(other.hz - peak.hz) > other.hz * 0.03)) kept.push(peak);
    if (kept.length === count) break;
  }
  return kept.map((peak) => peak.hz);
}

/** Root mean square of a stretch of samples. */
export function rms(samples: Float64Array, from = 0, length = samples.length - from): number {
  let sum = 0;
  for (let i = from; i < from + length; i++) sum += (samples[i] ?? 0) ** 2;
  return Math.sqrt(sum / Math.max(1, length));
}

/**
 * The spectral slope of a noise in dB per octave between two frequencies: the
 * average power is measured in one-octave bands and a line fitted through them.
 * `spread` is how far the furthest band lies from that line, in dB.
 */
export function noiseShape(samples: Float64Array, rate: number, low: number, high: number): { slope: number; spread: number; bands: number } {
  const size = 8192;
  const sums = new Float64Array(size / 2);
  for (let from = 0; from + size <= samples.length; from += size / 2) {
    const { power } = spectrum(samples, rate, from, size);
    power.forEach((value, i) => { sums[i] = sums[i]! + value; });
  }
  const binHz = rate / size;
  const points: [number, number][] = [];
  for (let band = low; band * 2 <= high * 1.001; band *= 2) {
    let total = 0, n = 0;
    for (let i = Math.ceil(band / binHz); i < (band * 2) / binHz; i++) { total += sums[i]!; n++; }
    points.push([Math.log2(band * Math.SQRT2), 10 * Math.log10(total / n)]);
  }
  const mx = points.reduce((sum, [x]) => sum + x, 0) / points.length;
  const my = points.reduce((sum, [, y]) => sum + y, 0) / points.length;
  const slope = points.reduce((sum, [x, y]) => sum + (x - mx) * (y - my), 0) / points.reduce((sum, [x]) => sum + (x - mx) ** 2, 0);
  const spread = Math.max(...points.map(([x, y]) => Math.abs(y - (my + slope * (x - mx)))));
  return { slope, spread, bands: points.length };
}

/** Stretches where the sound is on: [start, end) sample indexes, found in 5 ms steps. */
export function bursts(samples: Float64Array, rate: number, threshold = 0.02): [number, number][] {
  const step = Math.round(rate * 0.005);
  const found: [number, number][] = [];
  let open: number | undefined;
  for (let at = 0; at + step <= samples.length; at += step) {
    const loud = rms(samples, at, step) > threshold;
    if (loud && open === undefined) open = at;
    if (!loud && open !== undefined) { found.push([open, at]); open = undefined; }
  }
  if (open !== undefined) found.push([open, samples.length]);
  return found;
}

/**
 * Where each hit in a train of them begins, as sample indexes. `ring` is how long one hit can go on sounding, in
 * seconds: a burst that close to the start of a hit is the same hit ringing on (a drum's falling pitch dips under
 * the threshold and comes back), and a hit in the first `ring` seconds is left out, because it may have begun before
 * the recording did. Counting the point where the recording cut into such a hit as its start would put it late.
 */
export function onsets(samples: Float64Array, rate: number, threshold: number, ring: number): number[] {
  const starts: number[] = [];
  for (const [from] of bursts(samples, rate, threshold)) {
    if (starts.length === 0 || from - starts.at(-1)! > ring * rate) starts.push(from);
  }
  return starts.filter((from) => from >= ring * rate);
}
