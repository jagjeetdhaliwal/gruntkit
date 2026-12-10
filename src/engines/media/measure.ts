// Checks for worked examples: an output file is probed and, for audio, decoded
// and measured, so an example states what the result is rather than trusting the
// tool's own report.
import type { Platform } from '../../platform.ts';
import type { FileData } from '../../registry.ts';
import { probe } from './info.ts';
import { db, decode, dominantFrequency, loudness, mono, peak } from './pcm.ts';

export interface MediaExpect {
  /** Duration in seconds, within [min, max]. */
  duration?: [number, number];
  /** A part of ffmpeg's demuxer name, e.g. "mp4", "webm", "wav", "gif". */
  container?: string;
  videoCodec?: string;
  audioCodec?: string;
  /** Picture size as shown. */
  width?: number;
  height?: number;
  /** Video frames, counted by decoding. */
  frames?: number;
  sampleRate?: number;
  channels?: number;
  /** Whether there is a stream of this kind at all. */
  audio?: boolean;
  video?: boolean;
}

export interface AudioExpect {
  /** Largest sample over all channels, in dBFS, within [min, max]. */
  peakDb?: [number, number];
  /** Integrated loudness by BS.1770, in LUFS. */
  loudness?: [number, number];
  /** Strongest frequency of one channel (or of the mix when channel is left out). */
  dominantHz?: { hz: number; tolerance: number; channel?: number }[];
  /** Value of the first and last sample of the first channel, -1..1. */
  first?: [number, number];
  last?: [number, number];
}

const within = (value: number, [min, max]: [number, number]) => value >= min && value <= max;
const show = (value: number) => String(Math.round(value * 10000) / 10000);

export async function checkMedia(file: FileData, media: MediaExpect | undefined, audio: AudioExpect | undefined, platform: Platform): Promise<string | undefined> {
  const info = await probe(platform, file, media?.frames !== undefined);
  if (media) {
    const v = info.video, a = info.audio;
    if (media.audio !== undefined && Boolean(a) !== media.audio) return a ? 'has an audio stream' : 'has no audio stream';
    if (media.video !== undefined && Boolean(v) !== media.video) return v ? 'has a video stream' : 'has no video stream';
    if (media.duration && !(info.duration !== null && within(info.duration, media.duration))) return `duration ${info.duration} s, expected ${media.duration[0]}-${media.duration[1]}`;
    if (media.container && !info.container.split(',').includes(media.container)) return `container ${info.container}, expected ${media.container}`;
    if (media.videoCodec && v?.codec !== media.videoCodec) return `video codec ${v?.codec}, expected ${media.videoCodec}`;
    if (media.audioCodec && a?.codec !== media.audioCodec) return `audio codec ${a?.codec}, expected ${media.audioCodec}`;
    if (media.width !== undefined && v?.displayWidth !== media.width) return `width ${v?.displayWidth}, expected ${media.width}`;
    if (media.height !== undefined && v?.displayHeight !== media.height) return `height ${v?.displayHeight}, expected ${media.height}`;
    if (media.frames !== undefined && v?.frames !== media.frames) return `${v?.frames} frames, expected ${media.frames}`;
    if (media.sampleRate !== undefined && a?.sampleRate !== media.sampleRate) return `sample rate ${a?.sampleRate}, expected ${media.sampleRate}`;
    if (media.channels !== undefined && a?.channels !== media.channels) return `${a?.channels} channels, expected ${media.channels}`;
  }
  if (audio) {
    const pcm = await decode(platform, file, info, audio.loudness ? { rate: 48000 } : {});
    if (audio.peakDb) { const p = db(peak(pcm)); if (!within(p, audio.peakDb)) return `peak ${show(p)} dBFS, expected ${audio.peakDb[0]} to ${audio.peakDb[1]}`; }
    if (audio.loudness) { const l = loudness(pcm); if (!within(l, audio.loudness)) return `loudness ${show(l)} LUFS, expected ${audio.loudness[0]} to ${audio.loudness[1]}`; }
    for (const want of audio.dominantHz ?? []) {
      const samples = want.channel === undefined ? mono(pcm) : pcm.channels[want.channel];
      if (!samples) return `no channel ${want.channel}`;
      const found = dominantFrequency(samples, pcm.rate)?.dominantHz ?? NaN;
      if (!(Math.abs(found - want.hz) <= want.tolerance)) return `dominant frequency${want.channel === undefined ? '' : ` of channel ${want.channel}`} ${show(found)} Hz, expected ${want.hz} +/- ${want.tolerance}`;
    }
    const channel = pcm.channels[0]!;
    if (audio.first && !within(channel[0] ?? NaN, audio.first)) return `first sample ${show(channel[0] ?? NaN)}, expected ${audio.first[0]} to ${audio.first[1]}`;
    if (audio.last && !within(channel[channel.length - 1] ?? NaN, audio.last)) return `last sample ${show(channel[channel.length - 1] ?? NaN)}, expected ${audio.last[0]} to ${audio.last[1]}`;
  }
  return undefined;
}
