// Videos put together from other things: a soundtrack with a still picture, a
// sideways video refitted to a tall frame, and photos played as a slideshow.
// As elsewhere, every filter option is a number formatted here or a fixed word.
import type { Platform } from '../../platform.ts';
import { ToolError, type Engine, type FileData, type ToolResult } from '../../registry.ts';
import { AUDIO_ACCEPT, checkInputs, checkNumber, CLEAN, clock, ffmpeg, input, jobName, MEDIA_PARAM, num, only, size, stem } from './core.ts';
import { needAudio, probe, type MediaInfo } from './info.ts';
import { dims, done, even, inputParam, load, render, round3 } from './video.ts';

export const IMAGE_ACCEPT = ['image/png', 'image/jpeg', 'image/webp', 'image/bmp', 'image/gif', '.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif'] as const;
/** File extensions the image2 reader knows each probed picture codec by. */
const IMAGE_EXT: Record<string, string> = { png: 'png', mjpeg: 'jpg', webp: 'webp', bmp: 'bmp', gif: 'gif' };


/** "#rrggbb" (or "#rgb") as ffmpeg's 0xrrggbb. */
export function hexColor(value: unknown, what: string): string {
  const match = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(value).trim())?.[1];
  if (!match) throw new ToolError(`${what} must be #rrggbb (or the short #rgb), not "${value}"`);
  // #abc is short for #aabbcc
  const hex = match.length === 3 ? [...match].map((c) => c + c).join('') : match;
  return `0x${hex.toLowerCase()}`;
}

/** A blur radius that suits the frame and stays within what boxblur allows for 4:2:0 chroma (a quarter of the shorter side). */
const blurRadius = (w: number, h: number) => Math.max(1, Math.min(Math.floor(Math.min(w, h) / 4), Math.round(Math.min(w, h) / 20)));

export const FITS = ['blur', 'contain', 'cover'] as const;
const FIT_LABELS = { blur: 'Blur (whole picture on a blurred copy)', contain: 'Contain (whole picture on the background)', cover: 'Cover (fill, trim the edges)' } as const;

/**
 * Filters that turn one picture stream into exactly w x h: contain shows all of it on a colour,
 * blur shows all of it on a blurred, enlarged copy of itself, cover fills the frame and trims the centre.
 */
export function fitChain(fit: string, w: number, h: number, colour: string, tag = ''): string {
  const inside = `scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos`;
  const fill = `scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos,crop=${w}:${h}`;
  if (fit === 'cover') return `${fill},setsar=1`;
  if (fit === 'contain') return `${inside},pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=${colour},setsar=1`;
  const r = blurRadius(w, h);
  return `split[back${tag}][front${tag}];[back${tag}]${fill},boxblur=luma_radius=${r}:luma_power=2[blurred${tag}];[front${tag}]${inside}[fitted${tag}];[blurred${tag}][fitted${tag}]overlay=x=(main_w-overlay_w)/2:y=(main_h-overlay_h)/2,setsar=1`;
}

export interface Picture { file: FileData; name: string; width: number; height: number }

/** Probe a still picture and give it a job name whose extension tells the image reader its codec. */
export async function picture(platform: Platform, file: FileData, index: number): Promise<Picture> {
  const info = await probe(platform, file);
  const ext = info.video ? IMAGE_EXT[info.video.codec] : undefined;
  if (!info.video || !ext) throw new ToolError(`${file.name} is not a picture FFmpeg can loop; use PNG, JPEG, WebP, BMP or GIF`);
  const pic = { file, name: `in${index}.${ext}`, width: info.video.displayWidth, height: info.video.displayHeight };
  // The probe names a codec from the file name and the first bytes alone, so text or a broken
  // file can pass it with no size. Looped (-loop 1), a picture that never decodes makes ffmpeg
  // wait for a frame forever, so decode one frame first and refuse the file if that fails.
  if (!(pic.width > 0 && pic.height > 0)) throw new ToolError(`${file.name} is not a readable picture: its size could not be read; use a PNG, JPEG, WebP, BMP or GIF`);
  // A GIF is shown as its first frame, as a PNG: the image-sequence reader that loops a picture (-f image2) has no
  // GIF codec in the WebAssembly ffmpeg ("Decoder (codec none) not found"), though the GIF reader decodes it fine.
  const gif = ext === 'gif';
  const still = `in${index}-still.png`;
  let made: { name: string; bytes: Uint8Array }[];
  try {
    made = await ffmpeg(platform, [{ name: pic.name, bytes: file.bytes }], [[...input(pic.name), '-frames:v', '1', ...(gif ? ['-update', '1', still] : ['-f', 'null', '-'])]]);
  } catch (error) {
    if (error instanceof ToolError) throw new ToolError(`${file.name} is not a readable picture: ffmpeg could not decode it (damaged, cut short or not an image); use a PNG, JPEG, WebP, BMP or GIF`);
    throw error;
  }
  if (gif) return { ...pic, file: { ...file, bytes: only(made, still) }, name: still };
  return pic;
}

export const loopInput = (name: string, fps: number, seconds?: number) => input(name, ['-f', 'image2', '-loop', '1', '-framerate', num(fps), ...(seconds === undefined ? [] : ['-t', num(seconds)])]);

/** H.264 for pictures that hardly move, with a keyframe every two seconds so players can seek. */
export const stillEncoder = (fps: number, audioKbps: number, audio: boolean) => [
  '-c:v', 'libx264', '-preset', 'medium', '-tune', 'stillimage', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', num(fps), '-g', num(Math.max(1, Math.round(fps * 2))),
  ...(audio ? ['-c:a', 'aac', '-b:a', `${audioKbps}k`] : ['-an']), '-movflags', '+faststart',
];

const mp4 = (base: string, bytes: Uint8Array): FileData => ({ name: `${base}.mp4`, type: 'video/mp4', bytes });

/** Width and height asked for; 0 for both means the picture's own size, where the tool has one to keep (canKeep). */
function sizeArgs(width: number, height: number, canKeep = true): [number, number] {
  const w = checkNumber(width, 0, 3840, 'width');
  const h = checkNumber(height, 0, 3840, 'height');
  if (!canKeep && (w < 16 || h < 16)) throw new ToolError('Give a width and height of at least 16 pixels');
  if ((w === 0) !== (h === 0)) throw new ToolError('Give both width and height, or set both to 0');
  if (w !== 0 && (w < 16 || h < 16)) throw new ToolError('width and height must be at least 16 pixels');
  return [w, h];
}

// Audio and a picture to MP4

export const audioToVideo: Engine = {
  id: 'audio-to-video',
  outputsFiles: true,
  params: {
    audio: MEDIA_PARAM('The sound: an MP3, WAV, M4A, FLAC, Ogg or other audio file (or a video, whose soundtrack is used).', AUDIO_ACCEPT),
    image: { type: 'file', accept: IMAGE_ACCEPT, description: 'A still picture to show for the whole length (PNG, JPEG, WebP, BMP or GIF). Leave it out for a plain colour.' },
    fit: { type: 'enum', values: FITS, default: 'blur', description: 'How the picture fills the frame: blur (all of it, on a blurred copy of itself), contain (all of it, on the background colour) or cover (fills the frame, edges trimmed).', valueLabels: FIT_LABELS },
    background: { type: 'string', default: '#000000', description: 'Colour as #rrggbb: the whole picture when there is no image, and the bars with fit contain.' },
    width: { type: 'number', default: 1280, description: 'Video width in pixels (16 to 3840, made even). With an image, 0 for both width and height keeps the image\'s own size.' },
    height: { type: 'number', default: 720, description: 'Video height in pixels (16 to 3840, made even).' },
    audioKbps: { type: 'number', default: 192, description: 'AAC audio bit rate in kbit/s (64 to 320).' },
  },
  async run(args, platform) {
    const sound = args.audio as FileData;
    const image = args.image as FileData | undefined;
    checkInputs(image ? [sound, image] : [sound]);
    const info = await probe(platform, sound);
    const { duration } = needAudio(info, sound.name);
    if (duration > 4 * 3600) throw new ToolError(`${sound.name} is ${clock(duration)} long; the limit is 4 hours`);
    const audioKbps = Math.round(checkNumber(args.audioKbps, 64, 320, 'audioKbps'));
    const colour = hexColor(args.background, 'background');
    let [w, h] = sizeArgs(args.width, args.height);
    const pic = image ? await picture(platform, image, 1) : undefined;
    if (w === 0) {
      if (!pic) throw new ToolError('Without an image, give a width and height for the video');
      [w, h] = [pic.width, pic.height];
      if (w * h > 3840 * 2160) { const scale = Math.sqrt((3840 * 2160) / (w * h)); [w, h] = [w * scale, h * scale]; }
    }
    [w, h] = [even(w), even(h)];
    const fps = 2;
    const audioName = jobName(sound, 0);
    const inputs = [{ name: audioName, bytes: sound.bytes }, ...(pic ? [{ name: pic.name, bytes: pic.file.bytes }] : [])];
    const graph = pic ? `[1:v]${fitChain(args.fit, w, h, colour)},format=yuv420p[v]` : `color=c=${colour}:s=${w}x${h}:r=${fps},format=yuv420p[v]`;
    const files = await ffmpeg(platform, inputs, [[
      ...input(audioName), ...(pic ? loopInput(pic.name, fps) : []),
      '-filter_complex', graph, '-map', '[v]', '-map', '0:a:0', '-t', num(duration), ...stillEncoder(fps, audioKbps, true), ...CLEAN, 'out.mp4',
    ]]);
    // A video given as the sound gets a distinct name, so the download does not clash with it.
    const file = mp4(/\.mp4$/i.test(sound.name) ? `${stem(sound.name)}-video` : stem(sound.name), only(files, 'out.mp4'));
    const shown = pic ? `${image!.name} (${dims(pic.width, pic.height)}, fit ${args.fit})` : `a plain ${String(args.background).trim()} picture`;
    return {
      text: `${file.name}: MP4 (H.264, AAC ${audioKbps} kbit/s), ${dims(w, h)}, ${clock(duration)}, ${size(file.bytes.length)}.\nShows ${shown} for the whole of ${sound.name}, at ${fps} frames a second since the picture does not move.`,
      data: { name: file.name, width: w, height: h, duration: round3(duration), fps, image: pic ? image!.name : null, ...(pic ? { fit: args.fit } : {}) },
      files: [file],
    };
  },
};

// Landscape video into a tall frame

export const VERTICAL_ASPECTS = ['9:16', '4:5', '1:1'] as const;

export const videoToVertical: Engine = {
  id: 'video-to-vertical',
  outputsFiles: true,
  params: {
    input: inputParam,
    aspect: { type: 'enum', values: VERTICAL_ASPECTS, default: '9:16', description: 'Frame shape, width:height: 9:16 for Reels, Shorts and TikTok, 4:5 for a portrait feed post, 1:1 square.' },
    fill: { type: 'enum', values: ['blur', 'color', 'crop'], default: 'blur', description: 'blur shows the whole picture over a blurred, enlarged copy of itself; color shows it on a plain colour; crop fills the frame by cutting the sides off.' },
    color: { type: 'string', default: '#000000', description: 'Colour as #rrggbb, for fill color.' },
    position: { type: 'enum', values: ['center', 'start', 'end'], default: 'center', description: 'For fill crop: which part to keep, center, start (left) or end (right).' },
    width: { type: 'number', default: 1080, description: 'Width of the result in pixels (16 to 2160, made even); the height follows from the aspect. 0 uses the shorter side of the video.' },
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const W = src.video.displayWidth, H = src.video.displayHeight;
    const [aw, ah] = String(args.aspect).split(':').map(Number) as [number, number];
    const asked = checkNumber(args.width, 0, 2160, 'width');
    if (asked !== 0 && asked < 16) throw new ToolError('width must be 0 or at least 16 pixels');
    const w = even(asked || Math.min(W, H));
    const h = even((w * ah) / aw);
    let vf: string;
    let how: string;
    if (args.fill === 'crop') {
      // The largest piece of the frame's shape, then scaled to the frame.
      let cw: number, ch: number;
      if (W * ah > H * aw) { ch = H - (H % 2); cw = Math.min(W - (W % 2), even((ch * aw) / ah)); }
      else { cw = W - (W % 2); ch = Math.min(H - (H % 2), even((cw * ah) / aw)); }
      const place = (room: number) => (args.position === 'start' ? 0 : args.position === 'end' ? room : Math.floor(room / 2));
      const x = place(W - cw), y = place(H - ch);
      vf = `crop=${cw}:${ch}:${x}:${y},scale=${w}:${h}:flags=lanczos,setsar=1`;
      how = `cropped to ${dims(cw, ch)} at (${x}, ${y}) and scaled`;
    } else {
      vf = fitChain(args.fill === 'blur' ? 'blur' : 'contain', w, h, hexColor(args.color, 'color'));
      how = args.fill === 'blur' ? `shown whole over a blurred copy of itself (radius ${blurRadius(w, h)})` : `shown whole on ${String(args.color).trim()}`;
    }
    const bytes = await render(platform, src, { vf: [vf], format: 'mp4' });
    return done(src, 'vertical', 'mp4', bytes, [`${dims(W, H)} ${how} in a ${dims(w, h)} frame (${args.aspect}).`], { width: w, height: h, aspect: args.aspect, fill: args.fill });
  },
};

// Photos to a slideshow video

const MAX_SLIDES = 60;

export const slideshow: Engine = {
  id: 'slideshow',
  outputsFiles: true,
  params: {
    images: { type: 'file', multiple: true, required: true, accept: IMAGE_ACCEPT, description: `Pictures in the order they are shown (1 to ${MAX_SLIDES}; PNG, JPEG, WebP, BMP or GIF).` },
    audio: { type: 'file', accept: AUDIO_ACCEPT, description: 'Optional music or voice-over. Cut at the end of the slideshow with a short fade, or followed by silence when shorter.' },
    seconds: { type: 'number', default: 3, description: 'How long each picture is on screen, in seconds (0.5 to 60), counting its share of the crossfades.' },
    transition: { type: 'number', default: 0.5, description: 'Length of the crossfade between pictures in seconds (0 for a hard cut); less than seconds.' },
    fit: { type: 'enum', values: FITS, default: 'contain', description: 'How each picture fills the frame: contain (all of it, on the background colour), blur (all of it, on a blurred copy) or cover (fills the frame, edges trimmed).', valueLabels: FIT_LABELS },
    background: { type: 'string', default: '#000000', description: 'Colour as #rrggbb behind pictures with fit contain.' },
    width: { type: 'number', default: 1280, description: 'Video width in pixels (16 to 3840, made even).' },
    height: { type: 'number', default: 720, description: 'Video height in pixels (16 to 3840, made even).' },
    fps: { type: 'number', default: 25, description: 'Frames per second (10 to 60); the crossfades are smoother with more.' },
  },
  async run(args, platform) {
    const images = args.images as FileData[];
    const sound = args.audio as FileData | undefined;
    if (images.length < 1 || images.length > MAX_SLIDES) throw new ToolError(`Give 1 to ${MAX_SLIDES} pictures; got ${images.length}`);
    checkInputs(sound ? [...images, sound] : images);
    const seconds = checkNumber(args.seconds, 0.5, 60, 'seconds');
    const fade = images.length > 1 ? checkNumber(args.transition, 0, 5, 'transition') : 0;
    if (fade >= seconds) throw new ToolError(`transition (${num(fade)} s) must be shorter than seconds (${num(seconds)} s)`);
    const fps = Math.round(checkNumber(args.fps, 10, 60, 'fps'));
    const colour = hexColor(args.background, 'background');
    const [rw, rh] = sizeArgs(args.width, args.height, false);
    const w = even(rw), h = even(rh);
    const pictures: Picture[] = [];
    for (let i = 0; i < images.length; i++) pictures.push(await picture(platform, images[i]!, i));
    let audioInfo: MediaInfo | undefined;
    if (sound) { audioInfo = await probe(platform, sound); needAudio(audioInfo, sound.name); }
    const length = round3(images.length * seconds - (images.length - 1) * fade);

    const chains = pictures.map((pic, i) => `[${i}:v]${fitChain(args.fit, w, h, colour, String(i))},fps=${fps},format=yuv420p,settb=AVTB[s${i}]`);
    let joined: string;
    if (pictures.length === 1) joined = '[s0]null[v]';
    else if (fade === 0) joined = `${pictures.map((_, i) => `[s${i}]`).join('')}concat=n=${pictures.length}:v=1:a=0[v]`;
    else {
      const steps: string[] = [];
      let last = 's0';
      for (let i = 1; i < pictures.length; i++) {
        const out = i === pictures.length - 1 ? 'v' : `x${i}`;
        steps.push(`[${last}][s${i}]xfade=transition=fade:duration=${num(fade)}:offset=${num(round3(i * (seconds - fade)))}[${out}]`);
        last = out;
      }
      joined = steps.join(';');
    }
    const audioIndex = pictures.length;
    const audioName = sound ? jobName(sound, audioIndex) : '';
    let audioFilter = '';
    if (sound && audioInfo) {
      const tail = Math.min(2, length / 4);
      const longer = (audioInfo.duration ?? 0) > length;
      audioFilter = `;[${audioIndex}:a:0]${longer ? `afade=t=out:st=${num(round3(length - tail))}:d=${num(round3(tail))},` : ''}apad[a]`;
    }
    const inputs = [...pictures.map((pic) => ({ name: pic.name, bytes: pic.file.bytes })), ...(sound ? [{ name: audioName, bytes: sound.bytes }] : [])];
    const files = await ffmpeg(platform, inputs, [[
      ...pictures.flatMap((pic) => loopInput(pic.name, fps, seconds)), ...(sound ? input(audioName) : []),
      '-filter_complex', [...chains, joined].join(';') + audioFilter, '-map', '[v]', ...(sound ? ['-map', '[a]'] : []), '-t', num(length),
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', num(fps),
      ...(sound ? ['-c:a', 'aac', '-b:a', '192k'] : ['-an']), '-movflags', '+faststart', ...CLEAN, 'out.mp4',
    ]]);
    const file = mp4(`${stem(images[0]!.name)}-slideshow`, only(files, 'out.mp4'));
    const lines = [
      `${file.name}: MP4 (H.264${sound ? ', AAC' : ', no audio'}), ${dims(w, h)} at ${fps} fps, ${num(length)} s, ${size(file.bytes.length)}.`,
      `${images.length} picture${images.length === 1 ? '' : 's'} of ${num(seconds)} s${images.length === 1 ? '' : ' each'}${fade ? ` with ${num(fade)} s crossfades` : images.length > 1 ? ' with hard cuts' : ''}, fit ${args.fit}.`,
      ...(sound && audioInfo ? [(audioInfo.duration ?? 0) > length ? `${sound.name} is cut at ${clock(length)} with a fade-out.` : `${sound.name} plays from the start${(audioInfo.duration ?? 0) < length ? ' and is followed by silence' : ''}.`] : []),
    ];
    const result: ToolResult = { text: lines.join('\n'), data: { name: file.name, width: w, height: h, fps, duration: length, slides: images.length, transition: fade, audio: Boolean(sound) }, files: [file] };
    return result;
  },
};
