// Ranks tools against a free-text query, for agents (MCP), the CLI and the website.
// The website passes browser apps and alias pages as well as tools, and a small
// boost for tools the visitor used recently; the ranking is otherwise the same.
import { aliases } from './aliases.ts';

/** What search needs to know about a tool, app or alias page. */
export interface Searchable {
  id: string;
  name: string;
  description: string;
  category?: string;
  keywords?: readonly string[];
}

// Other names people use for a tool ("word counter" for text-stats) count like its own
// name, and their search phrases like its keywords. Ids are unique across tools and apps.
const aliasNames = new Map<string, string[]>();
const aliasKeywords = new Map<string, string[]>();
for (const alias of aliases) {
  aliasNames.set(alias.target, [...(aliasNames.get(alias.target) ?? []), alias.id]);
  aliasKeywords.set(alias.target, [...(aliasKeywords.get(alias.target) ?? []), alias.name, ...(alias.keywords ?? [])]);
}

const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** How well an entry matches the query's words; 0 when some word matches nothing. */
export function scoreEntry(entry: Searchable, terms: string[]): number {
  const id = words(entry.id);
  const name = [entry.name, ...(aliasNames.get(entry.id) ?? [])].flatMap(words);
  const keywords = [...(entry.keywords ?? []), ...(aliasKeywords.get(entry.id) ?? [])].flatMap(words);
  const description = words(entry.description);
  let total = 0;
  for (const term of terms) {
    const hit = (list: string[]) => (list.includes(term) ? 1 : list.some((word) => word.startsWith(term) || (term.length > 3 && term.startsWith(word) && word.length > 3)) ? 0.6 : 0);
    const best = Math.max(hit(id) * 5, hit(name) * 4, hit(keywords) * 3, hit(description) * 1);
    if (best === 0) return 0; // Every term must match somewhere.
    total += best;
  }
  // Prefer the entry whose id is little more than the query.
  const asked = terms.join('-');
  return total + (entry.id === asked || aliasNames.get(entry.id)?.includes(asked) ? 10 : 0) - id.length * 0.05;
}

export interface SearchOptions {
  category?: string;
  limit?: number;
  /** Extra points for an entry that already matches, such as a recently used tool. */
  boost?: (id: string) => number;
}

export function searchTools<T extends Searchable>(entries: readonly T[], query: string, options: SearchOptions = {}): T[] {
  const pool = options.category ? entries.filter((entry) => entry.category === options.category) : entries;
  const terms = words(query);
  const ranked = terms.length === 0
    ? [...pool]
    : pool
      .map((entry) => {
        const value = scoreEntry(entry, terms);
        return { entry, value: value > 0 ? value + (options.boost?.(entry.id) ?? 0) : 0 };
      })
      .filter((scored) => scored.value > 0)
      .sort((a, b) => b.value - a.value || a.entry.id.localeCompare(b.entry.id))
      .map((scored) => scored.entry);
  return ranked.slice(0, options.limit ?? 15);
}
