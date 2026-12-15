// The pieces of a page that the file built ahead of time (scripts/prerender.ts) and the browser (web/src/) both draw
// from one function, so the two cannot say different things: a tool's intro with its links, its agent box, its
// licence notes, the "Your data" page and the page for a missing address. test/browser/parity.spec.ts compares the
// two renderings in a browser; these hold the functions themselves to their rules.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { aliases } from '../src/aliases.ts';
import { MODELS, TOOL_MODELS } from '../src/engines/vision-ai/models.ts';
import { listedIds } from '../src/taxonomy.ts';
import { tools } from '../src/tools.ts';
import { appNotesHtml, appsWithNotices, enginesWithNotices, toolNoticesHtml, APP_NOTE } from '../web/src/notices.ts';
import { KEYS, SESSION_KEYS } from '../web/src/storage.ts';
import { agentCliHtml, keepsLines, layoutRuns, ledeHtml, notFoundHtml, runsHtml, LEAVES, type Entry } from '../web/src/views.ts';
import { KEPT, keptRowHtml, yourDataHtml } from '../web/src/your-data-view.ts';

/** HTML read as a reader without styles gets it: tags dropped, entities read, white space run together. */
const plain = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const linksOf = (html: string) => [...html.matchAll(/<a href="([^"]*)">([^<]*)<\/a>/g)].map((m) => `${m[2]} -> ${m[1]}`);

const entry = (id: string, more: Partial<Entry> = {}): Entry => ({ id, name: id, description: '', category: 'text', keywords: [], kind: 'tool', ...more });
const PAGES = new Map([
  entry('debt-to-income'), entry('dti-calculator', { kind: 'alias', target: 'debt-to-income' }), entry('loan-payment'),
  entry('metronome', { kind: 'app' }), entry('tap-tempo', { kind: 'alias', target: 'metronome' }), entry('pdf-digital-sign'),
  entry('document-converter'), entry('markdown-to-docx', { hub: 'document-converter' }),
].map((each) => [each.id, each]));
const lookup = (id: string) => PAGES.get(id);

test('an intro links the pages it names, but never the page itself or its own tool under any of its names', () => {
  const lede = (text: string, pageId: string, toolId = pageId) => linksOf(ledeHtml(text, lookup, pageId, toolId));
  assert.deepEqual(lede('Sign it with pdf-digital-sign, or see loan-payment.', 'debt-to-income'), ['pdf-digital-sign -> /pdf-digital-sign', 'loan-payment -> /loan-payment']);
  // The page's own id, on its own page and on a page under another name.
  assert.deepEqual(lede('This is debt-to-income.', 'debt-to-income'), []);
  assert.deepEqual(lede('The same as debt-to-income; see loan-payment.', 'dti-calculator', 'debt-to-income'), ['loan-payment -> /loan-payment']);
  assert.deepEqual(lede('Also dti-calculator.', 'dti-calculator', 'debt-to-income'), []);
  // The tool's other names, from the tool's own page: the metronome's intro says "a tap-tempo button", and
  // /tap-tempo opens the metronome. The browser linked it; the page built ahead of time did not.
  assert.deepEqual(lede('With an accent and a tap-tempo button.', 'metronome'), []);
  assert.deepEqual(lede('Also called dti-calculator.', 'debt-to-income'), []);
  // A preset tool of this tool is another tool, with a page of its own to go to.
  assert.deepEqual(lede('For Word files use markdown-to-docx.', 'document-converter'), ['markdown-to-docx -> /markdown-to-docx']);
  // Words that are no page stay words, and the text is escaped.
  assert.equal(ledeHtml('Turn a <b> into well-formed text & more.', lookup, 'loan-payment'), 'Turn a &lt;b&gt; into well-formed text &amp; more.');
  assert.equal(plain(ledeHtml('Use pdf-digital-sign for that.', lookup, 'loan-payment')), 'Use pdf-digital-sign for that.');
});

test('no page of the site has an intro that links its own tool', () => {
  const targetOf = new Map(aliases.map((alias) => [alias.id, alias.target]));
  const ids = new Set([...listedIds(), ...targetOf.keys()]);
  const find = (id: string) => (ids.has(id) ? entry(id, targetOf.has(id) ? { kind: 'alias', target: targetOf.get(id)! } : {}) : undefined);
  let linked = 0;
  const check = (pageId: string, toolId: string, text: string) => {
    for (const link of linksOf(ledeHtml(text, find, pageId, toolId))) {
      linked += 1;
      const id = link.split(' -> /')[1]!;
      assert.ok(ids.has(id), `${pageId}: ${id} is a page`);
      assert.notEqual(id, pageId, pageId);
      assert.notEqual(targetOf.get(id) ?? id, toolId, `${pageId} links ${id}, which is ${toolId}`);
    }
  };
  for (const tool of tools) check(tool.id, tool.id, tool.description);
  for (const alias of aliases) check(alias.id, alias.target, alias.blurb);
  assert.ok(linked >= 10, `${linked} links in intros`);
});

test('the agent box is the command, then its output laid out as the result is, and reads whole as plain text', () => {
  assert.equal(agentCliHtml('$ npx -y gruntkit describe text-stats'), '<pre class="cli agent-cli"><code>$ npx -y gruntkit describe text-stats</code></pre>');
  assert.equal(agentCliHtml('$ gruntkit upper --input a\nA <B>'), '<pre class="cli agent-cli"><code>$ gruntkit upper --input a\nA &lt;B&gt;</code></pre>');
  // Columns keep their lines; a page whose results are code keeps them whatever the text; an engine can ask for the text face.
  const table = 'x   1\ny   2\nz   3';
  assert.equal(layoutRuns(table), 'keep');
  assert.equal(agentCliHtml(`$ run\n${table}`), `<pre class="cli agent-cli keep-lines"><code>$ run\n${table}</code></pre>`);
  assert.equal(agentCliHtml('$ run\none line', { keep: true, sans: true }), '<pre class="cli agent-cli keep-lines sans-text"><code>$ run\none line</code></pre>');
  assert.equal(keepsLines({ id: 'json-format', engine: {} }, 'json-formatter'), true);
  assert.equal(keepsLines({ id: 'text-stats', engine: { display: { pre: true } } }, 'word-counter'), true);
  assert.equal(keepsLines({ id: 'text-stats', engine: {} }, 'word-counter'), false);

  // Prose beside a table: each in a block of its own. Read as plain text the blocks once ran together.
  const mixed = `${table}\nA sentence of prose that is long enough to run off the side of a phone held upright.\nMore, after it: 3,7\ndata.parquet   written   yes\nrows           3         -`;
  const runs = layoutRuns(mixed);
  assert.ok(Array.isArray(runs) && runs.length >= 3, JSON.stringify(runs));
  const html = agentCliHtml(`$ run\n${mixed}`);
  assert.match(html, /^<pre class="cli agent-cli"><code>\$ run\n<span class="kept-block">/);
  assert.equal(plain(html), `$ run ${mixed}`.replace(/\s+/g, ' '));
  assert.ok(!plain(html).includes('3,7data.parquet'));
  // Every block but the last ends with the line break that followed it; the last has none to draw a blank line with.
  const spans = [...runsHtml(runs as Exclude<typeof runs, string>).matchAll(/<span class="[^"]*">([\s\S]*?)<\/span>/g)].map((m) => m[1]!);
  assert.deepEqual(spans.map((text) => text.endsWith('\n')), spans.map((_, index) => index < spans.length - 1));
  // A blank line between two blocks is the gap above the second, not text.
  const gap = runsHtml([{ text: 'a', kept: true }, { text: '\n\nb', kept: false }]);
  assert.equal(gap, '<span class="kept-block">a\n</span><span class="wrap-block gap">b</span>');
});

test('each licence note belongs to an engine or app the site has, and a tool gets the notes of what it runs', () => {
  const ffmpeg = { version: '5.1.4', source: 'https://ffmpeg.org/releases/ffmpeg-5.1.4.tar.xz', core: '0.12.10', coreSource: 'https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v0.12.10' };
  const engines = new Set(tools.map((tool) => tool.engine.id));
  for (const engine of enginesWithNotices()) assert.ok(engines.has(engine), `no tool runs an engine called ${engine}`);
  for (const app of appsWithNotices()) assert.ok(listedIds().includes(app) && !tools.some((tool) => tool.id === app), `${app} is an app`);
  for (const id of Object.keys(TOOL_MODELS)) assert.ok(listedIds().includes(id), `${id} is a tool or an app`);

  const notes = (id: string) => toolNoticesHtml(tools.find((tool) => tool.id === id)!, ffmpeg);
  assert.equal(notes('text-stats'), '');
  assert.equal(notes('pdf-merge'), '');
  assert.match(notes('audio-converter'), /^<p class="note">In the browser, media tools run FFmpeg 5\.1\.4 compiled to WebAssembly \(ffmpeg\.wasm core 0\.12\.10, GPL-2\.0-or-later\)/);
  assert.deepEqual(linksOf(notes('audio-converter')), ['ffmpeg.wasm -> https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v0.12.10', 'FFmpeg 5.1.4 -> https://ffmpeg.org/releases/ffmpeg-5.1.4.tar.xz']);
  // A tool that runs two things carries both notes: FFmpeg, then the SoundFont's.
  assert.equal((notes('midi-to-mp3').match(/<p class="note">/g) ?? []).length, 2);
  assert.match(notes('midi-to-mp3'), /SpessaSynth/);
  assert.match(notes('document-converter'), /pandoc/);
  assert.equal(notes('markdown-to-docx'), notes('document-converter'));
  assert.match(notes('ip-geolocation-offline'), /^<p class="note"><a href="https:\/\/db-ip\.com">IP Geolocation by DB-IP<\/a>/);
  for (const [id, model] of Object.entries(TOOL_MODELS).filter(([each]) => tools.some((tool) => tool.id === each))) {
    assert.ok(notes(id).includes(`This tool runs ${MODELS[model].title.replace(/&/g, '&amp;')}, licensed`), id);
    assert.ok(notes(id).includes(`<a href="${MODELS[model].source}">`), id);
  }
  // Every media tool that says it needs FFmpeg carries FFmpeg's note, and no tool outside the media section does.
  for (const tool of tools) {
    const says = toolNoticesHtml(tool, ffmpeg).includes('media tools run FFmpeg');
    assert.equal(says, tool.category === 'media' && tool.description.includes('FFmpeg'), tool.id);
  }
  // An app's page says it runs only in the browser, then its own notes.
  assert.equal(appNotesHtml('stopwatch'), `<p class="note">${APP_NOTE}</p>`);
  assert.deepEqual(linksOf(appNotesHtml('remove-object')), [`${MODELS.lama.source.replace('https://', '')} -> ${MODELS.lama.source}`]);
  assert.match(appNotesHtml('step-viewer'), /Open CASCADE Technology/);
});

test('"Your data" lists every key the site stores under, once, and says what leaves the device', () => {
  assert.deepEqual(KEPT.map((item) => item.key).sort(), [...Object.values(KEYS), ...Object.values(SESSION_KEYS)].sort());
  assert.equal(new Set(KEPT.map((item) => item.what)).size, KEPT.length);
  const html = yourDataHtml();
  assert.deepEqual([...html.matchAll(/<h[12][^>]*>([^<]*)<\/h[12]>/g)].map((m) => m[1]), ['Your data', 'Kept in this browser', 'Downloaded AI models', 'What leaves your device', 'Erase everything']);
  for (const item of KEPT) assert.ok(html.includes(keptRowHtml(item)), item.what);
  assert.equal(plain(keptRowHtml(KEPT[0]!)), 'Theme Light or dark, if you picked one with the header button. Header button');
  for (const [title, text] of LEAVES) assert.ok(plain(html).includes(`${title} ${text}`), title);
  // Nothing in it depends on a browser: sizes and buttons go in the parts marked for the browser to fill.
  assert.ok(!/<button|Not stored|\d+ bytes/.test(html));
  assert.equal((html.match(/data-live/g) ?? []).length, KEPT.length + 4);
  // "Works offline" is not claimed anywhere on the site (there is no service worker): see PROOFS in web/src/views.ts.
  assert.ok(!/offline/i.test(html));
  // "Erase everything" says what goes: all that the page lists, the apps' work and the downloaded models included.
  assert.match(plain(html), /Erasing removes everything listed on this page: your settings, history and favourites, what you made in the apps, and any downloaded AI models\./);
});

// "This is all of it" holds only while nothing stores under a name of its own. Every file of the site is read: the
// two that write to the browser's stores are storage.ts (localStorage, under KEYS) and the bingo caller
// (sessionStorage, under SESSION_KEYS), no key is written as a literal, the model cache is the only use of the Cache
// API, and nothing uses IndexedDB or sets a cookie.
test('nothing on the site stores under a name "Your data" does not list', () => {
  const root = new URL('../web/src/', import.meta.url);
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((name) => name.endsWith('.ts') && !name.startsWith('generated'));
  assert.ok(files.length > 100, 'the site\'s own code was read');
  const using = (pattern: RegExp) => files.filter((name) => pattern.test(readFileSync(new URL(name, root), 'utf8'))).sort();
  assert.deepEqual(using(/\b(?:localStorage|sessionStorage)\.setItem\(/), ['apps/games.ts', 'storage.ts']);
  assert.deepEqual(using(/\b(?:localStorage|sessionStorage)\.setItem\(\s*['"`]/), []);
  assert.deepEqual(using(/\b(?:localStorage|sessionStorage)\[|\b(?:localStorage|sessionStorage)\.\w+\s*=[^=]/), []);
  assert.match(readFileSync(new URL('apps/games.ts', root), 'utf8'), /const SAVED = SESSION_KEYS\.bingo;/);
  assert.deepEqual(using(/\bcaches\.open\(/), ['vision-ai.ts']);
  assert.deepEqual(using(/\bindexedDB\.open\(|document\.cookie\s*=[^=]/), []);
});

// "What leaves your device" names every request the site's own server answers for a tool: a route added to
// web/worker.js without a line there fails here. (The other lines are requests to this site's files, and to
// addresses the visitor types.)
test('every request a tool makes to the site\'s server has a line under "What leaves your device"', () => {
  const worker = readFileSync(new URL('../web/worker.js', import.meta.url), 'utf8');
  const routes = [...new Set([...worker.matchAll(/\/api\/([a-z]+)/g)].map((m) => m[1]!))].sort();
  const lines: Record<string, string> = { pwned: 'Breach checks.', rates: 'Exchange rates.', search: 'Search suggestions.' };
  assert.deepEqual(routes, Object.keys(lines).sort());
  const titles = LEAVES.map(([title]) => title);
  for (const route of routes) assert.ok(titles.includes(lines[route]!), route);
  assert.equal(new Set(titles).size, titles.length);
  for (const [title, text] of LEAVES) assert.ok(title.endsWith('.') && text.endsWith('.') && text.length > 40, title);
});

test('the page for a missing address has one heading, one sentence, a place for suggestions and a way home', () => {
  const html = notFoundHtml();
  assert.equal(plain(html), 'No such pageThere is no page at this address.See every tool.');
  assert.deepEqual(linksOf(html), ['See every tool -> /']);
  assert.equal((html.match(/<h1/g) ?? []).length, 1);
  assert.match(html, /<div class="near" data-live><\/div>/);
});
