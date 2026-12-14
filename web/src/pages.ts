// The smaller pages, loaded when opened: For agents, Recent and Your data.
import { copyText, h } from './dom.ts';
import { lookup } from './entries.ts';
import { when } from './home.ts';
import { dbipNotice, djvuNotice, ffmpegNotice, fontToolsNotice, pandocNotice } from './tool-page.ts';
import { basicPitchNotice, kokoroNotice, spleeterNotice } from './audio-ai-notices.ts';
import { MODELS, TOOL_MODELS, modelMegabytes, type AiModel } from '../../src/engines/vision-ai/models.ts';
import { assimpNotice, libredwgNotice, occtNotice, rnnoiseNotice, soundfontNotice } from './heavy-notices.ts';
import { LEAVES } from './views.ts';
import { CHANGED, KEYS, PREFIX, clearRecent, eraseAll, formatBytes, recent, removeRecent, stored } from './storage.ts';

const MCP_CONFIG = `{
  "mcpServers": {
    "gruntkit": { "command": "npx", "args": ["-y", "gruntkit", "mcp"] }
  }
}`;

function snippet(label: string, code: string): HTMLElement {
  const button = h('button', { type: 'button', className: 'btn copy', textContent: 'Copy', attrs: { 'aria-label': `Copy: ${label}` } });
  button.addEventListener('click', () => void copyText(code, button));
  return h('div', { className: 'snippet' }, h('span', { className: 'label', textContent: label }), h('pre', {}, h('code', { textContent: code })), button);
}

const intro = (title: string, lede: string | Node) => h('header', { className: 'page-head' }, h('h1', { className: 'tool-title', textContent: title }), h('p', { className: 'lede' }, lede));

export function renderAgents(main: HTMLElement): void {
  main.replaceChildren(h('div', { className: 'prose' },
    intro('For agents', 'Language models are unreliable at exact, mechanical work: counting characters, hashing, encoding, diffing. Gruntkit gives them deterministic tools for it. Every tool takes plain arguments and returns plain text.'),
    h('h2', { textContent: 'MCP server' }),
    snippet('Config for MCP clients', MCP_CONFIG),
    snippet('Claude Code', 'claude mcp add gruntkit -- npx -y gruntkit mcp'),
    h('p', { className: 'note', textContent: 'The server lists three tools (search_tools, describe_tool, run_tool) so the full catalog does not fill your context. Add --tools id,id to list chosen tools directly, or --all for every tool.' }),
    h('h2', { textContent: 'Command line' }),
    snippet('Find a tool', 'npx -y gruntkit search merge pdf'),
    snippet('List tools as JSON', 'npx -y gruntkit list --json'),
    snippet('See a tool’s parameters', 'npx -y gruntkit describe json-format'),
    snippet('Run with structured output', 'echo \'{"b":1,"a":2}\' | npx -y gruntkit json-format --sort-keys --json'),
    h('h2', { textContent: 'Discovery' }),
    h('p', {}, h('a', { href: '/catalog.json', textContent: 'catalog.json' }), ' lists every tool with a JSON Schema for its input. ', h('a', { href: '/llms.txt', textContent: 'llms.txt' }), ' is the short version.'),
    h('h2', { textContent: 'Audio and video' }),
    h('p', { className: 'note', textContent: 'The media tools need FFmpeg. The command line and MCP server use the ffmpeg and ffprobe on your PATH (brew install ffmpeg, apt install ffmpeg, or ffmpeg.org); Gruntkit does not ship them.' }),
    ffmpegNotice(),
    h('h2', { textContent: 'Document conversion' }),
    h('p', { className: 'note', textContent: 'The document converters need pandoc. The command line and MCP server use a pandoc on your PATH (brew install pandoc, winget install pandoc, or pandoc.org), or the official pandoc.wasm saved as ~/.cache/gruntkit/pandoc/pandoc.wasm or named by GRUNTKIT_PANDOC_WASM; Gruntkit does not ship it.' }),
    pandocNotice(),
    h('h2', { textContent: 'AI image models' }),
    h('p', { className: 'note', textContent: 'The AI image tools run permissively licensed models with ONNX Runtime (onnxruntime-web, MIT, downloaded on first use). The command line and MCP server download each model once from gruntkit.com into ~/.cache/gruntkit/<model>/<version>/ and check its SHA-256; set GRUNTKIT_NO_DOWNLOAD=1 to forbid that, or GRUNTKIT_AI_MODELS to a folder that holds them. Their results come from neural networks, so check them.' }),
    h('ul', {}, ...(Object.values(MODELS) as AiModel[]).filter((model) => model.name !== 'onnxruntime').map((model) =>
      h('li', {}, h('a', { href: model.source, textContent: model.title }), `, ${model.licence}, about ${modelMegabytes(model)} MB: `,
        ...Object.entries(TOOL_MODELS).filter(([, name]) => name === model.name).flatMap(([id], i) => [i ? ', ' : '', h('a', { href: `/${id}`, textContent: id })])))),
    h('h2', { textContent: 'DjVu' }),
    h('p', { className: 'note', textContent: 'djvu-to-pdf needs DjVu.js, which is GPL-2.0-or-later and not shipped with Gruntkit. The command line and MCP server look for it at ~/.cache/gruntkit/djvujs/djvu.js or the path in GRUNTKIT_DJVUJS, and run it only if it is the exact release Gruntkit was checked against.' }),
    djvuNotice(),
    h('h2', { textContent: '3D, CAD and audio libraries' }),
    h('p', { className: 'note', textContent: 'fbx-to-glb, step-to-glb, noise-reduction and midi-to-mp3 use npm packages (assimpjs, occt-import-js, @jitsi/rnnoise-wasm, spessasynth_core) that the command line and MCP server download once from the npm registry on first use, checked against pinned hashes. dwg-to-dxf (LibreDWG) and midi-to-mp3 (the SoundFont) also fetch pinned files from gruntkit.com/vendor/ into ~/.cache/gruntkit/. Set GRUNTKIT_NO_DOWNLOAD=1 to forbid downloads.' }),
    assimpNotice(), occtNotice(), libredwgNotice(), rnnoiseNotice(), soundfontNotice(),
    h('h2', { textContent: 'AI audio models' }),
    h('p', { className: 'note', textContent: 'vocal-remover, audio-to-midi and text-to-speech run open models in ONNX Runtime (onnxruntime-web 1.31.1, which the command line and MCP server download once from the npm registry, checked against its pinned hash). The models, voices and dictionaries are fetched once from gruntkit.com/vendor/, checked against the SHA-256 pinned in Gruntkit, and kept in ~/.cache/gruntkit/. Their results come from models, so they are estimates rather than exact. GRUNTKIT_NO_DOWNLOAD=1 forbids the downloads.' }),
    spleeterNotice(), basicPitchNotice(), kokoroNotice(),
    h('h2', { textContent: 'Fonts and IP addresses' }),
    h('p', { className: 'note', textContent: 'otf-to-ttf runs fontTools in Pyodide, and ip-geolocation-offline reads the DB-IP Lite tables. The command line and MCP server download each once from gruntkit.com, check it against the SHA-256 pinned in Gruntkit, and keep it in ~/.cache/gruntkit/. GRUNTKIT_NO_DOWNLOAD=1 forbids the downloads.' }),
    fontToolsNotice(),
    dbipNotice(),
  ));
}

export function renderRecent(main: HTMLElement): () => void {
  const list = h('ul', { className: 'card-list big' });
  const clear = h('button', { type: 'button', className: 'btn', textContent: 'Clear recent' });
  clear.addEventListener('click', () => clearRecent());
  const draw = () => {
    const items = recent().filter((item) => lookup(item.id));
    clear.hidden = items.length === 0;
    list.replaceChildren(...(items.length ? items.map((item) => {
      const entry = lookup(item.id)!;
      const remove = h('button', { type: 'button', className: 'x-btn', textContent: '×', attrs: { 'aria-label': `Remove ${entry.name} from recent` } });
      remove.addEventListener('click', () => removeRecent(item.id));
      return h('li', { className: 'row' }, h('a', { href: `/${item.id}`, className: 'row-link' },
        h('span', { className: 'row-name', textContent: entry.name }), h('span', { className: 'tid dim', textContent: item.id }), h('span', { className: 'small', textContent: when(item.at) })), remove);
    }) : [h('li', { className: 'empty-row', textContent: 'Nothing yet. The tools you open appear here, newest first.' })]));
  };
  draw();
  addEventListener(CHANGED, draw);
  main.replaceChildren(h('div', { className: 'prose' },
    intro('Recent', 'The last 20 tools you opened, kept in this browser only. Search ranks them a little higher.'),
    h('div', { className: 'card' }, list), h('div', { className: 'actions' }, clear)));
  return () => removeEventListener(CHANGED, draw);
}

const KEPT: { key: string; what: string; why: string; where: string; href?: string }[] = [
  { key: KEYS.theme, what: 'Theme', why: 'Light or dark, if you picked one with the header button.', where: 'Header button' },
  { key: KEYS.sidebar, what: 'Sidebar size', why: 'Whether you collapsed the sidebar.', where: 'Sidebar button' },
  { key: KEYS.recent, what: 'Recently visited tools', why: 'The last 20 tools you opened and when. Shown on the home page and used to order search results.', where: 'Clear on the recent page', href: '/recent' },
  { key: KEYS.favourites, what: 'Favourites', why: 'The tools you starred. Export them to move to another browser.', where: 'Manage on the favourites page', href: '/favourites' },
  { key: KEYS.whiteboard, what: 'Whiteboard drawing', why: 'What you drew on the whiteboard, so it is still there next time.', where: 'Clear on the whiteboard', href: '/whiteboard' },
  { key: KEYS.ruler, what: 'Screen ruler calibration', why: 'How many pixels make a millimetre on your screen, once you calibrate the ruler.', where: 'Forget calibration on the ruler', href: '/ruler' },
  { key: KEYS.flashcards, what: 'Flashcards', why: 'The decks you made, so you can study them again.', where: 'Clear it in the flashcards', href: '/flashcards' },
  { key: KEYS.tally, what: 'Tally counter', why: 'The counts you are keeping.', where: 'Clear it in the tally counter', href: '/tally-counter' },
  { key: KEYS.scoreboard, what: 'Scoreboard', why: 'The teams and scores on the board.', where: 'Clear it in the scoreboard', href: '/scoreboard' },
  { key: KEYS.todo, what: 'To-do list', why: 'Your tasks and which are done.', where: 'Clear it in the to-do list', href: '/todo-list' },
  { key: KEYS.kanban, what: 'Kanban board', why: 'Your columns and cards.', where: 'Clear it in the kanban board', href: '/kanban-board' },
  { key: KEYS.habits, what: 'Habit tracker', why: 'Your habits and the days you ticked.', where: 'Clear it in the habit tracker', href: '/habit-tracker' },
  { key: KEYS.mindMap, what: 'Mind map', why: 'Your outline, when it differs from the sample.', where: 'Clear it in the mind map', href: '/mind-map' },
  { key: KEYS.teleprompter, what: 'Teleprompter', why: 'Your script and reading settings.', where: 'Clear it in the teleprompter', href: '/teleprompter' },
  { key: KEYS.slides, what: 'Markdown slides', why: 'Your deck, when it differs from the sample.', where: 'Clear it in Markdown slides', href: '/markdown-slides' },
  { key: KEYS.diagram, what: 'Diagram', why: 'Your diagram text and colours.', where: 'Clear it in the diagram editor', href: '/diagram-editor' },
  { key: KEYS.latex, what: 'LaTeX document', why: 'Your document, when it differs from the sample.', where: 'Clear it in the LaTeX editor', href: '/latex-editor' },
  { key: KEYS.epubReader, what: 'EPUB reader', why: 'Your text size and page colours, and the section you reached in each book (by its title, not its text).', where: 'Open the EPUB reader', href: '/epub-reader' },
  { key: KEYS.soundMeter, what: 'Sound meter calibration', why: 'The level you set for your microphone, when it is not the standard 100.', where: 'Set it back to 100 in the sound meter', href: '/sound-meter' },
];

export function renderYourData(main: HTMLElement): () => void {
  const rows = h('div', { className: 'kept' });
  const total = h('strong');
  const erase = h('button', { type: 'button', className: 'btn-danger', textContent: 'Erase all' });
  const confirmBox = h('div', { className: 'confirm', hidden: true, attrs: { role: 'group', 'aria-label': 'Confirm erasing' } });
  const done = h('p', { className: 'small', attrs: { 'aria-live': 'polite' } });

  const draw = () => {
    const all = stored();
    const size = new Map(all.map((entry) => [entry.key, entry.bytes]));
    rows.replaceChildren(...KEPT.map((item) => h('div', { className: 'kept-row' },
      h('div', { className: 'kept-what' }, h('span', { className: 'kept-name', textContent: item.what }), h('span', { className: 'small', textContent: item.why })),
      h('span', { className: 'kept-size', textContent: size.has(item.key) ? formatBytes(size.get(item.key)!) : 'Not stored' }),
      item.href ? h('a', { className: 'kept-where', href: item.href, textContent: item.where }) : h('span', { className: 'kept-where', textContent: item.where }))));
    // Anything else on this site's storage is listed too, so the page is the whole truth.
    const known = new Set(KEPT.map((item) => item.key));
    for (const entry of all.filter((item) => !known.has(item.key))) {
      rows.append(h('div', { className: 'kept-row' },
        h('div', { className: 'kept-what' }, h('span', { className: 'kept-name', textContent: entry.key }), h('span', { className: 'small', textContent: entry.key.startsWith(PREFIX) ? 'Left by another version of this site.' : 'Not written by Gruntkit’s own pages.' })),
        h('span', { className: 'kept-size', textContent: formatBytes(entry.bytes) }), h('span', { className: 'kept-where', textContent: 'Erase all' })));
    }
    const bytes = all.reduce((sum, entry) => sum + entry.bytes, 0);
    total.textContent = bytes === 0 ? 'Nothing is' : `${formatBytes(bytes)} ${bytes === 1 ? 'is' : 'are'}`;
    erase.disabled = bytes === 0;
  };

  // The AI image tools' models, kept with the Cache API (they are far too big for localStorage).
  const models = h('div', { className: 'kept' });
  const eraseModelsButton = h('button', { type: 'button', className: 'btn', textContent: 'Erase downloaded models', hidden: true });
  const modelsSection = h('section', { className: 'block', hidden: true }, h('h2', { textContent: 'Downloaded AI models' }),
    h('p', { className: 'small', textContent: 'The AI image tools download their model once and keep it in this browser’s cache, so they work offline and quickly next time. Nothing about your pictures is kept.' }),
    models, h('div', { className: 'actions' }, eraseModelsButton));
  const drawModels = async () => {
    const { cachedModels } = await import('./vision-ai.ts');
    const files = await cachedModels().catch(() => []);
    models.replaceChildren(...files.map((file) => h('div', { className: 'kept-row' },
      h('div', { className: 'kept-what' }, h('span', { className: 'kept-name', textContent: decodeURIComponent(new URL(file.url).pathname.replace(/^\/vendor\//, '')) })),
      h('span', { className: 'kept-size', textContent: formatBytes(file.bytes) }), h('span', { className: 'kept-where', textContent: 'Erase downloaded models' }))));
    modelsSection.hidden = files.length === 0;
    eraseModelsButton.hidden = files.length === 0;
  };
  const forgetModels = async () => {
    const { eraseModels } = await import('./vision-ai.ts');
    await eraseModels();
    await drawModels();
  };
  eraseModelsButton.addEventListener('click', () => void forgetModels().then(() => { done.textContent = 'The downloaded models were erased.'; }));
  void drawModels();

  const yes = h('button', { type: 'button', className: 'btn-danger', textContent: 'Yes, erase everything' });
  const no = h('button', { type: 'button', className: 'btn', textContent: 'Keep it' });
  confirmBox.append(h('p', { textContent: 'Erase your theme, sidebar setting, recent tools and favourites from this browser? This cannot be undone.' }), h('div', { className: 'actions' }, yes, no));
  erase.addEventListener('click', () => { confirmBox.hidden = false; erase.hidden = true; no.focus(); });
  no.addEventListener('click', () => { confirmBox.hidden = true; erase.hidden = false; erase.focus(); });
  yes.addEventListener('click', () => {
    eraseAll();
    void forgetModels();
    confirmBox.hidden = true;
    erase.hidden = false;
    done.textContent = 'Erased. This browser now keeps nothing for Gruntkit.';
    erase.focus();
  });

  draw();
  addEventListener(CHANGED, draw);
  main.replaceChildren(h('div', { className: 'prose' },
    intro('Your data', 'There are no accounts, and the tools run on your device, so no server ever sees your files or what you type into a tool. This browser keeps a few small things so the site remembers you. This is all of it.'),
    h('section', { className: 'block' }, h('h2', { textContent: 'Kept in this browser' }), rows),
    modelsSection,
    h('section', { className: 'block' }, h('h2', { textContent: 'What leaves your device' }),
      h('ul', { className: 'leaves' }, ...LEAVES.map(([title, text]) => h('li', {}, h('strong', { textContent: title }), ` ${text}`)))),
    h('section', { className: 'erase-box' },
      h('div', {}, h('h2', { textContent: 'Erase everything' }),
        h('p', {}, total, ' stored here. Erasing resets the theme and sidebar and removes your history and favourites.'), done),
      h('div', {}, erase, confirmBox)),
  ));
  return () => removeEventListener(CHANGED, draw);
}
