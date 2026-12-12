import { ToolError, type Engine } from '../../registry.ts';
import { maxOf, minOf } from '../extremes.ts';

// Network captures (HAR 1.2) and web server access logs (Common and Combined
// Log Format, as Apache and nginx write by default), summarised locally.

const csvCell = (value: unknown) => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const csvRow = (cells: unknown[]) => cells.map(csvCell).join(',');

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(2)} MB`;
}

function topCounts(values: Iterable<string>, limit: number): [string, number][] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, limit);
}

const table = (title: string, rows: [string, number][]) =>
  rows.length ? [`${title}:`, ...rows.map(([key, count]) => `  ${String(count).padStart(6)}  ${key}`)].join('\n') : '';

// ------------------------------------------------------------------ HAR

interface HarHeader { name: string; value: string }
interface HarEntry {
  startedDateTime?: string;
  time?: number;
  serverIPAddress?: string;
  request: { method: string; url: string; headers?: HarHeader[]; cookies?: { name: string; value: string }[]; postData?: { mimeType?: string; text?: string; params?: { name: string; value?: string }[] }; queryString?: HarHeader[] };
  response: { status: number; statusText?: string; headers?: HarHeader[]; cookies?: { name: string; value: string }[]; content?: { size?: number; mimeType?: string; text?: string }; bodySize?: number; _transferSize?: number };
}

const SECRET_HEADERS = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-csrf-token|x-xsrf-token)$/i;
const SECRET_PARAMS = /token|key|secret|password|passwd|auth|session|code|signature|sig$/i;

function kindOf(mime: string, url: string): string {
  const m = mime.toLowerCase();
  if (m.includes('html')) return 'document';
  if (m.includes('javascript') || m.includes('ecmascript')) return 'script';
  if (m.includes('css')) return 'stylesheet';
  if (m.includes('json') || m.includes('xml')) return 'data';
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('font/') || m.includes('font')) return 'font';
  if (m.startsWith('video/') || m.startsWith('audio/')) return 'media';
  if (/\.(woff2?|ttf|otf)(\?|$)/i.test(url)) return 'font';
  return 'other';
}

function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    for (const key of [...parsed.searchParams.keys()]) if (SECRET_PARAMS.test(key)) parsed.searchParams.set(key, 'REDACTED');
    if (parsed.username || parsed.password) { parsed.username = 'REDACTED'; parsed.password = ''; }
    return parsed.href;
  } catch {
    return url;
  }
}

function redactEntry(entry: HarEntry): HarEntry {
  const headers = (list?: HarHeader[]) => list?.map((h) => (SECRET_HEADERS.test(h.name) ? { ...h, value: 'REDACTED' } : h));
  const cookies = (list?: { name: string; value: string }[]) => list?.map((c) => ({ ...c, value: 'REDACTED' }));
  const request = { ...entry.request, url: redactUrl(entry.request.url), headers: headers(entry.request.headers), cookies: cookies(entry.request.cookies),
    queryString: entry.request.queryString?.map((q) => (SECRET_PARAMS.test(q.name) ? { ...q, value: 'REDACTED' } : q)) };
  if (request.postData) {
    request.postData = { ...request.postData, params: request.postData.params?.map((p) => (SECRET_PARAMS.test(p.name) ? { ...p, value: 'REDACTED' } : p)) };
    if (request.postData.text !== undefined) request.postData.text = 'REDACTED';
  }
  const headerUrl = (list?: HarHeader[]) => list?.map((h) => (/^(location|referer)$/i.test(h.name) ? { ...h, value: redactUrl(h.value) } : h));
  request.headers = headerUrl(request.headers);
  return { ...entry, request, response: { ...entry.response, headers: headerUrl(headers(entry.response.headers)), cookies: cookies(entry.response.cookies) } };
}

export const harView: Engine = {
  id: 'har-view',
  params: {
    input: { type: 'text', description: 'A HAR file (HTTP Archive JSON), as saved from a browser\'s network panel.', required: true },
    output: { type: 'enum', values: ['summary', 'csv', 'redacted'], description: 'summary lists the requests with totals and the slowest and failed ones; csv gives one row per request; redacted returns the HAR with cookies, auth headers, secret-looking query values and request bodies replaced by REDACTED, for sharing.', default: 'summary' },
    filter: { type: 'string', description: 'Only requests whose URL contains this text (case-insensitive).', default: '' },
  },
  run({ input, output, filter }) {
    let har: { log?: { entries?: HarEntry[]; creator?: { name?: string; version?: string }; pages?: unknown[] } };
    try { har = JSON.parse(input); } catch (error) { throw new ToolError(`The input is not JSON: ${(error as Error).message}`); }
    const all = har.log?.entries;
    if (!Array.isArray(all)) throw new ToolError('This JSON is not a HAR file: it has no log.entries list');
    const needle = filter.trim().toLowerCase();
    const entries = all.filter((e) => e?.request?.url && (needle === '' || e.request.url.toLowerCase().includes(needle)));
    if (output === 'redacted') {
      const redacted = { ...har, log: { ...har.log, entries: entries.map(redactEntry) } };
      return { text: JSON.stringify(redacted, null, 2), data: { entries: entries.length } };
    }
    const rows = entries.map((e, i) => {
      const size = e.response._transferSize ?? (e.response.bodySize !== undefined && e.response.bodySize >= 0 ? e.response.bodySize : e.response.content?.size ?? 0);
      let host = '';
      try { host = new URL(e.request.url).host; } catch { /* keep empty */ }
      return { n: i + 1, method: e.request.method, status: e.response.status, kind: kindOf(e.response.content?.mimeType ?? '', e.request.url), mime: e.response.content?.mimeType ?? '',
        size: Math.max(0, size), time: Math.round((e.time ?? 0) * 10) / 10, host, url: e.request.url, started: e.startedDateTime ?? '' };
    });
    if (output === 'csv') {
      return { text: [csvRow(['#', 'method', 'status', 'type', 'mime', 'bytes', 'ms', 'host', 'url', 'started']), ...rows.map((r) => csvRow([r.n, r.method, r.status, r.kind, r.mime, r.size, r.time, r.host, r.url, r.started]))].join('\n'), data: { entries: rows.length } };
    }
    const starts = entries.map((e) => Date.parse(e.startedDateTime ?? '')).filter(Number.isFinite);
    const ends = entries.map((e) => Date.parse(e.startedDateTime ?? '') + (e.time ?? 0)).filter(Number.isFinite);
    const span = starts.length ? Math.round(maxOf(ends) - minOf(starts)) : 0;
    const total = rows.reduce((sum, r) => sum + r.size, 0);
    const failed = rows.filter((r) => r.status === 0 || r.status >= 400);
    const slowest = [...rows].sort((a, b) => b.time - a.time).slice(0, 5);
    const short = (url: string) => (url.length > 100 ? `${url.slice(0, 97)}...` : url);
    const byKind = new Map<string, { count: number; bytes: number }>();
    for (const r of rows) {
      const k = byKind.get(r.kind) ?? { count: 0, bytes: 0 };
      k.count++; k.bytes += r.size;
      byKind.set(r.kind, k);
    }
    const sections = [
      `${rows.length} request${rows.length === 1 ? '' : 's'}, ${formatBytes(total)} transferred, ${span} ms from first start to last finish${har.log?.creator?.name ? ` (recorded by ${har.log.creator.name}${har.log.creator.version ? ` ${har.log.creator.version}` : ''})` : ''}`,
      ['By type:', ...[...byKind].sort((a, b) => b[1].bytes - a[1].bytes).map(([kind, v]) => `  ${kind.padEnd(10)} ${String(v.count).padStart(4)}  ${formatBytes(v.bytes)}`)].join('\n'),
      table('By host', topCounts(rows.map((r) => r.host || '(no host)'), 10)),
      failed.length ? ['Failed or blocked:', ...failed.map((r) => `  ${r.status || 'no response'}  ${r.method} ${short(r.url)}`)].join('\n') : 'Failed or blocked: none',
      ['Slowest:', ...slowest.map((r) => `  ${String(r.time).padStart(8)} ms  ${r.method} ${short(r.url)}`)].join('\n'),
      ['Requests:', ...rows.map((r) => `  ${String(r.n).padStart(3)}  ${r.method.padEnd(6)} ${String(r.status || '-').padStart(3)}  ${r.kind.padEnd(10)} ${formatBytes(r.size).padStart(9)} ${String(r.time).padStart(8)} ms  ${short(r.url)}`)].join('\n'),
    ];
    return {
      text: sections.filter(Boolean).join('\n\n'),
      data: { requests: rows.length, bytes: total, spanMs: span, failed: failed.length, byType: Object.fromEntries(byKind), entries: rows },
    };
  },
};

// ------------------------------------------------------------------ access logs

// host ident user [time] "request" status bytes ["referer" "user-agent"]
const LINE = /^(\S+) (\S+) (\S+) \[([^\]]+)\] "((?:[^"\\]|\\.)*)" (\d{3}) (\d+|-)(?: "((?:[^"\\]|\\.)*)" "((?:[^"\\]|\\.)*)")?/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 10/Oct/2000:13:55:36 -0700 to Unix ms. */
function logTime(text: string): number | null {
  const m = /^(\d{2})\/(\w{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(text);
  if (!m) return null;
  const month = MONTHS.indexOf(m[2]!);
  if (month < 0) return null;
  const offset = (m[7] === '-' ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9])) * 60000;
  return Date.UTC(Number(m[3]), month, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6])) - offset;
}

export const accessLog: Engine = {
  id: 'access-log',
  params: {
    input: { type: 'text', description: 'Access log lines in Common or Combined Log Format (the Apache and nginx defaults).', required: true },
    output: { type: 'enum', values: ['summary', 'csv', 'json'], description: 'summary gives totals and top lists; csv and json give one record per parsed line.', default: 'summary' },
    top: { type: 'number', description: 'How many entries each top list shows (1-100).', default: 10 },
    queries: { type: 'boolean', description: 'Count /page?a=1 and /page?a=2 as different paths. Off groups them under /page.', default: false },
  },
  run({ input, output, top, queries }) {
    if (!Number.isInteger(top) || top < 1 || top > 100) throw new ToolError('top must be a whole number from 1 to 100');
    const records: { ip: string; user: string; time: string; method: string; path: string; protocol: string; status: number; bytes: number; referer: string; agent: string }[] = [];
    const bad: number[] = [];
    const times: number[] = [];
    input.split(/\r\n|\r|\n/).forEach((line: string, index: number) => {
      if (line.trim() === '') return;
      const m = LINE.exec(line.trim());
      if (!m) { bad.push(index + 1); return; }
      const [method = '', target = '', protocol = ''] = m[5]!.split(' ');
      const t = logTime(m[4]!);
      if (t !== null) times.push(t);
      records.push({ ip: m[1]!, user: m[3] === '-' ? '' : m[3]!, time: t === null ? m[4]! : new Date(t).toISOString(), method, path: target, protocol, status: Number(m[6]),
        bytes: m[7] === '-' ? 0 : Number(m[7]), referer: m[8] && m[8] !== '-' ? m[8] : '', agent: m[9] && m[9] !== '-' ? m[9] : '' });
    });
    if (records.length === 0) throw new ToolError(`No line is in Common or Combined Log Format, such as: 127.0.0.1 - - [10/Oct/2000:13:55:36 -0700] "GET /index.html HTTP/1.1" 200 2326`);
    if (output === 'csv') {
      const keys = ['ip', 'user', 'time', 'method', 'path', 'protocol', 'status', 'bytes', 'referer', 'agent'] as const;
      return { text: [keys.join(','), ...records.map((r) => csvRow(keys.map((k) => r[k])))].join('\n'), data: { lines: records.length, unparsed: bad } };
    }
    if (output === 'json') return { text: JSON.stringify(records, null, 2), data: { lines: records.length, unparsed: bad } };
    const pathOf = (path: string) => (queries ? path : path.split('?')[0]!);
    const bytes = records.reduce((sum, r) => sum + r.bytes, 0);
    const classes = topCounts(records.map((r) => `${String(r.status)[0]}xx`), 5).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const range = times.length ? `${new Date(minOf(times)).toISOString()} to ${new Date(maxOf(times)).toISOString()}` : 'unknown';
    const sections = [
      `${records.length} request${records.length === 1 ? '' : 's'} from ${new Set(records.map((r) => r.ip)).size} addresses, ${formatBytes(bytes)} sent, ${range}${bad.length ? `\n${bad.length} line${bad.length === 1 ? '' : 's'} not understood: ${bad.slice(0, 20).join(', ')}${bad.length > 20 ? ', ...' : ''}` : ''}`,
      `Status classes: ${classes.map(([k, v]) => `${k} ${v}`).join(', ')}`,
      table('Statuses', topCounts(records.map((r) => String(r.status)), top)),
      table('Top paths', topCounts(records.map((r) => pathOf(r.path)), top)),
      table('Not found (404)', topCounts(records.filter((r) => r.status === 404).map((r) => pathOf(r.path)), top)),
      table('Server errors (5xx)', topCounts(records.filter((r) => r.status >= 500).map((r) => pathOf(r.path)), top)),
      table('Top addresses', topCounts(records.map((r) => r.ip), top)),
      table('Methods', topCounts(records.map((r) => r.method || '(none)'), top)),
      table('Top referrers', topCounts(records.filter((r) => r.referer).map((r) => r.referer), top)),
      table('Top user agents', topCounts(records.filter((r) => r.agent).map((r) => r.agent), top)),
    ];
    return {
      text: sections.filter(Boolean).join('\n\n'),
      data: {
        requests: records.length, addresses: new Set(records.map((r) => r.ip)).size, bytes, unparsed: bad.length,
        statuses: Object.fromEntries(topCounts(records.map((r) => String(r.status)), 1000)),
        topPaths: topCounts(records.map((r) => pathOf(r.path)), top).map(([path, count]) => ({ path, count })),
      },
    };
  },
};
