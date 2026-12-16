// What an app's page says it does (AppMeta.features and the facts beside them, drawn by appFactsHtml), held to the
// app's code. The apps' code does not load outside a browser, so it is read as source: the file an app is listed
// under and the files of web/src/apps/ that file imports. What the page says the app keeps is not written in the
// app's meta at all: it is the rows of "Your data" that point at the app's page, and this test holds those rows to
// the storage keys each file uses.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadApps, type ListedApp } from '../scripts/load-apps.ts';
import { appFactsHtml, keptBy, keyName, OFFLINE_NOTE } from '../web/src/app-facts.ts';
import { KEYS, SESSION_KEYS } from '../web/src/storage.ts';
import { KEPT } from '../web/src/kept.ts';

const apps = await loadApps();
const folder = new URL('../web/src/apps/', import.meta.url);
const read = (name: string) => readFileSync(new URL(`${name}.ts`, folder), 'utf8');

/** An app file's own source, then the sources of the app files it imports (not the -meta.ts files or types.ts). */
function sources(file: string): string[] {
  const own = read(file);
  const imported = [...own.matchAll(/from '\.\/([a-z0-9-]+)\.ts'/g)].map((match) => match[1]!).filter((name) => !/(^|-)meta$|^types$/.test(name));
  return [own, ...[...new Set(imported)].map(read)];
}
const files = [...new Set(apps.map((app) => app.file))];
const inFile = (file: string): ListedApp[] => apps.filter((app) => app.file === file);

test('every app lists what it does: one to eight short phrases, in plain words', () => {
  const praise = /\b(powerful|easy|easily|simple|simply|seamless|seamlessly|beautiful|fast|instant|instantly|intuitive|blazing|amazing|effortless)\b/i;
  for (const app of apps) {
    assert.ok(Array.isArray(app.features) && app.features.length >= 1 && app.features.length <= 8, `${app.id}: ${app.features?.length} features`);
    assert.equal(new Set(app.features).size, app.features.length, `${app.id} says a feature twice`);
    for (const feature of app.features) {
      assert.ok(feature.length >= 8 && feature.length <= 110, `${app.id}: "${feature}"`);
      assert.match(feature, /^[A-Z0-9]/, `${app.id}: "${feature}" starts with a capital`);
      assert.doesNotMatch(feature, /\.$/, `${app.id}: "${feature}" ends without a full stop (the list adds none)`);
      assert.doesNotMatch(feature, praise, `${app.id}: "${feature}" praises instead of saying`);
    }
  }
});

test('the files an app says it opens are the accept lists of the file inputs in its code', () => {
  const ACCEPT = /(?:filePicker|filesInput)\(\s*'[^']*',\s*'([^']+)'|\baccept: '([^']+)'/g;
  for (const file of files) {
    const inCode = new Set(sources(file).flatMap((source) => [...source.matchAll(ACCEPT)].map((match) => match[1] ?? match[2]!)));
    const said = new Set(inFile(file).flatMap((app) => app.opens ?? []));
    assert.deepEqual([...said].sort(), [...inCode].sort(), `web/src/apps/${file}.ts: the apps say they open what its file inputs take`);
  }
  // An app with no file input says it opens nothing.
  for (const app of apps) for (const accept of app.opens ?? []) assert.ok(accept.length > 0, app.id);
});

test('what an app keeps in this browser is the rows of "Your data" for its page, and those are the keys its code uses', () => {
  const stored: Record<string, string> = { ...KEYS, ...SESSION_KEYS };
  const pages = new Set(apps.map((app) => `/${app.id}`));
  for (const file of files) {
    const used = new Set(sources(file).flatMap((source) => [...source.matchAll(/\b(?:KEYS|STORED|SESSION_KEYS)\.(\w+)/g)].map((match) => match[1]!)).filter((name) => name in stored).map((name) => stored[name]!));
    const rows = new Set(inFile(file).flatMap((app) => keptBy(app.id).map((item) => item.key)));
    assert.deepEqual([...rows].sort(), [...used].sort(), `web/src/apps/${file}.ts`);
  }
  // Every row of "Your data" that names an app's page is about a key that app's file uses (checked above), and no row
  // for an app points elsewhere.
  for (const item of KEPT.filter((row) => row.href && pages.has(row.href))) assert.ok(keptBy(item.href!.slice(1)).includes(item));
});

test('the keys an app says it binds are compared with in its code', () => {
  const dom = read('dom');
  for (const app of apps) {
    const code = [...sources(app.file), dom].join('\n');
    for (const { on, does } of app.keys ?? []) {
      assert.ok(on.length && does.length, app.id);
      // A key is compared as a quoted string, or named as a property of a table of keys ({ ArrowLeft: … }).
      for (const key of on) {
        const quoted = key.replace(/\\/g, '\\\\');
        const named = /^\w+$/.test(key) && new RegExp(`[{,\\s]${key}:`).test(code);
        assert.ok(code.includes(`'${quoted}'`) || code.includes(`"${quoted}"`) || named, `${app.id}: '${key}' (${does}) is not in its code`);
      }
    }
  }
});

test('the files an app says it saves are named in its code', () => {
  const spelled: Record<string, string> = { JPEG: '(jpeg|jpg)', 'MP4': 'mp4', 'WebM': 'webm' };
  for (const app of apps) {
    const code = sources(app.file).join('\n').toLowerCase();
    for (const format of app.saves ?? []) assert.match(code, new RegExp(`\\b${spelled[format] ?? format.toLowerCase()}\\b`), `${app.id} saves ${format}`);
  }
});

test('an app says it needs a connection exactly when its code asks the network for something', () => {
  for (const app of apps) {
    const asks = /\bfetch\(|new WebSocket\(/.test(read(app.file));
    assert.equal(Boolean(app.online), asks, `${app.id}: ${app.online ?? 'works offline once used'}`);
  }
});

test('the page says each fact in the same words the data gives it', () => {
  assert.equal(keyName(' '), 'Space');
  assert.equal(keyName('KeyF'), 'F');
  assert.equal(keyName('ArrowLeft'), '←');
  assert.equal(keyName('r'), 'R');
  const whiteboard = apps.find((app) => app.id === 'whiteboard')!;
  const html = appFactsHtml(whiteboard);
  assert.ok(html.startsWith('<section class="app-facts"><h2>Whiteboard features</h2><ul class="features">'));
  for (const feature of whiteboard.features) assert.ok(html.includes(`<li>${feature}</li>`), feature);
  assert.ok(html.includes(`<dt>Kept in this browser</dt><dd>${KEPT.find((row) => row.key === KEYS.whiteboard)!.why} <a href="/your-data">Your data</a> lists it and can erase it.</dd>`));
  assert.ok(html.includes(`<dt>Offline</dt><dd>${OFFLINE_NOTE}</dd>`));
  const pdf = appFactsHtml(apps.find((app) => app.id === 'pdf-viewer')!);
  assert.ok(pdf.includes('<dt>Opens</dt><dd>.pdf. The file stays on your device.</dd>'), pdf);
  const http = apps.find((app) => app.id === 'http-client')!;
  assert.ok(appFactsHtml(http).includes(`<dt>Offline</dt><dd>${http.online}</dd>`));
  const stopwatch = appFactsHtml(apps.find((app) => app.id === 'stopwatch')!);
  assert.ok(stopwatch.includes('<dt>Kept in this browser</dt><dd>Nothing.</dd>'));
  // An app that runs a model keeps it, and says so.
  assert.match(appFactsHtml(apps.find((app) => app.id === 'remove-object')!), /The model it runs \(about \d+ MB\), once downloaded\./);
  // Each binding on a line of its own.
  assert.ok(html.includes('<dt>Keys</dt><dd><ul class="keys"><li><kbd>Z</kbd> with Ctrl or Cmd: undo; with Shift as well: redo</li><li><kbd>Y</kbd> with Ctrl or Cmd: redo</li></ul></dd>'), html);
  assert.ok(appFactsHtml(apps.find((app) => app.id === 'image-viewer')!).includes('<dt>Opens</dt><dd>Image files. The file stays on your device.</dd>'));
});
