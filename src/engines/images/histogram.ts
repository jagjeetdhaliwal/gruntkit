// Histogram of an image: counts of every 0-255 value of R, G, B and Rec. 709
// luma, with summary statistics and an optional chart drawn pixel by pixel.
import { need } from '../../platform.ts';
import type { Engine, FileData } from '../../registry.ts';
import { unzlibSync } from 'fflate';
import { jpegSegments, pngChunks, sniff } from './formats.ts';
import { loadImage, outputName, rasterOf, surfaceOf } from './io.ts';
import { luma, newRaster } from './pixels.ts';

/** The ICC colour profile embedded in a JPEG (APP2, possibly in parts) or PNG (iCCP), if any. */
function iccProfile(bytes: Uint8Array): Uint8Array | undefined {
  const kind = sniff(bytes);
  if (kind === 'jpeg') {
    const parts = jpegSegments(bytes).segments
      .filter((s) => s.marker === 0xe2 && String.fromCharCode(...bytes.subarray(s.start + 4, s.start + 16)) === 'ICC_PROFILE\0')
      .map((s) => ({ order: bytes[s.start + 16]!, data: bytes.subarray(s.start + 18, s.end) }))
      .sort((a, b) => a.order - b.order);
    if (!parts.length) return undefined;
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.data.length, 0));
    let at = 0;
    for (const part of parts) { out.set(part.data, at); at += part.data.length; }
    return out;
  }
  if (kind === 'png') {
    const chunk = pngChunks(bytes).chunks.find((c) => c.type === 'iCCP');
    if (!chunk) return undefined;
    const data = bytes.subarray(chunk.dataStart, chunk.dataEnd);
    const nul = data.indexOf(0);
    return nul > 0 ? unzlibSync(data.subarray(nul + 2)) : undefined;
  }
  return undefined;
}

/** The profile's description ("Display P3"): its desc tag, as ICC v2 ASCII or v4 multi-language text. */
function profileName(icc: Uint8Array): string | undefined {
  const view = new DataView(icc.buffer, icc.byteOffset, icc.byteLength);
  if (icc.length < 132) return undefined;
  const count = view.getUint32(128);
  for (let i = 0; i < count && 144 + i * 12 <= icc.length; i++) {
    const entry = 132 + i * 12;
    if (String.fromCharCode(...icc.subarray(entry, entry + 4)) !== 'desc') continue;
    const at = view.getUint32(entry + 4);
    const type = String.fromCharCode(...icc.subarray(at, at + 4));
    if (type === 'desc' && at + 12 <= icc.length) {
      const length = view.getUint32(at + 8);
      return String.fromCharCode(...icc.subarray(at + 12, Math.min(icc.length, at + 12 + length))).replace(/\0+$/, '').trim() || undefined;
    }
    if (type === 'mluc' && at + 28 <= icc.length) {
      const [length, offset] = [view.getUint32(at + 20), view.getUint32(at + 24)];
      let text = '';
      for (let j = 0; j + 1 < length && at + offset + j + 1 < icc.length; j += 2) text += String.fromCharCode(view.getUint16(at + offset + j));
      return text.replace(/\0+$/, '').trim() || undefined;
    }
  }
  return undefined;
}

/** A sentence about a colour profile other than sRGB, whose colours a browser converts before they are counted. */
function profileNote(bytes: Uint8Array): string | undefined {
  try {
    const icc = iccProfile(bytes);
    const name = icc && profileName(icc);
    if (!name || /\bsRGB\b/i.test(name)) return undefined;
    return `Colour profile: ${name}. A browser converts the pixels to sRGB before they are counted, so colours outside sRGB (common in phone photos) can show as clipped here though the file's own values are not`;
  } catch {
    return undefined;
  }
}

const CHANNELS = ['luma', 'red', 'green', 'blue'] as const;

export interface ChannelStats { mean: number; median: number; min: number; max: number; stdDev: number; shadowsClipped: number; highlightsClipped: number }

/** Statistics of a 256-bin histogram. Clipping is the share (percent) of pixels at exactly 0 or 255. */
export function statsOf(bins: Uint32Array | number[], total: number): ChannelStats {
  let sum = 0;
  let squares = 0;
  let min = -1;
  let max = 0;
  for (let v = 0; v < 256; v++) {
    const n = bins[v]!;
    if (n === 0) continue;
    if (min < 0) min = v;
    max = v;
    sum += n * v;
    squares += n * v * v;
  }
  const mean = sum / total;
  // The lower median: the first value at which half of the pixels have been counted.
  let seen = 0;
  let median = 0;
  for (let v = 0; v < 256; v++) {
    seen += bins[v]!;
    if (seen * 2 >= total) { median = v; break; }
  }
  const round = (value: number, places = 2) => Number(value.toFixed(places));
  return {
    mean: round(mean), median, min: Math.max(0, min), max, stdDev: round(Math.sqrt(Math.max(0, squares / total - mean * mean))),
    shadowsClipped: round((bins[0]! / total) * 100), highlightsClipped: round((bins[255]! / total) * 100),
  };
}

export const imageHistogram: Engine = {
  id: 'image-histogram',
  outputsFiles: true,
  // The statistics are a table: wrapped rows would no longer line up with their columns.
  display: { pre: true },
  params: {
    input: { type: 'file', required: true, accept: ['image/*'], description: 'Image file (PNG, JPEG, WebP, AVIF, GIF first frame, BMP)' },
    chart: { type: 'boolean', default: true, description: 'Also return a 512 x 200 PNG chart: luma as a grey area with red, green and blue outlines, each scaled to its tallest bar between 1 and 254' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const image = await loadImage(args.input, graphics);
    const { data } = rasterOf(image.surface);
    const bins = CHANNELS.map(() => new Uint32Array(256));
    let total = 0;
    let skipped = 0;
    for (let i = 0; i < data.length; i += 4) {
      // Fully transparent pixels have no visible colour and are left out.
      if (data[i + 3] === 0) { skipped++; continue; }
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
      bins[0]![luma(r, g, b)]!++;
      bins[1]![r]!++;
      bins[2]![g]!++;
      bins[3]![b]!++;
      total++;
    }
    const name = args.input.name as string;
    if (total === 0) {
      return { text: `${name}: every pixel is fully transparent, so there is nothing to count`, data: { pixels: 0, transparentSkipped: skipped } };
    }
    const stats = Object.fromEntries(CHANNELS.map((channel, n) => [channel, statsOf(bins[n]!, total)])) as Record<(typeof CHANNELS)[number], ChannelStats>;
    const lumaStats = stats.luma;
    // A single colour channel can clip (a saturated blue sky at 255) while brightness does not, so each is checked.
    const clipped = (['red', 'green', 'blue'] as const).flatMap((channel) => {
      const s = stats[channel];
      return [s.shadowsClipped >= 1 ? `${channel} at 0 in ${s.shadowsClipped}%` : '', s.highlightsClipped >= 1 ? `${channel} at 255 in ${s.highlightsClipped}%` : ''].filter(Boolean);
    });
    const verdict = lumaStats.shadowsClipped >= 1 || lumaStats.highlightsClipped >= 1
      ? `Clipping: ${lumaStats.shadowsClipped}% of pixels are pure black and ${lumaStats.highlightsClipped}% pure white in luma${clipped.length ? `; by channel, ${clipped.join(', ')}` : ''}`
      : clipped.length ? `Colour clipping: ${clipped.join(', ')} of pixels, though brightness is not clipped`
      : lumaStats.mean < 70 ? 'Mostly dark (mean luma below 70)' : lumaStats.mean > 185 ? 'Mostly bright (mean luma above 185)' : 'No clipping: under 1% of pixels at 0 or 255 in brightness and in each colour channel';
    const lines = [
      `${name}: ${image.surface.width} x ${image.surface.height}, ${total} pixels counted${skipped ? ` (${skipped} fully transparent left out)` : ''}`,
      'channel  mean    median  min  max  std dev  at 0     at 255',
      ...CHANNELS.map((channel) => {
        const s = stats[channel];
        return `${channel.padEnd(7)}  ${String(s.mean).padEnd(6)}  ${String(s.median).padEnd(6)}  ${String(s.min).padEnd(3)}  ${String(s.max).padEnd(3)}  ${String(s.stdDev).padEnd(7)}  ${`${s.shadowsClipped}%`.padEnd(7)}  ${s.highlightsClipped}%`;
      }),
      verdict,
    ];
    const profile = profileNote(args.input.bytes);
    if (profile) lines.push(profile);
    const files: FileData[] = [];
    if (args.chart) {
      const [width, height] = [512, 200];
      const chart = newRaster(width, height);
      chart.data.fill(255);
      // Each channel is scaled to its tallest bar between 1 and 254, so a spike of pure black or white
      // does not flatten the rest; such a spike is cut off at the top.
      const peak = (channel: number) => Math.max(1, ...bins[channel]!.subarray(1, 255));
      const top = (channel: number, v: number) => Math.max(0, height - 1 - Math.round((bins[channel]![v]! / peak(channel)) * (height - 6)));
      const put = (x: number, y: number, rgb: readonly number[]) => chart.data.set(rgb, (y * width + x) * 4);
      // Luma as a filled grey area, each value two columns wide.
      for (let x = 0; x < width; x++) for (let y = top(0, x >> 1); y < height; y++) put(x, y, [214, 214, 214]);
      // Red, green and blue as outlines joining the top of each bar to the next.
      const ink = [[220, 40, 40], [30, 160, 60], [40, 80, 230]];
      for (let c = 1; c <= 3; c++) {
        let previous = top(c, 0);
        for (let x = 0; x < width; x++) {
          const y = top(c, x >> 1);
          for (let at = Math.min(previous, y); at <= Math.max(previous, y); at++) put(x, at, ink[c - 1]!);
          previous = y;
        }
      }
      const bytes = await graphics.encode(surfaceOf(graphics, chart), 'png');
      files.push({ name: outputName(name, 'histogram', 'png'), type: 'image/png', bytes });
      lines.push(`Chart: ${files[0]!.name} (${width} x ${height} PNG)`);
    }
    return {
      text: lines.join('\n'),
      data: { width: image.surface.width, height: image.surface.height, pixels: total, transparentSkipped: skipped, ...stats, histogram: Object.fromEntries(CHANNELS.map((channel, n) => [channel, Array.from(bins[n]!)])) },
      ...(files.length ? { files } : {}),
    };
  },
};
