#!/usr/bin/env node
import { buildCatalog, VERSION } from './catalog.ts';
import { runOnNode } from './node/run.ts';
import { ToolError, type Args, type Tool } from './registry.ts';
import { unexpectedMessage, UnsupportedError } from './errors.ts';
import { searchTools } from './search.ts';
import { aliasesOf, resolveTool, tools } from './tools.ts';

const HELP = `gruntkit ${VERSION}: small, exact utilities for AI agents

Usage
  gruntkit <tool> [input] [--param value ...] [--json]   run a tool
  gruntkit list [--json]                                 list every tool
  gruntkit describe <tool>                               show a tool's parameters
  gruntkit catalog                                       print the full catalog as JSON
  gruntkit search <words> [--json]                       find tools by what they do
  gruntkit selftest [tool...] [--json]                   run every tool's worked examples
  gruntkit libraries [install [name...]]                 list or fetch the large libraries some tools download on first use
  gruntkit mcp [--all | --tools id,id]                   start the MCP server (stdio)

Input can also be piped:  echo '{"a":1}' | gruntkit json-format
Booleans:                 --sort-keys, --no-symbols
Files:                    pass paths; tools that write files take --output-dir
`;

const camel = (flag: string) => flag.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());

const isText = (tool: Tool, key: string) => ['text', 'string'].includes(tool.params[key]?.type ?? '');

/**
 * The parameter piped stdin fills: the first required text one, or else an optional `input`
 * text that can be left empty when files are given instead (scss-to-css, text-to-epub).
 */
function stdinParam(tool: Tool): string | undefined {
  return Object.keys(tool.params).find((key) => tool.params[key]!.required && isText(tool, key))
    ?? (isText(tool, 'input') && tool.params.input!.default === '' && Object.values(tool.params).some((param) => param.type === 'file') ? 'input' : undefined);
}

const fileParam = (tool: Tool) => Object.keys(tool.params).find((key) => tool.params[key]!.type === 'file' && tool.params[key]!.required);

/** The parameter a bare argument fills: a required file, the stdin one, or an optional `input`. */
function positionalParam(tool: Tool): string | undefined {
  return fileParam(tool) ?? stdinParam(tool) ?? (isText(tool, 'input') ? 'input' : undefined);
}

/** Set an argument; a file param that takes several collects repeated values. */
function assign(tool: Tool, args: Args, key: string, value: unknown): boolean {
  const param = tool.params[key];
  if (param?.type === 'file' && param.multiple) {
    (args[key] ??= []).push(value);
    return true;
  }
  if (key in args) return false;
  args[key] = value;
  return true;
}

function parseArgs(tool: Tool, argv: string[]): { args: Args; asJson: boolean } {
  const args: Args = {};
  let asJson = false;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === '--json') { asJson = true; continue; }
    if (!token.startsWith('--') || token === '--') {
      const primary = positionalParam(tool);
      if (!primary || !assign(tool, args, primary, token)) throw new ToolError(`${tool.id}: unexpected argument "${token}"`);
      continue;
    }
    const [flag, inline] = token.slice(2).split(/=(.*)/s, 2) as [string, string | undefined];
    const negated = flag.startsWith('no-') && tool.params[camel(flag.slice(3))]?.type === 'boolean';
    const key = camel(negated ? flag.slice(3) : flag);
    if (negated) args[key] = false;
    else if (tool.params[key]?.type === 'boolean' && inline === undefined && !['true', 'false'].includes(argv[i + 1] ?? '')) args[key] = true;
    else {
      const value = inline ?? (i + 1 < argv.length ? argv[++i] : undefined);
      if (value === undefined) throw new ToolError(`${tool.id}: --${flag} needs a value`);
      if (!assign(tool, args, key, value)) throw new ToolError(`${tool.id}: --${flag} was given more than once`);
    }
  }
  return { args, asJson };
}

async function readStdin(): Promise<string> {
  let data = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) data += chunk;
  // Shells add a trailing newline that was never part of the input.
  return data.replace(/\r?\n$/, '');
}

function describe(tool: Tool, preset: Record<string, unknown> = {}): string {
  const lines = [`${tool.id}: ${tool.description}`, ''];
  const entries = Object.entries(tool.params);
  if (entries.length === 0) lines.push('  (no parameters)');
  for (const [key, param] of entries) {
    const flag = `--${key.replace(/(?<=.)[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`;
    const type = param.type === 'enum' ? param.values!.join('|') : param.type === 'file' ? (param.multiple ? 'file path (repeatable)' : 'file path') : param.type;
    // Under an alias with options set, those values are what a run gets.
    const note = key in preset ? `set by this name: ${JSON.stringify(preset[key])}` : param.required ? 'required' : param.default === undefined ? 'optional' : `default: ${JSON.stringify(param.default)}`;
    lines.push(`  ${flag.padEnd(14)} ${type}  (${note})  ${param.description}`);
  }
  if (tool.engine.outputsFiles) lines.push(`  ${'--output-dir'.padEnd(14)} directory  (default: beside the input)  Where to save output files; never overwrites.`);
  const also = aliasesOf(tool.id).map((alias) => alias.id);
  if (also.length) lines.push('', `  Also answers to: ${also.join(', ')}`);
  return lines.join('\n');
}

async function run(tool: Tool, argv: string[], preset: Args = {}): Promise<number> {
  const wantsJson = argv.includes('--json');
  try {
    const { args, asJson } = parseArgs(tool, argv);
    const primary = stdinParam(tool);
    if (primary && !(primary in args) && !process.stdin.isTTY) {
      // Empty standard input (as under a script or agent) must not wipe an alias preset such as input "today".
      const piped = await readStdin();
      if (piped !== '' || !(primary in preset)) args[primary] = piped;
    }
    const result = await runOnNode(tool, { ...preset, ...args });
    const files = result.saved.length > 0 ? { files: result.saved } : {};
    const note = result.note ? { note: result.note } : {};
    console.log(asJson ? JSON.stringify({ ok: true, tool: tool.id, text: result.text, ...note, data: result.data, ...files }) : result.text);
    // A warning goes to standard error, so piped output stays the result alone.
    if (!asJson && result.note) console.error(`Note: ${result.note}`);
    return 0;
  } catch (error) {
    if (!(error instanceof ToolError)) {
      // A bug, not a refusal: one line (and exit code 2) so scripts and agents can tell the two apart.
      const message = unexpectedMessage(tool.id, error);
      if (wantsJson) console.log(JSON.stringify({ ok: false, tool: tool.id, error: message, unexpected: true }));
      else console.error(`error: ${message}`);
      if (process.env.GRUNTKIT_DEBUG === '1') console.error(error instanceof Error ? error.stack ?? error : error);
      else if (!wantsJson) console.error('(set GRUNTKIT_DEBUG=1 to see the stack trace)');
      return 2;
    }
    if (wantsJson) console.log(JSON.stringify({ ok: false, tool: tool.id, error: error.message, ...(error instanceof UnsupportedError ? { unsupported: true } : {}) }));
    else console.error(`error: ${error.message}`);
    return 1;
  }
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  switch (command) {
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      console.log(HELP);
      return 0;
    case '--version':
    case '-v':
      console.log(VERSION);
      return 0;
    case 'list':
      if (rest.includes('--json')) console.log(JSON.stringify(tools.map(({ id, name, description, category }) => ({ id, name, description, category }))));
      else for (const tool of tools) console.log(`${tool.id.padEnd(20)} ${tool.description}`);
      return 0;
    case 'catalog':
      console.log(JSON.stringify(buildCatalog(), null, 2));
      return 0;
    case 'mcp':
      try {
        const picked = rest.flatMap((arg, i) => (arg.startsWith('--tools=') ? [arg.slice(8)] : arg === '--tools' ? [rest[i + 1] ?? ''] : []));
        await (await import('./mcp.ts')).serveMcp({ all: rest.includes('--all'), expose: picked.flatMap((list) => list.split(',')).map((id) => id.trim()).filter(Boolean) });
      } catch (error) {
        if (!(error instanceof ToolError)) throw error;
        console.error(`error: ${error.message}`);
        return 1;
      }
      return 0;
    case 'selftest': {
      // Run every tool's worked examples; exit 1 if any fails.
      const { selftest } = await import('./selftest.ts');
      const { nodePlatform } = await import('./node/platform.ts');
      const only = rest.filter((arg) => !arg.startsWith('--'));
      const chosen = only.length ? tools.filter((tool) => only.includes(tool.id)) : tools;
      const results = await selftest(chosen, await nodePlatform(), (r) => {
        if (!r.ok && !rest.includes('--json')) console.log(`FAIL ${r.tool}#${r.index}${r.title ? ` (${r.title})` : ''}: ${r.problem}`);
      });
      const failed = results.filter((r) => !r.ok);
      const skipped = failed.filter((r) => r.problem?.startsWith('skipped:'));
      if (rest.includes('--json')) console.log(JSON.stringify({ total: results.length, failed: failed.length - skipped.length, skipped: skipped.length, results }));
      else console.log(`${results.length - failed.length} passed, ${failed.length - skipped.length} failed, ${skipped.length} skipped (${chosen.length} tools)`);
      return failed.length > skipped.length ? 1 : 0;
    }
    case 'libraries': {
      // Large libraries a few tools need are downloaded on first use; this lists or fetches them ahead of time.
      const { ON_DEMAND, fetchLibrary, librariesDir } = await import('./node/on-demand.ts');
      const { existsSync } = await import('node:fs');
      const { join } = await import('node:path');
      const cached = (name: string) => existsSync(join(librariesDir(), 'node_modules', ...name.split('/'), '.gruntkit-integrity'));
      if (rest[0] === 'install') {
        const names = rest.slice(1).length ? rest.slice(1) : Object.keys(ON_DEMAND);
        const unknown = names.filter((name) => !ON_DEMAND[name]);
        if (unknown.length) { console.error(`error: not a library Gruntkit fetches: ${unknown.join(', ')}`); return 1; }
        try {
          for (const name of names) await fetchLibrary(name, (line) => console.log(line));
        } catch (error) {
          if (!(error instanceof ToolError)) throw error;
          console.error(`error: ${error.message}`);
          return 1;
        }
        console.log(`All ${names.length} ready in ${librariesDir()}.`);
        return 0;
      }
      console.log(`Libraries downloaded on first use (cache: ${librariesDir()}):`);
      const beside = (name: string) => { try { import.meta.resolve(name); return true; } catch { return false; } };
      for (const [name, pinned] of Object.entries(ON_DEMAND)) console.log(`  ${beside(name) ? 'installed' : cached(name) ? 'cached   ' : 'not yet  '}  ${name} ${pinned.version}: ${pinned.about}`);
      console.log('Fetch them all now with "gruntkit libraries install"; set GRUNTKIT_NO_DOWNLOAD=1 to forbid downloads.');
      return 0;
    }
    case 'search': {
      const asJson = rest.includes('--json');
      const found = searchTools(tools, rest.filter((arg) => arg !== '--json').join(' '), { limit: 20 });
      if (asJson) console.log(JSON.stringify(found.map(({ id, name, description, category }) => ({ id, name, description, category }))));
      else if (found.length === 0) console.log('No tool matches.');
      else for (const tool of found) console.log(`${tool.id.padEnd(24)} ${tool.description}`);
      return 0;
    }
  }
  const isDescribe = command === 'describe';
  const id = isDescribe || command === 'run' ? rest.shift() : command;
  const found = id ? resolveTool(id) : undefined;
  const tool = found?.tool;
  if (!found || !tool) {
    console.error(`error: unknown tool or command "${id ?? ''}". Run "gruntkit list" to see the tools.`);
    return 1;
  }
  if (isDescribe) {
    if (found.alias) console.log(`${found.alias.id} is another name for ${tool.id}.\n`);
    console.log(describe(tool, found.alias?.preset ?? {}));
    return 0;
  }
  return run(tool, rest, found.preset);
}

process.exitCode = await main(process.argv.slice(2));
