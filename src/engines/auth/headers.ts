import { ToolError, type Engine } from '../../registry.ts';
import { toBase64, utf8 } from '../convert/bytes.ts';
import { describeJsonError } from '../data/json-tools.ts';
import { isoDate, assertRealDate } from '../iso-date.ts';

// HTTP headers to do with authentication and policy: Basic credentials (RFC 7617), cookies
// (RFC 6265 and its 6265bis update) and Content Security Policy (CSP Level 3).

export const basicAuth: Engine = {
  id: 'basic-auth',
  params: {
    direction: { type: 'enum', values: ['encode', 'decode'], description: 'encode builds the header from a user name and password; decode reads one back.', default: 'encode' },
    username: { type: 'string', description: 'encode: the user name. It may not contain a colon.', default: '' },
    password: { type: 'string', description: 'encode: the password. It is encoded where the tool runs and is not stored or sent anywhere.', default: '', secret: true },
    header: { type: 'string', description: 'decode: the header, its value ("Basic dXNlcjpwYXNz") or just the Base64 part.', default: '' },
  },
  run({ direction, username, password, header }) {
    if (direction === 'encode') {
      if (/[:\x00-\x1f\x7f]/.test(username)) throw new ToolError('username may not contain a colon or control characters (RFC 7617)');
      if (/[\x00-\x1f\x7f]/.test(password)) throw new ToolError('password may not contain control characters (RFC 7617)');
      const credentials = toBase64(utf8(`${username}:${password}`));
      const value = `Basic ${credentials}`;
      return { text: `Authorization: ${value}`, data: { header: `Authorization: ${value}`, value, credentials } };
    }
    const value = String(header).trim().replace(/^(?:Proxy-)?Authorization:\s*/i, '');
    // Base64 has no spaces, so a word and a space first name another scheme (Bearer, Digest, Negotiate).
    const scheme = /^([A-Za-z][\w.+-]*)\s+\S/.exec(value)?.[1];
    if (scheme && scheme.toLowerCase() !== 'basic') {
      const jwt = /^bearer$/i.test(scheme) && /^\S+\s+[\w-]+\.[\w-]+\.[\w-]*$/.test(value);
      throw new ToolError(`This is a ${scheme} ${/^bearer$/i.test(scheme) ? 'token' : 'header'}, not Basic credentials${jwt ? '; it is a JWT, which JWT Decoder reads' : ''}`);
    }
    const raw = value.replace(/^Basic\s+/i, '');
    if (!raw) throw new ToolError('header is empty; paste "Authorization: Basic ..." to decode');
    let bytes: Uint8Array;
    try {
      bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
    } catch {
      throw new ToolError('The credentials are not valid Base64');
    }
    let decoded: string;
    try {
      decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      decoded = new TextDecoder('latin1').decode(bytes);
    }
    const colon = decoded.indexOf(':');
    if (colon < 0) throw new ToolError('The decoded credentials have no colon, so they are not user:password');
    const user = decoded.slice(0, colon);
    const pass = decoded.slice(colon + 1);
    return { text: `username: ${user}\npassword: ${pass}`, data: { username: user, password: pass } };
  },
};

// ---------------------------------------------------------------------------
// Cookies

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** The cookie-date algorithm of RFC 6265 section 5.1.1, which accepts the many forms servers send. */
export function cookieDate(text: string): Date | undefined {
  let time: number[] | undefined;
  let day: number | undefined;
  let month: number | undefined;
  let year: number | undefined;
  for (const token of text.split(/[\x09\x20-\x2f\x3b-\x40\x5b-\x60\x7b-\x7e]+/).filter(Boolean)) {
    let m: RegExpExecArray | null;
    if (!time && (m = /^(\d{1,2}):(\d{1,2}):(\d{1,2})(?:\D.*)?$/.exec(token))) { time = [Number(m[1]), Number(m[2]), Number(m[3])]; continue; }
    if (day === undefined && (m = /^(\d{1,2})(?:\D.*)?$/.exec(token))) { day = Number(m[1]); continue; }
    if (month === undefined && MONTHS.includes(token.slice(0, 3).toLowerCase())) { month = MONTHS.indexOf(token.slice(0, 3).toLowerCase()); continue; }
    if (year === undefined && (m = /^(\d{2,4})(?:\D.*)?$/.exec(token))) { year = Number(m[1]); continue; }
  }
  if (year !== undefined && year >= 70 && year <= 99) year += 1900;
  if (year !== undefined && year >= 0 && year <= 69) year += 2000;
  if (!time || day === undefined || month === undefined || year === undefined) return undefined;
  if (day < 1 || day > 31 || year < 1601 || time[0]! > 23 || time[1]! > 59 || time[2]! > 59) return undefined;
  const date = new Date(Date.UTC(year, month, day, time[0], time[1], time[2]));
  return date.getUTCDate() === day ? date : undefined;
}

interface SetCookie { name: string; value: string; attributes: Record<string, string | boolean | number>; expires?: string; warnings: string[] }

/** RFC 6265bis 5.6.1 and 5.6.2: the longest a cookie may live, 400 days, in seconds. */
const MAX_AGE_CAP = 400 * 24 * 60 * 60;

function parseSetCookie(line: string, now: Date): SetCookie {
  const [pair = '', ...rest] = line.split(';');
  const eq = pair.indexOf('=');
  const name = eq < 0 ? '' : pair.slice(0, eq).trim();
  const value = (eq < 0 ? pair : pair.slice(eq + 1)).trim();
  const attributes: Record<string, string | boolean | number> = {};
  const warnings: string[] = [];
  for (const part of rest) {
    const at = part.indexOf('=');
    const key = (at < 0 ? part : part.slice(0, at)).trim();
    const val = at < 0 ? '' : part.slice(at + 1).trim();
    const lower = key.toLowerCase();
    if (!key) continue;
    switch (lower) {
      case 'expires': {
        const date = cookieDate(val);
        if (date) attributes.Expires = date.toISOString(); else warnings.push(`Expires "${val}" is not a date browsers can read, so it is ignored`);
        break;
      }
      case 'max-age':
        if (/^-?\d+$/.test(val)) attributes['Max-Age'] = Number(val); else warnings.push(`Max-Age "${val}" is not a whole number, so it is ignored`);
        break;
      case 'domain': attributes.Domain = val.replace(/^\./, '').toLowerCase(); break;
      case 'path': if (val.startsWith('/')) attributes.Path = val; else warnings.push(`Path "${val}" does not start with "/", so the default path is used`); break;
      case 'secure': attributes.Secure = true; break;
      case 'httponly': attributes.HttpOnly = true; break;
      case 'partitioned': attributes.Partitioned = true; break;
      case 'samesite': {
        const v = val.toLowerCase();
        if (['strict', 'lax', 'none'].includes(v)) attributes.SameSite = v[0]!.toUpperCase() + v.slice(1);
        else warnings.push(`SameSite "${val}" is not Strict, Lax or None, so browsers treat it as if it were missing`);
        break;
      }
      case 'priority': attributes.Priority = val; break;
      default: warnings.push(`"${key}" is not a cookie attribute browsers know; it is ignored`);
    }
  }
  let expires: string | undefined;
  if (typeof attributes['Max-Age'] === 'number') {
    const age = attributes['Max-Age'] as number;
    // RFC 6265bis 5.6.2: browsers cap Max-Age at 400 days.
    if (age > MAX_AGE_CAP) warnings.push(`Max-Age is over 400 days; browsers cap it at 400 days (${MAX_AGE_CAP} seconds)`);
    expires = age <= 0 ? 'now (the cookie is deleted)' : isoDate(now.getTime() + Math.min(age, MAX_AGE_CAP) * 1000);
    if (attributes.Expires) warnings.push('both Max-Age and Expires are set; Max-Age wins');
  } else if (attributes.Expires) {
    expires = attributes.Expires as string;
    const at = new Date(expires).getTime();
    if (at <= now.getTime()) expires += ' (already past, so the cookie is deleted)';
    else if (at > now.getTime() + MAX_AGE_CAP * 1000) {
      // RFC 6265bis 5.6.1: an expiry more than 400 days ahead is brought back to 400 days.
      expires = isoDate(now.getTime() + MAX_AGE_CAP * 1000);
      warnings.push(`Expires is more than 400 days ahead; browsers cap it at 400 days, so the cookie lasts until ${expires}`);
    }
  } else expires = 'end of the browser session';
  if (attributes.SameSite === 'None' && !attributes.Secure) warnings.push('SameSite=None without Secure is rejected by browsers');
  if (attributes.Partitioned && !attributes.Secure) warnings.push('Partitioned without Secure is rejected by browsers');
  if (!attributes.SameSite) warnings.push('no SameSite: Chrome and Edge treat the cookie as SameSite=Lax');
  if (/^__Secure-/i.test(name) && !attributes.Secure) warnings.push('a __Secure- cookie must have Secure, or browsers reject it');
  if (/^__Host-/i.test(name) && (!attributes.Secure || attributes.Path !== '/' || attributes.Domain !== undefined)) warnings.push('a __Host- cookie must have Secure and Path=/ and no Domain, or browsers reject it');
  if (utf8(name + value).length > 4096) warnings.push('name and value together are over 4096 bytes, more than browsers keep');
  if (eq < 0) warnings.push('there is no "=", so the cookie has an empty name');
  return { name, value, attributes, expires, warnings };
}

function decodeValue(value: string): string | undefined {
  const unquoted = /^".*"$/.test(value) ? value.slice(1, -1) : value;
  if (!/%[0-9A-Fa-f]{2}/.test(unquoted)) return undefined;
  try { return decodeURIComponent(unquoted); } catch { return undefined; }
}

export const cookieParse: Engine = {
  id: 'cookie-parse',
  params: {
    input: { type: 'text', description: 'A Cookie request header ("a=1; b=2"), or one or more Set-Cookie response headers, one per line. "Cookie:" and "Set-Cookie:" prefixes are optional.', required: true },
    kind: { type: 'enum', values: ['auto', 'cookie', 'set-cookie'], description: 'Which header it is; auto decides from the prefix or the attributes.', default: 'auto' },
    at: { type: 'string', description: 'The time to judge expiry against, as ISO 8601 or Unix seconds. Empty means now.', default: '' },
  },
  run({ input, kind, at }) {
    const atText = String(at).trim();
    if (atText && !/^\d+$/.test(atText)) assertRealDate(atText, 'at');
    const now = !atText ? new Date() : /^\d+$/.test(atText) ? new Date(Number(atText) * 1000) : new Date(atText);
    if (Number.isNaN(now.getTime())) throw new ToolError(`at "${atText}" is not a date`);
    const rows = String(input).split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean);
    if (!rows.length) throw new ToolError('input is empty');
    // An attribute is a known name after a ";" followed by "=", or a flag standing alone; a cookie
    // named path-hint or secure.flag in a Cookie header is not one.
    const attribute = /;\s*(?:(?:expires|max-age|path|domain|samesite)\s*=|(?:secure|httponly|partitioned)\s*(?:;|$))/i;
    const isSet = kind === 'set-cookie' || (kind === 'auto' && (rows.some((r) => /^set-cookie:/i.test(r)) || (!/^cookie:/i.test(rows[0]!) && rows.some((r) => attribute.test(r)))));
    if (!isSet) {
      const pairs = rows.map((r) => r.replace(/^cookie:\s*/i, '')).join('; ').split(';').map((p) => p.trim()).filter(Boolean).map((p) => {
        const eq = p.indexOf('=');
        const name = eq < 0 ? '' : p.slice(0, eq).trim();
        const value = (eq < 0 ? p : p.slice(eq + 1)).trim();
        const decoded = decodeValue(value);
        return { name, value, ...(decoded !== undefined ? { decoded } : {}) };
      });
      const names = pairs.map((p) => p.name);
      const duplicates = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
      const text = pairs.map((p) => `${p.name} = ${p.value}${p.decoded !== undefined ? `  (decoded: ${p.decoded})` : ''}`).join('\n')
        + (duplicates.length ? `\nwarning: ${duplicates.join(', ')} ${duplicates.length === 1 ? 'appears' : 'appear'} more than once (different paths or domains); servers usually take the first` : '');
      return { text, data: { kind: 'cookie', cookies: pairs, duplicates } };
    }
    const cookies = rows.map((r) => parseSetCookie(r.replace(/^set-cookie:\s*/i, ''), now));
    const text = cookies.map((c) => {
      const attrs = Object.entries(c.attributes).map(([k, v]) => (v === true ? k : `${k}=${v}`)).join('; ');
      const decoded = decodeValue(c.value);
      return [
        `${c.name} = ${c.value}${decoded !== undefined ? `  (decoded: ${decoded})` : ''}`,
        ...(attrs ? [`  attributes: ${attrs}`] : []),
        `  expires: ${c.expires}`,
        ...c.warnings.map((w) => `  warning: ${w}`),
      ].join('\n');
    }).join('\n');
    return { text, data: { kind: 'set-cookie', cookies } };
  },
};

// ---------------------------------------------------------------------------
// Content Security Policy

const FETCH = ['default-src', 'script-src', 'script-src-elem', 'script-src-attr', 'style-src', 'style-src-elem', 'style-src-attr', 'img-src', 'font-src', 'connect-src', 'media-src', 'object-src', 'frame-src', 'child-src', 'worker-src', 'manifest-src', 'fenced-frame-src'];
const OTHER = ['base-uri', 'form-action', 'frame-ancestors', 'sandbox', 'report-to', 'report-uri', 'upgrade-insecure-requests', 'require-trusted-types-for', 'trusted-types', 'webrtc', 'block-all-mixed-content'];
const DEPRECATED: Record<string, string> = {
  'block-all-mixed-content': 'is deprecated: browsers now upgrade or block mixed content by themselves',
  'report-uri': 'is deprecated in favour of report-to, but still the only one Firefox supports; keep both',
  'plugin-types': 'was removed from CSP and is ignored',
  'prefetch-src': 'was removed from CSP and is ignored',
  'navigate-to': 'was removed from CSP and is ignored',
};
const KEYWORDS = ['self', 'none', 'unsafe-inline', 'unsafe-eval', 'strict-dynamic', 'unsafe-hashes', 'report-sample', 'wasm-unsafe-eval', 'inline-speculation-rules', 'unsafe-allow-redirects'];
const NO_META = ['frame-ancestors', 'report-uri', 'sandbox'];

/** Quote keywords, nonces and hashes that were written without their single quotes. */
function normaliseSource(source: string): string {
  const bare = source.replace(/^'(.*)'$/, '$1');
  if (KEYWORDS.includes(bare.toLowerCase()) || /^(nonce-[A-Za-z0-9+/_=-]+|sha(256|384|512)-[A-Za-z0-9+/_=-]+)$/.test(bare)) return `'${/^(nonce|sha)/.test(bare) ? bare : bare.toLowerCase()}'`;
  return source;
}

interface Directive { name: string; sources: string[] }

function parsePolicy(text: string): { directives: Directive[]; warnings: string[] } {
  const directives: Directive[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  for (const part of text.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    const name = tokens[0]!.toLowerCase();
    if (seen.has(name)) { warnings.push(`${name} appears twice; browsers use the first and ignore the rest`); continue; }
    seen.add(name);
    directives.push({ name, sources: tokens.slice(1) });
  }
  return { directives, warnings };
}

/** Checks on what one policy says. */
function auditPolicy(directives: Directive[], meta: boolean): string[] {
  const warnings: string[] = [];
  const get = (name: string) => directives.find((d) => d.name === name);
  for (const d of directives) {
    if (Object.hasOwn(DEPRECATED, d.name)) warnings.push(`${d.name} ${DEPRECATED[d.name]}`);
    else if (!FETCH.includes(d.name) && !OTHER.includes(d.name)) warnings.push(`${d.name} is not a CSP directive; browsers ignore it`);
    for (const source of d.sources) {
      if (KEYWORDS.includes(source.toLowerCase())) warnings.push(`${d.name}: ${source} needs single quotes ('${source}'); without them it means a host named "${source}"`);
    }
    if (d.sources.includes("'none'") && d.sources.length > 1) warnings.push(`${d.name}: 'none' together with other sources is ignored`);
    if (meta && NO_META.includes(d.name)) warnings.push(`${d.name} does not work in a <meta> tag; send it as an HTTP header`);
  }
  const script = get('script-src') ?? get('default-src');
  if (script) {
    const s = script.sources.map((x) => x.toLowerCase());
    const hasNonceOrHash = s.some((x) => /^'(nonce|sha256|sha384|sha512)-/.test(x));
    if (s.includes("'unsafe-inline'") && !hasNonceOrHash) warnings.push(`${script.name}: 'unsafe-inline' allows any inline script, which defeats most XSS protection`);
    if (s.includes("'unsafe-eval'")) warnings.push(`${script.name}: 'unsafe-eval' allows eval() and new Function()`);
    if (!s.includes("'strict-dynamic'") && s.some((x) => x === '*' || x === 'https:' || x === 'http:' || x === 'data:')) warnings.push(`${script.name}: allows scripts from ${s.filter((x) => ['*', 'https:', 'http:', 'data:'].includes(x)).join(' ')}, so an attacker can load their own`);
  }
  return warnings;
}

/** Checks on what is missing. A resource must pass every policy, so a directive set in any one of them counts. */
function auditMissing(policies: Directive[][], meta: boolean): string[] {
  const warnings: string[] = [];
  const any = (test: (get: (name: string) => Directive | undefined) => unknown) => policies.some((p) => test((name) => p.find((d) => d.name === name)));
  if (!any((get) => get('script-src') ?? get('default-src'))) warnings.push('no script-src or default-src: scripts from anywhere are allowed');
  if (!any((get) => (get('object-src') ?? get('default-src'))?.sources.includes("'none'"))) warnings.push("object-src is not 'none': plugins can load content; add object-src 'none'");
  if (!any((get) => get('base-uri'))) warnings.push("no base-uri: an injected <base> tag can redirect relative script URLs; add base-uri 'self' or 'none'");
  if (!meta && !any((get) => get('frame-ancestors'))) warnings.push("no frame-ancestors: other sites may frame this page (clickjacking); add frame-ancestors 'self' or 'none'");
  return warnings;
}

const audit = (directives: Directive[], meta: boolean) => [...auditPolicy(directives, meta), ...auditMissing([directives], meta)];

function fromBuildInput(input: string): Directive[] {
  const text = input.trim();
  if (text.startsWith('{')) {
    let value: unknown;
    try { value = JSON.parse(text); } catch (error) { throw new ToolError(`input is not valid JSON: ${describeJsonError(text) ?? (error as Error).message}`); }
    return Object.entries(value as Record<string, unknown>).map(([name, sources]) => ({
      name: name.toLowerCase(),
      sources: Array.isArray(sources) ? sources.map(String) : typeof sources === 'string' ? sources.split(/\s+/).filter(Boolean) : sources === true ? [] : [String(sources)],
    }));
  }
  return text.split(/\r\n|\r|\n|;/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const [name = '', ...sources] = l.split(/\s+/);
    return { name: name.toLowerCase().replace(/:$/, ''), sources };
  });
}

export const csp: Engine = {
  id: 'csp',
  params: {
    input: { type: 'text', description: 'parse: a Content-Security-Policy header or its value. build: one directive per line ("script-src self cdn.example.com"), or a JSON object of directive to sources.', required: true },
    mode: { type: 'enum', values: ['parse', 'build'], description: 'parse explains and checks an existing policy; build writes a clean policy, quoting keywords such as self and none for you.', default: 'parse' },
  },
  run({ input, mode }) {
    let policies: Directive[][];
    let warnings: string[] = [];
    if (mode === 'parse') {
      let text = String(input).trim();
      // The content attribute in either kind of quote (a policy's own keywords use single quotes) or none.
      const meta = /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*?\scontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(text);
      if (meta) text = (meta[1] ?? meta[2] ?? meta[3]!).replace(/&#0*39;|&#x0*27;|&apos;/gi, "'").replace(/&quot;|&#0*34;|&#x0*22;/gi, '"').replace(/&amp;/g, '&');
      text = text.replace(/^content-security-policy(-report-only)?:\s*/i, '');
      if (!text) throw new ToolError('input is empty');
      // Policies joined by commas (as one header carries several) each apply in full.
      const parts = text.split(',').filter((p) => p.trim());
      if (!parts.length) throw new ToolError('input has no directives');
      if (parts.length > 1) warnings.push(`there are ${parts.length} policies (separated by commas); a resource must pass all of them`);
      policies = parts.map((part, i) => {
        const parsed = parsePolicy(part);
        const label = parts.length > 1 ? `policy ${i + 1}: ` : '';
        warnings.push(...[...parsed.warnings, ...auditPolicy(parsed.directives, Boolean(meta))].map((w) => label + w));
        return parsed.directives;
      });
      warnings.push(...auditMissing(policies, Boolean(meta)));
    } else {
      const seen = new Map<string, Directive>();
      for (const d of fromBuildInput(String(input))) {
        const sources = d.sources.map(normaliseSource);
        const existing = seen.get(d.name);
        if (existing) existing.sources.push(...sources.filter((s) => !existing.sources.includes(s)));
        else seen.set(d.name, { name: d.name, sources: [...new Set(sources)] });
      }
      const built = [...seen.values()];
      if (!built.length) throw new ToolError('input has no directives; write one per line, such as "default-src self"');
      policies = [built];
      warnings = audit(built, false);
    }
    const directives = policies.flat();
    const write = (list: Directive[]) => list.map((d) => [d.name, ...d.sources].join(' ')).join('; ');
    const policy = policies.map(write).join(', ');
    const metaPolicy = policies.map((p) => write(p.filter((d) => !NO_META.includes(d.name)))).join(', ');
    const header = `Content-Security-Policy: ${policy}`;
    const metaTag = `<meta http-equiv="Content-Security-Policy" content="${metaPolicy.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">`;
    // The meta tag leaves out what browsers ignore there; say so, as the header and tag then differ.
    const dropped = directives.filter((d) => NO_META.includes(d.name)).map((d) => d.name);
    const metaNote = dropped.length ? [`note: ${dropped.join(', ')} ${dropped.length === 1 ? 'is' : 'are'} left out of the meta tag because browsers ignore ${dropped.length === 1 ? 'it' : 'them'} there; send ${dropped.length === 1 ? 'it' : 'them'} as a header`] : [];
    const list = (p: Directive[]) => p.map((d) => `${d.name}: ${d.sources.join(' ') || '(no value)'}`);
    const listed = policies.length > 1 ? policies.flatMap((p, i) => [...(i ? [''] : []), `policy ${i + 1}:`, ...list(p).map((l) => `  ${l}`)]) : list(directives);
    const text = mode === 'build'
      ? [header, metaTag, ...metaNote, ...warnings.map((w) => `warning: ${w}`)].join('\n')
      : [...listed, ...(warnings.length ? ['', ...warnings.map((w) => `warning: ${w}`)] : [])].join('\n');
    return { text, data: { policy, header, meta: metaTag, directives, ...(policies.length > 1 ? { policies } : {}), warnings } };
  },
};
