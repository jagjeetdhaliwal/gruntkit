// Ranks tools against a free-text query, for agents (MCP) and the CLI.
import { aliases } from './aliases.ts';
import type { Tool } from './registry.ts';

// Other names people use for a tool ("word counter" for text-stats) count like its own
// name, and their search phrases like its keywords.
const aliasNames = new Map<string, string[]>();
const aliasKeywords = new Map<string, string[]>();
for (const alias of aliases) {
  if (alias.app) continue;
  aliasNames.set(alias.target, [...(aliasNames.get(alias.target) ?? []), alias.id]);
  aliasKeywords.set(alias.target, [...(aliasKeywords.get(alias.target) ?? []), alias.name, ...(alias.keywords ?? [])]);
}

const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

function score(tool: Tool, terms: string[]): number {
  const id = words(tool.id);
  const name = [tool.name, ...(aliasNames.get(tool.id) ?? [])].flatMap(words);
  const keywords = [...tool.keywords, ...(aliasKeywords.get(tool.id) ?? [])].flatMap(words);
  const description = words(tool.description);
  let total = 0;
  for (const term of terms) {
    const hit = (list: string[]) => (list.includes(term) ? 1 : list.some((word) => word.startsWith(term) || (term.length > 3 && term.startsWith(word) && word.length > 3)) ? 0.6 : 0);
    const best = Math.max(hit(id) * 5, hit(name) * 4, hit(keywords) * 3, hit(description) * 1);
    if (best === 0) return 0; // Every term must match somewhere.
    total += best;
  }
  // Prefer the tool whose id is little more than the query.
  const asked = terms.join('-');
  return total + (tool.id === asked || aliasNames.get(tool.id)?.includes(asked) ? 10 : 0) - id.length * 0.05;
}

export function searchTools(tools: Tool[], query: string, options: { category?: string; limit?: number } = {}): Tool[] {
  const pool = options.category ? tools.filter((tool) => tool.category === options.category) : tools;
  const terms = words(query);
  const ranked = terms.length === 0
    ? pool
    : pool.map((tool) => ({ tool, value: score(tool, terms) })).filter((entry) => entry.value > 0).sort((a, b) => b.value - a.value || a.tool.id.localeCompare(b.tool.id)).map((entry) => entry.tool);
  return ranked.slice(0, options.limit ?? 15);
}
