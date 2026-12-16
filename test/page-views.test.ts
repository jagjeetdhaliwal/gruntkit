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
import { BUDGET_BYTES } from '../web/src/offline-rules.ts';
import { KEYS, SESSION_KEYS, formatBytes } from '../web/src/storage.ts';
import { fieldCondition, fieldLabel, openingFields, paramName, refusalText } from '../web/src/labels.ts';
import { acceptedText, agentCliHtml, capitalFirst, carriedExample, chanceNoteHtml, exampleHtml, exampleValue, excerpt, fileNoteText, fileSize, keepsLines, layoutRuns, ledeHtml, limitsHtml, notFoundHtml, runsHtml, LEAVES, LIMITS_LEAD, ONE_POSSIBLE_RESULT, WHOLE_RESULT, type Entry, type Worked } from '../web/src/views.ts';
import { KEPT, keptRowHtml, yourDataHtml } from '../web/src/your-data-view.ts';

/** HTML read as a reader without styles gets it: tags dropped, entities read, white space run together. */
const plain = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const linksOf = (html: string) => [...html.matchAll(/<a href="([^"]*)">([^<]*)<\/a>/g)].map((m) => `${m[2]} -> ${m[1]}`);

const entry = (id: string, more: Partial<Entry> = {}): Entry => ({ id, name: id, description: '', keywords: [], kind: 'tool', ...more });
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
  // Every tool that needs FFmpeg carries FFmpeg's note, and no other tool does.
  for (const tool of tools) {
    const says = toolNoticesHtml(tool, ffmpeg).includes('media tools run FFmpeg');
    assert.equal(says, tool.needs === 'ffmpeg', tool.id);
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
  assert.deepEqual([...html.matchAll(/<h[12][^>]*>([^<]*)<\/h[12]>/g)].map((m) => m[1]), ['Your data', 'Kept in this browser', 'Downloaded AI models', 'Pages kept for offline use', 'What leaves your device', 'Erase everything']);
  for (const item of KEPT) assert.ok(html.includes(keptRowHtml(item)), item.what);
  assert.equal(plain(keptRowHtml(KEPT[0]!)), 'Theme Light or dark, if you picked one with the header button. Header button');
  for (const [title, text] of LEAVES) assert.ok(plain(html).includes(`${title} ${text}`), title);
  // Nothing in it depends on a browser: sizes and buttons go in the parts marked for the browser to fill.
  assert.ok(!/<button|Not stored|\d+ bytes/.test(html));
  assert.equal((html.match(/data-live/g) ?? []).length, KEPT.length + 5);
  // Offline use is claimed only for the pages a visitor has opened, which the service worker keeps (offline-sw.ts),
  // and the budget it states is the one the worker keeps to.
  assert.match(plain(html), /Each page you open here is kept in this browser with the files it used/);
  assert.match(plain(html), /Nothing is downloaded for a page you have not opened\./);
  assert.ok(plain(html).includes(`Beyond ${BUDGET_BYTES / 2 ** 20} MB, or a third of the space this browser gives the site`));
  // "Erase everything" says what goes: all that the page lists, the apps' work, the models and the offline copies included.
  assert.match(plain(html), /Erasing removes everything listed on this page: your settings, history and favourites, what you made in the apps, any downloaded AI models and the pages kept for offline use\./);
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
  // Cache Storage is opened by the model cache, which is not the AI tools' own code (Your data lists and erases the
  // models without loading that), and by the offline copies' service worker and the page side that lists and clears
  // them, under names that start with CACHE_PREFIX.
  assert.deepEqual(using(/\bcaches\.(?:open|delete)\(/), ['model-cache.ts', 'offline-sw.ts', 'offline.ts']);
  assert.doesNotMatch(readFileSync(new URL('pages.ts', root), 'utf8'), /vision-ai/);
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

// ----- the worked example under a tool's form, and what a page says of a tool's files -----

test('a long result is cut at the end of a line and says how many characters it leaves out', () => {
  assert.equal(excerpt('short'), 'short');
  assert.equal(excerpt('x'.repeat(WHOLE_RESULT)), 'x'.repeat(WHOLE_RESULT), 'a result at the limit is shown whole');
  const rows = Array.from({ length: 200 }, (_, i) => `row ${i},value ${i}`).join('\n');
  const cut = excerpt(rows);
  const lines = cut.split('\n');
  const last = lines.pop()!;
  assert.match(last, /^… and [\d,]+ more characters, not shown here\.$/);
  // Whole rows, the first ones, and the count is exact: what is shown plus what is counted is the whole text.
  assert.ok(rows.startsWith(`${lines.join('\n')}\n`));
  assert.match(lines.at(-1)!, /^row \d+,value \d+$/);
  const left = Number(/and ([\d,]+) more/.exec(last)![1]!.replaceAll(',', ''));
  assert.equal(lines.join('\n').length + 1 + left, rows.length);
  // One long line has no line end to cut at: it is cut where the limit falls, never inside a character.
  const emoji = '😀'.repeat(1000);
  const one = excerpt(emoji).split('\n')[0]!;
  assert.ok(emoji.startsWith(one) && !/[\uD800-\uDBFF]$/.test(one), 'no half of a surrogate pair is left at the cut');
  assert.equal(one.length + Number(/and ([\d,]+) more/.exec(excerpt(emoji))![1]!.replaceAll(',', '')), emoji.length);
  // The same text gives the same excerpt: a page built twice says the same.
  assert.equal(excerpt(rows), cut);
});

test('a file in an example reads as its name, what it is, its size in decimal units and what else is known', () => {
  assert.deepEqual([0, 999, 1000, 735_100, 999_949, 1_000_000, 12_345_678].map(fileSize), ['0 B', '999 B', '1.0 kB', '735.1 kB', '999.9 kB', '1.0 MB', '12.3 MB']);
  assert.equal(fileNoteText({ name: 'sample.pdf', kind: 'PDF document', bytes: 2203, facts: ['3 pages'] }), 'sample.pdf (PDF document, 2.2 kB, 3 pages)');
  assert.equal(fileNoteText({ name: 'data.bin', kind: '', bytes: 12 }), 'data.bin (12 B)', 'a file of no known kind says only its size');
});

test('a value in an example reads as the form shows it', () => {
  assert.equal(exampleValue(true), 'ticked');
  assert.equal(exampleValue(false), 'unticked');
  assert.equal(exampleValue(''), '(empty)');
  assert.equal(exampleValue(12.5), '12.5');
  assert.equal(exampleValue('bold', { type: 'enum', valueLabels: { bold: 'Bold (𝐀𝐛𝐜)' } }), 'Bold (𝐀𝐛𝐜)');
  assert.equal(exampleValue('top-left', { type: 'enum' }), 'Top left', 'a choice with no label of its own reads as words');
  assert.equal(exampleValue('flex-start', { type: 'enum', asWritten: true }), 'flex-start');
  assert.equal(exampleValue('bold', { type: 'string', valueLabels: { bold: 'Bold' } }), 'bold', 'only a list has labels for its values');
  assert.equal(capitalFirst('iPhone sizes'), 'iPhone sizes');
  assert.equal(capitalFirst('counts words'), 'Counts words');
});

test('the example block is drawn the same from what a built page carries as from the run itself', () => {
  const worked: Worked = { title: 'two files joined', input: [['PDF files', 'a.pdf (PDF document, 1.1 kB, 1 page)'], ['PDF files', 'b.pdf (PDF document, 1.3 kB, 2 pages)'], ['Keep bookmarks', 'ticked']], files: ['merged.pdf (PDF document, 2.0 kB, 3 pages)'] };
  const output = 'Merged 2 PDFs into merged.pdf: 3 pages.';
  const command = "$ npx -y gruntkit pdf-merge --inputs 'a.pdf' --inputs 'b.pdf' --bookmarks";
  const built = exampleHtml('Merge PDF', worked, output);
  // What the page carries: data-first (the command, then the output) and data-example (the rest), as attributes.
  const read = carriedExample(`${command}\n${output}`, JSON.stringify(worked))!;
  assert.equal(exampleHtml('Merge PDF', read.example, read.output), built);
  assert.equal(plain(built), 'Merge PDF example Two files joined. Input PDF files a.pdf (PDF document, 1.1 kB, 1 page) PDF files b.pdf (PDF document, 1.3 kB, 2 pages) Keep bookmarks ticked Result Merged 2 PDFs into merged.pdf: 3 pages. merged.pdf (PDF document, 2.0 kB, 3 pages)');
  assert.equal((built.match(/<h2>/g) ?? []).length, 1);
  assert.doesNotMatch(built, /npx|gruntkit/, 'the block is in plain terms: the command stays in the agent box');
  // A command that runs over several lines (a value with line ends in it) does not leak into the result.
  const long: Worked = { input: [['Text', 'one\ntwo']], commandLines: 2 };
  assert.equal(carriedExample("$ npx -y gruntkit word-count --input 'one\ntwo'\n2 words", JSON.stringify(long))!.output, '2 words');
  // Line ends inside a command are counted as a browser hands them to the script: a page written with "a\r\nb\rc"
  // in an attribute is read back as "a\nb\nc", and the result still starts where the command stops.
  const returns: Worked = { input: [['Text', 'a\r\nb\rc']], commandLines: 3 };
  for (const written of ["$ x --input 'a\r\nb\rc'\nA\r\nB", "$ x --input 'a\nb\nc'\nA\nB"]) assert.equal(carriedExample(written, JSON.stringify(returns))!.output, 'A\nB');
  // An example with files and no text has an empty result text, and one with text and no title has no title line.
  assert.equal(carriedExample('$ npx -y gruntkit x', JSON.stringify({ input: [] }))!.output, '');
  assert.doesNotMatch(exampleHtml('X', { input: [] }, ''), /worked-title|<pre|<dl/);
  // Markup in a value or a result is text, never HTML.
  assert.match(exampleHtml('X', { input: [['HTML', '<b>&']] }, '<script>'), /<dd>&lt;b&gt;&amp;<\/dd>.*<code>&lt;script&gt;<\/code>/);
  // No example on the page, or one that cannot be read: nothing is drawn.
  assert.equal(carriedExample(undefined, undefined), undefined);
  assert.equal(carriedExample('$ x\ny', undefined), undefined);
  assert.equal(carriedExample('$ x\ny', '{not json'), undefined);
  assert.equal(carriedExample('$ x\ny', '{"title":"t"}'), undefined);
  // A result that keeps its lines, or is set in the text face, is marked as the page's results are.
  assert.match(exampleHtml('X', { input: [] }, 'a\n  b', { keep: true, sans: true }), /<pre class="worked-text keep-lines sans-text">/);
  // A result that follows random numbers is said to be one of many beside the result, not inside it: the <pre>
  // holds what was printed and nothing else.
  const byChance = exampleHtml('X', { input: [], chance: true }, 'heads');
  assert.match(byChance, /<pre class="worked-text"><code>heads<\/code><\/pre> <p class="result-note">One possible result: [^<]*<\/p><\/div>/);
  assert.doesNotMatch(exampleHtml('X', { input: [] }, 'heads'), /result-note/);
  assert.equal(chanceNoteHtml(true), `<p class="result-note">${ONE_POSSIBLE_RESULT}</p>`);
  assert.equal(chanceNoteHtml(false), '');
  assert.equal(chanceNoteHtml(undefined), '');
});

test('the formats of a file field are read from the list its file picker is given', () => {
  assert.equal(acceptedText(undefined), 'any file type');
  assert.equal(acceptedText([]), 'any file type');
  assert.equal(acceptedText(['.pdf']), '.pdf');
  assert.equal(acceptedText(['image/*']), 'image files');
  assert.equal(acceptedText(['image/*', '.heic', '.heif']), 'image files, .heic, .heif');
  assert.equal(acceptedText(['audio/*', 'video/*']), 'audio files, video files');
  assert.equal(acceptedText(['image/gif', 'image/png', 'image/webp', 'image/svg+xml']), 'GIF, PNG, WebP, SVG');
  assert.equal(acceptedText(['application/pdf', '.pdf']), '.pdf', 'an extension says what its media type would say again');
  // Every list a tool gives reads as something: no empty text, nothing left as a raw pattern.
  for (const tool of tools) {
    for (const [key, param] of Object.entries(tool.params)) {
      if (param.type !== 'file') continue;
      const text = acceptedText(param.accept);
      assert.ok(text.length > 0 && !text.includes('/*') && !/^, |, $|, ,/.test(text), `${tool.id} ${key}: "${text}"`);
    }
  }
});

test('a built page names the fields its form opens with, under the labels the form gives them', () => {
  const params = {
    input: { type: 'file', description: 'The PDF', required: true, label: 'PDF file' },
    mode: { type: 'enum', description: 'How', values: ['fast', 'small'], default: 'fast' },
    quality: { type: 'number', description: 'JPEG quality, with mode small.' },
    keepMetadata: { type: 'boolean', description: 'Keep the metadata' },
    check: { type: 'boolean', description: 'Ask the breach list', online: true },
    table: { type: 'text', description: 'A table to use', agentOnly: true },
  } as const;
  const labels = openingFields(params).map((field) => field.label);
  assert.ok(labels.includes('PDF file (required)') && labels.includes('Keep metadata'));
  assert.ok(!labels.some((label) => /breach|table/i.test(label)), 'an option that goes online or is for agents has no field');
  assert.equal(paramName('input', params.input), 'PDF file');
  assert.equal(paramName('keepMetadata', params.keepMetadata), 'Keep metadata');
  assert.equal(fieldLabel('input', params.input), 'PDF file (required)');
  // Across the site: the list is the form's own rule (fieldCondition) read for the value each list opens on.
  for (const tool of tools) {
    const fields = openingFields(tool.params);
    const keys = new Set(fields.map((field) => field.key));
    for (const [key, param] of Object.entries(tool.params)) {
      if (param.online || param.agentOnly) { assert.ok(!keys.has(key), `${tool.id} ${key}`); continue; }
      if (!fieldCondition(key, param, tool.params)) assert.ok(keys.has(key), `${tool.id}: ${key} is always on the form, so the built page names it`);
    }
    for (const field of fields) assert.ok(field.label.trim().length > 0, `${tool.id} ${field.key}`);
  }
  // A page under another name opens with what that name sets.
  for (const alias of aliases) {
    const tool = alias.app || !alias.preset ? undefined : tools.find((each) => each.id === alias.target);
    if (tool) assert.ok(openingFields(tool.params, alias.preset as Record<string, unknown>).length > 0, alias.id);
  }
});

test('a refusal is worded for a page as the form words it', () => {
  const params = { input: { type: 'file', description: 'The PDF', label: 'PDF file' }, pageRange: { type: 'string', description: 'Pages' } } as const;
  assert.equal(refusalText('pdf-split', 'pdf-split: this PDF is encrypted', params), 'pdf-split: this PDF is encrypted');
  assert.equal(refusalText('pdf-split', 'pdf-split: "input" is required', params, { key: 'input', empty: true }), 'Choose a file for “PDF file”.');
  assert.equal(refusalText('pdf-split', 'pdf-split: "pageRange" is required', params, { key: 'pageRange', empty: true }), 'Enter a value for “Page range”.');
  assert.equal(refusalText('pdf-split', 'pdf-split: page 9 is past the end', params, { key: 'pageRange', empty: false }), 'Page 9 is past the end');
});

test('a size is written in the largest unit that fits: bytes, KB, MB, GB', () => {
  const cases: [number, string][] = [[0, '0 bytes'], [1, '1 byte'], [1023, '1023 bytes'], [1024, '1.0 KB'], [2048, '2.0 KB'], [1024 ** 2 - 1, '1.0 MB'], [1024 ** 2, '1.0 MB'],
    [133_169_152, '127.0 MB'], [1024 ** 3 - 1, '1.00 GB'], [1024 ** 3, '1.00 GB'], [5 * 1024 ** 3 + 512 * 1024 ** 2, '5.50 GB']];
  for (const [bytes, text] of cases) assert.equal(formatBytes(bytes), text, String(bytes));
});

test('a page\'s limits are the tool\'s own sentences, each in quotation marks, with no title of the example behind it', () => {
  assert.equal(limitsHtml('Compress PDF', []), '', 'a tool with nothing to refuse has no such section');
  const html = limitsHtml('Compress PDF', ['notes.txt is not a PDF file; choose a PDF', 'Give “Top text”, “Bottom text” or both', '<b> & "x"']);
  assert.equal(html, `<h2>Compress PDF limits</h2><p class="limits-lead">${LIMITS_LEAD}</p><ul class="limits">`
    + '<li>“notes.txt is not a PDF file; choose a PDF”</li><li>“Give “Top text”, “Bottom text” or both”</li><li>“&lt;b&gt; &amp; &quot;x&quot;”</li></ul>');
  // The function takes sentences and nothing else: there is no way to hand it a title to print in front of one.
  assert.equal(limitsHtml.length, 2);
  for (const line of html.match(/<li>.*?<\/li>/g)!) assert.match(line, /^<li>“.*”<\/li>$/);
  assert.equal(LIMITS_LEAD, 'What it says when it refuses a job:');
});
