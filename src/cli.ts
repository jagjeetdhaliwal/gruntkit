#!/usr/bin/env node
import { buildCatalog, VERSION } from './catalog.ts';
import { runTool, ToolError, type Args, type Tool } from './registry.ts';
import { getTool, tools } from './tools.ts';

const HELP = `gruntkit ${VERSION}: small, exact utilities for AI agents

Usage
  gruntkit <tool> [input] [--param value ...] [--json]   run a tool
  gruntkit list [--json]                                 list every tool
  gruntkit describe <tool>                               show a tool's parameters
  gruntkit catalog                                       print the full catalog as JSON
  gruntkit mcp                                           start the MCP server (stdio)

Input can also be piped:  echo '{"a":1}' | gruntkit json-format
Booleans:                 --sort-keys, --no-symbols
`;

const camel = (flag: string) => flag.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());

const isText = (tool: Tool, key: string) => ['text', 'string'].includes(tool.params[key]?.type ?? '');

/** The parameter piped stdin fills: the first required text one. */
function stdinParam(tool: Tool): string | undefined {
  return Object.keys(tool.params).find((key) => tool.params[key]!.required && isText(tool, key));
}

/** The parameter a bare argument fills: the stdin one, or an optional `input`. */
function positionalParam(tool: Tool): string | undefined {
  return stdinParam(tool) ?? (isText(tool, 'input') ? 'input' : undefined);
}

function parseArgs(tool: Tool, argv: string[]): { args: Args; asJson: boolean } {
  const args: Args = {};
  let asJson = false;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === '--json') { asJson = true; continue; }
    if (!token.startsWith('--') || token === '--') {
      const primary = positionalParam(tool);
      if (!primary || primary in args) throw new ToolError(`${tool.id}: unexpected argument "${token}"`);
      args[primary] = token;
      continue;
    }
    const [flag, inline] = token.slice(2).split(/=(.*)/s, 2) as [string, string | undefined];
    const negated = flag.startsWith('no-') && tool.params[camel(flag.slice(3))]?.type === 'boolean';
    const key = camel(negated ? flag.slice(3) : flag);
    if (negated) args[key] = false;
    else if (inline !== undefined) args[key] = inline;
    else if (tool.params[key]?.type === 'boolean' && !['true', 'false'].includes(argv[i + 1] ?? '')) args[key] = true;
    else if (i + 1 < argv.length) args[key] = argv[++i];
    else throw new ToolError(`${tool.id}: --${flag} needs a value`);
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

function describe(tool: Tool): string {
  const lines = [`${tool.id}: ${tool.description}`, ''];
  const entries = Object.entries(tool.params);
  if (entries.length === 0) lines.push('  (no parameters)');
  for (const [key, param] of entries) {
    const flag = `--${key.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`;
    const type = param.type === 'enum' ? param.values!.join('|') : param.type;
    const note = param.required ? 'required' : `default: ${JSON.stringify(param.default)}`;
    lines.push(`  ${flag.padEnd(14)} ${type}  (${note})  ${param.description}`);
  }
  return lines.join('\n');
}

async function run(tool: Tool, argv: string[]): Promise<number> {
  const wantsJson = argv.includes('--json');
  try {
    const { args, asJson } = parseArgs(tool, argv);
    const primary = stdinParam(tool);
    if (primary && !(primary in args) && !process.stdin.isTTY) args[primary] = await readStdin();
    const result = await runTool(tool, args);
    console.log(asJson ? JSON.stringify({ ok: true, tool: tool.id, ...result }) : result.text);
    return 0;
  } catch (error) {
    if (!(error instanceof ToolError)) throw error;
    if (wantsJson) console.log(JSON.stringify({ ok: false, tool: tool.id, error: error.message }));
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
      await (await import('./mcp.ts')).serveMcp();
      return 0;
  }
  const isDescribe = command === 'describe';
  const id = isDescribe || command === 'run' ? rest.shift() : command;
  const tool = id ? getTool(id) : undefined;
  if (!tool) {
    console.error(`error: unknown tool or command "${id ?? ''}". Run "gruntkit list" to see the tools.`);
    return 1;
  }
  if (isDescribe) {
    console.log(describe(tool));
    return 0;
  }
  return run(tool, rest);
}

process.exitCode = await main(process.argv.slice(2));
