import { runTool, ToolError, type Args, type Param, type Tool } from '../../src/registry.ts';
import { getTool, tools } from '../../src/tools.ts';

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
const CATEGORY_TITLES: Record<string, string> = { data: 'Data', encoding: 'Encoding', security: 'Security', text: 'Text', time: 'Time' };

function toolList(filter: string): HTMLElement {
  const query = filter.trim().toLowerCase();
  const matches = tools.filter((tool) =>
    [tool.id, tool.name, tool.description, ...tool.keywords].some((field) => field.toLowerCase().includes(query)),
  );
  const wrap = h('div');
  if (matches.length === 0) {
    wrap.append(h('p', { className: 'empty', textContent: `No tool matches "${filter}".` }));
    return wrap;
  }
  for (const [category, title] of Object.entries(CATEGORY_TITLES)) {
    const group = matches.filter((tool) => tool.category === category);
    if (group.length === 0) continue;
    wrap.append(
      h('h2', { textContent: `${title} · ${group.length}` }),
      h('ul', { className: 'tools' }, ...group.map((tool) =>
        h('li', {}, h('a', { href: `#/${tool.id}` },
          h('span', { className: 'id', textContent: tool.id }),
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
    h('p', { className: 'lede', textContent: `${tools.length} small tools your agent can call instead of guessing: hashes, encodings, JSON, CSV, diffs, timestamps. Same tools over MCP, the command line, and this page.` }),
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
    h('h2', { textContent: 'Command line' }),
    snippet('List tools as JSON', 'npx -y gruntkit list --json'),
    snippet('See a tool’s parameters', 'npx -y gruntkit describe json-format'),
    snippet('Run with structured output', 'echo \'{"b":1,"a":2}\' | npx -y gruntkit json-format --sort-keys --json'),
    h('h2', { textContent: 'Discovery' }),
    h('p', {}, h('a', { href: '/catalog.json', textContent: 'catalog.json' }), ' lists every tool with a JSON Schema for its input. ', h('a', { href: '/llms.txt', textContent: 'llms.txt' }), ' is the short version.'),
  );
}

function field(key: string, param: Param): { el: HTMLElement; read: () => unknown } {
  const id = `f-${key}`;
  const hint = h('span', { className: 'hint', id: `${id}-hint`, textContent: param.description });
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
    if (typeof value === 'boolean') { if (value !== (tool.params[key]?.default ?? false)) parts.push(value ? flag : flag.replace('--', '--no-')); }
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

  const readArgs = (): Args => Object.fromEntries(fields.map((f) => [f.key, f.read()]).filter(([, value]) => value !== undefined));

  const form = h('form', {}, ...fields.map((f) => f.el), h('div', { className: 'actions' }, h('button', { type: 'submit', className: 'primary', textContent: `Run ${tool.id}` })));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const args = readArgs();
    try {
      const result = await runTool(tool, args);
      outputText.textContent = result.text;
      status.textContent = 'Done';
      bar.dataset.state = 'ok';
      copyButton.disabled = false;
    } catch (error) {
      if (!(error instanceof ToolError)) throw error;
      outputText.textContent = error.message;
      status.textContent = 'Error';
      bar.dataset.state = 'error';
      copyButton.disabled = true;
    }
    commandBox.replaceChildren(snippet('The same call from a shell', cliCommand(tool, args)));
  });

  main.replaceChildren(
    h('p', { className: 'crumb' }, h('a', { href: '#/', textContent: 'tools' }), ` / ${CATEGORY_TITLES[tool.category]?.toLowerCase()} / ${tool.id}`),
    h('h1', { className: 'tool-title', textContent: tool.name }),
    h('p', { className: 'lede', textContent: tool.description }),
    h('div', { className: 'runner' }, form, h('div', {}, h('div', { className: 'output' }, bar, outputText))),
    h('h2', { textContent: 'Call it from an agent' }),
    commandBox,
    h('p', { className: 'empty', textContent: `MCP tool name: ${tool.id}` }),
  );
  commandBox.replaceChildren(snippet('From a shell', `npx -y gruntkit describe ${tool.id}`));
}

function route() {
  const path = location.hash.replace(/^#\/?/, '');
  const tool = getTool(path);
  if (tool) renderTool(tool);
  else if (path === 'agents') renderAgents();
  else renderHome();
  window.scrollTo(0, 0);
}

addEventListener('hashchange', () => {
  route();
  main.focus();
});
route();
