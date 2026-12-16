// More video edits: splitting, text and blur on the picture, colour filters,
// frame rate, volume and audio timing, several videos in one frame, boomerangs,
// denoising, animated WebP, waveform videos and stripping metadata. As in
// video.ts, every filter option is a number formatted here or a fixed word; text
// to show is drawn into a PNG here and laid over the video, so it never reaches
// FFmpeg as text.
import { labelWith } from '../../value-labels.ts';
import { need, type Platform } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { blank, roundedRect, wrapText } from '../compose/util.ts';
import { encodeWebpAnimation } from '../images/animation.ts';
import { checkSize } from '../images/io.ts';
import { fitChain, hexColor, IMAGE_ACCEPT, loopInput, picture } from './assemble.ts';
import { AUDIO_ACCEPT, checkInputs, checkNumber, CLEAN, clock, ffmpeg, input, jobName, MEDIA_PARAM, num, only, opus, range, size, stem, VIDEO_ACCEPT } from './core.ts';
import { needAudio, probe } from './info.ts';
import { dims, done, encoder, even, hasVideo, inputParam, load, MIME, render, round3, type Loaded, type VideoFormat } from './video.ts';

const FORMATS = ['mp4', 'webm'] as const;
const formatParam = { type: 'enum', values: FORMATS, default: 'mp4', description: 'Output: mp4 (H.264 video, AAC audio) or webm (VP8 video, Opus audio).' } as const;
const crfParam = { type: 'number', description: 'Quality as a constant rate factor: lower is better and bigger. H.264 0-51 (default 23), VP8 4-63 (default 10).' } as const;

/** The picture size as shown, made even. */
const shown = (src: Loaded): [number, number] => [src.video.displayWidth - (src.video.displayWidth % 2), src.video.displayHeight - (src.video.displayHeight % 2)];
const evenCrop = (src: Loaded) => (src.video.displayWidth % 2 || src.video.displayHeight % 2 ? [`crop=${shown(src)[0]}:${shown(src)[1]}:0:0`] : []);

interface GraphJob {
  inputs: { name: string; bytes: Uint8Array; before?: string[]; raw?: string[] }[];
  graph: string;
  /** The graph's video output label, or a stream to map. */
  video: string;
  /** The graph's audio output label, a stream to map, or null for none. */
  audio: string | null;
  format: VideoFormat;
  crf?: number;
  extra?: string[];
}

/** Run one filter graph over several inputs and encode the result. */
async function renderGraph(platform: Platform, job: GraphJob): Promise<Uint8Array> {
  const out = `out.${job.format}`;
  const args = [
    ...job.inputs.flatMap((i) => i.raw ?? input(i.name, i.before ?? [])),
    '-filter_complex', job.graph, '-map', job.video, ...(job.audio ? ['-map', job.audio] : ['-an']), '-sn', '-dn',
    ...(job.extra ?? []), ...encoder(job.format, job.crf), ...CLEAN, out,
  ];
  return only(await ffmpeg(platform, job.inputs.map(({ name, bytes }) => ({ name, bytes })), [args]), out);
}

const between = (start: number, end: number, duration: number) => (start <= 0 && end >= duration ? '' : `:enable='between(t,${num(start)},${num(end)})'`);

/** Optional start and end times as a window inside the video. */
function window(src: Loaded, startText: unknown, endText: unknown) {
  if ((startText === '' || startText === undefined) && (endText === '' || endText === undefined)) return { start: 0, end: src.duration, whole: true };
  const { start, end } = range(startText, endText, src.duration);
  return { start, end, whole: false };
}

// Split

export const videoSplit: Engine = {
  id: 'video-split',
  outputsFiles: true,
  params: {
    input: inputParam,
    every: { type: 'number', default: 60, description: 'Length of each part in seconds; the last part holds what is left (at most 100 parts).' },
    parts: { type: 'number', default: 0, description: 'Or cut into this many equal parts (2 to 100) instead.' },
    format: formatParam,
    crf: crfParam,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    let bounds: number[];
    if (Number(args.parts) > 0) {
      const n = Math.round(checkNumber(args.parts, 2, 100, 'parts'));
      bounds = Array.from({ length: n + 1 }, (_, i) => round3((src.duration * i) / n));
    } else {
      const every = checkNumber(args.every, 0.1, 86400, 'every');
      const n = Math.ceil(src.duration / every - 1e-6);
      if (n > 100) throw new ToolError(`Every ${num(every)} s gives ${n} parts; the limit is 100`);
      if (n < 2) throw new ToolError(`The video is ${num(round3(src.duration))} s, no longer than one ${num(every)} s part`);
      bounds = [...Array.from({ length: n }, (_, i) => round3(i * every)), src.duration];
    }
    const base = stem(src.file.name);
    const files: FileData[] = [];
    // Each part is re-encoded from its own exact start, so every part begins on the right frame and plays alone.
    for (let i = 0; i < bounds.length - 1; i++) {
      const bytes = await render(platform, src, { start: bounds[i]!, end: bounds[i + 1]!, vf: evenCrop(src), format: args.format, crf: args.crf });
      files.push({ name: `${base}-part${String(i + 1).padStart(2, '0')}.${args.format}`, type: MIME[args.format as VideoFormat], bytes });
    }
    const parts = files.map((f, i) => ({ name: f.name, start: bounds[i]!, end: bounds[i + 1]!, duration: round3(bounds[i + 1]! - bounds[i]!) }));
    return {
      text: [`${files.length} parts of ${src.file.name}:`, ...parts.map((p, i) => `${p.name}: ${clock(p.start)} to ${clock(p.end)} (${num(p.duration)} s), ${size(files[i]!.bytes.length)}`)].join('\n'),
      data: { parts },
      files,
    };
  },
};

// Text on the picture

const TEXT_POSITIONS = ['top', 'center', 'bottom'] as const;

/** Text drawn on a transparent picture the size of the video. */
async function textLayer(platform: Platform, w: number, h: number, text: string, opts: { position: string; sizePercent: number; colour: string; box: boolean }): Promise<Uint8Array> {
  const graphics = need(platform, 'graphics');
  const surface = blank(graphics, w, h);
  const ctx = surface.context;
  const fontSize = Math.max(8, Math.round((h * opts.sizePercent) / 100));
  ctx.font = `bold ${fontSize}px sans-serif`;
  const lines = wrapText(ctx, text, w * 0.9);
  const lineHeight = Math.round(fontSize * 1.25);
  const pad = Math.round(fontSize * 0.35);
  const blockH = lines.length * lineHeight;
  const widest = Math.max(...lines.map((line) => ctx.measureText(line).width));
  const margin = Math.round(h * 0.05);
  const top = opts.position === 'top' ? margin + pad : opts.position === 'bottom' ? h - margin - pad - blockH : (h - blockH) / 2;
  if (opts.box) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
    roundedRect(ctx, (w - widest) / 2 - pad * 1.5, top - pad, widest + pad * 3, blockH + pad * 2, pad);
    ctx.fill();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1, fontSize / 9);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
  ctx.fillStyle = opts.colour;
  lines.forEach((line, i) => {
    const y = top + lineHeight * (i + 0.5);
    if (!opts.box) ctx.strokeText(line, w / 2, y);
    ctx.fillText(line, w / 2, y);
  });
  return graphics.encode(surface, 'png');
}

export const videoAddText: Engine = {
  id: 'video-add-text',
  outputsFiles: true,
  params: {
    input: inputParam,
    text: { type: 'text', required: true, description: 'The words to show: a title, a caption or a credit. Long lines wrap; line breaks are kept.' },
    position: { type: 'enum', values: TEXT_POSITIONS, default: 'bottom', description: 'Where the text sits: top, center or bottom, centred across.' },
    size: { type: 'number', default: 8, description: 'Letter height as a percentage of the video height (2 to 30).' },
    color: { type: 'string', default: '#ffffff', description: 'Text colour as #rrggbb or #rgb (#fff is white).' },
    box: { type: 'boolean', default: true, description: 'Put a dark, see-through box behind the text so it reads on any picture; off draws a dark outline instead.' },
    start: { type: 'string', default: '', description: 'When the text appears: seconds or a time code. Empty means from the start.' },
    end: { type: 'string', default: '', description: 'When it goes. Empty means to the end.' },
    format: formatParam,
    crf: crfParam,
  },
  async run(args, platform) {
    const text = String(args.text).trim();
    if (!text) throw new ToolError('The text is empty');
    if (text.length > 500) throw new ToolError('Keep the text under 500 characters');
    const src = await load(platform, args.input);
    const [w, h] = shown(src);
    const sizePercent = checkNumber(args.size, 2, 30, 'size');
    const span = window(src, args.start, args.end);
    const png = await textLayer(platform, w, h, text, { position: args.position, sizePercent, colour: `#${hexColor(args.color, 'color').slice(2)}`, box: Boolean(args.box) });
    const graph = `[0:v:0]${evenCrop(src).concat('setsar=1').join(',')}[base];[base][1:v]overlay=0:0:format=auto${between(span.start, span.end, src.duration)}[v]`;
    const bytes = await renderGraph(platform, {
      inputs: [{ name: src.name, bytes: src.file.bytes }, { name: 'text.png', bytes: png }],
      graph, video: '[v]', audio: src.info.audio ? '0:a:0' : null, format: args.format, crf: args.crf,
    });
    return done(src, 'text', args.format, bytes, [`Added ${text.split('\n').length > 1 ? 'text' : `"${text.length > 60 ? `${text.slice(0, 57)}...` : text}"`} at the ${args.position}, ${num(sizePercent)}% of the height, ${span.whole ? 'for the whole video' : `from ${clock(span.start)} to ${clock(span.end)}`}.`],
      { width: w, height: h, position: args.position, start: span.start, end: span.end });
  },
};

// Blur part of the picture

/** "x,y,w,h" in pixels, or each as a percentage ("10%"), of the picture as shown. */
function parseRect(text: string, W: number, H: number): [number, number, number, number] {
  const parts = text.split(',').map((p) => p.trim());
  if (parts.length !== 4 || parts.some((p) => !/^\d+(\.\d+)?%?$/.test(p))) throw new ToolError('rect must be "x,y,width,height" in pixels or percentages, such as "40,300,200,60" or "10%,70%,30%,10%"');
  const [x, y, w, h] = parts.map((p, i) => (p.endsWith('%') ? (Number(p.slice(0, -1)) / 100) * (i % 2 === 0 ? W : H) : Number(p))).map((v) => Math.round(v)) as [number, number, number, number];
  if (x >= W || y >= H) throw new ToolError(`rect starts outside the ${dims(W, H)} picture`);
  // Even edges keep the colour planes of 4:2:0 video aligned with the brightness. Each edge moves
  // outwards (W and H are even), so the area hidden always holds all of the area asked for.
  const ex = x - (x % 2), ey = y - (y % 2);
  const right = Math.min(W, x + w + ((x + w) % 2)), bottom = Math.min(H, y + h + ((y + h) % 2));
  const fw = right - ex, fh = bottom - ey;
  if (fw < 4 || fh < 4) throw new ToolError('rect is too small: it must be at least 4 x 4 pixels inside the picture');
  return [ex, ey, fw, fh];
}

export const videoBlurRegion: Engine = {
  id: 'video-blur-region',
  outputsFiles: true,
  params: {
    input: inputParam,
    rect: { type: 'string', required: true, description: 'The area to hide: "x,y,width,height" in pixels of the picture as shown, or percentages ("10%,70%,30%,10%"). It is clipped to the picture.' },
    style: { type: 'enum', values: ['blur', 'pixelate', 'black'], default: 'blur', description: 'blur softens the area, pixelate turns it into large blocks, black covers it.' },
    strength: { type: 'number', default: 10, description: 'Blur radius or block size in pixels (2 to 100); limited to a quarter of the area\'s shorter side for blur.' },
    start: { type: 'string', default: '', description: 'When to start hiding: seconds or a time code. Empty means from the start.' },
    end: { type: 'string', default: '', description: 'When to stop. Empty means to the end.' },
    format: formatParam,
    crf: crfParam,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const [W, H] = shown(src);
    const [x, y, w, h] = parseRect(String(args.rect), W, H);
    const strength = Math.round(checkNumber(args.strength, 2, 100, 'strength'));
    const span = window(src, args.start, args.end);
    let patch: string;
    let used = strength;
    if (args.style === 'blur') {
      // boxblur needs a radius under half the plane; the colour planes are half size in 4:2:0,
      // so a small area (4 or 5 pixels across) leaves its colour unblurred rather than failing.
      used = Math.max(1, Math.min(strength, Math.floor(Math.min(w, h) / 4)));
      const chroma = Math.min(Math.max(1, Math.floor(used / 2)), Math.floor((Math.min(w, h) / 2 - 1) / 2));
      patch = `crop=${w}:${h}:${x}:${y},boxblur=luma_radius=${used}:luma_power=3:chroma_radius=${chroma}:chroma_power=3`;
    } else if (args.style === 'pixelate') {
      const bw = Math.max(1, Math.round(w / strength)), bh = Math.max(1, Math.round(h / strength));
      patch = `crop=${w}:${h}:${x}:${y},scale=${bw}:${bh}:flags=area,scale=${w}:${h}:flags=neighbor`;
    } else patch = `crop=${w}:${h}:${x}:${y},drawbox=x=0:y=0:w=${w}:h=${h}:color=black:t=fill`;
    const graph = `[0:v:0]${evenCrop(src).concat('setsar=1').join(',')},split[base][copy];[copy]${patch}[patch];[base][patch]overlay=${x}:${y}${between(span.start, span.end, src.duration)}[v]`;
    const bytes = await renderGraph(platform, { inputs: [{ name: src.name, bytes: src.file.bytes }], graph, video: '[v]', audio: src.info.audio ? '0:a:0' : null, format: args.format, crf: args.crf });
    return done(src, args.style === 'black' ? 'covered' : 'blurred', args.format, bytes,
      [`${args.style === 'blur' ? `Blurred (radius ${used})` : args.style === 'pixelate' ? `Pixelated (${strength}-pixel blocks)` : 'Covered in black'} the ${dims(w, h)} area at (${x}, ${y}), ${span.whole ? 'for the whole video' : `from ${clock(span.start)} to ${clock(span.end)}`}.`],
      { width: W, height: H, rect: { x, y, width: w, height: h }, style: args.style, strength: used });
  },
};

// Colour filters

const LOOKS: Record<string, { filters: string[]; label: string }> = {
  none: { filters: [], label: 'no look' },
  grayscale: { filters: ['hue=s=0'], label: 'black and white' },
  sepia: { filters: ['colorchannelmixer=rr=0.393:rg=0.769:rb=0.189:gr=0.349:gg=0.686:gb=0.168:br=0.272:bg=0.534:bb=0.131'], label: 'sepia' },
  invert: { filters: ['negate'], label: 'inverted colours' },
  vintage: { filters: ['curves=preset=vintage', 'vignette=angle=PI/5'], label: 'faded colours and dark corners' },
  warm: { filters: ['colorbalance=rs=0.08:gs=0.02:bs=-0.08:rm=0.06:bm=-0.06'], label: 'warm' },
  cool: { filters: ['colorbalance=rs=-0.08:bs=0.08:rm=-0.05:bm=0.06'], label: 'cool' },
  vivid: { filters: ['eq=saturation=1.5:contrast=1.1'], label: 'vivid' },
  'high-contrast': { filters: ['eq=contrast=1.6'], label: 'high contrast' },
  vignette: { filters: ['vignette=angle=PI/4'], label: 'dark corners' },
};

/** "sepia", or "vintage (faded colours and dark corners)" when the label says more than the name. */
const lookName = (key: string) => (LOOKS[key]!.label === key.replace(/-/g, ' ') ? key : `${key} (${LOOKS[key]!.label})`);

export const videoFilters: Engine = {
  id: 'video-filters',
  outputsFiles: true,
  params: {
    input: inputParam,
    look: { type: 'enum', values: Object.keys(LOOKS), default: 'grayscale', description: `A colour look: ${Object.keys(LOOKS).map(lookName).join(', ')}.` },
    brightness: { type: 'number', default: 0, description: 'Brightness change, -1 to 1 (0.1 is a little brighter). Applied after the look.' },
    contrast: { type: 'number', default: 1, description: 'Contrast, 0 to 3 (1 unchanged).' },
    saturation: { type: 'number', default: 1, description: 'Colour strength, 0 to 3 (0 is grey, 1 unchanged).' },
    gamma: { type: 'number', default: 1, description: 'Gamma, 0.1 to 4 (above 1 lifts the shadows).' },
    format: formatParam,
    crf: crfParam,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const look = LOOKS[args.look]!;
    const b = checkNumber(args.brightness, -1, 1, 'brightness'), c = checkNumber(args.contrast, 0, 3, 'contrast');
    const s = checkNumber(args.saturation, 0, 3, 'saturation'), g = checkNumber(args.gamma, 0.1, 4, 'gamma');
    const adjust = b !== 0 || c !== 1 || s !== 1 || g !== 1 ? [`eq=brightness=${num(b)}:contrast=${num(c)}:saturation=${num(s)}:gamma=${num(g)}`] : [];
    if (look.filters.length === 0 && adjust.length === 0) throw new ToolError('Pick a look or change brightness, contrast, saturation or gamma');
    const bytes = await render(platform, src, { vf: [...evenCrop(src), ...look.filters, ...adjust, 'format=yuv420p'], format: args.format, crf: args.crf });
    const [w, h] = shown(src);
    const changes = [b && `brightness ${b > 0 ? '+' : ''}${num(b)}`, c !== 1 && `contrast x${num(c)}`, s !== 1 && `saturation x${num(s)}`, g !== 1 && `gamma ${num(g)}`].filter(Boolean);
    return done(src, args.look === 'none' ? 'adjusted' : args.look, args.format, bytes, [`Look: ${args.look === 'none' ? look.label : lookName(args.look)}${changes.length ? `; ${changes.join(', ')}` : ''}.`], { width: w, height: h, look: args.look, brightness: b, contrast: c, saturation: s, gamma: g });
  },
};

// Frame rate

/** Decimal NTSC rates and the whole rate they are 1000/1001 of. */
const NTSC_RATES: Record<string, number> = { '23.976': 24, '23.98': 24, '29.97': 30, '47.952': 48, '59.94': 60, '119.88': 120 };

export const videoFps: Engine = {
  id: 'video-fps',
  outputsFiles: true,
  params: {
    input: inputParam,
    fps: { type: 'number', required: true, description: 'New frame rate, 1 to 120 (such as 24, 25, 30 or 60). 23.976, 29.97, 59.94 and 119.88 give the exact NTSC rates (30000/1001 and so on). The length stays the same.' },
    method: { type: 'enum', values: ['drop', 'blend'], default: 'drop', description: 'drop repeats or drops whole frames (sharp, can judder); blend mixes neighbouring frames for smoother motion.' },
    format: formatParam,
    crf: crfParam,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const fps = checkNumber(args.fps, 1, 120, 'fps');
    // The NTSC rates people type as decimals are really n x 1000/1001.
    const ntsc = NTSC_RATES[String(fps)];
    const exact = ntsc ? ntsc / 1.001 : fps;
    const before = src.video.frameRate;
    if (before && Math.abs(before - exact) < 0.005) throw new ToolError(`The video is already ${num(round3(before))} fps, so nothing would change`);
    const rate = ntsc ? `${ntsc * 1000}/1001` : num(fps);
    const filter = args.method === 'blend' ? `framerate=fps=${rate}` : `fps=${rate}`;
    const bytes = await render(platform, src, { vf: [...evenCrop(src), filter], format: args.format, crf: args.crf });
    return done(src, `${num(fps)}fps`, args.format, bytes, [`${before ? `${num(round3(before))} fps` : 'The video'} became ${num(fps)} fps${ntsc ? ` (${rate}, the NTSC rate)` : ''} by ${args.method === 'blend' ? 'blending neighbouring frames' : 'repeating or dropping frames'}; the length is unchanged (about ${Math.round(src.duration * exact)} frames).`],
      { fps, rate, before, method: args.method });
  },
};

// Sound of a video: volume and timing

/** Copy the video stream and re-encode the sound through some filters, in the same kind of file. */
async function reaudio(platform: Platform, src: Loaded, filters: string[]) {
  const ext = /\.([a-z0-9]+)$/i.exec(src.file.name)?.[1]?.toLowerCase() ?? '';
  const container = ['mp4', 'mov', 'm4v', 'mkv', 'webm'].includes(ext) ? ext : 'mkv';
  // WebM holds Opus; the others get AAC, which they all carry.
  const codec = container === 'webm' ? opus(160) : ['-c:a', 'aac', '-b:a', '192k'];
  const out = `out.${container}`;
  const files = await ffmpeg(platform, [{ name: src.name, bytes: src.file.bytes }], [[
    ...input(src.name), '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy', '-af', filters.join(','), ...codec, '-sn', '-dn',
    ...(['mp4', 'mov', 'm4v'].includes(container) ? ['-movflags', '+faststart'] : []), ...CLEAN, out,
  ]]);
  const mime = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska' }[container]!;
  return { bytes: only(files, out), container, mime };
}

export const videoVolume: Engine = {
  id: 'video-volume',
  outputsFiles: true,
  params: {
    input: inputParam,
    volumeDb: { type: 'number', default: 6, description: 'Gain in decibels, -60 to +40 (6 dB is about twice the amplitude). Raising loud sound can clip; limit prevents that.' },
    limit: { type: 'boolean', default: true, description: 'Hold peaks just under full scale after the gain, so a boost does not distort.' },
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    if (!src.info.audio) throw new ToolError(`${src.file.name} has no sound to make louder or quieter`);
    const gain = checkNumber(args.volumeDb, -60, 40, 'volumeDb');
    if (gain === 0) throw new ToolError('volumeDb is 0, so nothing would change');
    const made = await reaudio(platform, src, [`volume=${num(gain)}dB`, ...(args.limit && gain > 0 ? ['alimiter=limit=0.95:level=0:attack=5:release=50'] : [])]);
    const file: FileData = { name: `${stem(src.file.name)}-volume.${made.container}`, type: made.mime, bytes: made.bytes };
    return {
      text: `${file.name}: ${size(file.bytes.length)}.\nSound ${gain > 0 ? 'raised' : 'lowered'} by ${num(Math.abs(gain))} dB${args.limit && gain > 0 ? ', peaks held under full scale' : ''}; the ${src.video.codec} video was copied unchanged.`,
      data: { name: file.name, volumeDb: gain, limited: Boolean(args.limit && gain > 0) },
      files: [file],
    };
  },
};

export const audioSync: Engine = {
  id: 'audio-sync',
  outputsFiles: true,
  params: {
    input: inputParam,
    offsetMs: { type: 'number', required: true, description: 'Move the sound by this many milliseconds, -10000 to 10000: positive makes it later (use when the sound comes before the lips move), negative earlier.' },
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    if (!src.info.audio) throw new ToolError(`${src.file.name} has no sound to move`);
    const offset = Math.round(checkNumber(args.offsetMs, -10000, 10000, 'offsetMs'));
    if (offset === 0) throw new ToolError('offsetMs is 0, so nothing would change');
    if (Math.abs(offset) / 1000 >= src.duration) throw new ToolError(`${offset} ms is longer than the ${num(round3(src.duration))} s video`);
    // Later: silence goes in front. Earlier: the start is cut and silence fills the end. The length stays the same either way.
    const filters = offset > 0
      ? [`adelay=delays=${offset}:all=1`, `atrim=end=${num(src.duration)}`]
      : [`atrim=start=${num(-offset / 1000)}`, 'asetpts=PTS-STARTPTS', `apad=whole_dur=${num(src.duration)}`, `atrim=end=${num(src.duration)}`];
    const made = await reaudio(platform, src, filters);
    const file: FileData = { name: `${stem(src.file.name)}-synced.${made.container}`, type: made.mime, bytes: made.bytes };
    // One frame of this video is the natural step to try next.
    const fps = src.video.frameRate && src.video.frameRate >= 1 ? src.video.frameRate : 25;
    return {
      text: `${file.name}: ${size(file.bytes.length)}.\nThe sound now plays ${Math.abs(offset)} ms ${offset > 0 ? 'later' : 'earlier'}; the ${src.video.codec} video was copied unchanged. Try steps of ${Math.round(1000 / fps)} ms (one frame at ${num(Math.round(fps * 100) / 100)} fps) until the lips match.`,
      data: { name: file.name, offsetMs: offset },
      files: [file],
    };
  },
};

// Strip metadata

export const videoStripMetadata: Engine = {
  id: 'video-strip-metadata',
  outputsFiles: true,
  params: { input: inputParam },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const ext = /\.([a-z0-9]+)$/i.exec(src.file.name)?.[1]?.toLowerCase() ?? '';
    const container = ['mp4', 'mov', 'm4v', 'mkv', 'webm'].includes(ext) ? ext : src.info.container.includes('mp4') ? 'mp4' : src.info.container.includes('matroska') ? 'mkv' : 'mkv';
    const out = `out.${container}`;
    // Picture, sound and subtitles are kept: a phone's data and timed-metadata tracks can hold the location too.
    // Subtitles are copied when the container can hold them as they are, with only their language tag left.
    const mp4 = ['mp4', 'mov', 'm4v'].includes(container);
    const fits = (codec: string) => container === 'mkv' || (container === 'webm' ? codec === 'webvtt' : mp4 && codec === 'mov_text');
    const subtitles = src.info.streams.filter((s) => s.type === 'subtitle');
    const keptSubs = subtitles.filter((s) => fits(s.codec));
    const lostSubs = subtitles.filter((s) => !fits(s.codec));
    const languages = keptSubs.flatMap((s, i) => (s.language && /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(s.language) ? [`-metadata:s:s:${i}`, `language=${s.language}`] : []));
    const files = await ffmpeg(platform, [{ name: src.name, bytes: src.file.bytes }], [[
      ...input(src.name), '-map', '0:v', '-map', '0:a?', ...keptSubs.flatMap((s) => ['-map', `0:${s.index}`]), '-c', 'copy', ...(keptSubs.length ? [] : ['-sn']), '-dn',
      '-map_metadata', '-1', '-map_metadata:s', '-1', '-map_chapters', '-1', '-metadata', 'creation_time=', '-metadata:s', 'handler_name=', ...languages,
      ...(mp4 ? ['-movflags', '+faststart'] : []), '-fflags', '+bitexact', out,
    ]]);
    const mime = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska' }[container]!;
    const file: FileData = { name: `${stem(src.file.name)}-clean.${container}`, type: mime, bytes: only(files, out) };
    const after = await probe(platform, file);
    const ignore = /^(major_brand|minor_version|compatible_brands|encoder)$/i;
    const removed = Object.keys(src.info.tags).filter((k) => !ignore.test(k));
    const left = Object.keys(after.tags).filter((k) => !ignore.test(k));
    const dropped = src.info.streams.length - after.streams.length;
    const otherDropped = dropped - lostSubs.length;
    const location = removed.filter((k) => /location|gps|xyz/i.test(k));
    const track = (s: (typeof subtitles)[number]) => `${s.language ? `${s.language} ` : ''}subtitle track${s.title ? ` "${s.title}"` : ''} (${s.codec})`;
    return {
      text: [
        `${file.name}: ${size(file.bytes.length)}, ${keptSubs.length ? `picture, sound and ${keptSubs.length === 1 ? 'the subtitle track' : `${keptSubs.length} subtitle tracks`}` : 'picture and sound'} copied unchanged.`,
        removed.length ? `Removed ${removed.length} tag${removed.length === 1 ? '' : 's'}: ${removed.join(', ')}.` : 'There were no container tags to remove.',
        ...(location.length ? [`Location data was among them (${location.join(', ')}).`] : []),
        ...(lostSubs.length ? [`Left out the ${lostSubs.map(track).join(', the ')}: an ${container.toUpperCase()} file cannot hold ${lostSubs.length === 1 ? 'it' : 'them'} as copied. Extract Subtitles can save ${lostSubs.length === 1 ? 'it' : 'them'} from the original first.`] : []),
        ...(otherDropped > 0 ? [`Left out ${otherDropped} other stream${otherDropped === 1 ? '' : 's'} (data or timed metadata).`] : []),
        left.length ? `Still present: ${left.join(', ')}.` : 'No tags are left.',
        ...(src.video.rotation ? [`The ${src.video.rotation}-degree display rotation was kept, so it still plays upright.`] : []),
      ].join('\n'),
      data: { name: file.name, removed, left, location: location.length > 0, streamsDropped: Math.max(0, dropped), subtitlesKept: keptSubs.length, subtitlesDropped: lostSubs.length },
      files: [file],
    };
  },
};

// Several videos in one frame

export const videoCollage: Engine = {
  id: 'video-collage',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, required: true, accept: VIDEO_ACCEPT, description: 'Two to four videos, in order: left to right, or top to bottom, or across then down for a grid.' },
    layout: { type: 'enum', values: ['side-by-side', 'stacked', 'grid'], default: 'side-by-side', description: 'side-by-side in a row, stacked in a column, or grid (2 x 2; a missing fourth is black).' },
    height: { type: 'number', default: 0, description: 'Height of each tile in pixels (16 to 2160); 0 uses the smallest of the videos. Widths follow each video\'s shape (grid tiles are all the first video\'s shape).' },
    gap: { type: 'number', default: 0, description: 'Space between tiles in pixels (0 to 64), filled with black.' },
    length: { type: 'enum', values: ['shortest', 'longest'], default: 'shortest', description: 'Stop with the shortest video, or run to the longest with the others holding their last frame.' },
    audio: { type: 'enum', values: ['first', 'mix', 'none'], default: 'first', description: 'Sound from the first video, all of them mixed, or none.' },
    format: formatParam,
    crf: crfParam,
  },
  async run(args, platform) {
    const list = args.inputs as FileData[];
    if (list.length < 2 || list.length > 4) throw new ToolError('Give between 2 and 4 videos');
    checkInputs(list);
    const srcs: Loaded[] = [];
    for (const [i, file] of list.entries()) { const s = await load(platform, file); s.name = jobName(file, i); srcs.push(s); }
    const fps = srcs[0]!.video.frameRate ?? 30;
    const gap = Math.round(checkNumber(args.gap, 0, 64, 'gap'));
    const th = even(Number(args.height) ? checkNumber(args.height, 16, 2160, 'height') : Math.min(...srcs.map((s) => s.video.displayHeight)));
    const ratio = (s: Loaded) => s.video.displayWidth / s.video.displayHeight;
    const grid = args.layout === 'grid';
    const stacked = args.layout === 'stacked';
    // Side by side shares a height; stacked shares a width; grid cells are all one size.
    const tw = even(stacked || grid ? th * ratio(srcs[0]!) : 0);
    const tiles = srcs.map((s) => (stacked || grid ? [tw, grid ? th : even(tw / ratio(s))] : [even(th * ratio(s)), th]) as [number, number]);
    const lengths = srcs.map((s) => s.duration);
    const duration = args.length === 'longest' ? Math.max(...lengths) : Math.min(...lengths);
    const parts: string[] = [];
    srcs.forEach((s, i) => {
      const [w, h] = tiles[i]!;
      const hold = args.length === 'longest' && s.duration < duration ? `,tpad=stop_mode=clone:stop_duration=${num(duration - s.duration + 0.1)}` : '';
      parts.push(`[${i}:v:0]fps=${num(fps)},scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1${hold},trim=end=${num(duration)},setpts=PTS-STARTPTS[t${i}]`);
    });
    let labels = srcs.map((_, i) => `[t${i}]`).join('');
    let count = srcs.length;
    if (grid && count === 3) { parts.push(`color=c=black:s=${tw}x${th}:r=${num(fps)}:d=${num(duration)}[t3]`); labels += '[t3]'; count = 4; }
    let layout: string, W: number, H: number;
    if (grid) {
      const cells = count === 2 ? ['0_0', `w0+${gap}_0`] : ['0_0', `w0+${gap}_0`, `0_h0+${gap}`, `w0+${gap}_h0+${gap}`];
      layout = cells.join('|');
      W = count === 2 ? tw * 2 + gap : tw * 2 + gap; H = count === 2 ? th : th * 2 + gap;
    } else if (stacked) {
      layout = tiles.map((_, i) => `0_${i === 0 ? '0' : tiles.slice(0, i).map((_, j) => `h${j}`).join('+') + `+${gap * i}`}`).join('|');
      W = tw; H = tiles.reduce((a, [, h]) => a + h, 0) + gap * (tiles.length - 1);
    } else {
      layout = tiles.map((_, i) => `${i === 0 ? '0' : tiles.slice(0, i).map((_, j) => `w${j}`).join('+') + `+${gap * i}`}_0`).join('|');
      W = tiles.reduce((a, [w]) => a + w, 0) + gap * (tiles.length - 1); H = th;
    }
    parts.push(`${labels}xstack=inputs=${count}:layout=${layout}:fill=black${args.length === 'shortest' ? ':shortest=1' : ''}[v]`);
    const withSound = srcs.map((s, i) => (s.info.audio ? i : -1)).filter((i) => i >= 0);
    let audio: string | null = null;
    if (args.audio === 'first' && srcs[0]!.info.audio) { parts.push(`[0:a:0]atrim=end=${num(duration)}[a]`); audio = '[a]'; }
    if (args.audio === 'mix' && withSound.length) {
      if (withSound.length === 1) parts.push(`[${withSound[0]}:a:0]atrim=end=${num(duration)}[a]`);
      else parts.push(`${withSound.map((i) => `[${i}:a:0]`).join('')}amix=inputs=${withSound.length}:duration=longest:normalize=1,atrim=end=${num(duration)}[a]`);
      audio = '[a]';
    }
    const bytes = await renderGraph(platform, { inputs: srcs.map((s) => ({ name: s.name, bytes: s.file.bytes })), graph: parts.join(';'), video: '[v]', audio, format: args.format, crf: args.crf, extra: ['-t', num(duration)] });
    // Say why a collage is silent when sound was asked for.
    const silent = audio || args.audio === 'none' ? [] : withSound.length === 0 ? ['None of the videos has sound, so the collage is silent.']
      : [`The first video has no sound, so the collage is silent; choose mix to use the sound of the ${withSound.length === 1 ? `${ordinal(withSound[0]!)} video` : 'others'}.`];
    return done(srcs[0]!, args.layout, args.format, bytes,
      [`${srcs.length} videos ${grid ? 'in a 2 x 2 grid' : stacked ? 'stacked' : 'side by side'}, ${dims(W, H)}, ${num(round3(duration))} s (the ${args.length}), sound ${audio ? (args.audio === 'mix' ? (withSound.length < srcs.length ? (withSound.length === 1 ? `from the ${ordinal(withSound[0]!)} video, the only one with any` : `mixed from the ${withSound.length} videos that have it`) : 'mixed from all') : 'from the first') : 'none'}.`, ...silent],
      { width: W, height: H, tiles: tiles.map(([w, h]) => ({ width: w, height: h })), duration: round3(duration), mute: !audio });
  },
};

const ordinal = (i: number) => ['first', 'second', 'third', 'fourth'][i] ?? `number ${i + 1}`;

const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;

export const pictureInPicture: Engine = {
  id: 'picture-in-picture',
  outputsFiles: true,
  params: {
    input: MEDIA_PARAM('The main video, such as a screen recording. The result has its size and length.', VIDEO_ACCEPT),
    inset: MEDIA_PARAM('The small video to put in a corner, such as a webcam.', VIDEO_ACCEPT),
    corner: { type: 'enum', values: CORNERS, default: 'bottom-right', description: 'Which corner the inset sits in.' },
    size: { type: 'number', default: 30, description: 'Inset width as a percentage of the main video\'s width (5 to 60).' },
    margin: { type: 'number', default: 3, description: 'Space between the inset and the edges, as a percentage of the main width (0 to 20).' },
    border: { type: 'number', default: 2, description: 'White border round the inset in pixels (0 to 20).' },
    start: { type: 'number', default: 0, description: 'Seconds into the main video when the inset starts playing.' },
    audio: { type: 'enum', values: ['main', 'inset', 'both'], default: 'main', description: 'Sound from the main video, the inset, or both mixed.' },
    format: formatParam,
    crf: crfParam,
  },
  async run(args, platform) {
    const main = await load(platform, args.input);
    const inset = await load(platform, args.inset);
    inset.name = jobName(inset.file, 1);
    checkInputs([main.file, inset.file]);
    const [W, H] = shown(main);
    const pct = checkNumber(args.size, 5, 60, 'size');
    const margin = Math.round((W * checkNumber(args.margin, 0, 20, 'margin')) / 100);
    const border = Math.round(checkNumber(args.border, 0, 20, 'border'));
    const start = checkNumber(args.start, 0, main.duration, 'start');
    const iw = even((W * pct) / 100);
    const ih = even((iw * inset.video.displayHeight) / inset.video.displayWidth);
    const bw = iw + border * 2, bh = ih + border * 2;
    if (bw > W || bh > H) throw new ToolError('The inset would be larger than the main video; lower size');
    const right = args.corner.endsWith('right'), bottom = args.corner.startsWith('bottom');
    const x = right ? W - bw - margin : margin, y = bottom ? H - bh - margin : margin;
    const delay = start > 0 ? `,setpts=PTS-STARTPTS+${num(start)}/TB` : '';
    const graph = [
      `[0:v:0]${evenCrop(main).concat('setsar=1').join(',')}[main]`,
      `[1:v:0]scale=${iw}:${ih}:flags=lanczos,setsar=1${border ? `,pad=${bw}:${bh}:${border}:${border}:color=white` : ''}${delay}[pip]`,
      // eof_action=pass: when the inset ends, the main video carries on alone.
      `[main][pip]overlay=${x}:${y}:eof_action=pass[v]`,
    ];
    let audio: string | null = null;
    if (args.audio === 'main' && main.info.audio) audio = '0:a:0';
    else if (args.audio === 'inset' && inset.info.audio) { graph.push(`[1:a:0]${start > 0 ? `adelay=delays=${Math.round(start * 1000)}:all=1,` : ''}apad,atrim=end=${num(main.duration)}[a]`); audio = '[a]'; }
    else if (args.audio === 'both' && (main.info.audio || inset.info.audio)) {
      if (main.info.audio && inset.info.audio) graph.push(`[1:a:0]${start > 0 ? `adelay=delays=${Math.round(start * 1000)}:all=1,` : ''}anull[ia];[0:a:0][ia]amix=inputs=2:duration=first:normalize=0[a]`);
      else graph.push(`[${main.info.audio ? 0 : 1}:a:0]anull[a]`);
      audio = '[a]';
    }
    const bytes = await renderGraph(platform, {
      inputs: [{ name: main.name, bytes: main.file.bytes }, { name: inset.name, bytes: inset.file.bytes }],
      graph: graph.join(';'), video: '[v]', audio, format: args.format, crf: args.crf, extra: ['-t', num(main.duration)],
    });
    // Say why the result is silent, or which sound was used when only one of both has any.
    const other = args.audio === 'main' ? 'inset' : 'main';
    const soundNote = audio
      ? args.audio === 'both' && !(main.info.audio && inset.info.audio) ? [`The ${main.info.audio ? 'inset' : 'main'} video has no sound, so only the ${main.info.audio ? 'main' : 'inset'} video's sound is used.`] : []
      : args.audio === 'both' || !(other === 'main' ? main.info.audio : inset.info.audio) ? ['Neither video has sound, so the result is silent.']
        : [`The ${args.audio} video has no sound, so the result is silent; choose ${other} or both to use the ${other} video's sound.`];
    return done(main, 'pip', args.format, bytes,
      [`${inset.file.name} at ${dims(iw, ih)} in the ${args.corner.replace('-', ' ')} corner (at ${x}, ${y})${start ? `, from ${clock(start)}` : ''}; ${dims(W, H)}, sound from ${audio ? (args.audio === 'both' ? (main.info.audio && inset.info.audio ? 'both' : main.info.audio ? 'the main video' : 'the inset video') : `the ${args.audio} video`) : 'neither'}.`, ...soundNote],
      { width: W, height: H, inset: { x, y, width: iw, height: ih }, mute: !audio });
  },
};

// Boomerang

export const videoBoomerang: Engine = {
  id: 'video-boomerang',
  outputsFiles: true,
  params: {
    input: inputParam,
    start: { type: 'string', default: '', description: 'Where the clip starts: seconds or a time code. Empty means the beginning.' },
    end: { type: 'string', default: '', description: 'Where it stops (at most 10 seconds after start). Empty means the end.' },
    loops: { type: 'number', default: 3, description: 'How many times it plays forwards and back (1 to 10).' },
    speed: { type: 'number', default: 1.5, description: 'Playback speed, 0.5 to 4; boomerangs usually run a little fast.' },
    format: formatParam,
    crf: crfParam,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const { start, end } = range(args.start, args.end, src.duration);
    if (end - start > 10) throw new ToolError(`A boomerang clip can be at most 10 s (every frame is held in memory to play it backwards); this one is ${num(round3(end - start))} s`);
    const loops = Math.round(checkNumber(args.loops, 1, 10, 'loops'));
    const speed = checkNumber(args.speed, 0.5, 4, 'speed');
    const fps = src.video.frameRate ?? 30;
    // Forwards and back needs a few frames; a start in the last frame or two leaves nothing to play.
    const shortest = Math.max(0.2, 3 / fps);
    if (end - start < shortest) throw new ToolError(`The clip from ${clock(start)} to ${clock(end)} is too short for a boomerang; pick a start at least ${num(round3(shortest))} s before the end`);
    const [w, h] = shown(src);
    const n = loops * 2;
    const clean = `${evenCrop(src).concat('setsar=1').join(',')}`;
    // Each backwards run drops its first frame (the forward run's last), and each later forward run its first, so nothing stalls.
    const runs = Array.from({ length: n }, (_, i) => (i % 2 === 0 ? `[c${i}]${i === 0 ? 'null' : 'trim=start_frame=1'},setpts=N/(${num(fps)}*TB)[r${i}]` : `[c${i}]reverse,trim=start_frame=1,setpts=N/(${num(fps)}*TB)[r${i}]`));
    const graph = [
      `[0:v:0]trim=start=${num(start)}:end=${num(end)},setpts=PTS-STARTPTS,${clean},split=${n}${Array.from({ length: n }, (_, i) => `[c${i}]`).join('')}`,
      ...runs,
      // Back to the source rate with the fps filter, which goes by the new times. Output -r went by the frames'
      // own durations, which setpts leaves at the source's, and held the first frames at speeds other than 1.
      `${Array.from({ length: n }, (_, i) => `[r${i}]`).join('')}concat=n=${n}:v=1:a=0,setpts=PTS/${num(speed)},fps=${num(fps)}[v]`,
    ].join(';');
    const bytes = await renderGraph(platform, { inputs: [{ name: src.name, bytes: src.file.bytes }], graph, video: '[v]', audio: null, format: args.format, crf: args.crf });
    if (!(await hasVideo(platform, `out.${args.format}`, args.format, bytes))) throw new ToolError(`No video could be made from ${clock(start)} to ${clock(end)}: there are no frames there to play`);
    const clip = end - start;
    return done(src, 'boomerang', args.format, bytes, [`${num(round3(clip))} s played forwards and back ${loops} time${loops === 1 ? '' : 's'} at ${num(speed)}x: about ${num(round3((clip * n) / speed))} s, no sound.`],
      { width: w, height: h, loops, speed, duration: round3((clip * n) / speed), mute: true });
  },
};

// Denoise

const DENOISE: Record<string, string> = { light: 'hqdn3d=2:1.5:3:2.25', medium: 'hqdn3d=4:3:6:4.5', strong: 'hqdn3d=8:6:12:9' };

export const videoDenoise: Engine = {
  id: 'video-denoise',
  outputsFiles: true,
  params: {
    input: inputParam,
    strength: { type: 'enum', values: Object.keys(DENOISE), default: 'medium', description: 'light, medium or strong. Stronger removes more grain from dark or low-light video but can smear fine detail.' },
    format: formatParam,
    crf: crfParam,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const bytes = await render(platform, src, { vf: [...evenCrop(src), DENOISE[args.strength]!], format: args.format, crf: args.crf });
    return done(src, 'denoised', args.format, bytes, [`Denoised (${args.strength}) with FFmpeg's hqdn3d, which smooths grain within each frame and from frame to frame.`], { strength: args.strength });
  },
};

// Animated WebP

export const videoToWebp: Engine = {
  id: 'video-to-webp',
  outputsFiles: true,
  params: {
    input: inputParam,
    start: { type: 'string', default: '', description: 'Where the animation starts: seconds or a time code. Empty means the beginning.' },
    end: { type: 'string', default: '', description: 'Where it stops (at most 30 s after start). Empty means the end.' },
    fps: { type: 'number', default: 12, description: 'Frames per second, 1 to 30.' },
    width: { type: 'number', default: 480, description: 'Width in pixels (16 to 1280), keeping the shape; never wider than the video.' },
    quality: { type: 'number', default: 75, description: 'WebP quality, 1 to 100.' },
    loop: { type: 'boolean', default: true, description: 'Loop forever; off plays once.' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const src = await load(platform, args.input);
    const { start, end } = range(args.start, args.end, src.duration);
    if (end - start > 30) throw new ToolError(`An animated WebP can be at most 30 s here; this one would be ${num(round3(end - start))} s`);
    const fps = checkNumber(args.fps, 1, 30, 'fps');
    const quality = checkNumber(args.quality, 1, 100, 'quality');
    const W = src.video.displayWidth, H = src.video.displayHeight;
    const w = Math.min(W, Math.round(checkNumber(args.width, 16, 1280, 'width')));
    const h = Math.max(1, Math.round((w * H) / W));
    checkSize(w, h);
    const expected = Math.ceil((end - start) * fps - 1e-9);
    if (expected * w * h > 150_000_000) throw new ToolError(`${expected} frames of ${dims(w, h)} are too many; lower fps, width or the length`);
    // Frames come out of FFmpeg as raw RGBA and are put together as WebP here.
    const files = await ffmpeg(platform, [{ name: src.name, bytes: src.file.bytes }], [[
      ...input(src.name, start ? ['-ss', num(start)] : []), '-t', num(end - start), '-map', '0:v:0',
      '-vf', `fps=${num(fps)},scale=${w}:${h}:flags=lanczos,setsar=1,format=rgba`, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'frames.rgba',
    ]]);
    const raw = only(files, 'frames.rgba');
    const frameBytes = w * h * 4;
    const count = Math.floor(raw.length / frameBytes);
    if (count < 1) throw new ToolError('No frames could be read from this part of the video');
    const delay = 1000 / fps;
    const frames = Array.from({ length: count }, (_, i) => ({
      raster: { width: w, height: h, data: new Uint8ClampedArray(raw.buffer, raw.byteOffset + i * frameBytes, frameBytes) },
      // Whole milliseconds that add up to the right total.
      delay: Math.round((i + 1) * delay) - Math.round(i * delay),
    }));
    const bytes = await encodeWebpAnimation(w, h, frames, args.loop ? 0 : 1, quality / 100, graphics);
    const file: FileData = { name: `${stem(src.file.name)}.webp`, type: 'image/webp', bytes };
    return {
      text: `${file.name}: ${dims(w, h)} animated WebP, ${count} frames at ${num(fps)} fps, ${args.loop ? 'loops forever' : 'plays once'}, quality ${num(quality)}, ${size(bytes.length)}.\nFrom ${clock(start)} to ${clock(end)}.`,
      data: { name: file.name, width: w, height: h, frames: count, fps, start, end },
      files: [file],
    };
  },
};

// Audiogram

/** showwaves modes: its "line" draws a vertical stroke per sample (bars here); "p2p" joins the samples (a line). */
const WAVE_STYLES: Record<string, string> = { filled: 'cline', line: 'p2p', dots: 'point', bars: 'line' };

/** The frame of each audiogram shape, in pixels. */
const AUDIOGRAM_SIZES = { square: [1080, 1080], portrait: [1080, 1920], landscape: [1920, 1080] } as const;

export const audiogram: Engine = {
  id: 'audiogram',
  outputsFiles: true,
  params: {
    audio: MEDIA_PARAM('The sound: a podcast clip, a song or a voice note (or a video, whose soundtrack is used).', AUDIO_ACCEPT),
    image: { type: 'file', accept: IMAGE_ACCEPT, description: 'A background picture, such as cover art. Leave it out for a plain colour.' },
    title: { type: 'text', default: '', description: 'Text shown at the top, such as the episode name and a quote.' },
    shape: { type: 'enum', values: ['square', 'portrait', 'landscape', 'custom'], default: 'square', description: 'square 1080 x 1080, portrait 1080 x 1920, landscape 1920 x 1080, or custom (width and height).', valueLabels: { ...Object.fromEntries(Object.entries(AUDIOGRAM_SIZES).map(([key, [width, height]]) => [key, labelWith(key, `${width} × ${height}`)])), custom: 'Custom size' }, hint: 'Video size in pixels, or custom (width and height).' },
    width: { type: 'number', default: 1080, description: 'For custom: width in pixels (64 to 3840, made even).' },
    height: { type: 'number', default: 1080, description: 'For custom: height in pixels (64 to 3840, made even).' },
    style: { type: 'enum', values: Object.keys(WAVE_STYLES), default: 'filled', description: 'How the waveform is drawn: filled, line, dots or bars.' },
    color: { type: 'string', default: '#ffffff', description: 'Waveform and title colour as #rrggbb or #rgb.' },
    background: { type: 'string', default: '#1d2b53', description: 'Background colour as #rrggbb when there is no picture.' },
    start: { type: 'string', default: '', description: 'Where the clip starts: seconds or a time code. Empty means the beginning.' },
    end: { type: 'string', default: '', description: 'Where it stops (at most 10 minutes after start). Empty means the end.' },
    fps: { type: 'number', default: 25, description: 'Frames per second, 10 to 60.' },
  },
  async run(args, platform) {
    checkInputs(args.image ? [args.audio, args.image] : [args.audio]);
    const info = await probe(platform, args.audio);
    const { duration: total } = needAudio(info, args.audio.name);
    const { start, end } = range(args.start, args.end, total);
    const length = end - start;
    if (length > 600) throw new ToolError(`An audiogram can be at most 10 minutes; this one would be ${num(round3(length))} s`);
    const preset = (AUDIOGRAM_SIZES as Record<string, readonly [number, number]>)[args.shape];
    const [w, h]: readonly [number, number] = preset ?? [even(checkNumber(args.width, 64, 3840, 'width')), even(checkNumber(args.height, 64, 3840, 'height'))];
    const fps = checkNumber(args.fps, 10, 60, 'fps');
    const wave = hexColor(args.color, 'color');
    const back = hexColor(args.background, 'background');
    const title = String(args.title).trim();
    if (title.length > 300) throw new ToolError('Keep the title under 300 characters');
    const waveH = even(h * 0.3);
    const name = jobName(args.audio);
    const inputs: GraphJob['inputs'] = [{ name, bytes: args.audio.bytes, before: start ? ['-ss', num(start)] : [] }];
    const graph: string[] = [];
    if (args.image) {
      const pic = await picture(platform, args.image, 1);
      inputs.push({ name: pic.name, bytes: pic.file.bytes, raw: loopInput(pic.name, fps, length) });
      graph.push(`[1:v]${fitChain('cover', w, h, back, 'a')},format=yuv420p[bg]`);
    } else graph.push(`color=c=${back}:s=${w}x${h}:r=${num(fps)}:d=${num(length)},format=yuv420p[bg]`);
    graph.push(`[0:a:0]atrim=end=${num(length)},asetpts=PTS-STARTPTS,asplit[wa][out]`);
    // aresample lets the waveform's mono be made here: without it the mono was asked of asplit too, and with a start time the sound came out mono.
    // A line is one pixel wide, so on a large picture it is drawn smaller and scaled up to stay visible.
    const thick = args.style === 'line' ? Math.max(1, Math.round(Math.min(w, h) / 540)) : 1;
    const drawn = thick > 1 ? `showwaves=s=${Math.round(w / thick)}x${Math.round(waveH / thick)}` : `showwaves=s=${w}x${waveH}`;
    graph.push(`[wa]aresample,aformat=channel_layouts=mono,${drawn}:mode=${WAVE_STYLES[args.style]}:rate=${num(fps)}:colors=${wave}:scale=sqrt:draw=full${thick > 1 ? `,scale=${w}:${waveH}:flags=neighbor` : ''}[wave]`);
    // The background lasts exactly the clip and sets the end: ffmpeg builds differ by a frame in where the waveform stream stops.
    graph.push(`[bg][wave]overlay=0:${Math.round(h * 0.62 - waveH / 2)}:eof_action=repeat${title ? '[withwave]' : '[v]'}`);
    if (title) {
      const png = await textLayer(platform, w, h, title, { position: 'top', sizePercent: Math.max(3, Math.min(7, 140 / Math.sqrt(title.length + 10))), colour: `#${wave.slice(2)}`, box: Boolean(args.image) });
      inputs.push({ name: 'title.png', bytes: png });
      graph.push(`[withwave][${inputs.length - 1}:v]overlay=0:0[v]`);
    }
    const bytes = await renderGraph(platform, { inputs, graph: graph.join(';'), video: '[v]', audio: '[out]', format: 'mp4', crf: 23, extra: ['-r', num(fps), '-t', num(length)] });
    const file: FileData = { name: `${stem(args.audio.name)}-audiogram.mp4`, type: 'video/mp4', bytes };
    return {
      text: `${file.name}: MP4 (H.264, AAC), ${dims(w, h)}, ${num(round3(length))} s at ${num(fps)} fps, ${size(bytes.length)}.\nA ${args.style} waveform in ${args.color} over ${args.image ? args.image.name : `a ${args.background} background`}${title ? ', with the title at the top' : ''}; from ${clock(start)} to ${clock(end)} of the sound.`,
      data: { name: file.name, width: w, height: h, duration: round3(length), fps, style: args.style },
      files: [file],
    };
  },
};
