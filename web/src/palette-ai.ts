// Suggestions from our search service: loaded only when a query needs them. Sends
// the words typed (never files) to /api/search, which web/worker.js answers with
// Cloudflare AI Search. The answer names tools by id; search-box.ts shows them with
// the names and descriptions from this page's own index.

interface Answer { results?: { id: string }[]; error?: string }

/** As web/worker.js normalises a query: lower case, single spaces. */
export const normalise = (query: string): string => query.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

// One answer per normalised query for this page session, shared by the hero box and
// the palette, so the same words are never sent twice. A request that was aborted
// (the visitor typed on) never got an answer, so it is forgotten and may be sent again.
const answers = new Map<string, Promise<string[]>>();
const failed = new Set<string>();

/**
 * The tool ids suggested for `query`, best first. Rejects when the service cannot
 * answer (offline, 429, 503…). `retry` sends a query again whose earlier request
 * failed: only when the visitor asks on purpose.
 */
export function suggest(query: string, signal: AbortSignal, retry = false): Promise<string[]> {
  const key = normalise(query);
  const known = answers.get(key);
  if (known && !(retry && failed.has(key))) return known;
  failed.delete(key);
  const answer = (async () => {
    const response = await fetch('/api/search', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: query.trim().slice(0, 300) }),
    });
    const body = (await response.json().catch(() => ({}))) as Answer;
    if (!response.ok) throw new Error(body.error ?? `The server answered ${response.status}.`);
    return [...new Set((body.results ?? []).map((result) => result.id).filter((id) => typeof id === 'string'))];
  })();
  answers.set(key, answer);
  answer.catch(() => {
    if (signal.aborted) { if (answers.get(key) === answer) answers.delete(key); }
    else failed.add(key);
  });
  return answer;
}
