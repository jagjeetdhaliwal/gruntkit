// A reader for Photoshop documents (PSD, and PSB for large documents): the
// flattened composite image Photoshop stores for other programs, and the pixels
// of each layer. Blend modes, effects and adjustment layers are not applied.
import { unzlibSync } from 'fflate';
import { ToolError } from '../../registry.ts';
import { newRaster, to8, type Raster } from './pixels.ts';
import { charCodes } from '../extremes.ts';

const fail = (why: string): never => { throw new ToolError(`This PSD cannot be read: ${why}`); };

export interface PsdLayer { name: string; top: number; left: number; width: number; height: number; hidden: boolean; opacity: number; blend: string; raster?: Raster; kind: 'pixels' | 'group' | 'group end' | 'empty' }
export interface Psd { width: number; height: number; depth: number; mode: string; channels: number; composite?: Raster; layers: PsdLayer[]; psb: boolean; /** Layer records in the file, groups included, whether or not they were read. */ layerCount: number }

/** Photoshop's names for its four-letter blend mode keys. */
const BLEND_NAMES: Record<string, string> = {
  pass: 'Pass Through', norm: 'Normal', diss: 'Dissolve', dark: 'Darken', 'mul ': 'Multiply', idiv: 'Color Burn', lbrn: 'Linear Burn', dkCl: 'Darker Color',
  lite: 'Lighten', scrn: 'Screen', 'div ': 'Color Dodge', lddg: 'Linear Dodge (Add)', lgCl: 'Lighter Color', over: 'Overlay', sLit: 'Soft Light', hLit: 'Hard Light',
  vLit: 'Vivid Light', lLit: 'Linear Light', pLit: 'Pin Light', hMix: 'Hard Mix', diff: 'Difference', smud: 'Exclusion', fsub: 'Subtract', fdiv: 'Divide',
  'hue ': 'Hue', 'sat ': 'Saturation', colr: 'Color', 'lum ': 'Luminosity',
};

/** The blend mode's name as Photoshop shows it. Some writers store the key byte-reversed ("mron"), so that is tried too. */
export const blendName = (key: string): string => BLEND_NAMES[key] ?? BLEND_NAMES[[...key].reverse().join('')] ?? key.trim();

const MODES: Record<number, string> = { 0: 'bitmap', 1: 'greyscale', 2: 'indexed', 3: 'RGB', 4: 'CMYK', 7: 'multichannel', 8: 'duotone', 9: 'Lab' };

class Reader {
  at = 0;
  readonly view: DataView;
  readonly bytes: Uint8Array;
  readonly psb: boolean;
  constructor(bytes: Uint8Array, psb: boolean) { this.bytes = bytes; this.psb = psb; this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }
  need(n: number) { if (this.at + n > this.bytes.length) fail('the file ends early'); }
  u8() { this.need(1); return this.bytes[this.at++]!; }
  u16() { this.need(2); const v = this.view.getUint16(this.at); this.at += 2; return v; }
  i16() { this.need(2); const v = this.view.getInt16(this.at); this.at += 2; return v; }
  u32() { this.need(4); const v = this.view.getUint32(this.at); this.at += 4; return v; }
  i32() { this.need(4); const v = this.view.getInt32(this.at); this.at += 4; return v; }
  /** A section length: 4 bytes, or 8 in PSB where the format says so. */
  len(wide = true) { if (this.psb && wide) { const hi = this.u32(); return hi * 2 ** 32 + this.u32(); } return this.u32(); }
  text(n: number) { this.need(n); const s = charCodes(this.bytes.subarray(this.at, this.at + n)); this.at += n; return s; }
  take(n: number) { this.need(n); const s = this.bytes.subarray(this.at, this.at + n); this.at += n; return s; }
}

/** PackBits: a header n of 0-127 copies n + 1 bytes, -1 to -127 repeats the next byte 1 - n times, -128 is skipped. */
function unpackBits(source: Uint8Array, out: Uint8Array, outAt: number, length: number): void {
  let i = 0;
  let o = outAt;
  const end = outAt + length;
  while (o < end && i < source.length) {
    const n = (source[i++]! << 24) >> 24;
    if (n >= 0) { out.set(source.subarray(i, i + n + 1).subarray(0, end - o), o); o += n + 1; i += n + 1; }
    else if (n !== -128) { out.fill(source[i++]!, o, Math.min(end, o + 1 - n)); o += 1 - n; }
  }
}

/**
 * Read `count` channels of `width` x `height` samples. `compression` is 0 raw, 1 PackBits (with a table
 * of row byte counts), 2 zlib, or 3 zlib with byte-delta prediction.
 */
function readPlanes(r: Reader, compression: number, width: number, height: number, depth: number, count: number, sizes?: number[], stored = count): Uint8Array[] {
  const bytesPer = depth === 1 ? 0 : depth / 8;
  const rowBytes = depth === 1 ? Math.ceil(width / 8) : width * bytesPer;
  const planeBytes = rowBytes * height;
  const planes: Uint8Array[] = [];
  if (compression === 0) {
    for (let c = 0; c < count; c++) planes.push(r.take(planeBytes).slice());
  } else if (compression === 1) {
    const counts: number[] = [];
    // The table of row byte counts covers every stored channel, even those not wanted.
    for (let n = 0; n < stored * height; n++) counts.push(r.psb ? r.u32() : r.u16());
    for (let c = 0; c < count; c++) {
      const plane = new Uint8Array(planeBytes);
      for (let y = 0; y < height; y++) unpackBits(r.take(counts[c * height + y]!), plane, y * rowBytes, rowBytes);
      planes.push(plane);
    }
  } else if (compression === 2 || compression === 3) {
    if (!sizes) fail('the merged image uses zlib compression, which only layers may use');
    for (let c = 0; c < count; c++) {
      let plane: Uint8Array;
      try { plane = unzlibSync(r.take(sizes![c]!)); } catch { return fail('a zlib-compressed channel is damaged'); }
      if (compression === 3) {
        // Prediction stores each sample as the difference from the one to its left, per row.
        if (depth === 8) for (let y = 0; y < height; y++) for (let x = 1; x < width; x++) plane[y * width + x] = (plane[y * width + x]! + plane[y * width + x - 1]!) & 0xff;
        else if (depth === 16) {
          const view = new DataView(plane.buffer, plane.byteOffset);
          for (let y = 0; y < height; y++) for (let x = 1; x < width; x++) view.setUint16((y * width + x) * 2, (view.getUint16((y * width + x) * 2) + view.getUint16((y * width + x - 1) * 2)) & 0xffff);
        } else fail('32-bit predicted zlib layers are not supported');
      }
      planes.push(plane);
    }
  } else fail(`compression method ${compression} is unknown`);
  return planes;
}

/** Sample `n` of a plane as 0-255. */
function sampleOf(plane: Uint8Array, n: number, depth: number, width: number): number {
  if (depth === 8) return plane[n]!;
  if (depth === 16) return Math.round(((plane[n * 2]! << 8) | plane[n * 2 + 1]!) / 257);
  if (depth === 32) return to8(new DataView(plane.buffer, plane.byteOffset).getFloat32(n * 4) * 255);
  const x = n % width;
  const y = Math.floor(n / width);
  return (plane[y * Math.ceil(width / 8) + (x >> 3)]! >> (7 - (x & 7))) & 1 ? 0 : 255; // bitmap: 1 is black
}

/** Lab (D50) to sRGB, each 0-255. */
function labToRgb(l8: number, a8: number, b8: number): [number, number, number] {
  const L = (l8 / 255) * 100;
  const a = a8 - 128;
  const b = b8 - 128;
  const fy = (L + 16) / 116;
  const f = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
  // D50 white, then the Bradford-adapted matrix to linear sRGB (D65).
  const X = 0.9642 * f(fy + a / 500);
  const Y = f(fy);
  const Z = 0.8249 * f(fy - b / 200);
  const lin = [
    3.1338561 * X - 1.6168667 * Y - 0.4906146 * Z,
    -0.9787684 * X + 1.9161415 * Y + 0.0334540 * Z,
    0.0719453 * X - 0.2289914 * Y + 1.4052427 * Z,
  ];
  const gamma = (v: number) => to8(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  return [gamma(lin[0]!), gamma(lin[1]!), gamma(lin[2]!)];
}

/** Combine colour planes into RGBA by colour mode. `alpha` is an optional transparency plane. */
function toRaster(planes: Uint8Array[], alpha: Uint8Array | undefined, width: number, height: number, depth: number, mode: number, palette: Uint8Array | undefined): Raster {
  const raster = newRaster(width, height);
  const s = (plane: Uint8Array | undefined, n: number) => (plane ? sampleOf(plane, n, depth, width) : 0);
  for (let n = 0; n < width * height; n++) {
    let rgb: [number, number, number];
    if (mode === 3) rgb = [s(planes[0], n), s(planes[1], n), s(planes[2], n)];
    else if (mode === 4) {
      // Stored values are 255 for no ink; this is the plain conversion without a colour profile.
      const k = s(planes[3], n) / 255;
      rgb = [to8(s(planes[0], n) * k), to8(s(planes[1], n) * k), to8(s(planes[2], n) * k)];
    } else if (mode === 9) rgb = labToRgb(s(planes[0], n), s(planes[1], n), s(planes[2], n));
    else if (mode === 2) { const i = planes[0]![n]!; rgb = palette ? [palette[i]!, palette[256 + i]!, palette[512 + i]!] : [i, i, i]; }
    else { const v = s(planes[0], n); rgb = [v, v, v]; }
    raster.data.set([rgb[0], rgb[1], rgb[2], alpha ? sampleOf(alpha, n, depth, width) : 255], n * 4);
  }
  return raster;
}

const COLOR_CHANNELS: Record<number, number> = { 0: 1, 1: 1, 2: 1, 3: 3, 4: 4, 7: 1, 8: 1, 9: 3 };

export function readPsd(bytes: Uint8Array, options: { layers: boolean }): Psd {
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== '8BPS') fail('it does not start with "8BPS"');
  const version = (bytes[4]! << 8) | bytes[5]!;
  if (version !== 1 && version !== 2) fail(`version ${version} is unknown`);
  const r = new Reader(bytes, version === 2);
  r.at = 12;
  const channels = r.u16();
  const height = r.u32();
  const width = r.u32();
  const depth = r.u16();
  const modeNumber = r.u16();
  if (![1, 8, 16, 32].includes(depth)) fail(`bit depth ${depth} is not supported`);
  const mode = MODES[modeNumber] ?? fail(`colour mode ${modeNumber} is unknown`);
  const colorChannels = COLOR_CHANNELS[modeNumber]!;
  const modeLength = r.u32();
  const palette = modeNumber === 2 ? r.take(modeLength) : (r.take(modeLength), undefined);
  { const skip = r.u32(); r.need(skip); r.at += skip; } // image resources

  const layers: PsdLayer[] = [];
  const sectionLength = r.len();
  r.need(sectionLength); // A section running past the end means the file was cut short.
  const sectionEnd = r.at + sectionLength;
  // A negative layer count says the merged image's first extra channel is its transparency.
  let mergedAlpha = false;
  let layerCount = 0;
  if (sectionLength > 0) {
    const infoLength = r.len();
    const infoEnd = r.at + infoLength;
    if (infoLength > 0) {
      const signed = r.i16();
      mergedAlpha = signed < 0;
      layerCount = Math.abs(signed);
      const count = options.layers ? Math.abs(signed) : 0;
      const records: { layer: PsdLayer; channels: { id: number; length: number }[] }[] = [];
      for (let n = 0; n < count; n++) {
        const top = r.i32();
        const left = r.i32();
        const bottom = r.i32();
        const right = r.i32();
        const channelCount = r.u16();
        const list = Array.from({ length: channelCount }, () => ({ id: r.i16(), length: r.len() }));
        if (r.text(4) !== '8BIM') fail('a layer record is damaged (no 8BIM signature)');
        const blend = r.text(4);
        const opacity = r.u8();
        r.u8(); // clipping
        const flags = r.u8();
        r.u8(); // filler
        const extraLength = r.u32();
        const extraEnd = r.at + extraLength;
        { const skip = r.u32(); r.at += skip; } // layer mask data
        { const skip = r.u32(); r.at += skip; } // blending ranges
        const nameLength = r.u8();
        let name = r.text(nameLength);
        r.at += (4 - ((nameLength + 1) % 4)) % 4;
        let kind: PsdLayer['kind'] = 'pixels';
        // Additional layer information: a Unicode name and the group markers.
        while (r.at + 12 <= extraEnd) {
          const signature = r.text(4);
          if (signature !== '8BIM' && signature !== '8B64') break;
          const key = r.text(4);
          const wide = r.psb && ['LMsk', 'Lr16', 'Lr32', 'Layr', 'Mt16', 'Mt32', 'Mtrn', 'Alph', 'FMsk', 'lnk2', 'FEid', 'FXid', 'PxSD'].includes(key);
          const length = r.len(wide);
          const start = r.at;
          if (key === 'luni' && length >= 4) {
            const chars = r.u32();
            let text = '';
            for (let k = 0; k < chars; k++) text += String.fromCharCode(r.u16());
            name = text.replace(/\0+$/, '');
          } else if (key === 'lsct' && length >= 4) {
            const type = r.u32();
            if (type === 1 || type === 2) kind = 'group';
            else if (type === 3) kind = 'group end';
          }
          r.at = start + length;
          if (r.at % 2) r.at++;
        }
        r.at = extraEnd;
        const layer: PsdLayer = { name, top, left, width: Math.max(0, right - left), height: Math.max(0, bottom - top), hidden: (flags & 2) !== 0, opacity: Math.round((opacity / 255) * 100), blend, kind };
        if (kind === 'pixels' && (layer.width === 0 || layer.height === 0)) layer.kind = 'empty';
        records.push({ layer, channels: list });
      }
      for (const { layer, channels: list } of records) {
        const planes = new Map<number, Uint8Array>();
        for (const channel of list) {
          const start = r.at;
          const end = start + channel.length;
          const compression = channel.length >= 2 ? r.u16() : 0;
          // The user mask (-2) and real user mask (-3) have their own size; they are skipped.
          if (layer.kind === 'pixels' && channel.id >= -1 && channel.length > 2) {
            const plane = readPlanes(r, compression, layer.width, layer.height, depth, 1, [channel.length - 2])[0]!;
            planes.set(channel.id, plane);
          }
          r.at = end;
        }
        if (layer.kind === 'pixels') {
          const colour = Array.from({ length: colorChannels }, (_, c) => planes.get(c) ?? new Uint8Array(layer.width * layer.height * Math.max(1, depth / 8)));
          layer.raster = toRaster(colour, planes.get(-1), layer.width, layer.height, depth, modeNumber, palette);
        }
        layers.push(layer);
      }
    }
    r.at = infoEnd;
  }
  r.at = sectionEnd;

  // The merged image: all channels, in order, one compression method for all. Every PSD has this
  // section (blank when saved without "Maximise compatibility"), so a file that ends before it is cut short.
  r.need(2);
  let composite: Raster | undefined;
  if (r.at + 2 <= bytes.length) {
    const compression = r.u16();
    const count = Math.min(channels, colorChannels + (mergedAlpha ? 1 : 0));
    const planes = readPlanes(r, compression, width, height, depth, count, undefined, channels);
    composite = toRaster(planes.slice(0, colorChannels), mergedAlpha ? planes[colorChannels] : undefined, width, height, depth, modeNumber, palette);
  }
  // Photoshop lists layers bottom first; show them top first, as its Layers panel does.
  return { width, height, depth, mode, channels, ...(composite ? { composite } : {}), layers: layers.reverse(), psb: version === 2, layerCount };
}
