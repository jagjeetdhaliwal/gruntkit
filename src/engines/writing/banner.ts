// Big banner letters made of characters, for READMEs, code comments and terminals.
// The built-in letters are Gruntkit's own 5-row bitmap font; a FIGlet font (.flf)
// can be given instead.
import { ToolError, type Engine, type FileData } from '../../registry.ts';

// Each glyph: five rows, # for ink. Rows of one glyph are the same width.
const GLYPHS: Record<string, string> = {
  A: ' ### |#   #|#####|#   #|#   #', B: '#### |#   #|#### |#   #|#### ', C: ' ####|#    |#    |#    | ####',
  D: '#### |#   #|#   #|#   #|#### ', E: '#####|#    |#### |#    |#####', F: '#####|#    |#### |#    |#    ',
  G: ' ####|#    |#  ##|#   #| ####', H: '#   #|#   #|#####|#   #|#   #', I: '###| # | # | # |###',
  J: '  ###|   # |   # |#  # | ##  ', K: '#   #|#  # |###  |#  # |#   #', L: '#    |#    |#    |#    |#####',
  M: '#   #|## ##|# # #|#   #|#   #', N: '#   #|##  #|# # #|#  ##|#   #', O: ' ### |#   #|#   #|#   #| ### ',
  P: '#### |#   #|#### |#    |#    ', Q: ' ### |#   #|# # #|#  # | ## #', R: '#### |#   #|#### |#  # |#   #',
  S: ' ####|#    | ### |    #|#### ', T: '#####|  #  |  #  |  #  |  #  ', U: '#   #|#   #|#   #|#   #| ### ',
  V: '#   #|#   #|#   #| # # |  #  ', W: '#   #|#   #|# # #|## ##|#   #', X: '#   #| # # |  #  | # # |#   #',
  Y: '#   #| # # |  #  |  #  |  #  ', Z: '#####|   # |  #  | #   |#####',
  0: ' ### |#  ##|# # #|##  #| ### ', 1: ' # |## | # | # |###', 2: ' ### |#   #|  ## | #   |#####',
  3: '#### |    #| ### |    #|#### ', 4: '#  # |#  # |#####|   # |   # ', 5: '#####|#    |#### |    #|#### ',
  6: ' ### |#    |#### |#   #| ### ', 7: '#####|    #|   # |  #  |  #  ', 8: ' ### |#   #| ### |#   #| ### ',
  9: ' ### |#   #| ####|    #| ### ',
  ' ': '   |   |   |   |   ', '!': '#|#|#| |#', '?': ' ### |#   #|  ## |     |  #  ', '.': ' | | | |#', ',': '  |  |  | #|# ',
  ':': ' |#| |#| ', ';': '  | #|  | #|# ', '-': '    |    |####|    |    ', '\'': '#|#| | | ', '"': '# #|# #|   |   |   ',
  '/': '    #|   # |  #  | #   |#    ', '\\': '#    | #   |  #  |   # |    #', '(': ' #|# |# |# | #', ')': '# | #| #| #|# ',
  '[': '##|# |# |# |##', ']': '##| #| #| #|##', '+': '   | # |###| # |   ', '=': '   |###|   |###|   ', '_': '    |    |    |    |####',
  '#': ' # # |#####| # # |#####| # # ', '@': ' ### |#   #|# ###|#    | ####', '&': ' ##  |#  # | ## #|#  # | ## #',
  '*': '     |# # #| ### |# # #|     ', '<': '  #| # |#  | # |  #', '>': '#  | # |  #| # |#  ', '%': '#   #|   # |  #  | #   |#   #',
  '$': ' ####|# #  | ### |  # #|#### ', '^': ' # |# #|   |   |   ', '|': '#|#|#|#|#', '~': '     | #  #|# ## |     |     ',
};

const STYLES: Record<string, { ink: string; shadow?: string }> = {
  hash: { ink: '#' }, block: { ink: '█' }, shadow: { ink: '█', shadow: '░' }, star: { ink: '*' }, dots: { ink: '•' },
};

type Font = { height: number; glyph: (char: string) => string[] | undefined; spaced: boolean; hardblank?: string };

const builtIn: Font = {
  height: 5,
  spaced: true,
  glyph: (char) => GLYPHS[char.toUpperCase()]?.split('|'),
};

/** Read a FIGlet font: header, comments, then ASCII 32 to 126, each `height` lines ending in an end mark. */
export function parseFiglet(source: string): Font {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const header = /^flf2a(.) (\d+) \d+ \d+ -?\d+ (\d+)/.exec(lines[0] ?? '');
  if (!header) throw new ToolError('The font is not a FIGlet font: its first line must start "flf2a"');
  const hardblank = header[1]!;
  const height = Number(header[2]);
  if (height < 1 || height > 64) throw new ToolError('The FIGlet font has an unusable height');
  let at = 1 + Number(header[3]);
  const glyphs = new Map<string, string[]>();
  for (let code = 32; code <= 126 && at + height <= lines.length; code++) {
    const rows = lines.slice(at, at + height).map((line) => {
      const end = line.at(-1);
      let cut = line.length;
      while (cut > 0 && line[cut - 1] === end) cut--;
      return line.slice(0, cut);
    });
    const width = Math.max(...rows.map((row) => [...row].length));
    glyphs.set(String.fromCharCode(code), rows.map((row) => row + ' '.repeat(width - [...row].length)));
    at += height;
  }
  if (glyphs.size === 0) throw new ToolError('The FIGlet font has no characters');
  return { height, spaced: false, hardblank, glyph: (char) => glyphs.get(char) };
}

/** Join glyphs side by side; FIGlet letters are moved together until they touch ("fitting"). */
function setLine(text: string, font: Font): { rows: string[]; missing: Set<string> } {
  const missing = new Set<string>();
  // The rows grow in place: copying them for every letter made long text quadratic.
  const rows: string[][] = Array.from({ length: font.height }, () => []);
  let first = true;
  for (const char of text) {
    let glyph = font.glyph(char);
    if (!glyph) { missing.add(char); glyph = font.glyph('?') ?? Array.from({ length: font.height }, () => '?'); }
    const cells = glyph.map((row) => [...row]);
    if (font.spaced) {
      rows.forEach((row, i) => {
        if (!first) row.push(' ');
        for (const cell of cells[i]!) row.push(cell);
      });
    } else {
      // Fitting: the overlap is the smallest gap of blanks between the two letters on any row.
      let overlap = Infinity;
      for (let i = 0; i < font.height; i++) {
        const left = rows[i]!;
        let trailing = 0;
        while (trailing < left.length && left[left.length - 1 - trailing] === ' ') trailing++;
        let leading = 0;
        while (leading < cells[i]!.length && cells[i]![leading] === ' ') leading++;
        overlap = Math.min(overlap, trailing + leading);
      }
      if (!Number.isFinite(overlap)) overlap = 0;
      for (const row of rows) overlap = Math.min(overlap, row.length);
      for (const row of cells) overlap = Math.min(overlap, row.length);
      rows.forEach((row, i) => {
        const tail = row.splice(row.length - overlap, overlap);
        const glyphRow = cells[i]!;
        for (let k = 0; k < glyphRow.length; k++) row.push(k < overlap && glyphRow[k] === ' ' ? tail[k]! : glyphRow[k]!);
      });
    }
    first = false;
  }
  return { rows: rows.map((row) => row.join('')), missing };
}

function paint(rows: string[], style: { ink: string; shadow?: string }, hardblank?: string): string[] {
  let grid = rows.map((row) => [...row].map((cell) => (cell === hardblank ? ' ' : cell)));
  if (hardblank === undefined) grid = grid.map((row) => row.map((cell) => (cell === '#' ? style.ink : ' ')));
  if (style.shadow) {
    const width = Math.max(...grid.map((row) => row.length)) + 1;
    const out = Array.from({ length: grid.length + 1 }, (_, r) => Array.from({ length: width }, (_, c) => grid[r]?.[c] ?? ' '));
    for (let r = 0; r < grid.length; r++) {
      for (let c = 0; c < grid[r]!.length; c++) {
        if (grid[r]![c] !== ' ' && out[r + 1]![c + 1] === ' ') out[r + 1]![c + 1] = style.shadow;
      }
    }
    grid = out;
  }
  return grid.map((row) => row.join('').replace(/\s+$/, ''));
}

export const asciiBanner: Engine = {
  // Wrapping a banner's rows at the pane's edge scatters the letters.
  display: { pre: true },
  id: 'ascii-banner',
  params: {
    input: { type: 'text', description: 'The text to set in big letters. Each line becomes its own banner.', required: true },
    style: { type: 'enum', values: Object.keys(STYLES), description: 'For the built-in letters: hash (#), block (█), shadow (█ with a ░ shadow), star (*) or dots (•).', default: 'hash' },
    width: { type: 'number', description: 'Wrap words onto a new banner line when a line would be wider than this many columns; 0 never wraps.', default: 0 },
    font: { type: 'file', description: 'Optional FIGlet font (.flf) to use instead of the built-in letters. Letters are moved together until they touch, without FIGlet\'s smushing rules.', accept: ['.flf'] },
  },
  run({ input, style, width, font }) {
    if (!Number.isInteger(width) || width < 0 || width > 1000) throw new ToolError('"width" must be a whole number from 0 to 1000');
    const text = String(input).normalize('NFD').replace(/\p{M}/gu, '');
    if (text.trim() === '') throw new ToolError('Type some text to turn into a banner');
    const figlet = font ? parseFiglet(new TextDecoder().decode((font as FileData).bytes)) : undefined;
    const face = figlet ?? builtIn;
    const missing = new Set<string>();
    const blocks: string[] = [];
    for (const line of text.split(/\r\n|\r|\n/)) {
      if (line.trim() === '') continue;
      // Greedy word wrap on the rendered width.
      const lines: string[] = [];
      let current = '';
      for (const word of line.trim().split(/\s+/)) {
        const tried = current ? `${current} ${word}` : word;
        if (width > 0 && current && Math.max(...setLine(tried, face).rows.map((row) => [...row].length)) > width) {
          lines.push(current);
          current = word;
        } else current = tried;
      }
      lines.push(current);
      for (const part of lines) {
        const set = setLine(part, face);
        set.missing.forEach((char) => missing.add(char));
        blocks.push(paint(set.rows, STYLES[style]!, figlet?.hardblank).join('\n'));
      }
    }
    const out = blocks.join('\n\n');
    const widest = out.split('\n').reduce((most, row) => Math.max(most, [...row].length), 0);
    return { text: out, data: { lines: blocks.length, width: widest, missing: [...missing] } };
  },
};
