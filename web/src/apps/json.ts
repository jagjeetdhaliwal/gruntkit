// JSON workbench and tree viewer. The tree is built from <details> elements,
// so it works with the keyboard and screen readers without extra scripting,
// and each branch is filled in only when it is first opened.
import type { WebApp } from './types.ts';
import { Scope, button, check, copyButton, field, filePicker, formatBytes, h, note, row, saveBlob, select, setStatus, statusLine, tabs } from './dom.ts';

/** The JSON Lines page opens on records, one per line. */
const LINES_SAMPLE = '{"id": 1, "event": "signup", "user": "ada", "ok": true}\n{"id": 2, "event": "login", "user": "lin", "ok": true}\n{"id": 3, "event": "login", "user": "ada", "ok": false, "error": "wrong password"}';
const SAMPLE = '{\n  "name": "gruntkit",\n  "version": "0.1.0",\n  "private": false,\n  "tags": ["mcp", "cli", "web"],\n  "limits": { "maxItems": 250, "timeoutMs": 3000, "retry": null },\n  "owners": [\n    { "id": 1, "name": "Ada", "active": true },\n    { "id": 2, "name": "Lin", "active": false }\n  ]\n}';
const CHUNK = 200;
const IDENT = /^[A-Za-z_$][\w$]*$/;

const childPath = (path: string, key: string | number) => (typeof key === 'number' ? `${path}[${key}]` : IDENT.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`);
const isBranch = (value: unknown): value is object => typeof value === 'object' && value !== null;
const entriesOf = (value: object): [string | number, unknown][] => (Array.isArray(value) ? value.map((v, i) => [i, v]) : Object.entries(value));
const summaryOf = (value: object) => (Array.isArray(value) ? `[ ${value.length} ${value.length === 1 ? 'item' : 'items'} ]` : `{ ${Object.keys(value).length} ${Object.keys(value).length === 1 ? 'key' : 'keys'} }`);
const typeOf = (value: unknown) => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);

/** JSON Lines (one JSON value per line, also called NDJSON) as an array, or null when it is not that. */
function jsonLines(text: string): unknown[] | null {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');
  if (lines.length < 2) return null;
  try {
    return lines.map((line) => JSON.parse(line) as unknown);
  } catch {
    return null;
  }
}

/** Where JSON.parse gives up, as an offset into the text; browsers do not all say. Undefined when the text parses. */
export function jsonErrorAt(text: string): number | undefined {
  let i = 0;
  const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  const space = () => { while (i < text.length && ' \t\n\r'.includes(text[i]!)) i++; };
  const fail = (): never => { throw i; };
  const string = () => {
    i++;
    for (;;) {
      const c = text[i];
      if (c === undefined || c < ' ') fail();
      if (c === '"') { i++; return; }
      if (c === '\\') {
        i++;
        if (text[i] === 'u') { if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 1, i + 5))) fail(); i += 5; continue; }
        if (!'"\\/bfnrt'.includes(text[i] ?? 'x')) fail();
      }
      i++;
    }
  };
  const value = (): void => {
    space();
    const c = text[i];
    if (c === '{' || c === '[') {
      const close = c === '{' ? '}' : ']';
      i++;
      space();
      if (text[i] === close) { i++; return; }
      for (;;) {
        if (c === '{') {
          space();
          if (text[i] !== '"') fail();
          string();
          space();
          if (text[i] !== ':') fail();
          i++;
        }
        value();
        space();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === close) { i++; return; }
        fail();
      }
    }
    if (c === '"') return string();
    for (const word of ['true', 'false', 'null']) if (text.startsWith(word, i)) { i += word.length; return; }
    NUMBER.lastIndex = i;
    if (NUMBER.exec(text)) { i = NUMBER.lastIndex; return; }
    fail();
  };
  try {
    value();
    space();
    if (i < text.length) fail();
    return undefined;
  } catch (at) {
    return typeof at === 'number' ? at : undefined; // a stack overflow on very deep nesting says nothing
  }
}

function keyLabel(key: string | number | null): HTMLElement | null {
  return key === null ? null : h('span', { className: 'k', textContent: typeof key === 'number' ? `${key}: ` : `${JSON.stringify(key)}: ` });
}

function buildNode(key: string | number | null, value: unknown, path: string, depth: number): HTMLElement {
  if (!isBranch(value)) {
    // Focusable, so the path of a plain value can be got from the keyboard too.
    return h('div', { className: 'leaf', tabIndex: 0, attrs: { 'data-path': path } }, keyLabel(key), h('span', { className: `v-${typeOf(value)}`, textContent: JSON.stringify(value) }));
  }
  const kids = h('div', { className: 'kids' });
  const node = h('details', { attrs: { 'data-path': path } }, h('summary', {}, keyLabel(key), h('span', { className: 'meta', textContent: summaryOf(value) })), kids);
  const entries = entriesOf(value);
  let filled = 0;
  const fill = () => {
    const next = entries.slice(filled, filled + CHUNK);
    kids.querySelector(':scope > button')?.remove();
    kids.append(...next.map(([k, v]) => buildNode(k, v, childPath(path, k), depth + 1)));
    filled += next.length;
    if (filled < entries.length) kids.append(button(`Show ${Math.min(CHUNK, entries.length - filled)} more of ${entries.length - filled} left`, fill));
  };
  node.addEventListener('toggle', () => { if (node.open && filled === 0) fill(); });
  if (depth < 1) {
    node.open = true;
    fill();
  }
  return node;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (isBranch(value)) return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]));
  return value;
}

function measure(root: unknown) {
  const counts: Record<string, number> = { object: 0, array: 0, string: 0, number: 0, boolean: 0, null: 0 };
  let deepest = 0;
  let keys = 0;
  const stack: [unknown, number][] = [[root, 1]];
  while (stack.length > 0) {
    const [value, depth] = stack.pop()!;
    counts[typeOf(value)] = (counts[typeOf(value)] ?? 0) + 1;
    if (!isBranch(value)) continue;
    deepest = Math.max(deepest, depth);
    if (!Array.isArray(value)) keys += Object.keys(value).length;
    for (const child of Object.values(value)) stack.push([child, depth + 1]);
  }
  return { counts, deepest, keys };
}

/** Paths whose key or value contains the text, up to a limit. */
function search(root: unknown, needle: string, limit: number): { hits: [string, unknown][]; more: boolean } {
  const hits: [string, unknown][] = [];
  const stack: [unknown, string, string][] = [[root, '$', '']];
  while (stack.length > 0) {
    const [value, path, key] = stack.pop()!;
    const leaf = !isBranch(value);
    if (path !== '$' && (key.toLowerCase().includes(needle) || (leaf && String(value).toLowerCase().includes(needle)))) {
      if (hits.length === limit) return { hits, more: true };
      hits.push([path, value]);
    }
    if (leaf) continue;
    const entries = entriesOf(value);
    for (let i = entries.length - 1; i >= 0; i--) {
      const [k, v] = entries[i]!;
      stack.push([v, childPath(path, k), typeof k === 'number' ? '' : k]);
    }
  }
  return { hits, more: false };
}

type Tab = 'tree' | 'text' | 'facts';

function jsonApp(full: boolean, meta: Omit<WebApp, 'category' | 'mount'>): WebApp {
  return {
    ...meta,
    category: 'data',
    mount(root, preset = {}) {
      const scope = new Scope();
      const source = h('textarea', { value: preset.sample === 'lines' ? LINES_SAMPLE : SAMPLE, spellcheck: false, rows: 9 });
      const status = statusLine('');
      let data: unknown;
      let valid = false;
      let fileName: string | undefined; // of the opened file, for Download
      let errorAt: number | undefined;
      const goToError = button('Go to the error', () => {
        if (errorAt === undefined) return;
        source.focus();
        source.setSelectionRange(errorAt, Math.min(source.value.length, errorAt + 1));
      });
      goToError.hidden = true;

      // --- tree
      const tree = h('div', { className: 'wa-tree', tabIndex: 0, attrs: { role: 'region', 'aria-label': 'JSON tree' } });
      const pathBox = h('input', { type: 'text', readOnly: true, value: '$' });
      const find = h('input', { type: 'search', placeholder: 'Key or value contains…' });
      const results = h('div');
      const pick = (event: Event) => {
        const holder = (event.target as Element).closest?.('[data-path]');
        if (holder instanceof HTMLElement && tree.contains(holder)) pathBox.value = holder.dataset.path ?? '$';
      };
      tree.addEventListener('click', pick);
      tree.addEventListener('focusin', pick);
      // Up and Down step through the visible rows, branches and values alike.
      tree.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        const rows = [...tree.querySelectorAll<HTMLElement>('summary, .leaf')].filter((el) => el.offsetParent !== null);
        const at = rows.indexOf(document.activeElement as HTMLElement);
        const next = rows[at < 0 ? 0 : at + (event.key === 'ArrowDown' ? 1 : -1)];
        if (!next) return;
        event.preventDefault();
        next.focus();
      });
      const setAll = (open: boolean) => {
        // Opening fills a branch, which adds more branches, so this walks level by level up to a limit.
        let budget = 3000;
        for (let pass = 0; pass < (open ? 40 : 1); pass++) {
          const targets = [...tree.querySelectorAll('details')].filter((d) => d.open !== open);
          if (targets.length === 0) break;
          for (const d of targets) {
            if (budget-- <= 0) return setStatus(status, 'Opened the first 3000 branches; the rest stay closed.');
            d.open = open;
            // The toggle event is asynchronous; fill now so the next pass sees the children.
            d.dispatchEvent(new Event('toggle'));
          }
        }
      };
      const runSearch = () => {
        const needle = find.value.trim().toLowerCase();
        if (!needle || !valid) return results.replaceChildren();
        const { hits, more } = search(data, needle, 100);
        const list = h('ul', { className: 'wa-console' }, ...hits.map(([path, value]) => h('li', {},
          button(path, () => { pathBox.value = path; }),
          ` ${isBranch(value) ? summaryOf(value) : JSON.stringify(value).slice(0, 200)}`)));
        results.replaceChildren(
          h('p', { className: 'wa-status', textContent: hits.length === 0 ? 'No matches.' : `${hits.length}${more ? '+' : ''} ${hits.length === 1 ? 'match' : 'matches'}${more ? ' (first 100 shown)' : ''}.`, attrs: { role: 'status' } }),
          ...(hits.length > 0 ? [list] : []));
      };
      let searching = 0;
      scope.add(() => clearTimeout(searching));
      find.addEventListener('input', () => {
        clearTimeout(searching);
        searching = window.setTimeout(runSearch, 250);
      });
      const treePanel = h('div', {},
        row(button('Open all', () => setAll(true)), button('Close all', () => setAll(false))),
        tree,
        h('div', { className: 'wa-row end' }, field('Path of the selected node', pathBox), copyButton(() => pathBox.value, 'Copy path')),
        field('Search', find), results);

      // --- text
      const indent = select([['2', '2 spaces'], ['4', '4 spaces'], ['tab', 'Tabs'], ['0', 'One line (minified)']], '2');
      const sorted = check('Sort keys A to Z', false);
      const output = h('pre', { className: 'wa-pre', tabIndex: 0, attrs: { 'aria-label': 'Formatted JSON' } });
      const formatted = () => {
        if (!valid) return '';
        const value = sorted.input.checked ? sortKeys(data) : data;
        return JSON.stringify(value, null, indent.value === 'tab' ? '\t' : Number(indent.value)) ?? '';
      };
      const renderText = () => { output.textContent = formatted(); };
      indent.addEventListener('change', renderText);
      sorted.input.addEventListener('change', renderText);
      const textPanel = h('div', {},
        h('div', { className: 'wa-row end' }, field('Indent', indent), sorted.el, copyButton(formatted),
          button('Download', () => saveBlob(new Blob([formatted()], { type: 'application/json' }), `${fileName ?? 'data'}${fileName && indent.value === '0' ? '.min' : ''}.json`)),
          button('Put back in the editor', () => { source.value = formatted(); load(); })),
        output);

      // --- facts
      const factsPanel = h('div');
      const renderFacts = () => {
        if (!valid) return factsPanel.replaceChildren();
        const { counts, deepest, keys } = measure(data);
        const rows: [string, string][] = [
          ['Top-level type', typeOf(data)], ['Size as typed', formatBytes(new Blob([source.value]).size)],
          ['Size minified', formatBytes(new Blob([JSON.stringify(data) ?? '']).size)], ['Deepest nesting', String(deepest)], ['Keys in all objects', String(keys)],
          ...Object.entries(counts).map(([type, n]) => [`${type} values`, String(n)] as [string, string]),
        ];
        factsPanel.replaceChildren(h('div', { className: 'wa-table-wrap' }, h('table', { className: 'wa-table' },
          h('tbody', {}, ...rows.map(([label, value]) => h('tr', {}, h('th', { scope: 'row', textContent: label }), h('td', { textContent: value, className: 'num' })))))));
      };

      const panels: Record<Tab, HTMLElement> = { tree: treePanel, text: textPanel, facts: factsPanel };
      const switcher = tabs<Tab>([['tree', 'Tree'], ['text', 'Format'], ['facts', 'Facts']], 'tree', (id) => {
        for (const [key, panel] of Object.entries(panels)) panel.hidden = key !== id;
      });

      function load() {
        const text = source.value.replace(/^﻿/, '');
        pathBox.value = '$';
        errorAt = undefined;
        if (text.trim() === '') {
          valid = false;
          tree.replaceChildren();
          setStatus(status, 'Paste JSON or open a file.');
        } else {
          try {
            data = JSON.parse(text);
            valid = true;
            tree.replaceChildren(buildNode(null, data, '$', 0));
            setStatus(status, `Valid JSON: ${isBranch(data) ? summaryOf(data) : typeOf(data)}.`, 'ok');
          } catch (error) {
            const records = jsonLines(text);
            if (records) {
              data = records;
              valid = true;
              tree.replaceChildren(buildNode(null, data, '$', 0));
              setStatus(status, `JSON Lines: ${records.length} records, shown as one array.`, 'ok');
            } else {
              valid = false;
              tree.replaceChildren();
              errorAt = jsonErrorAt(text);
              // Several lines, one of them bad: point into that line rather than at the second value.
              const lines = text.split('\n');
              if (lines.filter((line) => line.trim()).length > 1 && errorAt !== undefined && jsonErrorAt(text.slice(0, errorAt)) === undefined) {
                let start = 0;
                for (const line of lines) {
                  const bad = line.trim() ? jsonErrorAt(line) : undefined;
                  if (bad !== undefined) {
                    errorAt = start + bad;
                    // That record's own complaint, not the whole text's ("non-whitespace after JSON").
                    try { JSON.parse(line); } catch (lineError) { error = lineError; }
                    break;
                  }
                  start += line.length + 1;
                }
              }
              const where = errorAt === undefined ? '' : ` at line ${text.slice(0, errorAt).split('\n').length}, column ${errorAt - text.lastIndexOf('\n', errorAt - 1)}`;
              // The BOM taken off the front shifts the box's offsets by one.
              if (errorAt !== undefined && text !== source.value) errorAt += source.value.length - text.length;
              // The browser's own position counts from the start of the whole text (wrong for JSON Lines), so
              // when ours is given, its position is left out.
              const reason = where ? (error as Error).message.replace(/,? (?:in JSON )?at position \d+(?: \(line \d+ column \d+\))?/, '') : (error as Error).message;
              setStatus(status, `Not valid JSON${where}: ${reason}`, 'error');
            }
          }
        }
        goToError.hidden = errorAt === undefined;
        if (text.trim() === '') fileName = undefined;
        runSearch();
        if (full) { renderText(); renderFacts(); }
      }
      let pending = 0;
      scope.add(() => clearTimeout(pending));
      source.addEventListener('input', () => {
        clearTimeout(pending);
        pending = window.setTimeout(load, 400);
      });
      const picker = filePicker('Open a JSON file', '.json,.jsonc,.jsonl,.ndjson,.geojson,.txt,application/json', async (file) => {
        const text = await file.text();
        if (scope.done) return;
        fileName = file.name.replace(/\.[^.]*$/, '') || undefined;
        source.value = text;
        load();
      }, root, 'The file is read in this page and not uploaded.');
      root.append(h('div', { className: 'wa-cols' }, h('div', {}, field('JSON text', source)), picker), status, goToError);
      if (full) root.append(switcher.el, treePanel, textPanel, factsPanel);
      else root.append(treePanel);
      root.append(note('Numbers are read the way JavaScript reads them, so integers beyond 9,007,199,254,740,991 lose precision here. The json-format and json-path tools do these jobs from an agent or a shell.'));
      load();
      return scope.dispose;
    },
  };
}

export const jsonStudio = jsonApp(true, {
  id: 'json-studio',
  name: 'JSON Workbench',
  description: 'Explore JSON as a collapsible tree, search it, copy the path to any value, reformat or minify it, and see its size and shape.',
  keywords: ['json editor', 'json explorer', 'tree', 'format json', 'json path', 'inspect json'],
  features: [
    'Collapsible tree that fills in each branch only when it is opened',
    'Search keys and values, showing up to 100 matches',
    'Copy the path of any node, such as $.owners[0].name',
    'Reformat with 2 or 4 spaces or tabs, or minify, with keys optionally sorted A to Z',
    'Reads JSON Lines (NDJSON) as one array',
    'Points to the line and column of a syntax error and jumps to it',
    'Size as typed and minified, deepest nesting, key count and values of each type',
  ],
  keys: [{ on: ['ArrowDown', 'ArrowUp'], does: 'move between the rows of the tree' }],
  opens: ['.json,.jsonc,.jsonl,.ndjson,.geojson,.txt,application/json'],
  saves: ['JSON'],
});

export const jsonViewer = jsonApp(false, {
  id: 'json-viewer',
  name: 'JSON Tree Viewer',
  description: 'Read JSON as a collapsible tree, search keys and values, and copy the path to the one you need.',
  keywords: ['json tree', 'collapse', 'expand', 'browse json', 'json path', 'pretty view'],
  features: [
    'Collapsible tree that fills in each branch only when it is opened',
    'Open all or close all branches',
    'Search keys and values, showing up to 100 matches',
    'Copy the path of any node, such as $.owners[0].name',
    'Reads JSON Lines (NDJSON) as one array',
    'Points to the line and column of a syntax error and jumps to it',
  ],
  keys: [{ on: ['ArrowDown', 'ArrowUp'], does: 'move between the rows of the tree' }],
  opens: ['.json,.jsonc,.jsonl,.ndjson,.geojson,.txt,application/json'],
});
