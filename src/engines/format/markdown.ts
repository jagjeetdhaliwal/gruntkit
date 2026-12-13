import { ToolError, type Engine } from '../../registry.ts';
import { renderMarkdown } from '../text/markdown.ts';
import { displayWidth } from '../text/shared.ts';
import { maxOf, pushAll } from '../extremes.ts';

// Markdown formatter. The source is cut into units: runs of non-blank lines ("blocks", with fenced code
// and multi-line HTML kept whole) and the blank lines between them. Each unit is normalised on its own,
// then the changes are accepted only while the rendered HTML (and the links and reference definitions the
// renderer reads) stays identical to the input's; a unit whose change alters it is left as written.

type Counts = Record<'trailingWhitespace' | 'blankLines' | 'headings' | 'bulletMarkers' | 'numbering' | 'emphasis' | 'fences' | 'tables', number>;
const zero = (): Counts => ({ trailingWhitespace: 0, blankLines: 0, headings: 0, bulletMarkers: 0, numbering: 0, emphasis: 0, fences: 0, tables: 0 });

interface Unit { kind: 'block' | 'gap'; lines: string[]; next: string[]; counts: Counts; html: boolean }

const isBlank = (line: string) => /^[ \t]*$/.test(line);
const indentOf = (line: string) => line.length - line.trimStart().length;
const RE_FENCE = /^([ \t]*(?:>[ \t]?)*[ \t]*)(`{3,}|~{3,})(.*)$/;
const RE_HR = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const RE_ATX = /^( {0,3})(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const RE_SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const RE_BULLET = /^( *)([-*+])( +|$)/;
const RE_ORDERED = /^( *)(\d{1,9})([.)])( +|$)/;
const RE_REFERENCE = /^ {0,3}\[(?:[^[\]\\]|\\.)+\]:/;
const RE_DELIMITER_ROW = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
/** Lines that would start an HTML block (CommonMark types 1-7), and the end marker of types 1-5. */
const HTML_START: [RegExp, RegExp | null][] = [
  [/^ {0,3}<(?:script|pre|style|textarea)(?:[\s>]|$)/i, /<\/(?:script|pre|style|textarea)>/i],
  [/^ {0,3}<!--/, /-->/],
  [/^ {0,3}<\?/, /\?>/],
  [/^ {0,3}<![A-Za-z]/, />/],
  [/^ {0,3}<!\[CDATA\[/, /\]\]>/],
  [/^ {0,3}<\/?[A-Za-z][A-Za-z0-9-]*(?:[\s/>]|$)/, null],
];
const AUTOLINK = /<[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*>|<[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9.-]+>/g;
const mayHoldHtml = (text: string) => /<[A-Za-z!?/]/.test(text.replace(AUTOLINK, ''));

function fenceOpen(line: string): { char: string; len: number } | null {
  const m = RE_FENCE.exec(line);
  if (!m || (m[2]!.startsWith('`') && m[3]!.includes('`'))) return null;
  return { char: m[2]![0]!, len: m[2]!.length };
}
const fenceCloses = (line: string, fence: { char: string; len: number }) =>
  new RegExp(`^[ \\t]*(?:>[ \\t]?)*[ \\t]*\\${fence.char}{${fence.len},}[ \\t]*$`).test(line);

function segment(lines: string[]): Unit[] {
  const units: Unit[] = [];
  const unit = (kind: Unit['kind'], body: string[], html = false) => units.push({ kind, lines: body, next: body, counts: zero(), html });
  let i = 0;
  while (i < lines.length) {
    if (isBlank(lines[i]!)) {
      const start = i;
      while (i < lines.length && isBlank(lines[i]!)) i++;
      unit('gap', lines.slice(start, i));
      continue;
    }
    const start = i;
    let html = false;
    while (i < lines.length && !isBlank(lines[i]!)) {
      const line = lines[i]!;
      const fence = fenceOpen(line);
      const htmlStart = HTML_START.find(([re]) => re.test(line.replace(/^(?:[ \t]*>[ \t]?)+/, '')));
      i++;
      if (fence) {
        while (i < lines.length && !fenceCloses(lines[i]!, fence)) i++;
        if (i < lines.length) i++;
      } else if (htmlStart) {
        html = true;
        const end = htmlStart[1];
        if (end && !end.test(line)) {
          while (i < lines.length && !end.test(lines[i]!)) i++;
          if (i < lines.length) i++;
        }
      }
    }
    const body = lines.slice(start, i);
    unit('block', body, html || mayHoldHtml(body.join('\n')));
  }
  return units;
}

// ------------------------------------------------------------------ per-line normalisations

interface Style { bullet: string; emphasis: string }
interface ListState { contents: number[]; counters: Map<string, number> }

function convertEmphasis(line: string, style: Style): { text: string; count: number } {
  if (/[`\\<\[\]]/.test(line) || line.includes('](')) return { text: line, count: 0 };
  let count = 0;
  const edge = '(^|[^\\p{L}\\p{N}*_\\\\])';
  const after = '(?![\\p{L}\\p{N}*_])';
  const body = '((?![\\s*_])[^*_\\n]*?[^\\s*_\\\\])';
  let text = line.replace(new RegExp(`${edge}__${body}__${after}`, 'gu'), (_, pre: string, inner: string) => { count++; return `${pre}**${inner}**`; });
  const from = style.emphasis === '_' ? '\\*' : '_';
  text = text.replace(new RegExp(`${edge}${from}${body}${from}${after}`, 'gu'), (_, pre: string, inner: string) => { count++; return `${pre}${style.emphasis}${inner}${style.emphasis}`; });
  return { text, count };
}

function splitCells(line: string): string[] {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < row.length; i++) {
    if (row[i] === '\\' && i + 1 < row.length) { cell += row[i]! + row[i + 1]!; i++; }
    else if (row[i] === '|') { cells.push(cell); cell = ''; }
    else cell += row[i];
  }
  cells.push(cell);
  return cells.map((value) => value.trim());
}

// Columns in a monospace font: CJK and emoji take two.
const width = displayWidth;

function formatTable(rows: string[]): string[] {
  const cells = rows.map(splitCells);
  const aligns = cells[1]!.map((cell) => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    return left && right ? 'c' : right ? 'r' : left ? 'l' : '';
  });
  const columns = maxOf(cells.map((row) => row.length));
  const widths: number[] = [];
  for (let c = 0; c < columns; c++) {
    widths.push(maxOf(cells.map((row, r) => (r === 1 ? 0 : width(row[c] ?? ''))), 3));
  }
  return cells.map((row, r) => {
    const parts = row.map((cell, c) => {
      const w = widths[c]!;
      if (r !== 1) return cell + ' '.repeat(w - width(cell));
      const a = aligns[c] ?? '';
      if (a === 'c') return `:${'-'.repeat(w - 2)}:`;
      if (a === 'r') return `${'-'.repeat(w - 1)}:`;
      if (a === 'l') return `:${'-'.repeat(w - 1)}`;
      return '-'.repeat(w);
    });
    return `| ${parts.join(' | ')} |`;
  });
}

function normaliseBlock(unit: Unit, style: Style, list: ListState): void {
  const lines = unit.lines;
  const counts = unit.counts;
  const out: string[] = [];
  const seen = (key: keyof Counts, n = 1) => { counts[key] += n; };
  let lastWasHeading = false;

  for (let j = 0; j < lines.length; j++) {
    const line = lines[j]!;
    const indent = indentOf(line);
    const hasTab = /^[ ]*\t/.test(line);
    // Keep the model of open list items and ordered-list counters in step.
    if (!isBlank(line)) {
      for (const key of [...list.counters.keys()]) {
        const [keyIndent, delim] = [Number(key.slice(0, -1)), key.slice(-1)];
        const ordered = RE_ORDERED.exec(line);
        if (indent <= keyIndent && !(ordered && ordered[1]!.length === keyIndent && ordered[3] === delim)) list.counters.delete(key);
      }
      while (list.contents.length > 0 && indent < list.contents[list.contents.length - 1]! && !RE_BULLET.test(line) && !RE_ORDERED.test(line)) list.contents.pop();
    }
    const base = list.contents.filter((c) => c <= indent).pop() ?? 0;

    // Fenced code: copied as written, except that a ~~~ fence may become a ``` fence.
    const fence = fenceOpen(line);
    if (fence && indent - base < 4 && !hasTab) {
      let close = j + 1;
      while (close < lines.length && !fenceCloses(lines[close]!, fence)) close++;
      const m = RE_FENCE.exec(line)!;
      const prefix = m[1]!;
      if (fence.char === '~' && close < lines.length && !m[3]!.includes('`') && !prefix.includes('>')) {
        let longest = 2;
        for (const row of lines.slice(j + 1, close)) {
          const run = /^[ \t]*(`{3,})/.exec(row);
          if (run) longest = Math.max(longest, run[1]!.length);
        }
        const ticks = '`'.repeat(longest + 1);
        out.push(`${prefix}${ticks}${m[3]}`);
        pushAll(out, lines.slice(j + 1, close)).push(`${/^[ \t]*/.exec(lines[close]!)![0]}${ticks}`);
        seen('fences');
      } else {
        pushAll(out, lines.slice(j, Math.min(close + 1, lines.length)));
      }
      j = Math.min(close, lines.length);
      lastWasHeading = false;
      continue;
    }

    // Indented code, reference definitions and tab-indented lines are copied as written.
    if (indent - base >= 4 || hasTab || RE_REFERENCE.test(line)) { out.push(line); lastWasHeading = false; continue; }

    // Pipe tables (outside lists): pad cells and normalise the delimiter row.
    const next = lines[j + 1];
    if (list.contents.length === 0 && line.includes('|') && indent < 4 && next !== undefined && next.includes('-') && RE_DELIMITER_ROW.test(next)
      && (next.includes('|') || splitCells(line).length === 1) && splitCells(line).length === splitCells(next).length) {
      let end = j + 2;
      while (end < lines.length && !/^ {0,3}(?:[>#]|`{3}|~{3})/.test(lines[end]!) && !RE_HR.test(lines[end]!) && !RE_BULLET.test(lines[end]!) && !RE_ORDERED.test(lines[end]!)) end++;
      const table = formatTable(lines.slice(j, end));
      if (table.some((row, k) => row !== lines[j + k])) seen('tables');
      pushAll(out, table);
      j = end - 1;
      lastWasHeading = false;
      continue;
    }

    let text = line;
    // ATX headings: one space after the hashes, no closing sequence, no trailing whitespace.
    const atx = RE_ATX.exec(line);
    if (atx) {
      let content = atx[3] ?? '';
      const closing = /(?:^|[ \t]+)#+$/.exec(content);
      if (closing) content = content.slice(0, closing.index).trimEnd();
      const rebuilt = `${atx[1]}${atx[2]}${content ? ` ${content}` : ''}`;
      const emphasis = convertEmphasis(rebuilt, style);
      if (rebuilt !== line) seen('headings');
      if (emphasis.count) seen('emphasis', emphasis.count);
      out.push(emphasis.text);
      lastWasHeading = true;
      continue;
    }
    // Setext headings with a one-line title become ATX headings.
    const underline = next !== undefined ? RE_SETEXT.exec(next) : null;
    if (underline && list.contents.length === 0 && indent < 4 && (j === 0 || lastWasHeading) && !RE_BULLET.test(line) && !RE_ORDERED.test(line)
      && !/^ {0,3}>/.test(line) && !RE_HR.test(line)) {
      const content = line.trim();
      const rebuilt = `${underline[1]!.startsWith('=') ? '#' : '##'} ${content}`;
      const emphasis = convertEmphasis(rebuilt, style);
      seen('headings');
      if (emphasis.count) seen('emphasis', emphasis.count);
      out.push(emphasis.text);
      j++;
      lastWasHeading = true;
      continue;
    }
    lastWasHeading = RE_HR.test(line);

    // List markers.
    if (!RE_HR.test(text)) {
      const bullet = RE_BULLET.exec(text);
      const ordered = RE_ORDERED.exec(text);
      if (bullet) {
        if (bullet[2] !== style.bullet) { text = `${bullet[1]}${style.bullet}${text.slice(bullet[1]!.length + 1)}`; seen('bulletMarkers'); }
        const spaces = bullet[3]!.length;
        list.contents.push(bullet[1]!.length + 1 + (spaces === 0 || spaces > 4 ? 1 : spaces));
        for (const key of [...list.counters.keys()]) if (Number(key.slice(0, -1)) === bullet[1]!.length) list.counters.delete(key);
      } else if (ordered) {
        const at = ordered[1]!.length;
        const key = `${at}${ordered[3]}`;
        const previous = list.counters.get(key);
        let number = Number(ordered[2]);
        if (previous !== undefined) {
          const wanted = previous + 1;
          if (String(wanted).length === ordered[2]!.length && wanted !== number) {
            text = `${ordered[1]}${wanted}${text.slice(at + ordered[2]!.length)}`;
            seen('numbering');
          }
          number = wanted;
        }
        list.counters.set(key, number);
        const spaces = ordered[4]!.length;
        list.contents.push(at + ordered[2]!.length + 1 + (spaces === 0 || spaces > 4 ? 1 : spaces));
      }
    }

    // Emphasis markers.
    const emphasis = convertEmphasis(text, style);
    if (emphasis.count) { text = emphasis.text; seen('emphasis', emphasis.count); }

    // Trailing whitespace; two or more spaces before another line stay as a two-space hard break.
    const nextLine = lines[j + 1];
    const hard = / {2,}$/.test(text) && nextLine !== undefined && !isBlank(nextLine);
    const trimmed = hard ? text.replace(/ +$/, '  ') : text.replace(/[ \t]+$/, '');
    if (trimmed !== text) seen('trailingWhitespace');
    out.push(trimmed);
  }
  unit.next = out;
}

// ------------------------------------------------------------------ acceptance

function signature(source: string): string {
  const rendered = renderMarkdown(source, true);
  return JSON.stringify([rendered.html, rendered.links, [...rendered.references.entries()]]);
}

export function formatMarkdown(input: string, style: Style) {
  const crlf = input.includes('\r\n');
  const lines = input.replace(/\r\n?/g, '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  const units = segment(lines);
  const list: ListState = { contents: [], counters: new Map() };
  let htmlBlocks = 0;
  units.forEach((unit, k) => {
    if (unit.kind === 'gap') {
      const target = k === 0 || k === units.length - 1 ? [] : [''];
      if (unit.lines.length !== target.length || unit.lines.some((line) => line !== '')) { unit.next = target; unit.counts.blankLines = 1; }
    } else if (unit.html) {
      htmlBlocks++;
      // Keep list tracking roughly in step: an HTML block at the margin ends any list.
      if (indentOf(unit.lines[0]!) === 0) { list.contents = []; list.counters.clear(); }
    } else {
      normaliseBlock(unit, style, list);
    }
  });

  const original = signature(input);
  // A final newline is added unless it would change the rendering (it can, after an unclosed code fence).
  const tail = lines.length === 0 || input.endsWith('\n') || signature(`${lines.join('\n')}\n`) === original ? '\n' : '';
  const accepted = new Array<boolean>(units.length).fill(false);
  const pick = (trial: Set<number>, from: number, to: number) =>
    units.slice(from, to).flatMap((unit, i) => (accepted[from + i] || trial.has(from + i) ? unit.next : unit.lines)).join('\n');
  const build = (trial: Set<number>) => {
    const body = pick(trial, 0, units.length);
    return body === '' ? '' : body + tail;
  };
  const changed = units.map((unit, k) => (unit.next.join('\n') !== unit.lines.join('\n') ? k : -1)).filter((k) => k >= 0);
  let reverted = 0;
  // Accept changes in groups, halving any group whose rendering differs, so that a bad unit costs few renders.
  const tryGroup = (group: number[], same: (trial: Set<number>) => boolean) => {
    if (group.length === 0) return;
    if (same(new Set(group))) { for (const k of group) accepted[k] = true; return; }
    if (group.length === 1) { reverted++; return; }
    const half = Math.ceil(group.length / 2);
    tryGroup(group.slice(0, half), same);
    tryGroup(group.slice(half), same);
  };

  // Fast path: judge each section on its own. A section starts at an unindented block after a blank
  // line that is not a list item, where no list, quote or paragraph of the previous section continues.
  // Reference definitions from the whole document are appended so links resolve as they would in place.
  const appendix = `\n\n${lines.filter((line) => RE_REFERENCE.test(line)).join('\n')}`;
  const starts = [0];
  units.forEach((unit, k) => {
    const first = unit.lines[0] ?? '';
    if (k > 0 && unit.kind === 'block' && units[k - 1]!.kind === 'gap' && indentOf(first) === 0 && !RE_BULLET.test(first) && !RE_ORDERED.test(first)) starts.push(k);
  });
  starts.push(units.length);
  for (let s = 0; s + 1 < starts.length; s++) {
    const [from, to] = [starts[s]!, starts[s + 1]!];
    const local = changed.filter((k) => k >= from && k < to);
    if (local.length === 0) continue;
    const before = signature(pick(new Set(), from, to) + appendix);
    tryGroup(local, (trial) => signature(pick(trial, from, to) + appendix) === before);
  }
  // The guarantee is judged on the whole document; if the fast path was wrong, start again globally.
  if (signature(build(new Set())) !== original) {
    accepted.fill(false);
    reverted = 0;
    tryGroup(changed, (trial) => signature(build(trial)) === original);
  }

  let text = build(new Set());
  if (signature(text) !== original) throw new Error('markdown-formatter: internal error, the result renders differently; the input was not changed');
  if (crlf) text = text.replace(/\n/g, '\r\n');
  const counts = zero();
  units.forEach((unit, k) => { if (accepted[k]) for (const key of Object.keys(counts) as (keyof Counts)[]) counts[key] += unit.counts[key]; });
  const applied: string[] = (Object.keys(counts) as (keyof Counts)[]).filter((key) => counts[key] > 0);
  if (text.endsWith('\n') && !input.endsWith('\n')) applied.push('finalNewline');
  return {
    text,
    data: {
      applied,
      counts,
      blocks: units.filter((unit) => unit.kind === 'block').length,
      blocksChanged: changed.filter((k) => accepted[k] && units[k]!.kind === 'block').length,
      blocksLeftAsWritten: reverted,
      htmlBlocksLeftAsWritten: htmlBlocks,
    },
  };
}

export const markdownFormat: Engine = {
  id: 'markdown-format',
  params: {
    input: { type: 'text', description: 'Markdown source.', required: true },
    bullet: { type: 'enum', values: ['-', '*', '+'], default: '-', description: 'Marker for bullet list items.' },
    emphasis: { type: 'enum', values: ['_', '*'], default: '_', description: 'Marker for emphasis (strong emphasis always uses **).' },
  },
  run({ input, bullet, emphasis }) {
    if (input.length > 1_000_000) throw new ToolError('Input is too large (over 1,000,000 characters); split the document');
    // A change refused in one pass can become safe once its neighbours have changed, so repeat until
    // nothing moves (every pass keeps the rendering, so the result does too).
    let result = formatMarkdown(input, { bullet, emphasis });
    const counts = { ...result.data.counts };
    for (let pass = 0; pass < 4; pass++) {
      const again = formatMarkdown(result.text, { bullet, emphasis });
      if (again.text === result.text) break;
      for (const key of Object.keys(counts) as (keyof typeof counts)[]) counts[key] += again.data.counts[key];
      result = { text: again.text, data: { ...again.data, applied: [...new Set([...result.data.applied, ...again.data.applied])] } };
    }
    return { text: result.text, data: { ...result.data, counts } };
  },
};
