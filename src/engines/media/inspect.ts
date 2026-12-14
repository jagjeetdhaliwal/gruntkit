// Inspect an audio or video file: container, length, codecs, rates, size,
// rotation and tags, read by ffprobe.
import { ToolError, type Engine } from '../../registry.ts';
import { AUDIO_ACCEPT, checkInputs, clock, MEDIA_PARAM, num, VIDEO_ACCEPT } from './core.ts';
import { probe, type MediaInfo } from './info.ts';

const kbps = (bits: number | null) => (bits ? `${num(Math.round(bits / 100) / 10)} kbit/s` : null);
const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} kB` : `${(bytes / 1024 / 1024).toFixed(2)} MB`);

/**
 * The container as people call it. FFmpeg reads MP4, MOV, M4A and 3GP with one demuxer and names it
 * "QuickTime / MOV", so the file's major brand says which it is; Matroska and WebM share one too.
 */
export function containerLabel(name: string, info: MediaInfo): string {
  if (info.container.startsWith('mov,')) {
    const brand = (info.tags.major_brand ?? '').trim().toLowerCase();
    if (brand === 'qt') return 'QuickTime MOV';
    if (brand.startsWith('m4a') || brand.startsWith('m4b')) return 'M4A (MPEG-4 audio)';
    if (brand.startsWith('m4v')) return 'M4V (MPEG-4 video)';
    if (brand.startsWith('3g2')) return '3G2';
    if (brand.startsWith('3g')) return '3GP';
    if (brand) return 'MP4';
  }
  if (info.container.startsWith('matroska')) return /\.webm$/i.test(name) ? 'WebM' : /\.mk[av]$/i.test(name) ? 'Matroska' : info.containerName;
  return info.containerName;
}

/** A codec profile as words: ffprobe gives some (VP8, VP9) only as a bare number. */
const profileOf = (profile: string | null) => (profile === null ? '' : /^\d+$/.test(profile) ? ` (profile ${profile})` : ` (${profile})`);

export function describeMedia(name: string, info: MediaInfo): string {
  const lines = [[`${name}: ${containerLabel(name, info)}`, info.duration !== null ? `${num(info.duration)} s (${clock(info.duration)})` : null, kbps(info.bitRate), size(info.size)].filter(Boolean).join(', ')];
  const v = info.video;
  if (v) {
    const turn = v.rotation ? `, shown turned ${v.rotation} degrees clockwise as ${v.displayWidth} x ${v.displayHeight}` : '';
    lines.push(`Video: ${[`${v.codec}${profileOf(v.profile)}`, `${v.width} x ${v.height}${turn}`, v.frameRate ? `${num(v.frameRate)} fps` : null, v.pixelFormat, kbps(v.bitRate), v.frames !== null ? `${v.frames} frames` : null].filter(Boolean).join(', ')}`);
  }
  const a = info.audio;
  if (a) {
    const layout = a.channels === 1 ? 'mono' : a.channels === 2 ? 'stereo' : (a.channelLayout ?? 'multichannel');
    lines.push(`Audio: ${[a.codec, `${a.sampleRate} Hz`, `${a.channels} channel${a.channels === 1 ? '' : 's'} (${layout})`, a.sampleFormat, kbps(a.bitRate)].filter(Boolean).join(', ')}`);
  }
  // List every stream when there is more than the one video and one audio shown above.
  if (info.streams.length > (v ? 1 : 0) + (a ? 1 : 0)) lines.push(`Streams: ${info.streams.map((s) => `#${s.index} ${s.type} ${s.codec}`).join(', ')}`);
  const tags = Object.entries(info.tags);
  if (tags.length) lines.push(`Tags: ${tags.map(([key, value]) => `${key}=${value}`).join('; ')}`);
  return lines.join('\n');
}

export const mediaInspect: Engine = {
  id: 'media-inspect',
  params: {
    input: MEDIA_PARAM('Audio or video file.', [...new Set([...AUDIO_ACCEPT, ...VIDEO_ACCEPT])]),
    expect: { type: 'enum', values: ['any', 'audio', 'video'], default: 'any', description: 'Fail unless the file has this kind of stream.' },
    countFrames: { type: 'boolean', default: false, description: 'Decode the video to count its frames exactly (slower) instead of trusting the container.' },
  },
  async run(args, platform) {
    checkInputs([args.input]);
    const info = await probe(platform, args.input, args.countFrames);
    if (args.expect === 'audio' && !info.audio) throw new ToolError(`${args.input.name} has no audio stream`);
    if (args.expect === 'video' && !info.video) throw new ToolError(`${args.input.name} has no video stream`);
    return { text: describeMedia(args.input.name, info), data: { name: args.input.name, ...info } };
  },
};
