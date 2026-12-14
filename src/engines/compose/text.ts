// Text on images: watermarks, memes, captions, free text, code panels and ASCII art.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { need, type Surface } from '../../platform.ts';
import { GRAVITIES, IMAGE_ACCEPT, OUTPUT_PARAMS, PNG_OUTPUT_PARAMS, anchor, blank, checkSize, color, getPixels, load, numberInRange, parseLength, pickFormat, produce, result, roundedRect, stem, wholeInRange, wrapText } from './util.ts';

const FONTS = ['sans-serif', 'serif', 'monospace'] as const;

export const watermark: Engine = {
  id: 'compose-watermark',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image to watermark.', required: true },
    text: { type: 'string', description: 'Watermark text. Give this or a watermark image.', default: '' },
    watermark: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image to use as the watermark (a logo, ideally a PNG with transparency) instead of text.' },
    position: { type: 'enum', values: [...GRAVITIES, 'tile'], description: 'Where the watermark goes; tile repeats it across the whole image in staggered rows.', default: 'bottom-right' },
    size: { type: 'number', description: 'Width of the watermark as a percentage of the image width (1-100); text is sized so the line spans this width.', default: 25 },
    opacity: { type: 'number', description: 'Opacity of the watermark in percent (1-100).', default: 50 },
    margin: { type: 'number', description: 'Distance from the image edges as a percentage of the image width (0-50); also the spacing between tiles.', default: 3 },
    rotation: { type: 'number', description: 'Clockwise rotation of the watermark in degrees (-180 to 180); -30 is common for tiled text.', default: 0 },
    color: { type: 'string', description: 'Text colour as hex, rgb() or hsl().', default: '#ffffff' },
    font: { type: 'enum', values: FONTS, description: 'Generic font family for text; the exact typeface depends on the machine.', default: 'sans-serif' },
    ...OUTPUT_PARAMS,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const text = (args.text as string).trim();
    const logo = args.watermark as FileData | undefined;
    if (!text && !logo) throw new ToolError('Give watermark text (text) or a watermark image (watermark)');
    if (text && logo) throw new ToolError('Give either text or a watermark image, not both');
    const size = numberInRange('size', args.size, 1, 100);
    const opacity = numberInRange('opacity', args.opacity, 1, 100) / 100;
    const marginPercent = numberInRange('margin', args.margin, 0, 50);
    const rotation = numberInRange('rotation', args.rotation, -180, 180);
    const ink = color(args.color, 'color');
    const source = await load(graphics, args.input);
    const targetWidth = Math.max(1, Math.round((source.width * size) / 100));

    let stamp: Surface;
    if (logo) {
      const image = await load(graphics, logo);
      const height = Math.max(1, Math.round((image.height * targetWidth) / image.width));
      stamp = blank(graphics, targetWidth, height);
      stamp.context.imageSmoothingEnabled = true;
      stamp.context.imageSmoothingQuality = 'high';
      stamp.context.drawImage(image.source, 0, 0, targetWidth, height);
    } else {
      const probe = blank(graphics, 1, 1).context;
      probe.font = `bold 100px ${args.font}`;
      const measured = probe.measureText(text).width || 1;
      const fontSize = Math.max(4, (100 * targetWidth) / measured);
      const height = Math.max(1, Math.ceil(fontSize * 1.3));
      stamp = blank(graphics, targetWidth, height);
      stamp.context.font = `bold ${fontSize}px ${args.font}`;
      stamp.context.fillStyle = ink;
      stamp.context.textBaseline = 'middle';
      stamp.context.textAlign = 'center';
      stamp.context.fillText(text, targetWidth / 2, height / 2, targetWidth);
    }

    const out = blank(graphics, source.width, source.height);
    const context = out.context;
    context.drawImage(source.source, 0, 0);
    context.globalAlpha = opacity;
    const margin = Math.round((source.width * marginPercent) / 100);
    const radians = (rotation * Math.PI) / 180;
    const place = (x: number, y: number) => {
      if (rotation === 0) { context.drawImage(stamp.source, Math.round(x), Math.round(y)); return; }
      context.save();
      context.translate(x + stamp.width / 2, y + stamp.height / 2);
      context.rotate(radians);
      context.drawImage(stamp.source, -stamp.width / 2, -stamp.height / 2);
      context.restore();
    };
    let count = 0;
    if (args.position === 'tile') {
      const stepX = stamp.width + Math.max(margin, Math.round(stamp.width / 2));
      const stepY = stamp.height + Math.max(margin, stamp.height * 2);
      for (let row = 0, y = -stamp.height; y < source.height + stamp.height; row++, y += stepY) {
        for (let x = (row % 2 ? -stepX / 2 : 0) - stamp.width; x < source.width + stamp.width; x += stepX) { place(x, y); count++; }
      }
    } else {
      const [fx, fy] = anchor(args.position);
      place(margin + (source.width - 2 * margin - stamp.width) * fx, margin + (source.height - 2 * margin - stamp.height) * fy);
      count = 1;
    }
    const produced = await produce(graphics, out, `${stem(args.input.name)}-watermarked`, pickFormat(args.format, args.input), args.quality);
    return result(`Added ${logo ? 'image' : 'text'} watermark (${args.position}, ${stamp.width}x${stamp.height} px, ${Math.round(opacity * 100)}% opacity)`, [produced], { position: args.position, watermarkWidth: stamp.width, watermarkHeight: stamp.height, copies: count });
  },
};

export const meme: Engine = {
  id: 'compose-meme',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image to caption.', required: true },
    // Short lines, so plain one-line fields: long captions still wrap on the image.
    topText: { type: 'string', description: 'Text across the top. Give this, bottomText or both.', default: '' },
    bottomText: { type: 'string', description: 'Text across the bottom.', default: '' },
    fontSize: { type: 'number', description: 'Font size in pixels (8-1000). 0 starts at a tenth of the image width and shrinks until each block fits in three lines.', default: 0 },
    uppercase: { type: 'boolean', description: 'Convert the text to capitals.', default: true },
    color: { type: 'string', description: 'Fill colour of the letters.', default: '#ffffff' },
    outline: { type: 'string', description: 'Outline colour of the letters; the outline is an eighth of the font size wide.', default: '#000000' },
    ...OUTPUT_PARAMS,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const prepare = (value: string) => (args.uppercase ? value.trim().toUpperCase() : value.trim());
    const top = prepare(args.topText);
    const bottom = prepare(args.bottomText);
    if (!top && !bottom) throw new ToolError('Give topText, bottomText or both');
    const fixed = numberInRange('fontSize', args.fontSize, 0, 1000);
    if (fixed !== 0 && fixed < 8) throw new ToolError('fontSize must be 0 (automatic) or from 8 to 1000');
    const fill = color(args.color, 'color');
    const stroke = color(args.outline, 'outline');
    const source = await load(graphics, args.input);
    const out = blank(graphics, source.width, source.height);
    const context = out.context;
    context.drawImage(source.source, 0, 0);
    const maxWidth = source.width * 0.92;
    const sizes: number[] = [];
    const draw = (text: string, atTop: boolean) => {
      if (!text) return;
      let size = fixed || Math.max(12, Math.round(source.width / 10));
      let lines: string[];
      // Automatic size shrinks until the block fits in three lines and its longest word fits on a line, so a word
      // is broken (with a hyphen) only when even the smallest size cannot hold it.
      const longest = text.split(/\s+/).reduce((a, b) => (b.length > a.length ? b : a), '');
      for (;;) {
        context.font = `bold ${size}px sans-serif`;
        lines = wrapText(context, text, maxWidth, true);
        if (fixed || size <= 12 || (lines.length <= 3 && context.measureText(longest).width <= maxWidth)) break;
        size = Math.max(12, Math.floor(size * 0.9));
      }
      sizes.push(size);
      const lineHeight = size * 1.15;
      const edge = Math.round(source.height * 0.03);
      if (lines.length * lineHeight > source.height - 2 * edge) {
        throw new ToolError(`The ${atTop ? 'top' : 'bottom'} text needs ${lines.length} lines at ${size} px, taller than the ${source.width}x${source.height} image; shorten it${fixed ? ' or use a smaller fontSize' : ''}`);
      }
      context.textAlign = 'center';
      context.textBaseline = 'top';
      context.lineJoin = 'round';
      context.lineWidth = size / 8;
      context.fillStyle = fill;
      context.strokeStyle = stroke;
      const startY = atTop ? edge : source.height - edge - lines.length * lineHeight;
      lines.forEach((line, i) => {
        const y = startY + i * lineHeight;
        if (stroke !== 'transparent') context.strokeText(line, source.width / 2, y);
        context.fillText(line, source.width / 2, y);
      });
    };
    draw(top, true);
    draw(bottom, false);
    const produced = await produce(graphics, out, `${stem(args.input.name)}-meme`, pickFormat(args.format, args.input), args.quality);
    return result(`Added ${[top && 'top', bottom && 'bottom'].filter(Boolean).join(' and ')} text at ${sizes.join(' and ')} px`, [produced], { topText: top, bottomText: bottom, fontSizes: sizes });
  },
};

export const caption: Engine = {
  id: 'compose-caption',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image to caption.', required: true },
    text: { type: 'text', description: 'Caption text; long lines wrap and line breaks are kept.', required: true },
    position: { type: 'enum', values: ['below', 'above'], description: 'Side of the image the caption band is added to. The image itself is not covered; the canvas grows.', default: 'below' },
    fontSize: { type: 'number', description: 'Font size in pixels (8-500). 0 uses 1/28 of the image width, at least 12.', default: 0 },
    align: { type: 'enum', values: ['left', 'center', 'right'], description: 'Horizontal alignment of the caption.', default: 'center' },
    background: { type: 'string', description: 'Colour of the caption band.', default: '#ffffff' },
    color: { type: 'string', description: 'Text colour.', default: '#111111' },
    font: { type: 'enum', values: FONTS, description: 'Generic font family; the exact typeface depends on the machine.', default: 'sans-serif' },
    ...OUTPUT_PARAMS,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const text = (args.text as string).trim();
    if (!text) throw new ToolError('The caption text is empty');
    const fixed = numberInRange('fontSize', args.fontSize, 0, 500);
    if (fixed !== 0 && fixed < 8) throw new ToolError('fontSize must be 0 (automatic) or from 8 to 500');
    const band = color(args.background, 'background');
    const ink = color(args.color, 'color');
    const source = await load(graphics, args.input);
    const size = fixed || Math.max(12, Math.round(source.width / 28));
    const padding = Math.round(size * 0.8);
    const probe = blank(graphics, 1, 1).context;
    probe.font = `${size}px ${args.font}`;
    const lines = wrapText(probe, text, Math.max(1, source.width - padding * 2));
    const lineHeight = Math.round(size * 1.35);
    const bandHeight = lines.length * lineHeight + padding * 2;
    checkSize(source.width, source.height + bandHeight, 'The captioned image');
    const out = blank(graphics, source.width, source.height + bandHeight);
    const context = out.context;
    const above = args.position === 'above';
    context.drawImage(source.source, 0, above ? bandHeight : 0);
    const bandY = above ? 0 : source.height;
    if (band !== 'transparent') { context.fillStyle = band; context.fillRect(0, bandY, source.width, bandHeight); }
    context.font = `${size}px ${args.font}`;
    context.fillStyle = ink;
    context.textBaseline = 'middle';
    context.textAlign = args.align;
    const x = args.align === 'left' ? padding : args.align === 'right' ? source.width - padding : source.width / 2;
    lines.forEach((line, i) => context.fillText(line, x, bandY + padding + lineHeight * (i + 0.5)));
    const produced = await produce(graphics, out, `${stem(args.input.name)}-captioned`, pickFormat(args.format, args.input), args.quality);
    return result(`Added a ${lines.length}-line caption ${args.position} the image (band ${source.width}x${bandHeight} px, font ${size} px)`, [produced], { lines, band: { x: 0, y: bandY, width: source.width, height: bandHeight }, fontSize: size });
  },
};

export const textOverlay: Engine = {
  id: 'compose-text',
  outputsFiles: true,
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image to write on.', required: true },
    text: { type: 'text', description: 'Text to draw; long lines wrap at maxWidth and line breaks are kept.', required: true },
    position: { type: 'enum', values: GRAVITIES, description: 'Where the text block sits when x and y are empty.', default: 'center' },
    x: { type: 'string', description: 'Left edge of the text block, in pixels (40) or percent of the image width (10%). Set together with y to place the block exactly.', default: '' },
    y: { type: 'string', description: 'Top edge of the text block, in pixels or percent of the image height.', default: '' },
    fontSize: { type: 'number', description: 'Font size in pixels (6-1000). 0 uses 1/15 of the image width, at least 12.', default: 0 },
    font: { type: 'enum', values: FONTS, description: 'Generic font family; the exact typeface depends on the machine.', default: 'sans-serif' },
    bold: { type: 'boolean', description: 'Use a bold weight.', default: true },
    color: { type: 'string', description: 'Text colour as hex, rgb() or hsl().', default: '#ffffff' },
    outline: { type: 'string', description: 'Outline colour around the letters, or empty for none.', default: '' },
    box: { type: 'string', description: 'Colour of a rounded box behind the text (for example rgb(0 0 0 / 60%)), or empty for none.', default: '' },
    align: { type: 'enum', values: ['left', 'center', 'right'], description: 'Alignment of lines within the text block.', default: 'center' },
    maxWidth: { type: 'number', description: 'Widest the text block may be before wrapping, as a percentage of the image width (5-100).', default: 90 },
    margin: { type: 'number', description: 'Distance from the image edges for edge and corner positions, as a percentage of the image width (0-50).', default: 4 },
    ...OUTPUT_PARAMS,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const text = (args.text as string).trim();
    if (!text) throw new ToolError('The text is empty');
    const fixed = numberInRange('fontSize', args.fontSize, 0, 1000);
    if (fixed !== 0 && fixed < 6) throw new ToolError('fontSize must be 0 (automatic) or from 6 to 1000');
    const maxWidthPercent = numberInRange('maxWidth', args.maxWidth, 5, 100);
    const marginPercent = numberInRange('margin', args.margin, 0, 50);
    const ink = color(args.color, 'color');
    const stroke = color(args.outline, 'outline');
    const boxFill = color(args.box, 'box');
    if ((args.x.trim() === '') !== (args.y.trim() === '')) throw new ToolError('Set both x and y, or neither');
    const source = await load(graphics, args.input);
    const out = blank(graphics, source.width, source.height);
    const context = out.context;
    context.drawImage(source.source, 0, 0);
    const size = fixed || Math.max(12, Math.round(source.width / 15));
    context.font = `${args.bold ? 'bold ' : ''}${size}px ${args.font}`;
    const padding = boxFill === 'transparent' ? 0 : Math.round(size * 0.4);
    const lines = wrapText(context, text, Math.max(1, (source.width * maxWidthPercent) / 100 - padding * 2));
    const lineHeight = Math.round(size * 1.25);
    const blockH = lines.length * lineHeight + padding * 2;
    if (blockH > source.height) {
      throw new ToolError(`The text needs ${lines.length} lines at ${size} px, taller than the ${source.width}x${source.height} image; shorten it, use a smaller fontSize or a larger maxWidth`);
    }
    const textWidth = Math.ceil(lines.reduce((most, line) => Math.max(most, context.measureText(line).width), 0));
    const blockW = textWidth + padding * 2;
    let bx: number;
    let by: number;
    if (args.x.trim() !== '') {
      bx = Math.round(parseLength(args.x, source.width, 'x'));
      by = Math.round(parseLength(args.y, source.height, 'y'));
      if (bx >= source.width || by >= source.height || bx + blockW <= 0 || by + blockH <= 0) {
        throw new ToolError(`The text block (${blockW}x${blockH} px at ${bx},${by}) would lie wholly outside the ${source.width}x${source.height} image, so nothing would be drawn; x must be below ${source.width} and y below ${source.height} (or use percentages such as 10%)`);
      }
    } else {
      const margin = Math.round((source.width * marginPercent) / 100);
      const [fx, fy] = anchor(args.position);
      bx = Math.round(margin + (source.width - margin * 2 - blockW) * fx);
      by = Math.round(margin + (source.height - margin * 2 - blockH) * fy);
    }
    if (boxFill !== 'transparent') {
      context.fillStyle = boxFill;
      roundedRect(context, bx, by, blockW, blockH, Math.round(size * 0.25));
      context.fill();
    }
    context.textBaseline = 'middle';
    context.textAlign = args.align;
    context.lineJoin = 'round';
    context.lineWidth = Math.max(1, size / 10);
    context.fillStyle = ink;
    context.strokeStyle = stroke;
    const tx = args.align === 'left' ? bx + padding : args.align === 'right' ? bx + blockW - padding : bx + blockW / 2;
    lines.forEach((line, i) => {
      const ty = by + padding + lineHeight * (i + 0.5);
      if (stroke !== 'transparent') context.strokeText(line, tx, ty);
      context.fillText(line, tx, ty);
    });
    const clipped = bx < 0 || by < 0 || bx + blockW > source.width || by + blockH > source.height;
    const produced = await produce(graphics, out, `${stem(args.input.name)}-text`, pickFormat(args.format, args.input), args.quality);
    return result(`Drew ${lines.length} line${lines.length === 1 ? '' : 's'} of text at ${bx},${by} (block ${blockW}x${blockH} px, font ${size} px)${clipped ? `; part of the block runs past the edge of the ${source.width}x${source.height} image and is cut off` : ''}`, [produced], { lines, block: { x: bx, y: by, width: blockW, height: blockH }, fontSize: size, clipped });
  },
};

// `label` (title and line numbers) keeps at least 4.5:1 contrast on both bar and panel (WCAG AA):
// dark 5.57:1 on the bar and 6.35:1 on the panel, light 5.74:1 and 6.39:1. `muted` is only for the dots.
const THEMES = {
  dark: { panel: '#1e2130', text: '#e4e7f0', muted: '#6b7390', label: '#9aa3bd', bar: '#272b3d' },
  light: { panel: '#ffffff', text: '#24292f', muted: '#9aa1ab', label: '#57606a', bar: '#f1f3f5' },
} as const;

export const codeImage: Engine = {
  id: 'compose-code-image',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'Code or any plain text. It is drawn as written, in one colour: there is no syntax highlighting.', required: true },
    theme: { type: 'enum', values: ['dark', 'light'], description: 'Panel colours.', default: 'dark' },
    title: { type: 'string', description: 'Optional title in the panel header, such as a file name.', default: '' },
    lineNumbers: { type: 'boolean', description: 'Number the lines in a left gutter.', default: false },
    header: { type: 'boolean', description: 'Draw a header strip with three plain dots above the code.', default: true },
    fontSize: { type: 'number', description: 'Font size in CSS pixels (8-64).', default: 16 },
    padding: { type: 'number', description: 'Margin between the panel and the image edge in CSS pixels (0-400).', default: 48 },
    background: { type: 'string', description: 'Colour behind the panel as hex, rgb() or hsl(), or "transparent".', default: '#6c7cf0' },
    tabSize: { type: 'number', description: 'Spaces a tab character advances to (1-16).', default: 4 },
    scale: { type: 'number', description: 'Pixel density multiplier (1-4): 2 renders every CSS pixel as 2x2 device pixels for sharp text.', default: 2 },
    ...PNG_OUTPUT_PARAMS,
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const fontSize = numberInRange('fontSize', args.fontSize, 8, 64);
    const padding = wholeInRange('padding', args.padding, 0, 400);
    const tabSize = wholeInRange('tabSize', args.tabSize, 1, 16);
    const scale = numberInRange('scale', args.scale, 1, 4);
    const outer = color(args.background, 'background');
    const theme = THEMES[args.theme as keyof typeof THEMES];
    const raw = (args.input as string).replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    if (raw.trim() === '') throw new ToolError('There is no text to draw');
    const lines = raw.split('\n').map((line) => {
      let outLine = '';
      for (const ch of line) outLine += ch === '\t' ? ' '.repeat(tabSize - ([...outLine].length % tabSize)) : ch;
      return outLine;
    });
    if (lines.length > 2000) throw new ToolError(`The text has ${lines.length} lines; at most 2000 fit in one image`);
    const font = `${fontSize}px monospace`;
    const probe = blank(graphics, 1, 1).context;
    probe.font = font;
    const textWidth = Math.max(...lines.map((line) => probe.measureText(line).width), probe.measureText(args.title).width + 120, 160);
    const gutter = args.lineNumbers ? probe.measureText(String(lines.length)).width + fontSize * 1.5 : 0;
    const inner = Math.round(fontSize * 1.25);
    const lineHeight = Math.round(fontSize * 1.5);
    const headerH = args.header || args.title ? Math.round(fontSize * 2.5) : 0;
    const panelW = Math.ceil(gutter + textWidth + inner * 2);
    const panelH = headerH + lines.length * lineHeight + inner * 2;
    const width = Math.round((panelW + padding * 2) * scale);
    const height = Math.round((panelH + padding * 2) * scale);
    checkSize(width, height, 'The image');
    const out = blank(graphics, width, height, outer);
    const context = out.context;
    context.scale(scale, scale);
    const radius = 10;
    if (padding > 0) {
      context.save();
      context.shadowColor = 'rgba(0, 0, 0, 0.35)';
      context.shadowBlur = 30 * scale;
      context.shadowOffsetY = 12 * scale;
      context.fillStyle = theme.panel;
      roundedRect(context, padding, padding, panelW, panelH, radius);
      context.fill();
      context.restore();
    }
    context.fillStyle = theme.panel;
    roundedRect(context, padding, padding, panelW, panelH, padding > 0 ? radius : 0);
    context.fill();
    if (headerH) {
      context.fillStyle = theme.bar;
      roundedRect(context, padding, padding, panelW, headerH, padding > 0 ? [radius, radius, 0, 0] : 0);
      context.fill();
      if (args.header) {
        context.fillStyle = theme.muted;
        for (let i = 0; i < 3; i++) {
          context.beginPath();
          context.arc(padding + inner + i * fontSize * 1.25, padding + headerH / 2, fontSize * 0.36, 0, Math.PI * 2);
          context.fill();
        }
      }
      if (args.title) {
        context.font = `${fontSize * 0.85}px sans-serif`;
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillStyle = theme.label;
        context.fillText(args.title, padding + panelW / 2, padding + headerH / 2, panelW - 140);
      }
    }
    context.font = font;
    context.textBaseline = 'middle';
    lines.forEach((line, i) => {
      const y = padding + headerH + inner + lineHeight * (i + 0.5);
      if (args.lineNumbers) {
        context.textAlign = 'right';
        context.fillStyle = theme.label;
        context.fillText(String(i + 1), padding + inner + gutter - fontSize, y);
      }
      context.textAlign = 'left';
      context.fillStyle = theme.text;
      context.fillText(line, padding + inner + gutter, y);
    });
    const produced = await produce(graphics, out, 'code', pickFormat(args.format), args.quality);
    return result(`Drew ${lines.length} line${lines.length === 1 ? '' : 's'} of monospace text on a ${args.theme} panel`, [produced], { lines: lines.length, theme: args.theme });
  },
};

const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export const ascii: Engine = {
  id: 'compose-ascii',
  // Wrapping a row onto two lines would scatter the picture.
  display: { pre: true },
  params: {
    input: { type: 'file', accept: IMAGE_ACCEPT, description: 'Image to convert.', required: true },
    width: { type: 'number', description: 'Characters per line (1-500); never more than the image width in pixels.', default: 80 },
    ramp: { type: 'string', description: 'Characters from lightest to darkest; darker parts of the picture use characters further along (transparent areas count as white).', default: ' .:-=+*#%@' },
    invert: { type: 'boolean', description: 'Give bright areas the heavy characters instead, for light text on a dark terminal.', default: false },
    charAspect: { type: 'number', description: 'Width of a character cell divided by its height (0.2-2). 0.5 suits most monospace fonts; 1 maps square pixel blocks.', default: 0.5 },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const ramp = [...(args.ramp as string)];
    if (ramp.length < 2) throw new ToolError('ramp needs at least two characters, lightest first');
    const aspect = numberInRange('charAspect', args.charAspect, 0.2, 2);
    const source = await load(graphics, args.input);
    const columns = Math.min(wholeInRange('width', args.width, 1, 500), source.width);
    const rows = Math.max(1, Math.min(source.height, Math.round((source.height / source.width) * columns * aspect)));
    const { data } = getPixels(source);
    const edge = (index: number, count: number, total: number) => Math.floor((index * total) / count);
    const out: string[] = [];
    for (let row = 0; row < rows; row++) {
      const y0 = edge(row, rows, source.height);
      const y1 = Math.max(y0 + 1, edge(row + 1, rows, source.height));
      let line = '';
      for (let column = 0; column < columns; column++) {
        const x0 = edge(column, columns, source.width);
        const x1 = Math.max(x0 + 1, edge(column + 1, columns, source.width));
        let sum = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const at = (y * source.width + x) * 4;
            const alpha = data[at + 3]! / 255;
            sum += luma(data[at]!, data[at + 1]!, data[at + 2]!) * alpha + 255 * (1 - alpha);
          }
        }
        const light = sum / ((x1 - x0) * (y1 - y0)) / 255;
        const ink = args.invert ? light : 1 - light;
        line += ramp[Math.min(ramp.length - 1, Math.floor(ink * ramp.length))]!;
      }
      out.push(line.replace(/\s+$/, ''));
    }
    return { text: out.join('\n'), data: { columns, rows, lines: out } };
  },
};

