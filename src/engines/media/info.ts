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
  streams: { index: number; type: string; codec: string; language: string | null; title: string | null }[];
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
      return { index: int(s.index) ?? 0, type: String(s.codec_type ?? 'unknown'), codec: String(s.codec_name ?? 'unknown'), language: str(own.language), title: str(own.title) };
    }),
  };
}

export async function probe(platform: Platform, file: FileData, countFrames = false): Promise<MediaInfo> {
  // The probe sees the file under a name chosen here, never the caller's.
  const raw = await mediaOf(platform).probe({ name: jobName(file), bytes: file.bytes }, { countFrames });
  const info = normalise(raw, file.bytes.length);
  if (info.streams.length === 0) throw new ToolError(`${file.name} has no audio or video that ffmpeg can read`);
  return info;
}

export function needAudio(info: MediaInfo, name: string): { audio: AudioInfo; duration: number } {
  if (!info.audio) throw new ToolError(`${name} has no audio stream`);
  if (!info.duration) throw new ToolError(`${name}: the length of the audio could not be read`);
  return { audio: info.audio, duration: info.duration };
}

export function needVideo(info: MediaInfo, name: string): { video: VideoInfo; duration: number } {
  if (!info.video) throw new ToolError(`${name} has no video stream`);
  if (!info.duration) throw new ToolError(`${name}: the length of the video could not be read`);
  return { video: info.video, duration: info.duration };
}
