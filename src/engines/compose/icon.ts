// Favicon and app icon sets, and the ICO container.
import { ToolError, type Engine, type FileData, parseDecimal } from '../../registry.ts';
import { need, type Graphics, type Surface } from '../../platform.ts';
import { graphemeCount } from '../text/shared.ts';
import { IMAGE_ACCEPT, blank, color, drawFit, kb, load, numberInRange, produce, roundedRect, stem, type Produced } from './util.ts';

/** An ICO file whose entries are PNG images (supported since Windows Vista and by all browsers). Sizes are 1-256. */
export function buildIco(images: readonly { size: number; png: Uint8Array }[]): Uint8Array {
  const headerSize = 6 + images.length * 16;
  const out = new Uint8Array(headerSize + images.reduce((sum, image) => sum + image.png.length, 0));
  const view = new DataView(out.buffer);
  view.setUint16(0, 0, true); // reserved
  view.setUint16(2, 1, true); // type 1 = icon
  view.setUint16(4, images.length, true);
  let offset = headerSize;
  images.forEach((image, i) => {
    const entry = 6 + i * 16;
    out[entry] = image.size === 256 ? 0 : image.size; // width; 0 means 256
    out[entry + 1] = image.size === 256 ? 0 : image.size; // height
    out[entry + 2] = 0; // palette size: none
    out[entry + 3] = 0; // reserved
    view.setUint16(entry + 4, 1, true); // colour planes
    view.setUint16(entry + 6, 32, true); // bits per pixel
    view.setUint32(entry + 8, image.png.length, true);
    view.setUint32(entry + 12, offset, true);
    out.set(image.png, offset);
    offset += image.png.length;
  });
  return out;
}

function parseSizes(text: string, fallback: readonly number[], max: number): number[] {
  if (text.trim() === '') return [...fallback];
  const sizes = text.split(/[\s,]+/).filter(Boolean).map((t) => parseDecimal(t) ?? NaN);
  if (sizes.some((size) => !Number.isInteger(size) || size < 1 || size > max)) throw new ToolError(`sizes must be whole numbers from 1 to ${max}, separated by commas (for example 16,32,48)`);
  if (sizes.length > 40) throw new ToolError('At most 40 sizes can be made at once');
  return [...new Set(sizes)].sort((a, b) => a - b);
}

/** Scale a square master down in halving steps, which keeps small icons crisp. */
function scaled(graphics: Graphics, master: Surface, size: number): Surface {
  let current = master;
  while (current.width >= size * 2 && current.width % 2 === 0 && current.width / 2 >= size) {
    const half = blank(graphics, current.width / 2, current.width / 2);
    half.context.imageSmoothingEnabled = true;
    half.context.imageSmoothingQuality = 'high';
    half.context.drawImage(current.source, 0, 0, half.width, half.height);
    current = half;
  }
  if (current.width === size) return current;
  const out = blank(graphics, size, size);
  out.context.imageSmoothingEnabled = true;
  out.context.imageSmoothingQuality = 'high';
  out.context.drawImage(current.source, 0, 0, size, size);
  return out;
}

const DEFAULT_ICO = [16, 32, 48] as const;
const DEFAULT_APP = [48, 72, 96, 120, 144, 152, 167, 180, 192, 512, 1024] as const;

interface Made { text: string; data: unknown; files: FileData[] }

async function icoFile(graphics: Graphics, master: Surface, sizes: readonly number[], name: string): Promise<FileData> {
  const images = [];
  for (const size of sizes) images.push({ size, png: await graphics.encode(scaled(graphics, master, size), 'png') });
  return { name, type: 'image/x-icon', bytes: buildIco(images) };
}

async function faviconSet(graphics: Graphics, master: Surface, icoSizes: readonly number[], themeColor: string): Promise<Made> {
  const pngs: Produced[] = [];
  for (const size of [16, 32, 48]) pngs.push(await produce(graphics, scaled(graphics, master, size), `favicon-${size}x${size}`, 'png'));
  // Home-screen icons are shown without transparency, so this one is flattened onto white.
  const touch = blank(graphics, 180, 180, '#ffffff');
  touch.context.drawImage(scaled(graphics, master, 180).source, 0, 0);
  pngs.push(await produce(graphics, touch, 'apple-touch-icon', 'png'));
  for (const size of [192, 512]) pngs.push(await produce(graphics, scaled(graphics, master, size), `icon-${size}`, 'png'));
  const ico = await icoFile(graphics, master, icoSizes, 'favicon.ico');
  const manifest = JSON.stringify({
    icons: [192, 512].map((size) => ({ src: `/icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png' })),
    ...(themeColor ? { theme_color: themeColor, background_color: themeColor } : {}),
  }, null, 2);
  const manifestFile: FileData = { name: 'site.webmanifest', type: 'application/manifest+json', bytes: new TextEncoder().encode(`${manifest}\n`) };
  const html = [
    `<link rel="icon" href="/favicon.ico" sizes="${icoSizes.map((size) => `${size}x${size}`).join(' ')}">`,
    '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">',
    '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">',
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
    '<link rel="manifest" href="/site.webmanifest">',
  ].join('\n');
  return {
    text: [`favicon.ico (${icoSizes.join(', ')} px, ${kb(ico.bytes.length)})`, ...pngs.map((p) => p.line), `site.webmanifest (${kb(manifestFile.bytes.length)})`, '', 'HTML for the page head:', html].join('\n'),
    data: { files: [{ name: ico.name, sizes: icoSizes, bytes: ico.bytes.length }, ...pngs.map((p) => p.info), { name: manifestFile.name, bytes: manifestFile.bytes.length }], html, manifest: JSON.parse(manifest) },
    files: [ico, ...pngs.map((p) => p.file), manifestFile],
  };
}

export const iconSet: Engine = {
  id: 'compose-icon-set',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: ['image/*', '.svg'], description: 'Source image, ideally square and at least as large as the biggest icon; SVG works where the platform can decode it.', required: true },
    mode: { type: 'enum', values: ['favicon', 'ico', 'app'], description: 'favicon: a website icon set; ico: one .ico file; app: a set of PNG sizes.', default: 'favicon' },
    sizes: { type: 'string', description: 'Square sizes in pixels, comma-separated. In an .ico each size is one embedded image (1-256; default 16,32,48). For an app icon set these are the PNG sizes (1-2048; default 48,72,96,120,144,152,167,180,192,512,1024).', default: '' },
    fit: { type: 'enum', values: ['contain', 'cover'], description: 'How a non-square image is made square: contain pads it, cover crops it around the centre.', default: 'contain' },
    padding: { type: 'number', description: 'Empty margin around the artwork as a percentage of the icon side (0-40).', default: 0 },
    background: { type: 'string', description: 'Fill behind the artwork as hex, rgb() or hsl(), or "transparent".', default: 'transparent' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const padding = numberInRange('padding', args.padding, 0, 40) / 100;
    const fill = color(args.background, 'background');
    const mode = args.mode as 'favicon' | 'ico' | 'app';
    const sizes = parseSizes(args.sizes, mode === 'app' ? DEFAULT_APP : DEFAULT_ICO, mode === 'app' ? 2048 : 256);
    const source = await load(graphics, args.input);
    // Square master at the largest size needed, a power-of-two multiple where that helps halving.
    const largest = mode === 'favicon' ? 512 : Math.max(...sizes);
    const side = Math.max(largest, Math.min(1024, Math.max(source.width, source.height)));
    const master = blank(graphics, side, side, fill);
    const inset = Math.round(side * padding);
    if (source.width === side && source.height === side && inset === 0) master.context.drawImage(source.source, 0, 0);
    else drawFit(master.context, source, { x: inset, y: inset, width: side - inset * 2, height: side - inset * 2 }, args.fit);
    const note = Math.max(source.width, source.height) < largest ? `\nNote: the source is ${source.width}x${source.height}, smaller than the largest icon (${largest} px), so large sizes are enlarged and will look soft.` : '';
    const base = stem(args.input.name);

    if (mode === 'favicon') {
      const made = await faviconSet(graphics, master, sizes, '');
      return { ...made, text: made.text + note };
    }
    if (mode === 'ico') {
      const ico = await icoFile(graphics, master, sizes, `${base}.ico`);
      return {
        text: `${ico.name} (${sizes.length} image${sizes.length === 1 ? '' : 's'}: ${sizes.map((size) => `${size}x${size}`).join(', ')}; ${kb(ico.bytes.length)})${note}`,
        data: { files: [{ name: ico.name, sizes, bytes: ico.bytes.length }] },
        files: [ico],
      };
    }
    const pngs: Produced[] = [];
    for (const size of sizes) pngs.push(await produce(graphics, scaled(graphics, master, size), `${base}-${size}`, 'png'));
    return { text: pngs.map((p) => p.line).join('\n') + note, data: { files: pngs.map((p) => p.info) }, files: pngs.map((p) => p.file) };
  },
};

export const textFavicon: Engine = {
  id: 'compose-text-favicon',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'One to three characters to show: a letter, initials or an emoji.', required: true },
    background: { type: 'string', description: 'Fill colour of the icon as hex, rgb() or hsl(), or "transparent".', default: '#2563eb' },
    color: { type: 'string', description: 'Text colour (emoji keep their own colours where the system font has them).', default: '#ffffff' },
    shape: { type: 'enum', values: ['square', 'rounded', 'circle'], description: 'Shape of the filled background.', default: 'rounded' },
    font: { type: 'enum', values: ['sans-serif', 'serif', 'monospace'], description: 'Generic font family; the exact typeface depends on the machine.', default: 'sans-serif' },
    bold: { type: 'boolean', description: 'Use a bold weight.', default: true },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const text = (args.input as string).trim();
    const length = graphemeCount(text);
    if (length < 1 || length > 3) throw new ToolError('Give one to three characters (a letter, initials or one emoji)');
    const fill = color(args.background, 'background');
    const ink = color(args.color, 'color');
    const side = 512;
    const master = blank(graphics, side, side);
    const context = master.context;
    if (fill !== 'transparent') {
      context.fillStyle = fill;
      roundedRect(context, 0, 0, side, side, args.shape === 'circle' ? side / 2 : args.shape === 'rounded' ? side * 0.2 : 0);
      context.fill();
    }
    const family = `${args.bold ? 'bold ' : ''}`;
    let fontSize = side * 0.68;
    context.font = `${family}${fontSize}px ${args.font}`;
    const limit = side * (args.shape === 'circle' ? 0.66 : 0.8);
    const measured = context.measureText(text).width;
    if (measured > limit) fontSize *= limit / measured;
    context.font = `${family}${fontSize}px ${args.font}`;
    context.textAlign = 'center';
    context.textBaseline = 'alphabetic';
    context.fillStyle = ink;
    // Centre on the glyphs' real ink box when the platform reports it.
    const metrics = context.measureText(text);
    const ascent = metrics.actualBoundingBoxAscent;
    const descent = metrics.actualBoundingBoxDescent;
    const baseline = Number.isFinite(ascent) && Number.isFinite(descent) && ascent + descent > 0 ? side / 2 + (ascent - descent) / 2 : side / 2 + fontSize * 0.35;
    context.fillText(text, side / 2, baseline);
    const themeColor = fill === 'transparent' ? '' : args.background.trim();
    return faviconSet(graphics, master, DEFAULT_ICO, themeColor);
  },
};
