// Decoded audio in JavaScript: ffmpeg decodes to raw 32-bit floats, and the
// measuring (peaks, loudness, pitch, silence) happens here, so it gives the same
// numbers whichever ffmpeg did the decoding. Audio formats for output, too.
import type { Platform } from '../../platform.ts';
import { ToolError, type FileData } from '../../registry.ts';
import { CLEAN, ffmpeg, input, jobName, MAX_PCM_SAMPLES, num, only, opus } from './core.ts';
import type { MediaInfo } from './info.ts';

export interface Pcm {
  rate: number;
  /** One array per channel, samples in -1..1 (they can exceed it slightly after lossy decoding). */
  channels: Float32Array[];
}

export const frames = (pcm: Pcm): number => pcm.channels[0]?.length ?? 0;
export const seconds = (pcm: Pcm): number => frames(pcm) / pcm.rate;

if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) throw new Error('media engines assume a little-endian machine');

/** Decode the first audio stream, optionally at a given rate and channel count. */
export async function decode(platform: Platform, file: FileData, info: MediaInfo, want: { rate?: number; channels?: number } = {}): Promise<Pcm> {
  if (!info.audio) throw new ToolError(`${file.name} has no audio stream`);
  const rate = want.rate ?? info.audio.sampleRate;
  const count = want.channels ?? info.audio.channels;
  if (!(rate > 0 && count > 0)) throw new ToolError(`${file.name}: the sample rate or channel count could not be read`);
  const estimate = (info.duration ?? 0) * rate * count;
  if (estimate > MAX_PCM_SAMPLES) {
    throw new ToolError(`${file.name} is too long for this tool: ${num(info.duration ?? 0)} s of ${count}-channel audio at ${rate} Hz is over the ${MAX_PCM_SAMPLES / 1024 / 1024} M sample limit`);
  }
  const name = jobName(file);
  const files = await ffmpeg(platform, [{ name, bytes: file.bytes }], [
    [...input(name), '-map', '0:a:0', '-ac', String(count), '-ar', String(rate), '-f', 'f32le', '-c:a', 'pcm_f32le', 'pcm.raw'],
  ]);
  const raw = files.find((f) => f.name === 'pcm.raw')?.bytes ?? new Uint8Array();
  const total = Math.floor(raw.byteLength / 4 / count);
  const aligned = raw.byteOffset % 4 === 0 ? raw : raw.slice();
  const interleaved = new Float32Array(aligned.buffer, aligned.byteOffset, total * count);
  const channels = Array.from({ length: count }, () => new Float32Array(total));
  for (let i = 0; i < total; i++) for (let c = 0; c < count; c++) channels[c]![i] = interleaved[i * count + c]!;
  return { rate, channels };
}

function interleave(pcm: Pcm): Uint8Array {
  const n = frames(pcm);
  const count = pcm.channels.length;
  const out = new Float32Array(n * count);
  for (let i = 0; i < n; i++) for (let c = 0; c < count; c++) out[i * count + c] = pcm.channels[c]![i]!;
  return new Uint8Array(out.buffer);
}

// Output formats

export const AUDIO_FORMATS = ['wav', 'flac', 'mp3', 'm4a', 'ogg'] as const;
export type AudioFormat = (typeof AUDIO_FORMATS)[number];
export const BIT_DEPTHS = ['16', '24', '32f'] as const;

const MIME: Record<AudioFormat, string> = { wav: 'audio/wav', flac: 'audio/flac', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg' };
export const FORMAT_LABEL: Record<AudioFormat, string> = { wav: 'WAV', flac: 'FLAC', mp3: 'MP3', m4a: 'M4A (AAC)', ogg: 'Ogg Opus' };
export const DEFAULT_KBPS: Record<AudioFormat, number> = { wav: 0, flac: 0, mp3: 192, m4a: 160, ogg: 128 };

export interface AudioOut {
  format: AudioFormat;
  /** WAV and FLAC sample size; FLAC has no float, so "32f" is an error there. */
  bitDepth?: string;
  /** Lossy formats only. */
  kbps?: number;
}

export const audioOutParams = {
  format: { type: 'enum', values: AUDIO_FORMATS, default: 'wav', description: 'Output format: wav (PCM), flac (lossless), mp3, m4a (AAC) or ogg (Opus).' },
  bitDepth: { type: 'enum', values: BIT_DEPTHS, default: '16', description: 'Sample size for WAV (16, 24 or 32-bit float) and FLAC (16 or 24).', valueLabels: { 16: '16-bit', 24: '24-bit', '32f': '32-bit float' } },
  kbps: { type: 'number', description: 'Bit rate in kbit/s for mp3 (32-320, default 192), m4a (32-320, default 160) and ogg (8-256, default 128).' },
} as const;

/**
 * The highest MP3 bit rate at a sample rate: MPEG-1 (32 kHz and up) goes to 320 kbit/s, MPEG-2
 * (16 to 24 kHz) to 160 and MPEG-2.5 (8 to 12 kHz) to 64. LAME lowers a higher request without a word.
 */
export const mp3MaxKbps = (rate: number): number => (rate >= 32000 ? 320 : rate > 12000 ? 160 : 64);

/**
 * Encoder arguments, the file extension and the media type for an output format. `rate` is the sample
 * rate being written, when known: MP3 bit rates are capped to what that rate allows, and the label says so.
 */
export function audioCodec(out: AudioOut, rate?: number): { args: string[]; ext: string; mime: string; label: string } {
  const { format } = out;
  const depth = out.bitDepth ?? '16';
  if (!(BIT_DEPTHS as readonly string[]).includes(depth)) throw new ToolError(`bitDepth must be one of: ${BIT_DEPTHS.join(', ')}`);
  let args: string[];
  let label: string = FORMAT_LABEL[format];
  if (format === 'wav') {
    args = ['-c:a', depth === '16' ? 'pcm_s16le' : depth === '24' ? 'pcm_s24le' : 'pcm_f32le'];
    label = `WAV ${depth === '32f' ? '32-bit float' : `${depth}-bit`}`;
  } else if (format === 'flac') {
    if (depth === '32f') throw new ToolError('FLAC stores whole numbers only: use bitDepth 16 or 24');
    args = ['-c:a', 'flac', '-sample_fmt', depth === '16' ? 's16' : 's32', ...(depth === '24' ? ['-bits_per_raw_sample', '24'] : [])];
    label = `FLAC ${depth}-bit`;
  } else {
    const kbps = out.kbps ?? DEFAULT_KBPS[format];
    const [min, max] = format === 'ogg' ? [8, 256] : [32, 320];
    if (!(Number.isInteger(kbps) && kbps >= min && kbps <= max)) throw new ToolError(`kbps for ${format} must be a whole number from ${min} to ${max}`);
    const cap = format === 'mp3' && rate ? mp3MaxKbps(rate) : max;
    const used = Math.min(kbps, cap);
    args = format === 'ogg' ? opus(used) : ['-c:a', format === 'mp3' ? 'libmp3lame' : 'aac', '-b:a', `${used}k`];
    label = `${FORMAT_LABEL[format]} ${used} kbit/s${used < kbps ? ` (not ${kbps}: MP3 at ${rate} Hz holds at most ${cap})` : ''}`;
  }
  return { args, ext: format, mime: MIME[format], label };
}

/** Encode samples; `rate`, when given and different, resamples to it on the way out. */
export async function encode(platform: Platform, pcm: Pcm, out: AudioOut, rate?: number): Promise<{ bytes: Uint8Array; ext: string; mime: string; label: string }> {
  const codec = audioCodec(out, rate ?? pcm.rate);
  if (frames(pcm) === 0) throw new ToolError('Nothing is left to save: the result would be empty');
  const name = `out.${codec.ext}`;
  const resample = rate && rate !== pcm.rate ? ['-ar', String(rate)] : [];
  const files = await ffmpeg(platform, [{ name: 'pcm.raw', bytes: interleave(pcm) }], [
    [...input('pcm.raw', ['-f', 'f32le', '-ar', String(pcm.rate), '-ac', String(pcm.channels.length)]), ...resample, ...codec.args, ...CLEAN, name],
  ]);
  return { ...codec, bytes: only(files, name) };
}

// Measurements

export const db = (amplitude: number): number => (amplitude > 0 ? 20 * Math.log10(amplitude) : -Infinity);

/** Largest absolute sample over all channels. */
export function peak(pcm: Pcm): number {
  let max = 0;
  for (const channel of pcm.channels) for (let i = 0; i < channel.length; i++) { const v = Math.abs(channel[i]!); if (v > max) max = v; }
  return max;
}

/** Root mean square over all channels together. */
export function rms(pcm: Pcm): number {
  let sum = 0;
  let n = 0;
  for (const channel of pcm.channels) { for (let i = 0; i < channel.length; i++) sum += channel[i]! * channel[i]!; n += channel.length; }
  return n ? Math.sqrt(sum / n) : 0;
}

const twiddleCache = new Map<number, { cos: Float64Array; sin: Float64Array }>();

/** cos and sin of -2 pi k / n for k below n / 2, worked out once per length. */
function twiddles(n: number): { cos: Float64Array; sin: Float64Array } {
  let table = twiddleCache.get(n);
  if (!table) {
    table = { cos: new Float64Array(n / 2), sin: new Float64Array(n / 2) };
    for (let k = 0; k < n / 2; k++) { table.cos[k] = Math.cos((-2 * Math.PI * k) / n); table.sin[k] = Math.sin((-2 * Math.PI * k) / n); }
    if (twiddleCache.size > 16) twiddleCache.clear();
    twiddleCache.set(n, table);
  }
  return table;
}

/** In-place radix-2 FFT of a complex signal (length a power of two). */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  const table = twiddles(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!]; }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const stride = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < size / 2; k++) {
        const wr = table.cos[k * stride]!, wi = table.sin[k * stride]!;
        const a = start + k, b = a + size / 2;
        const xr = re[b]! * wr - im[b]! * wi, xi = re[b]! * wi + im[b]! * wr;
        re[b] = re[a]! - xr; im[b] = im[a]! - xi;
        re[a] = re[a]! + xr; im[a] = im[a]! + xi;
      }
    }
  }
}

export interface Spectrum {
  /** Frequency of the strongest component, refined between bins, in Hz. */
  dominantHz: number;
  /** Its level relative to the strongest bin of a full-scale sine, in dB. */
  level: number;
  /** FFT bin spacing, in Hz. */
  resolution: number;
}

/**
 * The strongest frequency in a signal: Hann-windowed FFTs of up to 64 windows spread over the audio are
 * averaged (power), the largest bin above 20 Hz is found, and its position refined by a parabola through
 * the log magnitudes of it and its neighbours.
 */
export function dominantFrequency(samples: Float32Array, rate: number): Spectrum | null {
  const size = Math.min(16384, 2 ** Math.floor(Math.log2(Math.max(2, samples.length))));
  if (size < 256) return null;
  const windows = Math.min(64, Math.max(1, Math.floor(samples.length / size) * 2 - 1));
  const power = new Float64Array(size / 2);
  const hann = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)));
  for (let w = 0; w < windows; w++) {
    const offset = windows === 1 ? 0 : Math.round(((samples.length - size) * w) / (windows - 1));
    const re = new Float64Array(size), im = new Float64Array(size);
    for (let i = 0; i < size; i++) re[i] = samples[offset + i]! * hann[i]!;
    fft(re, im);
    for (let k = 0; k < size / 2; k++) power[k]! += (re[k]! ** 2 + im[k]! ** 2) / windows;
  }
  const resolution = rate / size;
  const first = Math.max(1, Math.ceil(20 / resolution));
  let best = first;
  for (let k = first; k < size / 2 - 1; k++) if (power[k]! > power[best]!) best = k;
  if (!(power[best]! > 0)) return null;
  const ln = (k: number) => Math.log(Math.max(power[k] ?? 0, 1e-300));
  const [l, c, r] = [ln(best - 1), ln(best), ln(best + 1)];
  const shift = l - 2 * c + r === 0 ? 0 : (0.5 * (l - r)) / (l - 2 * c + r);
  // A full-scale sine through a Hann window peaks at (size / 4) in magnitude.
  const level = 10 * Math.log10(power[best]! / (size / 4) ** 2);
  return { dominantHz: (best + Math.max(-0.5, Math.min(0.5, shift))) * resolution, level, resolution };
}

/** Average of the channels, for analysis. */
export function mono(pcm: Pcm): Float32Array {
  const n = frames(pcm);
  if (pcm.channels.length === 1) return pcm.channels[0]!;
  const out = new Float32Array(n);
  for (const channel of pcm.channels) for (let i = 0; i < n; i++) out[i]! += channel[i]! / pcm.channels.length;
  return out;
}

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** The nearest equal-tempered note (A4 = 440 Hz) and how far off it is, in cents. */
export function noteOf(hz: number): { note: string; cents: number } {
  const semis = 12 * Math.log2(hz / 440) + 57;
  const nearest = Math.round(semis);
  return { note: `${NOTES[((nearest % 12) + 12) % 12]}${Math.floor(nearest / 12)}`, cents: Math.round((semis - nearest) * 100) };
}

/**
 * Integrated loudness in LUFS by ITU-R BS.1770-4: K-weighting (coefficients for 48 kHz, so decode at
 * 48 kHz), 400 ms blocks every 100 ms, an absolute gate at -70 LUFS and a relative gate 10 LU below.
 * Channels are weighted 1, except the surround pair of a 6-channel (5.1) file (1.41) and its LFE (0).
 * Returns -Infinity for silence.
 */
export function loudness(pcm: Pcm): number {
  if (pcm.rate !== 48000) throw new Error('loudness() needs 48 kHz audio');
  const count = pcm.channels.length;
  const weights = count === 6 ? [1, 1, 1, 0, 1.41, 1.41] : new Array(count).fill(1);
  const n = frames(pcm);
  const block = 19200, hop = 4800;
  if (n < block) return -Infinity;
  const blocks = Math.floor((n - block) / hop) + 1;
  // Mean square of each 100 ms hop, per channel, after K-weighting.
  const hops = Math.floor(n / hop);
  const hopPower = pcm.channels.map((channel) => {
    const out = new Float64Array(hops);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0;
    for (let i = 0; i < hops * hop; i++) {
      const x = channel[i]!;
      // Stage 1: high shelf. Stage 2: high pass (RLB).
      const y = 1.53512485958697 * x - 2.69169618940638 * x1 + 1.19839281085285 * x2 + 1.69065929318241 * y1 - 0.73248077421585 * y2;
      const z = y - 2 * y1 + y2 + 1.99004745483398 * z1 - 0.99007225036621 * z2;
      x2 = x1; x1 = x; y2 = y1; y1 = y; z2 = z1; z1 = z;
      out[Math.floor(i / hop)]! += z * z;
    }
    return out;
  });
  const blockLoudness: number[] = [];
  const blockPower: number[] = [];
  for (let b = 0; b < blocks; b++) {
    let sum = 0;
    for (let c = 0; c < count; c++) {
      let s = 0;
      for (let h = b; h < b + 4; h++) s += hopPower[c]![h]!;
      sum += weights[c]! * (s / block);
    }
    blockPower.push(sum);
    blockLoudness.push(-0.691 + 10 * Math.log10(sum));
  }
  const gated = (threshold: number) => blockPower.filter((_, i) => blockLoudness[i]! > threshold);
  const absolute = gated(-70);
  if (absolute.length === 0) return -Infinity;
  const relative = -0.691 + 10 * Math.log10(absolute.reduce((a, b) => a + b, 0) / absolute.length) - 10;
  const kept = gated(Math.max(-70, relative));
  return -0.691 + 10 * Math.log10(kept.reduce((a, b) => a + b, 0) / kept.length);
}
