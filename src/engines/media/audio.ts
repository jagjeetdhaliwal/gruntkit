// Audio tools. Simple edits are ffmpeg filter chains built from checked numbers;
// anything that has to measure the audio first (normalising, cutting silence,
// finding the pitch) decodes it and measures in JavaScript, so the numbers do
// not depend on which ffmpeg is installed.
import type { Platform } from '../../platform.ts';
import { ToolError, type Engine, type FileData, type ToolResult } from '../../registry.ts';
import {
  atempoChain, AUDIO_ACCEPT, checkInputs, checkNumber, CLEAN, clock, ffmpeg, input, jobName, MAX_PCM_SAMPLES, MEDIA_PARAM, num, only, range, size, stem,
} from './core.ts';
import { needAudio, probe, type MediaInfo } from './info.ts';
import {
  audioCodec, AUDIO_FORMATS, audioOutParams, db, decode, DEFAULT_KBPS, FORMAT_LABEL, dominantFrequency, encode, fft, frames, loudness, mono, noteOf, peak, type AudioFormat, type AudioOut, type Pcm,
} from './pcm.ts';
import { audioCodecTable, listed } from './codec-table.ts';
import { encodePng } from '../images/animation.ts';
import { newRaster, type Raster } from '../images/pixels.ts';

export const inputParam = MEDIA_PARAM('Audio file, or a video whose soundtrack to use (WAV, MP3, M4A, FLAC, Ogg, Opus, MP4, MOV, WebM and what else FFmpeg reads).', AUDIO_ACCEPT);

export const outOf = (args: Record<string, any>): AudioOut => ({ format: args.format as AudioFormat, bitDepth: args.bitDepth, kbps: args.kbps });

export interface Loaded { file: FileData; info: MediaInfo; name: string; duration: number; rate: number; channels: number }

export async function load(platform: Platform, file: FileData): Promise<Loaded> {
  checkInputs([file]);
  const info = await probe(platform, file);
  const { audio, duration } = needAudio(info, file.name);
  return { file, info, name: jobName(file), duration, rate: audio.sampleRate, channels: audio.channels };
}

/** Run one filter chain over the first audio stream and encode the result. */
export async function filtered(platform: Platform, src: Loaded, filters: string[], out: AudioOut, extra: string[] = []) {
  const ar = extra.indexOf('-ar');
  const codec = audioCodec(out, ar >= 0 ? Number(extra[ar + 1]) : src.rate);
  const name = `out.${codec.ext}`;
  const files = await ffmpeg(platform, [{ name: src.name, bytes: src.file.bytes }], [
    [...input(src.name), '-map', '0:a:0', ...(filters.length ? ['-af', filters.join(',')] : []), ...extra, ...codec.args, ...CLEAN, name],
  ]);
  return { bytes: only(files, name), ...codec };
}

export const fileOf = (src: Loaded, suffix: string, made: { bytes: Uint8Array; ext: string; mime: string }): FileData => ({
  name: `${stem(src.file.name)}-${suffix}.${made.ext}`, type: made.mime, bytes: made.bytes,
});

export const describe = (src: Loaded) => `${src.rate} Hz, ${src.channels === 1 ? 'mono' : src.channels === 2 ? 'stereo' : `${src.channels} channels`}`;

export { size };

export function result(file: FileData, label: string, lines: string[], data: Record<string, unknown>): ToolResult {
  return { text: [`${file.name}: ${label}, ${size(file.bytes.length)}.`, ...lines].join('\n'), data: { name: file.name, ...data }, files: [file] };
}

/** The page's codec table (codec-table.ts): each format the page offers, written with its options or the defaults. */
function codecTable(fixed: Record<string, any>, note: (formats: string[]) => string) {
  const formats = fixed.format ? [fixed.format as string] : [...AUDIO_FORMATS];
  return [audioCodecTable(formats, (format) => audioCodec({ format: format as AudioFormat, bitDepth: fixed.bitDepth ?? '16', kbps: fixed.kbps }), FORMAT_LABEL, note(formats))];
}

// Trim, volume and fades

export const audioEdit: Engine = {
  id: 'audio-edit',
  outputsFiles: true,
  params: {
    input: inputParam,
    start: { type: 'string', default: '', description: 'Where to start: seconds (12.5) or a time code (1:02.5, 0:01:02.5). Empty means the beginning.' },
    end: { type: 'string', default: '', description: 'Where to stop, in the same form. Empty means the end of the file.' },
    volumeDb: { type: 'number', default: 0, description: 'Gain in decibels, -60 to +40 (6 dB is about twice the amplitude). Loud audio can clip when raised.' },
    fadeIn: { type: 'number', default: 0, description: 'Fade-in length in seconds, from silence at the start of the result.' },
    fadeOut: { type: 'number', default: 0, description: 'Fade-out length in seconds, to silence at the end of the result.' },
    ...audioOutParams,
    job: { type: 'enum', values: ['edit', 'extract'], default: 'edit', description: 'How the result is named and described: edit (name-edited.wav) or extract (the soundtrack of a video, name-audio.wav). Each tool fixes it.' },
  },
  /** What each format is written with. Every result goes through FFmpeg's filters and is encoded anew (filtered). */
  tables: (fixed) => codecTable(fixed, () => 'Every result is encoded anew from the decoded audio, even when nothing is cut or changed: no stream is copied as it is.'),
  async run(args, platform) {
    const src = await load(platform, args.input);
    const { start, end } = range(args.start, args.end, src.duration);
    const length = end - start;
    const gain = checkNumber(args.volumeDb, -60, 40, 'volumeDb');
    const fadeIn = checkNumber(args.fadeIn, 0, 3600, 'fadeIn');
    const fadeOut = checkNumber(args.fadeOut, 0, 3600, 'fadeOut');
    if (fadeIn + fadeOut > length + 1e-9) throw new ToolError(`The fades (${num(fadeIn)} s + ${num(fadeOut)} s) are longer than the ${num(length)} s being kept`);
    const filters: string[] = [];
    const whole = !(start > 0 || end < src.duration);
    if (!whole) filters.push(`atrim=start=${num(start)}:end=${num(end)}`, 'asetpts=PTS-STARTPTS');
    if (gain !== 0) filters.push(`volume=${num(gain)}dB`);
    if (fadeIn > 0) filters.push(`afade=t=in:st=0:d=${num(fadeIn)}`);
    if (fadeOut > 0) filters.push(`afade=t=out:st=${num(length - fadeOut)}:d=${num(fadeOut)}`);
    const made = await filtered(platform, src, filters, outOf(args));
    const extract = args.job === 'extract';
    const file = fileOf(src, extract ? 'audio' : 'edited', made);
    const seconds = num(Math.round(length * 1000) / 1000);
    const lines = [extract
      ? `Saved ${whole ? 'the soundtrack' : `${clock(start)} to ${clock(end)} of the soundtrack`} of ${src.file.name} (${seconds} s, ${describe(src)}).`
      : `Kept ${clock(start)} to ${clock(end)} (${seconds} s) of ${src.file.name}, ${describe(src)}.`];
    if (gain !== 0) lines.push(`Volume changed by ${gain > 0 ? '+' : ''}${num(gain)} dB.`);
    if (gain > 0) {
      const warning = await clipWarning(platform, src, start, end, gain, args.format === 'wav' && args.bitDepth === '32f');
      if (warning) lines.push(warning);
    }
    if (fadeIn > 0 || fadeOut > 0) lines.push(`Fades: ${num(fadeIn)} s in, ${num(fadeOut)} s out.`);
    return result(file, made.label, lines, { format: args.format, start, end, duration: Math.round(length * 1e6) / 1e6, volumeDb: gain, fadeIn, fadeOut });
  },
};

/**
 * A warning when a gain pushes samples of the kept range past full scale, from the input's own samples
 * (fades are not counted, so the number is an upper bound). Null when nothing clips, or when the file is
 * too long to decode for the check.
 */
async function clipWarning(platform: Platform, src: Loaded, start: number, end: number, gain: number, float: boolean): Promise<string | null> {
  if (src.duration * src.rate * src.channels > MAX_PCM_SAMPLES) return null;
  const pcm = await decode(platform, src.file, src.info);
  const from = Math.floor(start * pcm.rate), to = Math.min(frames(pcm), Math.ceil(end * pcm.rate));
  const limit = 10 ** (-gain / 20);
  let over = 0, top = 0;
  for (const channel of pcm.channels) {
    for (let i = from; i < to; i++) { const v = Math.abs(channel[i]!); if (v > top) top = v; if (v > limit) over++; }
  }
  if (over === 0) return null;
  const total = Math.max(1, (to - from) * pcm.channels.length);
  const share = (100 * over) / total;
  const room = -db(top);
  return `Warning: ${over} sample${over === 1 ? '' : 's'} (${num(share < 0.1 ? Math.round(share * 1000) / 1000 : Math.round(share * 10) / 10)}%) go past full scale at ${sign(gain)} dB`
    + `${float ? ': the 32-bit float WAV keeps them, but they will clip when played or saved in another format' : ' and were clipped flat, which sounds distorted'}.`
    + ` The loudest sample was ${num(round2(db(top)))} dBFS, so ${room > 0 ? `up to ${sign(room)} dB` : 'no gain'} raises it without clipping; Normalize Audio finds that gain for you.`;
}

// Speed, tempo, pitch, reverse

export const audioSpeed: Engine = {
  id: 'audio-speed',
  outputsFiles: true,
  params: {
    input: inputParam,
    speed: { type: 'number', required: true, description: 'Playback speed, 0.25 to 4 (2 is twice as fast and an octave higher, like a tape played fast).' },
    ...audioOutParams,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const speed = checkNumber(args.speed, 0.25, 4, 'speed');
    // Relabel the sample rate (so pitch and length change together), then resample back to the original rate.
    const relabelled = Math.round(src.rate * speed);
    const actual = relabelled / src.rate;
    const made = await filtered(platform, src, [`asetrate=${relabelled}`, `aresample=${src.rate}`], outOf(args));
    const file = fileOf(src, `speed-${num(speed)}x`, made);
    const length = src.duration / actual;
    // Pitch in semitones, the unit musicians use (12 to an octave), with cents for the exact figure.
    const cents = Math.round(1200 * Math.log2(actual));
    const steps = Math.abs(cents) / 100;
    const amount = steps === 12 ? 'an octave (12 semitones)' : steps === 24 ? 'two octaves (24 semitones)' : `${num(Math.round(steps * 100) / 100)} semitone${steps === 1 ? '' : 's'} (${Math.abs(cents)} cents)`;
    const pitch = cents === 0 ? 'pitch is unchanged' : `pitch goes ${cents > 0 ? 'up' : 'down'} ${amount}`;
    return result(file, made.label, [`Played at ${num(actual)}x: ${num(round3(src.duration))} s becomes about ${num(round3(length))} s, and ${pitch}.`],
      { format: args.format, speed: actual, duration: round3(length), semitones: Math.round(1200 * Math.log2(actual)) / 100 });
  },
};

export const round3 = (value: number) => Math.round(value * 1000) / 1000;

export const audioTempo: Engine = {
  id: 'audio-tempo',
  outputsFiles: true,
  params: {
    input: inputParam,
    tempo: { type: 'number', required: true, description: 'Tempo factor, 0.25 to 4 (1.25 plays 25% faster); pitch stays the same.' },
    ...audioOutParams,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const tempo = checkNumber(args.tempo, 0.25, 4, 'tempo');
    // As in audio-pitch: atempo can return fewer samples than it should (none for a clip shorter than its
    // window), so pad with silence and trim to the length the tempo gives.
    const samples = Math.max(1, Math.round((src.duration * src.rate) / tempo));
    const made = await filtered(platform, src, [...atempoChain(tempo), `apad=whole_len=${samples}`, `atrim=end_sample=${samples}`], outOf(args));
    const file = fileOf(src, `tempo-${num(tempo)}x`, made);
    const length = src.duration / tempo;
    const lines = [`Tempo ${num(tempo)}x with the pitch kept (FFmpeg atempo): ${num(round3(src.duration))} s becomes about ${num(round3(length))} s.`];
    if (src.duration < 0.05) lines.push('The clip is shorter than the time-stretch window (tens of milliseconds), so little or none of the sound survives and the result may be mostly silence.');
    return result(file, made.label, lines, { format: args.format, tempo, duration: round3(length) });
  },
};

export const audioPitch: Engine = {
  id: 'audio-pitch',
  outputsFiles: true,
  params: {
    input: inputParam,
    semitones: { type: 'number', required: true, description: 'Shift in semitones, -12 to +12 (fractions allowed: 0.5 is a quarter tone); 12 is one octave up.' },
    ...audioOutParams,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const semitones = checkNumber(args.semitones, -12, 12, 'semitones');
    if (semitones === 0) throw new ToolError('semitones is 0, so nothing would change');
    // Resample to move the pitch (which also changes the length), then stretch the time back with atempo.
    const relabelled = Math.round(src.rate * 2 ** (semitones / 12));
    const ratio = relabelled / src.rate;
    // atempo works in windows of tens of milliseconds and can return fewer samples than it got (none at all
    // for a clip shorter than one window), so pad with silence and trim to the input's sample count.
    const samples = Math.max(1, Math.round(src.duration * src.rate));
    const made = await filtered(platform, src, [`asetrate=${relabelled}`, `aresample=${src.rate}`, ...atempoChain(1 / ratio), `apad=whole_len=${samples}`, `atrim=end_sample=${samples}`], outOf(args));
    const file = fileOf(src, `pitch-${semitones > 0 ? '+' : ''}${num(semitones)}`, made);
    const lines = [`Pitch moved by ${num(semitones)} semitones (frequencies x${num(Math.round(ratio * 1e6) / 1e6)}), length kept at about ${num(round3(src.duration))} s.`];
    if (src.duration < 0.05) lines.push('The clip is shorter than the time-stretch window (tens of milliseconds), so it carries little or no pitch and the result may be mostly silence.');
    return result(file, made.label, lines,
      { format: args.format, semitones, ratio: Math.round(ratio * 1e6) / 1e6 });
  },
};

export const audioReverse: Engine = {
  id: 'audio-reverse',
  outputsFiles: true,
  params: { input: inputParam, ...audioOutParams },
  async run(args, platform) {
    const src = await load(platform, args.input);
    if (src.duration * src.rate * src.channels > MAX_PCM_SAMPLES) throw new ToolError(`${src.file.name} is too long to reverse here (the whole recording is held in memory)`);
    const made = await filtered(platform, src, ['areverse'], outOf(args));
    const file = fileOf(src, 'reversed', made);
    return result(file, made.label, [`Reversed ${num(round3(src.duration))} s of ${describe(src)} audio: the last sample is now the first.`], { format: args.format, duration: round3(src.duration) });
  },
};

// Normalise

export const audioNormalize: Engine = {
  id: 'audio-normalize',
  outputsFiles: true,
  params: {
    input: inputParam,
    mode: { type: 'enum', values: ['peak', 'loudness'], default: 'peak', description: 'peak: one gain so the loudest sample reaches the target. loudness: one gain so the integrated loudness (ITU-R BS.1770) reaches the target.' },
    target: { type: 'number', description: 'Target in dBFS for peak (-60 to 0, default -1) or LUFS for loudness (-70 to -5, default -16).' },
    ceiling: { type: 'number', default: -1, description: 'Loudness mode only: the gain is lowered if the peak would go above this many dBFS (-20 to 0), so nothing clips.' },
    ...audioOutParams,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const mode = args.mode as 'peak' | 'loudness';
    const target = args.target === undefined ? (mode === 'peak' ? -1 : -16) : checkNumber(args.target, mode === 'peak' ? -60 : -70, mode === 'peak' ? 0 : -5, 'target');
    const ceiling = checkNumber(args.ceiling, -20, 0, 'ceiling');
    const pcm = await decode(platform, src.file, src.info, mode === 'loudness' ? { rate: 48000 } : {});
    const peakDb = db(peak(pcm));
    if (peakDb === -Infinity) throw new ToolError(`${src.file.name} is silent, so there is nothing to normalise`);
    let gain: number;
    const lines: string[] = [];
    const data: Record<string, unknown> = { format: args.format, mode, target };
    if (mode === 'peak') {
      gain = target - peakDb;
      lines.push(`Peak was ${num(round2(peakDb))} dBFS; gain ${sign(gain)} dB brings it to ${num(target)} dBFS.`);
    } else {
      const before = loudness(pcm);
      if (before === -Infinity) throw new ToolError(`${src.file.name} is too quiet or too short (under 0.4 s) to measure its loudness`);
      gain = target - before;
      lines.push(`Integrated loudness was ${num(round2(before))} LUFS (peak ${num(round2(peakDb))} dBFS); gain ${sign(gain)} dB.`);
      if (peakDb + gain > ceiling) {
        gain = ceiling - peakDb;
        lines.push(`That would push the peak over ${num(ceiling)} dBFS, so the gain was lowered to ${sign(gain)} dB: loudness is about ${num(round2(before + gain))} LUFS, short of the target.`);
      }
      data.loudnessBefore = round2(before);
      data.loudnessAfter = round2(before + gain);
    }
    const made = await filtered(platform, src, [`volume=${num(gain)}dB`], outOf(args));
    const file = fileOf(src, 'normalized', made);
    return result(file, made.label, lines, { ...data, gainDb: round2(gain), peakBefore: round2(peakDb), peakAfter: round2(peakDb + gain) });
  },
};

const round2 = (value: number) => Math.round(value * 100) / 100;
const sign = (value: number) => `${value >= 0 ? '+' : ''}${num(round2(value))}`;

// Silence

export interface Cut { start: number; end: number }

/**
 * Silent stretches to cut: runs where every channel stays below the threshold for at least `minSilence`
 * seconds (at the very start and end, any length over `keep`). `keep` seconds of each run stay on each side,
 * so words are not clipped. Times are sample indexes.
 */
export function silentRuns(pcm: Pcm, threshold: number, minSilence: number, keep: number): Cut[] {
  const n = frames(pcm);
  const minRun = Math.round(minSilence * pcm.rate);
  const pad = Math.round(keep * pcm.rate);
  const cuts: Cut[] = [];
  let runStart = -1;
  const close = (end: number) => {
    const atStart = runStart === 0;
    const atEnd = end === n;
    if (!atStart && !atEnd && end - runStart < minRun) return;
    const from = atStart ? 0 : runStart + pad;
    const to = atEnd ? n : end - pad;
    // At the very edges keep `pad` next to the sound and drop the rest.
    const cut = atStart && atEnd ? { start: 0, end: n } : atStart ? { start: 0, end: Math.max(0, end - pad) } : atEnd ? { start: Math.min(n, runStart + pad), end: n } : { start: from, end: to };
    if (cut.end > cut.start) cuts.push(cut);
  };
  for (let i = 0; i < n; i++) {
    let loud = false;
    for (const channel of pcm.channels) if (Math.abs(channel[i]!) >= threshold) { loud = true; break; }
    if (!loud && runStart < 0) runStart = i;
    else if (loud && runStart >= 0) { close(i); runStart = -1; }
  }
  if (runStart >= 0) close(n);
  return cuts;
}

export const audioSilence: Engine = {
  id: 'audio-silence',
  outputsFiles: true,
  params: {
    input: inputParam,
    thresholdDb: { type: 'number', default: -50, description: 'Level below which a sample counts as silent, in dBFS (-90 to -10); every channel must be below it.' },
    minSilence: { type: 'number', default: 0.5, description: 'Shortest pause to cut, in seconds (0.05 to 30). Silence at the very start and end is cut whatever its length.' },
    keep: { type: 'number', default: 0.1, description: 'Seconds of each pause kept on either side of the sound (0 to 5), so speech is not clipped.' },
    ...audioOutParams,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const threshold = 10 ** (checkNumber(args.thresholdDb, -90, -10, 'thresholdDb') / 20);
    const minSilence = checkNumber(args.minSilence, 0.05, 30, 'minSilence');
    const keep = checkNumber(args.keep, 0, 5, 'keep');
    if (2 * keep >= minSilence) throw new ToolError(`keep (${num(keep)} s on each side) must be less than half of minSilence (${num(minSilence)} s)`);
    const pcm = await decode(platform, src.file, src.info);
    const cuts = silentRuns(pcm, threshold, minSilence, keep);
    const n = frames(pcm);
    const removed = cuts.reduce((sum, cut) => sum + cut.end - cut.start, 0);
    if (removed >= n) throw new ToolError(`${src.file.name} is silent throughout at ${num(args.thresholdDb)} dBFS`);
    const kept: Pcm = { rate: pcm.rate, channels: pcm.channels.map((channel) => {
      const out = new Float32Array(n - removed);
      let at = 0;
      let from = 0;
      for (const cut of [...cuts, { start: n, end: n }]) { out.set(channel.subarray(from, cut.start), at); at += cut.start - from; from = cut.end; }
      return out;
    }) };
    const made = await encode(platform, kept, outOf(args));
    const file = fileOf(src, 'no-silence', made);
    const seconds = (samples: number) => round3(samples / pcm.rate);
    const list = cuts.slice(0, 20).map((cut) => `${clock(cut.start / pcm.rate)}-${clock(cut.end / pcm.rate)}`);
    const lines = cuts.length === 0
      ? ['No silence long enough to cut was found; the audio is unchanged apart from the format.']
      : [`Cut ${cuts.length} silent stretch${cuts.length === 1 ? '' : 'es'}, ${num(seconds(removed))} s in all: ${num(seconds(n))} s became ${num(seconds(n - removed))} s.`, `Removed: ${list.join(', ')}${cuts.length > 20 ? ', …' : ''}`];
    return result(file, made.label, lines, {
      format: args.format, before: seconds(n), after: seconds(n - removed), removed: seconds(removed),
      cuts: cuts.map((cut) => ({ start: seconds(cut.start), end: seconds(cut.end) })),
    });
  },
};

// Channels

const CHANNEL_MODES = ['mono', 'left', 'right', 'swap', 'stereo'] as const;

export const audioChannels: Engine = {
  id: 'audio-channels',
  outputsFiles: true,
  params: {
    input: inputParam,
    mode: { type: 'enum', values: CHANNEL_MODES, default: 'mono', description: 'mono: mix all channels to one (stereo as (L + R) / 2). left / right: keep one channel as mono. swap: exchange left and right. stereo: copy a mono track to both sides.' },
    ...audioOutParams,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const mode = args.mode as (typeof CHANNEL_MODES)[number];
    if ((mode === 'left' || mode === 'right' || mode === 'swap') && src.channels < 2) throw new ToolError(`${src.file.name} has one channel, so there is no ${mode === 'swap' ? 'pair to swap' : `${mode} channel`}`);
    if (mode === 'stereo' && src.channels !== 1) throw new ToolError(`${src.file.name} already has ${src.channels} channels; stereo duplicates a mono track`);
    if (mode === 'mono' && src.channels === 1) throw new ToolError(`${src.file.name} is already mono`);
    // Fixed pan expressions: c0 is the first (left) channel, c1 the second (right).
    const filter = {
      mono: src.channels === 2 ? 'pan=mono|c0=0.5*c0+0.5*c1' : '',
      left: 'pan=mono|c0=c0',
      right: 'pan=mono|c0=c1',
      swap: 'pan=stereo|c0=c1|c1=c0',
      stereo: 'pan=stereo|c0=c0|c1=c0',
    }[mode];
    // More than two channels mix down with FFmpeg's standard matrix.
    const made = await filtered(platform, src, filter ? [filter] : [], outOf(args), filter ? [] : ['-ac', '1']);
    const file = fileOf(src, mode, made);
    const what = {
      mono: src.channels === 2 ? 'Mixed left and right to mono as (L + R) / 2.' : `Mixed ${src.channels} channels to mono with FFmpeg's standard downmix.`,
      left: 'Kept the left channel as mono.',
      right: 'Kept the right channel as mono.',
      swap: 'Swapped the left and right channels.',
      stereo: 'Copied the mono track to both left and right.',
    }[mode];
    return result(file, made.label, [what], { format: args.format, mode, channels: mode === 'swap' || mode === 'stereo' ? 2 : 1 });
  },
};

// Convert

const RATES = [8000, 11025, 16000, 22050, 24000, 32000, 44100, 48000, 88200, 96000, 176400, 192000];
/** Rates (of RATES) each lossy encoder accepts; WAV and FLAC take them all. */
const FORMAT_RATES: Partial<Record<AudioFormat, number[]>> = {
  mp3: [8000, 11025, 16000, 22050, 24000, 32000, 44100, 48000],
  m4a: [8000, 11025, 16000, 22050, 24000, 32000, 44100, 48000, 88200, 96000],
  ogg: [8000, 16000, 24000, 48000],
};

export const audioConvert: Engine = {
  id: 'audio-convert',
  outputsFiles: true,
  params: {
    input: inputParam,
    ...audioOutParams,
    sampleRate: { type: 'number', default: 0, description: `Output sample rate in Hz, or 0 to keep the input's. WAV and FLAC take ${RATES.join(', ')}; MP3 ${FORMAT_RATES.mp3!.join(', ')}; M4A up to 96000; Ogg Opus ${FORMAT_RATES.ogg!.join(', ')}.` },
    channels: { type: 'enum', values: ['keep', '1', '2'], default: 'keep', description: 'Channel count: keep, 1 (mono mix) or 2 (stereo).', valueLabels: { keep: 'Keep', 1: '1 (mono)', 2: '2 (stereo)' } },
  },
  /** What each format is written with, and when run() copies the input's stream instead (SAME_CODEC, LOSSY_INPUT). */
  tables: (fixed) => codecTable(fixed, (formats) => {
    const copyable = formats.filter((format) => SAME_CODEC[format as AudioFormat]);
    const lossless = formats.filter((format) => !SAME_CODEC[format as AudioFormat]).map((format) => `.${format}`);
    if (!copyable.length) return `${listed(lossless)} ${lossless.length > 1 ? 'are' : 'is'} always written from the decoded audio: no stream is copied as it is.`;
    const copies = copyable.map((format) => `${CODEC_NAME[SAME_CODEC[format as AudioFormat]!]} for .${format}`);
    return `Stream copy: an input already in the output's codec (${copies.join(', ')}) is copied as it is, not re-encoded, when its bit rate is below the one asked for and the sample rate and channels stay the same. `
      + `Another lossy input below the bit rate asked for is encoded at its own bit rate instead, since a higher one only makes the file bigger${lossless.length ? `; ${listed(lossless)} ${lossless.length > 1 ? 'are' : 'is'} always written from the decoded audio` : ''}.`;
  }),
  async run(args, platform) {
    const src = await load(platform, args.input);
    const rate = args.sampleRate as number;
    // Refused with the rates this format takes, so the list offered is one that works.
    const takes = FORMAT_RATES[args.format as AudioFormat] ?? RATES;
    if (rate !== 0 && !takes.includes(rate)) {
      throw new ToolError(`${RATES.includes(rate) ? `${FORMAT_LABEL[args.format as AudioFormat]} cannot be written at ${rate} Hz` : `${rate} Hz is not a standard sample rate`}: sampleRate must be 0 (keep) or one of ${takes.join(', ')} for ${FORMAT_LABEL[args.format as AudioFormat]}`);
    }
    const format = args.format as AudioFormat;
    const extra = [...(rate ? ['-ar', String(rate)] : []), ...(args.channels !== 'keep' ? ['-ac', String(args.channels)] : [])];
    const out = outOf(args);
    // A lossy input re-encoded at a higher bit rate only grows: keep the input's rate, or copy its
    // stream as it is when it is already in the format asked for.
    const from = src.info.audio!;
    const asked = out.kbps ?? DEFAULT_KBPS[format];
    const inKbps = LOSSY_INPUT.includes(from.codec) && from.bitRate ? Math.round(from.bitRate / 1000) : 0;
    const lower = format !== 'wav' && format !== 'flac' && inKbps > 0 && Number.isInteger(asked) && inKbps < asked;
    const copy = lower && SAME_CODEC[format] === from.codec && (!rate || rate === src.rate) && (args.channels === 'keep' || Number(args.channels) === src.channels);
    const made = copy ? await copied(platform, src, format, inKbps) : await filtered(platform, src, [], lower ? { ...out, kbps: Math.max(format === 'ogg' ? 8 : 32, inKbps) } : out, extra);
    const file = fileOf(src, 'converted', made);
    // Report what was written, not what was asked for: some formats cannot hold the input's layout or rate
    // (MP3 has at most two channels, Opus runs at 48 kHz and its family), and FFmpeg adapts them.
    const wanted = { rate: rate || src.rate, channels: args.channels === 'keep' ? src.channels : Number(args.channels) };
    const written = (await probe(platform, file)).audio;
    const outRate = written?.sampleRate || wanted.rate;
    const outChannels = written?.channels || wanted.channels;
    const layout = (n: number) => (n === 1 ? 'mono' : n === 2 ? 'stereo' : `${n} channels`);
    const lines = [`From ${src.info.audio!.codec} (${describe(src)}) to ${made.label}, ${outRate} Hz, ${layout(outChannels)}.`];
    if (outChannels !== wanted.channels) lines.push(`${FORMAT_LABEL[args.format as AudioFormat]} holds at most ${outChannels} channels, so the ${wanted.channels} channels were mixed down to ${layout(outChannels)} (FFmpeg's standard downmix); choose WAV, FLAC or M4A to keep them all.`);
    if (outRate !== wanted.rate) lines.push(`The ${FORMAT_LABEL[args.format as AudioFormat]} file plays at ${outRate} Hz, not ${wanted.rate} Hz: the format${args.format === 'ogg' ? ' always decodes at 48 kHz' : ' does not take that rate'}.`);
    if (lower) {
      lines.push(`${src.file.name} is already ${inKbps} kbit/s, below the ${asked} kbit/s asked for, so ${copy ? 'its audio was copied as it is, not re-encoded' : `it was encoded at ${inKbps} kbit/s`}: a higher rate would make the file bigger without making it sound better.`);
    }
    if (format !== 'wav' && format !== 'flac' && (copy || file.bytes.length >= src.file.bytes.length)) {
      const smaller = `pick a lower kbps${outChannels > 1 ? ' or channels 1 (mono)' : ''}`;
      lines.push(copy ? `So the file stays about the size it was (${size(src.file.bytes.length)}); for a smaller one, ${smaller}.` : `The result is not smaller than ${src.file.name} (${size(src.file.bytes.length)}); for a smaller file, ${smaller}.`);
    }
    return result(file, made.label, lines,
      { format: args.format, sampleRate: outRate, channels: outChannels, duration: round3(src.duration), copied: copy });
  },
};

/** Lossy codecs, whose bit rate is the most a re-encode is worth. */
const LOSSY_INPUT = ['mp3', 'aac', 'opus', 'vorbis', 'mp2', 'ac3', 'eac3', 'wmav2'];
/** The codec each lossy output format holds, so a stream already in it can be copied. */
const SAME_CODEC: Partial<Record<AudioFormat, string>> = { mp3: 'mp3', m4a: 'aac', ogg: 'opus' };
/** Those codecs as a page names them. */
const CODEC_NAME: Record<string, string> = { mp3: 'MP3', aac: 'AAC', opus: 'Opus' };

/** Copy the first audio stream into the output format's container, unchanged. */
async function copied(platform: Platform, src: Loaded, format: AudioFormat, kbps: number) {
  const name = `out.${format}`;
  const files = await ffmpeg(platform, [{ name: src.name, bytes: src.file.bytes }], [[...input(src.name), '-map', '0:a:0', '-c:a', 'copy', ...CLEAN, name]]);
  const mime = { mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg' }[format as 'mp3'];
  return { bytes: only(files, name), ext: format, mime, label: `${FORMAT_LABEL[format]} ${kbps} kbit/s` };
}

// Join

export const audioJoin: Engine = {
  id: 'audio-join',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, required: true, accept: AUDIO_ACCEPT, description: 'Two to 50 audio (or video) files, joined in the order given.' },
    gap: { type: 'number', default: 0, description: 'Seconds of silence between files (0 to 60).' },
    crossfade: { type: 'number', default: 0, description: 'Seconds each file overlaps the next with a fade (0 to 30); cannot be combined with gap.' },
    ...audioOutParams,
  },
  async run(args, platform) {
    const list = args.inputs as FileData[];
    if (list.length < 2 || list.length > 50) throw new ToolError(`Give between 2 and 50 files to join, not ${list.length}`);
    checkInputs(list);
    const gap = checkNumber(args.gap, 0, 60, 'gap');
    const crossfade = checkNumber(args.crossfade, 0, 30, 'crossfade');
    if (gap > 0 && crossfade > 0) throw new ToolError('Use either gap or crossfade, not both');
    const loaded = await Promise.all(list.map(async (file, i) => {
      // Say which file failed by its place too: names can repeat, and the order matters here.
      const info = await probe(platform, file).catch((error: unknown) => {
        throw error instanceof ToolError && error.message.startsWith(file.name) ? new ToolError(`${file.name} (file ${i + 1})${error.message.slice(file.name.length)}`) : error;
      });
      const { audio, duration } = needAudio(info, file.name);
      return { file, name: jobName(file, i), duration, audio };
    }));
    for (const item of loaded) if (crossfade > 0 && item.duration <= crossfade) throw new ToolError(`${item.file.name} (${num(round3(item.duration))} s) is not longer than the ${num(crossfade)} s crossfade`);
    // Everything is brought to the first file's sample rate, and to stereo if any file has more than one channel.
    const rate = loaded[0]!.audio.sampleRate;
    const layout = loaded.some((item) => item.audio.channels > 1) ? 'stereo' : 'mono';
    const parts = loaded.map((item, i) => `[${i}:a:0]aresample=${rate},aformat=sample_fmts=fltp:sample_rates=${rate}:channel_layouts=${layout}${gap > 0 && i < loaded.length - 1 ? `,apad=pad_dur=${num(gap)}` : ''}[a${i}]`);
    let graph: string;
    if (crossfade > 0) {
      const steps: string[] = [];
      let last = 'a0';
      for (let i = 1; i < loaded.length; i++) {
        const next = i === loaded.length - 1 ? 'out' : `x${i}`;
        steps.push(`[${last}][a${i}]acrossfade=d=${num(crossfade)}[${next}]`);
        last = next;
      }
      graph = [...parts, ...steps].join(';');
    } else {
      graph = [...parts, `${loaded.map((_, i) => `[a${i}]`).join('')}concat=n=${loaded.length}:v=0:a=1[out]`].join(';');
    }
    const codec = audioCodec(outOf(args), rate);
    const outName = `out.${codec.ext}`;
    const files = await ffmpeg(platform, loaded.map((item) => ({ name: item.name, bytes: item.file.bytes })), [
      [...loaded.flatMap((item) => input(item.name)), '-filter_complex', graph, '-map', '[out]', ...codec.args, ...CLEAN, outName],
    ]);
    const file: FileData = { name: `${stem(list[0]!.name)}-joined.${codec.ext}`, type: codec.mime, bytes: only(files, outName) };
    const total = loaded.reduce((sum, item) => sum + item.duration, 0) + gap * (loaded.length - 1) - crossfade * (loaded.length - 1);
    const how = crossfade > 0 ? ` with ${num(crossfade)} s crossfades` : gap > 0 ? ` with ${num(gap)} s of silence between` : '';
    return result(file, codec.label, [`Joined ${loaded.length} files${how}: about ${num(round3(total))} s at ${rate} Hz, ${layout}.`, ...loaded.map((item, i) => `${i + 1}. ${item.file.name} (${num(round3(item.duration))} s)`)],
      { format: args.format, files: loaded.length, sampleRate: rate, channels: layout === 'stereo' ? 2 : 1, duration: round3(total) });
  },
};

// Pictures of the sound

const HEX = /^#?([0-9a-f]{6})$/i;

export const audioWaveform: Engine = {
  id: 'audio-waveform',
  outputsFiles: true,
  params: {
    input: inputParam,
    width: { type: 'number', default: 1200, description: 'Image width in pixels (64 to 4000).' },
    height: { type: 'number', default: 240, description: 'Image height in pixels (32 to 2000).' },
    color: { type: 'string', default: '#3366ff', description: 'Wave colour as #rrggbb; the background is transparent.' },
    splitChannels: { type: 'boolean', default: false, description: 'Draw each channel in its own band instead of on top of each other.' },
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const width = Math.round(checkNumber(args.width, 64, 4000, 'width'));
    const height = Math.round(checkNumber(args.height, 32, 2000, 'height'));
    const hex = HEX.exec(String(args.color))?.[1];
    if (!hex) throw new ToolError(`color must be #rrggbb, not "${args.color}"`);
    const colors = new Array(Math.min(8, src.channels)).fill(`0x${hex.toLowerCase()}`).join('|');
    const files = await ffmpeg(platform, [{ name: src.name, bytes: src.file.bytes }], [
      [...input(src.name), '-filter_complex', `[0:a:0]showwavespic=s=${width}x${height}:split_channels=${args.splitChannels ? 1 : 0}:colors=${colors}[v]`, '-map', '[v]', '-frames:v', '1', ...CLEAN, 'wave.png'],
    ]);
    const file: FileData = { name: `${stem(src.file.name)}-waveform.png`, type: 'image/png', bytes: only(files, 'wave.png') };
    return result(file, `${width} x ${height} PNG`, [`Waveform of ${num(round3(src.duration))} s of ${describe(src)} audio (FFmpeg showwavespic).`], { width, height, duration: round3(src.duration) });
  },
};

type SpectrumScale = 'log' | 'sqrt' | 'lin';

/** Black through purple, red, orange and yellow to white, as FFmpeg's "intensity" colours run. */
const RAMP: [number, number, number, number][] = [
  [0, 0, 0, 0], [0.13, 30, 0, 70], [0.3, 110, 0, 140], [0.6, 220, 0, 60], [0.73, 255, 100, 0], [0.78, 255, 160, 0], [0.91, 255, 240, 60], [1, 255, 255, 255],
];

function rampColor(v: number): [number, number, number] {
  let i = 1;
  while (i < RAMP.length - 1 && RAMP[i]![0] < v) i++;
  const [a, ...ca] = RAMP[i - 1]!;
  const [b, ...cb] = RAMP[i]!;
  const t = b > a ? Math.max(0, Math.min(1, (v - a) / (b - a))) : 0;
  return [0, 1, 2].map((c) => Math.round(ca[c]! + (cb[c]! - ca[c]!) * t)) as [number, number, number];
}

/**
 * A spectrogram picture: one Hann-windowed FFT per column, centred on that column's time, with each row the
 * strongest bin in its slice of 0 to half the sample rate (0 Hz at the bottom). Levels are relative to a
 * full-scale sine; log maps -120..0 dB to dark..bright, sqrt and lin map the amplitude directly.
 */
export function spectrogram(samples: Float32Array, width: number, height: number, scale: SpectrumScale): Raster {
  const size = Math.max(256, 2 ** Math.ceil(Math.log2(2 * height)));
  const bins = size / 2;
  const hann = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const raster = newRaster(width, height);
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let x = 0; x < width; x++) {
    const centre = Math.round(((x + 0.5) * samples.length) / width);
    for (let i = 0; i < size; i++) {
      const at = centre - bins + i;
      re[i] = at >= 0 && at < samples.length ? samples[at]! * hann[i]! : 0;
      im[i] = 0;
    }
    fft(re, im);
    for (let y = 0; y < height; y++) {
      // Rows from the top: row 0 is the highest slice of frequencies.
      const from = Math.floor(((height - 1 - y) * bins) / height), to = Math.max(from + 1, Math.floor(((height - y) * bins) / height));
      let best = 0;
      for (let k = from; k < to; k++) best = Math.max(best, re[k]! ** 2 + im[k]! ** 2);
      // A full-scale sine through a Hann window peaks at size / 4.
      const amplitude = Math.sqrt(best) / (size / 4);
      const v = scale === 'log' ? (amplitude > 0 ? (20 * Math.log10(amplitude) + 120) / 120 : 0) : scale === 'sqrt' ? Math.sqrt(amplitude) : amplitude;
      const [r, g, b] = rampColor(Math.max(0, Math.min(1, v)));
      const p = (y * width + x) * 4;
      raster.data[p] = r; raster.data[p + 1] = g; raster.data[p + 2] = b; raster.data[p + 3] = 255;
    }
  }
  return raster;
}

export const audioSpectrogram: Engine = {
  id: 'audio-spectrogram',
  outputsFiles: true,
  params: {
    input: inputParam,
    width: { type: 'number', default: 1024, description: 'Image width in pixels, the time axis (64 to 4000).' },
    height: { type: 'number', default: 512, description: 'Image height in pixels, the frequency axis from 0 Hz at the bottom to half the sample rate at the top (32 to 2000).' },
    scale: { type: 'enum', values: ['log', 'sqrt', 'lin'], default: 'log', description: 'How loudness maps to brightness: log (dB, shows quiet detail), sqrt or lin.', valueLabels: { log: 'Logarithmic (dB)', sqrt: 'Square root', lin: 'Linear' } },
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const width = Math.round(checkNumber(args.width, 64, 4000, 'width'));
    const height = Math.round(checkNumber(args.height, 32, 2000, 'height'));
    const pcm = await decode(platform, src.file, src.info, { channels: 1 });
    const samples = mono(pcm);
    // Drawn here, not by FFmpeg's showspectrumpic: the ffmpeg.wasm 5.1 build the website uses smears every
    // column with noise, so the same file gave a clean line in the CLI and a red-and-magenta field online.
    const bytes = encodePng(spectrogram(samples, width, height, args.scale as SpectrumScale));
    const file: FileData = { name: `${stem(src.file.name)}-spectrogram.png`, type: 'image/png', bytes };
    const found = dominantFrequency(samples, pcm.rate);
    const lines = [`Spectrogram of ${num(round3(src.duration))} s, 0 to ${src.rate / 2} Hz from bottom to top (Hann-windowed FFTs; ${args.scale === 'log' ? 'brightness in dB over a 120 dB range' : `${args.scale} brightness`}).`];
    const data: Record<string, unknown> = { width, height, duration: round3(src.duration), maxHz: src.rate / 2 };
    if (found) {
      const hz = Math.round(found.dominantHz * 10) / 10;
      const { note, cents } = noteOf(found.dominantHz);
      lines.push(`Dominant frequency: ${num(hz)} Hz (${note}${cents === 0 ? '' : ` ${cents > 0 ? '+' : ''}${cents} cents`}), from FFTs with ${num(Math.round(found.resolution * 100) / 100)} Hz bins.`);
      Object.assign(data, { dominantHz: hz, note, cents });
    } else if (peak(pcm) === 0) {
      lines.push('The audio is silent, so there is no dominant frequency.');
    } else if (frames(pcm) < 256) {
      lines.push(`Too short to find a dominant frequency (${frames(pcm)} samples; at least 256 are needed).`);
    } else {
      lines.push('No dominant frequency above 20 Hz.');
    }
    return result(file, `${width} x ${height} PNG`, lines, data);
  },
};
