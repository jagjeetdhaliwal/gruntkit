import { inputSchema } from './registry.ts';
import { aliases } from './aliases.ts';
import { tools } from './tools.ts';

export const VERSION = '0.3.0';

/** The machine-readable list of every tool: what agents and the site read. */
export function buildCatalog() {
  return {
    name: 'gruntkit',
    version: VERSION,
    homepage: 'https://gruntkit.com',
    tools: tools.map((tool) => ({
      id: tool.id,
      name: tool.name,
      description: tool.description,
      category: tool.category,
      keywords: tool.keywords,
      engine: tool.engine.id,
      ...(tool.engine.outputsFiles ? { outputsFiles: true } : {}),
      inputSchema: inputSchema(tool),
    })),
    // Other names each tool answers to; `preset` holds the arguments an alias implies.
    aliases: aliases.filter((alias) => !alias.app).map(({ id, name, target, preset }) => ({ id, name, tool: target, ...(preset ? { preset } : {}) })),
  };
}

export function buildLlmsTxt(): string {
  const lines = [
    '# Gruntkit',
    '',
    '> Small, exact utilities for AI agents. Every tool is deterministic, runs locally, and is callable over MCP, the command line, or the web.',
    '',
    '## Use it',
    '',
    '- MCP server (stdio): `npx -y gruntkit mcp`. It lists three tools: `search_tools`, `describe_tool` and `run_tool`. Add `--all` to list every tool directly, or `--tools id,id` to list chosen ones.',
    '- Find a tool from a shell: `npx -y gruntkit search <words>`',
    '- Command line: `npx -y gruntkit <tool-id> --param value` (add `--json` for structured output)',
    '- Full catalog with input schemas: https://gruntkit.com/catalog.json',
    '',
    '## Tools',
    '',
    ...tools.map((tool) => `- \`${tool.id}\`: ${tool.description}`),
    '',
  ];
  return lines.join('\n');
}
