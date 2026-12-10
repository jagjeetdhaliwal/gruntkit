import { CATEGORIES, runTool, ToolError, type Args, type FileData, type Param, type Tool } from '../../src/registry.ts';
import { apps } from './apps/index.ts';
import type { WebApp } from './apps/types.ts';
import { browserPlatform } from './platform.ts';
import index from './generated/tools-index.json';

// The home page works from a light index; a tool's code is fetched when it is opened.
// Each loader names its module literally so the bundler makes one chunk per group.
const loaders: Record<string, () => Promise<Record<string, unknown>>> = {
  core: () => import('../../src/tools/core.ts'),
  data: () => import('../../src/tools/data.ts'),
  developer: () => import('../../src/tools/developer.ts'),
  text: () => import('../../src/tools/text.ts'),
  calc: () => import('../../src/tools/calc.ts'),
  convert: () => import('../../src/tools/convert.ts'),
  design: () => import('../../src/tools/design.ts'),
  pdf: () => import('../../src/tools/pdf.ts'),
  files: () => import('../../src/tools/files.ts'),
  images: () => import('../../src/tools/images.ts'),
  compose: () => import('../../src/tools/compose.ts'),
};

async function loadTool(id: string): Promise<Tool | undefined> {
  const entry = index.find((candidate) => candidate.id === id);
  const load = entry && loaders[entry.group];
  if (!load) return undefined;
  const lists = Object.values(await load()).filter(Array.isArray) as Tool[][];
  return lists.flat().find((tool) => tool.id === id);
}

const main = document.getElementById('main')!;

type Child = Node | string | null | undefined | false;

/** Tiny element builder. Text is always set as text, never as HTML. */
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { dataset?: Record<string, string> } = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const { dataset, ...rest } = props;
  const el = Object.assign(document.createElement(tag), rest);
  for (const [key, value] of Object.entries(dataset ?? {})) el.dataset[key] = value;
  el.append(...children.filter((c): c is Node | string => Boolean(c)));
  return el;
}

function snippet(label: string, code: string): HTMLElement {
  const button = h('button', { type: 'button', textContent: 'Copy' });
  button.addEventListener('click', () => copy(code, button));
  return h('div', { className: 'snippet' }, h('span', { className: 'label', textContent: label }), h('pre', {}, h('code', { textContent: code })), button);
}

async function copy(text: string, button: HTMLButtonElement) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Copy failed';
  }
  setTimeout(() => (button.textContent = 'Copy'), 1500);
}

const MCP_CONFIG = `{
  "mcpServers": {
    "gruntkit": { "command": "npx", "args": ["-y", "gruntkit", "mcp"] }
  }
}`;
const title = (category: string) => (category === 'pdf' ? 'PDF' : category.charAt(0).toUpperCase() + category.slice(1));

function toolList(filter: string): HTMLElement {
  const query = filter.trim().toLowerCase();
  // Interactive browser-only apps are listed beside the tools, marked as such.
  const entries = [...index.map((tool) => ({ ...tool, webOnly: false })), ...apps.map((app) => ({ ...app, keywords: app.keywords ?? [], webOnly: true }))];
  const matches = entries.filter((tool) =>
    [tool.id, tool.name, tool.description, ...tool.keywords].some((field) => field.toLowerCase().includes(query)),
  );
  const wrap = h('div');
  if (matches.length === 0) {
    wrap.append(h('p', { className: 'empty', textContent: `No tool matches "${filter}".` }));
    return wrap;
  }
  for (const category of CATEGORIES) {
    const group = matches.filter((tool) => tool.category === category);
    if (group.length === 0) continue;
    wrap.append(
      h('h2', { textContent: `${title(category)} · ${group.length}` }),
      h('ul', { className: 'tools' }, ...group.map((tool) =>
        h('li', {}, h('a', { href: `#/${tool.id}` },
          h('span', { className: 'id', textContent: tool.id }, tool.webOnly && h('span', { className: 'tag', textContent: 'browser only' })),
          h('span', { className: 'desc', textContent: tool.description }),
        )),
      )),
    );
  }
  return wrap;
}

function renderHome() {
  document.title = 'Gruntkit: exact utilities for AI agents';
  const filter = h('input', { type: 'search', className: 'filter', placeholder: 'Filter tools…', ariaLabel: 'Filter tools' });
  let list = toolList('');
  filter.addEventListener('input', () => {
    const next = toolList(filter.value);
    list.replaceWith(next);
    list = next;
  });
  const title = h('h1');
  title.append('Grunt work, done ', h('em', { textContent: 'exactly' }), '.');
  main.replaceChildren(
    title,
    h('p', { className: 'lede', textContent: `${index.length} small tools your agent can call instead of guessing: hashes, JSON, CSV, text, maths, PDFs, images. Same tools over MCP, the command line, and this page.` }),
    snippet('Add to your agent (MCP)', MCP_CONFIG),
    snippet('Or call one from a shell', 'npx -y gruntkit hash-sha256 "hello"'),
    h('h2', { textContent: 'Find a tool' }),
    filter,
    list,
  );
}

function renderAgents() {
  document.title = 'For agents · Gruntkit';
  main.replaceChildren(
    h('h1', { className: 'tool-title', textContent: 'For agents' }),
    h('p', { className: 'lede', textContent: 'Language models are unreliable at exact, mechanical work: counting characters, hashing, encoding, diffing. Gruntkit gives them deterministic tools for it. Every tool takes plain arguments and returns plain text.' }),
    h('h2', { textContent: 'MCP server' }),
    snippet('Config for MCP clients', MCP_CONFIG),
    snippet('Claude Code', 'claude mcp add gruntkit -- npx -y gruntkit mcp'),
    h('p', { className: 'empty', textContent: 'The server lists three tools (search_tools, describe_tool, run_tool) so the full catalog does not fill your context. Add --tools id,id to list chosen tools directly, or --all for every tool.' }),
    h('h2', { textContent: 'Command line' }),
    snippet('Find a tool', 'npx -y gruntkit search merge pdf'),
    snippet('List tools as JSON', 'npx -y gruntkit list --json'),
    snippet('See a tool’s parameters', 'npx -y gruntkit describe json-format'),
    snippet('Run with structured output', 'echo \'{"b":1,"a":2}\' | npx -y gruntkit json-format --sort-keys --json'),
    h('h2', { textContent: 'Discovery' }),
    h('p', {}, h('a', { href: '/catalog.json', textContent: 'catalog.json' }), ' lists every tool with a JSON Schema for its input. ', h('a', { href: '/llms.txt', textContent: 'llms.txt' }), ' is the short version.'),
  );
}

async function toFileData(file: File): Promise<FileData> {
  return { name: file.name, type: file.type || 'application/octet-stream', bytes: new Uint8Array(await file.arrayBuffer()) };
}

function field(key: string, param: Param): { el: HTMLElement; read: () => unknown } {
  const id = `f-${key}`;
  const hint = h('span', { className: 'hint', id: `${id}-hint`, textContent: param.description });
  if (param.type === 'file') {
    const input = h('input', { type: 'file', id, multiple: param.multiple === true, accept: param.accept?.join(',') ?? '', required: param.required === true });
    input.setAttribute('aria-describedby', hint.id);
    const label = h('label', { htmlFor: id, textContent: param.required ? `${key} (required)` : key });
    const read = async () => {
      const files = await Promise.all([...(input.files ?? [])].map(toFileData));
      if (files.length === 0) return undefined;
      return param.multiple ? files : files[0];
    };
    return { el: h('div', { className: 'field' }, label, input, hint), read };
  }
  if (param.type === 'boolean') {
    const input = h('input', { type: 'checkbox', id, checked: param.default === true });
    input.setAttribute('aria-describedby', hint.id);
    return { el: h('div', { className: 'field check' }, input, h('div', {}, h('label', { htmlFor: id, textContent: key }), hint)), read: () => input.checked };
  }
  let input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  if (param.type === 'enum') {
    input = h('select', { id }, ...param.values!.map((value) => h('option', { value, textContent: value, selected: value === param.default })));
  } else if (param.type === 'text') {
    input = h('textarea', { id, spellcheck: false });
  } else {
    input = h('input', { id, type: param.type === 'number' ? 'number' : 'text', value: param.default === undefined ? '' : String(param.default) });
  }
  input.setAttribute('aria-describedby', hint.id);
  if (param.required) input.required = true;
  const label = h('label', { htmlFor: id, textContent: param.required ? `${key} (required)` : key });
  // An empty optional field means "use the default", so it is left out of the call.
  const read = () => (input.value === '' && !param.required ? undefined : input.value);
  return { el: h('div', { className: 'field' }, label, input, hint), read };
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function cliCommand(tool: Tool, args: Args): string {
  const parts = ['npx -y gruntkit', tool.id];
  for (const [key, value] of Object.entries(args)) {
    const flag = `--${key.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`;
    if (tool.params[key]?.type === 'file') { for (const file of [value].flat() as FileData[]) parts.push(flag, shellQuote(file.name)); }
    else if (typeof value === 'boolean') { if (value !== (tool.params[key]?.default ?? false)) parts.push(value ? flag : flag.replace('--', '--no-')); }
    else if (String(value) !== String(tool.params[key]?.default ?? '\u0000')) parts.push(flag, shellQuote(String(value)));
  }
  return parts.join(' ');
}

function renderTool(tool: Tool) {
  document.title = `${tool.id} · Gruntkit`;
  const fields = Object.entries(tool.params).map(([key, param]) => ({ key, ...field(key, param) }));
  const status = h('span', { className: 'status', textContent: 'No output yet' });
  const outputText = h('pre', { tabIndex: 0 });
  outputText.setAttribute('aria-label', 'Output');
  const copyButton = h('button', { type: 'button', textContent: 'Copy', disabled: true });
  copyButton.addEventListener('click', () => copy(outputText.textContent ?? '', copyButton));
  const bar = h('div', { className: 'bar' }, status, copyButton);
  bar.setAttribute('role', 'status');
  const commandBox = h('div');

  const downloads = h('ul', { className: 'downloads' });
  let objectUrls: string[] = [];

  const readArgs = async (): Promise<Args> => {
    const entries = await Promise.all(fields.map(async (f) => [f.key, await f.read()] as const));
    return Object.fromEntries(entries.filter(([, value]) => value !== undefined));
  };

  const showFiles = (files: FileData[]) => {
    for (const url of objectUrls) URL.revokeObjectURL(url);
    objectUrls = [];
    downloads.replaceChildren(...files.map((file) => {
      const url = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: file.type }));
      objectUrls.push(url);
      const size = file.bytes.length < 1024 ? `${file.bytes.length} B` : `${(file.bytes.length / 1024).toFixed(1)} KB`;
      return h('li', {},
        file.type.startsWith('image/') && h('img', { src: url, alt: `Preview of ${file.name}` }),
        h('a', { href: url, download: file.name, className: 'btn', textContent: `Download ${file.name}` }),
        h('span', { className: 'hint', textContent: size }),
      );
    }));
  };

  const form = h('form', {}, ...fields.map((f) => f.el), h('div', { className: 'actions' }, h('button', { type: 'submit', className: 'primary', textContent: `Run ${tool.id}` })));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const args = await readArgs();
    try {
      status.textContent = 'Working…';
      const result = await runTool(tool, args, browserPlatform);
      outputText.textContent = result.text;
      showFiles(result.files ?? []);
      status.textContent = 'Done';
      bar.dataset.state = 'ok';
      copyButton.disabled = false;
    } catch (error) {
      if (!(error instanceof ToolError)) throw error;
      outputText.textContent = error.message;
      showFiles([]);
      status.textContent = 'Error';
      bar.dataset.state = 'error';
      copyButton.disabled = true;
    }
    commandBox.replaceChildren(snippet('The same call from a shell', cliCommand(tool, args)));
  });

  main.replaceChildren(
    h('p', { className: 'crumb' }, h('a', { href: '#/', textContent: 'tools' }), ` / ${tool.category} / ${tool.id}`),
    h('h1', { className: 'tool-title', textContent: tool.name }),
    h('p', { className: 'lede', textContent: tool.description }),
    h('div', { className: 'runner' }, form, h('div', {}, h('div', { className: 'output' }, bar, outputText), downloads)),
    h('h2', { textContent: 'Call it from an agent' }),
    commandBox,
    h('p', { className: 'empty', textContent: `MCP tool name: ${tool.id}` }),
  );
  commandBox.replaceChildren(snippet('From a shell', `npx -y gruntkit describe ${tool.id}`));
}

let unmountApp: (() => void) | void;

function renderApp(app: WebApp) {
  document.title = `${app.name} · Gruntkit`;
  const root = h('div', { className: 'app' });
  main.replaceChildren(
    h('p', { className: 'crumb' }, h('a', { href: '#/', textContent: 'tools' }), ` / ${app.category} / ${app.id}`),
    h('h1', { className: 'tool-title', textContent: app.name }),
    h('p', { className: 'lede', textContent: app.description }),
    root,
    h('p', { className: 'empty', textContent: 'This one is interactive and runs only in the browser; it is not part of the MCP server or the command line.' }),
  );
  unmountApp = app.mount(root);
}

let navigation = 0;

async function route() {
  const path = location.hash.replace(/^#\/?/, '');
  const turn = ++navigation;
  // Stop whatever the previous app left running (timers, camera, audio).
  unmountApp?.();
  unmountApp = undefined;
  const app = apps.find((candidate) => candidate.id === path);
  if (index.some((entry) => entry.id === path)) {
    main.replaceChildren(h('p', { className: 'empty', role: 'status', textContent: 'Loading tool…' }));
    let tool: Tool | undefined;
    try {
      tool = await loadTool(path);
    } catch {
      if (turn === navigation) main.replaceChildren(h('p', { className: 'empty', role: 'alert', textContent: 'This tool could not be loaded. Check your connection and reload the page.' }));
      return;
    }
    if (turn !== navigation) return; // The user moved on while it loaded.
    if (tool) renderTool(tool);
    else renderHome();
  }
  else if (app) renderApp(app);
  else if (path === 'agents') renderAgents();
  else renderHome();
  window.scrollTo(0, 0);
}

addEventListener('hashchange', async () => {
  await route();
  main.focus();
});
void route();
