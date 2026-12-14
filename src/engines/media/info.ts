// What a media file holds, read with ffprobe on every platform (the system
// ffprobe in Node, the one built into ffmpeg.wasm in browsers) and reduced to
// the same fields either way.
import type { Platform } from '../../platform.ts';
import { ToolError, type FileData } from '../../registry.ts';
import { jobName, mediaOf } from './core.ts';

export interface VideoInfo {
  codec: string;
  profile: string | null;
  /** Stored size. */
  width: number;
  height: number;
  /** Clockwise turn a player applies to show it upright: 0, 90, 180 or 270. */
  rotation: number;
  /** Size as shown, after the rotation. */
  displayWidth: number;
  displayHeight: number;
  /** Frames per second, from the stream's average rate (or its base rate when there is no average). */
  frameRate: number | null;
  pixelFormat: string | null;
  bitRate: number | null;
  /** From the container, or counted when asked. */
  frames: number | null;
}

export interface AudioInfo {
  codec: string;
  sampleRate: number;
  channels: number;
  channelLayout: string | null;
  sampleFormat: string | null;
  bitRate: number | null;
}

export interface MediaInfo {
  /** ffmpeg's demuxer name, e.g. "mov,mp4,m4a,3gp,3g2,mj2" or "wav". */
  container: string;
  containerName: string;
  /** Seconds, or null when the file does not say (a still image). */
  duration: number | null;
  bitRate: number | null;
  size: number;
  /** Container tags (title, artist, ...), as stored. */
  tags: Record<string, string>;
  video: VideoInfo | null;
  audio: AudioInfo | null;
  /** Every stream, with its language and title tags where it has them (subtitle tracks are told apart by these). */
  streams: { index: number; type: string; codec: string; language: string | null; title: string | null; cover?: true }[];
}

type Json = Record<string, unknown>;

const int = (value: unknown): number | null => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
};

const float = (value: unknown): number | null => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** "30000/1001" as a number, rounded to 3 places; "0/0" is null. */
function rate(value: unknown): number | null {
  const match = typeof value === 'string' ? /^(\d+)\/(\d+)$/.exec(value) : null;
  if (!match || Number(match[2]) === 0 || Number(match[1]) === 0) return null;
  return Math.round((Number(match[1]) / Number(match[2])) * 1000) / 1000;
}

const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' && value !== 'unknown' ? value : null);

/** Clockwise degrees from a display matrix (ffprobe gives counter-clockwise) or an old "rotate" tag. */
function rotationOf(stream: Json): number {
  const side = Array.isArray(stream.side_data_list) ? (stream.side_data_list as Json[]) : [];
  const matrix = side.find((item) => typeof item.rotation === 'number' || typeof item.rotation === 'string');
  let degrees = matrix ? -(float(matrix.rotation) ?? 0) : 0;
  const tag = float((stream.tags as Json | undefined)?.rotate);
  if (!matrix && tag !== null) degrees = tag;
  const turned = ((Math.round(degrees / 90) * 90) % 360 + 360) % 360;
  return turned;
}

export function normalise(raw: unknown, size: number): MediaInfo {
  const json = (raw ?? {}) as Json;
  const format = (json.format ?? {}) as Json;
  const streams = (Array.isArray(json.streams) ? json.streams : []) as Json[];
  const tags: Record<string, string> = {};
  for (const [key, value] of Object.entries((format.tags ?? {}) as Json)) if (typeof value === 'string') tags[key] = value;

  // The first video stream that is not cover art, and the first audio stream.
  const v = streams.find((s) => s.codec_type === 'video' && (s.disposition as Json | undefined)?.attached_pic !== 1);
  const a = streams.find((s) => s.codec_type === 'audio');
  let video: VideoInfo | null = null;
  if (v) {
    const width = int(v.width) ?? 0;
    const height = int(v.height) ?? 0;
    const rotation = rotationOf(v);
    const sideways = rotation === 90 || rotation === 270;
    video = {
      codec: String(v.codec_name ?? 'unknown'),
      profile: str(v.profile),
      width,
      height,
      rotation,
      displayWidth: sideways ? height : width,
      displayHeight: sideways ? width : height,
      frameRate: rate(v.avg_frame_rate) ?? rate(v.r_frame_rate),
      pixelFormat: str(v.pix_fmt),
      bitRate: int(v.bit_rate),
      frames: int(v.nb_read_frames) ?? int(v.nb_frames),
    };
  }
  const audio: AudioInfo | null = a
    ? {
      codec: String(a.codec_name ?? 'unknown'),
      sampleRate: int(a.sample_rate) ?? 0,
      channels: int(a.channels) ?? 0,
      channelLayout: str(a.channel_layout),
      sampleFormat: str(a.sample_fmt),
      bitRate: int(a.bit_rate),
    }
    : null;

  // Duration: the container's, else the longest stream's. Rounded to the microsecond ffprobe prints.
  const durations = [float(format.duration), ...streams.map((s) => float(s.duration))].filter((d): d is number => d !== null && d > 0);
  const duration = durations.length ? Math.round((float(format.duration) ?? Math.max(...durations)) * 1e6) / 1e6 : null;
  return {
    container: String(format.format_name ?? 'unknown'),
    containerName: String(format.format_long_name ?? format.format_name ?? 'unknown'),
    duration,
    bitRate: int(format.bit_rate),
    size,
    tags,
    video,
    audio,
    streams: streams.map((s) => {
      const own = (s.tags ?? {}) as Json;
      const cover = s.codec_type === 'video' && (s.disposition as Json | undefined)?.attached_pic === 1;
      return { index: int(s.index) ?? 0, type: String(s.codec_type ?? 'unknown'), codec: String(s.codec_name ?? 'unknown'), language: str(own.language), title: str(own.title), ...(cover ? { cover: true as const } : {}) };
    }),
  };
}

const MP3_RATES = [[11025, 12000, 8000], [0, 0, 0], [22050, 24000, 16000], [44100, 48000, 32000]];

/**
 * The exact length of an MP3 from its LAME header, in seconds: the frame count in the Xing/Info frame times
 * the samples per frame, less the encoder delay and padding LAME recorded. Null when there is no such header.
 * FFmpeg versions differ here (the website's 5.1 build counts the padding, newer ones subtract part of it),
 * so reading it here gives one answer on every platform.
 */
export function mp3Length(bytes: Uint8Array): number | null {
  let at = 0;
  // Skip an ID3v2 tag: a 10-byte header with a syncsafe size, and a 10-byte footer when flagged.
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33 && bytes.length > 10) {
    at = 10 + ((bytes[6]! & 0x7f) << 21 | (bytes[7]! & 0x7f) << 14 | (bytes[8]! & 0x7f) << 7 | (bytes[9]! & 0x7f)) + (bytes[5]! & 0x10 ? 10 : 0);
  }
  if (at + 4 > bytes.length || bytes[at] !== 0xff || (bytes[at + 1]! & 0xe0) !== 0xe0) return null;
  const version = (bytes[at + 1]! >> 3) & 3; // 3 MPEG-1, 2 MPEG-2, 0 MPEG-2.5
  const layer = (bytes[at + 1]! >> 1) & 3; // 1 is layer III
  const rate = MP3_RATES[version]?.[(bytes[at + 2]! >> 2) & 3] ?? 0;
  if (version === 1 || layer !== 1 || !rate) return null;
  const mono = (bytes[at + 3]! >> 6) === 3;
  const xing = at + 4 + (version === 3 ? (mono ? 17 : 32) : (mono ? 9 : 17));
  const tag = String.fromCharCode(...bytes.subarray(xing, xing + 4));
  if (tag !== 'Xing' && tag !== 'Info') return null;
  const flags = bytes[xing + 7]!;
  // Frames, bytes, table of contents and quality are each present when flagged; the LAME tag follows them.
  if (!(flags & 1)) return null;
  const frames = ((bytes[xing + 8]! << 24) | (bytes[xing + 9]! << 16) | (bytes[xing + 10]! << 8) | bytes[xing + 11]!) >>> 0;
  const lame = xing + 8 + 4 + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
  if (lame + 24 > bytes.length || frames === 0) return null;
  const encoder = String.fromCharCode(...bytes.subarray(lame, lame + 4));
  if (encoder !== 'LAME' && encoder !== 'Lavc' && encoder !== 'Lavf') return null;
  const delay = (bytes[lame + 21]! << 4) | (bytes[lame + 22]! >> 4);
  const padding = ((bytes[lame + 22]! & 0x0f) << 8) | bytes[lame + 23]!;
  const samples = frames * (version === 3 ? 1152 : 576) - delay - padding;
  return samples > 0 ? samples / rate : null;
}

export async function probe(platform: Platform, file: FileData, countFrames = false): Promise<MediaInfo> {
  // The probe sees the file under a name chosen here, never the caller's.
  let raw: unknown;
  try {
    raw = await mediaOf(platform).probe({ name: jobName(file), bytes: file.bytes }, { countFrames });
  } catch (error) {
    // The runner's message knows only the job name; say which file, and what that usually means.
    const detail = error instanceof ToolError ? /^FFmpeg could not read this file(?: \((.*)\))?$/s.exec(error.message) : null;
    if (!detail) throw error;
    throw new ToolError(`${file.name} could not be read as audio or video: it may be damaged, cut short, or a different kind of file${detail[1] ? `. Details: ${detail[1].replace(/^FFmpeg said: /, '').replace(/\binput 1: /g, '').replace(/\.;/g, ';')}` : ''}`);
  }
  const info = normalise(raw, file.bytes.length);
  if (info.streams.length === 0) throw new ToolError(`${file.name} has no audio or video that ffmpeg can read`);
  const exact = info.container === 'mp3' ? mp3Length(file.bytes) : null;
  if (exact !== null) {
    info.duration = Math.round(exact * 1e6) / 1e6;
    info.bitRate = Math.round((file.bytes.length * 8) / exact);
  }
  return info;
}

export function needAudio(info: MediaInfo, name: string): { audio: AudioInfo; duration: number } {
  if (!info.audio) throw new ToolError(`${name} has no audio stream`);
  if (!info.duration) throw new ToolError(`${name}: the length of the audio could not be read`);
  return { audio: info.audio, duration: info.duration };
}

const STILL_CODECS = new Set(['png', 'mjpeg', 'jpegls', 'webp', 'bmp', 'tiff', 'jpeg2000', 'qoi', 'pam', 'ppm', 'pgm']);

export function needVideo(info: MediaInfo, name: string): { video: VideoInfo; duration: number } {
  if (!info.video) throw new ToolError(`${name} has no video stream`);
  // A still picture reads as one video frame with no length, or (JPEG, PNG through the image readers) one 0.04 s frame.
  const still = STILL_CODECS.has(info.video.codec) && (!info.duration || /^image2$|_pipe$/.test(info.container));
  if (still) throw new ToolError(`${name} is a picture, not a video: choose a video file, such as an MP4`);
  if (!info.duration) throw new ToolError(`${name}: the length of the video could not be read`);
  return { video: info.video, duration: info.duration };
}
