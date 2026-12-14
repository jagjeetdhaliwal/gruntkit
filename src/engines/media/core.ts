// Shared plumbing for the audio and video tools. Every engine builds an ffmpeg
// argument list from checked parameters; the platform's `media` capability runs
// it (the system ffmpeg in Node, ffmpeg.wasm in browsers). No caller text ever
// reaches ffmpeg: file names are chosen here, and filter options are numbers
// formatted here or fixed strings picked from an enum.
import { need, type Media, type MediaFile, type Platform } from '../../platform.ts';
import { ToolError, type FileData, type Param } from '../../registry.ts';

/** Largest input file, and largest total input for one call (MB here is 1,000,000 bytes, as everywhere in the media tools). */
export const MAX_INPUT_BYTES = 256_000_000;
const MAX_JOB_BYTES = 512_000_000;
/** Largest decoded audio the JavaScript analysis holds at once, in samples across all channels (256 MB as 32-bit floats). */
export const MAX_PCM_SAMPLES = 64 * 1024 * 1024;

/** Put before every command: quiet, never ask, overwrite (the directory is fresh anyway). */
export const COMMON = ['-hide_banner', '-nostdin', '-y', '-v', 'error'];

/**
 * Demuxers ffmpeg may use to read a file. Playlists and indirections (HLS, DASH, concat, SDP, tee) are left
 * out so an input cannot make ffmpeg open other files or the network; only the file protocol is allowed.
 */
const DEMUXERS = [
  'mov', 'matroska', 'avi', 'flv', 'mpegts', 'mpeg', 'asf', 'ogg', 'wav', 'w64', 'aiff', 'caf', 'mp3', 'aac', 'flac', 'ac3', 'eac3',
  'amr', 'au', 'wv', 'ape', 'tta', 'ivf', 'h264', 'hevc', 'm4v', 'dv', 'mxf', 'gif', 'apng', 'image2', 'png_pipe', 'jpeg_pipe',
  'webp_pipe', 'bmp_pipe', 'f32le',
].join(',');
const SAFE_INPUT = ['-protocol_whitelist', 'file', '-format_whitelist', DEMUXERS];

/** Input arguments for a file in the job directory, with the safety options before it. */
export const input = (name: string, before: string[] = []): string[] => [...SAFE_INPUT, ...before, '-i', name];

/** Probe arguments, the same on every platform. The runner adds the file name (and `-o` where it needs one). */
export const probeArgs = (countFrames = false): string[] => [
  '-hide_banner', '-v', 'error', ...SAFE_INPUT, '-print_format', 'json', '-show_format', '-show_streams', ...(countFrames ? ['-count_frames'] : []),
];

/** Output options that keep nothing from the input but the streams, and no encoder tags. */
export const CLEAN = ['-map_metadata', '-1', '-map_chapters', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact'];

/**
 * Opus encoder arguments, for every tool that writes Opus (Ogg, WebM). Complexity 4, not libopus's default 10:
 * at 5 and above the ffmpeg.wasm 5.1 build the website uses crashes on stereo at 44.1 or 48 kHz (mono and
 * 16 kHz stereo were fine). 4 works on every input tried, on both platforms, at a slight cost in quality.
 */
export const opus = (kbps: number): string[] => ['-c:a', 'libopus', '-b:a', `${kbps}k`, '-compression_level', '4'];

export const mediaOf = (platform: Platform): Media => need(platform, 'media');

/**
 * The error a runner gives when ffmpeg or ffprobe fails: FFmpeg's last lines, made readable. The
 * "[mp3 @ 0x55d0c8]" context and memory addresses go, and job file names (in0.mp3) become "input 1",
 * since the caller never saw them. probe() puts the caller's file name in front.
 */
export function ffmpegFailure(program: 'ffmpeg' | 'ffprobe', log: string[]): ToolError {
  const lines = log.flatMap((line) => line.split('\n')).map((line) => line
    .replace(/\[[^\]@]*@ 0x[0-9a-f]+\]\s*/gi, '')
    .replace(/\b0x[0-9a-f]{4,}\b/gi, '')
    .replace(/\bin(\d+)\.[a-z0-9]{1,8}\b/gi, (_, n: string) => `input ${Number(n) + 1}`)
    .trim()).filter(Boolean);
  const detail = [...new Set(lines)].slice(-3).join('; ');
  return new ToolError(`${program === 'ffprobe' ? 'FFmpeg could not read this file' : 'FFmpeg could not process this file'}${detail ? ` (FFmpeg said: ${detail})` : ''}`);
}

/** A number as ffmpeg reads it: plain decimal, at most six places, never exponent notation. */
export function num(value: number): string {
  if (!Number.isFinite(value)) throw new ToolError('A time or size works out too large (or not a number); check that the inputs are in a sensible range');
  const text = value.toFixed(6).replace(/\.?0+$/, '');
  return text === '-0' ? '0' : text;
}

/** The input's base name, for naming outputs: no folders, no extension, only safe characters. */
export function stem(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const bare = base.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base;
  return bare.replace(/[^\p{L}\p{N}._ -]+/gu, '_').replace(/^[.\s]+/, '').slice(0, 80) || 'media';
}

/** The name an input gets inside the job directory: `in0.mp4`. Only the extension comes from the caller, and only letters and digits. */
export function jobName(file: FileData, index = 0): string {
  const ext = /\.([a-z0-9]{1,8})$/i.exec(file.name)?.[1]?.toLowerCase();
  return `in${index}.${ext ?? 'bin'}`;
}

export function checkInputs(files: FileData[]): void {
  let total = 0;
  for (const file of files) {
    if (file.bytes.length === 0) throw new ToolError(`${file.name} is empty`);
    if (file.bytes.length > MAX_INPUT_BYTES) throw new ToolError(`${file.name} is ${mb(file.bytes.length)}; the limit is ${mb(MAX_INPUT_BYTES)} per file`);
    total += file.bytes.length;
  }
  if (total > MAX_JOB_BYTES) throw new ToolError(`The files add up to ${mb(total)}; the limit is ${mb(MAX_JOB_BYTES)} per call`);
}

const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

/** A file size in decimal units (1 kB = 1000 bytes, 1 MB = 1,000,000), the units of the size targets and of download sizes. */
export const size = (bytes: number) => (bytes < 1000 ? `${bytes} B` : bytes < 1e6 ? `${(bytes / 1000).toFixed(1)} kB` : `${(bytes / 1e6).toFixed(2)} MB`);

/** Run ffmpeg commands over some inputs and return the files they made. */
export async function ffmpeg(platform: Platform, inputs: MediaFile[], commands: string[][]): Promise<MediaFile[]> {
  return mediaOf(platform).run({ inputs, commands: commands.map((args) => [...COMMON, ...args]) });
}

/** The one output file a single-output job made. */
export function only(files: MediaFile[], name: string): Uint8Array {
  const file = files.find((f) => f.name === name);
  if (!file || file.bytes.length === 0) throw new ToolError('ffmpeg produced no output for this input');
  return file.bytes;
}

// Time codes

/** Seconds from "90", "90.5", "1:30", "1:30.5" or "0:01:30.5". */
export function parseTime(value: unknown, what: string): number {
  const text = String(value).trim();
  const match = /^(?:(?:(\d+):)?(\d{1,2}):)?(\d+(?:\.\d+)?)$/.exec(text);
  if (!match) throw new ToolError(`${what} must be seconds (e.g. 12.5) or a time code like 1:02.5 or 0:01:02.5, not "${text}"`);
  const [, h, m, s] = match;
  if ((h !== undefined || m !== undefined) && Number(s) >= 60) throw new ToolError(`${what}: seconds must be under 60 in a time code ("${text}")`);
  if (h !== undefined && Number(m) >= 60) throw new ToolError(`${what}: minutes must be under 60 in a time code ("${text}")`);
  return Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s);
}

/** "1:02.500" style, for messages. */
export function clock(seconds: number): string {
  if (!Number.isFinite(seconds)) throw new ToolError('A time works out too large (or not a number); check that the inputs are in a sensible range');
  const ms = Math.round(seconds * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = (ms % 60_000) / 1000;
  const sec = s.toFixed(3).padStart(6, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

export interface Range {
  start: number;
  end: number;
}

/** A start/end pair checked against the media's duration. An empty end means the end of the file. */
export function range(startText: unknown, endText: unknown, duration: number): Range {
  const start = startText === undefined || startText === '' ? 0 : parseTime(startText, 'start');
  const end = endText === undefined || endText === '' ? duration : parseTime(endText, 'end');
  if (start >= duration) throw new ToolError(`start (${clock(start)}) is not before the end of the file (${clock(duration)})`);
  if (end <= start) throw new ToolError(`end (${clock(end)}) must be after start (${clock(start)})`);
  return { start, end: Math.min(end, duration) };
}

export function checkNumber(value: number, min: number, max: number, what: string): number {
  if (!(value >= min && value <= max)) throw new ToolError(`${what} must be between ${min} and ${max}, not ${value}`);
  return value;
}

// Common parameters

export const MEDIA_PARAM = (description: string, accept: readonly string[]): Param => ({ type: 'file', required: true, description, accept });
export const AUDIO_ACCEPT = ['audio/*', 'video/*', '.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.oga', '.aiff', '.aif', '.caf', '.wma', '.amr', '.mp4', '.mov', '.webm', '.mkv'] as const;
export const VIDEO_ACCEPT = ['video/*', '.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi', '.flv', '.wmv', '.mpg', '.mpeg', '.ts', '.mts', '.m2ts', '.3gp', '.gif'] as const;

/** atempo accepts 0.5 to 2 per stage in every ffmpeg version, so larger changes are chained. */
export function atempoChain(factor: number): string[] {
  const stages: string[] = [];
  let left = factor;
  while (left > 2) { stages.push('atempo=2'); left /= 2; }
  while (left < 0.5) { stages.push('atempo=0.5'); left /= 0.5; }
  if (Math.abs(left - 1) > 1e-9 || stages.length === 0) stages.push(`atempo=${num(left)}`);
  return stages;
}
