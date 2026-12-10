import { inputSchema } from './registry.ts';
import { tools } from './tools.ts';

export const VERSION = '0.1.0';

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
      inputSchema: inputSchema(tool),
    })),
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
    '- MCP server (stdio): `npx -y gruntkit mcp`',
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
