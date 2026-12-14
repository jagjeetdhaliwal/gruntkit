import { ToolError, type Engine } from '../../registry.ts';
import { encodeComponent } from '../uri.ts';
import { decodeEntities, parseHtml, type El, type Node } from '../text/html.ts';
import { maxOf } from '../extremes.ts';
import { displayWidth } from '../text/shared.ts';

// Snippets for web pages: tables, mailto: links, YouTube embeds, and an
// accessibility check of HTML.

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ------------------------------------------------------------------ tables

type Align = 'left' | 'center' | 'right' | '';

function pipeCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
}

/**
 * Tab- or comma-separated rows as Excel and Google Sheets copy them: a cell may be wrapped in
 * quotes ("" for a quote) and then hold the separator, tabs or line breaks. A quote that is
 * never closed is read as a plain character.
 */
function delimitedRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  // Where the open quote started, and the row as it was, to go back if it never closes.
  let opened: { at: number; rows: number; row: string[]; cell: string } | undefined;
  const literal = new Set<number>();
  const endRow = () => {
    row.push(cell.trim());
    if (row.some((c) => c !== '')) rows.push(row);
    row = []; cell = '';
  };
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length) {
      if (!opened) break;
      // Unclosed: read that quote as text and carry on from there.
      literal.add(opened.at);
      rows.length = opened.rows; row = opened.row; cell = opened.cell; i = opened.at - 1; opened = undefined;
      continue;
    }
    const ch = text[i]!;
    if (opened) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') opened = undefined; else cell += ch;
    } else if (ch === '"' && cell.trim() === '' && !literal.has(i)) { opened = { at: i, rows: rows.length, row: [...row], cell }; cell = ''; }
    else if (ch === delimiter) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; endRow(); }
    else cell += ch;
  }
  endRow();
  return rows.map((r) => r.map((c) => c.replace(/\r\n|\r/g, '\n')));
}

export const tableGenerate: Engine = {
  id: 'table-generate',
  params: {
    input: { type: 'text', description: 'Cell text, one row per line, cells separated by tabs (pasted from a spreadsheet), | or commas; a cell in double quotes may hold line breaks. Leave empty for a blank table of the given size.', default: '' },
    format: { type: 'enum', values: ['html', 'markdown'], description: 'HTML <table> or Markdown (GitHub) table.', default: 'html' },
    rows: { type: 'number', description: 'Body rows of a blank table (1-500); ignored when there is input.', default: 3 },
    columns: { type: 'number', description: 'Columns of a blank table (1-50); ignored when there is input.', default: 3 },
    header: { type: 'boolean', description: 'Treat the first line as the header row.', default: true },
    align: { type: 'string', description: 'Column alignment: one of left, center, right for every column, or a list such as left,right,center. Empty leaves it to the reader.', default: '' },
    caption: { type: 'string', description: 'HTML only: a caption describing the table.', default: '' },
  },
  run({ input, format, rows, columns, header, align, caption }) {
    if (!Number.isInteger(rows) || rows < 1 || rows > 500) throw new ToolError('rows must be a whole number from 1 to 500');
    if (!Number.isInteger(columns) || columns < 1 || columns > 50) throw new ToolError('columns must be a whole number from 1 to 50');
    const text = String(input);
    // The separator is judged outside quoted cells, which may hold tabs or bars of their own.
    const unquoted = text.replace(/"(?:[^"]|"")*"/g, '');
    const delimiter = unquoted.includes('\t') ? '\t' : unquoted.includes('|') ? '|' : ',';
    let grid = delimiter === '|'
      ? text.split(/\r\n|\r|\n/).filter((line) => line.trim() !== '').map(pipeCells)
        // A Markdown separator row (|---|:--:|) is not data.
        .filter((cells) => !cells.every((c) => /^:?-{1,}:?$/.test(c)))
      : delimitedRows(text, delimiter);
    const blank = grid.length === 0;
    const width = blank ? columns : maxOf(grid.map((r) => r.length));
    const headerRows = header ? 1 : 0;
    if (blank) {
      grid = header ? [Array.from({ length: width }, (_, i) => `Header ${i + 1}`)] : [];
      while (grid.length < rows + headerRows) grid.push([]);
    }
    grid = grid.map((r) => [...r, ...Array(width - r.length).fill('')]);
    const aligns: Align[] = Array.from({ length: width }, (_, i) => {
      const list = String(align).split(',').map((a) => a.trim().toLowerCase()).filter(Boolean);
      const value = list.length === 1 ? list[0] : list[i] ?? '';
      if (value && !['left', 'center', 'centre', 'right'].includes(value)) throw new ToolError(`Alignment "${value}" must be left, center or right`);
      return (value === 'centre' ? 'center' : value) as Align;
    });
    if (format === 'markdown') {
      // A tab inside a cell reads as a space in Markdown; writing it as one keeps the columns lined up.
      const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\n/g, '<br>').replace(/\t/g, ' ');
      const head = header ? grid[0]! : Array.from({ length: width }, () => '');
      const body = header ? grid.slice(1) : grid;
      // Padded by display width, so wide (CJK) characters and emoji count as two columns.
      const widths = Array.from({ length: width }, (_, i) => maxOf([head, ...body].map((r) => displayWidth(cell(r[i]!))), 3));
      const row = (r: string[]) => `| ${r.map((c, i) => cell(c) + ' '.repeat(widths[i]! - displayWidth(cell(c)))).join(' | ')} |`;
      const rule = `| ${widths.map((w, i) => {
        const a = aligns[i];
        return a === 'center' ? `:${'-'.repeat(w - 2)}:` : a === 'right' ? `${'-'.repeat(w - 1)}:` : a === 'left' ? `:${'-'.repeat(w - 1)}` : '-'.repeat(w);
      }).join(' | ')} |`;
      return { text: [row(head), rule, ...body.map(row)].join('\n'), data: { rows: body.length, columns: width } };
    }
    const html = (text: string) => escapeHtml(text).replace(/\n/g, '<br>');
    const attr = (i: number) => (aligns[i] ? ` style="text-align: ${aligns[i]}"` : '');
    const out = ['<table>'];
    if (caption.trim()) out.push(`  <caption>${escapeHtml(caption.trim())}</caption>`);
    if (header) out.push('  <thead>', '    <tr>', ...grid[0]!.map((c, i) => `      <th scope="col"${attr(i)}>${html(c)}</th>`), '    </tr>', '  </thead>');
    out.push('  <tbody>');
    for (const r of grid.slice(headerRows)) out.push('    <tr>', ...r.map((c, i) => `      <td${attr(i)}>${html(c)}</td>`), '    </tr>');
    out.push('  </tbody>', '</table>');
    return { text: out.join('\n'), data: { rows: grid.length - headerRows, columns: width } };
  },
};

// ------------------------------------------------------------------ mailto

// The domain takes letters, digits, hyphens and dots (non-ASCII too, for international domains).
const ADDRESS = /^[^\s@<>(),;:"[\]]+@(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]+$/u;

/** One pasted address: 'Name <addr>' and a leading mailto: are reduced to the bare address. */
function bareAddress(item: string, label: string): string {
  let a = item.trim();
  const named = /<([^<>]*)>\s*$/.exec(a);
  if (named) a = named[1]!.trim();
  a = a.replace(/^mailto:/i, '');
  if (/[?&]/.test(a)) throw new ToolError(`${label}: "${item}" contains ? or &; give only the address here and put the subject and body in their own fields`);
  if (!ADDRESS.test(a)) throw new ToolError(`${label}: "${item}" is not an email address; give only the address, e.g. john@example.com`);
  return a;
}

/** Percent-encode for a mailto: hfield value (RFC 6068): line breaks as %0D%0A. */
const encodeField = (text: string, what: string) => encodeComponent(text.replace(/\r\n|\r|\n/g, '\r\n'), what);

export const mailtoBuild: Engine = {
  id: 'mailto-build',
  params: {
    to: { type: 'string', description: 'Recipient addresses, separated by commas. May be empty.', default: '' },
    cc: { type: 'string', description: 'Copy addresses, separated by commas.', default: '' },
    bcc: { type: 'string', description: 'Blind copy addresses, separated by commas.', default: '' },
    subject: { type: 'string', description: 'Subject line.', default: '' },
    body: { type: 'text', description: 'Message body; line breaks are kept.', default: '' },
    text: { type: 'string', description: 'Link text for the HTML and Markdown versions. Empty uses the first address.', default: '' },
  },
  run({ to, cc, bcc, subject, body, text }) {
    const list = (value: string, label: string) => {
      return String(value).split(/[,;]/).map((a) => a.trim()).filter(Boolean).map((a) => bareAddress(a, label));
    };
    const [toList, ccList, bccList] = [list(to, 'to'), list(cc, 'cc'), list(bcc, 'bcc')];
    if (!toList.length && !ccList.length && !bccList.length && !subject && !body) throw new ToolError('Fill in at least one address, a subject or a body');
    // In the address part, only characters that break the URI are escaped; @ stays readable.
    const encodeAddress = (a: string) => encodeComponent(a, 'An address').replace(/%40/g, '@');
    const fields: string[] = [];
    if (ccList.length) fields.push(`cc=${ccList.map(encodeAddress).join(',')}`);
    if (bccList.length) fields.push(`bcc=${bccList.map(encodeAddress).join(',')}`);
    if (subject) fields.push(`subject=${encodeField(subject, 'The subject')}`);
    if (body) fields.push(`body=${encodeField(body, 'The body')}`);
    const url = `mailto:${toList.map(encodeAddress).join(',')}${fields.length ? `?${fields.join('&')}` : ''}`;
    const label = text.trim() || toList[0] || 'Email us';
    const html = `<a href="${escapeHtml(url)}">${escapeHtml(label)}</a>`;
    // Markdown link text: backslashes and brackets escaped, and <, > and & written as entities so
    // the text cannot open raw HTML (CommonMark 6.6) or an entity of its own.
    const markdownText = label.replace(/[\\[\]]/g, '\\$&').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const markdown = `[${markdownText}](${url.replace(/[()]/g, (ch) => (ch === '(' ? '%28' : '%29'))})`;
    return { text: `${url}\n\n${html}\n\n${markdown}`, data: { url, html, markdown, length: url.length } };
  },
};

// ------------------------------------------------------------------ YouTube

function videoId(input: string): { id: string; start?: number } {
  const text = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(text)) return { id: text };
  let url: URL;
  try { url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); } catch { throw new ToolError(`"${text}" is not a YouTube URL or an 11-character video ID`); }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let id: string | undefined;
  if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = url.searchParams.get('v') ?? /^\/(?:embed|shorts|live|v)\/([^/?#]+)/.exec(url.pathname)?.[1];
  }
  if (!id && url.pathname === '/playlist' && url.searchParams.has('list')) throw new ToolError('Playlist links are not supported; open a video from the playlist and copy its link');
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) throw new ToolError(`No video ID found in "${text}"; expected a link such as https://www.youtube.com/watch?v=dQw4w9WgXcQ or https://youtu.be/dQw4w9WgXcQ`);
  const t = url.searchParams.get('t') ?? url.searchParams.get('start');
  return { id, start: t ? seconds(t, 'the t= parameter') : undefined };
}

/** 90, 1:30, 1:02:03, 1m30s or 1h2m3s to seconds. */
/** Longest start or end time taken: 100 hours, well past YouTube's 12-hour upload limit. */
const MAX_SECONDS = 360000;

function seconds(text: string, label: string): number {
  const value = text.trim();
  let total: number | undefined;
  if (/^\d+s?$/.test(value)) total = parseInt(value, 10);
  else if (/^\d+(:\d{1,2}){1,2}$/.test(value)) {
    // Every part after the first is minutes or seconds, so 0-59.
    const parts = value.split(':').map(Number);
    if (parts.slice(1).some((p) => p > 59)) throw new ToolError(`${label} "${value}": minutes and seconds after the first part must be 0-59`);
    total = parts.reduce((sum, part) => sum * 60 + part, 0);
  } else {
    const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
    if (m && value) total = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  }
  if (total === undefined) throw new ToolError(`${label} must be seconds (90), mm:ss (1:30) or 1m30s`);
  return total;
}

export const youtubeEmbed: Engine = {
  id: 'youtube-embed',
  params: {
    input: { type: 'string', description: 'A YouTube link (watch, youtu.be, shorts, live or embed) or the 11-character video ID.', required: true },
    start: { type: 'string', description: 'Start time: seconds, mm:ss or 1m30s, up to 100 hours. Empty uses the link\'s t= value, if any.', default: '' },
    end: { type: 'string', description: 'Stop time, in the same forms. Empty (or a time past 100 hours) plays to the end.', default: '' },
    privacy: { type: 'boolean', description: 'Use youtube-nocookie.com, so YouTube stores no cookies until the visitor plays the video.', default: true },
    autoplay: { type: 'boolean', description: 'Start playing on load. Browsers only allow that muted, so mute is turned on too.', default: false },
    mute: { type: 'boolean', description: 'Start muted.', default: false },
    loop: { type: 'boolean', description: 'Play the video again when it ends.', default: false },
    controls: { type: 'boolean', description: 'Show the player controls.', default: true },
    captions: { type: 'boolean', description: 'Turn captions on by default.', default: false },
    responsive: { type: 'boolean', description: 'Fill the width of the container at 16:9 instead of a fixed size.', default: true },
    width: { type: 'number', description: 'Width in pixels when not responsive (1-10000).', default: 560 },
    height: { type: 'number', description: 'Height in pixels when not responsive (1-10000).', default: 315 },
    title: { type: 'string', description: 'Title for screen readers; describe the video.', default: 'YouTube video player' },
  },
  run({ input, start, end, privacy, autoplay, mute, loop, controls, captions, responsive, width, height, title }) {
    const found = videoId(input);
    if (!responsive) {
      for (const [key, value] of [['width', width], ['height', height]] as const) {
        if (!(Number.isInteger(value) && value >= 1 && value <= 10000)) throw new ToolError(`${key} must be a whole number of pixels from 1 to 10000`);
      }
    }
    const from = start.trim() ? seconds(start, 'start') : found.start;
    if (from !== undefined && from > MAX_SECONDS) throw new ToolError(`start is ${start.trim() || from}; times up to ${MAX_SECONDS} seconds (100 hours) are accepted`);
    let to = end.trim() ? seconds(end, 'end') : undefined;
    let note: string | undefined;
    // An end past any video's length plays to the end, so it is left out rather than written as 1e+23.
    if (to !== undefined && to > MAX_SECONDS) { note = `end ${end.trim()} is past 100 hours, longer than any video, so it was left out: the video plays to the end`; to = undefined; }
    if (from !== undefined && to !== undefined && to <= from) throw new ToolError('end must come after start');
    const params = new URLSearchParams();
    if (from) params.set('start', String(from));
    if (to) params.set('end', String(to));
    if (autoplay) params.set('autoplay', '1');
    if (autoplay || mute) params.set('mute', '1');
    if (loop) { params.set('loop', '1'); params.set('playlist', found.id); }
    if (!controls) params.set('controls', '0');
    if (captions) params.set('cc_load_policy', '1');
    params.set('rel', '0');
    const query = params.toString();
    const src = `https://www.${privacy ? 'youtube-nocookie.com' : 'youtube.com'}/embed/${found.id}${query ? `?${query}` : ''}`;
    const allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
    const common = `src="${escapeHtml(src)}" title="${escapeHtml(title)}" loading="lazy" allow="${allow}" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen`;
    const html = responsive
      ? `<iframe style="width: 100%; aspect-ratio: 16 / 9; border: 0" ${common}></iframe>`
      : `<iframe width="${width}" height="${height}" style="border: 0" ${common}></iframe>`;
    const watch = `https://www.youtube.com/watch?v=${found.id}${from ? `&t=${from}s` : ''}`;
    return { text: html, data: { id: found.id, src, watch, start: from ?? null, end: to ?? null, html, ...(note ? { note } : {}) } };
  },
};

// ------------------------------------------------------------------ accessibility

interface Issue { level: 'error' | 'warning' | 'notice'; rule: string; wcag: string; message: string; element: string }

const isEl = (n: Node): n is El => typeof n !== 'string';

function walk(root: El, visit: (el: El, ancestors: El[]) => void): void {
  const go = (el: El, ancestors: El[]) => {
    visit(el, ancestors);
    for (const child of el.children) if (isEl(child)) go(child, [...ancestors, el]);
  };
  for (const child of root.children) if (isEl(child)) go(child, []);
}

function snippet(el: El): string {
  const attrs = Object.entries(el.attrs).filter(([k]) => ['id', 'class', 'src', 'href', 'name', 'type', 'role', 'for', 'alt', 'aria-label'].includes(k))
    .slice(0, 3).map(([k, v]) => ` ${k}="${v.length > 40 ? `${v.slice(0, 37)}...` : v}"`).join('');
  return `<${el.name}${attrs}>`;
}

const VAGUE = new Set(['click here', 'here', 'read more', 'more', 'link', 'click', 'this', 'learn more', 'details', 'go']);
const FOCUSABLE = new Set(['a', 'button', 'input', 'select', 'textarea', 'iframe']);
const LABELLABLE = new Set(['input', 'select', 'textarea']);

export const accessibilityCheck: Engine = {
  id: 'html-a11y',
  params: {
    input: { type: 'text', description: 'HTML: a whole page or a fragment.', required: true },
  },
  run({ input }) {
    if (String(input).trim() === '') throw new ToolError('Paste some HTML to check');
    const root = parseHtml(input);
    // Plain text or JSON has nothing to check; a clean result would read as a pass.
    let elements = 0;
    walk(root, (el) => { if (el !== root) elements++; });
    if (!elements) throw new ToolError('No HTML elements found: paste the page\'s HTML source (View source, or the element\'s outer HTML)');
    const issues: Issue[] = [];
    const add = (level: Issue['level'], rule: string, wcag: string, el: El | null, message: string) => issues.push({ level, rule, wcag, message, element: el ? snippet(el) : '' });
    const ids = new Map<string, number>();
    const labelsFor = new Set<string>();
    const byId = new Map<string, El>();
    walk(root, (el) => {
      const id = el.attrs.id;
      if (id !== undefined) { ids.set(id, (ids.get(id) ?? 0) + 1); if (!byId.has(id)) byId.set(id, el); }
      if (el.name === 'label' && el.attrs.for) labelsFor.add(el.attrs.for);
    });

    const text = (node: Node): string => {
      if (!isEl(node)) return decodeEntities(node);
      if (node.attrs['aria-hidden'] === 'true') return '';
      if (node.name === 'img' || (node.name === 'input' && node.attrs.type === 'image')) return node.attrs.alt ?? '';
      if (node.name === 'svg') return node.attrs['aria-label'] ?? node.children.filter(isEl).filter((c) => c.name === 'title').map(text).join(' ');
      return node.children.map(text).join(' ');
    };
    const name = (el: El): string => {
      const labelledby = el.attrs['aria-labelledby'];
      if (labelledby) {
        const joined = labelledby.split(/\s+/).map((id) => byId.get(id)).filter((x): x is El => !!x).map(text).join(' ').trim();
        if (joined) return joined;
      }
      if (el.attrs['aria-label']?.trim()) return el.attrs['aria-label'].trim();
      const own = ['img', 'input', 'select', 'textarea', 'iframe'].includes(el.name) ? '' : text(el).replace(/\s+/g, ' ').trim();
      if (own) return own;
      if (el.name === 'input' && ['submit', 'reset', 'button'].includes(el.attrs.type ?? '')) return el.attrs.value ?? (el.attrs.type === 'submit' ? 'Submit' : el.attrs.type === 'reset' ? 'Reset' : '');
      return el.attrs.title?.trim() ?? '';
    };

    const html = (() => { let found: El | undefined; walk(root, (el) => { if (!found && el.name === 'html') found = el; }); return found; })();
    if (html && !html.attrs.lang?.trim()) add('error', 'html-lang', '3.1.1', html, 'The page has no lang attribute, so screen readers may read it in the wrong language');
    if (html) {
      let title = '';
      let hasTitle = false;
      walk(root, (el) => { if (el.name === 'title') { hasTitle = true; title = text(el).trim(); } });
      if (!hasTitle || !title) add('error', 'page-title', '2.4.2', null, 'The page has no <title>, or it is empty');
    }

    const headings: { level: number; el: El }[] = [];
    let landmarksMain = 0;
    walk(root, (el, ancestors) => {
      const a = el.attrs;
      const hiddenFromAt = ancestors.some((p) => p.attrs['aria-hidden'] === 'true') || a['aria-hidden'] === 'true';
      if (el.name === 'img') {
        if (a.alt === undefined && a.role !== 'presentation' && a.role !== 'none' && !hiddenFromAt) add('error', 'img-alt', '1.1.1', el, 'Image has no alt attribute; describe it, or use alt="" if it is decorative');
        else if (a.alt && /\.(png|jpe?g|gif|svg|webp)$|^(image|picture|photo|img|graphic)$/i.test(a.alt.trim())) add('warning', 'img-alt-useful', '1.1.1', el, `The alt text "${a.alt}" does not describe the image`);
      }
      if (el.name === 'area' && a.href !== undefined && !a.alt?.trim()) add('error', 'area-alt', '1.1.1', el, 'Image map area has no alt text');
      if (el.name === 'input' && a.type === 'image' && !a.alt?.trim()) add('error', 'input-image-alt', '1.1.1', el, 'Image button has no alt text');
      if (el.name === 'svg' && a['aria-hidden'] !== 'true' && !hiddenFromAt && (a.role === 'img' || !ancestors.some((p) => ['a', 'button'].includes(p.name))) && !name(el) && !a['aria-labelledby']) {
        add('warning', 'svg-name', '1.1.1', el, 'Inline SVG has no <title> or aria-label; add one, or aria-hidden="true" if it is decorative');
      }
      if (LABELLABLE.has(el.name) && !['hidden', 'submit', 'reset', 'button', 'image'].includes(a.type ?? '') && !hiddenFromAt) {
        const labelled = (a.id && labelsFor.has(a.id)) || ancestors.some((p) => p.name === 'label') || a['aria-label']?.trim() || a['aria-labelledby'] || a.title?.trim();
        if (!labelled) add('error', 'label', '1.3.1, 4.1.2', el, a.placeholder ? 'Form field has only a placeholder, which disappears on typing; give it a <label>' : 'Form field has no label');
      }
      if ((el.name === 'button' || a.role === 'button') && !hiddenFromAt && !name(el)) add('error', 'button-name', '4.1.2', el, 'Button has no text or accessible name');
      if (el.name === 'input' && ['submit', 'reset', 'button'].includes(a.type ?? '') && a.value === '' ) add('error', 'button-name', '4.1.2', el, 'Button has an empty value');
      if (el.name === 'a' && a.href !== undefined && !hiddenFromAt) {
        const n = name(el);
        if (!n) add('error', 'link-name', '2.4.4, 4.1.2', el, 'Link has no text; an image inside needs alt text, or give the link an aria-label');
        else if (VAGUE.has(n.toLowerCase().replace(/[.…!]+$/, ''))) add('warning', 'link-purpose', '2.4.4', el, `Link text "${n}" does not say where it goes`);
        if (a.href === '#' || /^javascript:/i.test(a.href)) add('warning', 'link-href', '2.1.1', el, 'Link goes nowhere; use a <button> for actions');
      }
      if (el.name === 'a' && a.href === undefined && a.onclick !== undefined) add('error', 'link-keyboard', '2.1.1', el, 'Clickable <a> without href cannot be reached by keyboard');
      if (/^h[1-6]$/.test(el.name)) {
        headings.push({ level: Number(el.name[1]), el });
        if (!name(el)) add('error', 'empty-heading', '1.3.1, 2.4.6', el, 'Heading is empty');
      }
      if (el.name === 'main' || a.role === 'main') landmarksMain++;
      const tabindex = Number(a.tabindex);
      if (a.tabindex !== undefined && tabindex > 0) add('warning', 'tabindex', '2.4.3', el, `tabindex="${a.tabindex}" changes the natural tab order; use 0 or -1`);
      if (a['aria-hidden'] === 'true' && FOCUSABLE.has(el.name) && a.tabindex !== '-1' && !(el.name === 'a' && a.href === undefined)) add('error', 'aria-hidden-focus', '4.1.2', el, 'A focusable element is hidden from screen readers with aria-hidden');
      if (el.name === 'iframe' && !a.title?.trim() && !a['aria-label']) add('error', 'frame-title', '4.1.2', el, 'iframe has no title describing its content');
      if ((el.name === 'video' || el.name === 'audio') && a.autoplay !== undefined && a.muted === undefined) add('warning', 'autoplay', '1.4.2', el, 'Media plays sound automatically; make sure it can be paused or stopped');
      if (el.name === 'video' && !el.children.some((c) => isEl(c) && c.name === 'track' && ['captions', 'subtitles'].includes(c.attrs.kind ?? ''))) add('notice', 'video-captions', '1.2.2', el, 'Video has no captions <track>; check it has captions if it has speech');
      if (el.name === 'meta' && a.name === 'viewport' && a.content) {
        const content = a.content.toLowerCase();
        const max = /maximum-scale\s*=\s*([\d.]+)/.exec(content);
        if (/user-scalable\s*=\s*(no|0)/.test(content) || (max && Number(max[1]) < 2)) add('error', 'zoom', '1.4.4', el, 'The viewport stops people from zooming the page');
      }
      if (el.name === 'meta' && a['http-equiv']?.toLowerCase() === 'refresh' && a.content && Number.parseInt(a.content, 10) > 0) add('warning', 'meta-refresh', '2.2.1', el, 'The page refreshes or redirects on a timer');
      if (el.name === 'marquee' || el.name === 'blink') add('error', 'moving-content', '2.2.2', el, `<${el.name}> moves content that cannot be paused`);
      if (el.name === 'table' && a.role !== 'presentation' && a.role !== 'none') {
        let hasTh = false;
        walk(el, (inner) => { if (inner.name === 'th') hasTh = true; });
        if (!hasTh) add('warning', 'table-headers', '1.3.1', el, 'Table has no <th> header cells; if it holds data, mark up its headers');
      }
      for (const attr of ['aria-labelledby', 'aria-describedby']) {
        for (const ref of (a[attr] ?? '').split(/\s+/).filter(Boolean)) if (!byId.has(ref)) add('error', 'aria-reference', '4.1.2', el, `${attr} points at id "${ref}", which does not exist`);
      }
      if (el.name === 'label' && a.for && !byId.has(a.for)) add('error', 'label-for', '1.3.1', el, `<label for="${a.for}"> points at an id that does not exist`);
    });
    for (const [id, count] of ids) if (count > 1) add('warning', 'duplicate-id', '4.1.2', byId.get(id)!, `id "${id}" is used ${count} times; labels and ARIA references need unique ids`);
    const h1s = headings.filter((h) => h.level === 1);
    if (html && headings.length === 0) add('notice', 'headings', '1.3.1, 2.4.6', null, 'The page has no headings to navigate by');
    if (h1s.length > 1) add('notice', 'multiple-h1', '1.3.1', h1s[1]!.el, `The page has ${h1s.length} <h1> headings; one is usual`);
    for (let i = 1; i < headings.length; i++) {
      const [prev, cur] = [headings[i - 1]!, headings[i]!];
      if (cur.level > prev.level + 1) add('warning', 'heading-order', '1.3.1', cur.el, `Heading level jumps from h${prev.level} to h${cur.level}`);
    }
    if (html && landmarksMain === 0) add('notice', 'landmark-main', '1.3.1, 2.4.1', null, 'The page has no <main> landmark');

    const order = { error: 0, warning: 1, notice: 2 };
    issues.sort((a, b) => order[a.level] - order[b.level]);
    const counts = { errors: issues.filter((i) => i.level === 'error').length, warnings: issues.filter((i) => i.level === 'warning').length, notices: issues.filter((i) => i.level === 'notice').length };
    const head = `${counts.errors} error${counts.errors === 1 ? '' : 's'}, ${counts.warnings} warning${counts.warnings === 1 ? '' : 's'}, ${counts.notices} notice${counts.notices === 1 ? '' : 's'}`;
    const lines = issues.map((i) => `${i.level.toUpperCase()} [${i.rule}, WCAG ${i.wcag}] ${i.message}${i.element ? `\n    ${i.element}` : ''}`);
    const footer = 'Automatic checks find only part of the problems; test with a keyboard and a screen reader too.';
    return { text: [head, ...(lines.length ? ['', ...lines] : []), '', footer].join('\n'), data: { ...counts, issues } };
  },
};
