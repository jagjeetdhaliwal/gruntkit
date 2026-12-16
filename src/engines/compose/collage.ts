// Fitting pictures into fixed shapes: one image made square without cropping it,
// and several photos laid out on a collage template.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { need, type Graphics, type Surface } from '../../platform.ts';
import { IMAGE_ACCEPT, OUTPUT_PARAMS, PNG_OUTPUT_PARAMS, blank, boxBlur, color, drawFit, load, pickFormat, produce, result, stem, wholeInRange, type Rect } from './util.ts';

/** A copy of `source` scaled to cover `width` x `height`, then blurred: a soft backdrop made of the picture itself. */
function blurredBackdrop(graphics: Graphics, source: Surface, width: number, height: number, radius: number): Surface {
  const back = blank(graphics, width, height);
  drawFit(back.context, source, { x: 0, y: 0, width, height }, 'cover');
  const image = back.context.getImageData(0, 0, width, height);
  boxBlur(image, { x: 0, y: 0, width, height }, radius);
  back.context.putImageData(image, 0, 0);
  return back;
}

/** The rectangle `source` fills when fitted whole into `box`, centred, in whole pixels. */
function containRect(sourceWidth: number, sourceHeight: number, box: Rect): Rect {
  const scale = Math.min(box.width / sourceWidth, box.height / sourceHeight);
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  return { x: box.x + Math.floor((box.width - width) / 2), y: box.y + Math.floor((box.height - height) / 2), width, height };
}

export const BACKDROPS = ['blur', 'color', 'transparent'] as const;

export const squareImage: Engine = {
  id: 'compose-square-image',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image to make square.', required: true },
    background: { type: 'enum', values: BACKDROPS, description: 'What fills the space beside the picture: blur (a blurred, enlarged copy of the picture), color (a solid colour) or transparent.', default: 'blur' },
    color: { type: 'string', description: 'The colour for background color, as hex, rgb() or hsl().', default: '#ffffff' },
    size: { type: 'number', description: 'Side of the square in pixels (16-8000); 0 uses the longer side of the image, so nothing is scaled.', default: 0 },
    padding: { type: 'number', description: 'Space kept clear around the picture on its longer side, in pixels (0-2000), so it does not touch the edges.', default: 0 },
    blur: { type: 'number', description: 'Blur radius for the blurred background in pixels (1-200); 0 picks one twentieth of the side.', default: 0 },
    ...OUTPUT_PARAMS,
    format: { ...OUTPUT_PARAMS.format, description: 'Output format. "same" keeps JPEG and WebP photos in their format (a JPEG stays a small JPEG) and writes PNG otherwise, and always PNG with a transparent background. JPEG has no transparency: transparent areas become white.' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const source = await load(graphics, args.input);
    const size = wholeInRange('size', args.size, 0, 8000) || Math.max(source.width, source.height);
    if (size < 16) {
      throw new ToolError(args.size === 0
        ? `The image is only ${source.width} x ${source.height} px, and size 0 would make a ${size} px square; the smallest is 16, so set size to 16 or more`
        : 'size must be 0 or a whole number from 16 to 8000');
    }
    const padding = wholeInRange('padding', args.padding, 0, 2000);
    if (padding * 2 >= size) throw new ToolError(`padding ${padding} leaves no room for the picture in a ${size} px square`);
    const blurRadius = wholeInRange('blur', args.blur, 0, 200) || Math.max(1, Math.round(size / 20));
    const out = blank(graphics, size, size);
    if (args.background === 'blur') out.context.drawImage(blurredBackdrop(graphics, source, size, size, blurRadius).source, 0, 0);
    else if (args.background === 'color') {
      const fill = color(args.color, 'color');
      if (fill === 'transparent') throw new ToolError('color must be a colour; for no background choose background transparent');
      out.context.fillStyle = fill;
      out.context.fillRect(0, 0, size, size);
    }
    const placed = containRect(source.width, source.height, { x: padding, y: padding, width: size - padding * 2, height: size - padding * 2 });
    out.context.imageSmoothingEnabled = true;
    out.context.imageSmoothingQuality = 'high';
    if (placed.width === source.width && placed.height === source.height) out.context.drawImage(source.source, placed.x, placed.y);
    else out.context.drawImage(source.source, placed.x, placed.y, placed.width, placed.height);
    // "same" keeps a JPEG photo a JPEG (a PNG of a photo is many times larger), except where the sides must stay clear.
    const format = args.format === 'same' && args.background === 'transparent' ? 'png' : pickFormat(args.format, args.input);
    const produced = await produce(graphics, out, `${stem(args.input.name)}-square`, format, args.quality);
    const behind = args.background === 'blur' ? `a blurred copy (radius ${blurRadius} px)` : args.background === 'color' ? `solid ${args.color.trim()}` : 'transparency';
    const lost = args.background === 'transparent' && format === 'jpeg' ? ' JPEG has no transparency, so the sides are white.' : '';
    const nothingAdded = placed.x === 0 && placed.y === 0 && placed.width === size && placed.height === size;
    const headline = nothingAdded
      ? `${args.input.name} is already square (${source.width}x${source.height}), so nothing was added${size !== source.width ? `; it was only resized to ${size}x${size}` : ''}.`
      : `Fitted ${source.width}x${source.height} whole into a ${size}x${size} square at (${placed.x}, ${placed.y}), ${placed.width}x${placed.height}, with ${behind} around it.${lost}`;
    return result(headline, [produced],
      { size, background: args.background, placed, ...(args.background === 'blur' ? { blur: blurRadius } : {}) });
  },
};

// Collage templates. A layout is a tree of splits; each leaf holds one photo in order.

type Node = number | { across: boolean; parts: Node[] };

const line = (across: boolean, count: number, start: number): Node => (count === 1 ? start : { across, parts: Array.from({ length: count }, (_, i) => start + i) });

/** Rows of the given lengths, stacked top to bottom. */
function rows(lengths: number[]): Node {
  let next = 0;
  const parts = lengths.map((length) => { const row = line(true, length, next); next += length; return row; });
  return parts.length === 1 ? parts[0]! : { across: false, parts };
}

/** Rows that look balanced for each count: 3 is one over two, 5 is two over three, and so on. */
const BALANCED: Record<number, number[]> = { 2: [2], 3: [1, 2], 4: [2, 2], 5: [2, 3], 6: [3, 3], 7: [2, 3, 2], 8: [3, 2, 3], 9: [3, 3, 3] };

export const LAYOUTS = ['auto', 'grid', 'row', 'column', 'big-left', 'big-top'] as const;

function layoutFor(name: string, count: number, columns: number): Node {
  switch (name) {
    case 'grid': {
      const across = columns || Math.ceil(Math.sqrt(count));
      const lengths: number[] = [];
      for (let left = count; left > 0; left -= across) lengths.push(Math.min(across, left));
      return rows(lengths);
    }
    case 'row': return line(true, count, 0);
    case 'column': return line(false, count, 0);
    case 'big-left': return count === 2 ? line(true, 2, 0) : { across: true, parts: [0, line(false, count - 1, 1)] };
    case 'big-top': return count === 2 ? line(false, 2, 0) : { across: false, parts: [0, line(true, count - 1, 1)] };
    default: return rows(BALANCED[count]!);
  }
}

/** Cut `box` into equal parts along one axis with `gap` pixels between them; edges are rounded so the parts tile exactly. */
function cut(box: Rect, across: boolean, count: number, gap: number): Rect[] {
  const length = across ? box.width : box.height;
  const room = length - gap * (count - 1);
  return Array.from({ length: count }, (_, i) => {
    const from = Math.round((room * i) / count) + gap * i;
    const to = Math.round((room * (i + 1)) / count) + gap * i;
    return across ? { x: box.x + from, y: box.y, width: to - from, height: box.height } : { x: box.x, y: box.y + from, width: box.width, height: to - from };
  });
}

function place(node: Node, box: Rect, gap: number, out: Rect[]): void {
  if (typeof node === 'number') { out[node] = box; return; }
  cut(box, node.across, node.parts.length, gap).forEach((part, i) => place(node.parts[i]!, part, gap, out));
}

export const ASPECTS = ['1:1', '4:5', '9:16', '16:9', '3:2', '2:3', '4:3', '3:4'] as const;

export const collage: Engine = {
  id: 'compose-collage',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, accept: IMAGE_ACCEPT, description: 'Photos to lay out, in order (2-9).', required: true },
    layout: { type: 'enum', values: LAYOUTS, description: 'auto: balanced rows (3 is one over two, 5 is two over three); grid: equal rows of columns, the last row stretched; row or column: one line; big-left or big-top: the first photo large, the rest beside or below it.', default: 'auto' },
    columns: { type: 'number', description: 'Columns for the grid layout (1-9); 0 makes the grid as square as possible.', default: 0 },
    aspect: { type: 'enum', values: ASPECTS, description: 'Shape of the whole collage, width:height: 1:1 square, 4:5 portrait post, 9:16 story, 16:9 widescreen, and so on.', default: '1:1' },
    width: { type: 'number', description: 'Width of the collage in pixels (100-8000); the height follows from the aspect.', default: 1080 },
    gap: { type: 'number', description: 'Space between photos in pixels (0-500).', default: 10 },
    border: { type: 'number', description: 'Margin around the outside in pixels (0-500), in the background colour.', default: 10 },
    background: { type: 'string', description: 'Colour of the gaps and border as hex, rgb() or hsl(), or "transparent".', default: '#ffffff' },
    fit: { type: 'enum', values: ['cover', 'contain'], description: 'cover fills each cell and trims the overflow from the photo\'s centre; contain shows each whole photo inside its cell.', default: 'cover', valueLabels: { cover: 'Cover (fill each cell)', contain: 'Contain (whole photo in its cell)' } },
    ...PNG_OUTPUT_PARAMS,
    format: { ...PNG_OUTPUT_PARAMS.format, default: 'jpeg' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const files = args.inputs as FileData[];
    if (files.length < 2 || files.length > 9) throw new ToolError(`Give between 2 and 9 photos; got ${files.length}`);
    const columns = wholeInRange('columns', args.columns, 0, 9);
    const width = wholeInRange('width', args.width, 100, 8000);
    const [aw, ah] = String(args.aspect).split(':').map(Number) as [number, number];
    const height = Math.round((width * ah) / aw);
    const gap = wholeInRange('gap', args.gap, 0, 500);
    const border = wholeInRange('border', args.border, 0, 500);
    const fill = color(args.background, 'background');
    const tree = layoutFor(args.layout, files.length, columns);
    const cells: Rect[] = [];
    place(tree, { x: border, y: border, width: width - border * 2, height: height - border * 2 }, gap, cells);
    const tight = cells.find((cell) => cell.width < 1 || cell.height < 1);
    if (tight) throw new ToolError(`The border and gaps leave no room for the photos at ${width}x${height}; make them smaller or the collage wider`);
    const images = await Promise.all(files.map((file) => load(graphics, file)));
    const out = blank(graphics, width, height, fill);
    const placed = images.map((image, i) => {
      const cell = cells[i]!;
      out.context.save();
      out.context.beginPath();
      out.context.rect(cell.x, cell.y, cell.width, cell.height);
      out.context.clip();
      drawFit(out.context, image, cell, args.fit);
      out.context.restore();
      return { name: files[i]!.name, ...cell };
    });
    const produced = await produce(graphics, out, `${stem(files[0]!.name)}-collage`, pickFormat(args.format), args.quality);
    return result(`Collage of ${files.length} photos, ${args.layout} layout, ${width}x${height} (${args.aspect}), gap ${gap} px, border ${border} px.`, [produced],
      { layout: args.layout, aspect: args.aspect, width, height, cells: placed });
  },
};
