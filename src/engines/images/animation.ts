// Animated images: read GIF, APNG and animated WebP into whole frames (with
// each format's disposal and blending rules applied), and write GIF, APNG and
// animated WebP. Frames are straight-alpha RGBA rasters with a delay each.
import { zlibSync } from 'fflate';
import type { Graphics } from '../../platform.ts';
import { ToolError } from '../../registry.ts';
import { buildGif, indexFrame } from '../compose/gif.ts';
import { describeKind, pngChunk, pngChunks, sniff, webpChunk, webpChunks, type Kind } from './formats.ts';
import { rasterOf, surfaceOf } from './io.ts';
import { cropRaster, newRaster, type Raster } from './pixels.ts';

export interface Frame { raster: Raster; delay: number }
export interface Animation {
  width: number; height: number; frames: Frame[]; loops: number; format: 'gif' | 'apng' | 'webp' | 'png';
  /** The file ends before its end marker, so frames after the cut are missing. */
  truncated?: boolean;
  /** What the file really is, for a still image read as one frame (a JPEG is not a PNG). */
  kind?: Kind;
}

/** Largest total pixel count (frames x width x height) read or written at once. */
const MAX_TOTAL = 200_000_000;
const guard = (width: number, height: number, frames: number) => {
  if (width * height * frames > MAX_TOTAL) throw new ToolError(`${frames} frames of ${width} x ${height} are too much to handle at once; use a shorter or smaller animation`);
};

/** Copy `top` onto `canvas` at (x, y): replacing the pixels, or blending "source over" on straight alpha. */
function paint(canvas: Raster, top: Raster, x: number, y: number, blend: boolean): void {
  for (let row = 0; row < top.height; row++) {
    const cy = row + y;
    if (cy < 0 || cy >= canvas.height) continue;
    for (let col = 0; col < top.width; col++) {
      const cx = col + x;
      if (cx < 0 || cx >= canvas.width) continue;
      const t = (row * top.width + col) * 4;
      const c = (cy * canvas.width + cx) * 4;
      const ta = top.data[t + 3]!;
      if (!blend || ta === 255) { canvas.data.set(top.data.subarray(t, t + 4), c); continue; }
      if (ta === 0) continue;
      const a = ta / 255;
      const ba = canvas.data[c + 3]! / 255;
      const out = a + ba * (1 - a);
      for (let k = 0; k < 3; k++) canvas.data[c + k] = Math.round((top.data[t + k]! * a + canvas.data[c + k]! * ba * (1 - a)) / out);
      canvas.data[c + 3] = Math.round(out * 255);
    }
  }
}

function clearRect(canvas: Raster, x: number, y: number, width: number, height: number): void {
  for (let row = Math.max(0, y); row < Math.min(canvas.height, y + height); row++) {
    canvas.data.fill(0, (row * canvas.width + Math.max(0, x)) * 4, (row * canvas.width + Math.min(canvas.width, x + width)) * 4);
  }
}

const copy = (raster: Raster): Raster => ({ data: raster.data.slice(), width: raster.width, height: raster.height });

// ------------------------------------------------------------------- GIF

function lzwDecode(data: Uint8Array, minCodeSize: number, count: number): Uint8Array {
  const out = new Uint8Array(count);
  const clear = 1 << minCodeSize;
  const end = clear + 1;
  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const length = new Int32Array(4096);
  for (let i = 0; i < clear; i++) { prefix[i] = -1; suffix[i] = i; length[i] = 1; }
  let size = minCodeSize + 1;
  let next = end + 1;
  let previous = -1;
  let bits = 0;
  let buffer = 0;
  let o = 0;
  const stack = new Uint8Array(4097);
  const firstOf = (code: number) => { let c = code; while (prefix[c]! >= 0) c = prefix[c]!; return suffix[c]!; };
  for (let i = 0; i < data.length && o < count; i++) {
    buffer |= data[i]! << bits;
    bits += 8;
    while (bits >= size && o < count) {
      const code = buffer & ((1 << size) - 1);
      buffer >>>= size;
      bits -= size;
      if (code === clear) { size = minCodeSize + 1; next = end + 1; previous = -1; continue; }
      if (code === end) return out;
      let emit: number;
      if (previous === -1) { if (code >= clear) throw new ToolError('This GIF is damaged: its compressed data is invalid'); emit = code; }
      else if (code < next) {
        emit = code;
        if (next < 4096) { prefix[next] = previous; suffix[next] = firstOf(code); length[next] = length[previous]! + 1; next++; }
      } else if (code === next && next < 4096) {
        // The code being defined right now: the previous string plus its own first byte.
        prefix[next] = previous; suffix[next] = firstOf(previous); length[next] = length[previous]! + 1; next++;
        emit = next - 1;
      } else throw new ToolError('This GIF is damaged: its compressed data is invalid');
      let c = emit;
      let n = 0;
      while (c >= 0) { stack[n++] = suffix[c]!; c = prefix[c]!; }
      while (n > 0 && o < count) out[o++] = stack[--n]!;
      previous = emit;
      if (next === 1 << size && size < 12) size++;
    }
  }
  return out;
}

export function decodeGif(bytes: Uint8Array): Animation {
  const head = String.fromCharCode(...bytes.subarray(0, 6));
  if (head !== 'GIF87a' && head !== 'GIF89a') throw new ToolError('This is not a GIF: it does not start with GIF87a or GIF89a');
  const u16 = (at: number) => bytes[at]! | (bytes[at + 1]! << 8);
  const width = u16(6);
  const height = u16(8);
  const packed = bytes[10]!;
  let at = 13;
  let globalTable: Uint8Array | undefined;
  if (packed & 0x80) { const size = 3 * (1 << ((packed & 7) + 1)); globalTable = bytes.subarray(at, at + size); at += size; }
  const canvas = newRaster(width, height);
  const frames: Frame[] = [];
  let loops = 1;
  let control = { disposal: 0, delay: 0, transparent: -1 };
  const subBlocks = (): Uint8Array => {
    const parts: Uint8Array[] = [];
    let total = 0;
    while (at < bytes.length) {
      const size = bytes[at++]!;
      if (size === 0) break;
      parts.push(bytes.subarray(at, at + size));
      total += size;
      at += size;
    }
    const out = new Uint8Array(total);
    let o = 0;
    for (const part of parts) { out.set(part, o); o += part.length; }
    return out;
  };
  let ended = false;
  while (at < bytes.length) {
    const block = bytes[at++]!;
    if (block === 0x3b) { ended = true; break; }
    if (block === 0x21) {
      const label = bytes[at++]!;
      const body = subBlocks();
      if (label === 0xf9 && body.length >= 4) control = { disposal: (body[0]! >> 2) & 7, delay: (body[1]! | (body[2]! << 8)) * 10, transparent: body[0]! & 1 ? body[3]! : -1 };
      else if (label === 0xff && String.fromCharCode(...body.subarray(0, 11)) === 'NETSCAPE2.0' && body.length >= 14 && body[11] === 1) {
        const count = body[12]! | (body[13]! << 8);
        loops = count === 0 ? 0 : count + 1;
      }
      continue;
    }
    if (block !== 0x2c) throw new ToolError(`This GIF is damaged: unexpected block 0x${block.toString(16)}`);
    const left = u16(at);
    const top = u16(at + 2);
    const w = u16(at + 4);
    const h = u16(at + 6);
    const flags = bytes[at + 8]!;
    at += 9;
    let table = globalTable;
    if (flags & 0x80) { const size = 3 * (1 << ((flags & 7) + 1)); table = bytes.subarray(at, at + size); at += size; }
    const minCode = bytes[at++]!;
    if (minCode < 2 || minCode > 11) throw new ToolError('This GIF is damaged: its LZW code size is invalid');
    const indices = lzwDecode(subBlocks(), minCode, w * h);
    guard(width, height, frames.length + 1);
    const saved = control.disposal === 3 ? copy(canvas) : undefined;
    // Interlaced images store rows in four passes: every 8th from 0, every 8th from 4, every 4th from 2, every 2nd from 1.
    const rows: number[] = [];
    if (flags & 0x40) for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]] as const) for (let y = start; y < h; y += step) rows.push(y);
    else for (let y = 0; y < h; y++) rows.push(y);
    rows.forEach((y, n) => {
      const cy = top + y;
      if (cy >= height) return;
      for (let x = 0; x < w; x++) {
        const cx = left + x;
        if (cx >= width) continue;
        const index = indices[n * w + x]!;
        if (index === control.transparent || !table || index * 3 + 2 >= table.length) continue;
        canvas.data.set([table[index * 3]!, table[index * 3 + 1]!, table[index * 3 + 2]!, 255], (cy * width + cx) * 4);
      }
    });
    frames.push({ raster: copy(canvas), delay: control.delay });
    if (control.disposal === 2) clearRect(canvas, left, top, w, h);
    else if (control.disposal === 3 && saved) canvas.data.set(saved.data);
    control = { disposal: 0, delay: 0, transparent: -1 };
  }
  if (frames.length === 0) throw new ToolError('This GIF has no frames');
  return { width, height, frames, loops, format: 'gif', ...(ended ? {} : { truncated: true }) };
}

// ------------------------------------------------------------------- PNG / APNG

/** A plain RGBA PNG, each row filtered with the filter whose output has the smallest sum of absolute values. */
export function encodePng(raster: Raster, extra: Uint8Array[] = []): Uint8Array {
  return assemblePng(raster.width, raster.height, extra, [{ type: 'IDAT', data: zlibSync(filtered(raster), { level: 6 }) }]);
}

/** An RGB PNG (no alpha channel) of an opaque raster: a quarter less to store than RGBA. */
export function encodeOpaquePng(raster: Raster): Uint8Array {
  const { data, width, height } = raster;
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 3) { rgb[j] = data[i]!; rgb[j + 1] = data[i + 1]!; rgb[j + 2] = data[i + 2]!; }
  return assemblePng(width, height, [], [{ type: 'IDAT', data: zlibSync(filtered({ data: rgb, width, height }, 3), { level: 6 }) }], 2);
}

function filtered(raster: { data: Uint8Array | Uint8ClampedArray; width: number; height: number }, channels = 4): Uint8Array {
  const { data, width, height } = raster;
  const stride = width * channels;
  const out = new Uint8Array((stride + 1) * height);
  const candidates = Array.from({ length: 5 }, () => new Uint8Array(stride));
  for (let y = 0; y < height; y++) {
    const row = data.subarray(y * stride, (y + 1) * stride);
    const up = y > 0 ? data.subarray((y - 1) * stride, y * stride) : undefined;
    let best = 0;
    let bestScore = Infinity;
    for (let type = 0; type < 5; type++) {
      const line = candidates[type]!;
      let score = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= channels ? row[i - channels]! : 0;
        const b = up ? up[i]! : 0;
        const c = up && i >= channels ? up[i - channels]! : 0;
        let predicted = 0;
        if (type === 1) predicted = a;
        else if (type === 2) predicted = b;
        else if (type === 3) predicted = (a + b) >> 1;
        else if (type === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); predicted = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        const value = (row[i]! - predicted) & 0xff;
        line[i] = value;
        score += value < 128 ? value : 256 - value;
      }
      if (score < bestScore) { bestScore = score; best = type; }
    }
    out[y * (stride + 1)] = best;
    out.set(candidates[best]!, y * (stride + 1) + 1);
  }
  return out;
}

function assemblePng(width: number, height: number, before: Uint8Array[], chunks: { type: string; data: Uint8Array }[], colourType = 6): Uint8Array {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr.set([8, colourType, 0, 0, 0], 8); // 8-bit RGBA (6) or RGB (2), no interlace
  const parts = [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr), ...before, ...chunks.map((chunk) => pngChunk(chunk.type, chunk.data)), pngChunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}


/** Decode a PNG, animated or not. Each APNG frame is rebuilt as a small PNG and decoded by the platform. */
export async function decodePngAnimation(bytes: Uint8Array, graphics: Graphics): Promise<Animation> {
  const { chunks } = pngChunks(bytes);
  const at = (chunk: { dataStart: number; dataEnd: number }) => bytes.subarray(chunk.dataStart, chunk.dataEnd);
  const ihdr = at(chunks[0]!);
  const view = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength);
  const width = view(ihdr).getUint32(0);
  const height = view(ihdr).getUint32(4);
  const actl = chunks.find((chunk) => chunk.type === 'acTL');
  if (!actl) {
    const surface = await graphics.decode(bytes);
    return { width, height, frames: [{ raster: rasterOf(surface), delay: 0 }], loops: 1, format: 'png' };
  }
  const loops = view(at(actl)).getUint32(4);
  // Chunks that every frame's PNG needs: palette, transparency and colour information before the image data.
  const shared: Uint8Array[] = [];
  for (const chunk of chunks) {
    if (chunk.type === 'IDAT' || chunk.type === 'fcTL' || chunk.type === 'fdAT') break;
    if (['PLTE', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT'].includes(chunk.type)) shared.push(bytes.subarray(chunk.start, chunk.end));
  }
  interface Pending { x: number; y: number; w: number; h: number; delay: number; dispose: number; blend: number; data: Uint8Array[] }
  const pending: Pending[] = [];
  let current: Pending | undefined;
  for (const chunk of chunks) {
    const data = at(chunk);
    if (chunk.type === 'fcTL') {
      const v = view(data);
      const num = v.getUint16(20);
      const den = v.getUint16(22) || 100;
      current = { w: v.getUint32(4), h: v.getUint32(8), x: v.getUint32(12), y: v.getUint32(16), delay: (num / den) * 1000, dispose: data[24]!, blend: data[25]!, data: [] };
      pending.push(current);
    } else if (chunk.type === 'IDAT' && current) current.data.push(data);
    else if (chunk.type === 'fdAT' && current) current.data.push(data.subarray(4));
  }
  guard(width, height, pending.length);
  const canvas = newRaster(width, height);
  const frames: Frame[] = [];
  for (let n = 0; n < pending.length; n++) {
    const frame = pending[n]!;
    if (frame.data.length === 0) continue;
    const frameHeader = ihdr.slice();
    view(frameHeader).setUint32(0, frame.w);
    view(frameHeader).setUint32(4, frame.h);
    const png = [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', frameHeader), ...shared, ...frame.data.map((data) => pngChunk('IDAT', data)), pngChunk('IEND', new Uint8Array(0))];
    const single = new Uint8Array(png.reduce((sum, part) => sum + part.length, 0));
    let o = 0;
    for (const part of png) { single.set(part, o); o += part.length; }
    const image = rasterOf(await graphics.decode(single));
    const saved = frame.dispose === 2 && n > 0 ? copy(canvas) : undefined;
    paint(canvas, image, frame.x, frame.y, frame.blend === 1);
    frames.push({ raster: copy(canvas), delay: frame.delay });
    // Disposal "previous" on the first frame means "background".
    if (frame.dispose === 1 || (frame.dispose === 2 && n === 0)) clearRect(canvas, frame.x, frame.y, frame.w, frame.h);
    else if (saved) canvas.data.set(saved.data);
  }
  return { width, height, frames, loops, format: 'apng' };
}

/** Write an APNG. Each frame after the first stores only the rectangle that changed, replacing those pixels. */
export function encodeApng(width: number, height: number, frames: readonly Frame[], loops: number): Uint8Array {
  const chunks: { type: string; data: Uint8Array }[] = [];
  const actl = new Uint8Array(8);
  new DataView(actl.buffer).setUint32(0, frames.length);
  new DataView(actl.buffer).setUint32(4, loops);
  let sequence = 0;
  let previous: Raster | undefined;
  frames.forEach((frame, n) => {
    let rect = { x: 0, y: 0, width, height };
    if (previous) {
      const changed = changedRect(previous, frame.raster);
      rect = changed ?? { x: 0, y: 0, width: 1, height: 1 };
    }
    const fctl = new Uint8Array(26);
    const v = new DataView(fctl.buffer);
    v.setUint32(0, sequence++);
    v.setUint32(4, rect.width);
    v.setUint32(8, rect.height);
    v.setUint32(12, rect.x);
    v.setUint32(16, rect.y);
    // Delays are stored as a fraction of 16-bit numbers: milliseconds over 1000 keeps them exact
    // up to 65.535 s; longer ones use hundredths, tenths or whole seconds.
    const ms = Math.round(frame.delay);
    const den = [1000, 100, 10, 1].find((d) => Math.round((ms * d) / 1000) <= 65535) ?? 1;
    v.setUint16(20, Math.min(65535, Math.round((ms * den) / 1000)));
    v.setUint16(22, den);
    fctl[24] = 0; // dispose: none, so the next frame paints over this one
    fctl[25] = 0; // blend: source, so its rectangle replaces what was there
    chunks.push({ type: 'fcTL', data: fctl });
    const part = rect.width === width && rect.height === height ? frame.raster : cropRaster(frame.raster, rect.x, rect.y, rect.width, rect.height);
    const compressed = zlibSync(filtered(part), { level: 6 });
    if (n === 0) chunks.push({ type: 'IDAT', data: compressed });
    else {
      const fdat = new Uint8Array(4 + compressed.length);
      new DataView(fdat.buffer).setUint32(0, sequence++);
      fdat.set(compressed, 4);
      chunks.push({ type: 'fdAT', data: fdat });
    }
    previous = frame.raster;
  });
  return assemblePng(width, height, [pngChunk('acTL', actl)], chunks);
}

function changedRect(a: Raster, b: Raster): { x: number; y: number; width: number; height: number } | undefined {
  const { width, height } = a;
  const one = new Uint32Array(a.data.buffer, a.data.byteOffset, width * height);
  const two = new Uint32Array(b.data.buffer, b.data.byteOffset, width * height);
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (one[y * width + x] === two[y * width + x]) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return right < 0 ? undefined : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

// ------------------------------------------------------------------- WebP

const u24 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);
const riff = (chunks: Uint8Array[]): Uint8Array => {
  const size = chunks.reduce((sum, chunk) => sum + chunk.length, 4);
  const out = new Uint8Array(8 + size);
  out.set([0x52, 0x49, 0x46, 0x46]);
  new DataView(out.buffer).setUint32(4, size, true);
  out.set([0x57, 0x45, 0x42, 0x50], 8);
  let at = 12;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
};

function vp8x(width: number, height: number, flags: number): Uint8Array {
  const data = new Uint8Array(10);
  data[0] = flags;
  data.set([(width - 1) & 0xff, ((width - 1) >> 8) & 0xff, ((width - 1) >> 16) & 0xff, (height - 1) & 0xff, ((height - 1) >> 8) & 0xff, ((height - 1) >> 16) & 0xff], 4);
  return webpChunk('VP8X', data);
}

export async function decodeWebpAnimation(bytes: Uint8Array, graphics: Graphics): Promise<Animation> {
  const chunks = webpChunks(bytes);
  const header = chunks.find((chunk) => chunk.type === 'VP8X');
  const animated = header && (bytes[header.dataStart]! & 0x02) !== 0;
  if (!animated) {
    const surface = await graphics.decode(bytes);
    return { width: surface.width, height: surface.height, frames: [{ raster: rasterOf(surface), delay: 0 }], loops: 1, format: 'webp' };
  }
  const width = u24(bytes, header.dataStart + 4) + 1;
  const height = u24(bytes, header.dataStart + 7) + 1;
  const anim = chunks.find((chunk) => chunk.type === 'ANIM');
  const loops = anim ? bytes[anim.dataStart + 4]! | (bytes[anim.dataStart + 5]! << 8) : 0;
  const parts = chunks.filter((chunk) => chunk.type === 'ANMF');
  guard(width, height, parts.length);
  const canvas = newRaster(width, height);
  const frames: Frame[] = [];
  let dispose: { x: number; y: number; w: number; h: number } | undefined;
  for (const part of parts) {
    const d = part.dataStart;
    const x = u24(bytes, d) * 2;
    const y = u24(bytes, d + 3) * 2;
    const w = u24(bytes, d + 6) + 1;
    const h = u24(bytes, d + 9) + 1;
    const delay = u24(bytes, d + 12);
    const flags = bytes[d + 15]!;
    // The frame's own chunks (ALPH, VP8 or VP8L), wrapped as a still WebP for the platform's decoder.
    const inner: Uint8Array[] = [];
    let at = d + 16;
    let hasAlpha = false;
    while (at + 8 <= part.dataEnd) {
      const type = String.fromCharCode(...bytes.subarray(at, at + 4));
      const length = bytes[at + 4]! | (bytes[at + 5]! << 8) | (bytes[at + 6]! << 16) | (bytes[at + 7]! << 24);
      const end = at + 8 + length + (length & 1);
      if (type === 'ALPH') hasAlpha = true;
      if (type === 'ALPH' || type === 'VP8 ' || type === 'VP8L') inner.push(bytes.subarray(at, Math.min(end, part.dataEnd)));
      at = end;
    }
    if (inner.length === 0) throw new ToolError('This animated WebP is damaged: a frame has no image data');
    const still = hasAlpha ? riff([vp8x(w, h, 0x10), ...inner]) : riff(inner);
    const image = rasterOf(await graphics.decode(still));
    if (dispose) clearRect(canvas, dispose.x, dispose.y, dispose.w, dispose.h);
    paint(canvas, image, x, y, (flags & 0x02) === 0);
    frames.push({ raster: copy(canvas), delay });
    dispose = flags & 0x01 ? { x, y, w, h } : undefined;
  }
  if (frames.length === 0) throw new ToolError('This animated WebP has no frames');
  // The RIFF header gives the file's length; a shorter file was cut.
  const declared = (bytes[4]! | (bytes[5]! << 8) | (bytes[6]! << 16) | (bytes[7]! << 24)) >>> 0;
  return { width, height, frames, loops, format: 'webp', ...(declared + 8 > bytes.length ? { truncated: true } : {}) };
}

/** Write an animated WebP from whole frames, each encoded by the platform at `quality` (0-1). */
export async function encodeWebpAnimation(width: number, height: number, frames: readonly Frame[], loops: number, quality: number, graphics: Graphics): Promise<Uint8Array> {
  if (width > 16384 || height > 16384) throw new ToolError('WebP images can be at most 16384 pixels on a side');
  const anmf: Uint8Array[] = [];
  let anyAlpha = false;
  for (const frame of frames) {
    const still = await graphics.encode(surfaceOf(graphics, frame.raster), 'webp', quality);
    const inner = webpChunks(still).filter((chunk) => chunk.type === 'ALPH' || chunk.type === 'VP8 ' || chunk.type === 'VP8L');
    if (inner.length === 0) throw new ToolError('The WebP encoder returned a file without image data');
    // Lossless frames keep alpha inside VP8L; lossy ones carry it in ALPH.
    if (inner.some((chunk) => chunk.type === 'ALPH') || inner.some((chunk) => chunk.type === 'VP8L' && (still[chunk.dataStart + 4]! & 0x10))) anyAlpha = true;
    const body = inner.map((chunk) => still.subarray(chunk.start, chunk.end));
    const head = new Uint8Array(16);
    head.set([(width - 1) & 0xff, ((width - 1) >> 8) & 0xff, ((width - 1) >> 16) & 0xff, (height - 1) & 0xff, ((height - 1) >> 8) & 0xff, ((height - 1) >> 16) & 0xff], 6);
    const delay = Math.min(0xffffff, Math.round(frame.delay));
    head.set([delay & 0xff, (delay >> 8) & 0xff, (delay >> 16) & 0xff], 12);
    head[15] = 0x02; // no blending: each whole frame replaces the canvas; no disposal
    const data = new Uint8Array(16 + body.reduce((sum, chunk) => sum + chunk.length, 0));
    data.set(head);
    let at = 16;
    for (const chunk of body) { data.set(chunk, at); at += chunk.length; }
    anmf.push(webpChunk('ANMF', data));
  }
  const animInfo = new Uint8Array(6);
  animInfo[4] = loops & 0xff;
  animInfo[5] = (loops >> 8) & 0xff;
  return riff([vp8x(width, height, 0x02 | (anyAlpha ? 0x10 : 0)), webpChunk('ANIM', animInfo), ...anmf]);
}

// ------------------------------------------------------------------- GIF writing

export function encodeGifAnimation(width: number, height: number, frames: readonly Frame[], loops: number): { bytes: Uint8Array; reduced: number } {
  if (width > 65535 || height > 65535) throw new ToolError('GIF frames cannot be larger than 65535 pixels on a side');
  let reduced = 0;
  const indexed = frames.map((frame) => {
    const out = indexFrame(frame.raster as unknown as ImageData);
    if (out.reduced) reduced++;
    return out;
  });
  return { bytes: buildGif(width, height, indexed, frames.map((frame) => frame.delay), loops), reduced };
}

// ------------------------------------------------------------------- reading any

/** Read an animation, or a still image as one frame. `name` is the file's name, for errors. */
export async function readAnimation(bytes: Uint8Array, graphics: Graphics, name = 'The file'): Promise<Animation> {
  if (bytes.length === 0) throw new ToolError(`${name} is empty`);
  const head = String.fromCharCode(...bytes.subarray(0, 16));
  if (head.startsWith('GIF8')) return decodeGif(bytes);
  if (head.startsWith('\x89PNG')) return decodePngAnimation(bytes, graphics);
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return decodeWebpAnimation(bytes, graphics);
  const surface = await graphics.decode(bytes).catch(() => {
    const actual = describeKind(bytes);
    throw new ToolError(`${name} is ${actual ? `${actual}, ` : ''}not a GIF, PNG or WebP animation${actual ? '' : ' or an image that can be read here'}`);
  });
  return { width: surface.width, height: surface.height, frames: [{ raster: rasterOf(surface), delay: 0 }], loops: 1, format: 'png', kind: sniff(bytes) };
}

/**
 * A copy of a GIF with each image's delay replaced by `delays` (hundredths of a second), every other byte
 * kept; undefined when the GIF cannot be patched like that (an image with no graphic control block to hold
 * a delay, a different number of images, or a file cut short).
 */
export function setGifDelays(bytes: Uint8Array, delays: readonly number[]): Uint8Array | undefined {
  const out = bytes.slice();
  const tableSize = (flags: number) => (flags & 0x80 ? 3 * (1 << ((flags & 7) + 1)) : 0);
  let at = 13 + tableSize(out[10]!);
  const skipSubBlocks = () => { while (at < out.length) { const size = out[at++]!; if (size === 0) return; at += size; } };
  let control = -1; // where the delay of the graphic control block waiting for the next image is
  let image = 0;
  while (at < out.length) {
    const block = out[at++]!;
    if (block === 0x3b) return image === delays.length ? out : undefined;
    if (block === 0x21) {
      const label = out[at++]!;
      if (label === 0xf9 && out[at]! >= 4) control = at + 2; // block size, packed fields, then the delay
      skipSubBlocks();
    } else if (block === 0x2c) {
      const flags = out[at + 8]!;
      at += 9 + tableSize(flags) + 1; // descriptor, local colour table, LZW code size
      skipSubBlocks();
      if (control < 0 || image >= delays.length) return undefined;
      const value = Math.min(65535, Math.max(0, Math.round(delays[image++]!)));
      out[control] = value & 0xff;
      out[control + 1] = value >> 8;
      control = -1;
    } else return undefined;
  }
  return undefined;
}
