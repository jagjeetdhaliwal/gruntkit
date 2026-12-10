// Deterministic colour quantisation by median cut, shared by palette extraction and the GIF encoder.

export interface ColorCount { r: number; g: number; b: number; count: number }

/**
 * Count the colours of opaque-enough pixels (alpha >= 128), looking at every
 * `step`-th pixel in both directions. With more than 32768 distinct colours
 * they are merged into 5-bit-per-channel buckets, each keeping its mean colour.
 */
export function histogram(data: Uint8ClampedArray, width: number, height: number, step = 1): { colors: ColorCount[]; counted: number; skipped: number; exact: boolean } {
  const exactCounts = new Map<number, number>();
  let counted = 0;
  let skipped = 0;
  let exact = true;
  for (let y = 0; y < height && exact; y += step) {
    for (let x = 0; x < width; x += step) {
      const at = (y * width + x) * 4;
      if (data[at + 3]! < 128) { skipped++; continue; }
      const key = (data[at]! << 16) | (data[at + 1]! << 8) | data[at + 2]!;
      exactCounts.set(key, (exactCounts.get(key) ?? 0) + 1);
      counted++;
    }
    if (exactCounts.size > 32768) exact = false;
  }
  if (exact) {
    const colors = [...exactCounts].map(([key, count]) => ({ r: key >> 16, g: (key >> 8) & 255, b: key & 255, count }));
    return { colors, counted, skipped, exact };
  }
  const sums = new Float64Array(32768 * 4);
  counted = 0;
  skipped = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const at = (y * width + x) * 4;
      if (data[at + 3]! < 128) { skipped++; continue; }
      const bucket = (((data[at]! >> 3) << 10) | ((data[at + 1]! >> 3) << 5) | (data[at + 2]! >> 3)) * 4;
      sums[bucket]! += data[at]!; sums[bucket + 1]! += data[at + 1]!; sums[bucket + 2]! += data[at + 2]!; sums[bucket + 3]! += 1;
      counted++;
    }
  }
  const colors: ColorCount[] = [];
  for (let bucket = 0; bucket < sums.length; bucket += 4) {
    const count = sums[bucket + 3]!;
    if (count > 0) colors.push({ r: Math.round(sums[bucket]! / count), g: Math.round(sums[bucket + 1]! / count), b: Math.round(sums[bucket + 2]! / count), count });
  }
  return { colors, counted, skipped, exact };
}

type Channel = 'r' | 'g' | 'b';
const CHANNELS: readonly Channel[] = ['r', 'g', 'b'];
const key = (c: ColorCount) => (c.r << 16) | (c.g << 8) | c.b;

/**
 * Median cut: repeatedly split the group with the largest (population x widest
 * channel range) at the population median of that channel, until there are
 * `count` groups. Returns each group's population-weighted mean colour. When
 * there are no more than `count` distinct colours they are returned unchanged.
 */
export function medianCut(colors: ColorCount[], count: number): ColorCount[] {
  if (colors.length <= count) return colors.map((c) => ({ ...c }));
  interface Box { items: ColorCount[]; population: number; channel: Channel; range: number }
  const makeBox = (items: ColorCount[]): Box => {
    let channel: Channel = 'r';
    let range = -1;
    for (const ch of CHANNELS) {
      let min = 255;
      let max = 0;
      for (const item of items) { if (item[ch] < min) min = item[ch]; if (item[ch] > max) max = item[ch]; }
      if (max - min > range) { range = max - min; channel = ch; }
    }
    return { items, population: items.reduce((sum, item) => sum + item.count, 0), channel, range };
  };
  const boxes = [makeBox(colors)];
  while (boxes.length < count) {
    let pick = -1;
    let best = 0;
    boxes.forEach((box, i) => {
      const score = box.items.length > 1 ? box.population * box.range : 0;
      if (score > best) { best = score; pick = i; }
    });
    if (pick === -1) break;
    const box = boxes[pick]!;
    const ch = box.channel;
    const sorted = [...box.items].sort((a, b) => a[ch] - b[ch] || key(a) - key(b));
    let cut = 0;
    let running = 0;
    while (cut < sorted.length - 1 && running + sorted[cut]!.count <= box.population / 2) running += sorted[cut++]!.count;
    cut = Math.max(1, cut);
    boxes.splice(pick, 1, makeBox(sorted.slice(0, cut)), makeBox(sorted.slice(cut)));
  }
  return boxes.map((box) => {
    let r = 0, g = 0, b = 0;
    for (const item of box.items) { r += item.r * item.count; g += item.g * item.count; b += item.b * item.count; }
    return { r: Math.round(r / box.population), g: Math.round(g / box.population), b: Math.round(b / box.population), count: box.population };
  });
}

/** Index of the palette entry nearest to a colour by squared RGB distance; the first wins ties. */
export function nearest(palette: readonly ColorCount[], r: number, g: number, b: number): number {
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const p = palette[i]!;
    const distance = (p.r - r) ** 2 + (p.g - g) ** 2 + (p.b - b) ** 2;
    if (distance < bestDistance) { bestDistance = distance; best = i; }
  }
  return best;
}
