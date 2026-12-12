// Splitting a song into voice and accompaniment with Spleeter's 2-stem model. The models see the
// magnitude spectrogram (4096-point frames every 1024 samples at 44.1 kHz, the lowest 1024 bins, up to
// 11 kHz) in blocks of 512 frames, and each estimates its own stem's magnitudes. From the two estimates
// a soft mask per stem is made (its share of the power), applied to the song's own spectrum and turned
// back into sound. The masks add up to one, so the two stems add up to the song; above 11 kHz, where the
// models do not look, each frame takes its mask averaged over the bins below, weighted by their power.
import { session, type AudioAiLibs } from './onnx.ts';
import { SPLEETER_FILES } from './models.ts';

export const SEPARATE_RATE = 44100;
const N = 4096;
const HOP = 1024;
const BINS = 1024;
const BLOCK = 512;
const HALF = N / 2 + 1;

export interface SeparateResult { vocals: Float32Array[]; accompaniment: Float32Array[]; vocalShare: number }

/** An in-place radix-2 complex FFT of size N, with its tables made once. */
const fft = (() => {
  const bits = Math.log2(N);
  const reverse = new Uint32Array(N);
  for (let i = 0; i < N; i++) reverse[i] = parseInt(i.toString(2).padStart(bits, '0').split('').reverse().join(''), 2);
  const cos = new Float64Array(N / 2), sin = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / N); sin[i] = Math.sin((2 * Math.PI * i) / N); }
  return (re: Float64Array, im: Float64Array, inverse: boolean) => {
    for (let i = 0; i < N; i++) {
      const j = reverse[i]!;
      if (j > i) { let t = re[i]!; re[i] = re[j]!; re[j] = t; t = im[i]!; im[i] = im[j]!; im[j] = t; }
    }
    const sign = inverse ? 1 : -1;
    for (let size = 2; size <= N; size *= 2) {
      const half = size / 2, step = N / size;
      for (let start = 0; start < N; start += size) {
        for (let k = 0; k < half; k++) {
          const c = cos[k * step]!, s = sign * sin[k * step]!;
          const a = start + k, b = a + half;
          const tr = re[b]! * c - im[b]! * s, ti = re[b]! * s + im[b]! * c;
          re[b] = re[a]! - tr; im[b] = im[a]! - ti;
          re[a] = re[a]! + tr; im[a] = im[a]! + ti;
        }
      }
    }
  };
})();

/** The periodic Hann window. */
const WINDOW = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));

/**
 * Splits stereo audio at 44.1 kHz. `vocalShare` is the voice stem's share of the song's power (0 to 1),
 * a rough measure of how much singing the model heard.
 */
export async function separate(left: Float32Array, right: Float32Array, libs: AudioAiLibs): Promise<SeparateResult> {
  const [vocalsModel, accompanimentModel] = await Promise.all([
    session(libs, SPLEETER_FILES.vocals, 'the Spleeter voice model'),
    session(libs, SPLEETER_FILES.accompaniment, 'the Spleeter accompaniment model'),
  ]);
  const ort = await libs.ort();
  const length = left.length;
  // Padded by N - HOP at both ends, so every sample is covered by four frames and comes back whole.
  const pad = N - HOP;
  const frames = Math.ceil((length + pad) / HOP);
  const blocks = Math.ceil(frames / BLOCK);
  const sample = (channel: Float32Array, at: number) => (at >= 0 && at < length ? channel[at]! : 0);

  const out = { vocals: [new Float64Array(length), new Float64Array(length)], accompaniment: [new Float64Array(length), new Float64Array(length)] };
  const norm = new Float64Array(length);
  for (let f = 0; f < frames; f++) {
    const begin = f * HOP - pad;
    for (let i = 0; i < N; i++) { const at = begin + i; if (at >= 0 && at < length) norm[at] = norm[at]! + WINDOW[i]! * WINDOW[i]!; }
  }

  const re = new Float64Array(N), im = new Float64Array(N);
  let vocalPower = 0, totalPower = 0;
  for (let block = 0; block < blocks; block++) {
    libs.progress(`Separating the voice: part ${block + 1} of ${blocks}…`);
    const first = block * BLOCK;
    const count = Math.min(BLOCK, frames - first);
    // The spectrum of both channels at once: left as the real part, right as the imaginary.
    const specL = { re: new Float32Array(count * HALF), im: new Float32Array(count * HALF) };
    const specR = { re: new Float32Array(count * HALF), im: new Float32Array(count * HALF) };
    const magnitudes = new Float32Array(2 * BLOCK * BINS);
    for (let f = 0; f < count; f++) {
      const begin = (first + f) * HOP - pad;
      for (let i = 0; i < N; i++) { re[i] = sample(left, begin + i) * WINDOW[i]!; im[i] = sample(right, begin + i) * WINDOW[i]!; }
      fft(re, im, false);
      for (let k = 0; k < HALF; k++) {
        const j = (N - k) % N;
        // Two real signals from one complex spectrum: L = (Z[k] + conj Z[N-k]) / 2, R = (Z[k] - conj Z[N-k]) / 2i.
        const lr = (re[k]! + re[j]!) / 2, li = (im[k]! - im[j]!) / 2;
        const rr = (im[k]! + im[j]!) / 2, ri = (re[j]! - re[k]!) / 2;
        const at = f * HALF + k;
        specL.re[at] = lr; specL.im[at] = li; specR.re[at] = rr; specR.im[at] = ri;
        if (k < BINS) {
          magnitudes[f * BINS + k] = Math.hypot(lr, li);
          magnitudes[BLOCK * BINS + f * BINS + k] = Math.hypot(rr, ri);
        }
      }
    }
    const input = new ort.Tensor('float32', magnitudes, [2, 1, BLOCK, BINS]);
    const voice = (await vocalsModel.run({ x: input })).y!.data as Float32Array;
    const backing = (await accompanimentModel.run({ x: input })).y!.data as Float32Array;

    const mask = new Float64Array(HALF);
    for (let channel = 0; channel < 2; channel++) {
      const spec = channel === 0 ? specL : specR;
      const offset = channel * BLOCK * BINS;
      for (let f = 0; f < count; f++) {
        let weighted = 0, power = 0;
        for (let k = 0; k < BINS; k++) {
          const v = voice[offset + f * BINS + k]! ** 2, a = backing[offset + f * BINS + k]! ** 2;
          mask[k] = (v + 5e-11) / (v + a + 1e-10);
          const p = magnitudes[offset + f * BINS + k]! ** 2;
          weighted += mask[k]! * p; power += p;
        }
        // Above the models' range: the frame's mask averaged by power, so near-silent bins do not count.
        mask.fill(power > 0 ? weighted / power : 0.5, BINS);
        // Both stems of one channel from one inverse FFT: the voice as the real part, the accompaniment as the imaginary.
        for (let k = 0; k < HALF; k++) {
          const at = f * HALF + k;
          const sr = spec.re[at]!, si = spec.im[at]!;
          const vr = sr * mask[k]!, vi = si * mask[k]!;
          const ar = sr - vr, ai = si - vi;
          const power = sr * sr + si * si, voicePower = vr * vr + vi * vi;
          totalPower += power; vocalPower += voicePower;
          // Z = V + iA, with V and A Hermitian: Z[k] = V[k] + i A[k], Z[N-k] = conj V[k] + i conj A[k].
          re[k] = vr - ai; im[k] = vi + ar;
          if (k > 0 && k < N / 2) { re[N - k] = vr + ai; im[N - k] = -vi + ar; }
        }
        fft(re, im, true);
        const begin = (first + f) * HOP - pad;
        const vocals = out.vocals[channel]!, accompaniment = out.accompaniment[channel]!;
        for (let i = 0; i < N; i++) {
          const at = begin + i;
          if (at < 0 || at >= length) continue;
          vocals[at] = vocals[at]! + (re[i]! / N) * WINDOW[i]!;
          accompaniment[at] = accompaniment[at]! + (im[i]! / N) * WINDOW[i]!;
        }
      }
    }
  }
  const finish = (channel: Float64Array) => Float32Array.from(channel, (v, i) => (norm[i]! > 1e-8 ? v / norm[i]! : 0));
  return {
    vocals: out.vocals.map(finish),
    accompaniment: out.accompaniment.map(finish),
    vocalShare: totalPower > 0 ? vocalPower / totalPower : 0,
  };
}
