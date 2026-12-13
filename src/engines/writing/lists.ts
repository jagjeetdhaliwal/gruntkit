// Two-list comparison, and delimited text to a Markdown, HTML or plain-text table.
import { ToolError, type Engine } from '../../registry.ts';
import { displayWidth, foldCase, splitLines } from '../text/shared.ts';
import { maxOf } from '../extremes.ts';

// ----- compare two lists -----

const SHOW = ['all', 'only-a', 'only-b', 'both', 'either'] as const;

export const compareLists: Engine = {
  id: 'compare-lists',
  params: {
    a: { type: 'text', description: 'List A, one item per line.', required: true },
    b: { type: 'text', description: 'List B, one item per line.', required: true },
    show: { type: 'enum', values: SHOW, description: 'all: every section; only-a: in A but not B; only-b: in B but not A; both: in both lists; either: every item once (the union).', default: 'all' },
    caseSensitive: { type: 'boolean', description: 'Treat "Apple" and "apple" as different items.', default: false },
    trim: { type: 'boolean', description: 'Ignore spaces at the start and end of each item.', default: true },
    separator: { type: 'enum', values: ['lines', 'commas', 'lines-or-commas'], description: 'What separates the items.', default: 'lines' },
  },
  run({ a, b, show, caseSensitive, trim, separator }) {
    const split = (text: string) => {
      const parts = separator === 'lines' ? splitLines(text).lines : text.split(separator === 'commas' ? ',' : /,|\r\n|\r|\n/);
      return parts.map((item) => (trim ? item.trim() : item)).filter((item) => item.trim() !== '');
    };
    // NFC, so composed and decomposed accents match; without caseSensitive, full case folding (Straße = STRASSE).
    const key = (item: string) => (caseSensitive ? item.normalize('NFC') : foldCase(item));
    const unique = (items: string[]) => {
      const seen = new Map<string, string>();
      for (const item of items) if (!seen.has(key(item))) seen.set(key(item), item);
      return seen;
    };
    const A = unique(split(a));
    const B = unique(split(b));
    const onlyA = [...A].filter(([k]) => !B.has(k)).map(([, v]) => v);
    const onlyB = [...B].filter(([k]) => !A.has(k)).map(([, v]) => v);
    const both = [...A].filter(([k]) => B.has(k)).map(([, v]) => v);
    const either = [...A.values(), ...onlyB];
    const data = { onlyA, onlyB, both, either, counts: { a: A.size, b: B.size, onlyA: onlyA.length, onlyB: onlyB.length, both: both.length, either: either.length } };
    const pick = { 'only-a': onlyA, 'only-b': onlyB, both, either } as Record<string, string[]>;
    if (show !== 'all') return { text: pick[show]!.join('\n'), data };
    const section = (title: string, items: string[]) => `${title} (${items.length}):\n${items.length ? items.join('\n') : '(none)'}`;
    return {
      text: [section('Only in A', onlyA), section('Only in B', onlyB), section('In both', both)].join('\n\n'),
      data,
    };
  },
};

// ----- text to table -----

/** Split a line into cells; with a comma or semicolon delimiter, "quoted, cells" are kept whole. */
function cells(line: string, delimiter: string | RegExp): string[] {
  if (delimiter instanceof RegExp) return line.trim().split(delimiter);
  if (delimiter !== ',' && delimiter !== ';') {
    const parts = line.split(delimiter);
    // Markdown-style rows: | a | b |
    if (delimiter === '|' && parts.length > 2 && parts[0]!.trim() === '' && parts.at(-1)!.trim() === '') return parts.slice(1, -1);
    return parts;
  }
  const out: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && cell.trim() === '') { quoted = true; cell = ''; } else if (c === delimiter) { out.push(cell); cell = ''; } else cell += c;
  }
  out.push(cell);
  return out;
}

function detect(lines: string[]): { name: string; delimiter: string | RegExp } {
  const sample = lines.slice(0, 20);
  for (const [name, delimiter] of [['tab', '\t'], ['pipe', '|'], ['semicolon', ';'], ['comma', ',']] as const) {
    if (sample.every((line) => line.includes(delimiter))) return { name, delimiter };
  }
  return { name: 'spaces', delimiter: / {2,}|\t/ };
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Columns in a monospace font, so CJK and emoji cells (two columns wide) keep the borders straight.
const width = displayWidth;
const pad = (text: string, size: number, align: string) => {
  const gap = size - width(text);
  if (align === 'right') return ' '.repeat(gap) + text;
  if (align === 'center') return ' '.repeat(Math.floor(gap / 2)) + text + ' '.repeat(Math.ceil(gap / 2));
  return text + ' '.repeat(gap);
};

export const textToTable: Engine = {
  // Columns and trees line up only when lines are not wrapped.
  display: { pre: true },
  id: 'text-to-table',
  params: {
    input: { type: 'text', description: 'Rows of text, one per line, with cells separated by tabs (as copied from a spreadsheet), commas, semicolons, pipes or runs of two or more spaces.', required: true },
    format: { type: 'enum', values: ['markdown', 'html', 'ascii', 'unicode'], description: 'markdown: a GitHub-style table; html: a <table>; ascii: +---+ borders; unicode: box-drawing borders.', default: 'markdown' },
    delimiter: { type: 'enum', values: ['auto', 'tab', 'comma', 'semicolon', 'pipe', 'spaces'], description: 'What separates the cells; auto picks the first of tab, pipe, semicolon and comma found on every line, else runs of spaces.', default: 'auto' },
    header: { type: 'boolean', description: 'Treat the first row as the header.', default: true },
    align: { type: 'enum', values: ['left', 'center', 'right', 'numbers-right'], description: 'How to align the cells; numbers-right puts columns of numbers on the right.', default: 'numbers-right' },
  },
  run({ input, format, delimiter, header, align }) {
    const lines = splitLines(input).lines.filter((line) => line.trim() !== '' && !/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line));
    if (lines.length === 0) throw new ToolError('There are no rows');
    const chosen = delimiter === 'auto'
      ? detect(lines)
      : { name: delimiter, delimiter: ({ tab: '\t', comma: ',', semicolon: ';', pipe: '|', spaces: / {2,}|\t/ } as Record<string, string | RegExp>)[delimiter]! };
    const rows = lines.map((line) => cells(line, chosen.delimiter).map((cell) => cell.trim()));
    const columns = maxOf(rows.map((row) => row.length));
    for (const row of rows) while (row.length < columns) row.push('');
    const body = header ? rows.slice(1) : rows;
    const numeric = Array.from({ length: columns }, (_, c) => body.length > 0 && body.every((row) => row[c] === '' || /^[-+]?[$€£¥]?\d[\d,]*(\.\d+)?%?$/.test(row[c]!)) && body.some((row) => row[c] !== ''));
    const aligns = numeric.map((isNumber) => (align === 'numbers-right' ? (isNumber ? 'right' : 'left') : align));
    let text: string;
    if (format === 'html') {
      const tag = (cell: string, c: number, name: string) => `<${name}${aligns[c] === 'left' ? '' : ` style="text-align: ${aligns[c]}"`}>${escapeHtml(cell)}</${name}>`;
      const row = (r: string[], name: string) => `    <tr>${r.map((cell, c) => tag(cell, c, name)).join('')}</tr>`;
      text = ['<table>',
        ...(header ? ['  <thead>', row(rows[0]!, 'th'), '  </thead>'] : []),
        '  <tbody>', ...body.map((r) => row(r, 'td')), '  </tbody>', '</table>'].join('\n');
    } else {
      const escaped = format === 'markdown' ? rows.map((row) => row.map((cell) => cell.replace(/\|/g, '\\|'))) : rows;
      const top = header ? escaped[0]! : Array.from({ length: columns }, () => '');
      const all = header ? escaped : [top, ...escaped];
      const sizes = Array.from({ length: columns }, (_, c) => maxOf(all.map((row) => width(row[c]!)), format === 'markdown' ? 3 : 1));
      const bodyRows = header ? escaped.slice(1) : escaped;
      if (format === 'markdown') {
        const line = (row: string[]) => `| ${row.map((cell, c) => pad(cell, sizes[c]!, aligns[c]!)).join(' | ')} |`;
        const rule = `| ${sizes.map((size, c) => (aligns[c] === 'right' ? `${'-'.repeat(size - 1)}:` : aligns[c] === 'center' ? `:${'-'.repeat(size - 2)}:` : '-'.repeat(size))).join(' | ')} |`;
        text = [line(top), rule, ...bodyRows.map(line)].join('\n');
      } else {
        const box = format === 'ascii'
          ? { h: '-', v: '|', tl: '+', tm: '+', tr: '+', ml: '+', mm: '+', mr: '+', bl: '+', bm: '+', br: '+' }
          : { h: '─', v: '│', tl: '┌', tm: '┬', tr: '┐', ml: '├', mm: '┼', mr: '┤', bl: '└', bm: '┴', br: '┘' };
        const rule = (l: string, m: string, r: string) => l + sizes.map((size) => box.h.repeat(size + 2)).join(m) + r;
        const line = (row: string[]) => `${box.v} ${row.map((cell, c) => pad(cell, sizes[c]!, aligns[c]!)).join(` ${box.v} `)} ${box.v}`;
        text = [rule(box.tl, box.tm, box.tr), ...(header ? [line(top), rule(box.ml, box.mm, box.mr)] : []), ...bodyRows.map(line), rule(box.bl, box.bm, box.br)].join('\n');
      }
    }
    return { text, data: { rows: body.length, columns, delimiter: chosen.name } };
  },
};
