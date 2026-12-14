// Edits to animated GIF, WebP and APNG files done frame by frame in this code:
// resize, crop, change speed, reverse (or play there and back) and add a caption.
// Frames are decoded and composited by animation.ts and written back by
// convert-formats.ts, so delays and the loop count carry over.
import { need, type Graphics } from '../../platform.ts';
import { ToolError, type Engine, type FileData, type Param, type ToolResult } from '../../registry.ts';
import { color, wrapText } from '../compose/util.ts';
import { readAnimation, setGifDelays, type Animation, type Frame } from './animation.ts';
import { carryRound, cutNote, GIF_MIN_DELAY, loopText, writeAnimation } from './convert-formats.ts';
import { checkSize, rasterOf, resample, surfaceOf } from './io.ts';
import { cropRaster } from './pixels.ts';

const ACCEPT = ['image/gif', 'image/png', 'image/apng', 'image/webp'];
const MIME: Record<string, string> = { gif: 'image/gif', webp: 'image/webp', apng: 'image/png' };
const EXT: Record<string, string> = { gif: 'gif', webp: 'webp', apng: 'png' };

const inputParam: Param = { type: 'file', required: true, accept: ACCEPT, description: 'Animated GIF (or animated WebP or APNG)' };
const formatParam: Param = { type: 'enum', values: ['same', 'gif', 'webp', 'apng'], default: 'same', description: 'Output: same as the input, gif, webp (smaller, full alpha) or apng (lossless)' };

interface Edited {
  frames: Frame[]; width: number; height: number; did: string; extra?: Record<string, unknown>;
  /** The finished file, when the edit was made on the bytes themselves; `frames` then hold the delays as written. */
  bytes?: Uint8Array; notes?: string[];
}

async function load(file: FileData, graphics: Graphics): Promise<Animation> {
  const animation = await readAnimation(file.bytes, graphics, file.name);
  // Browsers show a GIF delay of 0 or 10 ms as 100 ms; keep that timing.
  const frames = animation.frames.map((frame) => ({ ...frame, delay: animation.format === 'gif' && frame.delay <= 10 ? 100 : frame.delay || 100 }));
  return { ...animation, frames };
}

async function finish(file: FileData, animation: Animation, edited: Edited, format: string, suffix: string, graphics: Graphics): Promise<ToolResult> {
  const out = format === 'same' ? (animation.format === 'png' ? 'apng' : animation.format) : format;
  checkSize(edited.width, edited.height);
  const written = edited.bytes ? { bytes: edited.bytes, notes: edited.notes ?? [], frames: edited.frames } : await writeAnimation(graphics, out, edited.width, edited.height, edited.frames, animation.loops, 90);
  const { bytes } = written;
  const notes = [...(animation.truncated ? [cutNote(animation)] : []), ...written.notes];
  edited = { ...edited, frames: written.frames };
  const base = file.name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'animation';
  const name = `${base}-${suffix}.${EXT[out]}`;
  const total = edited.frames.reduce((sum, frame) => sum + frame.delay, 0);
  return {
    text: `${name}: ${edited.did}. ${edited.width} x ${edited.height}, ${edited.frames.length} frame${edited.frames.length === 1 ? '' : 's'}, ${(total / 1000).toFixed(2)} s, ${loopText(animation.loops)}, ${bytes.length} bytes (was ${file.bytes.length}). ${notes.join('. ')}.`,
    data: { name, format: out, width: edited.width, height: edited.height, frames: edited.frames.length, delays: edited.frames.map((f) => f.delay), durationMs: total, loops: animation.loops, bytes: bytes.length, ...edited.extra },
    files: [{ name, type: MIME[out]!, bytes }],
  };
}

const whole = (value: number, name: string, min: number, max: number) => {
  if (!Number.isInteger(value) || value < min || value > max) throw new ToolError(`"${name}" must be a whole number from ${min} to ${max}`);
  return value;
};

// ---------------------------------------------------------------- resize

export const animationResize: Engine = {
  id: 'animation-resize',
  outputsFiles: true,
  params: {
    input: inputParam,
    width: { type: 'number', default: 0, description: 'New width in pixels (1-4000); 0 follows the height and keeps the shape' },
    height: { type: 'number', default: 0, description: 'New height in pixels (1-4000); 0 follows the width and keeps the shape. Giving both stretches to that size' },
    format: formatParam,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const file = args.input as FileData;
    let w = whole(args.width, 'width', 0, 4000);
    let h = whole(args.height, 'height', 0, 4000);
    if (w === 0 && h === 0) throw new ToolError('Give a width, a height or both');
    const animation = await load(file, graphics);
    if (w === 0) w = Math.max(1, Math.round((animation.width * h) / animation.height));
    if (h === 0) h = Math.max(1, Math.round((animation.height * w) / animation.width));
    checkSize(w, h);
    if (w * h * animation.frames.length > 200_000_000) throw new ToolError(`${animation.frames.length} frames of ${w} x ${h} are too much to handle at once; choose a smaller size`);
    const frames = animation.frames.map((frame) => ({ raster: rasterOf(resample(graphics, surfaceOf(graphics, frame.raster), w, h)), delay: frame.delay }));
    return finish(file, animation, { frames, width: w, height: h, did: `resized from ${animation.width} x ${animation.height}` }, args.format, `${w}x${h}`, graphics);
  },
};

// ---------------------------------------------------------------- crop

export const animationCrop: Engine = {
  id: 'animation-crop',
  outputsFiles: true,
  params: {
    input: inputParam,
    x: { type: 'number', default: 0, description: 'Left edge of the area to keep, in pixels from the left' },
    y: { type: 'number', default: 0, description: 'Top edge of the area to keep, in pixels from the top' },
    width: { type: 'number', default: 0, description: 'Width of the area to keep in pixels; 0 runs to the right edge' },
    height: { type: 'number', default: 0, description: 'Height of the area to keep in pixels; 0 runs to the bottom edge' },
    square: { type: 'boolean', default: false, description: 'Ignore the numbers above and keep the largest centred square, as for an avatar or emoji' },
    format: formatParam,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const file = args.input as FileData;
    const animation = await load(file, graphics);
    let [x, y, w, h] = [args.x, args.y, args.width, args.height].map((v, i) => whole(v, ['x', 'y', 'width', 'height'][i]!, 0, 65535)) as [number, number, number, number];
    if (args.square) {
      const side = Math.min(animation.width, animation.height);
      [x, y, w, h] = [Math.floor((animation.width - side) / 2), Math.floor((animation.height - side) / 2), side, side];
    }
    if (x >= animation.width || y >= animation.height) throw new ToolError(`The area starts outside the ${animation.width} x ${animation.height} animation`);
    w = w === 0 ? animation.width - x : Math.min(w, animation.width - x);
    h = h === 0 ? animation.height - y : Math.min(h, animation.height - y);
    if (w === animation.width && h === animation.height) {
      throw new ToolError(args.square
        ? `The ${animation.width} x ${animation.height} animation is already square, so there is nothing to crop`
        : `Nothing to crop: the area is the whole ${animation.width} x ${animation.height} animation. Set the area to keep (x, y, width, height), or choose square`);
    }
    const frames = animation.frames.map((frame) => ({ raster: cropRaster(frame.raster, x, y, w, h), delay: frame.delay }));
    return finish(file, animation, { frames, width: w, height: h, did: `cropped to ${w} x ${h} at (${x}, ${y}) from ${animation.width} x ${animation.height}`, extra: { crop: { x, y, width: w, height: h } } }, args.format, 'cropped', graphics);
  },
};

// ---------------------------------------------------------------- speed

/** Shortest delay browsers honour: GIF delays under 20 ms are shown as 100 ms. */
const MIN_DELAY = GIF_MIN_DELAY;

/** "2", "0.5", "3.33": a factor without trailing zeros. */
const factor = (n: number) => String(Math.round(n * 100) / 100);

export const animationSpeed: Engine = {
  id: 'animation-speed',
  outputsFiles: true,
  params: {
    input: inputParam,
    speed: { type: 'number', default: 2, description: 'How many times faster to play, 0.1 to 10: 2 is twice as fast, 0.5 half speed' },
    format: formatParam,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const file = args.input as FileData;
    const speed = Number(args.speed);
    if (!(speed >= 0.1 && speed <= 10)) throw new ToolError('"speed" must be from 0.1 to 10');
    const animation = await load(file, graphics);
    // Frames that would flash by faster than browsers allow are dropped and their time given to the frame before.
    const frames: Frame[] = [];
    let pending: { raster: Frame['raster']; delay: number } | undefined;
    let dropped = 0;
    for (const frame of animation.frames) {
      const delay = frame.delay / speed;
      if (pending && pending.delay < MIN_DELAY) { pending.delay += delay; dropped++; continue; }
      if (pending) frames.push({ raster: pending.raster, delay: pending.delay });
      pending = { raster: frame.raster, delay };
    }
    if (pending) frames.push({ raster: pending.raster, delay: pending.delay });
    // Delays are rounded to 10 ms (GIF counts hundredths of a second) with the error carried from frame to
    // frame, so the whole animation takes its length divided by the speed, not a little more or less.
    const delays = carryRound(frames.map((f) => f.delay), 10, MIN_DELAY);
    const rounded = frames.map((f, n) => ({ raster: f.raster, delay: delays[n]! }));
    const before = animation.frames.reduce((sum, f) => sum + f.delay, 0);
    const how = speed === 1 ? 'played at the same speed' : speed > 1 ? `played ${factor(speed)}x faster` : `played at ${factor(speed)}x speed, ${factor(1 / speed)}x slower`;
    const did = `${how} (${(before / 1000).toFixed(2)} s before)${dropped ? `; ${dropped} frame${dropped === 1 ? ' was' : 's were'} dropped because browsers do not show frames shorter than ${MIN_DELAY} ms` : ''}`;
    // GIF to GIF with every frame kept: only the delay fields change, so the frames are copied as they are
    // instead of being re-encoded (which would make the file bigger and could change colours).
    const out = args.format === 'same' ? animation.format : args.format;
    const patched = animation.format === 'gif' && out === 'gif' && dropped === 0 && !animation.truncated ? setGifDelays(file.bytes, delays.map((d) => d / 10)) : undefined;
    const inPlace = patched ? { bytes: patched, notes: ['Only the frame delays were changed; every frame\'s pixels were copied unchanged'] } : {};
    return finish(file, animation, { frames: rounded, width: animation.width, height: animation.height, did, extra: { speed, droppedFrames: dropped }, ...inPlace }, args.format, `${speed}x`, graphics);
  },
};

// ---------------------------------------------------------------- reverse

export const animationReverse: Engine = {
  id: 'animation-reverse',
  outputsFiles: true,
  params: {
    input: inputParam,
    bounce: { type: 'boolean', default: false, description: 'Play forwards and then backwards (a boomerang loop) instead of only backwards' },
    format: formatParam,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const file = args.input as FileData;
    const animation = await load(file, graphics);
    const backwards = [...animation.frames].reverse();
    // The turning frames are not shown twice in a row.
    const frames = args.bounce ? [...animation.frames, ...backwards.slice(1, -1)] : backwards;
    return finish(file, animation, { frames, width: animation.width, height: animation.height, did: args.bounce ? 'played forwards then backwards' : 'reversed' }, args.format, args.bounce ? 'bounce' : 'reversed', graphics);
  },
};

// ---------------------------------------------------------------- caption

export const animationText: Engine = {
  id: 'animation-text',
  outputsFiles: true,
  params: {
    input: inputParam,
    text: { type: 'text', required: true, description: 'The caption; a new line starts a new line of text' },
    position: { type: 'enum', values: ['bottom', 'top', 'middle'], default: 'bottom', description: 'Where the caption goes' },
    size: { type: 'number', default: 12, description: 'Letter height as a percentage of the animation height, 3 to 40' },
    color: { type: 'string', default: '#ffffff', description: 'Colour of the letters' },
    outline: { type: 'string', default: '#000000', description: 'Outline colour around the letters, or "none"' },
    uppercase: { type: 'boolean', default: false, description: 'Write the caption in capitals, reaction-GIF style' },
    format: formatParam,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const file = args.input as FileData;
    const raw = String(args.text).trim();
    if (raw === '') throw new ToolError('"text" is empty');
    const text = args.uppercase ? raw.toUpperCase() : raw;
    const sizePct = Number(args.size);
    if (!(sizePct >= 3 && sizePct <= 40)) throw new ToolError('"size" must be from 3 to 40');
    const fill = color(args.color, 'color');
    const stroke = color(args.outline, 'outline');
    const animation = await load(file, graphics);
    const { width, height } = animation;
    const px = Math.max(6, Math.round((height * sizePct) / 100));
    const probe = graphics.create(1, 1).context;
    probe.font = `bold ${px}px sans-serif`;
    const lines = wrapText(probe, text, width * 0.94);
    const lineHeight = px * 1.15;
    const block = lines.length * lineHeight;
    if (block > height) {
      throw new ToolError(`The text needs ${lines.length} lines at ${px} px, taller than the ${width}x${height} animation; shorten it or use a smaller size`);
    }
    const edge = Math.round(height * 0.04);
    const top = args.position === 'top' ? edge : args.position === 'middle' ? (height - block) / 2 : height - edge - block;
    const frames = animation.frames.map((frame) => {
      const surface = surfaceOf(graphics, frame.raster);
      const c = surface.context;
      c.font = `bold ${px}px sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'top';
      c.lineJoin = 'round';
      c.lineWidth = Math.max(1, px / 7);
      c.fillStyle = fill;
      c.strokeStyle = stroke;
      lines.forEach((line, i) => {
        const y = top + i * lineHeight;
        if (stroke !== 'transparent') c.strokeText(line, width / 2, y);
        c.fillText(line, width / 2, y);
      });
      return { raster: rasterOf(surface), delay: frame.delay };
    });
    return finish(file, animation, { frames, width, height, did: `added ${lines.length === 1 ? 'a line' : `${lines.length} lines`} of text at the ${args.position}, ${px} px high`, extra: { lines, fontSize: px } }, args.format, 'caption', graphics);
  },
};
