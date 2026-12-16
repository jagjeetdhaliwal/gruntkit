// Converters for formats outside the usual web four: TGA, DDS, ICO, Netpbm,
// PSD and Illustrator files in; BMP and TGA out; and animated GIF, APNG and
// WebP in either direction.
import { need, type Graphics, type ImageFormat } from '../../platform.ts';
import { ToolError, type Engine, type FileData, type Param } from '../../registry.ts';
import { pdfToImages } from '../pdf/render.ts';
import { readAnimation, encodeApng, encodeGifAnimation, encodeWebpAnimation, type Frame } from './animation.ts';
import { encode, FORMAT_LABEL, loadImage, outputName, rasterOf, surfaceOf, checkSize } from './io.ts';
import { describeKind, KIND_LABEL } from './formats.ts';
import { decodeDds, decodeIcoBitmap, decodeNetpbm, decodeTga, encodeBmp, encodeTga, looksLikeTga, readIco, type Decoded } from './legacy.ts';
import { newRaster, type Raster } from './pixels.ts';
import { blendName, readPsd, type Psd } from './psd.ts';

const MIME: Record<ImageFormat, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' };

const outputParams: Record<string, Param> = {
  format: { type: 'enum', values: ['png', 'webp', 'jpeg'], default: 'png', description: 'Output format: png keeps every pixel and the transparency exactly; webp and jpeg are smaller (JPEG puts white behind transparency)' },
  quality: { type: 'number', default: 90, description: 'Encoder quality 1-100 for WebP and JPEG; ignored for PNG' },
};

async function writeRaster(graphics: Graphics, raster: Raster, source: string, suffix: string, format: ImageFormat, quality: number): Promise<FileData> {
  checkSize(raster.width, raster.height);
  const bytes = await encode(graphics, surfaceOf(graphics, raster), format, quality, '#ffffff');
  return { name: outputName(source, suffix, format), type: MIME[format], bytes };
}

/**
 * The decoder's own error, or, when the file does not start like `noun` and is recognisably something
 * else, an error that names what it is ("photo.jpg is a JPEG image, not a TGA file").
 */
function wrongFile(file: FileData, noun: string, error: unknown, looksRight: (bytes: Uint8Array) => boolean): unknown {
  const actual = error instanceof ToolError && !looksRight(file.bytes) ? describeKind(file.bytes) : undefined;
  return actual ? new ToolError(`${file.name} is ${actual}, not ${noun}`) : error;
}

const startsWith = (bytes: Uint8Array, text: string) => String.fromCharCode(...bytes.subarray(0, text.length)) === text;

/** An engine that decodes one format with `decode` and writes PNG, WebP or JPEG. `noun` names the format in errors ("a TGA file"). */
function decoderEngine(id: string, accept: string[], what: string, noun: string, looksRight: (bytes: Uint8Array) => boolean, decode: (bytes: Uint8Array) => Decoded): Engine {
  return {
    id,
    outputsFiles: true,
    params: { input: { type: 'file', required: true, accept, description: `${what} file` }, ...outputParams },
    async run(args, platform) {
      const graphics = need(platform, 'graphics');
      const file = args.input as FileData;
      if (file.bytes.length === 0) throw new ToolError(`${file.name} is empty`);
      let decoded: Decoded;
      try { decoded = decode(file.bytes); } catch (error) { throw wrongFile(file, noun, error, looksRight); }
      const { raster, details, summary } = decoded;
      const out = await writeRaster(graphics, raster, file.name, '', args.format, args.quality);
      return {
        text: `${out.name}: ${raster.width} x ${raster.height} ${FORMAT_LABEL[args.format as ImageFormat]}, ${out.bytes.length} bytes (from ${file.name}: ${what}, ${summary})`,
        data: { name: out.name, width: raster.width, height: raster.height, format: args.format, bytes: out.bytes.length, source: details },
        files: [out],
      };
    },
  };
}

export const tgaToPng = decoderEngine('tga-decode', ['.tga', '.icb', '.vda', '.vst', 'image/x-tga'], 'TGA', 'a TGA file', looksLikeTga, decodeTga);
export const ddsToPng = decoderEngine('dds-decode', ['.dds', 'image/vnd.ms-dds'], 'DDS', 'a DDS texture', (bytes) => startsWith(bytes, 'DDS '), decodeDds);
export const netpbmToPng = decoderEngine('netpbm-decode', ['.pbm', '.pgm', '.ppm', '.pnm', '.pam'], 'Netpbm', 'a Netpbm image', (bytes) => bytes[0] === 0x50 && bytes[1]! >= 0x31 && bytes[1]! <= 0x37, decodeNetpbm);

// ------------------------------------------------------------------- ICO

/** A cursor image's hotspot (the pixel that does the clicking), for the result text. */
const hotspotText = (spot: unknown): string => {
  const { x, y } = (spot ?? {}) as { x?: number; y?: number };
  return x === undefined || y === undefined ? '' : `, hotspot (${x}, ${y})`;
};

export const icoToPng: Engine = {
  id: 'ico-decode',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.ico', '.cur', 'image/x-icon', 'image/vnd.microsoft.icon'], description: 'ICO or CUR file' },
    which: { type: 'enum', values: ['largest', 'all'], default: 'largest', description: 'largest writes the biggest image (most colours breaking a tie); all writes every image the file holds' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const file = args.input as FileData;
    const { kind, entries } = readIco(file.bytes);
    const ranked = [...entries].sort((a, b) => b.width * b.height - a.width * a.height || b.bits - a.bits);
    const chosen = args.which === 'all' ? entries : [ranked[0]!];
    const files: FileData[] = [];
    const rows: Record<string, unknown>[] = [];
    for (const entry of chosen) {
      // PNG images inside an icon are copied out unchanged; bitmaps are decoded with their transparency mask.
      let bytes: Uint8Array;
      let width = entry.width;
      let height = entry.height;
      if (entry.format === 'png') bytes = entry.data.slice();
      else {
        const raster = decodeIcoBitmap(entry.data);
        [width, height] = [raster.width, raster.height];
        bytes = await graphics.encode(surfaceOf(graphics, raster), 'png');
      }
      const name = outputName(file.name, chosen.length > 1 ? `${width}x${height}${entries.filter((e) => e.width === width && e.height === height).length > 1 ? `-${entry.index}` : ''}` : '', 'png');
      files.push({ name, type: 'image/png', bytes });
      rows.push({ name, index: entry.index, width, height, bitsPerPixel: entry.bits || undefined, storedAs: entry.format, bytes: bytes.length, ...(entry.hotspot ? { hotspot: entry.hotspot } : {}) });
    }
    const list = entries.map((entry) => `${entry.width}x${entry.height}${entry.bits ? ` ${entry.bits}-bit` : ''} ${entry.format.toUpperCase()}`).join(', ');
    return {
      text: [`${file.name}: ${kind.toUpperCase()} with ${entries.length} image${entries.length === 1 ? '' : 's'} (${list})`, ...rows.map((row) => `  ${row.name}: ${row.width} x ${row.height} PNG, ${row.bytes} bytes${row.storedAs === 'png' ? ' (copied unchanged)' : ''}${hotspotText(row.hotspot)}`)].join('\n'),
      data: { kind, images: entries.length, files: rows },
      files,
    };
  },
};

// ------------------------------------------------------------- BMP / TGA out

export const imageExport: Engine = {
  id: 'image-export-legacy',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['image/*'], description: 'Image file (PNG, JPEG, WebP, AVIF, GIF first frame, BMP)' },
    format: { type: 'enum', values: ['bmp', 'tga'], required: true, description: 'bmp: Windows bitmap; tga: 32-bit Truevision TGA with alpha' },
    bits: { type: 'enum', values: ['auto', '24', '32'], default: 'auto', description: 'BMP only: 24-bit (no transparency, read everywhere) or 32-bit with an alpha mask; auto picks 24 when every pixel is opaque', valueLabels: { auto: 'Auto', 24: '24-bit', 32: '32-bit (with transparency)' } },
    rle: { type: 'boolean', default: false, description: 'TGA only: run-length encode the pixels (smaller for flat colours; a few old readers cannot open it)' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const image = await loadImage(args.input, graphics);
    const raster = rasterOf(image.surface);
    let bytes: Uint8Array;
    let detail: string;
    let note = '';
    if (args.format === 'bmp') {
      const out = encodeBmp(raster, args.bits);
      bytes = out.bytes;
      detail = `${out.bits}-bit${out.bits === 32 ? ' with alpha' : ''}`;
      if (out.flattened) note = '. A 24-bit BMP has no transparency, so transparent pixels were placed on white';
    } else {
      bytes = encodeTga(raster, args.rle);
      detail = `32-bit BGRA${args.rle ? ', run-length encoded' : ''}`;
    }
    const base = (args.input.name as string).replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'image';
    const name = `${base}.${args.format}`;
    return {
      text: `${name}: ${raster.width} x ${raster.height} ${args.format.toUpperCase()} (${detail}), ${bytes.length} bytes (from ${args.input.name}: ${image.surface.width} x ${image.surface.height})${note}`,
      data: { name, width: raster.width, height: raster.height, format: args.format, detail, bytes: bytes.length },
      files: [{ name, type: args.format === 'bmp' ? 'image/bmp' : 'image/x-tga', bytes }],
      // Browsers cannot draw TGA, so a preview of the result would show a broken image.
      ...(args.format === 'tga' ? { note: 'Browsers cannot display TGA images, so the result cannot be previewed here: download it to open it in an image editor or game engine.' } : {}),
    };
  },
};

// ------------------------------------------------------------------- PSD

export const psdToPng: Engine = {
  id: 'psd-decode',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.psd', '.psb', 'image/vnd.adobe.photoshop'], description: 'Photoshop document (PSD or PSB)' },
    layers: { type: 'enum', values: ['none', 'visible', 'all'], default: 'none', description: 'Also write layers as separate PNGs: none, only visible ones, or all (hidden included). Each is cropped to its own bounds' },
    ...outputParams,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const file = args.input as FileData;
    if (file.bytes.length === 0) throw new ToolError(`${file.name} is empty`);
    let psd: Psd;
    try { psd = readPsd(file.bytes, { layers: args.layers !== 'none' }); } catch (error) { throw wrongFile(file, 'a Photoshop file', error, (bytes) => startsWith(bytes, '8BPS')); }
    const files: FileData[] = [];
    const notes: string[] = [];
    if (psd.composite) files.push(await writeRaster(graphics, psd.composite, file.name, '', args.format, args.quality));
    else notes.push('The file has no merged image; save it with "Maximise compatibility" on to include one');
    const pixelLayers = psd.layers.filter((layer) => layer.kind === 'pixels');
    const wanted = args.layers === 'all' ? pixelLayers : args.layers === 'visible' ? pixelLayers.filter((layer) => !layer.hidden) : [];
    const used = new Map<string, number>();
    for (const layer of wanted) {
      const safe = layer.name.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'layer';
      const count = (used.get(safe) ?? 0) + 1;
      used.set(safe, count);
      files.push(await writeRaster(graphics, layer.raster!, file.name, `layer-${safe}${count > 1 ? `-${count}` : ''}`, args.format, args.quality));
    }
    if (args.layers !== 'none' && psd.depth !== 8 && pixelLayers.length === 0) notes.push(`Layers of ${psd.depth}-bit documents are stored where this reader does not look; only the merged image was written`);
    const layerRows = psd.layers.filter((layer) => layer.kind !== 'group end').map((layer) => ({ name: layer.name, kind: layer.kind, hidden: layer.hidden, opacity: layer.opacity, blend: layer.blend.trim(), blendMode: blendName(layer.blend), left: layer.left, top: layer.top, width: layer.width, height: layer.height }));
    const pixelCount = psd.layers.filter((layer) => layer.kind === 'pixels').length;
    const layerText = psd.layerCount === 0 ? 'no layers (a flattened file)'
      : args.layers === 'none' ? 'layers not extracted (choose visible or all to save them as PNGs too)'
        : `${pixelCount || 'no'} pixel layer${pixelCount === 1 ? '' : 's'}`;
    return {
      text: [
        `${file.name}: ${psd.psb ? 'PSB' : 'PSD'}, ${psd.width} x ${psd.height}, ${psd.mode}, ${psd.depth}-bit, ${layerText}`,
        ...files.map((out) => `  ${out.name}: ${out.bytes.length} bytes`),
        ...(args.layers !== 'none' ? layerRows.map((row) => `  layer "${row.name}": ${row.kind}${row.hidden ? ', hidden' : ''}, ${row.width} x ${row.height} at (${row.left}, ${row.top}), opacity ${row.opacity}%, ${row.blendMode} blending`) : []),
        ...notes,
      ].join('\n'),
      data: { width: psd.width, height: psd.height, mode: psd.mode, depth: psd.depth, psb: psd.psb, composite: Boolean(psd.composite), layers: args.layers === 'none' ? undefined : layerRows, files: files.map((out) => out.name) },
      files,
    };
  },
};

// ------------------------------------------------------------- Illustrator

export const aiConvert: Engine = {
  id: 'ai-convert',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.ai', 'application/illustrator', 'application/postscript', 'application/pdf'], description: 'Adobe Illustrator file (.ai) saved with PDF content, which Illustrator does by default' },
    format: { type: 'enum', values: ['png', 'jpeg', 'webp', 'pdf'], default: 'png', description: 'png, jpeg or webp renders the artboards; pdf saves the PDF that is inside the file, vectors intact' },
    pages: { type: 'string', default: '1', description: 'Artboards to render, 1-based, such as "1-3" or "2"; empty means all' },
    dpi: { type: 'number', default: 150, description: 'Resolution for images, 18-1200 pixels per inch' },
    background: { type: 'string', default: 'transparent', description: 'Hex colour behind the artwork, or "transparent" (PNG and WebP); JPEG needs a colour and uses white when this is transparent' },
  },
  async run(args, platform) {
    const file = args.input as FileData;
    if (file.bytes.length === 0) throw new ToolError(`${file.name} is empty`);
    const head = new TextDecoder('latin1').decode(file.bytes.subarray(0, 1024));
    if (!head.includes('%PDF-')) {
      const actual = describeKind(file.bytes);
      throw new ToolError(head.startsWith('%!PS-Adobe')
        ? `${file.name} is an older PostScript-only Illustrator file (from Illustrator 8 or earlier, or saved without PDF content), which cannot be drawn here; open it in Illustrator or Inkscape and save it again with "Create PDF Compatible File" on`
        : actual ? `${file.name} is ${actual}, not an Illustrator file`
          : `${file.name} is not an Illustrator file that can be read here (only files saved with PDF content, as Illustrator does by default, can be)`);
    }
    // Illustrator writes this placeholder page when "Create PDF Compatible File" was off.
    const tail = new TextDecoder('latin1').decode(file.bytes.subarray(0, Math.min(file.bytes.length, 200_000)));
    const placeholder = tail.includes('saved without PDF Content');
    const base = file.name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'artwork';
    if (args.format === 'pdf') {
      const name = `${base}.pdf`;
      return {
        text: `${name}: the PDF inside ${file.name}, ${file.bytes.length} bytes, copied unchanged (Illustrator's private editing data stays in it and other programs ignore it).${placeholder ? ' WARNING: this file was saved without PDF content, so the PDF only shows Illustrator\'s placeholder message.' : ''}`,
        data: { name, bytes: file.bytes.length, placeholder },
        files: [{ name, type: 'application/pdf', bytes: file.bytes.slice() }],
      };
    }
    const transparent = String(args.background).trim().toLowerCase() === 'transparent';
    const result = await pdfToImages.run({ input: { ...file, name: `${base}.pdf` }, format: args.format, pages: args.pages, dpi: args.dpi, quality: 90, background: transparent && args.format === 'jpeg' ? '#ffffff' : args.background }, platform);
    // The renderer speaks of pages of a PDF: here they are artboards of the .ai, and one artboard needs no number.
    const data = result.data as { pageCount: number; images: { page: number; file: string; width: number; height: number; bytes: number }[]; missingFonts: string[] };
    const single = data.pageCount === 1;
    const rename = (name: string) => (single ? name.replace(/-p1(\.[a-z]+)$/, '$1') : name);
    const images = data.images.map((row) => ({ ...row, artboard: row.page, file: rename(row.file) }));
    const files = (result.files ?? []).map((out) => ({ ...out, name: rename(out.name) }));
    const fonts = result.text.split('\n').slice(1 + images.length);
    const text = [
      `${images.length} artboard${images.length === 1 ? '' : 's'} of ${file.name} rendered at ${args.dpi} DPI:`,
      ...images.map((row) => `  ${row.file} (${single ? '' : `artboard ${row.artboard}, `}${row.width} x ${row.height} pixels, ${row.bytes} bytes)`),
      ...fonts,
      ...(placeholder ? ['WARNING: this file was saved without PDF content, so what is drawn is Illustrator\'s placeholder message, not the artwork.'] : []),
    ].join('\n');
    return { text, data: { ...data, file: file.name, artboards: data.pageCount, images }, files };
  },
};

// ------------------------------------------------------------------- animations

const ANIMATION_MIME: Record<string, string> = { gif: 'image/gif', webp: 'image/webp', apng: 'image/png' };
const EXT: Record<string, string> = { gif: 'gif', webp: 'webp', apng: 'png' };
const ANIMATION_LABEL: Record<string, string> = { gif: 'GIF', webp: 'WebP', apng: 'APNG', png: 'PNG' };

/** The longest delay each format can store for a frame, in milliseconds. */
const MAX_DELAY: Record<string, number> = { gif: 655350, apng: 65535000, webp: 0xffffff };

/**
 * Delays rounded to whole `step`s of a millisecond, the rounding error carried from frame to frame so that
 * the running total stays within half a step of the exact one (1/15 s frames become 70, 60, 70 ms, not
 * 70, 70, 70). No delay comes out under `min`; the frames after a lengthened one make up for it.
 */
export function carryRound(delays: readonly number[], step: number, min = 0): number[] {
  let exact = 0;
  let written = 0;
  return delays.map((delay) => {
    exact += delay;
    // Rounded to a millionth first, so 3 x 33.333... counts as 100, not 99.99999.
    const end = Math.round(Math.round(exact * 1e6) / 1e6 / step) * step;
    const out = Math.max(min, end - written);
    written += out;
    return out;
  });
}

/** Shortest GIF delay browsers honour: under 20 ms they show 100 ms instead. */
export const GIF_MIN_DELAY = 20;

/**
 * Write an animation. `frames` comes back with the delays as written: in whole milliseconds (hundredths
 * of a second for GIF), rounded with the error carried on, and a delay too long for the format shortened.
 */
export async function writeAnimation(graphics: Graphics, format: string, width: number, height: number, input: Frame[], loops: number, quality: number): Promise<{ bytes: Uint8Array; notes: string[]; frames: Frame[] }> {
  const limit = MAX_DELAY[format] ?? Infinity;
  const clamped = input.map((frame) => Math.min(frame.delay, limit));
  const delays = format === 'gif' ? carryRound(clamped, 10, GIF_MIN_DELAY) : carryRound(clamped, 1);
  const frames = input.map((frame, n) => ({ raster: frame.raster, delay: delays[n]! }));
  const shortened = input.filter((frame) => frame.delay > limit).length;
  const longNote = shortened ? [`${format === 'gif' ? 'GIF' : format === 'apng' ? 'APNG' : 'WebP'} can show a frame for at most ${limit / 1000} s, so ${shortened} longer delay${shortened === 1 ? ' was' : 's were'} shortened to that`] : [];
  if (format === 'gif') {
    const { bytes, reduced } = encodeGifAnimation(width, height, frames, loops);
    // GIF transparency is on or off, so a semi-transparent pixel cannot be kept as it was.
    const semi = frames.some((frame) => { const d = frame.raster.data; for (let i = 3; i < d.length; i += 4) if (d[i] !== 0 && d[i] !== 255) return true; return false; });
    const notes = [reduced ? `${reduced} frame${reduced === 1 ? ' was' : 's were'} reduced to 256 colours (median cut, no dithering), and GIF pixels are either fully clear or fully opaque`
      : semi ? 'Colours were kept, but GIF pixels are either fully clear or fully opaque, so semi-transparent pixels became clear or opaque' : 'All colours were kept exactly'];
    if (clamped.some((delay) => delay < GIF_MIN_DELAY)) notes.push(`Browsers show GIF frames shorter than ${GIF_MIN_DELAY} ms for 100 ms, so shorter ones were given ${GIF_MIN_DELAY} ms`);
    if (clamped.some((delay) => delay % 10 !== 0)) notes.push('GIF stores delays in hundredths of a second, so they were rounded to 10 ms, each frame making up for the rounding of the one before so the total stays the same');
    return { bytes, notes: [...notes, ...longNote], frames };
  }
  if (format === 'apng') return { bytes: encodeApng(width, height, frames, loops), notes: ['APNG is lossless: every pixel and level of transparency is kept', ...longNote], frames };
  return { bytes: await encodeWebpAnimation(width, height, frames, loops, quality / 100, graphics), notes: [`Each frame was encoded as WebP at quality ${quality}`, ...longNote], frames };
}

/** A note for an animation whose file was cut short. */
export const cutNote = (animation: { frames: unknown[] }) => `The file is cut short, so only the ${animation.frames.length} frame${animation.frames.length === 1 ? '' : 's'} before the cut ${animation.frames.length === 1 ? 'was' : 'were'} read`;

export const loopText = (loops: number) => (loops === 0 ? 'loops forever' : loops === 1 ? 'plays once' : `plays ${loops} times`);

export const animationConvert: Engine = {
  id: 'animation-convert',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['image/gif', 'image/png', 'image/apng', 'image/webp'], description: 'Animated GIF, APNG or animated WebP (a still image becomes a one-frame file)' },
    format: { type: 'enum', values: ['gif', 'webp', 'apng'], required: true, description: 'Output: gif (256 colours a frame, on/off transparency), webp (smaller, full alpha) or apng (lossless, full alpha)' },
    quality: { type: 'number', default: 90, description: 'WebP quality 1-100; ignored for GIF and APNG' },
    loop: { type: 'enum', values: ['same', 'forever', 'once'], default: 'same', description: 'How often the result plays: as the source does, forever, or once' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const file = args.input as FileData;
    if (!(args.quality >= 1 && args.quality <= 100)) throw new ToolError('"quality" must be between 1 and 100');
    const animation = await readAnimation(file.bytes, graphics, file.name);
    // Browsers show a GIF delay of 0 or 10 ms as 100 ms; keep that timing.
    const shown = animation.frames.map((frame) => ({ ...frame, delay: animation.format === 'gif' && frame.delay <= 10 ? 100 : frame.delay || 100 }));
    const loops = args.loop === 'forever' ? 0 : args.loop === 'once' ? 1 : animation.loops;
    const still = animation.frames.length === 1;
    const written = await writeAnimation(graphics, args.format, animation.width, animation.height, shown, loops, args.quality);
    const { bytes, frames } = written;
    const label = ANIMATION_LABEL[args.format]!;
    const notes = [
      ...(still ? [`${file.name} has only one frame, so the ${label} is a still image${args.format === 'webp' ? ' (Image to WebP is the tool for still images)' : ''}`] : []),
      ...(animation.truncated ? [cutNote(animation)] : []), ...written.notes];
    const base = file.name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'animation';
    const name = `${base}${EXT[args.format] === 'png' && file.name.toLowerCase().endsWith('.png') ? '-apng' : ''}.${EXT[args.format]}`;
    const total = frames.reduce((sum, frame) => sum + frame.delay, 0);
    const source = animation.kind ? KIND_LABEL[animation.kind] : ANIMATION_LABEL[animation.format]!;
    const timing = still ? 'one frame' : `${frames.length} frames, ${total} ms in all, ${loopText(loops)}`;
    return {
      text: `${name}: ${animation.width} x ${animation.height}, ${timing}, ${bytes.length} bytes (from ${file.name}: ${source}, ${file.bytes.length} bytes). ${notes.join('. ')}.`,
      data: { name, format: args.format, width: animation.width, height: animation.height, frames: frames.length, delays: frames.map((frame) => frame.delay), durationMs: total, loops, bytes: bytes.length, source: { format: animation.kind ?? animation.format, bytes: file.bytes.length } },
      files: [{ name, type: ANIMATION_MIME[args.format]!, bytes }],
    };
  },
};

/**
 * animationConvert for tools whose output is GIF or APNG, which have no quality setting: the website leaves
 * the field out, while calls that pass it (it was offered before) still work.
 */
export const animationConvertLossless: Engine = {
  ...animationConvert,
  params: { ...animationConvert.params, quality: { ...animationConvert.params.quality!, agentOnly: true, description: 'Not used: GIF and APNG output have no quality setting (accepted so that calls passing it still work)' } },
};

/** Animated PNG or animated WebP from still frames. */
function animationMaker(id: string, format: 'apng' | 'webp'): Engine {
  return {
    id,
    outputsFiles: true,
    params: {
      inputs: { type: 'file', multiple: true, required: true, accept: ['image/*'], description: 'Frames in playing order (1-500 images). The first sets the size; others are scaled to fit inside it and centred' },
      delay: { type: 'number', default: 100, description: 'Time each frame is shown, in milliseconds (10-65535)' },
      loop: { type: 'boolean', default: true, description: 'Repeat forever; untick (false) to play it once' },
      width: { type: 'number', default: 0, description: 'Output width in pixels (1-4000); the height follows the first frame. 0 keeps the first frame\'s size' },
      ...(format === 'webp' ? { quality: { type: 'number', default: 80, description: 'WebP quality 1-100: lower is smaller, 100 is near lossless' } } as Record<string, Param> : {}),
    },
    async run(args, platform) {
      const graphics = need(platform, 'graphics');
      const files = args.inputs as FileData[];
      const label = format === 'webp' ? 'animated WebP' : 'APNG';
      if (files.length > 500) throw new ToolError(`At most 500 frames can go into one ${label}`);
      if (format === 'webp' && !(args.quality >= 1 && args.quality <= 100)) throw new ToolError('"quality" must be between 1 and 100');
      if (!Number.isInteger(args.delay) || args.delay < 10 || args.delay > 65535) throw new ToolError('"delay" must be a whole number of milliseconds from 10 to 65535');
      if (!Number.isInteger(args.width) || args.width < 0 || args.width > 4000) throw new ToolError('"width" must be a whole number from 0 to 4000');
      const first = await loadImage(files[0]!, graphics);
      const width = args.width || first.surface.width;
      const height = args.width ? Math.max(1, Math.round((first.surface.height * args.width) / first.surface.width)) : first.surface.height;
      checkSize(width, height, `The ${label}`);
      if (width * height * files.length > 200_000_000) throw new ToolError(`${files.length} frames of ${width} x ${height} are too much to encode at once; use fewer frames or a smaller width`);
      const frames: Frame[] = [];
      for (let i = 0; i < files.length; i++) {
        const image = i === 0 ? first : await loadImage(files[i]!, graphics);
        const { width: w, height: h } = image.surface;
        let raster: Raster;
        if (w === width && h === height) raster = rasterOf(image.surface);
        else {
          // Fit inside the frame keeping the aspect ratio, centred, on transparency.
          const scale = Math.min(width / w, height / h);
          const [dw, dh] = [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
          const canvas = graphics.create(width, height);
          canvas.context.imageSmoothingEnabled = true;
          canvas.context.imageSmoothingQuality = 'high';
          canvas.context.drawImage(image.surface.source, Math.floor((width - dw) / 2), Math.floor((height - dh) / 2), dw, dh);
          raster = rasterOf(canvas);
        }
        frames.push({ raster: raster.width === width ? raster : newRaster(width, height), delay: args.delay });
      }
      const loops = args.loop ? 0 : 1;
      const bytes = format === 'webp' ? await encodeWebpAnimation(width, height, frames, loops, args.quality / 100, graphics) : encodeApng(width, height, frames, loops);
      const base = (files[0]!.name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'animation');
      const name = `${base}-animated.${format === 'webp' ? 'webp' : 'png'}`;
      const still = files.length === 1 ? ` Only one image was given, so this is a still ${format === 'webp' ? 'WebP' : 'PNG'}; add more images to animate.` : '';
      const timing = files.length === 1 ? 'one frame' : `${frames.length} frames, ${args.delay} ms each, ${loopText(loops)}`;
      if (format === 'webp') {
        return {
          text: `${name}: ${files.length === 1 ? 'WebP' : 'animated WebP'}, ${width} x ${height}, ${timing}, ${bytes.length} bytes.${still} Each frame was encoded at quality ${args.quality}, with full transparency; usually much smaller than a GIF of the same frames.`,
          data: { name, width, height, frames: frames.length, delayMs: args.delay, loops, quality: args.quality, bytes: bytes.length },
          files: [{ name, type: 'image/webp', bytes }],
        };
      }
      return {
        text: `${name}: APNG, ${width} x ${height}, ${timing}, ${bytes.length} bytes.${still} Lossless, with full transparency; programs that do not know APNG show the first frame.`,
        data: { name, width, height, frames: frames.length, delayMs: args.delay, loops, bytes: bytes.length },
        files: [{ name, type: 'image/png', bytes }],
      };
    },
  };
}

export const apngMaker = animationMaker('apng-make', 'apng');
export const webpMaker = animationMaker('webp-make', 'webp');
