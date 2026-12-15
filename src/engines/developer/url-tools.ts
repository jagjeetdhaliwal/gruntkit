import { ToolError, type Engine } from '../../registry.ts';
import { encodeComponent } from '../uri.ts';
import { punyDecode } from './punycode.ts';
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
  'fbclid', 'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'msclkid', 'mc_cid', 'mc_eid', 'igshid', 'igsh', 'twclid', 'ttclid', 'li_fat_id',
  'yclid', '_hsenc', '_hsmi', '__hssc', '__hstc', '__hsfp', 'hsctatracking', 'mkt_tok', 'vero_id', 'vero_conv', 'oly_anon_id',
  'oly_enc_id', 's_cid', '_openstat', '_ga', '_gl', 'srsltid', '_kx',
]);

// Share-tracking names that are ordinary words elsewhere, removed only on the sites that add them.
const SITE_TRACKING: [hosts: string[], names: Set<string>][] = [
  [['youtube.com', 'youtu.be', 'spotify.com'], new Set(['si'])],
  [['twitter.com', 'x.com'], new Set(['s', 't', 'ref_src', 'ref_url'])],
];
const onSite = (hostname: string, hosts: string[]) => hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`));

function decodeKey(raw: string): string {
  try {
    return decodeURIComponent(raw.replaceAll('+', ' '));
  } catch {
    return raw;
  }
}

/**
 * Remove query pairs from the URL as typed, leaving everything else byte-for-byte as it was: a Unicode
 * host or path is not turned into punycode or percent escapes.
 */
function dropFromText(text: string, drop: (key: string) => boolean): { text: string; removed: string[] } {
  const end = text.includes('#') ? text.indexOf('#') : text.length;
  const start = text.indexOf('?');
  if (start < 0 || start > end) return { text, removed: [] };
  const removed: string[] = [];
  const kept = text.slice(start + 1, end).split('&').filter((pair) => {
    const key = decodeKey(pair.split('=', 1)[0]!);
    if (pair === '' || !drop(key)) return true;
    removed.push(key);
    return false;
  });
  if (removed.length === 0) return { text, removed };
  const query = kept.filter(Boolean).join('&');
  return { text: text.slice(0, start) + (query ? `?${query}` : '') + text.slice(end), removed };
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

// Raw query text whose percent escapes are broken: not UTF-8 (%E0%A4 cut short) or a % without two hex digits.
function brokenEscapes(query: string): string[] {
  return query.split('&').filter((pair) => [...pair.matchAll(/(?:%[0-9A-Fa-f]{2})+|%/g)].some(([run]) => {
    if (run === '%') return true;
    try {
      decodeURIComponent(run);
      return false;
    } catch {
      return true;
    }
  }));
}
const escapeNote = (query: string) => {
  const bad = brokenEscapes(query);
  return bad.length === 0 ? undefined
    : `Broken percent escapes in ${bad.slice(0, 5).join(', ')}${bad.length > 5 ? ` and ${bad.length - 5} more` : ''}: bytes that are not UTF-8 show as \uFFFD, and a % without two hex digits is kept as typed.`;
};

// Control characters in a value would break the one-pair-per-line text, so they are written as escapes.
const visible = (text: string) => text.replace(/[\u0000-\u001f\u007f]/g, (c) => ({ '\n': '\\n', '\r': '\\r', '\t': '\\t' })[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

// host:port with no scheme, as a dev server address is often written (localhost:3000/api).
const HOST_PORT = /^(?:localhost|[\w-]+(?:\.[\w-]+)+|\[[0-9A-Fa-f:.]+\]):\d{1,5}(?:[/?#]|$)/;

const decodeOr = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
const unicodeHost = (hostname: string) => hostname.split('.').map((label) => {
  if (!label.startsWith('xn--')) return label;
  try {
    return punyDecode(label.slice(4));
  } catch {
    return label;
  }
}).join('.');

const UTM_FIELDS = ['source', 'medium', 'campaign', 'term', 'content', 'id'] as const;
const UTM_HINTS: Record<(typeof UTM_FIELDS)[number], string> = {
  source: 'Who sends the traffic: the site, newsletter or platform, such as google, newsletter or facebook. Becomes utm_source.',
  medium: 'The kind of channel, such as email, cpc (paid search), social or referral. Becomes utm_medium.',
  campaign: 'The promotion or campaign name, such as winter_sale. Becomes utm_campaign.',
  term: 'The paid search keyword the ad was shown for, such as running+shoes. Becomes utm_term.',
  content: 'Which link or ad variant was clicked, to tell apart links in one message, such as hero_button or footer_link. Becomes utm_content.',
  id: 'Your campaign ID, such as the ID from your ad platform or a planning sheet (used by Google Analytics data imports). Becomes utm_id.',
};
const utmParam = (label: (typeof UTM_FIELDS)[number], required = false) =>
  ({ type: 'string', description: UTM_HINTS[label], ...(required ? { required: true } : { default: '' }) }) as const;

export const urlParse: Engine = {
  id: 'url-parse',
  params: {
    input: { type: 'text', description: 'An absolute URL; for query-only parsing, a URL or a bare query string such as a=1&b=2.', required: true },
    part: { type: 'enum', values: ['url', 'query'], description: 'Parse the whole URL or only its query string.', required: true },
  },
  run({ input, part }) {
    const noQuery = 'No query parameters found; pass a URL with a query string, or text like a=1&b=2';
    if (part === 'query') {
      const typed = (input as string).trim();
      let raw = typed;
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = parseUrl(raw).search.slice(1);
      else if (raw.includes('?')) raw = raw.slice(raw.indexOf('?') + 1);
      raw = raw.split('#', 1)[0]!;
      // Text with no ?, = or & ("no query here") is not a query string.
      if (!typed.includes('?') && !/[=&]/.test(raw)) throw new ToolError(noQuery);
      const data = queryPairs(new URLSearchParams(raw));
      if (data.pairs.length === 0) throw new ToolError(noQuery);
      const note = escapeNote(raw);
      return { text: data.pairs.map(({ key, value }) => `${visible(key)} = ${visible(value)}`).join('\n'), data, ...(note ? { note } : {}) };
    }
    const typed = (input as string).trim();
    const assumed = HOST_PORT.test(typed);
    const url = parseUrl(assumed ? `http://${typed}` : typed);
    const flat = {
      href: url.href, protocol: url.protocol, origin: url.origin, username: url.username, password: url.password,
      host: url.host, hostname: url.hostname, port: url.port, pathname: url.pathname, search: url.search, hash: url.hash,
    };
    const pathSegments = url.pathname.split('/').filter(Boolean);
    const query = queryPairs(url.searchParams);
    // The parts as a person reads them: Unicode host, and percent escapes decoded.
    const decoded = { hostname: unicodeHost(url.hostname), username: decodeOr(url.username), password: decodeOr(url.password), pathSegments: pathSegments.map(decodeOr) };
    const extra = (key: 'hostname' | 'username' | 'password') => (decoded[key] !== flat[key] ? [`${key} (decoded): ${decoded[key]}`] : []);
    const text = [
      ...Object.entries(flat).flatMap(([key, value]) => [`${key}: ${value}`, ...(key === 'hostname' || key === 'username' || key === 'password' ? extra(key) : [])]),
      `pathSegments: ${JSON.stringify(pathSegments)}`,
      ...(decoded.pathSegments.some((segment, i) => segment !== pathSegments[i]) ? [`pathSegments (decoded): ${JSON.stringify(decoded.pathSegments)}`] : []),
      ...query.pairs.map(({ key, value }) => `query ${visible(key)} = ${visible(value)}`),
    ].join('\n');
    const notes = [
      assumed ? `No scheme was given, so this is read as http://${typed.slice(0, 80)}; add https:// if the site uses it.` : '',
      escapeNote(url.search.slice(1)) ?? '',
    ].filter(Boolean);
    return { text, data: { ...flat, pathSegments, ...query, decoded }, ...(notes.length ? { note: notes.join(' ') } : {}) };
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
    // Tabs and line breaks are dropped, as a browser does when a URL is pasted.
    const typed = (input as string).trim().replace(/[\t\n\r]/g, '');
    const { hostname } = parseUrl(typed);
    const extra = new Set((also as string).split(',').map((name) => name.trim().toLowerCase()).filter(Boolean));
    const site = scope === 'tracking' ? SITE_TRACKING.filter(([hosts]) => onSite(hostname, hosts)).map(([, names]) => names) : [];
    const { text, removed } = dropFromText(typed, (key) => {
      const lower = key.toLowerCase();
      return lower.startsWith('utm_') || extra.has(lower) || (scope === 'tracking' && (TRACKING.has(lower) || site.some((names) => names.has(lower))));
    });
    const note = removed.length > 0 ? `Removed: ${removed.join(', ')}.` : scope === 'utm' ? 'No utm_* parameters found; the URL is unchanged.' : 'No tracking parameters found; the URL is unchanged.';
    return { text, data: { url: text, removed }, note };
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
    // Keys compare case-insensitively, as UTM Cleaner does, so UTM_SOURCE=old is replaced too.
    dropPairs(url, (key) => Object.hasOwn(added, key.toLowerCase()));
    const extra = Object.entries(added).map(([key, value]) => `${key}=${encodeComponent(value, `"${key.slice(4)}"`)}`).join('&');
    url.search = url.search.length > 1 ? `${url.search}&${extra}` : extra;
    return { text: url.href, data: { url: url.href, parameters: added } };
  },
};
