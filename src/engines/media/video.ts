// Video tools. Each builds one ffmpeg command from checked numbers. Sizes are
// worked out here from the probed display size (players' rotation applied, as
// ffmpeg applies it when it decodes), so the reported size is the real one.
import type { MediaFile, Platform } from '../../platform.ts';
import { ToolError, type Args, type Engine, type FileData, type TablePlan, type ToolResult } from '../../registry.ts';
import {
  atempoChain, checkInputs, checkNumber, CLEAN, clock, ffmpeg, input, jobName, MEDIA_PARAM, num, only, opus, parseTime, range, size, stem, VIDEO_ACCEPT,
} from './core.ts';
import { needVideo, probe, type MediaInfo, type VideoInfo } from './info.ts';
import { listed as listedWith, videoCodecTable } from './codec-table.ts';

export const inputParam = MEDIA_PARAM('Video file (MP4, MOV, WebM, MKV, AVI, animated GIF and what else FFmpeg reads).', VIDEO_ACCEPT);

const VIDEO_FORMATS = ['mp4', 'webm'] as const;
/** MOV is written only by the converter: the same H.264 and AAC as MP4, in a QuickTime file. */
export type VideoFormat = (typeof VIDEO_FORMATS)[number] | 'mov';
export const MIME: Record<VideoFormat, string> = { mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };

const formatParam = { type: 'enum', values: VIDEO_FORMATS, default: 'mp4', description: 'Output: mp4 (H.264 video, AAC audio) or webm (VP8 video, Opus audio).' } as const;
const crfParam = { type: 'number', description: 'Quality as a constant rate factor: lower is better and bigger. H.264 0-51 (default 23), VP8 4-63 (default 10).' } as const;

/** The page's codec table (codec-table.ts): each format it offers, as encoder() writes it with the page's options or the defaults. */
const codecTable = (fixed: Record<string, any>, offered: readonly VideoFormat[], note: (formats: VideoFormat[]) => string, crf?: number, audioKbps?: number) => {
  const formats = fixed.format ? [fixed.format as VideoFormat] : [...offered];
  return videoCodecTable(formats, (format) => encoder(format as VideoFormat, fixed.crf ?? crf, fixed.audioKbps ?? audioKbps), note(formats));
};

export interface Loaded { file: FileData; info: MediaInfo; video: VideoInfo; name: string; duration: number }

export async function load(platform: Platform, file: FileData): Promise<Loaded> {
  checkInputs([file]);
  const info = await probe(platform, file);
  const { video, duration } = needVideo(info, file.name);
  return { file, info, video, name: jobName(file), duration };
}

export const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);
export const round3 = (value: number) => Math.round(value * 1000) / 1000;

export function encoder(format: VideoFormat, crf: number | undefined, audioKbps = 128): string[] {
  if (format === 'mp4' || format === 'mov') {
    const q = crf === undefined ? 23 : checkNumber(crf, 0, 51, 'crf');
    return ['-c:v', 'libx264', '-preset', 'medium', '-crf', num(Math.round(q)), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', `${audioKbps}k`, '-movflags', '+faststart'];
  }
  // VP8 rather than VP9: libvpx's VP9 encoder crashes intermittently in the ffmpeg.wasm build the website uses.
  const q = crf === undefined ? 10 : checkNumber(crf, 4, 63, 'crf');
  return ['-c:v', 'libvpx', '-crf', num(Math.round(q)), '-b:v', '0', '-deadline', 'good', '-cpu-used', '4', '-pix_fmt', 'yuv420p', ...opus(audioKbps)];
}

interface Plan {
  start?: number;
  end?: number;
  /** Video filters, applied after ffmpeg's own rotation. Sizes must come out even. */
  vf?: string[];
  af?: string[];
  mute?: boolean;
  format: VideoFormat;
  crf?: number;
  audioKbps?: number;
  /** Encoder options to use instead of the CRF ones (a target bit rate). */
  encode?: string[];
}

/** Re-encode the first video stream (and first audio stream, unless muted) through a plan. */
export async function render(platform: Platform, src: Loaded, plan: Plan): Promise<Uint8Array> {
  const seek = plan.start ? ['-ss', num(plan.start)] : [];
  const out = `out.${plan.format}`;
  const audio = Boolean(src.info.audio) && !plan.mute;
  const args = [
    ...input(src.name, seek),
    ...(plan.end !== undefined ? ['-t', num(plan.end - (plan.start ?? 0))] : []),
    '-map', '0:v:0', ...(audio ? ['-map', '0:a:0'] : ['-an']), '-sn', '-dn',
    ...(plan.vf?.length ? ['-vf', plan.vf.join(',')] : []),
    ...(audio && plan.af?.length ? ['-af', plan.af.join(',')] : []),
    ...(plan.encode ?? encoder(plan.format, plan.crf, plan.audioKbps)), ...CLEAN, out,
  ];
  const bytes = only(await ffmpeg(platform, [{ name: src.name, bytes: src.file.bytes }], [args]), out);
  // A start inside the last frame seeks past every frame, and ffmpeg writes the audio alone. Then the
  // clip is that last frame, held for the clip's length, with the audio from the start.
  if (plan.start && !(await hasVideo(platform, out, plan.format, bytes))) return renderHeld(platform, src, plan);
  return bytes;
}

/** Whether ffmpeg wrote a video stream (a file with no stream at all has none). */
export async function hasVideo(platform: Platform, name: string, format: VideoFormat, bytes: Uint8Array): Promise<boolean> {
  try {
    return Boolean((await probe(platform, { name, type: MIME[format], bytes })).video);
  } catch (error) {
    if (error instanceof ToolError) return false;
    throw error;
  }
}

/** A clip whose start is inside the last frame: that frame held still, with the sound from the start. */
async function renderHeld(platform: Platform, src: Loaded, plan: Plan): Promise<Uint8Array> {
  const start = plan.start ?? 0;
  const length = (plan.end ?? src.duration) - start;
  const still = await frameHeldAt(platform, src, start, ['-c:v', 'png'], 'held.png');
  if (!still) throw new ToolError(`No video frame could be read at ${clock(start)} from this video`);
  const rate = src.video.frameRate && src.video.frameRate > 0 && src.video.frameRate <= 240 ? src.video.frameRate : 25;
  const out = `out.${plan.format}`;
  const audio = Boolean(src.info.audio) && !plan.mute;
  const args = [
    ...input(still.name, ['-loop', '1', '-framerate', num(rate), '-t', num(length)]),
    ...(audio ? input(src.name, ['-ss', num(start), '-t', num(length)]) : []),
    '-map', '0:v:0', ...(audio ? ['-map', '1:a:0'] : ['-an']), '-sn', '-dn',
    ...(plan.vf?.length ? ['-vf', plan.vf.join(',')] : []),
    ...(audio && plan.af?.length ? ['-af', plan.af.join(',')] : []),
    ...(plan.encode ?? encoder(plan.format, plan.crf, plan.audioKbps)), ...CLEAN, out,
  ];
  const bytes = only(await ffmpeg(platform, [still, { name: src.name, bytes: src.file.bytes }], [args]), out);
  if (!(await hasVideo(platform, out, plan.format, bytes))) throw new ToolError(`No video could be written from ${clock(start)}: the video has no frame there`);
  return bytes;
}

/** The result's first line and data. data.mute says whether the output has sound when that is not the source's (true: none, false: some). */
export function done(src: Loaded, suffix: string, format: VideoFormat, bytes: Uint8Array, lines: string[], data: Record<string, unknown>): ToolResult {
  const file: FileData = { name: `${stem(src.file.name)}-${suffix}.${format}`, type: MIME[format], bytes };
  return { text: [`${file.name}: ${format === 'webm' ? 'WebM (VP8' : `${format.toUpperCase()} (H.264`}${data.mute === false || (src.info.audio && data.mute !== true) ? (format === 'webm' ? ', Opus)' : ', AAC)') : ', no audio)'}, ${size(bytes.length)}.`, ...lines].join('\n'), data: { name: file.name, format, ...data }, files: [file] };
}

/** Keep the size even (H.264 and VP8 in 4:2:0 need it): crop a pixel off an odd side. */
const evenCrop = (w: number, h: number) => (w % 2 || h % 2 ? [`crop=${w - (w % 2)}:${h - (h % 2)}:0:0`] : []);

export const dims = (w: number, h: number) => `${w} x ${h}`;

// Trim

export const videoTrim: Engine = {
  id: 'video-trim',
  outputsFiles: true,
  params: {
    input: inputParam,
    start: { type: 'string', default: '', description: 'Where the clip starts: seconds (12.5) or a time code (1:02.5). Empty means the beginning.' },
    end: { type: 'string', default: '', description: 'Where it stops, in the same form. Empty means the end.' },
    format: formatParam,
    crf: crfParam,
  },
  /** What each format is written with; render() encodes every clip. */
  tables: (fixed) => [codecTable(fixed, VIDEO_FORMATS, () => 'Every clip is re-encoded, so the cut falls on the exact frame asked for: no stream is copied as it is.')],
  async run(args, platform) {
    const src = await load(platform, args.input);
    const { start, end } = range(args.start, args.end, src.duration);
    const { displayWidth: w, displayHeight: h } = src.video;
    const bytes = await render(platform, src, { start, end, vf: evenCrop(w, h), format: args.format, crf: args.crf });
    return done(src, 'trimmed', args.format, bytes, [`Kept ${clock(start)} to ${clock(end)} (${num(round3(end - start))} s) of ${num(round3(src.duration))} s, re-encoded so the cut is frame-accurate.`],
      { start, end, duration: round3(end - start), width: w - (w % 2), height: h - (h % 2) });
  },
};

// Crop

const ASPECTS = ['1:1', '9:16', '4:5', '16:9', '4:3', '3:4', 'custom'] as const;

export const videoCrop: Engine = {
  id: 'video-crop',
  outputsFiles: true,
  params: {
    input: inputParam,
    aspect: { type: 'enum', values: ASPECTS, default: '1:1', description: 'Shape to crop to: the largest rectangle of this aspect ratio, or custom for an exact rectangle (see rect).' },
    position: { type: 'enum', values: ['center', 'start', 'end'], default: 'center', description: 'Where the crop sits along the side being cut: center, start (top or left) or end (bottom or right).' },
    rect: { type: 'string', default: '', description: 'An exact rectangle, "x,y,width,height" in pixels of the picture as shown (rotation applied); when given it is used whatever aspect says. Odd sizes are made even.' },
    format: formatParam,
    crf: crfParam,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const W = src.video.displayWidth, H = src.video.displayHeight;
    let x: number, y: number, w: number, h: number;
    // A filled rect is what was meant, even with aspect left at its default.
    const custom = args.aspect === 'custom' || String(args.rect).trim() !== '';
    if (custom) {
      const parts = String(args.rect).split(',').map((part) => part.trim());
      if (parts.length !== 4 || parts.some((part) => !/^\d+$/.test(part))) throw new ToolError('rect must be four whole numbers: "x,y,width,height"');
      [x, y, w, h] = parts.map(Number) as [number, number, number, number];
      w -= w % 2; h -= h % 2;
      if (w < 2 || h < 2) throw new ToolError('rect is too small: width and height must be at least 2');
      if (x + w > W || y + h > H) throw new ToolError(`rect ${x},${y},${w},${h} goes outside the ${dims(W, H)} picture`);
    } else {
      const [aw, ah] = String(args.aspect).split(':').map(Number) as [number, number];
      // The largest even-sized rectangle of this ratio that fits.
      if (W * ah > H * aw) { h = H - (H % 2); w = Math.min(W - (W % 2), even((h * aw) / ah)); }
      else { w = W - (W % 2); h = Math.min(H - (H % 2), even((w * ah) / aw)); }
      const place = (room: number) => (args.position === 'start' ? 0 : args.position === 'end' ? room : Math.floor(room / 2));
      x = place(W - w); y = place(H - h);
    }
    const bytes = await render(platform, src, { vf: [`crop=${w}:${h}:${x}:${y}`], format: args.format, crf: args.crf });
    return done(src, 'cropped', args.format, bytes, [
      `Cropped ${dims(W, H)} to ${dims(w, h)} at (${x}, ${y})${custom ? '' : `, aspect ${args.aspect}`}.`,
      ...(custom && args.aspect !== 'custom' ? [`Used the rectangle in rect; aspect (${args.aspect}) applies only when rect is empty.`] : []),
    ],
      { width: w, height: h, x, y });
  },
};

// Resize and compress

function fitInside(W: number, H: number, maxW: number, maxH: number): [number, number] {
  const scale = Math.min(maxW / W, maxH / H);
  return [even(W * scale), even(H * scale)];
}

export const videoResize: Engine = {
  id: 'video-resize',
  outputsFiles: true,
  params: {
    input: inputParam,
    width: { type: 'number', default: 0, description: 'Target width in pixels (0 = follow the height). Sizes are rounded to even numbers.' },
    height: { type: 'number', default: 0, description: 'Target height in pixels (0 = follow the width). With both, the video fits inside the box, keeping its shape.' },
    upscale: { type: 'boolean', default: false, description: 'Allow making the video larger than it is.' },
    format: formatParam,
    crf: crfParam,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const W = src.video.displayWidth, H = src.video.displayHeight;
    const tw = checkNumber(args.width, 0, 7680, 'width');
    const th = checkNumber(args.height, 0, 4320, 'height');
    if (!tw && !th) throw new ToolError('Give a width, a height or both');
    let [w, h] = fitInside(W, H, tw || Infinity, th || Infinity);
    let limited = false;
    if (!args.upscale && (w > W || h > H)) { [w, h] = [W - (W % 2), H - (H % 2)]; limited = true; }
    const bytes = await render(platform, src, { vf: [`scale=${w}:${h}:flags=lanczos`, 'setsar=1'], format: args.format, crf: args.crf });
    return done(src, `${w}x${h}`, args.format, bytes, [`Resized ${dims(W, H)} to ${dims(w, h)}${limited ? ' (not enlarged; set upscale to allow it)' : ''}.`], { width: w, height: h, limitedBySource: limited });
  },
};

export const videoCompress: Engine = {
  id: 'video-compress',
  outputsFiles: true,
  params: {
    input: inputParam,
    crf: { type: 'number', default: 28, description: 'Quality: higher is smaller and softer. H.264 0-51, VP8 4-63; 28 is a good default for H.264, around 30 for VP8.' },
    maxSide: { type: 'number', default: 1280, description: 'Shrink so the longer side is at most this many pixels (never enlarged); 0 keeps the size.' },
    audioKbps: { type: 'number', default: 96, description: 'Audio bit rate in kbit/s (32 to 320).' },
    format: formatParam,
  },
  /** What each format is written with at the tool's defaults; render() encodes every file. */
  tables(fixed) {
    return [codecTable(fixed, VIDEO_FORMATS, () => 'Every file is re-encoded at these settings: no stream is copied as it is.', this.params.crf!.default as number, this.params.audioKbps!.default as number)];
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const W = src.video.displayWidth, H = src.video.displayHeight;
    const maxSide = checkNumber(args.maxSide, 0, 7680, 'maxSide');
    const audioKbps = Math.round(checkNumber(args.audioKbps, 32, 320, 'audioKbps'));
    let [w, h] = [W - (W % 2), H - (H % 2)];
    if (maxSide && Math.max(W, H) > maxSide) [w, h] = fitInside(W, H, maxSide, maxSide);
    const vf = w === W && h === H ? [] : [`scale=${w}:${h}:flags=lanczos`, 'setsar=1'];
    const bytes = await render(platform, src, { vf, format: args.format, crf: args.crf, audioKbps });
    const ratio = bytes.length / src.file.bytes.length;
    return done(src, 'compressed', args.format, bytes, [
      `${size(src.file.bytes.length)} became ${size(bytes.length)} (${num(Math.round(ratio * 1000) / 10)}% of the original) at CRF ${num(args.crf)}, ${dims(w, h)}, audio ${audioKbps} kbit/s.`,
      ...(ratio >= 1 ? ['The result is not smaller: the input was already compressed harder than these settings. Raise crf or lower maxSide.'] : []),
    ], { width: w, height: h, before: src.file.bytes.length, after: bytes.length });
  },
};

// Compress to a size

/** A megabyte here is 1,000,000 bytes, the smaller of the two readings, so the result fits either way a service counts. */
export const MB = 1_000_000;
/** Bit rate kept back for the container and for the encoder missing its average. */
const MARGIN = 0.95;
/** Longer sides tried when choosing the size by bit rate. */
const SIDES = [1920, 1280, 960, 854, 640, 480, 426, 320, 240];
/** Bits per pixel per frame below which a size looks smeared at H.264 or VP8. */
const MIN_BPP = 0.05;
/**
 * The highest video bit rate used, 100 Mbit/s (well above Blu-ray's 40): a target far above the file
 * would otherwise ask for a rate whose buffer (-bufsize, twice the rate) overflows FFmpeg's 2^31 bits.
 */
const MAX_VIDEO_KBPS = 100_000;

/** Encoder options for an average bit rate in one pass, with a buffer that keeps peaks near it. */
function rateEncoder(format: VideoFormat, videoKbps: number, audioKbps: number): string[] {
  const audio = audioKbps > 0 ? (format === 'mp4' ? ['-c:a', 'aac', '-b:a', `${audioKbps}k`] : opus(audioKbps)) : [];
  const rate = ['-b:v', `${videoKbps}k`, '-maxrate', `${Math.round(videoKbps * 1.5)}k`, '-bufsize', `${videoKbps * 2}k`];
  return format === 'mp4'
    ? ['-c:v', 'libx264', '-preset', 'medium', ...rate, '-pix_fmt', 'yuv420p', ...audio, '-movflags', '+faststart']
    : ['-c:v', 'libvpx', ...rate, '-deadline', 'good', '-cpu-used', '4', '-pix_fmt', 'yuv420p', ...audio];
}

/**
 * The bit rates a size leaves a video of a length: the whole budget, less the margin, spread over the length. The
 * sound takes its share first, and gives part of it up when too little is left for the picture.
 */
export function ratesFor(targetBytes: number, seconds: number, audioKbps: number): { videoKbps: number; audioKbps: number; capped: boolean; audioLowered: boolean } {
  const totalKbps = (targetBytes * 8 * MARGIN) / seconds / 1000;
  let videoKbps = Math.floor(totalKbps - audioKbps);
  const capped = videoKbps > MAX_VIDEO_KBPS;
  if (capped) videoKbps = MAX_VIDEO_KBPS;
  let audioLowered = false;
  if (videoKbps < 64 && audioKbps > 32) { audioKbps = 32; audioLowered = true; videoKbps = Math.floor(totalKbps - audioKbps); }
  return { videoKbps, audioKbps, capped, audioLowered };
}

/** The lengths a size's page tabulates, in seconds. */
export const TABLE_LENGTHS: [seconds: number, label: string][] = [[30, '30 seconds'], [60, '1 minute'], [120, '2 minutes'], [300, '5 minutes'], [600, '10 minutes'], [1200, '20 minutes'], [1800, '30 minutes'], [3600, '1 hour']];

/**
 * Email services and the most each lets a message carry in attachments, in MB, as each says in its own help. A bigger
 * file goes as a link to the service's cloud storage, not as an attachment.
 */
export const EMAIL_LIMITS: readonly { id: string; name: string; mb: number }[] = [
  { id: 'gmail', name: 'Gmail', mb: 25 },
  { id: 'outlook', name: 'Outlook.com', mb: 20 },
  { id: 'yahoo', name: 'Yahoo Mail', mb: 25 },
];
/** Room left in a message for its headers and its text, in bytes. */
const MESSAGE_ROOM = 65_536;

/**
 * The largest file, in MB to two places, that still fits a message limit of `limitMb` once attached: email carries a
 * file as base64 (4 bytes for every 3) in lines of 76 characters and a line break, and the message needs room for its
 * headers and text. The target the option `service` sets, so the video arrives as an attachment.
 */
export function attachedFileMb(limitMb: number): number {
  const room = limitMb * MB - MESSAGE_ROOM;
  return Math.floor((room * (76 / 78) * (3 / 4)) / 10_000) / 100;
}

const listed = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0] ?? '');

/** The tables of a page for one size or one email service: what the size leaves a video of each length. */
function sizeTables(fixed: Args, sound: number): TablePlan[] | undefined {
  // A page for email: each service's limit, the target it sets, and what each limit leaves the picture.
  if (EMAIL_LIMITS.some((each) => each.id === fixed.service)) {
    const limits = [...new Set(EMAIL_LIMITS.map((each) => each.mb))].sort((a, b) => b - a);
    const named = (mb: number) => `${listed(EMAIL_LIMITS.filter((each) => each.mb === mb).map((each) => each.name))} (${num(mb)} MB)`;
    return [{
      runs: [],
      read: () => ({
        title: 'The attachment limit of each email service',
        head: ['Service', 'Message limit', 'Target this tool sets'],
        rows: EMAIL_LIMITS.map((each) => [each.name, `${num(each.mb)} MB`, `${num(attachedFileMb(each.mb))} MB`]),
        note: 'Choose the service under Service. Email sends a file about a third larger than it is (base64), so the target is the largest file whose message still fits the limit. The service the recipient uses has a limit too: aim for the smaller of the two. A megabyte here is 1,000,000 bytes.',
      }),
    }, {
      runs: [],
      read: () => ({
        title: 'The picture bit rate each limit leaves',
        head: ['Length of the video', ...limits.map(named)],
        rows: TABLE_LENGTHS.map(([seconds, label]) => [label, ...limits.map((mb) => {
          const rates = ratesFor(Math.floor(attachedFileMb(mb) * MB), seconds, sound);
          return rates.videoKbps < 16 ? 'under 16 kbit/s: refused' : `${rates.videoKbps.toLocaleString('en')} kbit/s`;
        })]),
        note: `What this tool sets before it encodes: ${MARGIN * 100}% of the target spread over the length, less the sound’s share (${sound} kbit/s, or 32 where the picture needs the room).`,
      }),
    }];
  }
  const target = Number(fixed.targetMb);
  if (!(target > 0)) return undefined;
  return [{
    runs: [],
    read: () => ({
      title: `The bit rates ${num(target)} MB leaves`,
      head: ['Length of the video', 'Picture', 'Sound'],
      rows: TABLE_LENGTHS.map(([seconds, label]) => {
        const rates = ratesFor(Math.floor(target * MB), seconds, sound);
        return [label, rates.videoKbps < 16 ? 'under 16 kbit/s: refused' : `${rates.videoKbps.toLocaleString('en')} kbit/s`, rates.audioKbps ? `${rates.audioKbps} kbit/s` : 'none'];
      }),
      note: `What this tool sets before it encodes: ${MARGIN * 100}% of ${num(target)} MB (1,000,000 bytes each) spread over the length, less the sound’s share. The picture is made smaller when its bit rate is too low for its size.`,
    }),
  }];
}

export const videoCompressToSize: Engine = {
  id: 'video-compress-to-size',
  outputsFiles: true,
  /**
   * A page for one size says what the size leaves a video of each length: the bit rates this tool sets before it
   * encodes, with the sound at its default. No run is behind the table, for a video long enough to need the size
   * is too large to keep as a sample: the figures are ratesFor's, which run() works by. Every page says what each
   * format is written with (rateEncoder's codecs).
   */
  tables(fixed) {
    const sound = typeof fixed.audioKbps === 'number' ? fixed.audioKbps : 96;
    // What each format is written with: the codecs of rateEncoder, at a bit rate the target sets.
    const codecs = videoCodecTable(fixed.format ? [fixed.format] : [...VIDEO_FORMATS], (format) => rateEncoder(format as VideoFormat, 1000, sound),
      'Re-encoded at the bit rate the target leaves: no stream is copied as it is. A file already under the target, in the format asked for, comes back unchanged, unless a smaller size or no sound is asked for.');
    return [...sizeTables(fixed, sound) ?? [], codecs];
  },
  params: {
    input: inputParam,
    targetMb: { type: 'number', description: 'Largest file size wanted, in MB (1,000,000 bytes each, so the file also fits a limit counted in 1,048,576-byte megabytes). Leave it empty when an email service is chosen.' },
    service: { type: 'enum', values: ['', ...EMAIL_LIMITS.map((each) => each.id)], default: '', description: `Email service the video will be attached to: the target becomes the largest file that fits its message limit once encoded for email (${EMAIL_LIMITS.map((each) => `${each.id}: ${each.name}, ${num(each.mb)} MB, so ${num(attachedFileMb(each.mb))} MB`).join('; ')}). Leave it empty and give targetMb instead` },
    audioKbps: { type: 'number', default: 96, description: 'Audio bit rate in kbit/s (32 to 320), or 0 to drop the sound. Lowered to 32 when the target leaves too little for the picture.' },
    maxSide: { type: 'number', default: 0, description: 'Longest side in pixels; 0 chooses it from the bit rate the target allows (the largest of 1920, 1280, 960, 854, 640, 480... that keeps enough detail per pixel). Never enlarged.' },
    format: formatParam,
  },
  async run(args, platform) {
    const service = EMAIL_LIMITS.find((each) => each.id === args.service);
    if (service && args.targetMb !== undefined) throw new ToolError(`Give either targetMb or service, not both: ${service.name} sets the target to ${num(attachedFileMb(service.mb))} MB`);
    if (!service && args.targetMb === undefined) throw new ToolError('Give targetMb, the largest size wanted in MB, or the email service the video is for (service)');
    const target = service ? attachedFileMb(service.mb) : Number(args.targetMb);
    if (!(target > 0 && target <= 100_000)) throw new ToolError('targetMb must be more than 0 and at most 100000');
    const forService = service ? [`Target: ${num(target)} MB, the largest file that fits ${service.name}'s ${num(service.mb)} MB message limit once encoded for email.`] : [];
    const targetBytes = Math.floor(target * MB);
    const src = await load(platform, args.input);
    const format = args.format as VideoFormat;
    const duration = src.duration;
    if (!(duration > 0)) throw new ToolError(`${src.file.name}: its length is not known, so a bit rate cannot be worked out`);
    const W = src.video.displayWidth, H = src.video.displayHeight;
    const maxSide = checkNumber(args.maxSide, 0, 7680, 'maxSide');
    const askedAudio = args.audioKbps === 0 ? 0 : Math.round(checkNumber(args.audioKbps, 32, 320, 'audioKbps'));
    let audioKbps = src.info.audio ? askedAudio : 0;

    // A file that already fits, in the format asked for and at a size not asked to shrink, is returned as it is:
    // re-encoding it at the whole budget would only make it bigger.
    const ext = /\.([a-z0-9]+)$/i.exec(src.file.name)?.[1]?.toLowerCase() ?? '';
    const sameFormat = format === 'mp4' ? ext === 'mp4' || ext === 'm4v' : ext === 'webm';
    const before = src.file.bytes.length;
    if (before <= targetBytes && sameFormat && (!maxSide || maxSide >= Math.max(W, H)) && askedAudio !== 0) {
      const file: FileData = { name: `${stem(src.file.name)}-${num(target)}mb.${format}`, type: MIME[format], bytes: src.file.bytes };
      return {
        text: [...forService, `${file.name}: ${size(before)} (${before} bytes), unchanged.`, `${src.file.name} is already under the ${target} MB target (${targetBytes} bytes), so it was not re-encoded; set a smaller maxSide to shrink it anyway.`].join('\n'),
        data: { name: file.name, format, width: W, height: H, before, after: before, targetBytes, fits: true, unchanged: true, duration: round3(duration), ...(service ? { service: service.id } : {}) },
        files: [file],
      };
    }

    // The whole budget, less the margin, spread over the length; the sound takes its share first.
    const rates = ratesFor(targetBytes, duration, audioKbps);
    let { videoKbps } = rates;
    const { capped, audioLowered } = rates;
    audioKbps = rates.audioKbps;
    if (videoKbps < 16) {
      const needed = ((16 + audioKbps) * 1000 * duration) / 8 / MARGIN / MB;
      throw new ToolError(`${target} MB is too small for ${num(round3(duration))} s of video: that leaves ${Math.max(0, videoKbps)} kbit/s for the picture. Aim for at least ${Math.ceil(needed * 100) / 100} MB${audioKbps ? ', or set audioKbps to 0' : ''}`);
    }

    // The picture size: the one asked for, or the largest that keeps enough bits per pixel.
    const fps = src.video.frameRate && src.video.frameRate > 0 ? src.video.frameRate : 30;
    const longer = Math.max(W, H);
    let side = maxSide && maxSide < longer ? maxSide : longer;
    if (!maxSide) {
      const fitsRate = (s: number) => { const [w, h] = fitInside(W, H, s, s); return (videoKbps * 1000) / (w * h * fps) >= MIN_BPP; };
      side = SIDES.filter((s) => s < longer).find(fitsRate) ?? SIDES.filter((s) => s < longer).at(-1) ?? longer;
      if (fitsRate(longer)) side = longer;
    }
    const [w, h] = side >= longer ? [W - (W % 2), H - (H % 2)] : fitInside(W, H, side, side);
    const vf = w === W && h === H ? [] : w === W - (W % 2) && h === H - (H % 2) ? evenCrop(W, H) : [`scale=${w}:${h}:flags=lanczos`, 'setsar=1'];

    const encodeAt = (kbps: number) => render(platform, src, { vf, format, mute: audioKbps === 0, encode: rateEncoder(format, kbps, audioKbps) });
    let bytes = await encodeAt(videoKbps);
    let tries = 1;
    if (bytes.length > targetBytes) {
      // Over: try once more with the rate cut by how far it missed, and a further 10%.
      videoKbps = Math.max(16, Math.floor(videoKbps * (targetBytes / bytes.length) * 0.9));
      bytes = await encodeAt(videoKbps);
      tries = 2;
    }
    if (bytes.length > targetBytes) {
      throw new ToolError(`Could not get ${src.file.name} under ${target} MB: the second try at ${videoKbps} kbit/s came to ${size(bytes.length)} (${bytes.length} bytes). Set a smaller maxSide${audioKbps ? ' or audioKbps' : ''}, or a larger target`);
    }
    const lines = [
      ...forService,
      `${size(src.file.bytes.length)} became ${size(bytes.length)} (${bytes.length} bytes), within the ${target} MB target (${targetBytes} bytes).`,
      `${num(round3(duration))} s at ${videoKbps} kbit/s video${audioKbps ? ` and ${audioKbps} kbit/s audio` : src.info.audio ? ', sound removed' : ', no sound'}, ${dims(w, h)}${w !== W || h !== H ? ` (from ${dims(W, H)})` : ''}${tries > 1 ? '; encoded twice, the first try was over' : ''}.`,
      ...(audioLowered ? ['The audio was lowered to 32 kbit/s to leave room for the picture.'] : []),
      ...(capped ? [`The target allows more than ${MAX_VIDEO_KBPS / 1000} Mbit/s, the most used for the picture, so the file is smaller than it could be.`] : []),
      ...(bytes.length > before ? [`The result is bigger than ${src.file.name}, which already fit the target: it was re-encoded only because ${sameFormat ? 'a smaller size or no sound was asked for' : `it is not ${format === 'webm' ? 'WebM' : 'MP4'}`}.`] : []),
    ];
    return done(src, `${num(target)}mb`, format, bytes, lines, {
      width: w, height: h, before: src.file.bytes.length, after: bytes.length, targetBytes, fits: true, videoKbps, audioKbps, tries, duration: round3(duration), ...(audioKbps === 0 && src.info.audio ? { mute: true } : {}), ...(service ? { service: service.id } : {}),
    });
  },
};

// Convert

export const videoConvert: Engine = {
  id: 'video-convert',
  outputsFiles: true,
  params: {
    input: inputParam,
    format: { type: 'enum', values: [...VIDEO_FORMATS, 'mov'], required: true, description: 'Output: mp4 (H.264 video, AAC audio), webm (VP8 video, Opus audio) or mov (H.264 and AAC in a QuickTime file, for Apple apps and editors).' },
    crf: crfParam,
  },
  /** What each format is written with, and when run() copies the streams instead (canRewrap). */
  tables: (fixed) => [codecTable(fixed, [...VIDEO_FORMATS, 'mov'], (formats) => {
    const into = formats.filter((format) => format === 'mp4' || format === 'mov').map((format) => format.toUpperCase());
    const webm = formats.includes('webm') ? `${into.length ? ' ' : ''}WebM is always re-encoded.` : '';
    if (!into.length) return `${webm.trim().replace('re-encoded.', 're-encoded: no stream is copied into it as it is.')}`;
    return `Stream copy: going to ${listedWith(into, 'or')} from a ${listedWith(REWRAP_FROM.map((ext) => `.${ext}`), 'or')} file whose video is 8-bit 4:2:0 H.264 and whose sound is AAC (or none), the streams are copied into the new file as they are, not re-encoded, unless a CRF is set. Any other input is re-encoded.${webm}`;
  })],
  async run(args, platform) {
    const src = await load(platform, args.input);
    const { displayWidth: w, displayHeight: h } = src.video;
    if (args.crf === undefined && canRewrap(src, args.format)) {
      const bytes = await rewrap(platform, src, args.format);
      if (bytes) {
        return done(src, 'converted', args.format, bytes, [
          `Copied, not re-encoded: the ${src.video.codec}${src.info.audio ? ` and ${src.info.audio.codec}` : ''} streams already suit ${args.format.toUpperCase()}, so they were moved into the new file as they are, with no loss. ${dims(w, h)}, ${num(round3(src.duration))} s.`,
          'Set crf to re-encode anyway (for a smaller or more widely playable file).',
        ], { width: w, height: h, duration: round3(src.duration), copied: true });
      }
    }
    const bytes = await render(platform, src, { vf: evenCrop(w, h), format: args.format, crf: args.crf });
    return done(src, 'converted', args.format, bytes, [`Re-encoded from ${src.video.codec}${src.info.audio ? ` and ${src.info.audio.codec}` : ''}, ${dims(w - (w % 2), h - (h % 2))}, ${num(round3(src.duration))} s.`],
      { width: w - (w % 2), height: h - (h % 2), duration: round3(src.duration), copied: false });
  },
};

/** Containers whose H.264 and AAC streams copy cleanly into an MP4 or MOV. */
const REWRAP_FROM = ['mp4', 'mov', 'm4v', 'mkv'];

/** Whether the streams already suit the output: 8-bit 4:2:0 H.264 and AAC (or no audio) going into an MP4 or MOV. */
function canRewrap(src: Loaded, format: VideoFormat): boolean {
  const ext = /\.([a-z0-9]+)$/i.exec(src.file.name)?.[1]?.toLowerCase() ?? '';
  const pixels = src.video.pixelFormat;
  return (format === 'mp4' || format === 'mov') && REWRAP_FROM.includes(ext) && src.video.codec === 'h264'
    && (pixels === null || pixels === 'yuv420p' || pixels === 'yuvj420p') && (!src.info.audio || src.info.audio.codec === 'aac');
}

/** Copy the first video and audio streams into a new container; null when ffmpeg cannot, so the caller re-encodes. */
async function rewrap(platform: Platform, src: Loaded, format: VideoFormat): Promise<Uint8Array | null> {
  const out = `out.${format}`;
  const audio = src.info.audio ? ['-map', '0:a:0'] : ['-an'];
  try {
    const bytes = only(await ffmpeg(platform, [{ name: src.name, bytes: src.file.bytes }], [
      [...input(src.name), '-map', '0:v:0', ...audio, '-sn', '-dn', '-c', 'copy', '-movflags', '+faststart', ...CLEAN, out],
    ]), out);
    return (await hasVideo(platform, out, format, bytes)) ? bytes : null;
  } catch (error) {
    if (error instanceof ToolError) return null;
    throw error;
  }
}

// Rotate and flip

export const videoRotate: Engine = {
  id: 'video-rotate',
  outputsFiles: true,
  params: {
    input: inputParam,
    rotate: { type: 'enum', values: ['0', '90', '180', '270'], default: '90', description: 'Turn clockwise by this many degrees.' },
    flip: { type: 'enum', values: ['none', 'horizontal', 'vertical'], default: 'none', description: 'Mirror after turning: horizontal (left-right) or vertical (top-bottom).' },
    format: formatParam,
    crf: crfParam,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    if (args.rotate === '0' && args.flip === 'none') throw new ToolError('rotate is 0 and flip is none, so nothing would change');
    const turn = { '0': [], '90': ['transpose=clock'], '180': ['hflip', 'vflip'], '270': ['transpose=cclock'] }[args.rotate as '0'] as string[];
    const mirror = { none: [], horizontal: ['hflip'], vertical: ['vflip'] }[args.flip as 'none'] as string[];
    const W = src.video.displayWidth, H = src.video.displayHeight;
    const sideways = args.rotate === '90' || args.rotate === '270';
    const [w, h] = sideways ? [H, W] : [W, H];
    const bytes = await render(platform, src, { vf: [...turn, ...mirror, ...evenCrop(w, h)], format: args.format, crf: args.crf });
    const what = [args.rotate !== '0' ? `turned ${args.rotate} degrees clockwise` : '', args.flip !== 'none' ? `mirrored ${args.flip}ly` : ''].filter(Boolean).join(' and ');
    return done(src, 'rotated', args.format, bytes, [`The picture was ${what}: ${dims(W, H)} became ${dims(w - (w % 2), h - (h % 2))}. The pixels are turned, so it plays this way everywhere.`],
      { width: w - (w % 2), height: h - (h % 2), rotate: Number(args.rotate), flip: args.flip });
  },
};

// Speed

export const videoSpeed: Engine = {
  id: 'video-speed',
  outputsFiles: true,
  params: {
    input: inputParam,
    speed: { type: 'number', required: true, description: 'Speed factor, 0.25 to 4 (2 is twice as fast, half as long). Audio keeps its pitch.' },
    format: formatParam,
    crf: crfParam,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const speed = checkNumber(args.speed, 0.25, 4, 'speed');
    if (speed === 1) throw new ToolError('speed is 1, so nothing would change');
    const { displayWidth: w, displayHeight: h } = src.video;
    // Keep the original frame rate: frames are dropped when faster and repeated when slower.
    const rate = src.video.frameRate;
    const bytes = await render(platform, src, { vf: [`setpts=${num(1 / speed)}*PTS`, ...(rate ? [`fps=${num(rate)}`] : []), ...evenCrop(w, h)], af: atempoChain(speed), format: args.format, crf: args.crf });
    const length = src.duration / speed;
    return done(src, `${num(speed)}x`, args.format, bytes, [`Played at ${num(speed)}x: ${num(round3(src.duration))} s becomes about ${num(round3(length))} s${src.info.audio ? ', with the audio tempo changed and its pitch kept' : ''}.`],
      { speed, duration: round3(length) });
  },
};

// Remove audio

const COPY_CONTAINERS = ['mp4', 'mov', 'm4v', 'mkv', 'webm'];

export const videoMute: Engine = {
  id: 'video-mute',
  outputsFiles: true,
  params: { input: inputParam },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const ext = /\.([a-z0-9]+)$/i.exec(src.file.name)?.[1]?.toLowerCase() ?? '';
    // The video stream is copied, not re-encoded, so it keeps its exact quality; MKV holds any codec.
    const container = COPY_CONTAINERS.includes(ext) ? ext : 'mkv';
    const out = `out.${container}`;
    const files = await ffmpeg(platform, [{ name: src.name, bytes: src.file.bytes }], [
      [...input(src.name), '-map', '0:v:0', '-c', 'copy', '-an', '-sn', '-dn', ...(container === 'mp4' || container === 'mov' || container === 'm4v' ? ['-movflags', '+faststart'] : []), ...CLEAN, out],
    ]);
    const mime = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska' }[container]!;
    const file: FileData = { name: `${stem(src.file.name)}-muted.${container}`, type: mime, bytes: only(files, out) };
    const had = src.info.audio ? `Removed the ${src.info.audio.codec} audio` : 'There was no audio to remove';
    return { text: `${file.name}: ${size(file.bytes.length)}.\n${had}; the ${src.video.codec} video was copied unchanged (no re-encoding).`, data: { name: file.name, hadAudio: Boolean(src.info.audio), videoCodec: src.video.codec }, files: [file] };
  },
};

// Pictures from video

const MAX_FRAMES = 200;

/** Extract one frame per time, each as its own command so every seek is exact. */
async function grab(platform: Platform, src: Loaded, times: number[], width: number | undefined, ext: 'png' | 'jpg', prefix: string): Promise<{ time: number; name: string; bytes: Uint8Array }[]> {
  const W = src.video.displayWidth, H = src.video.displayHeight;
  const scale = width ? [`scale=${Math.round(width)}:${Math.max(1, Math.round((width * H) / W))}:flags=lanczos`, 'setsar=1'] : [];
  const codec = ext === 'jpg' ? ['-c:v', 'mjpeg', '-q:v', '2', '-pix_fmt', 'yuvj420p'] : ['-c:v', 'png'];
  const names = times.map((_, i) => `${prefix}-${String(i + 1).padStart(3, '0')}.${ext}`);
  const vf = scale.length ? ['-vf', scale.join(',')] : [];
  const inputs = [{ name: src.name, bytes: src.file.bytes }];
  const files = await ffmpeg(platform, inputs, times.map((time, i) => [
    ...input(src.name, ['-ss', num(time)]), '-map', '0:v:0', '-frames:v', '1', ...vf, ...codec, ...CLEAN, '-update', '1', names[i]!,
  ]));
  const found = (name: string) => files.find((f) => f.name === name && f.bytes.length > 0);
  for (const [i, time] of times.entries()) {
    if (found(names[i]!)) continue;
    const file = await frameHeldAt(platform, src, time, [...vf, ...codec], names[i]!);
    if (file) files.push(file);
  }
  return times.map((time, i) => {
    const file = found(names[i]!);
    if (!file) throw new ToolError(`No frame could be read at ${clock(time)} from this video`);
    return { time, name: names[i]!, bytes: file.bytes };
  });
}

/** How far before a time inside the last frame to start decoding to find that frame. */
const LAST_FRAME_WINDOW = 2;

/**
 * The frame on screen at `time` when a seek there finds none. A seek gives the first frame starting at
 * or after the time, so a time inside the last frame (which starts before it and is still on screen)
 * finds none. Then take the last frame: decode the tail from a little before the time and keep
 * overwriting one picture (`args` are its filters and codec), so the frame left is the last one; if the
 * last frame started earlier still (a long GIF frame, a still), decode from the start.
 */
async function frameHeldAt(platform: Platform, src: Loaded, time: number, args: string[], name: string): Promise<MediaFile | undefined> {
  const inputs = [{ name: src.name, bytes: src.file.bytes }];
  for (const from of time > LAST_FRAME_WINDOW ? [time - LAST_FRAME_WINDOW, 0] : [0]) {
    const again = await ffmpeg(platform, inputs, [[...input(src.name, from > 0 ? ['-ss', num(from)] : []), '-map', '0:v:0', ...args, ...CLEAN, '-update', '1', name]]);
    const file = again.find((f) => f.name === name && f.bytes.length > 0);
    if (file) return file;
  }
  return undefined;
}

function parseTimes(text: string, duration: number): number[] {
  const parts = text.split(',').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) throw new ToolError('Give at least one time');
  if (parts.length > MAX_FRAMES) throw new ToolError(`At most ${MAX_FRAMES} frames per call`);
  return parts.map((part) => {
    const t = parseTime(part, 'times');
    if (t >= duration) throw new ToolError(`${clock(t)} is past the end of the video (${clock(duration)})`);
    return t;
  });
}

export const videoFrames: Engine = {
  id: 'video-frames',
  outputsFiles: true,
  params: {
    input: inputParam,
    times: { type: 'string', default: '', description: 'Comma-separated times to grab, as seconds or time codes ("0, 2.5, 1:10"). Leave empty to use every.' },
    every: { type: 'number', default: 0, description: 'Or grab a frame every this many seconds, starting at 0 (at most 200 frames).' },
    format: { type: 'enum', values: ['png', 'jpeg'], default: 'png', description: 'Image format: png (lossless) or jpeg.' },
    width: { type: 'number', default: 0, description: 'Scale frames to this width in pixels, keeping the shape (0 = full size).' },
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    let times: number[];
    if (String(args.times).trim()) times = parseTimes(String(args.times), src.duration);
    else {
      const every = checkNumber(args.every, 0, 86400, 'every');
      if (!every) throw new ToolError('Give times, or every (seconds between frames)');
      const count = Math.ceil(src.duration / every - 1e-9);
      if (count > MAX_FRAMES) throw new ToolError(`Every ${num(every)} s gives ${count} frames; the limit is ${MAX_FRAMES}`);
      times = Array.from({ length: count }, (_, i) => round3(i * every));
    }
    const width = checkNumber(args.width, 0, 7680, 'width') || undefined;
    const ext = args.format === 'jpeg' ? 'jpg' : 'png';
    const grabbed = await grab(platform, src, times, width, ext, 'frame');
    const base = stem(src.file.name);
    const files: FileData[] = grabbed.map((g) => ({ name: `${base}-${num(g.time).replace('.', '_')}s.${ext}`, type: args.format === 'jpeg' ? 'image/jpeg' : 'image/png', bytes: g.bytes }));
    const w = width ? Math.round(width) : src.video.displayWidth;
    const h = width ? Math.max(1, Math.round((width * src.video.displayHeight) / src.video.displayWidth)) : src.video.displayHeight;
    return {
      text: [`${files.length} frame${files.length === 1 ? '' : 's'}, ${dims(w, h)} ${args.format.toUpperCase()}:`, ...files.map((f, i) => `${f.name} at ${clock(times[i]!)}`)].join('\n'),
      data: { frames: files.map((f, i) => ({ name: f.name, time: times[i] })), width: w, height: h },
      files,
    };
  },
};

export const videoThumbnails: Engine = {
  id: 'video-thumbnails',
  outputsFiles: true,
  params: {
    input: inputParam,
    count: { type: 'number', default: 9, description: 'Number of thumbnails (1 to 100), taken at the middle of equal slices of the video.' },
    columns: { type: 'number', default: 0, description: 'Thumbnails per row (0 = as square a grid as possible).' },
    width: { type: 'number', default: 240, description: 'Width of each thumbnail in pixels (16 to 1280).' },
    gap: { type: 'number', default: 4, description: 'Space between and around thumbnails in pixels (0 to 64), filled with the background colour.' },
    background: { type: 'string', default: '#ffffff', description: 'Background colour as #rrggbb.' },
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const count = Math.round(checkNumber(args.count, 1, 100, 'count'));
    const columns = Math.round(checkNumber(args.columns, 0, 100, 'columns')) || Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / columns);
    const tw = Math.round(checkNumber(args.width, 16, 1280, 'width'));
    const th = Math.max(1, Math.round((tw * src.video.displayHeight) / src.video.displayWidth));
    const gap = Math.round(checkNumber(args.gap, 0, 64, 'gap'));
    const hex = /^#?([0-9a-f]{6})$/i.exec(String(args.background))?.[1];
    if (!hex) throw new ToolError(`background must be #rrggbb, not "${args.background}"`);
    const sheetW = columns * tw + (columns + 1) * gap, sheetH = rows * th + (rows + 1) * gap;
    if (sheetW * sheetH > 64_000_000) throw new ToolError(`The sheet would be ${dims(sheetW, sheetH)}; make the thumbnails smaller`);
    const times = Array.from({ length: count }, (_, i) => round3(((i + 0.5) * src.duration) / count));
    // grab scales to the same height (th) and names the pictures thumb-001.png, thumb-002.png, ...
    const thumbs = await grab(platform, src, times, tw, 'png', 'thumb');
    const files = await ffmpeg(platform, thumbs.map((t) => ({ name: t.name, bytes: t.bytes })), [[
      ...input('thumb-%03d.png', ['-f', 'image2', '-framerate', '1']), '-vf', `tile=${columns}x${rows}:nb_frames=${count}:padding=${gap}:margin=${gap}:color=0x${hex.toLowerCase()}`,
      '-frames:v', '1', '-c:v', 'png', ...CLEAN, '-update', '1', 'sheet.png',
    ]]);
    const file: FileData = { name: `${stem(src.file.name)}-thumbnails.png`, type: 'image/png', bytes: only(files, 'sheet.png') };
    return {
      text: `${file.name}: ${count} thumbnails of ${dims(tw, th)} in ${columns} x ${rows}, sheet ${dims(sheetW, sheetH)} PNG, ${size(file.bytes.length)}.\nTaken at ${times.map(clock).join(', ')}.`,
      data: { name: file.name, width: sheetW, height: sheetH, count, columns, rows, times },
      files: [file],
    };
  },
};

// GIF

export const videoToGif: Engine = {
  id: 'video-to-gif',
  outputsFiles: true,
  params: {
    input: inputParam,
    start: { type: 'string', default: '', description: 'Where the GIF starts: seconds or a time code. Empty means the beginning.' },
    end: { type: 'string', default: '', description: 'Where it stops. Empty means the end (at most 60 seconds after start).' },
    fps: { type: 'number', default: 10, description: 'Frames per second, 1 to 30.' },
    width: { type: 'number', default: 480, description: 'Width in pixels (16 to 1280), keeping the shape; never wider than the video.' },
    loop: { type: 'boolean', default: true, description: 'Loop forever; off plays once.' },
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const { start, end } = range(args.start, args.end, src.duration);
    if (end - start > 60) throw new ToolError(`A GIF can be at most 60 s; this one would be ${num(round3(end - start))} s`);
    const fps = checkNumber(args.fps, 1, 30, 'fps');
    const W = src.video.displayWidth, H = src.video.displayHeight;
    const w = Math.min(W, Math.round(checkNumber(args.width, 16, 1280, 'width')));
    const h = Math.max(1, Math.round((w * H) / W));
    // One palette for the whole clip, made from the clip itself.
    const graph = `[0:v:0]fps=${num(fps)},scale=${w}:${h}:flags=lanczos,setsar=1,split[a][b];[a]palettegen[p];[b][p]paletteuse[gif]`;
    const files = await ffmpeg(platform, [{ name: src.name, bytes: src.file.bytes }], [[
      ...input(src.name, start ? ['-ss', num(start)] : []), '-t', num(end - start), '-filter_complex', graph, '-map', '[gif]', '-loop', args.loop ? '0' : '-1', ...CLEAN, 'out.gif',
    ]]);
    const file: FileData = { name: `${stem(src.file.name)}.gif`, type: 'image/gif', bytes: only(files, 'out.gif') };
    const frames = Math.ceil((end - start) * fps - 1e-9);
    return {
      text: `${file.name}: ${dims(w, h)} GIF, about ${frames} frames at ${num(fps)} fps, ${args.loop ? 'loops forever' : 'plays once'}, ${size(file.bytes.length)}.\nFrom ${clock(start)} to ${clock(end)}, one 256-colour palette made from the clip.`,
      data: { name: file.name, width: w, height: h, fps, start, end },
      files: [file],
    };
  },
};

export const gifFrames: Engine = {
  id: 'gif-frames',
  outputsFiles: true,
  params: {
    input: MEDIA_PARAM('Animated GIF (an animated PNG or a video works too).', ['image/gif', 'image/apng', '.gif', '.apng', 'video/*']),
    format: { type: 'enum', values: ['png', 'jpeg'], default: 'png', description: 'Image format for the frames: png (lossless, keeps transparency) or jpeg.' },
  },
  async run(args, platform) {
    checkInputs([args.input]);
    const file = args.input as FileData;
    const info = await probe(platform, file, true);
    const { video } = needVideo({ ...info, duration: info.duration ?? 1 }, file.name);
    const count = video.frames ?? 0;
    if (count < 1) throw new ToolError(`${file.name} has no frames that could be read`);
    if (count > 500) throw new ToolError(`${file.name} has ${count} frames; the limit is 500`);
    const ext = args.format === 'jpeg' ? 'jpg' : 'png';
    const name = jobName(file);
    const codec = ext === 'jpg' ? ['-c:v', 'mjpeg', '-q:v', '2', '-pix_fmt', 'yuvj420p'] : ['-c:v', 'png'];
    const made = await ffmpeg(platform, [{ name, bytes: file.bytes }], [[...input(name), '-map', '0:v:0', '-fps_mode', 'passthrough', ...codec, ...CLEAN, '-f', 'image2', `f-%04d.${ext}`]]);
    const base = stem(file.name);
    const frames = made.filter((f) => f.name.startsWith('f-')).map((f, i) => ({ name: `${base}-frame-${String(i + 1).padStart(3, '0')}.${ext}`, type: ext === 'jpg' ? 'image/jpeg' : 'image/png', bytes: f.bytes }));
    if (frames.length === 0) throw new ToolError('No frames could be read');
    return {
      text: `${frames.length} frame${frames.length === 1 ? '' : 's'} of ${dims(video.displayWidth, video.displayHeight)}, each the full picture as shown at that point (partial GIF frames are composed).\n${frames.map((f) => f.name).join('\n')}`,
      data: { frames: frames.length, width: video.displayWidth, height: video.displayHeight, files: frames.map((f) => f.name) },
      files: frames,
    };
  },
};
