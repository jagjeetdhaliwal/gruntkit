import { rgb } from 'pdf-lib';
import type { PDFFont } from 'pdf-lib';
import { ToolError, type Engine, type FileData, type Param } from '../../registry.ts';
import { Flow, type Run } from './flow.ts';
import { PAPER, PAPER_NAMES, assertWinAnsi, checkNumber, drawOriented, embedFamily, embedImage, imageDensity, imageOrientation, newPdf, pdfResult, plural, round2, stem, swapsSides } from './util.ts';
import type { FontSet } from './util.ts';
import { pushAll } from '../extremes.ts';

// Building PDFs from images, plain text and a stated subset of Markdown.

export const imagesToPdf: Engine = {
  id: 'images-to-pdf',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, description: 'One or more images, one per page, in order. JPEG and PNG are embedded as they are; other formats are converted to PNG first. A JPEG is placed upright by its EXIF orientation, as phones expect.', required: true, accept: ['image/*'] },
    pageSize: { type: 'enum', values: ['fit', ...PAPER_NAMES], description: '"fit" makes each page the size of its image; a paper size scales the image to fit inside the margins, centred.', default: 'fit' },
    orientation: { type: 'enum', values: ['auto', 'portrait', 'landscape'], description: 'For paper sizes: "auto" turns the page to match each image.', default: 'auto' },
    margin: { type: 'number', description: 'Blank border around the image, in points (1/72 inch).', default: 0 },
    dpi: { type: 'number', description: 'For "fit": pixels per inch, so an image W pixels wide becomes W x 72 / dpi points (72 gives one point per pixel). 0, the default, uses the resolution the image records when it is 150 or more, as scanners write it, and otherwise 300: a 12-megapixel phone photo makes a page of about 13 x 10 inches rather than 56 x 42 at 72.', default: 0 },
  },
  async run({ inputs, pageSize, orientation, margin, dpi }, platform) {
    const files = inputs as FileData[];
    checkNumber(margin, 'margin', 0, 1000);
    if (dpi !== 0) checkNumber(dpi, 'dpi', 1, 4800);
    const doc = await newPdf();
    const rows: { image: string; widthPx: number; heightPx: number; pageWidth: number; pageHeight: number; dpi?: number }[] = [];
    const lines: string[] = [];
    for (const file of files) {
      const image = await embedImage(doc, file, platform);
      // A phone stores a portrait photo sideways with an EXIF orientation; the page shows it upright.
      const orientationTag = imageOrientation(file);
      const [imageWidth, imageHeight] = swapsSides(orientationTag) ? [image.height, image.width] : [image.width, image.height];
      let pageWidth: number;
      let pageHeight: number;
      let width: number;
      let height: number;
      let used: [number, number] | undefined;
      let own = false;
      if (pageSize === 'fit') {
        // A print resolution the image records (a scan) is kept; a screen or camera default of 72 or 96 is not.
        const density = imageDensity(file.bytes);
        const recorded = density && density.every((d) => d >= 150 && d <= 4800) ? (swapsSides(orientationTag) ? [density[1], density[0]] as [number, number] : density) : undefined;
        own = !dpi && recorded !== undefined;
        used = dpi ? [dpi, dpi] : recorded ?? [300, 300];
        width = (imageWidth * 72) / used[0];
        height = (imageHeight * 72) / used[1];
        pageWidth = width + 2 * margin;
        pageHeight = height + 2 * margin;
        if (pageWidth > 14400 || pageHeight > 14400) throw new ToolError(`${file.name} would need a page larger than 14,400 points (200 inches); raise "dpi" or choose a paper size`);
      } else {
        const [short, long] = PAPER[pageSize]!;
        const landscape = orientation === 'auto' ? imageWidth > imageHeight : orientation === 'landscape';
        [pageWidth, pageHeight] = landscape ? [long, short] : [short, long];
        const roomWidth = pageWidth - 2 * margin;
        const roomHeight = pageHeight - 2 * margin;
        if (roomWidth <= 0 || roomHeight <= 0) throw new ToolError('"margin" leaves no room on the page; make it smaller');
        const scale = Math.min(roomWidth / imageWidth, roomHeight / imageHeight);
        width = imageWidth * scale;
        height = imageHeight * scale;
      }
      const page = doc.addPage([pageWidth, pageHeight]);
      drawOriented(page, image, orientationTag, { x: (pageWidth - width) / 2, y: (pageHeight - height) / 2, width, height });
      const resolution = used && Math.round(used[0]) === Math.round(used[1]) ? round2(used[0]) : undefined;
      rows.push({ image: file.name, widthPx: imageWidth, heightPx: imageHeight, pageWidth: round2(pageWidth), pageHeight: round2(pageHeight), ...(resolution ? { dpi: resolution } : {}) });
      const inches = `${round2(pageWidth / 72)} x ${round2(pageHeight / 72)} in, ${Math.round(pageWidth / 72 * 25.4)} x ${Math.round(pageHeight / 72 * 25.4)} mm`;
      const at = used ? ` at ${resolution ?? `${round2(used[0])} x ${round2(used[1])}`} DPI${own ? ' (its own)' : ''}` : '';
      lines.push(`  ${file.name}: ${imageWidth} x ${imageHeight} px${at} on a ${round2(pageWidth)} x ${round2(pageHeight)} pt page (${inches})`);
    }
    return pdfResult(doc, `${stem(files[0]!.name)}.pdf`, { images: rows }, lines.join('\n'));
  },
};

// ---------------------------------------------------------------------------
// Text and Markdown

const pageParams: Record<string, Param> = {
  pageSize: { type: 'enum', values: PAPER_NAMES, description: 'Paper size.', default: 'a4' },
  orientation: { type: 'enum', values: ['portrait', 'landscape'], description: 'Page orientation.', default: 'portrait' },
  margin: { type: 'number', description: 'Page margin in points (1/72 inch).', default: 54 },
  fontSize: { type: 'number', description: 'Body font size in points.', default: 11 },
  lineHeight: { type: 'number', description: 'Line height as a multiple of the font size.', default: 1.3 },
  title: { type: 'string', description: 'Document title stored in the PDF metadata.', default: '' },
  name: { type: 'string', description: 'Output file name without the extension.', default: 'document' },
};

const BODY_FONTS = ['helvetica', 'times', 'courier'] as const;

function setup(args: Record<string, any>) {
  checkNumber(args.fontSize, 'fontSize', 4, 144);
  checkNumber(args.lineHeight, 'lineHeight', 0.8, 5);
  checkNumber(args.margin, 'margin', 0, 400);
  const [short, long] = PAPER[args.pageSize as string]!;
  const size: [number, number] = args.orientation === 'landscape' ? [long, short] : [short, long];
  if (size[0] - 2 * args.margin < 72 || size[1] - 2 * args.margin < 72) throw new ToolError('"margin" leaves less than one inch of page; make it smaller');
  const name = String(args.name).replace(/^.*[\\/]/, '').replace(/\.pdf$/i, '').replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim() || 'document';
  return { size, name };
}

/** Normalise line ends and tabs so that only drawable characters and newlines remain to be checked. */
const clean = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/ /g, ' ');

export const textToPdf: Engine = {
  id: 'text-to-pdf',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'The text. Line breaks and spaces are kept; long lines wrap at the margin; a form feed character starts a new page.', required: true },
    font: { type: 'enum', values: BODY_FONTS, description: 'Built-in font family; "courier" is monospaced.', default: 'helvetica' },
    ...pageParams,
  },
  async run(args) {
    const { size, name } = setup(args);
    const doc = await newPdf();
    const font = embedFamily(doc, args.font).regular;
    const text = clean(args.input);
    assertWinAnsi(font, text.replace(/\f/g, ''), 'input');
    if (args.title) { assertWinAnsi(font, args.title, 'title'); doc.setTitle(args.title); }
    const flow = new Flow(doc, size, args.margin);
    const box = args.fontSize * args.lineHeight;
    text.split('\f').forEach((sheet, index) => {
      if (index > 0) flow.newPage();
      for (const line of sheet.split('\n')) {
        if (line.trim() === '') {
          // A blank line still takes its place, also at the top of a page.
          flow.need(box);
          flow.y -= box;
        } else {
          flow.block([{ text: line, font, size: args.fontSize }], { leading: args.lineHeight, preserve: true });
        }
      }
    });
    return pdfResult(doc, `${name}.pdf`, { lines: text.split('\n').length });
  },
};

interface Fonts { body: FontSet; code: FontSet }
interface InlineStyle { bold: boolean; italic: boolean; code: boolean }

const pick = (fonts: Fonts, style: InlineStyle): PDFFont => {
  const set = style.code ? fonts.code : fonts.body;
  return style.bold ? (style.italic ? set.boldItalic : set.bold) : style.italic ? set.italic : set.regular;
};

const PUNCTUATION = /[!-/:-@[-`{-~]/;
const isWordChar = (ch: string | undefined): boolean => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

/**
 * Find where an emphasis span opened with `delimiter` (1 to 3 of the same character) closes, scanning from
 * `from`. Runs of the delimiter character are read whole: a run of another length belongs to a different
 * span and is skipped, except that a longer run closes this span with its last characters. The closer
 * must follow a non-space, and an underscore closer must not be followed by a letter or digit.
 */
function findCloser(text: string, delimiter: string, from: number): number {
  const ch = delimiter[0]!;
  const want = delimiter.length;
  for (let i = from; i < text.length; i++) {
    if (text[i] === '\\') { i++; continue; }
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end !== -1) { i = end; continue; }
    }
    if (text[i] !== ch) continue;
    let length = 1;
    while (text[i + length] === ch) length++;
    const start = i;
    i += length - 1;
    if (start === from || text[start - 1] === ' ') continue;
    if (ch === '_' && isWordChar(text[start + length])) continue;
    if (length === want) return start;
    if (want === 1 && length === 2) continue; // A bold delimiter inside an italic span.
    if (length > want) return want < 3 ? start + length - want : start;
  }
  return -1;
}

/** Inline Markdown: escapes, code spans, bold, italic, links and images. */
export function parseInline(text: string, fonts: Fonts, size: number, style: InlineStyle = { bold: false, italic: false, code: false }): Run[] {
  const runs: Run[] = [];
  let plain = '';
  const flush = () => {
    if (plain !== '') runs.push({ text: plain, font: pick(fonts, style), size });
    plain = '';
  };
  for (let i = 0; i < text.length;) {
    const ch = text[i]!;
    if (ch === '\\' && i + 1 < text.length && PUNCTUATION.test(text[i + 1]!)) { plain += text[i + 1]; i += 2; continue; }
    if (ch === '`') {
      const ticks = /^`+/.exec(text.slice(i))![0];
      const end = text.indexOf(ticks, i + ticks.length);
      if (end !== -1 && text[end + ticks.length] !== '`') {
        flush();
        runs.push({ text: text.slice(i + ticks.length, end).replace(/^ (.*) $/, '$1'), font: pick(fonts, { ...style, code: true }), size: size * 0.92 });
        i = end + ticks.length;
        continue;
      }
      plain += ticks;
      i += ticks.length;
      continue;
    }
    if (ch === '!' && text[i + 1] === '[') {
      const match = /^!\[([^\]]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/.exec(text.slice(i));
      if (match) { plain += `[image: ${match[1] || match[2]}]`; i += match[0].length; continue; }
    }
    if (ch === '[') {
      const match = /^\[([^\]]+)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/.exec(text.slice(i));
      if (match) {
        flush();
        pushAll(runs, parseInline(match[1]!, fonts, size, style));
        if (match[2] && match[2] !== match[1]) plain += ` (${match[2]})`;
        i += match[0].length;
        continue;
      }
    }
    if (ch === '<') {
      const match = /^<((?:https?:\/\/|mailto:)[^>\s]+)>/.exec(text.slice(i));
      if (match) { plain += match[1]; i += match[0].length; continue; }
    }
    if (ch === '*' || ch === '_') {
      const run = /^(\*+|_+)/.exec(text.slice(i))![0];
      const opens = text[i + run.length] !== undefined && text[i + run.length] !== ' ' && !(ch === '_' && isWordChar(text[i - 1]));
      const length = Math.min(run.length, 3);
      const delimiter = ch.repeat(length);
      const close = opens ? findCloser(text, delimiter, i + length) : -1;
      if (close !== -1) {
        flush();
        const inner = text.slice(i + length, close);
        pushAll(runs, parseInline(inner, fonts, size, { ...style, bold: style.bold || length >= 2, italic: style.italic || length === 1 || length === 3 }));
        i = close + length;
        continue;
      }
      // No closer for this many characters: try one fewer before giving up and printing them.
      if (opens && length > 1) {
        const shorter = ch.repeat(length - 1);
        const shortClose = findCloser(text, shorter, i + length);
        if (shortClose !== -1) {
          plain += ch;
          i += 1;
          continue;
        }
      }
      plain += run;
      i += run.length;
      continue;
    }
    plain += ch;
    i++;
  }
  flush();
  return runs;
}

const HEADING_SCALE = [2, 1.6, 1.3, 1.15, 1, 0.9];

/** The cells of a table row: split at pipes that are not escaped, without the optional outer pipes. */
const tableCells = (line: string): string[] => {
  const inner = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return inner.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
};

/** A table's delimiter row ("| --- | :-: |"): the alignment of each column, or undefined when the line is not one. */
const tableAlignment = (line: string): ('left' | 'center' | 'right')[] | undefined => {
  if (!line.includes('-') || !/^ {0,3}\|?[\s:|-]+$/.test(line)) return undefined;
  const cells = tableCells(line);
  if (!cells.every((cell) => /^:?-+:?$/.test(cell))) return undefined;
  if (cells.length < 2 && !line.includes('|')) return undefined;
  return cells.map((cell) => (cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : 'left'));
};

export const markdownToPdf: Engine = {
  id: 'markdown-to-pdf',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'Markdown source.', required: true },
    font: { type: 'enum', values: ['helvetica', 'times'], description: 'Built-in font family for body text; code uses Courier.', default: 'helvetica' },
    ...pageParams,
  },
  async run(args) {
    const { size, name } = setup(args);
    const doc = await newPdf();
    const fonts: Fonts = { body: embedFamily(doc, args.font), code: embedFamily(doc, 'courier') };
    const source = clean(args.input);
    assertWinAnsi(fonts.body.regular, source, 'input');
    if (args.title) { assertWinAnsi(fonts.body.regular, args.title, 'title'); doc.setTitle(args.title); }
    const flow = new Flow(doc, size, args.margin);
    const base: number = args.fontSize;
    const leading: number = args.lineHeight;
    const paragraphGap = base * 0.6;
    const lines = source.split('\n');
    const counts = { headings: 0, paragraphs: 0, listItems: 0, codeBlocks: 0, quotes: 0, rules: 0, tables: 0 };

    const isRule = (line: string) => /^ {0,3}([-*_])( *\1){2,} *$/.test(line);
    const heading = (line: string) => /^ {0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/.exec(line);
    const fence = (line: string) => /^ {0,3}(`{3,}|~{3,})/.exec(line);
    const item = (line: string) => /^( *)([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(line);
    const quote = (line: string) => /^ {0,3}> ?(.*)$/.exec(line);
    const startsBlock = (line: string) => line.trim() === '' || isRule(line) || !!heading(line) || !!fence(line) || !!item(line) || !!quote(line);
    // An underline of = or - turns the paragraph above it into a heading (a "setext" heading).
    const setext = (line: string) => /^ {0,3}(=+|-+) *$/.exec(line);
    const startsTable = (at: number) => lines[at]!.includes('|') && at + 1 < lines.length && tableAlignment(lines[at + 1]!)?.length === tableCells(lines[at]!).length;

    const drawHeading = (text: string, level: number) => {
      const headSize = base * HEADING_SCALE[level - 1]!;
      flow.gap(headSize * 0.8);
      // Keep a heading with at least the first line of what follows.
      flow.need(headSize * 1.25 + base * leading);
      flow.block(parseInline(text, fonts, headSize, { bold: true, italic: false, code: false }), { leading: 1.25 });
      flow.gap(headSize * 0.35);
      counts.headings++;
    };

    /** Draw a paragraph whose source lines may end in a hard break (two spaces or a backslash). */
    const paragraph = (sourceLines: string[], options: { indent?: number; bar?: number; marker?: Run & { offset: number } } = {}) => {
      const parts: string[] = [''];
      for (const [index, raw] of sourceLines.entries()) {
        const hard = /( {2,}|\\)$/.test(raw) && index < sourceLines.length - 1;
        const text = raw.replace(/( {2,}|\\)$/, '').trim();
        parts[parts.length - 1] = `${parts[parts.length - 1]} ${text}`.trim();
        if (hard) parts.push('');
      }
      parts.forEach((part, index) => {
        flow.block(parseInline(part, fonts, base), { leading, indent: options.indent, bar: options.bar, marker: index === 0 ? options.marker : undefined });
      });
    };

    for (let i = 0; i < lines.length;) {
      const line = lines[i]!;
      if (line.trim() === '') { i++; continue; }

      const fenced = fence(line);
      if (fenced) {
        const marker = fenced[1]!;
        const body: string[] = [];
        i++;
        while (i < lines.length && !new RegExp(`^ {0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}\\s*$`).test(lines[i]!)) body.push(lines[i++]!);
        i++; // The closing fence, or the end of the input.
        flow.gap(paragraphGap);
        for (const codeLine of body) {
          flow.block([{ text: codeLine === '' ? ' ' : codeLine, font: fonts.code.regular, size: base * 0.9 }], { leading, preserve: true, indent: 6, background: rgb(0.95, 0.95, 0.95) });
        }
        flow.gap(paragraphGap);
        counts.codeBlocks++;
        continue;
      }

      if (isRule(line)) {
        flow.gap(paragraphGap);
        flow.rule();
        flow.gap(paragraphGap);
        counts.rules++;
        i++;
        continue;
      }

      const head = heading(line);
      if (head) {
        drawHeading(head[2] ?? '', head[1]!.length);
        i++;
        continue;
      }

      if (startsTable(i)) {
        const align = tableAlignment(lines[i + 1]!)!;
        const rows = [tableCells(line)];
        i += 2;
        while (i < lines.length && lines[i]!.trim() !== '' && lines[i]!.includes('|') && !fence(lines[i]!) && !quote(lines[i]!)) rows.push(tableCells(lines[i++]!));
        // Every row has the header's number of cells: missing ones are empty, extra ones are dropped.
        const cells = rows.map((row, r) => align.map((_, c) => parseInline(row[c] ?? '', fonts, base, { bold: r === 0, italic: false, code: false })));
        flow.gap(paragraphGap);
        flow.table(cells, align, { text: '', font: fonts.body.regular, size: base }, leading);
        flow.gap(paragraphGap);
        counts.tables++;
        continue;
      }

      const listItem = item(line);
      if (listItem) {
        flow.gap(paragraphGap);
        while (i < lines.length) {
          const current = item(lines[i]!);
          if (!current) break;
          const level = Math.min(Math.floor(current[1]!.length / 2), 5);
          const ordered = /\d/.test(current[2]!);
          const body = [current[3]!];
          i++;
          // Indented or plain follow-on lines belong to the same item.
          while (i < lines.length && !startsBlock(lines[i]!)) body.push(lines[i++]!);
          const indent = 18 * (level + 1);
          const label = ordered ? current[2]!.replace(')', '.') : '•';
          const labelWidth = fonts.body.regular.widthOfTextAtSize(label, base);
          paragraph(body, { indent, marker: { text: label, font: fonts.body.regular, size: base, offset: Math.max(indent - labelWidth - 5, 0) } });
          counts.listItems++;
          // One blank line between items keeps the list going.
          if (i + 1 < lines.length && lines[i]!.trim() === '' && item(lines[i + 1]!)) i++;
        }
        flow.gap(paragraphGap);
        continue;
      }

      if (quote(line)) {
        const body: string[] = [];
        while (i < lines.length && quote(lines[i]!)) body.push(quote(lines[i++]!)![1]!);
        flow.gap(paragraphGap);
        let group: string[] = [];
        const emit = () => {
          if (group.length) paragraph(group, { indent: 14, bar: 4 });
          group = [];
        };
        for (const quoted of body) {
          if (quoted.trim() === '') { emit(); continue; }
          group.push(quoted);
        }
        emit();
        flow.gap(paragraphGap);
        counts.quotes++;
        continue;
      }

      const body = [line];
      i++;
      while (i < lines.length && !setext(lines[i]!) && !startsBlock(lines[i]!) && !startsTable(i)) body.push(lines[i++]!);
      const underline = i < lines.length ? setext(lines[i]!) : null;
      if (underline) {
        drawHeading(body.map((part) => part.trim()).join(' '), underline[1]![0] === '=' ? 1 : 2);
        i++;
        continue;
      }
      flow.gap(paragraphGap);
      paragraph(body);
      flow.gap(paragraphGap);
      counts.paragraphs++;
    }
    return pdfResult(doc, `${name}.pdf`, counts,
      `${plural(counts.headings, 'heading')}, ${plural(counts.paragraphs, 'paragraph')}, ${plural(counts.listItems, 'list item')}, ${plural(counts.codeBlocks, 'code block')}${counts.tables ? `, ${plural(counts.tables, 'table')}` : ''}`);
  },
};
