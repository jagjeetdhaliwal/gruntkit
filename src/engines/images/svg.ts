// SVG to PNG. The SVG's root element is given the requested pixel size before
// it is handed to the platform's renderer, so the drawing is rasterised at
// that size rather than scaled up from a small bitmap.
import { need, type Graphics, type Surface } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { checkSize, encode, opaqueColor, outputName } from './io.ts';

interface Root { start: number; end: number; tag: string; attrs: Map<string, string> }

/** Find the root <svg ...> start tag, skipping the XML declaration, comments and DOCTYPE. */
function findRoot(source: string): Root {
  const fail = (): never => {
    throw new ToolError('This file does not start with an <svg> element, so it is not an SVG this tool can render');
  };
  let at = 0;
  for (;;) {
    while (at < source.length && /[\s﻿]/.test(source[at]!)) at++;
    if (source.startsWith('<?', at)) { const end = source.indexOf('?>', at); if (end === -1) fail(); at = end + 2; }
    else if (source.startsWith('<!--', at)) { const end = source.indexOf('-->', at); if (end === -1) fail(); at = end + 3; }
    else if (source.startsWith('<!', at)) {
      let depth = 0;
      let end = at;
      for (; end < source.length; end++) {
        const ch = source[end];
        if (ch === '[') depth++;
        else if (ch === ']') depth--;
        else if (ch === '>' && depth <= 0) break;
      }
      if (end >= source.length) fail();
      at = end + 1;
    } else break;
  }
  if (!/^<svg[\s/>]/.test(source.slice(at, at + 5))) fail();
  // The tag ends at the first ">" outside a quoted attribute value.
  let end = at + 4;
  let quote = '';
  for (; end < source.length; end++) {
    const ch = source[end]!;
    if (quote) { if (ch === quote) quote = ''; }
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '>') break;
  }
  if (end >= source.length) fail();
  const tag = source.slice(at, end + 1);
  const attrs = new Map<string, string>();
  for (const match of tag.matchAll(/([^\s=<>/"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs.set(match[1]!, match[2] ?? match[3] ?? '');
  return { start: at, end: end + 1, tag, attrs };
}

/** CSS pixels per unit (96 per inch), as browsers size an SVG. */
const UNITS: Record<string, number> = { '': 1, px: 1, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, pt: 96 / 72, pc: 16 };

/** A width or height in CSS pixels; relative sizes (%, em) give undefined. */
const pixels = (value: string | undefined): number | undefined => {
  const match = value === undefined ? null : /^\s*(\d*\.?\d+(?:e[+-]?\d+)?)\s*(px|in|cm|mm|q|pt|pc)?\s*$/i.exec(value);
  const n = match ? Number(match[1]) * UNITS[(match[2] ?? '').toLowerCase()]! : NaN;
  return n > 0 && Number.isFinite(n) ? n : undefined;
};

/** An SVG's own size in CSS pixels, from width and height or its viewBox. */
export function svgSize(file: FileData): { width: number; height: number } {
  const root = findRoot(new TextDecoder().decode(file.bytes));
  const box = viewBoxOf(root);
  let width = pixels(root.attrs.get('width'));
  let height = pixels(root.attrs.get('height'));
  if (box) {
    // A missing or relative size falls back to the viewBox, keeping its aspect ratio.
    if (width === undefined && height === undefined) [width, height] = [box[2]!, box[3]!];
    else if (width === undefined) width = (height! * box[2]!) / box[3]!;
    else if (height === undefined) height = (width * box[3]!) / box[2]!;
  }
  if (width === undefined || height === undefined) {
    throw new ToolError('This SVG has no usable size: its root element needs a viewBox, or width and height in px, mm, cm, in, pt or pc');
  }
  return { width, height };
}

function viewBoxOf(root: Root): number[] | undefined {
  const viewBox = root.attrs.get('viewBox')?.trim().split(/[\s,]+/).map(Number);
  return viewBox?.length === 4 && viewBox.every(Number.isFinite) && viewBox[2]! > 0 && viewBox[3]! > 0 ? viewBox : undefined;
}

/** Decode an SVG drawn at width x height pixels: the root element is given that size, so it is rasterised there, not enlarged. */
export async function renderSvg(graphics: Graphics, file: FileData, width: number, height: number): Promise<Surface> {
  const source = new TextDecoder().decode(file.bytes);
  const root = findRoot(source);
  const own = svgSize(file);
  // Rewrite the root tag: the target size as width/height, and a viewBox so the drawing scales to it.
  let tag = root.tag.replace(/\s(width|height)\s*=\s*(?:"[^"]*"|'[^']*')/g, '');
  const close = tag.endsWith('/>') ? '/>' : '>';
  tag = `${tag.slice(0, tag.length - close.length).trimEnd()} width="${width}" height="${height}"${viewBoxOf(root) ? '' : ` viewBox="0 0 ${own.width} ${own.height}"`}${close}`;
  try {
    return await graphics.decode(new TextEncoder().encode(source.slice(0, root.start) + tag + source.slice(root.end)));
  } catch (error) {
    if (!(error instanceof ToolError)) throw error;
    throw new ToolError(`${file.name} could not be rendered: the SVG is malformed or this platform cannot draw SVG`);
  }
}

export const svgToPng: Engine = {
  id: 'svg-to-png',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.svg', 'image/svg+xml'], description: 'SVG file' },
    width: { type: 'number', description: 'Output width in pixels; with no height, the height follows the SVG\'s aspect ratio' },
    height: { type: 'number', description: 'Output height in pixels; with no width, the width follows the SVG\'s aspect ratio' },
    scale: { type: 'number', default: 1, description: 'Multiplier on the SVG\'s own size, used when neither width nor height is given (2 gives a double-density PNG)' },
    background: { type: 'string', default: '', description: 'Colour to fill behind the drawing; empty keeps the background transparent (JPEG, which has no transparency, uses white)' },
    format: { type: 'enum', values: ['png', 'jpeg', 'webp'], default: 'png', description: 'Output format: png, jpeg or webp' },
    quality: { type: 'number', default: 90, description: 'Quality for JPEG and WebP output, 1-100' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const file: FileData = args.input;
    const { width: ownWidth, height: ownHeight } = svgSize(file);
    for (const key of ['width', 'height'] as const) {
      if (args[key] !== undefined && !(Number.isInteger(args[key]) && args[key] >= 1)) throw new ToolError(`"${key}" must be a whole number of pixels, 1 or more`);
    }
    if (!(args.scale > 0)) throw new ToolError('"scale" must be greater than 0');
    const size = (value: number) => Math.max(1, Math.round(value));
    let width: number;
    let height: number;
    if (args.width !== undefined && args.height !== undefined) [width, height] = [args.width, args.height];
    else if (args.width !== undefined) [width, height] = [args.width, size((args.width * ownHeight) / ownWidth)];
    else if (args.height !== undefined) [width, height] = [size((args.height * ownWidth) / ownHeight), args.height];
    else [width, height] = [size(ownWidth * args.scale), size(ownHeight * args.scale)];
    checkSize(width, height);

    const drawing = await renderSvg(graphics, file, width, height);
    const surface = graphics.create(width, height);
    if (args.background) {
      surface.context.fillStyle = opaqueColor(args.background);
      surface.context.fillRect(0, 0, width, height);
    }
    surface.context.drawImage(drawing.source, 0, 0, drawing.width, drawing.height, 0, 0, width, height);
    const format = args.format as 'png' | 'jpeg' | 'webp';
    const bytes = format === 'png' ? await graphics.encode(surface, 'png') : await encode(graphics, surface, format, args.quality, args.background || '#ffffff');
    const name = outputName(file.name, '', format);
    const backdrop = args.background ? `, on ${args.background}` : format === 'jpeg' ? ', on white' : ', transparent background';
    return {
      text: `${name}: ${width} x ${height} ${format === 'jpeg' ? 'JPEG' : format === 'webp' ? 'WebP' : 'PNG'}, ${bytes.length} bytes (SVG size ${Number(ownWidth.toFixed(3))} x ${Number(ownHeight.toFixed(3))}${backdrop}). Any text is drawn with this machine's fonts.`,
      data: { name, format, width, height, bytes: bytes.length, svgWidth: ownWidth, svgHeight: ownHeight },
      files: [{ name, type: `image/${format}`, bytes }],
    };
  },
};
