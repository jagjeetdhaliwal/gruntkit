// Ranking for the search boxes (search-box.ts): the hero box on the home page and the ⌘K palette. It is
// src/search.ts, the same ranking as the CLI's, over every tool, app and alias page, with recently used tools
// nudged up. It needs the list of every page, so it is part of the catalogue (catalogue.ts) and arrives with it;
// the boxes themselves are in the script every page starts with and call it through catalogue-load.ts.
import { getAlias } from '../../src/aliases.ts';
import { searchScored, type Match } from '../../src/search.ts';
import { COMMON_JOBS, placeOf } from '../../src/taxonomy.ts';
import { entries, lookup } from './entries.ts';
import { RECENT_LIMIT, recent } from './storage.ts';
import type { Entry } from './views.ts';

const boost = () => {
  const order = new Map(recent().map((item, i) => [item.id, i]));
  return (id: string) => {
    const at = order.get(id);
    return at === undefined ? 0 : 1.5 * (1 - at / RECENT_LIMIT);
  };
};

/**
 * The pages search lists: every page but a preset page that is a copy of another (Alias.copyOf), whose name and search
 * words find that other page instead (src/search.ts).
 */
const listedEntries = entries.filter((entry) => !getAlias(entry.id)?.copyOf);

/**
 * The best matches, one per page that does the job: an alias page ("Merge PDFs") and the tool it opens ("Merge
 * PDF") are the same thing to a visitor, so only the better-ranked of them is listed.
 */
export const rankScored = (query: string, limit: number): Match<Entry>[] => {
  const seen = new Set<string>();
  return searchScored(listedEntries, query, { limit: limit * 3, boost: boost() }).filter((match) => {
    const page = match.entry.target ?? match.entry.id;
    if (seen.has(page)) return false;
    seen.add(page);
    return true;
  }).slice(0, limit);
};

const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'that', 'this', 'my', 'a', 'an', 'to', 'of', 'in', 'on', 'it', 'make', 'how', 'can', 'want', 'need', 'some']);

/** When the search service cannot be reached: the pages that best match the query's words taken one at a time. */
export function byWords(query: string, limit: number, leaveOut: Set<string>): Entry[] {
  const score = new Map<string, { entry: Entry; score: number }>();
  for (const word of query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !STOP.has(w))) {
    for (const match of rankScored(word, 12)) {
      const page = match.entry.target ?? match.entry.id;
      if (leaveOut.has(page)) continue;
      const was = score.get(page);
      score.set(page, { entry: was?.entry ?? match.entry, score: (was?.score ?? 0) + match.score });
    }
  }
  return [...score.values()].sort((x, y) => y.score - x.score).slice(0, limit).map((item) => item.entry);
}

/** Recently used pages, else the common jobs: what a palette shows before typing. */
export const starters = (): Entry[] => {
  const seen = recent().map((item) => lookup(item.id)).filter((entry): entry is Entry => Boolean(entry));
  return (seen.length ? seen : COMMON_JOBS.map((job) => lookup(job.id)).filter((entry): entry is Entry => Boolean(entry))).slice(0, 6);
};

/** The mark of the section a page is in, shown beside it in a list of matches. */
export const glyphOf = (entry: Entry) => placeOf(entry.target ?? entry.id)?.section.glyph ?? '';
