// Animated GIF writer: GIF89a with one local palette per frame and LZW compression.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { need } from '../../platform.ts';
import { IMAGE_ACCEPT, blank, checkSize, color, drawFit, getPixels, kb, load, stem, wholeInRange } from './util.ts';
import { histogram, medianCut, nearest, type ColorCount } from './quantize.ts';

/** GIF's variable-width LZW, packed least-significant bit first. `minCodeSize` is 2-8. */
export function lzwEncode(indices: Uint8Array, minCodeSize: number): Uint8Array {
  const clear = 1 << minCodeSize;
  const end = clear + 1;
  const out: number[] = [];
  let buffer = 0;
  let bufferBits = 0;
  let codeSize = minCodeSize + 1;
  let next = end + 1;
  let table = new Map<number, number>();
  const emit = (code: number) => {
    buffer |= code << bufferBits;
    bufferBits += codeSize;
    while (bufferBits >= 8) { out.push(buffer & 0xff); buffer >>>= 8; bufferBits -= 8; }
  };
  emit(clear);
  if (indices.length > 0) {
    let prefix = indices[0]!;
    for (let i = 1; i < indices.length; i++) {
      const value = indices[i]!;
      const key = (prefix << 8) | value;
      const known = table.get(key);
      if (known !== undefined) { prefix = known; continue; }
      emit(prefix);
      if (next < 4096) {
        table.set(key, next++);
        // The decoder is one entry behind, so widen only once the code just added no longer fits.
        if (next > (1 << codeSize) && codeSize < 12) codeSize++;
      } else {
        emit(clear);
        table = new Map();
        codeSize = minCodeSize + 1;
        next = end + 1;
      }
      prefix = value;
    }
    emit(prefix);
  }
  emit(end);
  if (bufferBits > 0) out.push(buffer & 0xff);
  return Uint8Array.from(out);
}

export interface GifFrame { palette: ColorCount[]; indices: Uint8Array; transparent: number; reduced: boolean }

/** Reduce RGBA pixels to at most 256 palette entries; pixels with alpha below 128 use a transparent entry. */
export function indexFrame(image: ImageData): GifFrame {
  const { data, width, height } = image;
  const { colors, skipped, exact } = histogram(data, width, height);
  const hasTransparency = skipped > 0;
  const reduced = !exact || colors.length > (hasTransparency ? 255 : 256);
  const palette = medianCut(colors, hasTransparency ? 255 : 256);
  if (palette.length === 0) palette.push({ r: 0, g: 0, b: 0, count: 0 });
  const transparent = hasTransparency ? palette.length : -1;
  const lookup = new Map<number, number>();
  palette.forEach((p, i) => { const key = (p.r << 16) | (p.g << 8) | p.b; if (!lookup.has(key)) lookup.set(key, i); });
  const indices = new Uint8Array(width * height);
  for (let p = 0; p < indices.length; p++) {
    const at = p * 4;
    if (data[at + 3]! < 128) { indices[p] = transparent; continue; }
    const key = (data[at]! << 16) | (data[at + 1]! << 8) | data[at + 2]!;
    let index = lookup.get(key);
    if (index === undefined) { index = nearest(palette, data[at]!, data[at + 1]!, data[at + 2]!); lookup.set(key, index); }
    indices[p] = index;
  }
  return { palette, indices, transparent, reduced };
}

/** `delayMs` is one delay for every frame, or one per frame. */
export function buildGif(width: number, height: number, frames: readonly GifFrame[], delayMs: number | readonly number[], loop: boolean | number): Uint8Array {
  // `loop` is true (forever), false (once) or a number of plays, 0 meaning forever.
  const plays = loop === true ? 0 : loop === false ? 1 : loop;
  const out: number[] = [];
  const word = (value: number) => out.push(value & 0xff, (value >> 8) & 0xff);
  for (const ch of 'GIF89a') out.push(ch.charCodeAt(0));
  word(width); word(height);
  out.push(0x70, 0, 0); // no global palette, 8 bits of colour resolution; background index; aspect ratio
  if (plays !== 1 && frames.length > 1) {
    out.push(0x21, 0xff, 11);
    for (const ch of 'NETSCAPE2.0') out.push(ch.charCodeAt(0));
    const repeats = plays === 0 ? 0 : Math.min(plays - 1, 65535);
    out.push(3, 1, repeats & 0xff, repeats >> 8, 0); // repeats after the first play; 0 = forever
  }
  // Disposal applies after a frame is shown, so it is the next frame's clear pixels that would let this one show
  // through. When any frame has transparency, every frame is cleared (disposal 2) and each replaces the last;
  // otherwise frames are left in place (disposal 1).
  const disposal = frames.some((frame) => frame.transparent >= 0) ? 0x08 : 0x04;
  frames.forEach((frame, index) => {
    // A 16-bit count of hundredths: 655.35 s at most (a longer one would wrap round to a short one).
    const delay = Math.min(65535, Math.round((typeof delayMs === 'number' ? delayMs : delayMs[index] ?? 100) / 10));
    const entries = frame.palette.length + (frame.transparent >= 0 ? 1 : 0);
    let bits = 1;
    while ((1 << bits) < entries) bits++;
    // Graphic control: the disposal, plus the transparent-index flag when the frame has clear pixels.
    out.push(0x21, 0xf9, 4, disposal | (frame.transparent >= 0 ? 1 : 0));
    word(delay);
    out.push(frame.transparent >= 0 ? frame.transparent : 0, 0);
    out.push(0x2c);
    word(0); word(0); word(width); word(height);
    out.push(0x80 | (bits - 1));
    for (let i = 0; i < 1 << bits; i++) {
      const entry = frame.palette[i];
      out.push(entry?.r ?? 0, entry?.g ?? 0, entry?.b ?? 0);
    }
    const minCodeSize = Math.max(2, bits);
    out.push(minCodeSize);
    const packed = lzwEncode(frame.indices, minCodeSize);
    for (let at = 0; at < packed.length; at += 255) {
      const chunk = packed.subarray(at, at + 255);
      out.push(chunk.length);
      for (const byte of chunk) out.push(byte);
    }
    out.push(0);
  });
  out.push(0x3b);
  return Uint8Array.from(out);
}

export const gifMaker: Engine = {
  id: 'compose-gif',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, accept: IMAGE_ACCEPT, description: 'Frames in playing order (1-500 images). The first sets the frame size; others are scaled to fit inside it and centred.', required: true },
    delay: { type: 'number', description: 'Time each frame is shown, in milliseconds (20-60000); GIF stores it in hundredths of a second, so it is rounded to 10 ms.', default: 500 },
    loop: { type: 'boolean', description: 'Repeat forever; when false the animation plays once.', default: true },
    width: { type: 'number', description: 'Output width in pixels (1-4000); the height follows the first frame\'s aspect ratio. 0 keeps the first frame\'s size.', default: 0 },
    background: { type: 'string', description: 'Colour behind frames that do not fill the canvas or have transparency, as hex, rgb() or hsl(); "transparent" keeps transparency (GIF pixels are either fully clear or fully opaque, split at 50% alpha).', default: 'transparent' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const files = args.inputs as FileData[];
    if (files.length > 500) throw new ToolError('At most 500 frames can go into one GIF');
    const delay = wholeInRange('delay', args.delay, 20, 60000);
    const requested = wholeInRange('width', args.width, 0, 4000);
    const fill = color(args.background, 'background');
    const first = await load(graphics, files[0]!);
    const width = requested || first.width;
    const height = requested ? Math.max(1, Math.round((first.height * requested) / first.width)) : first.height;
    checkSize(width, height, 'The GIF');
    if (width > 65535 || height > 65535) throw new ToolError('GIF frames cannot be larger than 65535 pixels on a side');
    if (width * height * files.length > 150_000_000) throw new ToolError(`${files.length} frames of ${width}x${height} are too much to encode at once; use fewer frames or set a smaller width`);
    const frames: GifFrame[] = [];
    let reduced = 0;
    for (let i = 0; i < files.length; i++) {
      const image = i === 0 ? first : await load(graphics, files[i]!);
      const canvas = blank(graphics, width, height, fill);
      if (image.width === width && image.height === height) canvas.context.drawImage(image.source, 0, 0);
      else drawFit(canvas.context, image, { x: 0, y: 0, width, height }, 'contain');
      const frame = indexFrame(getPixels(canvas));
      if (frame.reduced) reduced++;
      frames.push(frame);
    }
    const bytes = buildGif(width, height, frames, delay, args.loop);
    const name = `${stem(files[0]!.name)}${files.length > 1 ? '-animated' : ''}.gif`;
    const shown = Math.round(delay / 10) * 10;
    const note = reduced ? ` ${reduced} frame${reduced === 1 ? ' was' : 's were'} reduced to 256 colours by median cut, without dithering.` : ' All colours are kept exactly.';
    return {
      text: `${name} (${width}x${height}, ${files.length} frame${files.length === 1 ? '' : 's'}, ${shown} ms each, ${files.length > 1 ? (args.loop ? 'loops forever' : 'plays once') : 'still'}, ${kb(bytes.length)}).${note}`,
      data: { files: [{ name, width, height, bytes: bytes.length }], frames: files.length, delayMs: shown, loop: args.loop, framesReducedTo256Colors: reduced },
      files: [{ name, type: 'image/gif', bytes }],
    };
  },
};
