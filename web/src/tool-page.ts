// A tool's page: its form and result side by side, the same call for an AI agent,
// related tools, and the worked examples built into the page ahead of time.
// Quick text tools run as you type; the others keep a Run button.
import { relatedTools, sectionLink } from './related.ts';
import type { Alias } from '../../src/aliases.ts';
import { unexpectedMessage } from '../../src/errors.ts';
import { fieldCondition, fieldLabel, forPeople, humanName } from './labels.ts';
import { ParamError, UnsupportedError } from '../../src/errors.ts';
import { runTool, takesFiles, ToolError, type Args, type FileData, type Param, type Tool } from '../../src/registry.ts';
import { HEAVY, placeOf } from '../../src/taxonomy.ts';
import type { WebApp } from './apps/types.ts';
import { copyText, h, takeHandoff, type Child } from './dom.ts';
import { lookup } from './entries.ts';
import { FFMPEG_CORE_SOURCE, FFMPEG_CORE_VERSION, FFMPEG_SOURCE, FFMPEG_VERSION } from './media-info.ts';
import { DJVUJS_SOURCE, DJVUJS_VERSION } from '../../src/engines/djvu/version.ts';
import { PANDOC_SOURCE, PANDOC_VERSION } from '../../src/engines/pandoc/version.ts';
import { MODELS, TOOL_MODELS, modelMegabytes, type AiModel } from '../../src/engines/vision-ai/models.ts';
import { heavyNotice } from './heavy-notices.ts';
import { DBIP_VERSION } from '../../src/engines/developer/dbip.ts';
import { FONTTOOLS_VERSION } from '../../src/engines/design/fonttools.ts';
import { browserPlatform } from './platform.ts';
import { CHANGED, isFavourite, toggleFavourite } from './storage.ts';
import { alsoCalledHtml, ICONS, ID_IN_TEXT, layoutRuns, presetsHtml } from './views.ts';

/** The licence note for media tools: FFmpeg runs here as ffmpeg.wasm, a separate GPL file. */
export function ffmpegNotice(): HTMLElement {
  return h('p', { className: 'note' },
    `In the browser, media tools run FFmpeg ${FFMPEG_VERSION} compiled to WebAssembly (ffmpeg.wasm core ${FFMPEG_CORE_VERSION}, GPL-2.0-or-later), downloaded once from this site as a separate file of about 31 MB when a media tool first runs. Your files stay on your device. Source: `,
    h('a', { href: FFMPEG_CORE_SOURCE, textContent: 'ffmpeg.wasm' }), ', ', h('a', { href: FFMPEG_SOURCE, textContent: `FFmpeg ${FFMPEG_VERSION}` }),
    '. The command line and MCP server use the FFmpeg installed on your system instead.');
}

/** The licence note for the document converters: pandoc runs here as the official pandoc.wasm, a separate GPL file. */
export function pandocNotice(): HTMLElement {
  return h('p', { className: 'note' },
    `In the browser, the document converters run pandoc ${PANDOC_VERSION} compiled to WebAssembly (the official pandoc.wasm, GPL-2.0-or-later), downloaded once from this site as a separate file of about 16 MB when a converter first runs. Your files stay on your device. Source: `,
    h('a', { href: PANDOC_SOURCE, textContent: `pandoc ${PANDOC_VERSION}` }),
    '. The command line and MCP server use a pandoc or pandoc.wasm on your system instead.');
}

/** The licence note for djvu-to-pdf: DjVu.js is GPL, a separate file fetched as released, never part of this site's code. */
export function djvuNotice(): HTMLElement {
  return h('p', { className: 'note' },
    `In the browser, DjVu files are read by DjVu.js ${DJVUJS_VERSION} (GPL-2.0-or-later), downloaded once from this site as a separate, unmodified file of about 0.5 MB when the tool first runs. Your files stay on your device. Source: `,
    h('a', { href: DJVUJS_SOURCE, textContent: `DjVu.js ${DJVUJS_VERSION}` }),
    '. The command line and MCP server need a downloaded copy instead, saved as ~/.cache/gruntkit/djvujs/djvu.js.');
}

/** The attribution for the AI image tools: which model runs, its licence and source, and that its answer is a model's. */
export function aiModelNotice(model: AiModel): HTMLElement {
  return h('p', { className: 'note' },
    `This tool runs ${model.title}, licensed ${model.licence}, with ONNX Runtime (MIT): in the browser on WebGPU when there is one, otherwise WebAssembly. The model (about ${modelMegabytes(model)} MB) is downloaded once from this site when the tool first runs and kept in this browser. Your pictures stay on your device. The result comes from a neural network, not an exact calculation. Source: `,
    h('a', { href: model.source, textContent: model.source.replace('https://', '') }),
    '. The command line and MCP server download the same files to ~/.cache/gruntkit/ on first use.');
}

/** The attribution DB-IP Lite's licence (CC BY 4.0) asks for, for ip-geolocation-offline. */
export function dbipNotice(): HTMLElement {
  return h('p', { className: 'note' },
    h('a', { href: 'https://db-ip.com', textContent: 'IP Geolocation by DB-IP' }),
    `: the DB-IP Lite database, release ${DBIP_VERSION}, under the `, h('a', { href: 'https://creativecommons.org/licenses/by/4.0/', textContent: 'Creative Commons Attribution 4.0 licence' }),
    ', converted to a compact form and served from this site. Country lookups read one 0.9 MB table and send nothing about the addresses; city lookups also fetch small checked blocks of the city table, which shows this site only which slice of the address space was read. Locations are approximate.');
}

/** The note for otf-to-ttf: fontTools runs in Pyodide, both downloaded from this site when the tool first runs. */
export function fontToolsNotice(): HTMLElement {
  return h('p', { className: 'note' },
    `In the browser, the conversion runs `, h('a', { href: 'https://github.com/fonttools/fonttools', textContent: `fontTools ${FONTTOOLS_VERSION}` }),
    ' (MIT) in ', h('a', { href: 'https://pyodide.org', textContent: 'Pyodide' }),
    ' (MPL-2.0), Python compiled to WebAssembly, downloaded once from this site (about 14 MB) when the tool first runs. Your font stays on your device. The command line and MCP server fetch the same two once and keep them in ~/.cache/gruntkit/.');
}

/** True for the tools that run pandoc (the document converter and its presets). */
const usesPandoc = (tool: Tool): boolean => tool.engine.id === 'document-convert' || tool.engine.id.startsWith('document-convert-');

// Pages built ahead of time (scripts/prerender.ts) carry a section of worked examples
// and options. It is kept when the live page takes over, for the page it was built for.
const details = document.getElementById('details');
const detailsPath = details?.dataset.path;
const staticDetails = (pageId: string): HTMLElement | '' => (details && detailsPath === pageId ? details : '');

const toFileData = async (file: File): Promise<FileData> => ({ name: file.name, type: file.type || 'application/octet-stream', bytes: new Uint8Array(await file.arrayBuffer()) });

interface Field { key: string; param: Param; el: HTMLElement; control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement; read: () => unknown }

/** Today's date where the visitor is, as YYYY-MM-DD. */
function localToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * A text box turns CR LF and lone CR into LF, so a file opened into one would lose its line endings. The file's own
 * text is kept beside the box and used for as long as the box still shows it unchanged.
 */
const opened = new WeakMap<Element, { shown: string; text: string }>();
function putText(box: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, text: string): void {
  box.value = text;
  opened.set(box, { shown: box.value, text });
  box.dispatchEvent(new Event('input', { bubbles: true }));
}
const keptText = (box: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): string => {
  const file = opened.get(box);
  return file && file.shown === box.value ? file.text : box.value;
};

function field(key: string, declared: Param, preset: unknown, params: Record<string, Param>): Field {
  // An alias page starts from the defaults its name implies (json-sort-keys ticks sortKeys).
  // A preset of "today" is shown as the visitor's own date: the engines read "today" in UTC,
  // which is already tomorrow in the evening in the Americas.
  if (preset === 'today' && declared.type === 'string') preset = localToday();
  const param: Param = preset === undefined ? declared : { ...declared, default: preset as Param['default'] };
  const id = `f-${key}`;
  const hint = h('span', { className: 'hint', id: `${id}-hint`, textContent: forPeople(param.description, params, param.type === 'boolean') });
  const labelText = fieldLabel(key, param);
  if (param.type === 'file') {
    const input = h('input', { type: 'file', id, multiple: param.multiple === true, accept: param.accept?.join(',') ?? '', required: param.required === true });
    input.setAttribute('aria-describedby', hint.id);
    const read = async () => {
      const files = await Promise.all([...(input.files ?? [])].map(toFileData));
      if (files.length === 0) return undefined;
      return param.multiple ? files : files[0];
    };
    if (!param.multiple) return { key, param, control: input, el: h('div', { className: 'field' }, h('label', { htmlFor: id, textContent: labelText }), input, hint), read };
    // Several files: each pick adds to those already chosen, so files from different folders can go together
    // (two files to compare), and each can be taken out again.
    let kept: File[] = [];
    const list = h('ul', { className: 'picked-files', attrs: { 'aria-label': `Chosen files for ${labelText.replace(/ \(required\)$/, '')}` } });
    const setFiles = (files: File[]) => {
      kept = files;
      const transfer = new DataTransfer();
      for (const file of files) transfer.items.add(file);
      input.files = transfer.files;
      // Numbered, since the order is the order the tool uses (merge, interleave, join); a file can move up.
      const update = (next: File[]) => { setFiles(next); input.dispatchEvent(new Event('change', { bubbles: true })); };
      list.replaceChildren(...files.map((file, index) => h('li', {}, h('span', { textContent: `${index + 1}. ${file.name}` }),
        index > 0 && h('button', { type: 'button', className: 'link-btn', textContent: 'Move up', attrs: { 'aria-label': `Move ${file.name} up` },
          onclick: () => update([...kept.slice(0, index - 1), kept[index]!, kept[index - 1]!, ...kept.slice(index + 1)]) }),
        h('button', { type: 'button', className: 'link-btn', textContent: 'Remove', attrs: { 'aria-label': `Remove ${file.name}` },
          onclick: () => update(kept.filter((_, i) => i !== index)) }))));
    };
    input.addEventListener('change', () => {
      const chosen = [...(input.files ?? [])];
      if (chosen.length === 0) { setFiles([]); return; }
      const same = (a: File, b: File) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;
      // A pick the page made itself (setFiles) already holds every kept file.
      if (chosen.length === kept.length && chosen.every((file, i) => same(file, kept[i]!))) return;
      setFiles([...kept, ...chosen.filter((file) => !kept.some((k) => same(k, file)))]);
    }, { capture: true });
    return { key, param, control: input, el: h('div', { className: 'field' }, h('label', { htmlFor: id, textContent: labelText }), input, list, hint), read };
  }
  if (param.type === 'boolean') {
    const input = h('input', { type: 'checkbox', id, checked: param.default === true });
    input.setAttribute('aria-describedby', hint.id);
    return { key, param, control: input, el: h('div', { className: 'field check' }, input, h('div', {}, h('label', { htmlFor: id, textContent: param.label ?? humanName(key) }), hint)), read: () => input.checked };
  }
  if (param.secret) {
    // A secret is typed into a masked box, never saved, and only shown on request. A multi-line secret (a private
    // key, PEM text, Shamir shares) needs a text box: a password field drops every line break.
    const multiline = param.type === 'text';
    const input = multiline
      ? h('textarea', { id, className: 'secret-text masked', autocomplete: 'off', spellcheck: false })
      : h('input', { id, type: 'password', autocomplete: 'off', spellcheck: false });
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('aria-describedby', hint.id);
    if (param.required) input.setAttribute('aria-required', 'true');
    // Each secret field has its own Show box, so the name says which (two on one page must differ).
    const show = h('input', { type: 'checkbox', id: `${id}-show`, attrs: { 'aria-label': `Show ${labelText.replace(/ \(required\)$/, '')}` } });
    show.addEventListener('change', () => {
      if (input instanceof HTMLTextAreaElement) input.classList.toggle('masked', !show.checked);
      else input.type = show.checked ? 'text' : 'password';
    });
    const toggle = h('label', { className: 'secret-show', htmlFor: show.id }, show, ' Show');
    const read = () => (input.value === '' && !param.required ? undefined : input.value);
    return { key, param, control: input, el: h('div', { className: 'field wide' }, h('label', { htmlFor: id, textContent: labelText }), input, toggle, hint), read };
  }
  let input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  if (param.type === 'enum') input = h('select', { id }, ...param.values!.map((value) => h('option', { value, textContent: param.valueLabels?.[value] ?? (value === '' ? '(leave out)' : value), selected: value === param.default })));
  // A text box shows its default, as a one-line field does, so the visitor sees what the tool will use.
  else if (param.type === 'text') input = h('textarea', { id, spellcheck: false, value: param.default === undefined ? '' : String(param.default) });
  else input = h('input', { id, type: param.type === 'number' ? 'number' : 'text', value: param.default === undefined ? '' : String(param.default) });
  // Without step="any" a number box takes whole numbers only, and the browser refuses 2.5 before the tool sees it.
  if (param.type === 'number') input.setAttribute('step', 'any');
  input.setAttribute('aria-describedby', hint.id);
  if (input instanceof HTMLTextAreaElement) input.addEventListener('input', () => sizeClass(input, input.value));
  // Marked for assistive technology, not checked by the browser: an empty text is a real input for many tools
  // (the hash of nothing), and where it is not, the tool's own message says why better than "fill out this field".
  if (param.required) input.setAttribute('aria-required', 'true');
  // An empty optional number box means "use the default", so it is left out of the call. A one-line field or text
  // box starts out holding its default, so emptying it is a choice: an empty separator, no label, no icons.
  const read = () => (input.value === '' && !param.required && !((param.type === 'string' || param.type === 'text') && param.default !== undefined && param.default !== '') ? undefined : keptText(input));
  const picker = input instanceof HTMLInputElement && param.type === 'string' ? companion(input, key, param, labelText) : undefined;
  return { key, param, control: input, el: h('div', { className: `field${param.type === 'text' ? ' wide' : ''}` }, h('label', { htmlFor: id, textContent: labelText }), picker ? h('div', { className: 'with-picker' }, input, picker) : input, hint), read };
}

/** A button that saves every result file in one ZIP; names used twice get a number (photo.jpg, photo-2.jpg). */
function zipButton(files: FileData[], name: string): HTMLButtonElement {
  const button = h('button', { type: 'button', className: 'btn-ink', textContent: `Download all ${files.length} files (ZIP)` });
  button.addEventListener('click', async () => {
    const { zipSync } = await import('fflate');
    const entries: Record<string, Uint8Array> = {};
    for (const file of files) {
      let path = file.name;
      for (let n = 2; path in entries; n++) path = file.name.replace(/(\.[^./]*)?$/, (ext) => `-${n}${ext}`);
      entries[path] = file.bytes;
    }
    // Pictures, audio and archives are compressed already: stored as they are, the ZIP is made at once.
    const zip = zipSync(entries, { level: 0 });
    const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: 'application/zip' }));
    const link = h('a', { href: url, download: `${name}.zip` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  });
  return button;
}

/** A colour as #rrggbb, read the way the browser reads CSS (navy, rgb(), #abc), or undefined. */
function hexColour(value: string): string | undefined {
  if (!value.trim() || !CSS.supports('color', value)) return undefined;
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return undefined;
  context.fillStyle = '#000000';
  context.fillStyle = value;
  return /^#[0-9a-f]{6}$/i.test(context.fillStyle) ? context.fillStyle : undefined;
}

/**
 * The browser's own picker beside a text field that takes a colour or a date: a swatch that opens the colour
 * chooser, or a calendar. The text box stays, for names, rgb() and "today"; the picker writes into it.
 */
function companion(input: HTMLInputElement, key: string, param: Param, label: string): HTMLInputElement | undefined {
  const name = label.replace(/ \(required\)$/, '');
  const fill = (value: string) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); };
  if (/colou?r$/i.test(key) || /^#[0-9a-f]{3,8}$/i.test(String(param.default ?? ''))) {
    const swatch = h('input', { type: 'color', className: 'swatch-pick', attrs: { 'aria-label': `Pick ${name}` } });
    const sync = () => { const hex = hexColour(input.value); if (hex) swatch.value = hex; };
    sync();
    input.addEventListener('input', sync);
    swatch.addEventListener('input', () => fill(swatch.value));
    return swatch;
  }
  // A plain Gregorian date (not a date and time, not a date in another calendar).
  if (/YYYY-MM-DD|\bISO date\b/.test(param.description) && !/HH|calendar|Sambat/.test(param.description)) {
    const calendar = h('input', { type: 'date', className: 'date-pick', attrs: { 'aria-label': `Choose ${name} on a calendar` } });
    const sync = () => { calendar.value = /^\d{4}-\d{2}-\d{2}$/.test(input.value) ? input.value : ''; };
    sync();
    input.addEventListener('input', sync);
    calendar.addEventListener('change', () => { if (calendar.value) fill(calendar.value); });
    return calendar;
  }
  return undefined;
}

const shellQuote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

/**
 * Mark a box holding very large text. Breaking inside words (overflow-wrap: break-word, which keeps a long hash or
 * base64 line inside its box) costs Chrome seconds on a huge unbroken run: 200,000 characters took 7 s to lay out,
 * 500,000 took 18 s, against 70 ms with ordinary wrapping. Past HUGE_TEXT characters, the box wraps at spaces only.
 */
const HUGE_TEXT = 20_000;
function sizeClass(element: Element | null, text: string): void {
  element?.classList.toggle('huge', text.length > HUGE_TEXT);
}

/**
 * Results past SHOWN_TEXT characters are cut short on the page with a note; Copy result still copies all of it, and
 * the whole text stays on the element as `fullText`. Laying out 250,000 characters of, say, flipped text took Chrome
 * 16 seconds, and nobody reads that much in a box.
 */
const SHOWN_TEXT = 50_000;
/** The agent box shows what a command prints, so a few lines are enough: a whole Base64 photo made the page 17,000 px long. */
const AGENT_TEXT = 1_500;
function shortened(text: string, limit = SHOWN_TEXT): string {
  // A little over is shown whole: hiding the last 36 characters saves nothing and cuts a row in half.
  if (text.length <= limit * 1.1) return text;
  let cut = limit;
  // Cut at the end of a line when one is near, so a table loses whole rows.
  const lineEnd = text.lastIndexOf('\n', limit);
  if (lineEnd > limit * 0.6) cut = lineEnd;
  else if (/[\uDC00-\uDFFF]/.test(text[cut] ?? '')) cut--; // Never split a surrogate pair.
  return `${text.slice(0, cut)}\n\n… and ${(text.length - cut).toLocaleString('en')} more characters, not shown here: Copy result copies all ${text.length.toLocaleString('en')}.`;
}
function showText(element: HTMLElement, text: string, empty?: string): void {
  const shown = shortened(text);
  // An empty result looked like a page that had not finished; say what it means instead (the text itself stays empty).
  element.textContent = text === '' && empty ? empty : shown;
  element.classList.toggle('empty-result', text === '' && Boolean(empty));
  (element as HTMLElement & { fullText?: string }).fullText = text;
  sizeClass(element, shown);
}

/**
 * Prose with a table in it (a tax result: the bands, then a long source note) wraps as a whole, which breaks the
 * table's columns. Each paragraph laid out in columns keeps its lines instead, scrolling sideways on a phone.
 */
function keepTables(element: HTMLElement, text: string): void {
  const runs = layoutRuns(text);
  if (typeof runs === 'string') return;
  element.replaceChildren(...runs.map((run) => h('span', { className: `${run.kept ? 'kept-block' : 'wrap-block'}${/^\n\n/.test(run.text) ? ' gap' : ''}`, textContent: run.text.replace(/^\n+/, '') })));
}

/** A one-line HTML tag to paste into a page (a favicon's <link>): long, and easy to select only part of. */
const PASTE_TAG = /^<(link|meta)\b[^\n]*>$/;

/**
 * Pieces of a result to take on their own: an HTML tag to paste gets its own Copy button, and SVG markup the picture
 * already shows is folded under "Show the SVG code" instead of filling the box. False when the text has neither.
 * The text itself is unchanged: Copy result still copies all of it.
 */
function codePieces(element: HTMLElement, text: string, svgShown: boolean): boolean {
  const lines = text.split('\n');
  const svgAt = svgShown ? lines.findIndex((line) => line.startsWith('<svg')) : -1;
  const svgEnd = svgAt >= 0 ? lines.findIndex((line, i) => i >= svgAt && line.includes('</svg>')) : -1;
  // The SVG is folded only when there is something else to read; a result that is only an SVG stays as it is.
  const fold = svgEnd >= 0 && lines.some((line, i) => (i < svgAt || i > svgEnd) && line.trim() !== '');
  const tags = lines.some((line) => PASTE_TAG.test(line) && line.length > 60);
  if (!fold && !tags) return false;
  const copyButton = (code: string, label: string, name: string) => {
    const button = h('button', { type: 'button', className: 'btn', textContent: label, attrs: { 'aria-label': name } });
    button.addEventListener('click', () => void copyText(code, button));
    return button;
  };
  const parts: HTMLElement[] = [];
  let plainRun: string[] = [];
  const flush = () => {
    // The blank line before a piece is the piece's own margin.
    const run = plainRun.join('\n').replace(/^\n+|\n+$/g, '');
    if (run) parts.push(h('span', { className: 'wrap-block', textContent: run }));
    plainRun = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (fold && i === svgAt) {
      flush();
      const svg = lines.slice(svgAt, svgEnd + 1).join('\n');
      parts.push(h('details', { className: 'code-fold' }, h('summary', { textContent: 'Show the SVG code' }),
        h('code', { className: 'code-piece', textContent: svg }), copyButton(svg, 'Copy SVG code', 'Copy the SVG code')));
      i = svgEnd;
    } else if (PASTE_TAG.test(line) && line.length > 60) {
      flush();
      parts.push(h('span', { className: 'paste-tag' }, h('code', { className: 'code-piece', textContent: line }), copyButton(line, 'Copy', `Copy the ${/^<(\w+)/.exec(line)![1]} tag`)));
    } else plainRun.push(line);
  }
  flush();
  element.replaceChildren(...parts);
  return true;
}

/**
 * A list of long unbroken values, one a line (passwords, keys): wrapped, one cannot tell where each ends, so each
 * sits on its own shaded row.
 */
function tokenRows(element: HTMLElement, text: string): void {
  const lines = text.split('\n');
  if (lines.length < 2 || lines.some((line) => line === '' || /\s/.test(line)) || lines.reduce((most, line) => Math.max(most, line.length), 0) <= 40) return;
  element.replaceChildren(...lines.map((line) => h('span', { className: 'token-row', textContent: line })));
}

/** Longer argument values are shown in the command as read from a file. */
const LONG_ARGUMENT = 500;

export function cliCommand(tool: Tool, args: Args): string {
  const parts = ['npx -y gruntkit', tool.id];
  for (const [key, value] of Object.entries(args)) {
    const flag = `--${key.replace(/(?<=.)[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`;
    if (tool.params[key]?.secret) parts.push(flag, tool.params[key]?.type === 'file' ? "'<your file>'" : `'<your ${humanName(key).toLowerCase()}>'`);
    else if (tool.params[key]?.type === 'file') { for (const file of [value].flat() as FileData[]) parts.push(flag, shellQuote(file.name)); }
    else if (typeof value === 'boolean') { if (value !== (tool.params[key]?.default ?? false)) parts.push(value ? flag : flag.replace('--', '--no-')); }
    else if (String(value) !== String(tool.params[key]?.default ?? '\u0000')) {
      // A long text is shown as read from a file: pasting 500,000 characters into the command made the box take
      // seconds to lay out (one unbroken word wraps slowly), and nobody would type it.
      const text = String(value);
      parts.push(flag, text.length > LONG_ARGUMENT ? `"$(cat ${key}.txt)"` : shellQuote(text));
    }
  }
  return parts.join(' ');
}

/** True when the tool runs as you type: quick, no files in or out, not marked heavy. */
export const runsLive = (tool: Tool): boolean => !takesFiles(tool) && !tool.engine.outputsFiles && !HEAVY.has(tool.id) && tool.category !== 'media';

function starButton(pageId: string, name: string): HTMLButtonElement {
  const button = h('button', { type: 'button', className: 'btn star-btn' });
  let painted = false;
  const paint = () => {
    // The listener goes once the page that held the button is gone.
    if (painted && !button.isConnected) { removeEventListener(CHANGED, paint); return; }
    painted = true;
    const on = isFavourite(pageId);
    button.setAttribute('aria-pressed', String(on));
    button.innerHTML = ICONS.star;
    button.append(on ? 'In favourites' : 'Add to favourites');
    button.title = on ? `Remove ${name} from favourites` : `Add ${name} to favourites`;
  };
  paint();
  button.addEventListener('click', () => toggleFavourite(pageId));
  addEventListener(CHANGED, paint);
  return button;
}

function shareButton(): HTMLButtonElement {
  const button = h('button', { type: 'button', className: 'btn', textContent: 'Share link' });
  button.addEventListener('click', async () => {
    const url = location.origin + location.pathname;
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: document.title, url }); return; } catch { /* fall back to copying */ }
    }
    void copyText(url, button);
  });
  return button;
}

/** The intro, with page ids it mentions (use pdf-digital-sign) as links. */
function lede(pageId: string, blurb: string, toolId: string): HTMLElement {
  const parts: Child[] = [];
  let at = 0;
  for (const match of blurb.matchAll(ID_IN_TEXT)) {
    const id = match[0];
    // The page's own tool under another name (debt-to-income on the DTI page) is not a place to go.
    if (id === pageId || id === toolId || !lookup(id) || lookup(id)?.hub === toolId) continue;
    parts.push(blurb.slice(at, match.index), h('a', { href: `/${id}`, textContent: id }));
    at = match.index! + id.length;
  }
  return h('p', { className: 'lede' }, ...parts, blurb.slice(at));
}

/** Markup the pre-built page shares (views.ts), as nodes: what the page shows is then the same before and after this script runs. */
function shared(html: string): Child {
  if (!html) return '';
  const holder = document.createElement('template');
  holder.innerHTML = html;
  return holder.content;
}

/** The page's heading block. A <div>, as scripts/prerender.ts writes it: the markdown version of a page leaves out <header>. */
function header(pageId: string, name: string, blurb: string, note: Child, toolId = pageId): HTMLElement {
  return h('div', { className: 'tool-head' },
    h('div', { className: 'tool-intro' }, h('h1', { className: 'tool-title', textContent: name }), lede(pageId, blurb, toolId),
      // A tool's or app's own page says what else it is called; a page under another name already is one of those names.
      pageId === toolId ? shared(alsoCalledHtml(lookup(toolId), lookup)) : '', note),
    h('div', { className: 'tool-actions' }, starButton(pageId, name), shareButton()));
}

/** Other tools from the same job group, then the whole section (see related.ts). */
function related(pageId: string, targetId: string): HTMLElement | '' {
  const picked = relatedTools(pageId, targetId, lookup);
  if (!picked) return '';
  const { items: others, section } = picked;
  return h('div', { className: 'related' },
    h('h2', { textContent: 'Related' }),
    h('ul', { className: 'related-list' }, ...others.map((item) => h('li', {}, h('a', { href: `/${item.id}` },
      // The space is not drawn (the link is a flex row); it keeps the name and the id apart as plain text.
      h('span', { className: 'related-name', textContent: lookup(item.id)?.name ?? item.id }), ' ', h('span', { className: 'tid dim', textContent: item.id }))))),
    h('a', { href: `/${section.slug}`, className: 'small-link', textContent: sectionLink(section.heading) }));
}

/** Tile labels a key's name cannot give: short codes in one engine's data. */
const TILE_WORDS: Record<string, Record<string, string>> = {
  'whitespace-show': {
    lf: 'Line breaks (LF)', crlf: 'Windows line breaks (CR LF)', cr: 'Old Mac line breaks (CR)', other: 'Other invisible characters',
    noBreakSpaces: 'No-break spaces', linesWithTrailingWhitespace: 'Lines ending in spaces or tabs',
  },
};

/** A number of seconds as reading-time gives it: "13 s", "2 min 0 s". */
const duration = (seconds: number): string => (seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`);

/**
 * True when the text is only the data written out, one "key: value" line each (characters: 11, longestWord: the):
 * the tiles then say it all, in words.
 */
function onlyData(data: unknown, text: string): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const fields = data as Record<string, unknown>;
  return text.split('\n').every((line) => {
    const m = /^(\w+): (.+)$/.exec(line);
    const value = m ? fields[m[1]!] : undefined;
    return typeof value === 'number' ? /^[-\d.,]+$/.test(m![2]!) : typeof value === 'string' && value === m![2];
  });
}

/**
 * A flat record of numbers (word counts, sizes) shown as large figures beside the text; also a longer record of
 * numbers and short words when the text is nothing but that record.
 */
function tiles(data: unknown, text: string, engineId: string): HTMLElement | '' {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return '';
  const pairs = Object.entries(data);
  const numbers = pairs.length <= 8 && pairs.every(([, value]) => typeof value === 'number' && Number.isFinite(value));
  const record = pairs.length <= 16 && onlyData(data, text) && pairs.every(([, value]) => (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.length > 0 && value.length <= 24));
  if (pairs.length === 0 || !(numbers || record)) return '';
  // Data keys read as words: ltvToCac becomes "LTV to CAC" through the shared acronym list.
  // "charactersNoSpaces" reads "Characters (no spaces)", "bytesUtf8" "UTF-8 bytes", "readingSeconds" "Reading time".
  const label = (key: string) => TILE_WORDS[engineId]?.[key]
    ?? humanName(key.replace(/(?<=[a-z]ing)Seconds$/, 'Time')).replace(/ no spaces$/i, ' (no spaces)').replace(/^Bytes (UTF-\d+)$/, '$1 bytes');
  const shown = (key: string, value: unknown) => (typeof value === 'number' ? (/[a-z]Seconds$/.test(key) ? duration(value) : value.toLocaleString('en')) : String(value));
  return h('div', { className: 'tiles', attrs: { 'aria-hidden': 'true' } },
    ...pairs.map(([key, value]) => {
      const figure = shown(key, value);
      return h('div', { className: 'tile' }, h('span', { className: `tile-value${figure.length > 9 ? ' long' : ''}`, textContent: figure }), h('span', { className: 'tile-label', textContent: label(key) }));
    }));
}

/**
 * Colour swatches for a result that lists colours, one per line (random colours, colours taken from a picture):
 * a hex code alone tells a person nothing about the colour. Each swatch is decoration; the text says the code.
 */
function swatches(text: string): HTMLElement | '' {
  const lines = text.split('\n').filter((line) => line.trim());
  const found = lines.map((line) => /^\s*(?:[\p{L} ]{1,30}:\s*)?(#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|rgba?\([^)]*\)|hsla?\([^)]*\))/iu.exec(line)?.[1]).filter((hex): hex is string => !!hex);
  if (!found.length || found.length * 2 < lines.length || found.length > 64) return '';
  return h('div', { className: 'swatches', attrs: { 'aria-hidden': 'true' } },
    ...found.map((hex) => h('span', { className: 'swatch', title: hex, attrs: { style: `background:${hex}` } }, h('span', { textContent: hex }))));
}

/**
 * A drawing a tool returns as SVG markup in `data.svg` (a plot, a diagram), shown as a picture.
 * It is loaded as an image, so nothing in it can run.
 */
/**
 * The picture of an SVG answer: data.svg, or the text itself when the text is an SVG (the QR code makers
 * answer with the SVG as text, for agents to save). A `payload` in data, the text the code holds, is shown
 * under it so a person can check what a scanner will read.
 */
function diagram(data: unknown, text?: string, saveAs?: string): HTMLElement | '' {
  const fields = data && typeof data === 'object' ? (data as { svg?: unknown; payload?: unknown }) : {};
  const own = typeof fields.svg === 'string' ? fields.svg : undefined;
  // A placeholder given as a data: URI is the same picture.
  const uri = text && /^data:image\/svg\+xml(;charset=[\w-]+)?,/.test(text.trim()) ? (() => { try { return decodeURIComponent(text.trim().slice(text.indexOf(',') + 1)); } catch { return undefined; } })() : undefined;
  const svg = own ?? uri ?? (text?.trimStart().replace(/^<\?xml[^>]*\?>\s*/, '').startsWith('<svg') ? text.trim() : undefined);
  if (!svg || !svg.replace(/^<\?xml[^>]*\?>\s*/, '').startsWith('<svg')) return '';
  const title = /<title>([^<]*)<\/title>/.exec(svg)?.[1] ?? 'Diagram';
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const img = h('img', { className: 'result-diagram', src, alt: title.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') });
  const actions: HTMLElement[] = [];
  // An animation plays once when shown: Replay shows it again, to compare timings.
  if (/@keyframes|<animate/.test(svg)) {
    const replay = h('button', { type: 'button', className: 'btn', textContent: 'Replay' });
    replay.addEventListener('click', () => { img.src = ''; img.src = src; });
    actions.push(replay);
  }
  // A picture with no file of its own (a word cloud, a placeholder) can still be saved, as SVG or PNG.
  if (saveAs) {
    const blob = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    actions.push(h('a', { href: blob, download: `${saveAs}.svg`, className: 'btn', textContent: `Download ${saveAs}.svg` }));
    const png = h('button', { type: 'button', className: 'btn', textContent: 'Download PNG' });
    png.addEventListener('click', () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
      canvas.getContext('2d')!.drawImage(img, 0, 0);
      canvas.toBlob((made) => {
        if (!made) return;
        const url = URL.createObjectURL(made);
        h('a', { href: url, download: `${saveAs}.png` }).click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }, 'image/png');
    });
    actions.push(png);
  }
  const row = actions.length ? h('div', { className: 'actions' }, ...actions) : '';
  if (typeof fields.payload !== 'string' || !fields.payload) return row ? h('div', { className: 'result-diagram-box' }, img, row) : img;
  return h('div', { className: 'result-diagram-box' }, img, row,
    h('p', { className: 'hint', textContent: 'The code holds this text:' }),
    h('pre', { className: 'output-text keep-lines payload', textContent: fields.payload, tabIndex: 0, attrs: { 'aria-label': 'Text in the code' } }));
}

/**
 * A text file's contents. Text that is not valid UTF-8 is almost always an older Windows export (Excel's CSV
 * among them), so it is read as Windows-1252 rather than turned into replacement characters.
 */
async function readText(file: Blob): Promise<{ text: string; legacy: boolean }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), legacy: false };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), legacy: true };
  }
}

/** Text tools whose files go to a sibling tool: where Open file sends someone who picked a binary file. */
const FILE_TOOLS: Record<string, { id: string; name: string }> = {
  'hash-generator': { id: 'file-hash', name: 'File Hash' },
  'base64-encode': { id: 'file-to-base64', name: 'File to Base64' },
};

/** A picture of a result; formats the browser cannot show (TGA, DDS, PSD) get a note instead of a broken icon. */
function resultPicture(url: string, name: string, crisp?: boolean): HTMLElement {
  const img = h('img', { src: url, alt: `Preview of ${name}`, className: crisp ? 'crisp' : '' });
  // A very tall picture (PDF pages stacked into one image) shrunk to fit is a thin strip: shown at the panel's
  // width instead, in a box that scrolls down.
  img.addEventListener('load', () => {
    if (img.naturalHeight > img.naturalWidth * 3 && img.naturalWidth > 200) img.replaceWith(h('div', { className: 'tall-picture', tabIndex: 0, attrs: { role: 'region', 'aria-label': `Picture: ${name}` } }, img));
  }, { once: true });
  img.addEventListener('error', () => img.replaceWith(h('p', { className: 'hint', textContent: `Browsers cannot show ${name.split('.').pop()?.toUpperCase() ?? 'this'} pictures, so there is no preview; the download is fine.` })), { once: true });
  return img;
}

/**
 * A drawing at its own size, scrolling sideways when it is wider than the panel: a railroad diagram or a wide
 * chart shrunk to fit cannot be read. Its alt text is the drawing's own title when it has one.
 */
function svgPicture(url: string, file: FileData): HTMLElement {
  const head = new TextDecoder().decode(file.bytes.subarray(0, 4096));
  const title = /<title>([^<]*)<\/title>/.exec(head)?.[1];
  const img = resultPicture(url, file.name);
  if (title) img.setAttribute('alt', title.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
  // A picture taller than the box (a 1080x1920 story overlay) is shrunk to fit: scrolled, only a corner shows.
  const svgTag = /<svg\b[^>]*>/.exec(head)?.[0] ?? '';
  const box = /viewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(svgTag);
  const height = Number(/\sheight="([\d.]+)(px)?"/.exec(svgTag)?.[1] ?? box?.[2] ?? 0);
  const width = Number(/\swidth="([\d.]+)(px)?"/.exec(svgTag)?.[1] ?? box?.[1] ?? 0);
  // So is one about as wide as it is tall (a QR code): only a wide drawing has text that shrinking makes unreadable.
  const fit = height > 520 || (width > 0 && height > 0 && width < height * 1.5);
  return h('div', { className: `svg-picture${fit ? ' fit' : ''}`, tabIndex: 0, attrs: { role: 'region', 'aria-label': `Picture: ${file.name}` } }, img);
}

/**
 * Code keeps its own line breaks: a wrapped line would start at the left edge under deeply indented code. Long
 * lines scroll sideways instead. Minified code is one long line, so minifiers still wrap.
 */
const CODE_RESULT = /^(css|graphql|html|js|json|sql|typescript|xml|yaml)-(formatter|beautifier|format)$|^ts-to-js$|-to-jsx$|^graphql-to-typescript$|^json-to-(typescript|zod|go|rust|python|pydantic|java|kotlin|swift|csharp|dart|php)$/;
const keepsLines = (tool: Tool, pageId: string) => !!tool.engine.display?.pre || CODE_RESULT.test(pageId) || CODE_RESULT.test(tool.id);

/** Engines whose PDF or STL gets a picture of how it will print, drawn on the page (print-preview.ts). */
const PRINT_PREVIEWS = new Set(['photo-print-layout', 'poster-tile-print', 'lithophane']);

/** A drawing the result also offers as an SVG file is shown once, as the file's preview. */
function sameAsFile(result: { data?: unknown; text: string; files?: FileData[] }): boolean {
  const own = (result.data as { svg?: unknown } | undefined)?.svg;
  const drawn = typeof own === 'string' ? own : result.text;
  // A drawing handed back in the data (a quote card's SVG) beside its own picture file (the PNG) is the same
  // picture: the file's preview shows it.
  if (typeof own === 'string' && (result.files ?? []).some((f) => /\.(png|jpe?g|webp|gif|avif)$/i.test(f.name))) return true;
  return (result.files ?? []).some((f) => /\.svg$/i.test(f.name) && new TextDecoder().decode(f.bytes).trim() === drawn.trim());
}

export function renderTool(main: HTMLElement, tool: Tool, alias?: Alias): () => void {
  const pageId = alias?.id ?? tool.id;
  const name = alias?.name ?? tool.name;
  const live = runsLive(tool);
  // Options that send something over the network are not on the form, which runs as you type;
  // the page offers them as a button of their own (see extras below). Options for agents only stay off too.
  const fields = Object.entries(tool.params).filter(([, param]) => !param.online && !param.agentOnly).map(([key, param]) => field(key, param, alias?.preset?.[key], tool.params));
  // File tools that take many files (sizes, duplicates, renaming) can take a whole folder, subfolders included.
  for (const f of fields) {
    if (tool.category !== 'files' || f.param.type !== 'file' || !f.param.multiple) continue;
    const folder = h('input', { type: 'file', className: 'vh', tabIndex: -1, multiple: true, attrs: { webkitdirectory: '', 'aria-label': 'Choose a folder' } });
    const choose = h('button', { type: 'button', className: 'link-btn', textContent: 'Choose a folder instead' });
    choose.addEventListener('click', () => folder.click());
    folder.addEventListener('change', () => {
      const input = f.control as HTMLInputElement;
      input.files = folder.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      folder.value = '';
    });
    f.control.after(h('span', { className: 'field-open' }, choose, folder));
  }
  // Fields that do nothing for the current choice (a circle needs no width, extract mode no archive name) are
  // hidden, and left out of the call so the tool uses its own default.
  for (const f of fields) {
    const when = fieldCondition(f.key, f.param, tool.params);
    const choice = when && 'on' in when ? fields.find((other) => other.key === when.on)?.control : undefined;
    if (!when || ('on' in when && !choice)) continue;
    const applies = () => 'never' in when ? false
      : when.show ? when.show.includes(choice!.value) : !when.hide!.includes(choice!.value);
    const read = f.read;
    f.read = () => (applies() ? read() : undefined);
    const paint = () => { f.el.hidden = !applies(); };
    paint();
    choice?.addEventListener('change', paint);
  }

  const status = h('span', { className: 'status', textContent: live ? 'Type to see the result' : 'No output yet', attrs: { role: 'status' } });
  // Shown while a download or model run that can be stopped is under way (the AI tools send a cancel with their news).
  const stop = h('button', { type: 'button', className: 'link-btn stop-run', textContent: 'Cancel', hidden: true });
  let cancelRun: (() => void) | undefined;
  stop.addEventListener('click', () => { cancelRun?.(); stop.hidden = true; });
  const bar = h('div', { className: 'pane-head bar' }, h('span', { className: 'eyebrow', textContent: 'Result' }), status, stop);
  const tileBox = h('div');
  const outputText = h('pre', { className: `output-text${keepsLines(tool, pageId) ? ' keep-lines' : ''}${tool.engine.display?.sans ? ' sans-text' : ''}`, tabIndex: 0, attrs: { 'aria-label': 'Output' } });
  const downloads = h('ul', { className: 'downloads' });
  const copyResult = h('button', { type: 'button', className: 'btn-ink', textContent: 'Copy result', disabled: true });
  const copyJson = h('button', { type: 'button', className: 'btn', textContent: 'Copy as JSON', disabled: true });
  // Code a result carries beside its text (a sprite sheet's CSS, a layout's HTML) can be copied on its own.
  const copyParts = h('span', { className: 'copy-parts' });
  const showCopyParts = (result?: { text: string; data?: unknown }) => {
    const data = (result?.data ?? {}) as Record<string, unknown>;
    copyParts.replaceChildren(...([['css', 'Copy CSS', /[{:]/], ['html', 'Copy HTML', /</]] as const).flatMap(([key, label, looks]) => {
      const code = data[key];
      if (typeof code !== 'string' || !looks.test(code) || code.trim() === result!.text.trim()) return [];
      const button = h('button', { type: 'button', className: 'btn', textContent: label });
      button.addEventListener('click', () => void copyText(code, button));
      return [button];
    }));
  };
  let last: { text: string; data?: unknown; input?: unknown } | undefined;
  copyResult.addEventListener('click', () => void copyText(last?.text ?? '', copyResult));
  copyJson.addEventListener('click', () => void copyText(JSON.stringify({ ok: true, tool: tool.id, text: last?.text ?? '', ...(last?.data === undefined ? {} : { data: last.data }) }, null, 2), copyJson));

  // The same call for an agent: a worked example from the page until the visitor runs it.
  const example = (details && detailsPath === pageId ? details.dataset.first : undefined) ?? `$ npx -y gruntkit describe ${alias?.preset ? alias.id : tool.id}`;
  const agentCode = h('code', { textContent: example });
  // A laid-out answer in the agent box (a times table, a two-column list) keeps its lines like the result does.
  const agentLayout = () => {
    const text = agentCode.textContent ?? '';
    const keep = keepsLines(tool, pageId) || layoutRuns(text.slice(text.indexOf('\n') + 1)) === 'keep';
    agentCode.parentElement?.classList.toggle('keep-lines', keep);
    if (!keep) keepTables(agentCode, text);
  };

  let objectUrls: string[] = [];
  /** `original`: the input picture, shown first to compare with (see Engine.display.original); it has no download. */
  const showFiles = (files: FileData[], original?: FileData) => {
    for (const url of objectUrls) URL.revokeObjectURL(url);
    objectUrls = [];
    // Versions of one picture sit side by side, each with its caption, so they can be compared.
    downloads.classList.toggle('compare', !!original && files.length > 0);
    const before = original && files.length ? (() => {
      const url = URL.createObjectURL(new Blob([original.bytes as BlobPart], { type: original.type }));
      objectUrls.push(url);
      return h('li', {}, h('p', { className: 'file-caption', textContent: 'Original' }), resultPicture(url, original.name));
    })() : '';
    // A drawing format browsers can't show (DXF) beside one they can (its SVG) needs no "no preview" note.
    const showable = (type: string) => /^image\/(png|jpeg|gif|webp|avif|bmp|svg\+xml|x-icon|vnd\.microsoft\.icon)$/.test(type);
    const shownElsewhere = files.some((file) => showable(file.type));
    // Many files (a split PDF, a favicon set) can be saved in one go, as a ZIP.
    const all = files.length >= 3 ? h('li', { className: 'download-all' }, zipButton(files, pageId)) : '';
    downloads.replaceChildren(all, before, ...files.map((file) => {
      const url = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: file.type }));
      objectUrls.push(url);
      // Decimal units, as the tools' own results give sizes (735.1 kB is 735,100 bytes).
      const n = file.bytes.length;
      const size = n < 1000 ? `${n} B` : n < 1e6 ? `${(n / 1000).toFixed(1)} kB` : `${(n / 1e6).toFixed(1)} MB`;
      const picture = file.type === 'image/svg+xml' ? svgPicture(url, file) : file.type.startsWith('image/') && (showable(file.type) || !shownElsewhere) && resultPicture(url, file.name, tool.engine.display?.crisp);
      const sizeNote = h('span', { className: 'hint', textContent: size });
      // A picture says its size in pixels; a tiny one (a 16 px icon) is drawn larger with square pixels, so it can be seen.
      const img = picture instanceof HTMLImageElement ? picture : picture ? picture.querySelector('img') : null;
      img?.addEventListener('load', () => {
        sizeNote.textContent = `${img.naturalWidth} × ${img.naturalHeight} px, ${size}`;
        if (img.naturalWidth <= 64 && img.naturalHeight <= 64 && file.type !== 'image/svg+xml') img.classList.add('tiny');
      }, { once: true });
      if (file.caption && img) img.alt = file.caption;
      return h('li', {},
        file.caption ? h('p', { className: 'file-caption', textContent: file.caption }) : '',
        picture,
        // Browsers can't play MIDI (it is notes, not sound), so it gets no player.
        file.type.startsWith('audio/') && !/midi/.test(file.type) && h('audio', { src: url, controls: true, preload: 'metadata' }),
        file.type.startsWith('video/') && h('video', { src: url, controls: true, preload: 'metadata', muted: true }),
        h('a', { href: url, download: file.name, className: 'btn', textContent: `Download ${file.name}` }),
        sizeNote,
      );
    }));
  };

  const readArgs = async (): Promise<Args> => {
    const pairs = await Promise.all(fields.map(async (f) => [f.key, await f.read()] as const));
    const args: Args = Object.fromEntries(pairs.filter(([, value]) => value !== undefined));
    // A tool that names its download after its input (subtitles) gets the name of the file opened into the box.
    if (openedName && tool.params.name?.agentOnly && tool.params.name.type === 'string') args.name = openedName;
    return args;
  };

  // A picture of what a print tool's PDF or STL will look like (see print-preview.ts).
  const printBox = h('div');
  // A tool's own view of its result, loaded only on its page: the email signature's preview.
  const preview = h('div');
  let showPreview: ((data: unknown) => void) | undefined;
  if (tool.id === 'email-signature-generator') {
    void import('./signature-preview.ts').then(({ signaturePreview }) => {
      const view = signaturePreview();
      preview.replaceChildren(view.el);
      showPreview = view.update;
      view.update(last?.data);
    });
  }
  // The syntax highlighter's HTML is meant to be pasted into mail, documents and slides: show it coloured, and
  // copy it as formatted text (with the plain code alongside) as well as the HTML source the result box copies.
  if (tool.id === 'syntax-highlighter') {
    void import('./signature-preview.ts').then(({ signaturePreview }) => {
      const view = signaturePreview({
        region: 'Highlighted code preview',
        copy: 'Copy formatted code',
        hint: 'Copy formatted code, then paste it into an email, a document or a slide. Copy result gives the HTML source, for a blog editor\'s HTML view.',
      });
      preview.replaceChildren(view.el);
      showPreview = (data) => view.update(last && data ? { html: last.text, plainText: typeof last.input === 'string' ? last.input : '' } : undefined);
      showPreview(last?.data);
    });
  }
  // Markdown to HTML also shows the page it makes, in a frame that may run no scripts and reach nothing of this
  // site (an empty sandbox), so raw HTML in the Markdown can't act on the page.
  // The WhatsApp formatter's preview mode makes HTML too, shown the same way.
  const htmlPreview = tool.id === 'markdown-to-html' || tool.id === 'whatsapp-text-formatter';
  if (htmlPreview) {
    const frame = h('iframe', { className: 'html-preview', title: 'Rendered preview', attrs: { sandbox: '', referrerpolicy: 'no-referrer' } }) as HTMLIFrameElement;
    const box = h('div', { className: 'html-preview-box' }, h('p', { className: 'hint', textContent: 'Rendered preview' }), frame);
    // Called with undefined after an error, when last is cleared too.
    showPreview = () => {
      box.hidden = !last || (tool.id !== 'markdown-to-html' && !/^\s*</.test(last.text));
      if (!box.hidden) frame.srcdoc = `<!doctype html><meta charset="utf-8"><style>body{font:15px/1.5 system-ui,sans-serif;margin:12px;color:#222;background:#fff}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}pre{background:#f4f4f4;padding:8px;overflow:auto}</style>${last!.text}`;
    };
    box.hidden = true;
    preview.replaceChildren(box);
  }
  // A thread is posted one post at a time: each gets its own Copy button.
  // Results that are a list of things to paste elsewhere (each fancy style, each symbol) get a Copy for each one,
  // so a person need not select part of a line.
  if (tool.id === 'fancy-text-generator' || tool.id === 'symbol-search') {
    const symbols = tool.id === 'symbol-search';
    const list = h('ul', { className: symbols ? 'symbol-grid' : 'copy-rows' });
    showPreview = () => {
      const lines = last ? last.text.split('\n') : [];
      const items = symbols
        ? lines.map((line) => line.split('\t')).filter((parts) => parts.length >= 3 && parts[0]!.length <= 8)
          .map(([text, code, ...rest]) => ({ text: text!, label: rest.join(' '), code: code! }))
        : lines.map((line) => /^([a-z][a-z-]*): (.+)$/.exec(line)).filter((m): m is RegExpExecArray => !!m)
          .map((m) => ({ text: m[2]!, label: m[1]!.replace(/-/g, ' '), code: '' }));
      // A single style (the bold page) is already one line to copy.
      list.replaceChildren(...(items.length > 1 || symbols ? items : []).map((item) => {
        const copy = h('button', { type: 'button', className: symbols ? 'symbol-btn' : 'btn', title: item.code ? `${item.code} ${item.label}` : '',
          attrs: { 'aria-label': `Copy ${item.label}${symbols ? ` (${item.text})` : ''}` } },
        symbols ? h('span', { className: 'symbol-char', textContent: item.text }) : 'Copy',
        symbols ? h('span', { className: 'symbol-name', textContent: item.label }) : '');
        copy.addEventListener('click', () => void copyText(item.text, copy));
        return symbols ? h('li', {}, copy) : h('li', {}, h('span', { className: 'copy-label', textContent: item.label }), h('span', { className: 'copy-text', textContent: item.text }), copy);
      }));
      list.hidden = list.childElementCount === 0;
      // The symbols are shown as buttons; their lines (code points and names) are still what Copy result copies.
      outputText.hidden = !list.hidden;
    };
    list.hidden = true;
    preview.replaceChildren(list);
  }
  if (tool.id === 'thread-splitter') {
    const list = h('ol', { className: 'thread-posts' });
    showPreview = (data) => {
      const posts = (data as { posts?: { text?: unknown }[] } | undefined)?.posts;
      list.replaceChildren(...(Array.isArray(posts) ? posts : []).map((post, i) => {
        const text = typeof post?.text === 'string' ? post.text : '';
        const copy = h('button', { type: 'button', className: 'btn', textContent: `Copy post ${i + 1}` });
        copy.addEventListener('click', () => void copyText(text, copy));
        return h('li', {}, h('p', { className: 'thread-post', textContent: text }), copy);
      }));
      list.hidden = list.childElementCount === 0;
    };
    list.hidden = true;
    preview.replaceChildren(list);
  }
  // The grammar and spell checkers mark each problem in the text, with buttons that fix it.
  const proofreadInput = fields.find((f) => f.key === 'input')?.control;
  if ((tool.id === 'grammar-checker' || tool.id === 'spell-checker') && proofreadInput instanceof HTMLTextAreaElement) {
    void import('./proofread.ts').then(({ proofreadView }) => {
      // Typing re-runs live tools; the grammar checker has a Run button, so it is run here.
      const view = proofreadView(proofreadInput, () => { if (!live) void run(); });
      preview.replaceChildren(view.el);
      showPreview = view.update;
      view.update(last?.data);
    });
  }

  // Whether the tool gives a new value on each run (a password, a UUID): found by running it twice once. A random
  // result gets a Generate again button, and the agent box does not repeat a secret the agent would not get anyway.
  let random: boolean | undefined;
  const again = h('button', { type: 'button', className: 'btn-fill', textContent: 'Generate again', hidden: true });
  again.addEventListener('click', () => void run());
  // A seed given makes a random tool repeatable (the same worksheet each time): no "new value" note, no Generate again.
  const seeded = (args: Args) => Object.entries(args).some(([key, value]) => /^seed$/i.test(key) && value !== undefined && value !== '');
  const agentText = (args: Args, text: string) => (random && !seeded(args)) || /PRIVATE KEY( BLOCK)?-----/.test(text)
    ? `$ ${cliCommand(tool, args)}\n${random ? '(prints a new random value each time it runs)' : '(prints a new key pair)'}`
    : `$ ${cliCommand(tool, args)}\n${shortened(text, AGENT_TEXT)}`;
  const checkRandom = async (args: Args, text: string) => {
    // Pages with a Run button already make a new value on each run; only a new key needs the agent box quiet.
    if (random !== undefined || !live) return;
    random = false;
    // Two runs with the clock held still: a tool reading the time ("now") gives the same text both times, while a
    // random one still differs.
    const still = async (): Promise<string> => {
      const Real = Date;
      const at = Real.now();
      class Fixed extends Real {
        constructor(...given: unknown[]) { if (given.length) super(...(given as [number])); else super(at); }
        static override now() { return at; }
      }
      globalThis.Date = Fixed as DateConstructor;
      try { return (await runTool(tool, args, browserPlatform)).text; } finally { globalThis.Date = Real; }
    };
    try { random = text !== undefined && (await still()) !== (await still()); } catch { random = false; }
    again.hidden = !random || seeded(args);
    if (random && last) { agentCode.textContent = agentText(args, last.text); sizeClass(agentCode.parentElement, agentCode.textContent); agentLayout(); }
  };
  // A TOTP code for "now" changes every period: it is worked out again each second while it is on screen.
  let tick: ReturnType<typeof setInterval> | undefined;

  let runs = 0;
  async function run() {
    const turn = ++runs;
    const args = await readArgs();
    // Media tools report FFmpeg's download and start-up here (see media.ts).
    // A long run (a video re-encoding) counts the time it has taken, so it does not look stuck.
    let said = 'Working…';
    const started = performance.now();
    const clock = setInterval(() => {
      if (turn !== runs) return clearInterval(clock);
      const seconds = Math.round((performance.now() - started) / 1000);
      if (seconds >= 5 && /^Working/.test(said)) status.textContent = `Working… ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    }, 1000);
    const onMedia = (event: Event) => {
      if (turn !== runs) return;
      const news = (event as CustomEvent<{ text: string; cancel?: () => void }>).detail;
      said = news.text;
      status.textContent = news.text;
      cancelRun = news.cancel;
      stop.hidden = !news.cancel;
    };
    addEventListener('gruntkit:media', onMedia);
    try {
      status.textContent = 'Working…';
      const result = await runTool(tool, args, browserPlatform).finally(() => {
        removeEventListener('gruntkit:media', onMedia);
        clearInterval(clock);
        if (turn === runs) { stop.hidden = true; cancelRun = undefined; }
      });
      if (turn !== runs) return; // A newer run has started.
      last = { text: result.text, data: result.data, input: args.input };
      showText(outputText, result.text, result.files?.length ? undefined : 'Nothing to show: the result is empty (nothing was found, or there was nothing to work on).');
      outputText.classList.toggle('keep-lines', keepsLines(tool, pageId) || layoutRuns(result.text) === 'keep');
      // Laid-out text too wide for the side pane (a worksheet's columns) takes the full width under the input.
      const kept = outputText.classList.contains('keep-lines');
      if (!kept && shortened(result.text) === result.text) keepTables(outputText, result.text);
      // A diff's added and removed lines are tinted (the + and - stay, for copying and for colour-blind readers).
      if (tool.engine.id === 'text-diff' && shortened(result.text) === result.text) {
        outputText.replaceChildren(...result.text.split('\n').flatMap((line, i) => [i ? '\n' : '',
          /^[+-] /.test(line) ? h('span', { className: line[0] === '+' ? 'diff-add' : 'diff-del', textContent: line }) : line]));
      }
      const plain = !kept && outputText.childElementCount === 0 && shortened(result.text) === result.text;
      const svgShown = (result.files ?? []).some((file) => file.type === 'image/svg+xml') || typeof (result.data as { svg?: unknown } | undefined)?.svg === 'string';
      if (plain && !codePieces(outputText, result.text, svgShown)) tokenRows(outputText, result.text);
      // Stacked accents (glitch text) need a font that has them; the monospace one draws empty boxes.
      const stacked = /[\u0300-\u036f\u0489]{3}/.test(result.text);
      outputText.classList.toggle('sans-text', !!tool.engine.display?.sans || stacked);
      agentCode.parentElement?.classList.toggle('sans-text', !!tool.engine.display?.sans || stacked);
      // The widest line kept whole: all of them, or those of the tables among prose.
      const layout = layoutRuns(result.text);
      const keptText = kept ? result.text : Array.isArray(layout) ? layout.filter((run) => run.kept).map((run) => run.text).join('\n') : '';
      const widest = keptText.split('\n').reduce((most, line) => Math.max(most, line.length), 0); // no spread: 200,000 lines overflow the stack
      // So does a wide chart (a currency chart 760 wide): squeezed into the side pane its labels can't be read.
      const svg = (result.data as { svg?: unknown } | undefined)?.svg;
      const box = typeof svg === 'string' ? /viewBox="[\d.\s-]+?\s([\d.]+)\s+([\d.]+)"/.exec(svg) : null;
      const wideChart = !!box && Number(box[1]) > 600 && Number(box[1]) > Number(box[2]);
      outputText.closest('.workbench')?.classList.toggle('wide-out', widest > 52 || wideChart);
      const tileView = tiles(result.data, result.text, tool.engine.id);
      // Text that only repeats the tiles' figures (characters: 11, words: 2) is not shown twice; Copy result still
      // copies it, and the tiles are then what a screen reader reads.
      const repeats = !!tileView && onlyData(result.data, result.text);
      if (tileView && repeats) tileView.removeAttribute('aria-hidden');
      outputText.hidden = repeats;
      tileBox.replaceChildren(result.note ? h('p', { className: 'result-note', textContent: result.note }) : '', tileView, swatches(result.text), sameAsFile(result) ? '' : diagram(result.data, result.text, result.files?.length ? undefined : pageId));
      const input = args.input as FileData | undefined;
      showFiles(result.files ?? [], tool.engine.display?.original && input?.bytes && input.type.startsWith('image/') ? input : undefined);
      showCopyParts(result);
      showPreview?.(result.data);
      printBox.replaceChildren();
      if (PRINT_PREVIEWS.has(tool.engine.id)) {
        void import('./print-preview.ts').then(({ printPreview }) => printPreview(tool.engine.id, args, result))
          .then((view) => { if (turn === runs && view) printBox.replaceChildren(view); });
      }
      status.textContent = 'Done';
      bar.dataset.state = 'ok';
      copyResult.disabled = copyJson.disabled = false;
      again.hidden = !random || seeded(args);
      agentCode.textContent = agentText(args, result.text);
      sizeClass(agentCode.parentElement, agentCode.textContent); agentLayout();
      void checkRandom(args, result.text);
      if (tool.id === 'totp-generator') {
        clearInterval(tick);
        if (args.time === undefined) tick = setInterval(() => { if (document.contains(outputText)) { if (!document.hidden) void run(); } else clearInterval(tick); }, 1000);
      }
    } catch (error) {
      // A bug rather than a refusal still ends the run: show it as an error instead of "Working…" forever.
      if (!(error instanceof ToolError)) console.error(error);
      const message = error instanceof ToolError ? forPeople(error.message, tool.params) : unexpectedMessage(tool.id, error);
      if (turn !== runs) return;
      last = undefined;
      showText(outputText, error instanceof ParamError ? fieldProblem(error) : message);
      outputText.hidden = false;
      tileBox.replaceChildren();
      showFiles([]);
      showCopyParts();
      printBox.replaceChildren();
      showPreview?.(undefined);
      status.textContent = 'Error';
      bar.dataset.state = 'error';
      copyResult.disabled = copyJson.disabled = true;
      // A refusal is the same on the command line; a missing browser download or capability is not, so the
      // agent box then shows only the command.
      // The run on opening, before anything is typed, leaves the worked example in place: a refusal of the
      // empty form is no example of how to call the tool.
      if (!touched) return;
      agentCode.textContent = error instanceof UnsupportedError ? `$ ${cliCommand(tool, args)}` : `$ ${cliCommand(tool, args)}\n${message}`;
      sizeClass(agentCode.parentElement, agentCode.textContent); agentLayout();
    }
  }

  // A refusal of one field, said about the field as the form shows it: no tool id in front, and an empty box asks
  // for a value rather than saying it is not a number.
  const fieldProblem = (error: ParamError): string => {
    const param = tool.params[error.key];
    const label = `“${param?.label ?? humanName(error.key)}”`;
    if (error.empty) return param?.type === 'file' ? `Choose a file for ${label}.` : `Enter a value for ${label}.`;
    const text = forPeople(error.message.replace(`${tool.id}: `, ''), tool.params);
    return text.charAt(0).toUpperCase() + text.slice(1);
  };

  const ready = () => fields.every((f) => !f.param.required || f.param.type === 'file' || f.control.value !== '');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    clearTimeout(timer);
    if (!ready()) {
      runs++;
      status.textContent = 'Type to see the result';
      delete bar.dataset.state;
      return;
    }
    timer = setTimeout(() => void run(), 200);
  };

  const form = h('form', { className: 'tool-form' }, ...fields.map((f) => f.el),
    live ? h('div', { className: 'actions' }, again) : h('div', { className: 'actions' }, h('button', { type: 'submit', className: 'btn-fill', textContent: 'Run' })));
  let touched = false;
  for (const type of ['input', 'change', 'submit']) form.addEventListener(type, () => { touched = true; });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    // Typing waits for the required fields (see schedule); submitting with Enter is a request to run as things are,
    // empty fields included: the hash of an empty text is a real answer, and a refusal says what is missing.
    clearTimeout(timer);
    void run();
  });
  if (live) {
    form.addEventListener('input', schedule);
    form.addEventListener('change', schedule);
  }

  // A tool's own extra action, loaded only on its page: the password checker's breach check.
  const extras = h('div', { className: 'tool-extras' });
  if (tool.id === 'password-strength-checker') {
    const password = fields.find((f) => f.key === 'password');
    void import('./breach-check.ts').then(({ breachCheck }) => extras.replaceChildren(breachCheck(() => password?.control.value ?? '', form)));
  }
  // A picture to click or drag on goes right under its file field, not below every other field and the Run button.
  const underPicture = (file: HTMLInputElement, picker: HTMLElement) => {
    const field = file.closest('.field');
    if (field) { extras.replaceChildren(); field.after(picker); } else extras.replaceChildren(picker);
  };
  // The colour picker also takes a click on the picture itself.
  const control = (key: string) => fields.find((f) => f.key === key)?.control as HTMLInputElement | undefined;
  const [pickFile, pickX, pickY] = [control('input'), control('x'), control('y')];
  if (tool.engine.id === 'compose-pixel-color' && pickFile && pickX && pickY) {
    void import('./color-pick.ts').then(({ pixelPicker }) => underPicture(pickFile, pixelPicker({ file: pickFile, x: pickX, y: pickY, form })));
  }

  // Tools that take areas of a picture as pixel numbers let the visitor drag them on the picture instead.
  const picture = fields.find((f) => f.key === 'input' && f.param.type === 'file' && !f.param.multiple)?.control as HTMLInputElement | undefined;
  const regionsBox = fields.find((f) => f.key === 'regions' && (f.param.type === 'text' || f.param.type === 'string'))?.control as HTMLTextAreaElement | undefined;
  const [cropX, cropY, cropW, cropH] = [control('x'), control('y'), control('width'), control('height')];
  if (picture && regionsBox) void import('./region-pick.ts').then(({ regionPicker }) => underPicture(picture, regionPicker({ file: picture, regions: regionsBox })));
  else if (picture && tool.engine.id === tool.id && /^(image|batch)-crop$/.test(tool.id) && cropX && cropY && cropW && cropH) {
    void import('./region-pick.ts').then(({ regionPicker }) => underPicture(picture, regionPicker({ file: picture, rect: { x: cropX, y: cropY, width: cropW, height: cropH } })));
  }

  // The user-agent parser can read this browser's own User-Agent.
  const uaBox = control('input');
  if (tool.engine.id === 'user-agent' && uaBox) {
    const mine = h('button', { type: 'button', className: 'btn', textContent: 'Use my browser' });
    mine.addEventListener('click', () => putText(uaBox, navigator.userAgent));
    extras.replaceChildren(mine);
  }
  // A reference pasted into Word or Google Docs keeps its italics when it is copied as formatted text.
  if (tool.engine.id === 'citation' && tool.params.format) {
    const rich = h('button', { type: 'button', className: 'btn', textContent: 'Copy with italics (for Word or Docs)' });
    rich.addEventListener('click', async () => {
      try {
        const { text: html } = await runTool(tool, { ...(await readArgs()), format: 'html' }, browserPlatform);
        const { text: plain } = await runTool(tool, { ...(await readArgs()), format: 'text' }, browserPlatform);
        await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([plain], { type: 'text/plain' }) })]);
        rich.textContent = 'Copied';
      } catch {
        rich.textContent = 'Could not copy: fill in the form first';
      }
      setTimeout(() => { rich.textContent = 'Copy with italics (for Word or Docs)'; }, 2000);
    });
    extras.replaceChildren(rich);
  }
  // Tap tempo: each press writes the seconds since the first into the taps field.
  const taps = control('taps');
  if (tool.engine.id === 'bpm-detect' && taps) {
    let start = 0;
    let last = 0;
    const tap = h('button', { type: 'button', className: 'btn', textContent: 'Tap the beat' });
    const reset = h('button', { type: 'button', className: 'link-btn', textContent: 'Start again' });
    const said = h('span', { className: 'hint', attrs: { 'aria-live': 'polite' } });
    tap.addEventListener('click', () => {
      const now = performance.now();
      // A pause of over 3 seconds starts a new run of taps.
      if (!start || now - last > 3000) { start = now; taps.value = ''; }
      last = now;
      taps.value = [taps.value, ((now - start) / 1000).toFixed(2)].filter(Boolean).join(', ');
      taps.dispatchEvent(new Event('input', { bubbles: true }));
      const count = taps.value.split(',').length;
      said.textContent = count < 4 ? `${count} tap${count > 1 ? 's' : ''}: keep going (at least 4).` : `${count} taps. Press Run, or keep tapping.`;
    });
    reset.addEventListener('click', () => { start = 0; taps.value = ''; said.textContent = ''; });
    extras.replaceChildren(h('div', { className: 'actions' }, tap, reset, said));
  }

  // The sun tools can fill in the visitor's position, only when they press the button.
  const placeControl = control('place');
  if (tool.engine.id === 'sun-times' && placeControl) {
    void import('./geo-button.ts').then(({ geoButton }) => extras.replaceChildren(geoButton(placeControl)));
  }

  // Text tools can take their text from a file, and be cleared in one go. With several text boxes (text-diff's before
  // The name of the file last opened into the main text box, for tools that name their download after it.
  let openedName: string | undefined;
  // and after), each box gets its own Open file, and Clear empties them all.
  const textFields = fields.filter((f) => f.param.type === 'text');
  const textField = textFields[0];
  const inputTools: Child[] = [];
  const opener = (field: Field, name: string) => {
    const picker = h('input', { type: 'file', className: 'vh', tabIndex: -1, attrs: { 'aria-label': `Open a file into ${name}` } });
    // What happened to the opened file, said beside the field it went to rather than in the result's status.
    const note = h('p', { className: 'hint open-note', hidden: true, attrs: { role: 'status' } });
    field.el.append(note);
    const tell = (...parts: (string | Node)[]) => { note.replaceChildren(...parts); note.hidden = false; };
    picker.addEventListener('change', async () => {
      note.hidden = true;
      const file = picker.files?.[0];
      if (!file) return;
      // A Word file, a PDF or a picture is not text: read as text it fills the box with gibberish. It goes to the
      // page's file field when there is one, else it is refused.
      const head = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
      if (head.includes(0) || (head[0] === 0x50 && head[1] === 0x4b) || String.fromCharCode(...head.subarray(0, 5)) === '%PDF-') {
        const fileInput = fields.find((f) => f.param.type === 'file')?.control as HTMLInputElement | undefined;
        if (fileInput) {
          const transfer = new DataTransfer();
          transfer.items.add(file);
          fileInput.files = transfer.files;
          fileInput.dispatchEvent(new Event('change', { bubbles: true }));
          tell(`${file.name} is not plain text, so it was put in the file field instead.`);
          fileInput.focus();
        } else {
          const other = FILE_TOOLS[tool.id];
          if (other) tell(`${file.name} is not a text file, so it was not opened; the result shown is still for the text box. To work on the file itself, use `, h('a', { href: `/${other.id}`, textContent: other.name }), '.');
          else tell(`${file.name} is not a text file, so it was not opened. Choose a text file such as TXT, CSV or Markdown.`);
        }
        picker.value = '';
        return;
      }
      const { text, legacy } = await readText(file);
      putText(field.control, text);
      if (field === textField) openedName = file.name;
      if (legacy) tell(`${file.name} is not UTF-8, so it was read as Windows-1252 (Western European). Check accented letters before using the result.`);
    });
    const open = h('button', { type: 'button', className: 'link-btn', textContent: 'Open file', attrs: field !== fields[0] || textFields.length > 1 ? { 'aria-label': `Open a file into ${name}` } : {} });
    open.addEventListener('click', () => picker.click());
    return [open, picker] as const;
  };
  if (textField) {
    const clear = h('button', { type: 'button', className: 'link-btn', textContent: 'Clear' });
    clear.addEventListener('click', () => {
      openedName = undefined;
      for (const field of textFields) {
        field.control.value = '';
        field.control.dispatchEvent(new Event('input', { bubbles: true }));
      }
      textField.control.focus();
    });
    // A caption or label is typed, not opened from a file. A multi-line secret (a PEM key) usually lives in one.
    const files = textFields.filter((field) => !/^(The )?(label|caption|title)\b/i.test(field.param.description));
    // The header's Open file is for the box at the top of the form; any other box gets its own, under its label.
    if (files.length === 1 && files[0] === fields[0]) inputTools.push(...opener(files[0]!, humanName(files[0]!.key)), clear);
    else {
      for (const field of files) field.el.querySelector('label')?.after(h('span', { className: 'field-open' }, ...opener(field, humanName(field.key))));
      inputTools.push(clear);
    }
  }

  // A file chosen on the home page arrives here, already loaded.
  const handed = takeHandoff(pageId);
  let handedNote: Child = '';
  if (handed) {
    const fileField = fields.find((f) => f.param.type === 'file');
    if (fileField) {
      const transfer = new DataTransfer();
      transfer.items.add(handed);
      (fileField.control as HTMLInputElement).files = transfer.files;
    } else if (textField) {
      void readText(handed).then(({ text }) => putText(textField.control, text));
    }
    handedNote = h('p', { className: 'handed' }, 'Loaded ', h('strong', { textContent: handed.name }), live ? '.' : '. Check the options, then run it.');
  }

  main.replaceChildren(
    header(pageId, name, alias?.blurb ?? tool.description,
      alias ? h('p', { className: 'note' }, 'This is the ', h('a', { href: `/${tool.id}`, textContent: tool.id }), ' tool', alias.preset ? ' with its options set for this job' : '', '.') : '', tool.id),
    h('section', { className: 'workbench', attrs: { 'aria-label': `${name} tool` } },
      h('div', { className: 'pane pane-in' },
        h('div', { className: 'pane-head' }, h('span', { className: 'eyebrow', textContent: 'Input' }), h('span', { className: 'pane-tools' }, ...inputTools)),
        h('div', { className: 'pane-body' }, handedNote, form, extras)),
      h('div', { className: 'pane pane-out' },
        bar,
        h('div', { className: 'pane-body' }, tileBox, preview, outputText, printBox, downloads),
        h('div', { className: 'pane-foot' }, copyResult, copyJson, copyParts))),
    h('section', { className: 'tool-more' },
      h('div', { className: 'agent-box' },
        h('h2', { textContent: 'Use it from an AI agent' }),
        h('p', {}, 'Same tool, same answer. Agents call it as ', h('code', { className: 'tid', textContent: tool.id }), ' over MCP or the command line.'),
        h('pre', { className: `cli agent-cli${keepsLines(tool, pageId) || layoutRuns(example.slice(example.indexOf('\n') + 1)) === 'keep' ? ' keep-lines' : ''}${tool.engine.display?.sans ? ' sans-text' : ''}` }, agentCode),
        tool.category === 'media' && tool.description.includes('FFmpeg') ? ffmpegNotice() : '',
        usesPandoc(tool) ? pandocNotice() : '',
        tool.engine.id === 'djvu-to-pdf' ? djvuNotice() : '',
        heavyNotice(tool.engine.id),
        tool.engine.id === 'ip-geolocation' ? dbipNotice() : '',
        tool.engine.id === 'otf-to-ttf' ? fontToolsNotice() : '',
        TOOL_MODELS[tool.id] ? aiModelNotice(MODELS[TOOL_MODELS[tool.id]!]) : ''),
      related(pageId, tool.id), shared(presetsHtml(pageId, tool.id))),
    staticDetails(pageId),
  );
  if (live && ready()) void run();
  return () => {
    clearTimeout(timer);
    clearInterval(tick);
    runs++;
    for (const url of objectUrls) URL.revokeObjectURL(url);
  };
}

export async function renderApp(main: HTMLElement, app: WebApp, alias: Alias | undefined, current: () => boolean): Promise<(() => void) | void> {
  const pageId = alias?.id ?? app.id;
  const name = alias?.name ?? app.name;
  const root = h('div', { className: 'app' });
  main.replaceChildren(
    header(pageId, name, alias?.blurb ?? app.description,
      alias ? h('p', { className: 'note' }, 'This opens the ', h('a', { href: `/${app.id}`, textContent: app.name }), '.') : '', app.id),
    h('div', { className: 'app-frame' }, root),
    h('p', { className: 'note', textContent: 'This one is interactive and runs only in the browser; it is not part of the MCP server or the command line.' }),
    h('section', { className: 'tool-more' }, related(pageId, app.id), shared(presetsHtml(pageId, app.id))),
    staticDetails(pageId),
  );
  try {
    const cleanup = await app.mount(root, alias?.preset);
    // If the visitor left while the app was loading, stop it straight away.
    if (!current()) { cleanup?.(); return; }
    return cleanup;
  } catch {
    if (current()) root.replaceChildren(h('p', { className: 'note', attrs: { role: 'alert' }, textContent: 'This app could not be loaded. Check your connection and reload the page.' }));
  }
}
