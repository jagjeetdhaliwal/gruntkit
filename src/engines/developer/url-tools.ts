import { ToolError, type Engine } from '../../registry.ts';
import { encodeComponent } from '../uri.ts';
import { lines } from './util.ts';

function parseUrl(input: string): URL {
  const text = input.trim();
  try {
    return new URL(text);
  } catch {
    throw new ToolError(`"${text.slice(0, 80)}" is not an absolute URL; include the scheme, for example https://example.com/path`);
  }
}

const TRACKING = new Set([
  'fbclid', 'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'msclkid', 'mc_cid', 'mc_eid', 'igshid', 'twclid', 'ttclid', 'li_fat_id',
  'yclid', '_hsenc', '_hsmi', '__hssc', '__hstc', '__hsfp', 'hsctatracking', 'mkt_tok', 'vero_id', 'vero_conv', 'oly_anon_id',
  'oly_enc_id', 's_cid', '_openstat', '_ga', '_gl', 'srsltid',
]);

function decodeKey(raw: string): string {
  try {
    return decodeURIComponent(raw.replaceAll('+', ' '));
  } catch {
    return raw;
  }
}

/** Remove query pairs by key, leaving every other pair byte-for-byte as it was. */
function dropPairs(url: URL, drop: (key: string) => boolean): string[] {
  const removed: string[] = [];
  if (url.search.length <= 1) return removed;
  const kept = url.search.slice(1).split('&').filter((pair) => {
    const key = decodeKey(pair.split('=', 1)[0]!);
    if (pair === '' || !drop(key)) return true;
    removed.push(key);
    return false;
  });
  if (removed.length > 0) url.search = kept.join('&');
  return removed;
}

function queryPairs(params: URLSearchParams) {
  const pairs = [...params].map(([key, value]) => ({ key, value }));
  const query: Record<string, string | string[]> = Object.create(null);
  for (const { key, value } of pairs) {
    const seen = query[key];
    // Appended in place: copying the list for each repeat made 100,000 "k=v" pairs take minutes.
    if (Array.isArray(seen)) seen.push(value);
    else query[key] = seen === undefined ? value : [seen, value];
  }
  return { pairs, query: { ...query } };
}

const UTM_FIELDS = ['source', 'medium', 'campaign', 'term', 'content', 'id'] as const;
const utmParam = (label: string, required = false) =>
  ({ type: 'string', description: `Value for utm_${label}.`, ...(required ? { required: true } : { default: '' }) }) as const;

export const urlParse: Engine = {
  id: 'url-parse',
  params: {
    input: { type: 'text', description: 'An absolute URL; for query-only parsing, a URL or a bare query string such as a=1&b=2.', required: true },
    part: { type: 'enum', values: ['url', 'query'], description: 'Parse the whole URL or only its query string.', required: true },
  },
  run({ input, part }) {
    if (part === 'query') {
      let raw = (input as string).trim();
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = parseUrl(raw).search;
      else if (raw.includes('?')) raw = raw.slice(raw.indexOf('?') + 1);
      const data = queryPairs(new URLSearchParams(raw.split('#', 1)[0]!));
      if (data.pairs.length === 0) throw new ToolError('No query parameters found; pass a URL with a query string, or text like a=1&b=2');
      return { text: data.pairs.map(({ key, value }) => `${key} = ${value}`).join('\n'), data };
    }
    const url = parseUrl(input);
    const flat = {
      href: url.href, protocol: url.protocol, origin: url.origin, username: url.username, password: url.password,
      host: url.host, hostname: url.hostname, port: url.port, pathname: url.pathname, search: url.search, hash: url.hash,
    };
    const pathSegments = url.pathname.split('/').filter(Boolean);
    const query = queryPairs(url.searchParams);
    const text = [
      ...Object.entries(flat).map(([key, value]) => `${key}: ${value}`),
      `pathSegments: ${JSON.stringify(pathSegments)}`,
      ...query.pairs.map(({ key, value }) => `query ${key} = ${value}`),
    ].join('\n');
    return { text, data: { ...flat, pathSegments, ...query } };
  },
};

export const urlClean: Engine = {
  id: 'url-clean',
  params: {
    input: { type: 'text', description: 'The URL to clean.', required: true },
    scope: { type: 'enum', values: ['tracking', 'utm'], description: 'Remove every known tracking parameter, or only utm_* ones.', required: true },
    also: { type: 'string', description: 'Extra parameter names to remove, comma-separated.', default: '' },
  },
  run({ input, scope, also }) {
    const url = parseUrl(input);
    const extra = new Set((also as string).split(',').map((name) => name.trim().toLowerCase()).filter(Boolean));
    const removed = dropPairs(url, (key) => {
      const lower = key.toLowerCase();
      return lower.startsWith('utm_') || extra.has(lower) || (scope === 'tracking' && TRACKING.has(lower));
    });
    return { text: url.href, data: { url: url.href, removed } };
  },
};

export const queryBuild: Engine = {
  id: 'query-build',
  params: {
    input: { type: 'text', description: 'Parameters, one key=value per line (the first "=" separates key from value).', required: true },
    base: { type: 'string', description: 'Optional URL to append the query string to.', default: '' },
  },
  run({ input, base }) {
    const pairs = lines(input).map((line) => {
      const at = line.indexOf('=');
      if (at <= 0) throw new ToolError(`Line "${line}" is not key=value; put one parameter per line, such as page=2`);
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()] as const;
    });
    if (pairs.length === 0) throw new ToolError('input is empty; pass one key=value per line');
    const queryString = pairs.map(([key, value]) => `${encodeComponent(key, `The key "${key}"`)}=${encodeComponent(value, `The value of ${key}`)}`).join('&');
    if (!base) return { text: queryString, data: { queryString } };
    const url = parseUrl(base);
    url.search = url.search.length > 1 ? `${url.search}&${queryString}` : queryString;
    return { text: url.href, data: { queryString, url: url.href } };
  },
};

export const utmBuild: Engine = {
  id: 'utm-build',
  params: {
    input: { type: 'text', description: 'The landing page URL (http or https).', required: true },
    source: utmParam('source', true),
    medium: utmParam('medium'),
    campaign: utmParam('campaign'),
    term: utmParam('term'),
    content: utmParam('content'),
    id: utmParam('id'),
  },
  run(args) {
    const url = parseUrl(args.input);
    if (!/^https?:$/.test(url.protocol)) throw new ToolError('UTM links must be http or https URLs');
    const added: Record<string, string> = {};
    for (const field of UTM_FIELDS) {
      const value = ((args[field] as string | undefined) ?? '').trim();
      if (value) added[`utm_${field}`] = value;
    }
    if (!added.utm_source) throw new ToolError('source must not be empty: it becomes utm_source (for example "newsletter")');
    dropPairs(url, (key) => key in added);
    const extra = Object.entries(added).map(([key, value]) => `${key}=${encodeComponent(value, `"${key.slice(4)}"`)}`).join('&');
    url.search = url.search.length > 1 ? `${url.search}&${extra}` : extra;
    return { text: url.href, data: { url: url.href, parameters: added } };
  },
};
