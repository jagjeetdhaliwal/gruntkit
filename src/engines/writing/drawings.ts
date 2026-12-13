// Pictures made from text, as SVG: a word cloud, and text on a page in a
// handwriting-style font.
import { ToolError, type Engine } from '../../registry.ts';
import { readColor } from '../design/colorkit.ts';
import { escapeXml, randomSource, toHex } from '../design/util.ts';
import { STOP_WORDS, wordsOf } from './words.ts';

const whole = (value: number, name: string, min: number, max: number): number => {
  if (!Number.isInteger(value) || value < min || value > max) throw new ToolError(`"${name}" must be a whole number from ${min} to ${max}`);
  return value;
};

/** A rough advance width in ems for a character in a bold sans-serif font. */
function charWidth(char: string): number {
  if (/[iljt.,:;'!|]/.test(char)) return 0.33;
  if (/[frI]/.test(char)) return 0.42;
  if (/[mwMW]/.test(char)) return 0.92;
  if (/[A-Z]/.test(char)) return 0.72;
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(char)) return 1;
  return 0.6;
}
const textWidth = (text: string, size: number) => [...text].reduce((sum, c) => sum + charWidth(c), 0) * size;

/** A small stable hash, so colours and turns depend only on the word and the seed. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) h = Math.imul(h ^ byte, 0x01000193) >>> 0;
  return h;
}

const PALETTES: Record<string, string[]> = {
  bold: ['#1f4e9c', '#d1495b', '#00798c', '#edae49', '#30638e', '#6a4c93'],
  ocean: ['#03396c', '#005b96', '#6497b1', '#011f4b', '#0e7c7b'],
  forest: ['#2d6a4f', '#40916c', '#1b4332', '#52b788', '#7f5539'],
  sunset: ['#e63946', '#f3722c', '#f8961e', '#9d0208', '#6a040f'],
  mono: ['#111111', '#444444', '#777777'],
};

export const wordCloud: Engine = {
  id: 'word-cloud',
  params: {
    input: { type: 'text', description: 'The text to draw a cloud from; more frequent words are drawn bigger. A list of "word count" lines (such as "apple 12") also works.', required: true },
    maxWords: { type: 'number', description: 'The most words to draw, 1 to 300.', default: 60 },
    skipCommonWords: { type: 'boolean', description: 'Leave out common English words such as "the" and "and".', default: true },
    width: { type: 'number', description: 'Picture width in pixels, 100 to 4000.', default: 800 },
    height: { type: 'number', description: 'Picture height in pixels, 100 to 4000.', default: 500 },
    palette: { type: 'enum', values: [...Object.keys(PALETTES), 'custom'], description: 'Word colours.', default: 'bold' },
    colors: { type: 'string', description: 'With palette custom: colours separated by commas, such as #222, crimson, #08f.', default: '' },
    background: { type: 'string', description: 'Background colour, or "none" for transparent.', default: '#ffffff' },
    rotate: { type: 'enum', values: ['none', 'some', 'half'], description: 'Turn no words, about one in five, or about half of them on their side.', default: 'some' },
    font: { type: 'string', description: 'CSS font family for the words.', default: 'Arial, Helvetica, sans-serif' },
    seed: { type: 'string', description: 'Any text; changing it reshuffles colours and which words turn. The same seed always gives the same picture.', default: '' },
  },
  run({ input, maxWords, skipCommonWords, width, height, palette, colors, background, rotate, font, seed }) {
    whole(maxWords, 'maxWords', 1, 300);
    whole(width, 'width', 100, 4000);
    whole(height, 'height', 100, 4000);
    const colours = palette === 'custom'
      ? String(colors).split(',').map((c) => c.trim()).filter(Boolean).map((c) => toHex(readColor(c, 'colors')))
      : PALETTES[palette]!;
    if (colours.length === 0) throw new ToolError('Give at least one colour in "colors"');
    const bg = String(background).trim().toLowerCase() === 'none' ? '' : toHex(readColor(background, 'background'));

    // Count words, or read "word count" lines when every line looks like one.
    const counts = new Map<string, number>();
    const lines = String(input).split(/\r\n|\r|\n/).filter((line) => line.trim() !== '');
    if (lines.length > 0 && lines.every((line) => /^\s*\S.*?[\s,:\t]+\d+(\.\d+)?\s*$/.test(line))) {
      for (const line of lines) {
        const m = /^\s*(.*?)[\s,:\t]+(\d+(?:\.\d+)?)\s*$/.exec(line)!;
        counts.set(m[1]!, (counts.get(m[1]!) ?? 0) + Number(m[2]));
      }
    } else {
      for (const word of wordsOf(input)) {
        const key = word.toLowerCase().replace(/’/g, "'");
        if (/^\d+$/.test(key) || (skipCommonWords && STOP_WORDS.has(key))) continue;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    const ranked = [...counts].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, maxWords);
    if (ranked.length === 0) throw new ToolError('There are no words to draw');

    const most = ranked[0]![1];
    const least = ranked.at(-1)![1];
    const maxSize = Math.min(height / 5, width / Math.max(4, textWidth(ranked[0]![0], 1) * 1.2));
    const minSize = Math.max(9, maxSize / 7);
    const rawSize = (n: number) => (most === least ? (maxSize + minSize) / 2 : minSize + (maxSize - minSize) * Math.sqrt((n - least) / (most - least)));
    // Scale everything down when the words' boxes would cover more than about half the picture.
    const area = ranked.reduce((sum, [word, n]) => sum + (textWidth(word, rawSize(n)) + 4) * (rawSize(n) * 1.05 + 4), 0);
    const fit = Math.min(1, Math.sqrt((0.5 * width * height) / area));
    const sizeOf = (n: number) => Math.max(8, rawSize(n) * fit);

    type Box = { x0: number; y0: number; x1: number; y1: number };
    const placed: Box[] = [];
    const words: { word: string; count: number; size: number; x: number; y: number; rotated: boolean; color: string }[] = [];
    const skipped: string[] = [];
    const turnShare = rotate === 'none' ? 0 : rotate === 'some' ? 0.2 : 0.5;
    const pad = 2;
    for (const [word, count] of ranked) {
      const h = hash(`${seed}\u0000${word}`);
      const rotated = (h % 1000) / 1000 < turnShare && words.length > 0;
      let size = sizeOf(count);
      let done = false;
      for (let attempt = 0; attempt < 6 && !done; attempt++, size = Math.max(8, size * 0.8)) {
        const w = textWidth(word, size) + pad * 2;
        const hgt = size * 1.05 + pad * 2;
        const [bw, bh] = rotated ? [hgt, w] : [w, hgt];
        if (bw > width || bh > height) continue;
        // Walk out along a spiral from the centre until the box fits.
        // An Archimedean spiral with rings 4 px apart, stepping about 4 px along the curve.
        const start = (h >>> 10) % 360 * (Math.PI / 180);
        const a = 4 / (2 * Math.PI);
        let turn = 0;
        let hit: Box | undefined;
        const overlaps = (box: Box, p: Box) => box.x0 < p.x1 && box.x1 > p.x0 && box.y0 < p.y1 && box.y1 > p.y0;
        for (let step = 0; step < 80_000; step++) {
          const radius = a * turn;
          const angle = start + turn;
          turn += Math.min(0.5, 4 / (radius + 1));
          const cx = width / 2 + radius * Math.cos(angle) * (width / height);
          const cy = height / 2 + radius * Math.sin(angle);
          const box = { x0: cx - bw / 2, y0: cy - bh / 2, x1: cx + bw / 2, y1: cy + bh / 2 };
          if (box.x0 < 0 || box.y0 < 0 || box.x1 > width || box.y1 > height) {
            if (radius > Math.max(width, height)) break;
            continue;
          }
          // The box that blocked the last spot usually blocks the next one too.
          if (hit && overlaps(box, hit)) continue;
          hit = placed.find((p) => overlaps(box, p));
          if (hit) continue;
          placed.push(box);
          words.push({ word, count, size: Math.round(size * 10) / 10, x: Math.round(cx * 10) / 10, y: Math.round(cy * 10) / 10, rotated, color: colours[(h >>> 3) % colours.length]! });
          done = true;
          break;
        }
      }
      if (!done) skipped.push(word);
    }
    const text = words.map((w) => {
      // Shift the baseline so the letters sit in the middle of their box.
      const transform = w.rotated ? ` transform="rotate(-90 ${w.x} ${w.y})"` : '';
      return `<text x="${w.x}" y="${Math.round((w.y + w.size * 0.35) * 10) / 10}" font-size="${w.size}" fill="${w.color}"${transform}>${escapeXml(w.word)}</text>`;
    });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${escapeXml(font)}" font-weight="700" text-anchor="middle">`
      + `<title>Word cloud</title>${bg ? `<rect width="100%" height="100%" fill="${bg}"/>` : ''}${text.join('')}</svg>`;
    return { text: svg, data: { svg, drawn: words.length, skipped, words: words.map(({ word, count, size, rotated }) => ({ word, count, size, rotated })) } };
  },
};

// ----- text to handwriting -----

const HANDS: Record<string, string> = {
  neat: "'Bradley Hand', 'Segoe Print', 'Comic Neue', 'Comic Sans MS', cursive",
  cursive: "'Snell Roundhand', 'Segoe Script', 'Brush Script MT', 'Apple Chancery', cursive",
  marker: "'Marker Felt', 'Chalkboard SE', 'Comic Sans MS', 'Ink Free', cursive",
};

const PAGE_SIZES: Record<string, [number, number]> = { a4: [794, 1123], letter: [816, 1056], a5: [559, 794] };

export const textToHandwriting: Engine = {
  id: 'text-to-handwriting',
  params: {
    input: { type: 'text', description: 'The text to write out.', required: true },
    hand: { type: 'enum', values: Object.keys(HANDS), description: 'The style of handwriting font to ask for. The picture uses a handwriting font installed on the device that shows it, so it looks a little different on each system.', default: 'neat' },
    ink: { type: 'string', description: 'Ink colour.', default: '#1d3c8f' },
    paper: { type: 'enum', values: ['ruled', 'plain', 'grid'], description: 'The paper: ruled lines with a margin, plain, or squared.', default: 'ruled' },
    page: { type: 'enum', values: Object.keys(PAGE_SIZES), description: 'Page size.', default: 'a4' },
    fontSize: { type: 'number', description: 'Letter size in pixels, 12 to 60.', default: 24 },
    wobble: { type: 'number', description: 'How uneven the writing is, from 0 (perfectly level) to 10.', default: 4 },
    seed: { type: 'string', description: 'Any text; the same seed gives the same wobble every time. Empty gives a different one each time.', default: '' },
  },
  run({ input, hand, ink, paper, page, fontSize, wobble, seed }) {
    whole(fontSize, 'fontSize', 12, 60);
    if (!(wobble >= 0 && wobble <= 10)) throw new ToolError('"wobble" must be from 0 to 10');
    const colour = toHex(readColor(ink, 'ink'));
    const [W, H] = PAGE_SIZES[page]!;
    const random = randomSource(seed);
    const lineGap = Math.round(fontSize * 1.6);
    const left = paper === 'ruled' ? 90 : 60;
    const right = W - 50;
    const top = 90;
    const linesPerPage = Math.floor((H - top - 50) / lineGap);
    // Handwriting fonts run narrower than the bold sans the widths are estimated for.
    const room = (right - left) / (fontSize * 0.92);

    const rows: string[] = [];
    for (const paragraph of String(input).replace(/\t/g, '    ').split(/\r\n|\r|\n/)) {
      let current = '';
      for (const word of paragraph.split(/ +/)) {
        const tried = current ? `${current} ${word}` : word;
        if (current && textWidth(tried, 1) > room) { rows.push(current); current = word; } else current = tried;
        if (textWidth(current, 1) > room && current.length > 1) {
          // Widths add up letter by letter, so one pass splits a long word into rows that fit.
          let piece = '';
          let used = 0;
          for (const char of current) {
            const w = charWidth(char);
            if (piece && used + w > room) { rows.push(piece); piece = ''; used = 0; }
            piece += char;
            used += w;
          }
          current = piece;
        }
        if (rows.length > 30 * linesPerPage) throw new ToolError('The text needs more than 30 pages; split it up or make the letters smaller');
      }
      rows.push(current);
    }
    const pages = Math.max(1, Math.ceil(rows.length / linesPerPage));
    if (pages > 30) throw new ToolError('The text needs more than 30 pages; split it up or make the letters smaller');
    const gap = 24;
    const totalHeight = pages * H + (pages - 1) * gap;
    const parts: string[] = [];
    for (let p = 0; p < pages; p++) {
      const y0 = p * (H + gap);
      parts.push(`<rect x="0" y="${y0}" width="${W}" height="${H}" fill="#fffdf6"/>`);
      if (paper === 'ruled') {
        for (let l = 0; l <= linesPerPage; l++) parts.push(`<line x1="0" x2="${W}" y1="${y0 + top + l * lineGap + 4}" y2="${y0 + top + l * lineGap + 4}" stroke="#a9c4e8" stroke-width="1"/>`);
        parts.push(`<line x1="${left - 14}" x2="${left - 14}" y1="${y0}" y2="${y0 + H}" stroke="#e8a0a0" stroke-width="1.5"/>`);
      } else if (paper === 'grid') {
        const step = Math.round(lineGap / 2);
        for (let x = step; x < W; x += step) parts.push(`<line x1="${x}" x2="${x}" y1="${y0}" y2="${y0 + H}" stroke="#d5e2f2" stroke-width="1"/>`);
        for (let y = step; y < H; y += step) parts.push(`<line x1="0" x2="${W}" y1="${y0 + y}" y2="${y0 + y}" stroke="#d5e2f2" stroke-width="1"/>`);
      }
      rows.slice(p * linesPerPage, (p + 1) * linesPerPage).forEach((row, i) => {
        if (row.trim() === '') return;
        const chars = [...row];
        const amount = wobble / 10;
        // dy shifts are cumulative, so each one moves from the last letter's height to this one's.
        let last = 0;
        const dy: string[] = [];
        const rot: string[] = [];
        for (let c = 0; c < chars.length; c++) {
          const height = (random() - 0.5) * fontSize * 0.12 * amount;
          dy.push((Math.round((height - last) * 10) / 10).toString());
          last = height;
          rot.push((Math.round((random() - 0.5) * 8 * amount * 10) / 10).toString());
        }
        const x = left + Math.round((random() - 0.5) * 6 * amount);
        const y = y0 + top + i * lineGap;
        const slope = Math.round((random() - 0.5) * 1.2 * amount * 100) / 100;
        parts.push(`<text x="${x}" y="${y}" dy="${dy.join(' ')}" rotate="${rot.join(' ')}" transform="rotate(${slope} ${x} ${y})">${escapeXml(row)}</text>`);
      });
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${totalHeight}" viewBox="0 0 ${W} ${totalHeight}" font-family="${escapeXml(HANDS[hand]!)}" font-size="${fontSize}" fill="${colour}">`
      + `<title>Handwritten text</title>${parts.join('')}</svg>`;
    return { text: svg, data: { svg, pages, lines: rows.length } };
  },
};
