// Fetching whole exchange-rate tables from gruntkit.com/api/rates (web/worker.js), kept apart from
// the currency engines so the website's platform layer can load it without the chart code.
import { ToolError } from '../../errors.ts';

export const RATES_ORIGIN = 'https://gruntkit.com';
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Which tables may be asked for: the latest, a day, or a series. Anything else is refused before any request. */
export const RATES_PATH = /^(?:|\d{4}-\d{2}-\d{2}|series\/[A-Z]{3}\/(?:1m|3m|1y|5y|10y))$/;

/** Fetches a table from gruntkit.com/api/rates (the CLI and MCP server use this; the browser asks its own site). */
export async function fetchRates(path: string, fetcher: typeof fetch = fetch, origin = RATES_ORIGIN): Promise<string> {
  if (!RATES_PATH.test(path)) throw new ToolError(`Not a rate table: "${path}"`);
  const response = await fetcher(`${origin}/api/rates${path ? `/${path}` : ''}`, { headers: { Accept: 'application/json' } });
  if (!response.ok) {
    const reason = await response.json().then((body: { error?: string }) => body.error, () => undefined);
    throw new Error(reason ?? `gruntkit.com/api/rates answered ${response.status}`);
  }
  return response.text();
}

/**
 * Keeps each table a platform fetched for an hour (a day for past dates), so typing an amount does not
 * ask again; a failed request is forgotten at once so the next run tries again.
 */
export function cachedRates(fetchOne: (path: string) => Promise<string>, now: () => number = Date.now): (path: string) => Promise<string> {
  const kept = new Map<string, { at: number; text: Promise<string> }>();
  return (path) => {
    const ttl = DAY.test(path) ? 86_400_000 : 3_600_000;
    const hit = kept.get(path);
    if (hit && now() - hit.at < ttl) return hit.text;
    const text = fetchOne(path);
    kept.set(path, { at: now(), text });
    text.catch(() => { if (kept.get(path)?.text === text) kept.delete(path); });
    return text;
  };
}
