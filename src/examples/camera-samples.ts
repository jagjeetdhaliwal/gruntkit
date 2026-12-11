// Tiny image files in formats no canvas writes, for the camera-formats examples.
// DNG, XCF and OpenEXR files are written byte by byte from their published
// specifications (Adobe DNG 1.4, GIMP's xcf.txt, the OpenEXR file layout).
// The HEIC, JPEG 2000 and JPEG XL samples were made for Gruntkit from one 24 x 16
// picture (left half #e03020, right half #2050d0) with macOS sips, OpenJPEG's
// opj_compress (lossless) and libjxl's cjxl -d 0 (lossless), and are kept here as
// base64.

const bytesOf = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

export const HEIC_SAMPLE = bytesOf(
  'AAAAJGZ0eXBoZWl4AAAAAG1pZjFNaVByTWlIQW1pYWZoZWl4AAABe21ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAANtpcHJwAAAAu2lwY28AAAATY29scm5jbHgAAgACAAaAAAAAFGlzcGUAAAAAAAAAGAAAABAAAAAJaXJvdAAAAAAQcGl4aQAAAAADCgoKAAAAc2h2Y0MBAiAAAACwAAAAAAAe8AD8/fr6AAALA6AAAQAYQAEMAf//AiAAAAMAsAAAAwAAAwAeFwJAoQABACRCAQECIAAAAwCwAAADAAADAB6gFCBBwIsMtiBe5FlU3AgIGAKiAAEACUQBwGCcshEU2QAAABhpcG1hAAAAAAAAAAEAAQWBAgSFgwAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAGvAAAAYQAAAAFtZGF0AAAAAAAAAHEAAABdKAGvo8OALD6t/hn//+YA7LwR9AprWNiq1c6PIZu6g8pi5ryFUmgMz1Qd/3h5b7f/raVjSX9ck5UDsftp9zUp/+Px4v1TWyD0EnpSPo7P+3XBIjrv+VLebIz7Uq+A');

export const JP2_SAMPLE = bytesOf(
  'AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAAAtanAyaAAAABZpaGRyAAAAEAAAABgAAwcHAAAAAAAPY29scgEAAAAAABAAAAEmanAyY/9P/1EALwAAAAAAGAAAABAAAAAAAAAAAAAAABgAAAAQAAAAAAAAAAAAAwcBAQcBAQcBAf9SAAwAAAABAQEEBAAB/1wAB0BASEhQ/2QAJQABQ3JlYXRlZCBieSBPcGVuSlBFRyB2ZXJzaW9uIDIuNS40/5AACgAAAAAAqwAB/5PH1E4RUFAV4CtpuiMAAAYSD0noAADB/sSb0/RrD7GsPshLsLOAZ/ObEUPfgRg2mA8p+aLQ6JxfH0fR4Dx9IAE89POrdPvL98xsQb/mRoUQD9+BUBQAWBXgIuuJ3skdyV82RpHjnh12KEhGo6UdBsmE/0Qrx/IQcUPXoAUQD8B8IgArsLhvx9oQACuwxPwPuIRfx9oQACxcuhMWyTBf/9k=');

/** The same picture as a bare JPEG 2000 codestream (.j2k), with no JP2 boxes around it. */
export const J2K_SAMPLE = JP2_SAMPLE.subarray(JP2_SAMPLE.length - 286);

export const JXL_SAMPLE = bytesOf('/woDQSQIBAEAhABLGIsVANSMGWPMjLxACACSNAcAhkTAf4QDUWAhzaRCOQY=');

// ----------------------------------------------------------------- TIFF and DNG

type TiffEntry = { tag: number; type: number; values: number[] | string };
const TIFF_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 10: 8 };

/** A little-endian TIFF with one IFD whose single strip (tag 273) holds `data`. */
function tiff(entries: TiffEntry[], data: Uint8Array): Uint8Array {
  const sorted = [...entries].sort((a, b) => a.tag - b.tag);
  const encoded = sorted.map((entry) => {
    const bytes: number[] = [];
    if (typeof entry.values === 'string') {
      for (const c of entry.values) bytes.push(c.charCodeAt(0));
      bytes.push(0);
      return { entry, bytes, count: bytes.length };
    }
    const rational = entry.type === 5 || entry.type === 10;
    const width = rational ? 4 : TIFF_SIZE[entry.type]!;
    for (const value of entry.values) for (let i = 0; i < width; i++) bytes.push(((value >>> 0) >>> (8 * i)) & 0xff);
    return { entry, bytes, count: rational ? entry.values.length / 2 : entry.values.length };
  });
  let extra = 8 + 2 + sorted.length * 12 + 4;
  const places = encoded.map((item) => {
    if (item.bytes.length <= 4) return 0;
    const at = extra;
    extra += item.bytes.length + (item.bytes.length & 1);
    return at;
  });
  const out = new Uint8Array(extra + data.length);
  const view = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]);
  view.setUint32(4, 8, true);
  view.setUint16(8, sorted.length, true);
  encoded.forEach((item, n) => {
    const at = 10 + n * 12;
    view.setUint16(at, item.entry.tag, true);
    view.setUint16(at + 2, item.entry.type, true);
    view.setUint32(at + 4, item.count, true);
    if (item.entry.tag === 273) view.setUint32(at + 8, extra, true);
    else if (item.bytes.length <= 4) out.set(item.bytes, at + 8);
    else { view.setUint32(at + 8, places[n]!, true); out.set(item.bytes, places[n]!); }
  });
  out.set(data, extra);
  return out;
}

/**
 * A 32 x 24 raw DNG from a made-up camera: 16-bit samples behind an RGGB colour filter, white level
 * 4095, an identity-like colour matrix (sRGB primaries). The left half saw red light, the right half blue.
 */
export function dngSample(): Uint8Array {
  const width = 32;
  const height = 24;
  const data = new Uint8Array(width * height * 2);
  const view = new DataView(data.buffer);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const filter = y % 2 === 0 ? (x % 2 === 0 ? 0 : 1) : (x % 2 === 0 ? 1 : 2);
      const light = x < width / 2 ? [3000, 800, 800] : [800, 800, 3000];
      view.setUint16((y * width + x) * 2, light[filter]!, true);
    }
  }
  // XYZ (D65) to linear sRGB, so the "camera" sees sRGB primaries.
  const matrix = [3.2406, -1.5372, -0.4986, -0.9689, 1.8758, 0.0415, 0.0557, -0.204, 1.057].flatMap((v) => [Math.round(v * 10000), 10000]);
  return tiff([
    { tag: 254, type: 4, values: [0] },
    { tag: 256, type: 3, values: [width] },
    { tag: 257, type: 3, values: [height] },
    { tag: 258, type: 3, values: [16] },
    { tag: 259, type: 3, values: [1] },
    { tag: 262, type: 3, values: [32803] }, // colour filter array
    { tag: 271, type: 2, values: 'Gruntkit' },
    { tag: 272, type: 2, values: 'Test Sensor' },
    { tag: 273, type: 4, values: [0] },
    { tag: 274, type: 3, values: [1] },
    { tag: 277, type: 3, values: [1] },
    { tag: 278, type: 3, values: [height] },
    { tag: 279, type: 4, values: [data.length] },
    { tag: 284, type: 3, values: [1] },
    { tag: 33421, type: 3, values: [2, 2] },
    { tag: 33422, type: 1, values: [0, 1, 1, 2] }, // RGGB
    { tag: 50706, type: 1, values: [1, 4, 0, 0] }, // DNGVersion
    { tag: 50707, type: 1, values: [1, 1, 0, 0] },
    { tag: 50708, type: 2, values: 'Gruntkit Test Sensor' },
    { tag: 50714, type: 3, values: [0] }, // BlackLevel
    { tag: 50717, type: 3, values: [4095] }, // WhiteLevel
    { tag: 50721, type: 10, values: matrix }, // ColorMatrix1
    { tag: 50728, type: 5, values: [1, 1, 1, 1, 1, 1] }, // AsShotNeutral
    { tag: 50778, type: 3, values: [21] }, // CalibrationIlluminant1: D65
  ], data);
}

// ----------------------------------------------------------------- XCF

class Writer {
  bytes: number[] = [];
  get at() { return this.bytes.length; }
  u32(value: number) { this.bytes.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff); return this; }
  text(value: string) { for (const c of value) this.bytes.push(c.charCodeAt(0)); return this; }
  /** Writes a placeholder and returns a function that fills it with an offset. */
  pointer() { const at = this.at; this.u32(0); return (value: number) => { this.bytes[at] = (value >>> 24) & 0xff; this.bytes[at + 1] = (value >>> 16) & 0xff; this.bytes[at + 2] = (value >>> 8) & 0xff; this.bytes[at + 3] = value & 0xff; }; }
  prop(type: number, payload: number[]) { this.u32(type).u32(payload.length); this.bytes.push(...payload); return this; }
}
const be32 = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];

interface XcfLayer { name: string; width: number; height: number; x: number; y: number; rgba: number[]; alpha: boolean; visible: boolean }

/**
 * A 16 x 12 GIMP image (XCF version 0, run-length encoded tiles, as GIMP saves them) with three layers, top first: a hidden green
 * layer, a 4 x 4 red "Dot" at (6, 4), and a blue "Background" filling the canvas.
 */
export function xcfSample(): Uint8Array {
  const layers: XcfLayer[] = [
    { name: 'Hidden', width: 16, height: 12, x: 0, y: 0, rgba: [0, 200, 0, 255], alpha: true, visible: false },
    { name: 'Dot', width: 4, height: 4, x: 6, y: 4, rgba: [230, 30, 30, 255], alpha: true, visible: true },
    { name: 'Background', width: 16, height: 12, x: 0, y: 0, rgba: [32, 80, 208, 255], alpha: false, visible: true },
  ];
  const w = new Writer();
  w.text('gimp xcf file').bytes.push(0);
  w.u32(16).u32(12).u32(0); // RGB image
  w.prop(17, [1]); // PROP_COMPRESSION: RLE
  w.prop(0, []);
  const layerPointers = layers.map(() => w.pointer());
  w.u32(0); // end of layers
  w.u32(0); // no channels
  layers.forEach((layer, n) => {
    layerPointers[n]!(w.at);
    w.u32(layer.width).u32(layer.height).u32(layer.alpha ? 1 : 0);
    w.u32(layer.name.length + 1).text(layer.name).bytes.push(0);
    w.prop(6, be32(255)); // opacity
    w.prop(8, be32(layer.visible ? 1 : 0)); // visible
    w.prop(15, [...be32(layer.x), ...be32(layer.y)]); // offsets
    w.prop(0, []);
    const hierarchy = w.pointer();
    w.u32(0); // no mask
    hierarchy(w.at);
    const bpp = layer.alpha ? 4 : 3;
    w.u32(layer.width).u32(layer.height).u32(bpp);
    const level = w.pointer();
    w.u32(0);
    level(w.at);
    w.u32(layer.width).u32(layer.height);
    const tile = w.pointer(); // one tile: every layer here is under 64 x 64
    w.u32(0);
    tile(w.at);
    // Each channel of the tile in turn, as one run of a repeated byte: a short run (count - 1, value) or a long one (127, count, value).
    const count = layer.width * layer.height;
    for (const value of layer.rgba.slice(0, bpp)) w.bytes.push(...(count <= 128 ? [count - 1, value] : [127, count >> 8, count & 0xff, value]));
  });
  return Uint8Array.from(w.bytes);
}

// ----------------------------------------------------------------- OpenEXR

/** IEEE half-precision bits for a number (exact for the values used here). */
function half(value: number): number {
  if (value === 0) return 0;
  const exponent = Math.floor(Math.log2(value));
  const mantissa = Math.round((value / 2 ** exponent - 1) * 1024);
  return ((exponent + 15) << 10) | mantissa;
}

/**
 * An 8 x 4 scan-line OpenEXR file, uncompressed, with half-float R, G and B channels (linear light).
 * The left half is (1, 0.25, 0), the right half (0, 0.5, 1); the top-right pixel is 4.0 white, brighter than white.
 */
export function exrSample(): Uint8Array {
  const width = 8;
  const height = 4;
  const out: number[] = [];
  const u8 = (...values: number[]) => out.push(...values);
  const i32 = (value: number) => u8(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);
  const str = (value: string) => { for (const c of value) u8(c.charCodeAt(0)); u8(0); };
  const attribute = (name: string, type: string, body: number[]) => { str(name); str(type); i32(body.length); u8(...body); };
  const bytesOf32 = (...values: number[]) => values.flatMap((v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]);
  i32(20000630); // magic 0x762f3101
  i32(2); // version 2, single-part scan lines
  const channels: number[] = [];
  for (const name of ['B', 'G', 'R']) channels.push(name.charCodeAt(0), 0, ...bytesOf32(1), 0, 0, 0, 0, ...bytesOf32(1, 1));
  channels.push(0);
  attribute('channels', 'chlist', channels);
  attribute('compression', 'compression', [0]);
  attribute('dataWindow', 'box2i', bytesOf32(0, 0, width - 1, height - 1));
  attribute('displayWindow', 'box2i', bytesOf32(0, 0, width - 1, height - 1));
  attribute('lineOrder', 'lineOrder', [0]);
  attribute('pixelAspectRatio', 'float', Array.from(new Uint8Array(new Float32Array([1]).buffer)));
  attribute('screenWindowCenter', 'v2f', [0, 0, 0, 0, 0, 0, 0, 0]);
  attribute('screenWindowWidth', 'float', Array.from(new Uint8Array(new Float32Array([1]).buffer)));
  u8(0); // end of header
  const lineBytes = width * 3 * 2;
  const tableAt = out.length;
  const firstLine = tableAt + height * 8;
  for (let y = 0; y < height; y++) { i32(firstLine + y * (8 + lineBytes)); i32(0); }
  for (let y = 0; y < height; y++) {
    i32(y);
    i32(lineBytes);
    for (const channel of [2, 1, 0]) { // B, G, R as stored
      for (let x = 0; x < width; x++) {
        const rgb = y === 0 && x === width - 1 ? [4, 4, 4] : x < width / 2 ? [1, 0.25, 0] : [0, 0.5, 1];
        const bits = half(rgb[channel]!);
        u8(bits & 0xff, bits >>> 8);
      }
    }
  }
  return Uint8Array.from(out);
}
