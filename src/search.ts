// Ranks tools against a free-text query, for agents (MCP), the CLI and the website.
// The website passes browser apps and alias pages as well as tools, and a small
// boost for tools the visitor used recently; the ranking is otherwise the same.
import { aliases } from './aliases.ts';
import { NEED_NOTES, type Need } from './needs.ts';

/** What search needs to know about a tool, app or alias page. */
export interface Searchable {
  id: string;
  name: string;
  description: string;
  category?: string;
  keywords?: readonly string[];
  /** A program the tool needs (needs.ts). Its sentence counts as part of the description, whether or not the description given ends with it. */
  needs?: Need;
}

// Other names people use for a tool ("word counter" for text-stats) count like its own
// name, and their search phrases like its keywords. Ids are unique across tools and apps. A preset page that is a
// copy of another (Alias.copyOf) counts towards that page as well, which is the one search lists.
const aliasNames = new Map<string, string[]>();
const aliasKeywords = new Map<string, string[]>();
for (const alias of aliases) {
  for (const id of new Set([alias.target, alias.copyOf ?? alias.target])) {
    aliasNames.set(id, [...(aliasNames.get(id) ?? []), alias.id]);
    aliasKeywords.set(id, [...(aliasKeywords.get(id) ?? []), alias.name, ...(alias.keywords ?? [])]);
  }
}

const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** How well an entry matches the query's words; 0 when some word matches nothing. */
export function scoreEntry(entry: Searchable, terms: string[]): number {
  const id = words(entry.id);
  const name = [entry.name, ...(aliasNames.get(entry.id) ?? [])].flatMap(words);
  const keywords = [...(entry.keywords ?? []), ...(aliasKeywords.get(entry.id) ?? [])].flatMap(words);
  const description = words(entry.needs ? `${entry.description} ${NEED_NOTES[entry.needs]}` : entry.description);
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

export interface Match<T> {
  entry: T;
  /** scoreEntry's points, without any boost. */
  score: number;
}

/** Like searchTools, with each entry's score kept. */
export function searchScored<T extends Searchable>(entries: readonly T[], query: string, options: SearchOptions = {}): Match<T>[] {
  const pool = options.category ? entries.filter((entry) => entry.category === options.category) : entries;
  const terms = words(query);
  const ranked = terms.length === 0
    ? pool.map((entry) => ({ entry, score: 0 }))
    : pool
      .map((entry) => {
        const score = scoreEntry(entry, terms);
        return { entry, score, value: score > 0 ? score + (options.boost?.(entry.id) ?? 0) : 0 };
      })
      .filter((scored) => scored.value > 0)
      .sort((a, b) => b.value - a.value || a.entry.id.localeCompare(b.entry.id))
      .map(({ entry, score }) => ({ entry, score }));
  return ranked.slice(0, options.limit ?? 15);
}

export function searchTools<T extends Searchable>(entries: readonly T[], query: string, options: SearchOptions = {}): T[] {
  return searchScored(entries, query, options).map((match) => match.entry);
}

/** Words as people type them, split on spaces: "webp to png" is three, "webp-to-png" one. */
export const typedWords = (query: string): number => query.trim().split(/\s+/).filter(Boolean).length;

/** The points per query word a match must average to count as a strong match. */
export const STRONG_PER_WORD = 3;

/**
 * Whether the local matches for a query are weak, so the website may ask its search
 * service for suggestions as well. Each query word scores 5 for an exact hit on the
 * id, 4 on the name, 3 on a keyword and 1 on the description (partial hits score
 * less), so the best match is strong when its words average at least an exact
 * keyword hit (3 points). Below that, the words mostly landed in descriptions or
 * only partly matched ("shrink a pdf" finds pdf-compress through one keyword and a word of its id), and with no
 * match at all the result is weak too. The recently-used boost is not counted.
 */
export function weakMatches(matches: readonly Match<unknown>[], query: string): boolean {
  const best = matches.reduce((top, match) => Math.max(top, match.score), 0);
  const terms = words(query).length;
  return terms === 0 || best / terms < STRONG_PER_WORD;
}
