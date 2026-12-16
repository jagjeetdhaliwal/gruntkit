import { labelWith } from '../../value-labels.ts';
import { need } from '../../platform.ts';
import { ToolError, type Engine, type FileData, parseDecimal } from '../../registry.ts';
import { blank, checkSize, drawFit, IMAGE_ACCEPT, load, produce, result } from '../compose/util.ts';
import { drawCanvas, drawPdf, hex, Sheet, start, toSvg, trimmed, type Style } from '../design/print.ts';
import { pdfFile, savePdf, type FontFamily } from '../pdf/util.ts';
import { escapeXml, inRange } from '../design/util.ts';

// Images and documents for social posts: quote cards, text carousels, a preview of a profile
// grid and the areas of a vertical video that the app's buttons cover.

const CARD_SIZES: Record<string, [number, number]> = {
  square: [1080, 1080],
  portrait: [1080, 1350],
  story: [1080, 1920],
  landscape: [1200, 675],
};

/** Whether a line wider than `room` is left: Sheet.wrap puts a word too long for a line on a line of its own. */
const tooWide = (s: Sheet, lines: string[], size: number, room: number, style: Style) => lines.some((line) => s.width(line, size, style) > room);

/** Wrap, then break each word still too long for a line, with a hyphen at each break (a last resort, after shrinking). */
function wrapBreaking(s: Sheet, text: string, size: number, room: number, style: Style): string[] {
  return s.wrap(text, size, room, style).flatMap((line) => {
    if (s.width(line, size, style) <= room) return [line];
    const pieces: string[] = [];
    let piece = '';
    for (const ch of line) {
      if (piece && s.width(`${piece}${ch}-`, size, style) > room) { pieces.push(`${piece}-`); piece = ''; }
      piece += ch;
    }
    return [...pieces, piece];
  });
}

// ------------------------------------------------------------------ quote card

export const quoteCard: Engine = {
  id: 'quote-card',
  outputsFiles: true,
  params: {
    quote: { type: 'text', description: 'The quotation, without quotation marks. Latin script only (the Windows-1252 set): the typefaces cannot draw Greek, Cyrillic, CJK, Hebrew, Arabic or emoji.', required: true },
    author: { type: 'string', description: 'Who said it.', default: '' },
    source: { type: 'string', description: 'Where it is from (a book, talk or year), shown under the author.', default: '' },
    size: { type: 'enum', values: Object.keys(CARD_SIZES), description: 'square 1080x1080, portrait 1080x1350, story 1080x1920, landscape 1200x675.', default: 'square', valueLabels: Object.fromEntries(Object.entries(CARD_SIZES).map(([key, [width, height]]) => [key, labelWith(key, `${width} × ${height}`)])), hint: 'Image size in pixels.' },
    font: { type: 'enum', values: ['times', 'helvetica', 'courier'], description: 'Typeface.', default: 'times' },
    background: { type: 'string', description: 'Background colour.', default: '#1e293b' },
    color: { type: 'string', description: 'Text colour.', default: '#f8fafc' },
    accent: { type: 'string', description: 'Colour of the quotation mark and rule.', default: '#f59e0b' },
    handle: { type: 'string', description: 'Your name or @handle in the corner; empty for none.', default: '' },
  },
  async run(args, platform) {
    const quote = trimmed(args.quote).replace(/^["“”']+|["“”']+$/g, '');
    if (!quote) throw new ToolError('Give the quotation');
    const [author, source, handle] = [trimmed(args.author), trimmed(args.source), trimmed(args.handle)];
    const family = args.font as FontFamily;
    const { fonts } = await start(family, [quote, author, source, handle, '“—'], 'the card\'s Times, Helvetica and Courier typefaces');
    const [width, height] = CARD_SIZES[args.size]!;
    const [bg, fg, accent] = [hex(args.background, 'background'), hex(args.color, 'color'), hex(args.accent, 'accent')];
    const s = new Sheet(fonts, family);
    s.rect(0, 0, width, height, bg);
    const margin = width * 0.1;
    const room = width - 2 * margin;
    const footRoom = (author ? 70 : 0) + (source ? 40 : 0) + (handle ? 50 : 0);
    const maxHeight = height - 2 * margin - 150 - footRoom;
    let size = 84;
    let lines = s.wrap(quote, size, room, 'italic');
    // Smaller type while the quotation is too tall or a word is wider than a line.
    while (size > 22 && (lines.length * size * 1.3 > maxHeight || tooWide(s, lines, size, room, 'italic'))) { size -= 2; lines = s.wrap(quote, size, room, 'italic'); }
    const broken = tooWide(s, lines, size, room, 'italic');
    if (broken) lines = wrapBreaking(s, quote, size, room, 'italic');
    if (lines.length * size * 1.3 > maxHeight) throw new ToolError('The quotation is too long for this card; shorten it or choose a taller size');
    const block = 150 + lines.length * size * 1.3 + footRoom;
    let y = (height - block) / 2;
    s.text('“', margin - 8, y + 150, 220, accent, 'bold');
    y += 150 + size;
    for (const line of lines) { s.text(line, margin, y, size, fg, 'italic'); y += size * 1.3; }
    if (author || source) {
      y += 20;
      s.rect(margin, y, 64, 5, accent);
      y += 60;
      if (author) { s.text(author, margin, y, s.fit(author, 40, room, 'bold'), fg, 'bold'); y += 44; }
      if (source) s.text(source, margin, y, s.fit(source, 30, room), fg);
    }
    if (handle) s.text(handle, width - margin / 2, height - margin / 2, s.fit(handle, 28, room / 2), fg, 'regular', 'end');
    const svg = toSvg(s, width, height, `Quote card: ${quote.slice(0, 60)}`);
    const graphics = need(platform, 'graphics');
    const surface = blank(graphics, width, height);
    drawCanvas(surface, s);
    const produced = await produce(graphics, surface, 'quote-card', 'png');
    return result(`Quote card ${width}x${height}, quotation set at ${size} px.${broken ? ' A word too long for a line was broken with a hyphen.' : ''}`, [produced], { fontSize: size, lines: lines.length, broken, svg });
  },
};

// ------------------------------------------------------------------ carousel

export const carousel: Engine = {
  id: 'carousel',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'The slides, separated by a blank line or a line of ---. The first line of each slide is its heading; the rest is the body.', required: true },
    size: { type: 'enum', values: ['portrait', 'square'], description: 'portrait is 1080x1350 (4:5), square is 1080x1080.', default: 'portrait', valueLabels: { portrait: labelWith('portrait', CARD_SIZES.portrait!.join(' × ')), square: labelWith('square', CARD_SIZES.square!.join(' × ')) }, hint: 'Slide size in pixels.' },
    format: { type: 'enum', values: ['pdf', 'png'], description: 'pdf is one document (what LinkedIn takes as a carousel); png gives one image per slide (for Instagram).', default: 'pdf' },
    font: { type: 'enum', values: ['helvetica', 'times', 'courier'], description: 'Typeface.', default: 'helvetica' },
    background: { type: 'string', description: 'Slide colour.', default: '#0f172a' },
    color: { type: 'string', description: 'Text colour.', default: '#f8fafc' },
    accent: { type: 'string', description: 'Colour of the heading bar and slide numbers.', default: '#38bdf8' },
    handle: { type: 'string', description: 'Your name or @handle at the foot of every slide; empty for none.', default: '' },
    numbers: { type: 'boolean', description: 'Show "2 / 7" on each slide.', default: true },
  },
  async run(args, platform) {
    const text = String(args.input).replace(/\r\n?/g, '\n');
    const slides = text.split(/\n\s*(?:-{3,}\s*)?\n|\n-{3,}\n/).map((block) => block.split('\n').map((l) => l.trim()).filter((l) => l && !/^-{3,}$/.test(l))).filter((lines) => lines.length);
    if (!slides.length) throw new ToolError('Write at least one slide');
    if (slides.length > 20) throw new ToolError('A carousel can have at most 20 slides');
    const handle = trimmed(args.handle);
    const family = args.font as FontFamily;
    const { doc, fonts } = await start(family, [...slides.flat(), handle]);
    const [width, height] = CARD_SIZES[args.size === 'square' ? 'square' : 'portrait']!;
    const [bg, fg, accent] = [hex(args.background, 'background'), hex(args.color, 'color'), hex(args.accent, 'accent')];
    const margin = 96;
    const room = width - 2 * margin;
    const broken: number[] = [];
    const sheets = slides.map(([heading, ...body], index) => {
      const s = new Sheet(fonts, family);
      s.rect(0, 0, width, height, bg);
      s.rect(margin, margin, 80, 10, accent);
      let headSize = 88;
      let headLines = s.wrap(heading!, headSize, room, 'bold');
      const bodyText = body.join('\n');
      let bodySize = 44;
      let bodyLines = s.wrap(bodyText, bodySize, room);
      const budget = height - 2 * margin - 140;
      const tall = () => headLines.length * headSize * 1.12 + (bodyText ? 40 + bodyLines.length * bodySize * 1.4 : 0) > budget;
      // Smaller type while the slide is too tall, or while a word of the heading or body is wider than a line.
      for (;;) {
        const over = tall();
        const shrinkHead = headSize > 40 && (over || tooWide(s, headLines, headSize, room, 'bold'));
        const shrinkBody = bodySize > 24 && (over || tooWide(s, bodyLines, bodySize, room, 'regular'));
        if (!shrinkHead && !shrinkBody) break;
        if (shrinkHead) { headSize -= 4; headLines = s.wrap(heading!, headSize, room, 'bold'); }
        if (shrinkBody) { bodySize -= 2; bodyLines = s.wrap(bodyText, bodySize, room); }
      }
      if (tooWide(s, headLines, headSize, room, 'bold')) { headLines = wrapBreaking(s, heading!, headSize, room, 'bold'); broken.push(index + 1); }
      if (tooWide(s, bodyLines, bodySize, room, 'regular')) { bodyLines = wrapBreaking(s, bodyText, bodySize, room, 'regular'); if (broken.at(-1) !== index + 1) broken.push(index + 1); }
      if (tall()) throw new ToolError(`Slide ${index + 1} has too much text; split it into two slides`);
      let y = margin + 60 + headSize;
      for (const line of headLines) { s.text(line, margin, y, headSize, fg, 'bold'); y += headSize * 1.12; }
      if (bodyText) {
        y += 40;
        for (const line of bodyLines) { s.text(line, margin, y, bodySize, fg); y += bodySize * 1.4; }
      }
      if (handle) s.text(handle, margin, height - margin / 1.5, 30, fg);
      if (args.numbers) s.text(`${index + 1} / ${slides.length}`, width - margin, height - margin / 1.5, 30, accent, 'bold', 'end');
      return s;
    });
    const svg = toSvg(sheets[0]!, width, height, `Slide 1: ${slides[0]![0]}`);
    const brokenNote = broken.length ? ` A word too long for a line was broken with a hyphen on slide${broken.length === 1 ? '' : 's'} ${broken.join(', ')}.` : '';
    if (args.format === 'png') {
      const graphics = need(platform, 'graphics');
      const produced = [];
      for (const [i, s] of sheets.entries()) {
        const surface = blank(graphics, width, height);
        drawCanvas(surface, s);
        produced.push(await produce(graphics, surface, `slide-${String(i + 1).padStart(2, '0')}`, 'png'));
      }
      return result(`${slides.length} slide${slides.length === 1 ? '' : 's'}, ${width}x${height} each.${brokenNote}`, produced, { slides: slides.length, broken, svg });
    }
    for (const s of sheets) drawPdf(doc.addPage([width, height]), s, s.ops);
    doc.setTitle(slides[0]![0]!);
    const file = pdfFile('carousel.pdf', await savePdf(doc));
    return { text: `carousel.pdf: ${slides.length} slide${slides.length === 1 ? '' : 's'} of ${width}x${height}. Upload it to LinkedIn as a document post.${brokenNote}`, data: { file: file.name, pages: slides.length, broken, svg }, files: [file] };
  },
};

// ------------------------------------------------------------------ profile grid preview

export const profileGrid: Engine = {
  id: 'profile-grid',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, required: true, accept: IMAGE_ACCEPT, description: 'Your planned posts, newest first (up to 30); the first appears top left.' },
    shape: { type: 'enum', values: ['3:4', '1:1', '4:5'], description: 'How the profile crops each post: 3:4 is Instagram\'s current grid, 1:1 the older square grid.', default: '3:4' },
    columns: { type: 'number', description: 'Posts per row (2-5).', default: 3 },
    gap: { type: 'number', description: 'Gap between posts in pixels (0-20).', default: 3 },
  },
  async run(args, platform) {
    const graphics = need(platform, 'graphics');
    const files = args.inputs as FileData[];
    if (files.length > 30) throw new ToolError('Give at most 30 images');
    const columns = inRange('columns', args.columns, 2, 5, true);
    const gap = inRange('gap', args.gap, 0, 20, true);
    const [rw, rh] = String(args.shape).split(':').map(Number) as [number, number];
    const cell = 360;
    const cellHeight = Math.round((cell * rh) / rw);
    const rows = Math.ceil(files.length / columns);
    const width = columns * cell + (columns - 1) * gap;
    const height = rows * cellHeight + (rows - 1) * gap;
    checkSize(width, height);
    const out = blank(graphics, width, height, '#ffffff');
    for (const [i, file] of files.entries()) {
      const image = await load(graphics, file);
      drawFit(out.context, image, { x: (i % columns) * (cell + gap), y: Math.floor(i / columns) * (cellHeight + gap), width: cell, height: cellHeight }, 'cover', 'center');
    }
    const produced = await produce(graphics, out, 'grid-preview', 'png');
    return result(`${files.length} post${files.length === 1 ? '' : 's'} in ${rows} row${rows === 1 ? '' : 's'} of ${columns}, each cropped to ${args.shape} from the centre, as the profile shows them.`, [produced], { posts: files.length, rows, columns });
  },
};

// ------------------------------------------------------------------ safe zones

/** Margins at 1080 x 1920 kept clear of the app's buttons and captions: top, right, bottom, left. */
export const SAFE_ZONES: Record<string, { label: string; margins: [number, number, number, number] }> = {
  'instagram-reels': { label: 'Instagram and Facebook Reels', margins: [270, 65, 670, 65] },
  tiktok: { label: 'TikTok', margins: [150, 140, 480, 60] },
  'youtube-shorts': { label: 'YouTube Shorts', margins: [150, 190, 420, 50] },
};

export const safeZone: Engine = {
  id: 'safe-zone',
  outputsFiles: true,
  params: {
    platform: { type: 'enum', values: Object.keys(SAFE_ZONES), description: 'Which app.', default: 'instagram-reels', valueLabels: Object.fromEntries(Object.entries(SAFE_ZONES).map(([key, { label }]) => [key, label])) },
    width: { type: 'number', description: 'Video width in pixels; margins scale with it.', default: 1080 },
    height: { type: 'number', description: 'Video height in pixels.', default: 1920 },
    box: { type: 'string', description: 'Optional: a text or logo position to check, as x,y,width,height in pixels of the video.', default: '' },
  },
  run(args) {
    const zone = SAFE_ZONES[args.platform]!;
    const width = inRange('width', args.width, 100, 4320, true);
    const height = inRange('height', args.height, 100, 7680, true);
    const k = width / 1080;
    const [top, right, bottom, left] = zone.margins.map((m, i) => Math.round(i % 2 === 0 ? m * (height / 1920) : m * k));
    const safe = { x: left!, y: top!, width: width - left! - right!, height: height - top! - bottom! };
    let check = '';
    let inside: boolean | null = null;
    let boxRect = '';
    if (String(args.box).trim()) {
      const parts = String(args.box).split(/[\s,]+/).filter(Boolean).map((t) => parseDecimal(t) ?? NaN);
      if (parts.length !== 4 || parts.some((p) => !Number.isFinite(p)) || parts[2]! <= 0 || parts[3]! <= 0) throw new ToolError('box must be four numbers: x,y,width,height');
      const [bx, by, bw, bh] = parts as [number, number, number, number];
      const over: string[] = [];
      if (by < safe.y) over.push(`top by ${safe.y - by} px`);
      if (by + bh > safe.y + safe.height) over.push(`bottom by ${by + bh - safe.y - safe.height} px`);
      if (bx < safe.x) over.push(`left by ${safe.x - bx} px`);
      if (bx + bw > safe.x + safe.width) over.push(`right by ${bx + bw - safe.x - safe.width} px`);
      inside = over.length === 0;
      check = inside ? 'Your box is inside the safe area; the overlay draws it in blue.' : `Your box is under the app's buttons or captions: it crosses the ${over.join(', ')}. The overlay draws it in red.`;
      // The checked box on the overlay: blue when inside the safe area, red when it crosses a covered band.
      boxRect = `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="none" stroke="${inside ? '#2563eb' : '#dc2626'}" stroke-width="${Math.max(3, Math.round(6 * k))}"/>`;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><title>${escapeXml(zone.label)} safe zone</title>`
      + `<path d="M0 0H${width}V${height}H0Z M${safe.x} ${safe.y}V${safe.y + safe.height}H${safe.x + safe.width}V${safe.y}Z" fill="#ef4444" fill-opacity="0.35" fill-rule="evenodd"/>`
      + `<rect x="${safe.x}" y="${safe.y}" width="${safe.width}" height="${safe.height}" fill="none" stroke="#16a34a" stroke-width="${Math.max(2, Math.round(4 * k))}" stroke-dasharray="${Math.round(24 * k)} ${Math.round(12 * k)}"/>${boxRect}</svg>`;
    const text = [
      `${zone.label} at ${width}x${height}: keep text and logos inside x ${safe.x}-${safe.x + safe.width}, y ${safe.y}-${safe.y + safe.height}.`,
      `Clear margins: top ${top} px, right ${right} px, bottom ${bottom} px, left ${left} px.`,
      ...(check ? [check] : []),
      'These are typical clearances for the app\'s buttons, captions and profile line; layouts change, so check a draft in the app. The overlay (red = covered) can sit on a top layer in your editor.',
    ].join('\n');
    return {
      text,
      data: { platform: args.platform, safe, margins: { top, right, bottom, left }, inside, svg },
      files: [{ name: `safe-zone-${args.platform}.svg`, type: 'image/svg+xml', bytes: new TextEncoder().encode(svg) }],
    };
  },
};
