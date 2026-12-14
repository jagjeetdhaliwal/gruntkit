import { need } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { loadImage, rasterOf, surfaceOf } from '../images/io.ts';

// Least-significant-bit steganography: the message is written into the lowest
// bit of the red, green and blue values of fully opaque pixels, left to right,
// top to bottom. A 4-byte marker "GKS1" and a 4-byte big-endian length come
// first. The change to each colour is at most 1 in 255, invisible to the eye.
// The result must stay a PNG: any lossy re-save (JPEG, most chat apps) wipes it.

const MAGIC = [0x47, 0x4b, 0x53, 0x31]; // "GKS1"
const HEADER = 8;

function slots(data: Uint8ClampedArray): number[] {
  const out: number[] = [];
  for (let p = 0; p < data.length; p += 4) if (data[p + 3] === 255) out.push(p, p + 1, p + 2);
  return out;
}

function readBytes(data: Uint8ClampedArray, positions: number[], start: number, count: number): Uint8Array {
  const out = new Uint8Array(count);
  for (let i = 0; i < count * 8; i++) {
    const at = positions[start * 8 + i];
    if (at === undefined) throw new ToolError('No hidden message found in this image');
    out[i >> 3] = (out[i >> 3]! << 1) | (data[at]! & 1);
  }
  return out;
}

export const steganography: Engine = {
  id: 'steganography',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'The picture: any image to hide a message in, or a PNG made by this tool to read one from.', required: true, accept: ['image/*'] },
    mode: { type: 'enum', values: ['hide', 'reveal'], description: 'hide writes the message into the picture and returns a PNG; reveal reads it back.', default: 'hide' },
    message: { type: 'text', description: 'hide: the text to hide. To keep it secret as well as hidden, encrypt it first (encrypt-text).', default: '' },
  },
  async run({ input, mode, message }, platform) {
    const graphics = need(platform, 'graphics');
    const file = input as FileData;
    const { surface } = await loadImage(file, graphics);
    const raster = rasterOf(surface);
    const positions = slots(raster.data);
    const capacity = Math.max(0, Math.floor(positions.length / 8) - HEADER);

    if (mode === 'reveal') {
      const header = readBytes(raster.data, positions, 0, HEADER);
      if (MAGIC.some((b, i) => header[i] !== b)) throw new ToolError('No hidden message found: this image does not carry the marker this tool writes (it may have been re-saved or compressed)');
      const length = ((header[4]! << 24) | (header[5]! << 16) | (header[6]! << 8) | header[7]!) >>> 0;
      if (length > capacity) throw new ToolError('The hidden length is larger than the image can hold; the image was altered');
      const bytes = readBytes(raster.data, positions, HEADER, length);
      let text: string;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { throw new ToolError('The hidden data is not valid UTF-8 text; the image was altered'); }
      return { text, data: { bytes: length, capacity } };
    }

    const payload = new TextEncoder().encode(message);
    if (payload.length === 0) throw new ToolError('Type a message to hide');
    if (payload.length > capacity) {
      // Only fully opaque pixels carry data, so a larger picture with the same transparency would not help.
      const opaque = positions.length / 3;
      const pixels = raster.width * raster.height;
      if (opaque === 0) throw new ToolError('This picture has no fully opaque pixels to hide data in (it is transparent); use a photo or a picture without transparency');
      throw new ToolError(`The message is ${payload.length} bytes; this ${raster.width} x ${raster.height} image holds at most ${capacity} (3 bits per opaque pixel${opaque < pixels ? `, and only ${opaque} of its ${pixels} pixels are fully opaque` : ''}). Use a larger picture${opaque < pixels ? ' or one without transparency' : ''}`);
    }
    const all = new Uint8Array(HEADER + payload.length);
    all.set(MAGIC);
    new DataView(all.buffer).setUint32(4, payload.length);
    all.set(payload, HEADER);
    const data = new Uint8ClampedArray(raster.data);
    let changed = 0;
    for (let i = 0; i < all.length * 8; i++) {
      const bit = (all[i >> 3]! >> (7 - (i & 7))) & 1;
      const at = positions[i]!;
      const next = (data[at]! & 0xfe) | bit;
      if (next !== data[at]) changed++;
      data[at] = next;
    }
    const out = surfaceOf(graphics, { data, width: raster.width, height: raster.height });
    const bytes = await graphics.encode(out, 'png');
    const name = `${file.name.replace(/\.[^.]+$/, '')}-hidden.png`;
    return {
      text: `Hid ${payload.length} bytes in ${name} (${raster.width} x ${raster.height}, room for ${capacity}); ${changed} colour values changed by 1. Share the PNG as a file: re-compressing it destroys the message.`,
      data: { bytes: payload.length, capacity, changed, width: raster.width, height: raster.height },
      files: [{ name, type: 'image/png', bytes }],
    };
  },
};
