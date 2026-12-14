// Tools that arrange images: split into tiles, combine, contact sheets and sprite sheets.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { need, type Graphics, type Surface } from '../../platform.ts';
import { parseRatio } from '../images/transform.ts';
import { IMAGE_ACCEPT, OUTPUT_PARAMS, PNG_OUTPUT_PARAMS, blank, checkSize, color, drawFit, load, pickFormat, produce, result, stem, wholeInRange, type Produced } from './util.ts';

const loadAll = (graphics: Graphics, files: FileData[]): Promise<Surface[]> => Promise.all(files.map((file) => load(graphics, file)));

/** True when no pixel of the surface is even partly transparent. */
function opaque(surface: Surface): boolean {
  const { data } = surface.context.getImageData(0, 0, surface.width, surface.height);
  for (let i = 3; i < data.length; i += 4) if (data[i]! < 255) return false;
  return true;
}

/**
 * The tile size that gives every tile the shape `ratio` (width / height): the largest that fits inside
 * the image (crop) or the smallest that holds all of it (pad).
 */
function shapedTile(width: number, height: number, rows: number, columns: number, ratio: number, fit: 'crop' | 'pad'): { tileWidth: number; tileHeight: number } {
  const exact = fit === 'crop' ? Math.min(width / columns, (height * ratio) / rows) : Math.max(width / columns, (height * ratio) / rows);
  let tileWidth = fit === 'crop' ? Math.floor(exact) : Math.ceil(exact);
  const tall = (w: number) => Math.max(1, Math.round(w / ratio));
  // Rounding the height can overshoot (crop) or fall short (pad) by a pixel; step the width until it fits.
  if (fit === 'crop') while (tileWidth > 1 && (tileWidth * columns > width || tall(tileWidth) * rows > height)) tileWidth--;
  else while (tileWidth * columns < width || tall(tileWidth) * rows < height) tileWidth++;
  if (fit === 'crop' && (tileWidth < 1 || tileWidth * columns > width || tall(tileWidth) * rows > height)) throw new ToolError(`A ${width}x${height} image is too small for ${columns} x ${rows} tiles of that shape`);
  return { tileWidth, tileHeight: tall(tileWidth) };
}

export const split: Engine = {
  id: 'compose-split',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image to cut into tiles.', required: true },
    rows: { type: 'number', description: 'Number of rows (1-50); at most 400 tiles in all (for example 20 x 20).', default: 2 },
    columns: { type: 'number', description: 'Number of columns (1-50); at most 400 tiles in all (for example 20 x 20).', default: 2 },
    tileShape: { type: 'string', description: 'Give every tile this shape, as width:height such as 1:1 or 3:4 (the shape of Instagram\'s profile grid): the image is first cropped or padded, centred, to fit. Empty keeps the image\'s own proportions.', default: '' },
    fit: { type: 'enum', values: ['crop', 'pad'], description: 'With a tile shape: crop trims the image\'s edges evenly; pad keeps the whole image and adds white bars.', default: 'crop' },
    order: { type: 'enum', values: ['rows', 'posting'], description: 'rows lists and names tiles row by row from the top left; posting numbers them in the order to post them on Instagram, the bottom-right tile first, because a profile shows the newest post at the top left.', default: 'rows' },
    ...OUTPUT_PARAMS,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const rows = wholeInRange('rows', args.rows, 1, 50);
    const columns = wholeInRange('columns', args.columns, 1, 50);
    if (rows * columns === 1) throw new ToolError('rows x columns is 1, so there is nothing to split; raise rows or columns');
    if (rows * columns > 400) throw new ToolError('rows x columns must not exceed 400 tiles');
    const source = await load(graphics, args.input);
    if (rows > source.height || columns > source.width) throw new ToolError(`A ${source.width}x${source.height} image cannot be split into ${columns} columns and ${rows} rows`);
    const format = pickFormat(args.format, args.input);
    const shape = String(args.tileShape ?? '').trim();
    const fit = args.fit === 'pad' ? 'pad' : 'crop';
    // The picture to cut: the image itself, or the image cropped or padded (centred) to a grid of shaped tiles.
    let picture: Surface = source;
    let shaped = '';
    let fixed: { tileWidth: number; tileHeight: number } | undefined;
    if (shape) {
      fixed = shapedTile(source.width, source.height, rows, columns, parseRatio(shape), fit);
      const width = fixed.tileWidth * columns;
      const height = fixed.tileHeight * rows;
      if (width !== source.width || height !== source.height) {
        picture = blank(graphics, width, height, fit === 'pad' ? '#ffffff' : undefined);
        picture.context.drawImage(source.source, Math.round((width - source.width) / 2), Math.round((height - source.height) / 2));
        shaped = fit === 'pad'
          ? `Padded with white to ${width}x${height} (centred) so every tile is ${fixed.tileWidth}x${fixed.tileHeight}, ${shape}`
          : `Cropped to ${width}x${height} (centred) so every tile is ${fixed.tileWidth}x${fixed.tileHeight}, ${shape}`;
      } else shaped = `Every tile is ${fixed.tileWidth}x${fixed.tileHeight}, ${shape}`;
    }
    const edge = (index: number, count: number, total: number) => Math.round((index * total) / count);
    // Posting order is the reverse of reading order: the last tile goes up first.
    const cells: { row: number; column: number }[] = [];
    for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) cells.push({ row, column });
    const posting = args.order === 'posting';
    if (posting) cells.reverse();
    const digits = String(cells.length).length;
    const produced: Produced[] = [];
    const tiles = [];
    for (const [index, { row, column }] of cells.entries()) {
      const x = edge(column, columns, picture.width);
      const y = edge(row, rows, picture.height);
      const width = edge(column + 1, columns, picture.width) - x;
      const height = edge(row + 1, rows, picture.height) - y;
      const tile = blank(graphics, width, height);
      tile.context.drawImage(picture.source, -x, -y);
      const number = posting ? `-${String(index + 1).padStart(digits, '0')}` : '';
      const made = await produce(graphics, tile, `${stem(args.input.name)}${number}-r${row + 1}-c${column + 1}`, format, args.quality);
      produced.push(made);
      tiles.push({ name: made.info.name, row: row + 1, column: column + 1, x, y, width, height, ...(posting ? { post: index + 1 } : {}) });
    }
    const headline = `Split ${source.width}x${source.height} into ${rows} row${rows === 1 ? '' : 's'} x ${columns} column${columns === 1 ? '' : 's'} (${produced.length} tiles, ${posting ? 'in posting order' : 'row by row'})`;
    const howToPost = posting ? `Post them in the numbered order: tile 1 (r${rows}-c${columns}, bottom right) first and tile ${cells.length} (r1-c1, top left) last, with nothing posted in between; Instagram shows the newest post at the top left (pinned posts go before them).` : '';
    return result([headline, shaped, howToPost].filter(Boolean).join('\n'), produced, { rows, columns, ...(fixed ? { tileShape: shape, fit, tileWidth: fixed.tileWidth, tileHeight: fixed.tileHeight } : {}), order: posting ? 'posting' : 'rows', tiles });
  },
};

export const combine: Engine = {
  id: 'compose-combine',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, accept: IMAGE_ACCEPT, description: 'Images to join, in order (2-200).', required: true },
    direction: { type: 'enum', values: ['vertical', 'horizontal', 'grid'], description: 'vertical stacks top to bottom, horizontal places left to right, grid fills rows of equal cells.', default: 'vertical' },
    match: { type: 'enum', values: ['none', 'first', 'smallest', 'largest'], description: 'Scale images to a common width (vertical) or height (horizontal) taken from the first, smallest or largest image; none keeps every pixel as it is. Ignored for grid.', default: 'none' },
    align: { type: 'enum', values: ['start', 'center', 'end'], description: 'Where narrower (vertical) or shorter (horizontal) images sit across the strip; in a grid, images are always centred in their cells.', default: 'center' },
    gap: { type: 'number', description: 'Space between images in pixels (0-2000).', default: 0 },
    columns: { type: 'number', description: 'Columns in grid direction (1-50); each cell is as large as the widest and tallest image.', default: 2 },
    background: { type: 'string', description: 'Colour behind and between images as hex, rgb() or hsl(), or "transparent".', default: 'transparent' },
    ...PNG_OUTPUT_PARAMS,
    format: { type: 'enum', values: ['same', 'png', 'jpeg', 'webp'], description: 'Output format. "same" writes JPEG when every image is a JPEG and nothing in the result is transparent (photos stay a fraction of the size), otherwise PNG. JPEG has no transparency: transparent areas become white.', default: 'same' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const files = args.inputs as FileData[];
    if (files.length < 2) throw new ToolError('Give at least two images to combine');
    if (files.length > 200) throw new ToolError('At most 200 images can be combined at once');
    const gap = wholeInRange('gap', args.gap, 0, 2000);
    const fill = color(args.background, 'background');
    const images = await loadAll(graphics, files);
    const placed: { name: string; x: number; y: number; width: number; height: number }[] = [];
    let width = 0;
    let height = 0;
    if (args.direction === 'grid') {
      const columns = wholeInRange('columns', args.columns, 1, 50);
      const cellW = Math.max(...images.map((image) => image.width));
      const cellH = Math.max(...images.map((image) => image.height));
      const rows = Math.ceil(images.length / columns);
      width = Math.min(columns, images.length) * (cellW + gap) - gap;
      height = rows * (cellH + gap) - gap;
      images.forEach((image, i) => placed.push({
        name: files[i]!.name,
        x: (i % columns) * (cellW + gap) + Math.floor((cellW - image.width) / 2),
        y: Math.floor(i / columns) * (cellH + gap) + Math.floor((cellH - image.height) / 2),
        width: image.width, height: image.height,
      }));
    } else {
      const vertical = args.direction === 'vertical';
      const across = (image: Surface) => (vertical ? image.width : image.height);
      const along = (image: Surface) => (vertical ? image.height : image.width);
      const sizes = images.map(across);
      const target = args.match === 'first' ? sizes[0]! : args.match === 'smallest' ? Math.min(...sizes) : args.match === 'largest' ? Math.max(...sizes) : 0;
      const scaled = images.map((image) => {
        const scale = target ? target / across(image) : 1;
        return { across: target || across(image), along: Math.max(1, Math.round(along(image) * scale)) };
      });
      const span = Math.max(...scaled.map((s) => s.across));
      const factor = args.align === 'start' ? 0 : args.align === 'end' ? 1 : 0.5;
      let offset = 0;
      scaled.forEach((s, i) => {
        const side = Math.floor((span - s.across) * factor);
        placed.push(vertical ? { name: files[i]!.name, x: side, y: offset, width: s.across, height: s.along } : { name: files[i]!.name, x: offset, y: side, width: s.along, height: s.across });
        offset += s.along + gap;
      });
      [width, height] = vertical ? [span, offset - gap] : [offset - gap, span];
    }
    checkSize(width, height, 'The combined image');
    const out = blank(graphics, width, height, fill);
    out.context.imageSmoothingEnabled = true;
    out.context.imageSmoothingQuality = 'high';
    images.forEach((image, i) => {
      const p = placed[i]!;
      if (p.width === image.width && p.height === image.height) out.context.drawImage(image.source, p.x, p.y);
      else out.context.drawImage(image.source, p.x, p.y, p.width, p.height);
    });
    const format = args.format !== 'same' ? pickFormat(args.format)
      : files.every((file) => pickFormat('same', file) === 'jpeg') && opaque(out) ? 'jpeg' : 'png';
    const produced = await produce(graphics, out, `${stem(files[0]!.name)}-combined`, format, args.quality);
    const where = placed.map((p) => `  ${p.name}: ${p.width}x${p.height} at (${p.x}, ${p.y})`);
    const made = result(`Combined ${images.length} images (${args.direction}) into ${width}x${height}`, [produced], { direction: args.direction, placed });
    return { ...made, text: [made.text, 'Placed:', ...where].join('\n') };
  },
};

export const contactSheet: Engine = {
  id: 'compose-contact-sheet',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, accept: IMAGE_ACCEPT, description: 'Images to show, in order (1-500).', required: true },
    columns: { type: 'number', description: 'Thumbnails per row (1-50).', default: 4 },
    cellWidth: { type: 'number', description: 'Width of each thumbnail box in pixels (16-2000); images are scaled down to fit inside and are not enlarged.', default: 240 },
    cellHeight: { type: 'number', description: 'Height of each thumbnail box in pixels (16-2000).', default: 180 },
    gap: { type: 'number', description: 'Space between boxes in pixels (0-500).', default: 16 },
    margin: { type: 'number', description: 'Space around the sheet in pixels (0-500).', default: 24 },
    labels: { type: 'boolean', description: 'Write each file name under its thumbnail, shortened with an ellipsis if it does not fit.', default: true },
    title: { type: 'string', description: 'Optional heading at the top of the sheet.', default: '' },
    background: { type: 'string', description: 'Sheet colour as hex, rgb() or hsl().', default: '#ffffff' },
    textColor: { type: 'string', description: 'Colour of labels and title.', default: '#333333' },
    ...PNG_OUTPUT_PARAMS,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const files = args.inputs as FileData[];
    if (files.length > 500) throw new ToolError('At most 500 images fit on one contact sheet');
    const columns = Math.min(wholeInRange('columns', args.columns, 1, 50), files.length);
    const cellW = wholeInRange('cellWidth', args.cellWidth, 16, 2000);
    const cellH = wholeInRange('cellHeight', args.cellHeight, 16, 2000);
    const gap = wholeInRange('gap', args.gap, 0, 500);
    const margin = wholeInRange('margin', args.margin, 0, 500);
    const fill = color(args.background, 'background');
    const ink = color(args.textColor, 'textColor');
    const fontSize = Math.max(10, Math.min(16, Math.round(cellW / 16)));
    const labelH = args.labels ? Math.round(fontSize * 1.8) : 0;
    const titleSize = fontSize * 2;
    const titleH = args.title.trim() ? Math.round(titleSize * 1.8) : 0;
    const rows = Math.ceil(files.length / columns);
    const width = margin * 2 + columns * (cellW + gap) - gap;
    const height = margin * 2 + titleH + rows * (cellH + labelH + gap) - gap;
    checkSize(width, height, 'The contact sheet');
    const out = blank(graphics, width, height, fill);
    const context = out.context;
    context.fillStyle = ink;
    context.textBaseline = 'middle';
    if (titleH) {
      context.font = `bold ${titleSize}px sans-serif`;
      context.textAlign = 'left';
      context.fillText(args.title.trim(), margin, margin + titleSize / 2, width - margin * 2);
    }
    const cells = [];
    for (let i = 0; i < files.length; i++) {
      // One at a time, so hundreds of large images are not held in memory together.
      const image = await load(graphics, files[i]!);
      const x = margin + (i % columns) * (cellW + gap);
      const y = margin + titleH + Math.floor(i / columns) * (cellH + labelH + gap);
      if (image.width <= cellW && image.height <= cellH) {
        context.drawImage(image.source, x + Math.floor((cellW - image.width) / 2), y + Math.floor((cellH - image.height) / 2));
      } else {
        drawFit(context, image, { x, y, width: cellW, height: cellH }, 'contain');
      }
      if (labelH) {
        context.font = `${fontSize}px sans-serif`;
        context.textAlign = 'center';
        let label = files[i]!.name;
        if (context.measureText(label).width > cellW) {
          const chars = [...label];
          while (chars.length > 1 && context.measureText(`${chars.join('')}…`).width > cellW) chars.pop();
          label = `${chars.join('')}…`;
        }
        context.fillStyle = ink;
        context.fillText(label, x + cellW / 2, y + cellH + labelH / 2);
      }
      cells.push({ name: files[i]!.name, x, y, width: cellW, height: cellH, sourceWidth: image.width, sourceHeight: image.height });
    }
    const produced = await produce(graphics, out, 'contact-sheet', pickFormat(args.format), args.quality);
    return result(`Contact sheet of ${files.length} image${files.length === 1 ? '' : 's'}: ${columns} column${columns === 1 ? '' : 's'} x ${rows} row${rows === 1 ? '' : 's'}`, [produced], { columns, rows, cells });
  },
};

export const spriteSheet: Engine = {
  id: 'compose-sprite-sheet',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, accept: IMAGE_ACCEPT, description: 'Sprite images, in order (1-1000).', required: true },
    layout: { type: 'enum', values: ['grid', 'horizontal', 'vertical'], description: 'grid fills rows, horizontal is one row, vertical is one column.', default: 'grid' },
    columns: { type: 'number', description: 'Columns in grid layout (1-100); 0 uses the square root of the sprite count, rounded up.', default: 0 },
    padding: { type: 'number', description: 'Transparent pixels between cells (0-256).', default: 0 },
    prefix: { type: 'string', description: 'Prefix of the CSS class names.', default: 'sprite' },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const files = args.inputs as FileData[];
    if (files.length > 1000) throw new ToolError('At most 1000 sprites fit on one sheet');
    const padding = wholeInRange('padding', args.padding, 0, 256);
    const requested = wholeInRange('columns', args.columns, 0, 100);
    if (!/^[a-zA-Z][\w-]*$/.test(args.prefix)) throw new ToolError('prefix must start with a letter and contain only letters, digits, hyphens and underscores');
    const images = await loadAll(graphics, files);
    const columns = args.layout === 'horizontal' ? images.length : args.layout === 'vertical' ? 1 : Math.min(images.length, requested || Math.ceil(Math.sqrt(images.length)));
    const rows = Math.ceil(images.length / columns);
    const cellW = Math.max(...images.map((image) => image.width));
    const cellH = Math.max(...images.map((image) => image.height));
    const width = columns * (cellW + padding) - padding;
    const height = rows * (cellH + padding) - padding;
    checkSize(width, height, 'The sprite sheet');
    const out = blank(graphics, width, height);
    // Class names must be unique: a.png, a.png and a-2.png become a, a-3 and a-2 (the second a
    // skips a-2, which another file already gives).
    const bases = files.map((file, i) => stem(file.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || `frame-${i + 1}`);
    const taken = new Set<string>();
    const claimed = new Set(bases);
    const frames = images.map((image, i) => {
      const x = (i % columns) * (cellW + padding);
      const y = Math.floor(i / columns) * (cellH + padding);
      out.context.drawImage(image.source, x, y);
      const base = bases[i]!;
      let name = base;
      for (let n = 2; taken.has(name) || (name !== base && claimed.has(name)); n++) name = `${base}-${n}`;
      taken.add(name);
      return { name, file: files[i]!.name, x, y, width: image.width, height: image.height };
    });
    const produced = await produce(graphics, out, 'sprites', 'png');
    const px = (value: number) => (value === 0 ? '0' : `-${value}px`);
    const css = [
      `.${args.prefix} { background-image: url("${produced.info.name}"); background-repeat: no-repeat; display: inline-block; }`,
      ...frames.map((f) => `.${args.prefix}-${f.name} { width: ${f.width}px; height: ${f.height}px; background-position: ${px(f.x)} ${px(f.y)}; }`),
    ].join('\n');
    const made = result(`Sprite sheet of ${images.length} sprite${images.length === 1 ? '' : 's'}: ${columns} column${columns === 1 ? '' : 's'} x ${rows} row${rows === 1 ? '' : 's'}, cell ${cellW}x${cellH}, each sprite at the top-left of its cell`, [produced], { columns, rows, cellWidth: cellW, cellHeight: cellH, frames, css });
    return { ...made, text: `${made.text}\n\n${css}` };
  },
};
