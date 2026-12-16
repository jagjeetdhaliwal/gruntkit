import { ToolError, type Engine } from '../../registry.ts';
import { cssPreview, identRule, isIdent, length, rule } from './preview.ts';

// CSS grid and flexbox containers, written out with the HTML to try them.

const BOX_CSS = '.gk-item{background:#c7d2fe;border:1px solid #6366f1;border-radius:4px;display:flex;align-items:center;justify-content:center;font:600 12px system-ui;color:#312e81;min-height:24px;min-width:24px;padding:4px}';

/** gap = <'row-gap'> <'column-gap'>? (CSS Box Alignment 3, 8.1): one or two lengths, none negative. */
function gapList(value: string): string[] {
  const gaps = String(value).trim().split(/\s+/).filter(Boolean).map((g) => length(g, 'gap'));
  if (gaps.length > 2) throw new ToolError('gap takes one or two lengths: the row gap, then the column gap');
  for (const g of gaps) if (g.startsWith('-')) throw new ToolError(`gap cannot be negative ("${g}")`);
  return gaps;
}

function track(value: string, label: string): string {
  const text = value.trim();
  if (/^\d+$/.test(text)) {
    const n = Number(text);
    if (n < 1 || n > 24) throw new ToolError(`${label}: give 1 to 24 tracks`);
    return `repeat(${n}, 1fr)`;
  }
  if (text === '' || /[;{}<>"\\]/.test(text)) throw new ToolError(`${label} must be a number of equal tracks (3) or a track list such as "200px 1fr 2fr" or "repeat(auto-fill, minmax(160px, 1fr))"`);
  let depth = 0;
  for (const ch of text) {
    if (ch === '(') depth++;
    else if (ch === ')' && --depth < 0) break;
  }
  if (depth !== 0) throw new ToolError(`${label}: "${text}" has ${depth > 0 ? 'a ( that is never closed' : 'a ) without its ('}`);
  trackList(text, label, false);
  return text;
}

/** Split at top-level separators, keeping (…) and […] whole. */
function splitTop(text: string, separator: RegExp): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (depth === 0 && separator.test(ch)) { if (current.trim()) parts.push(current.trim()); current = ''; continue; }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

const LENGTH_OR_PERCENT = /^(0|\d*\.?\d+(px|rem|em|%|vh|vw|vmin|vmax|vi|vb|ch|ex|ic|cap|lh|rlh|pt|pc|cm|mm|q|in|svh|svw|dvh|dvw|lvh|lvw|cqw|cqh|cqi|cqb|cqmin|cqmax))$/i;
const MATH = /^(calc|min|max|clamp|var|env)\(.*\)$/is;

/** <track-breadth>: a length, %, fr, auto, min-content, max-content or a math function. */
const isBreadth = (t: string): boolean => LENGTH_OR_PERCENT.test(t) || /^\d*\.?\d+fr$/i.test(t) || /^(auto|min-content|max-content)$/i.test(t) || MATH.test(t);

/** Check a track list against the grid-template-columns grammar (CSS Grid 1, 7.2), loosely. */
function trackList(text: string, label: string, inRepeat: boolean): void {
  const refuse = (token: string): never => {
    throw new ToolError(`${label}: "${token}" is not a track size; use lengths (200px), %, fr (1fr), auto, min-content, max-content, minmax(160px, 1fr), fit-content(300px) or repeat(3, 1fr)`);
  };
  for (const token of splitTop(text, /\s/)) {
    if (token.startsWith('[')) {
      // Line names: [main-start] or [a b].
      const names = token.endsWith(']') ? token.slice(1, -1).trim().split(/\s+/).filter(Boolean) : [];
      if (!token.endsWith(']') || names.some((n) => !isIdent(n) || /^span$/i.test(n))) throw new ToolError(`${label}: "${token}" is not a list of line names such as [main-start]`);
      continue;
    }
    const call = /^([a-z-]+)\((.*)\)$/is.exec(token);
    if (!call) { if (!isBreadth(token)) refuse(token); continue; }
    const fn = call[1]!.toLowerCase();
    const args = splitTop(call[2]!, /,/);
    if (fn === 'minmax') {
      if (args.length !== 2 || !args.every(isBreadth)) refuse(token);
    } else if (fn === 'fit-content') {
      if (args.length !== 1 || !(LENGTH_OR_PERCENT.test(args[0]!) || MATH.test(args[0]!))) refuse(token);
    } else if (fn === 'repeat') {
      if (inRepeat) throw new ToolError(`${label}: repeat() cannot be nested inside repeat()`);
      if (args.length !== 2 || !/^([1-9]\d*|auto-fill|auto-fit)$/i.test(args[0]!)) throw new ToolError(`${label}: "${token}" must be repeat(count, tracks), with a count such as 3, auto-fill or auto-fit`);
      trackList(args[1]!, label, true);
    } else if (!MATH.test(token)) refuse(token);
  }
}

/** Number of tracks a template gives, when it can be counted without layout. */
function countTracks(template: string): number | null {
  const repeat = /^repeat\(\s*(\d+)\s*,/.exec(template);
  if (repeat) return Number(repeat[1]);
  if (/repeat\(|auto-fill|auto-fit/.test(template)) return null;
  let depth = 0;
  let count = 0;
  let inToken = false;
  for (const ch of template) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (/\s/.test(ch) && depth === 0) { inToken = false; continue; }
    if (ch === '[') return null;
    if (!inToken && depth <= 1) { count++; inToken = true; }
  }
  return count;
}

const ALIGN_ITEMS = ['stretch', 'start', 'center', 'end'] as const;

export const cssGrid: Engine = {
  id: 'css-grid',
  params: {
    columns: { type: 'string', description: 'Columns: a count of equal columns (3) or a track list (200px 1fr, repeat(auto-fill, minmax(160px, 1fr))).', default: '3' },
    rows: { type: 'string', description: 'Rows: a count, a track list, or empty to let rows size to their content.', default: '' },
    gap: { type: 'string', description: 'Space between cells (16px, 1rem); a second value sets the column gap separately (16px 24px).', default: '16px' },
    areas: { type: 'text', description: 'Optional named areas, one row per line, such as "header header" / "sidebar main"; use . for an empty cell. Sets the columns and rows counts.', default: '' },
    items: { type: 'number', description: 'How many child items the sample HTML has, when there are no named areas (1-48).', default: 6 },
    justifyItems: { type: 'enum', values: ALIGN_ITEMS, description: 'Horizontal alignment of items inside their cells.', default: 'stretch', asWritten: true },
    alignItems: { type: 'enum', values: ALIGN_ITEMS, description: 'Vertical alignment of items inside their cells.', default: 'stretch', asWritten: true },
    selector: { type: 'string', description: 'Class name for the container.', default: 'grid' },
  },
  run({ columns, rows, gap, areas, items, justifyItems, alignItems, selector }) {
    const name = String(selector).trim().replace(/^\./, '');
    if (!isIdent(name)) throw new ToolError(`selector must be a class name such as grid or page-layout: ${identRule(name)}`);
    const gaps = gapList(gap);
    const areaRows = String(areas).split(/\r\n|\r|\n/).map((line) => line.trim().replace(/^["']|["']$/g, '').trim()).filter(Boolean);
    const declarations: [string, string | undefined][] = [['display', 'grid']];
    let names: string[] = [];
    let cols = track(columns, 'columns');
    let rowTemplate = String(rows).trim() ? track(rows, 'rows') : undefined;
    if (areaRows.length) {
      const grid = areaRows.map((line) => line.split(/\s+/));
      const width = grid[0]!.length;
      if (grid.some((r) => r.length !== width)) throw new ToolError('Every row of areas needs the same number of cells');
      for (const cell of grid.flat()) if (!/^\.+$/.test(cell) && !isIdent(cell)) throw new ToolError(`"${cell}" is not an area name: ${identRule(cell)}, or . for an empty cell`);
      names = [...new Set(grid.flat().filter((c) => !c.startsWith('.')))];
      for (const area of names) {
        // Each named area must be one filled rectangle.
        const cells = grid.flatMap((r, y) => r.map((c, x) => (c === area ? [x, y] : null)).filter((p): p is number[] => !!p));
        const xs = cells.map((p) => p[0]!);
        const ys = cells.map((p) => p[1]!);
        const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        if (cells.length !== (x1 - x0 + 1) * (y1 - y0 + 1)) throw new ToolError(`Area "${area}" is not a rectangle; each name must fill a single block of cells`);
      }
      const counted = countTracks(cols);
      if (!/^\d+$/.test(String(columns).trim()) && counted !== null && counted !== width) throw new ToolError(`columns lists ${counted} tracks but the areas have ${width} columns`);
      if (/^\d+$/.test(String(columns).trim())) cols = `repeat(${width}, 1fr)`;
      if (rowTemplate === undefined || /^\d+$/.test(String(rows).trim())) rowTemplate = undefined;
      declarations.push(['grid-template-columns', cols], ['grid-template-rows', rowTemplate], ['grid-template-areas', areaRows.map((r) => `"${r.split(/\s+/).join(' ')}"`).join('\n    ')]);
    } else {
      declarations.push(['grid-template-columns', cols], ['grid-template-rows', rowTemplate]);
    }
    declarations.push(['gap', gaps.join(' ')]);
    if (justifyItems !== 'stretch') declarations.push(['justify-items', justifyItems]);
    if (alignItems !== 'stretch') declarations.push(['align-items', alignItems]);
    const container = rule(`.${name}`, declarations);
    let css = container;
    let html: string;
    let previewHtml: string;
    if (names.length) {
      css += `\n${names.map((area) => `.${name}__${area} { grid-area: ${area}; }`).join('\n')}`;
      html = `<div class="${name}">\n${names.map((area) => `  <div class="${name}__${area}">${area}</div>`).join('\n')}\n</div>`;
      previewHtml = `<div class="${name}">${names.map((area) => `<div class="gk-item ${name}__${area}">${area}</div>`).join('')}</div>`;
    } else {
      if (!Number.isInteger(items) || items < 1 || items > 48) throw new ToolError('items must be a whole number from 1 to 48');
      html = `<div class="${name}">\n${Array.from({ length: items }, (_, i) => `  <div>${i + 1}</div>`).join('\n')}\n</div>`;
      previewHtml = `<div class="${name}">${Array.from({ length: items }, (_, i) => `<div class="gk-item">${i + 1}</div>`).join('')}</div>`;
    }
    const svg = cssPreview(`${BOX_CSS}${css.replace(/\n\s*/g, ' ')}.${name}{height:100%}`, previewHtml, { title: 'Grid preview', width: 360, height: 220 });
    return { text: `${css}\n\n${html}`, data: { css, html, svg } };
  },
};

const JUSTIFY = ['flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly'] as const;
const ALIGN = ['stretch', 'flex-start', 'center', 'flex-end', 'baseline'] as const;

export const cssFlex: Engine = {
  id: 'css-flex',
  params: {
    direction: { type: 'enum', values: ['row', 'row-reverse', 'column', 'column-reverse'], description: 'Main axis direction.', default: 'row', asWritten: true },
    wrap: { type: 'enum', values: ['nowrap', 'wrap', 'wrap-reverse'], description: 'Whether items wrap onto more lines.', default: 'nowrap', asWritten: true },
    justifyContent: { type: 'enum', values: JUSTIFY, description: 'Spacing of items along the main axis.', default: 'flex-start', asWritten: true },
    alignItems: { type: 'enum', values: ALIGN, description: 'Alignment of items across the main axis.', default: 'stretch', asWritten: true },
    alignContent: { type: 'enum', values: ['normal', 'flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'stretch'], description: 'Spacing of lines when items wrap.', default: 'normal', asWritten: true },
    gap: { type: 'string', description: 'Space between items (12px, 1rem); a second value sets the column gap.', default: '12px' },
    items: { type: 'number', description: 'How many items the sample HTML has (1-24).', default: 4 },
    grow: { type: 'boolean', description: 'Let items grow to share the free space equally (flex: 1).', default: false },
    selector: { type: 'string', description: 'Class name for the container.', default: 'flex' },
  },
  run({ direction, wrap, justifyContent, alignItems, alignContent, gap, items, grow, selector }) {
    const name = String(selector).trim().replace(/^\./, '');
    if (!isIdent(name)) throw new ToolError(`selector must be a class name such as flex or toolbar: ${identRule(name)}`);
    if (!Number.isInteger(items) || items < 1 || items > 24) throw new ToolError('items must be a whole number from 1 to 24');
    const gaps = gapList(gap);
    const declarations: [string, string | undefined][] = [
      ['display', 'flex'],
      ['flex-direction', direction === 'row' ? undefined : direction],
      ['flex-wrap', wrap === 'nowrap' ? undefined : wrap],
      ['justify-content', justifyContent === 'flex-start' ? undefined : justifyContent],
      ['align-items', alignItems === 'stretch' ? undefined : alignItems],
      ['align-content', alignContent === 'normal' || wrap === 'nowrap' ? undefined : alignContent],
      ['gap', gaps.join(' ') || undefined],
    ];
    let css = rule(`.${name}`, declarations);
    if (grow) css += `\n.${name} > * { flex: 1; }`;
    const html = `<div class="${name}">\n${Array.from({ length: items }, (_, i) => `  <div>${i + 1}</div>`).join('\n')}\n</div>`;
    const sizes = ['', 'padding:10px 14px', 'padding:4px 22px', 'padding:16px 8px'];
    const previewHtml = `<div class="${name}">${Array.from({ length: items }, (_, i) => `<div class="gk-item" style="${sizes[i % 4]}">${i + 1}</div>`).join('')}</div>`;
    const svg = cssPreview(`${BOX_CSS}${css.replace(/\n\s*/g, ' ')}.${name}{height:100%;background:#eef2ff;outline:1px dashed #a5b4fc}`, previewHtml, { title: 'Flexbox preview', width: 360, height: 200 });
    return { text: `${css}\n\n${html}`, data: { css, html, svg } };
  },
};
