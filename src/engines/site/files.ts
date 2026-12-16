import { ToolError, type Engine } from '../../registry.ts';
import { parseDate, parseDateTime, utcMs } from '../convert/time-core.ts';
import { readCssColor } from '../design/util.ts';

// Files a website serves for crawlers, browsers and security researchers:
// robots.txt, sitemap.xml, head tags, JSON-LD, site.webmanifest, security.txt
// and redirect rules. Everything is built from what the caller types; nothing
// is fetched.

const list = (text: string) => String(text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
const htmlAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const xmlText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
/** The warnings as the one line the page shows above the result, or nothing when there are none. */
const warningNote = (warnings: string[]) => (warnings.length ? { note: `${warnings.length === 1 ? 'Warning' : 'Warnings'}: ${warnings.join('; ')}.` } : {});

function absoluteUrl(value: string, what: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ToolError(`${what} "${value}" is not a full URL; start it with https://`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ToolError(`${what} "${value}" must use http or https`);
  return url;
}

// ------------------------------------------------------------------ robots.txt

/** Crawlers that gather pages for AI models or AI answers, by their published user-agent tokens. */
export const AI_CRAWLERS = [
  'GPTBot', 'ChatGPT-User', 'OAI-SearchBot', 'ClaudeBot', 'Claude-User', 'Claude-SearchBot', 'anthropic-ai',
  'Google-Extended', 'Applebot-Extended', 'CCBot', 'PerplexityBot', 'Perplexity-User', 'Bytespider',
  'meta-externalagent', 'Amazonbot', 'cohere-ai', 'Diffbot', 'DuckAssistBot', 'MistralAI-User',
];

function robotsPath(path: string): string {
  if (!path.startsWith('/') && !path.startsWith('*')) throw new ToolError(`"${path}" must start with / (a path on the site)`);
  if (/\s/.test(path)) throw new ToolError(`"${path}" contains a space; percent-encode it as %20`);
  return path;
}

export const robotsGenerate: Engine = {
  id: 'robots-generate',
  params: {
    disallow: { type: 'text', description: 'Paths every crawler should skip, one per line (such as /admin/). * matches anything and $ ends the path.', default: '' },
    allow: { type: 'text', description: 'Paths to allow inside a disallowed folder, one per line.', default: '' },
    sitemap: { type: 'text', description: 'Full URLs of your sitemaps, one per line.', default: '' },
    aiCrawlers: { type: 'enum', values: ['allow', 'block'], default: 'allow', description: 'block adds a group that keeps known AI crawlers (GPTBot, ClaudeBot, Google-Extended, CCBot, PerplexityBot and others) out of the whole site.' },
    blockAll: { type: 'boolean', default: false, description: 'Keep every crawler out of the whole site, for a staging copy.' },
    crawlDelay: { type: 'number', default: 0, description: 'Seconds between requests (Crawl-delay). Google ignores it; Bing and Yandex honour it. 0 leaves it out.' },
  },
  run({ disallow, allow, sitemap, aiCrawlers, blockAll, crawlDelay }) {
    const out: string[] = [];
    const block = blockAll ? ['/'] : list(disallow).map(robotsPath);
    const open = list(allow).map(robotsPath);
    if (aiCrawlers === 'block' && !blockAll) {
      for (const agent of AI_CRAWLERS) out.push(`User-agent: ${agent}`);
      out.push('Disallow: /', '');
    }
    out.push('User-agent: *');
    for (const path of open) out.push(`Allow: ${path}`);
    for (const path of block) out.push(`Disallow: ${path}`);
    if (block.length === 0 && open.length === 0) out.push('Disallow:');
    if (crawlDelay < 0 || crawlDelay > 60) throw new ToolError('crawlDelay must be between 0 and 60 seconds');
    if (crawlDelay > 0) out.push(`Crawl-delay: ${crawlDelay}`);
    const maps = list(sitemap).map((url) => absoluteUrl(url, 'Sitemap').href);
    if (maps.length) out.push('', ...maps.map((url) => `Sitemap: ${url}`));
    return { text: out.join('\n') + '\n', data: { aiCrawlersBlocked: aiCrawlers === 'block' || blockAll ? AI_CRAWLERS.length : 0 } };
  },
};

interface Rule { allow: boolean; path: string; line: number }
interface Group { agents: string[]; rules: Rule[] }

/** Parse robots.txt into groups as RFC 9309 describes. */
export function parseRobots(text: string): Group[] {
  const groups: Group[] = [];
  let current: Group | undefined;
  let lastWasAgent = false;
  String(text).split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/#.*$/, '').trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) return;
    const field = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (field === 'user-agent') {
      if (!current || !lastWasAgent) { current = { agents: [], rules: [] }; groups.push(current); }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      return;
    }
    lastWasAgent = false;
    if ((field === 'allow' || field === 'disallow') && current) current.rules.push({ allow: field === 'allow', path: value, line: i + 1 });
  });
  return groups;
}

/**
 * Normalise a path so rules and URLs compare alike (RFC 9309 §2.2.2): escapes of unreserved
 * characters (letters, digits, - . _ ~) are decoded, other escapes are upper-cased, and characters
 * outside printable ASCII are percent-encoded as UTF-8.
 */
const normalisePath = (path: string) => path
  .replace(/%([0-9a-f]{2})/gi, (e, hex: string) => {
    const c = String.fromCharCode(parseInt(hex, 16));
    return /[A-Za-z0-9\-._~]/.test(c) ? c : e.toUpperCase();
  })
  .replace(/[^\x21-\x7e]/gu, (c) => [...new TextEncoder().encode(c)].map((b) => `%${b.toString(16).toUpperCase().padStart(2, '0')}`).join(''));

/**
 * Whether a robots.txt rule matches a path. * matches any run of characters and a final $ anchors
 * the end. Each literal piece is found leftmost in turn, which is exact for patterns made only of
 * literals and *, and takes time linear in the pattern times the path (a regular expression with
 * many .* backtracks exponentially on a path that does not match).
 */
export function ruleMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$');
  const parts = normalisePath(anchored ? pattern.slice(0, -1) : pattern).split('*');
  const first = parts[0]!;
  if (!path.startsWith(first)) return false;
  if (parts.length === 1) return anchored ? path === first : true;
  let at = first.length;
  for (let i = 1; i < parts.length - 1; i++) {
    const found = path.indexOf(parts[i]!, at);
    if (found < 0) return false;
    at = found + parts[i]!.length;
  }
  const last = parts.at(-1)!;
  if (!anchored) return path.indexOf(last, at) >= 0;
  return path.length - last.length >= at && path.endsWith(last);
}

export const robotsTest: Engine = {
  id: 'robots-test',
  params: {
    robots: { type: 'text', description: 'The contents of robots.txt.', required: true },
    url: { type: 'string', description: 'The path or full URL to check, such as /private/page.html?x=1.', required: true },
    userAgent: { type: 'string', description: 'The crawler\'s product token, such as Googlebot or GPTBot.', default: 'Googlebot' },
  },
  run({ robots, url, userAgent }) {
    let path = String(url).trim();
    if (/^https?:\/\//i.test(path)) {
      const parsed = absoluteUrl(path, 'url');
      path = parsed.pathname + parsed.search;
    }
    if (!path.startsWith('/')) path = `/${path}`;
    path = normalisePath(path);
    const agent = String(userAgent).trim().toLowerCase();
    if (!agent) throw new ToolError('userAgent is empty; give a crawler name such as Googlebot');
    const groups = parseRobots(robots);
    // The group naming this crawler wins over *; several groups for the same name are merged. A
    // whole User-Agent header ("Mozilla/5.0 (compatible; Googlebot/2.1; ...)") is read as the
    // longest group name that appears in it as a word, as crawlers find their own token.
    let token = agent.split('/')[0]!;
    let note: string | undefined;
    if (/[\s();]/.test(agent)) {
      const names = [...new Set(groups.flatMap((g) => g.agents))].filter((a) => a !== '*' && a !== '');
      const within = names.filter((a) => new RegExp(`(^|[^a-z0-9_-])${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9_-]|$)`).test(agent));
      token = within.sort((a, b) => b.length - a.length)[0] ?? '*';
      note = token === '*'
        ? `This is a whole User-Agent string and no group in the robots.txt names a crawler in it, so the group for all crawlers (*) applies; the usual input is the product token, such as Googlebot.`
        : `Read the User-Agent string as the product token ${token}.`;
    } else if (token !== agent) note = `Read ${String(userAgent).trim()} as the product token ${token}.`;
    let chosen = groups.filter((g) => g.agents.includes(token));
    let matchedAgent = token;
    if (chosen.length === 0) { chosen = groups.filter((g) => g.agents.includes('*')); matchedAgent = '*'; }
    const rules = chosen.flatMap((g) => g.rules).filter((r) => r.path !== '');
    let best: Rule | undefined;
    for (const rule of rules) {
      if (!ruleMatches(rule.path, path)) continue;
      const length = rule.path.length;
      if (!best || length > best.path.length || (length === best.path.length && rule.allow && !best.allow)) best = rule;
    }
    const robotsPathAlways = path === '/robots.txt';
    const allowed = robotsPathAlways || !best || best.allow;
    const group = chosen.length ? `the group for ${matchedAgent === '*' ? 'all crawlers (*)' : matchedAgent}` : 'no group (nothing applies)';
    const reason = robotsPathAlways ? '/robots.txt itself is always allowed'
      : best ? `line ${best.line}: ${best.allow ? 'Allow' : 'Disallow'}: ${best.path} is the longest matching rule`
        : 'no rule matches this path';
    return {
      text: `${allowed ? 'ALLOWED' : 'BLOCKED'}: ${path} for ${userAgent}\nUsing ${group}; ${reason}.`,
      data: { allowed, path, group: chosen.length ? matchedAgent : null, token, rule: best ? { line: best.line, type: best.allow ? 'allow' : 'disallow', path: best.path } : null },
      ...(note ? { note } : {}),
    };
  },
};

// ------------------------------------------------------------------ sitemap.xml

export const sitemapGenerate: Engine = {
  id: 'sitemap-generate',
  params: {
    urls: { type: 'text', description: 'Full page URLs, one per line. A line may add a date after a space: https://example.com/a 2024-05-01.', required: true },
    lastmod: { type: 'string', description: 'Last-modified date (YYYY-MM-DD) for lines without their own; empty leaves it out.', default: '' },
    changefreq: { type: 'enum', values: ['', 'always', 'hourly', 'daily', 'weekly', 'monthly', 'yearly', 'never'], default: '', description: 'How often pages change; Google ignores it. Empty leaves it out.' },
    priority: { type: 'string', description: 'Priority from 0.0 to 1.0; Google ignores it. Empty leaves it out.', default: '' },
  },
  run({ urls, lastmod, changefreq, priority }) {
    const date = (value: string, line: string) => {
      const bad = () => new ToolError(`"${value}"${line ? ` on ${line}` : ''} is not a W3C date such as 2024-05-01`);
      if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/.test(value)) throw bad();
      // Refuses dates that do not exist (2024-02-30) and times past 23:59:59.
      try { parseDateTime(value, line || 'lastmod'); } catch { throw bad(); }
      return value;
    };
    if (priority && !/^(0(\.\d)?|1(\.0)?)$/.test(priority)) throw new ToolError('priority must be between 0.0 and 1.0, with one decimal place');
    const fallback = lastmod.trim() ? date(lastmod.trim(), '') : '';
    const seen = new Set<string>();
    const hosts = new Set<string>();
    const warnings: string[] = [];
    const entries = list(urls).map((line, i) => {
      const [raw, own, ...rest] = line.split(/\s+/);
      if (rest.length) throw new ToolError(`Line ${i + 1} has more than a URL and a date: "${line}"`);
      const url = absoluteUrl(raw!, `Line ${i + 1}:`);
      // Search engines ignore the #fragment, so /a#x is the page /a.
      if (url.hash) { warnings.push(`${raw} has a #fragment, which search engines ignore; it is written as ${url.href.replace(/#.*$/, '')}`); url.hash = ''; }
      hosts.add(url.host);
      const lastmod = own ? date(own, `line ${i + 1}`) : fallback;
      if (seen.has(url.href)) {
        warnings.push(`${url.href} is listed more than once; it is written once`);
        return undefined;
      }
      seen.add(url.href);
      return { loc: url.href, lastmod };
    }).filter((e) => e !== undefined);
    if (entries.length === 0) throw new ToolError('Give at least one URL');
    if (entries.length > 50000) throw new ToolError(`A sitemap holds at most 50,000 URLs; this list has ${entries.length}. Split it and list the parts in a sitemap index`);
    if (hosts.size > 1) warnings.push(`URLs span several hosts (${[...hosts].join(', ')}); a sitemap should list only URLs on its own host`);
    const body = entries.map((e) => [
      '  <url>',
      `    <loc>${xmlText(e.loc)}</loc>`,
      ...(e.lastmod ? [`    <lastmod>${e.lastmod}</lastmod>`] : []),
      ...(changefreq ? [`    <changefreq>${changefreq}</changefreq>`] : []),
      ...(priority ? [`    <priority>${Number(priority).toFixed(1)}</priority>`] : []),
      '  </url>',
    ].join('\n'));
    const text = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body.join('\n')}\n</urlset>\n`;
    return { text, data: { urls: entries.length, warnings }, ...warningNote(warnings) };
  },
};

// ------------------------------------------------------------------ head tags

export const metaTags: Engine = {
  id: 'meta-tags',
  params: {
    title: { type: 'string', description: 'Page title.', required: true },
    description: { type: 'text', description: 'One- or two-sentence summary shown under the title in search results.', default: '' },
    url: { type: 'string', description: 'The page\'s canonical full URL.', default: '' },
    image: { type: 'string', description: 'Full URL of the share image (1200 x 630 works everywhere).', default: '' },
    imageAlt: { type: 'string', description: 'Text describing the share image.', default: '' },
    siteName: { type: 'string', description: 'Name of the site.', default: '' },
    type: { type: 'enum', values: ['website', 'article', 'product', 'profile'], default: 'website', description: 'Open Graph type.' },
    twitterSite: { type: 'string', description: 'The site\'s X (Twitter) handle, such as @example.', default: '' },
    locale: { type: 'string', description: 'Language and region, such as en_GB.', default: '' },
    themeColor: { type: 'string', description: 'Browser UI colour, such as #0f172a.', default: '' },
    noindex: { type: 'boolean', description: 'Ask search engines not to index the page.', default: false },
  },
  run({ title, description, url, image, imageAlt, siteName, type, twitterSite, locale, themeColor, noindex }) {
    const t = String(title).trim();
    if (!t) throw new ToolError('title is empty');
    const d = String(description).trim().replace(/\s+/g, ' ');
    const page = url.trim() ? absoluteUrl(url.trim(), 'url').href : '';
    const img = image.trim() ? absoluteUrl(image.trim(), 'image').href : '';
    if (twitterSite && !/^@\w{1,15}$/.test(twitterSite.trim())) throw new ToolError('twitterSite must be a handle such as @example');
    if (locale && !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(locale.trim())) throw new ToolError('locale must look like en_GB or fr_FR');
    if (themeColor && !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(themeColor.trim())) throw new ToolError('themeColor must be a hex colour such as #0f172a');
    const tag = (attr: string, key: string, value: string) => `<meta ${attr}="${key}" content="${htmlAttr(value)}">`;
    const out = ['<meta charset="utf-8">', '<meta name="viewport" content="width=device-width, initial-scale=1">', `<title>${htmlAttr(t)}</title>`];
    if (d) out.push(tag('name', 'description', d));
    if (page) out.push(`<link rel="canonical" href="${htmlAttr(page)}">`);
    if (noindex) out.push(tag('name', 'robots', 'noindex, nofollow'));
    if (themeColor) out.push(tag('name', 'theme-color', themeColor.trim()));
    out.push('', tag('property', 'og:type', type), tag('property', 'og:title', t));
    if (d) out.push(tag('property', 'og:description', d));
    if (page) out.push(tag('property', 'og:url', page));
    if (siteName.trim()) out.push(tag('property', 'og:site_name', siteName.trim()));
    if (locale.trim()) out.push(tag('property', 'og:locale', locale.trim()));
    if (img) out.push(tag('property', 'og:image', img));
    if (img && imageAlt.trim()) out.push(tag('property', 'og:image:alt', imageAlt.trim()));
    out.push('', tag('name', 'twitter:card', img ? 'summary_large_image' : 'summary'));
    if (twitterSite.trim()) out.push(tag('name', 'twitter:site', twitterSite.trim()));
    const warnings: string[] = [];
    if ([...t].length > 60) warnings.push(`the title is ${[...t].length} characters; search results usually cut titles after about 60`);
    if (!d) warnings.push('there is no description; search engines will pick text from the page');
    else if ([...d].length > 160) warnings.push(`the description is ${[...d].length} characters; results usually show about 155-160`);
    if (!img) warnings.push('there is no image, so shared links show a small card without a picture');
    return { text: out.join('\n'), data: { warnings, titleLength: [...t].length, descriptionLength: [...d].length }, ...warningNote(warnings) };
  },
};

// ------------------------------------------------------------------ share preview

const decodeEntities = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|#39);/gi, (_, e: string) => {
  const lower = e.toLowerCase();
  if (lower.startsWith('#x')) return String.fromCodePoint(parseInt(lower.slice(2), 16));
  if (lower.startsWith('#')) return String.fromCodePoint(Number(lower.slice(1)));
  return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[lower]!;
});

/** Elements whose content the HTML tokenizer reads as text up to the matching end tag, never as tags. */
const RAW_TEXT = /<(script|style|textarea|title|xmp|iframe|noembed|noframes|template)(?=[\s/>])/iy;

/**
 * The start tags named `name` in HTML, each with its attributes, read as the HTML tokenizer reads
 * them: a > or other markup inside a quoted value is part of the value, not the end of the tag.
 * Comments are skipped, and so is the content of script, style, title and the other raw-text
 * elements (a <meta> written inside a script is text, not a tag). Gives each tag's attributes and
 * the index just after its >.
 */
export function startTags(html: string, name: string): { attrs: Map<string, string>; end: number }[] {
  const out: { attrs: Map<string, string>; end: number }[] = [];
  const open = new RegExp(`<${name}(?=[\\s/>])`, 'iy');
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) break;
    if (html.startsWith('<!--', lt)) {
      const close = html.indexOf('-->', lt + 4);
      i = close < 0 ? html.length : close + 3;
      continue;
    }
    RAW_TEXT.lastIndex = lt;
    const raw = RAW_TEXT.exec(html)?.[1]?.toLowerCase();
    open.lastIndex = lt;
    const wanted = open.test(html);
    if (!wanted && !raw) { i = lt + 1; continue; }
    let p = lt + 1 + (raw ?? name).length;
    const attrs = new Map<string, string>();
    while (p < html.length && html[p] !== '>') {
      if (/[\s/]/.test(html[p]!)) { p++; continue; }
      let key = '';
      while (p < html.length && !/[\s/>=]/.test(html[p]!)) key += html[p++];
      while (p < html.length && /\s/.test(html[p]!)) p++;
      let value = '';
      if (html[p] === '=') {
        p++;
        while (p < html.length && /\s/.test(html[p]!)) p++;
        const quote = html[p];
        if (quote === '"' || quote === "'") {
          const close = html.indexOf(quote, p + 1);
          value = html.slice(p + 1, close < 0 ? html.length : close);
          p = close < 0 ? html.length : close + 1;
        } else {
          while (p < html.length && !/[\s>]/.test(html[p]!)) value += html[p++];
        }
      }
      const lower = key.toLowerCase();
      if (lower && !attrs.has(lower)) attrs.set(lower, decodeEntities(value));
    }
    const end = Math.min(p + 1, html.length);
    if (wanted) out.push({ attrs, end });
    i = p + 1;
    if (raw) {
      // Jump past the content to the end tag; with none, the rest of the page is its text.
      const close = html.slice(end).search(new RegExp(`</${raw}(?=[\\s/>])`, 'i'));
      i = close < 0 ? html.length : end + close;
    }
  }
  return out;
}

/** Read <meta>, <title> and <link rel=canonical> from pasted HTML. */
export function readHead(html: string): { meta: Map<string, string>; title: string; canonical: string } {
  const meta = new Map<string, string>();
  for (const { attrs } of startTags(html, 'meta')) {
    const key = (attrs.get('property') ?? attrs.get('name'))?.toLowerCase();
    const content = attrs.get('content');
    if (key && content !== undefined && !meta.has(key)) meta.set(key, content.trim());
  }
  const titleTag = startTags(html, 'title')[0];
  const titleEnd = titleTag ? html.slice(titleTag.end).search(/<\/title\s*>/i) : -1;
  const title = titleTag && titleEnd >= 0 ? decodeEntities(html.slice(titleTag.end, titleTag.end + titleEnd)).trim().replace(/\s+/g, ' ') : '';
  const link = startTags(html, 'link').find(({ attrs }) => (attrs.get('rel') ?? '').toLowerCase().split(/\s+/).includes('canonical'));
  return { meta, title, canonical: link?.attrs.get('href') ?? '' };
}

const cut = (s: string, n: number) => ([...s].length > n ? `${[...s].slice(0, n - 1).join('')}…` : s);

export const sharePreview: Engine = {
  id: 'share-preview',
  params: {
    html: { type: 'text', description: 'The page\'s HTML, or just its <head> with the meta tags.', required: true },
  },
  run({ html }) {
    // An address or plain text has no tags to read; say so rather than list every tag as missing.
    if (String(html).trim() && !String(html).includes('<')) {
      throw new ToolError(`${/^\s*(https?:\/\/|www\.)\S*\s*$/i.test(html) ? 'This is an address, not HTML' : 'There is no HTML here'}. Paste the page's HTML (View source, then copy the <head>); this tool cannot fetch pages.`);
    }
    const { meta, title, canonical } = readHead(html);
    const get = (...keys: string[]) => keys.map((k) => meta.get(k)).find((v) => v) ?? '';
    const card = {
      title: get('og:title', 'twitter:title') || title,
      description: get('og:description', 'twitter:description', 'description'),
      image: get('og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image', 'twitter:image:src'),
      imageAlt: get('og:image:alt', 'twitter:image:alt'),
      url: get('og:url') || canonical,
      siteName: get('og:site_name'),
      twitterCard: get('twitter:card') || (get('og:image') ? 'summary' : ''),
    };
    const warnings: string[] = [];
    if (!get('og:title')) warnings.push(card.title ? 'no og:title; platforms fall back to <title>' : 'no og:title and no <title>: the card has no heading');
    if (!get('og:description')) warnings.push(card.description ? 'no og:description; some platforms fall back to the description meta tag' : 'no description at all');
    if (!card.image) warnings.push('no og:image: links show without a picture');
    else if (!/^https?:\/\//i.test(card.image)) warnings.push(`the image "${card.image}" is not a full URL; crawlers need https://...`);
    else if (card.image.startsWith('http:')) warnings.push('the image uses http; some platforms only load https images');
    if (card.image && !card.imageAlt) warnings.push('no og:image:alt text for the image');
    if (!card.url) warnings.push('no og:url or canonical link');
    if (!meta.get('twitter:card')) warnings.push(`no twitter:card; X shows a ${card.twitterCard === 'summary' ? 'small summary card' : 'plain link'}`);
    const w = meta.get('og:image:width'), h = meta.get('og:image:height');
    if (w && h && Number(w) > 0 && Number(h) > 0 && Math.abs(Number(w) / Number(h) - 1.91) > 0.1 && card.twitterCard === 'summary_large_image') warnings.push(`the image is ${w} x ${h}; large cards are cropped to 1.91:1 (1200 x 630)`);
    const host = (() => { try { return new URL(card.url).host; } catch { return ''; } })();
    const box = [
      `┌ ${card.image ? `[image: ${cut(card.image, 60)}]` : '[no image]'}`,
      `│ ${(host || card.siteName || 'unknown site').toUpperCase()}`,
      `│ ${cut(card.title || '(no title)', 70)}`,
      `│ ${cut(card.description || '(no description)', 110)}`,
      '└',
    ];
    const lines = [...box, '', ...Object.entries(card).map(([k, v]) => `${k}: ${v || '-'}`)];
    if (warnings.length) lines.push('', 'Warnings:', ...warnings.map((x) => `- ${x}`));
    return { text: lines.join('\n'), data: { ...card, warnings } };
  },
};

// ------------------------------------------------------------------ JSON-LD

const KEY_VALUE = (text: string) => {
  const out = new Map<string, string>();
  for (const line of list(text)) {
    const at = line.indexOf(':');
    if (at <= 0) throw new ToolError(`Expected "field: value", found "${line}"`);
    out.set(line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim());
  }
  return out;
};

const SCHEMA_FIELDS: Record<string, string[]> = {
  article: ['headline', 'author', 'datepublished', 'datemodified', 'image', 'publisher', 'url', 'description'],
  product: ['name', 'description', 'image', 'brand', 'sku', 'gtin', 'price', 'currency', 'availability', 'url', 'rating', 'reviewcount'],
  organization: ['name', 'url', 'logo', 'email', 'telephone', 'sameas', 'description'],
  'local-business': ['name', 'url', 'telephone', 'street', 'city', 'region', 'postcode', 'country', 'opening', 'image', 'pricerange'],
};

export const schemaMarkup: Engine = {
  id: 'schema-markup',
  params: {
    type: { type: 'enum', values: ['faq', 'breadcrumb', 'article', 'product', 'organization', 'local-business'], default: 'faq', description: 'The schema.org type to describe.' },
    input: {
      type: 'text', required: true,
      description: 'faq: "Q: question" and "A: answer" lines. breadcrumb: "Name | URL" lines, top level first. Others: "field: value" lines. article: headline, author, datePublished, dateModified, image, publisher, url, description. product: name, description, image, brand, sku, gtin, price, currency, availability, url, rating, reviewCount. organization: name, url, logo, email, telephone, sameAs, description. local-business: name, url, telephone, street, city, region, postcode, country, opening, image, priceRange. Several image or sameAs links are separated by ", ".',
    },
  },
  run({ type, input }) {
    let doc: Record<string, unknown>;
    if (type === 'faq') {
      const items: { q: string; a: string[] }[] = [];
      for (const line of String(input).split(/\r?\n/)) {
        const q = /^\s*Q\s*[:.]\s*(.*)$/i.exec(line);
        const a = /^\s*A\s*[:.]\s*(.*)$/i.exec(line);
        if (q) items.push({ q: q[1]!.trim(), a: [] });
        else if (a) { if (!items.length) throw new ToolError('An answer comes before any question; start with "Q: ..."'); items.at(-1)!.a.push(a[1]!.trim()); }
        else if (line.trim() && items.length && items.at(-1)!.a.length) items.at(-1)!.a.push(line.trim());
        else if (line.trim()) throw new ToolError(`Each line must start with "Q:" or "A:", or continue an answer: "${line.trim()}"`);
      }
      const empty = items.find((item) => !item.a.length || !item.q);
      if (!items.length) throw new ToolError('Give at least one "Q: ..." line followed by "A: ..."');
      if (empty) throw new ToolError(`The question "${empty.q}" has no answer`);
      doc = { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: items.map((item) => ({ '@type': 'Question', name: item.q, acceptedAnswer: { '@type': 'Answer', text: item.a.join(' ') } })) };
    } else if (type === 'breadcrumb') {
      const crumbs = list(input).map((line, i) => {
        const [name, url, ...rest] = line.split('|').map((part) => part.trim());
        if (!name || rest.length) throw new ToolError(`Line ${i + 1}: write "Name | https://..."`);
        return { '@type': 'ListItem', position: i + 1, name, ...(url ? { item: absoluteUrl(url, `Line ${i + 1}:`).href } : {}) };
      });
      if (!crumbs.length) throw new ToolError('Give at least one "Name | URL" line');
      doc = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs };
    } else {
      const fields = KEY_VALUE(input);
      const allowed = SCHEMA_FIELDS[type]!;
      for (const key of fields.keys()) if (!allowed.includes(key)) throw new ToolError(`"${key}" is not a field for ${type}; use: ${allowed.join(', ')}`);
      // Google's rich results refuse relative links and dates it cannot read, so those are checked here.
      for (const key of ['url', 'logo']) if (fields.get(key)) absoluteUrl(fields.get(key)!, key);
      for (const key of ['datepublished', 'datemodified']) {
        const value = fields.get(key);
        if (!value) continue;
        const bad = () => new ToolError(`${key} "${value}" is not an ISO 8601 date such as 2024-05-01 or 2024-05-01T09:30:00+01:00`);
        if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.test(value)) throw bad();
        try { parseDateTime(value, key); } catch { throw bad(); }
      }
      const f = (key: string) => fields.get(key) || undefined;
      const need = (key: string) => f(key) ?? (() => { throw new ToolError(`${type} needs "${key}: ..."`); })();
      const many = (key: string) => f(key)?.split(/\s*,\s*/).filter(Boolean);
      // Several links are split at a comma only before the next http(s)://; a comma inside a
      // URL (an image CDN's w_800,h_800) stays part of it.
      const urls = (key: string) => f(key)?.split(/\s*,\s+(?=https?:\/\/)/i).filter(Boolean).map((url) => { absoluteUrl(url, key); return url; });
      if (type === 'article') {
        doc = {
          '@context': 'https://schema.org', '@type': 'Article', headline: need('headline'), description: f('description'),
          image: urls('image'), author: f('author') ? { '@type': 'Person', name: f('author') } : undefined,
          publisher: f('publisher') ? { '@type': 'Organization', name: f('publisher') } : undefined,
          datePublished: f('datepublished'), dateModified: f('datemodified'), url: f('url'),
        };
      } else if (type === 'product') {
        const price = f('price');
        if (price !== undefined && !/^\d+(\.\d+)?$/.test(price)) throw new ToolError(`price "${price}" must be a plain number such as 1299.00 (no currency sign or thousands separators)`);
        if (price !== undefined && !f('currency')) throw new ToolError('a price needs "currency: GBP" (an ISO 4217 code)');
        const availability = f('availability');
        const stock = availability ? ({ 'in stock': 'InStock', instock: 'InStock', 'out of stock': 'OutOfStock', outofstock: 'OutOfStock', preorder: 'PreOrder', discontinued: 'Discontinued' } as Record<string, string>)[availability.toLowerCase()] : undefined;
        if (availability && !stock) throw new ToolError('availability must be in stock, out of stock, preorder or discontinued');
        const rating = f('rating');
        doc = {
          '@context': 'https://schema.org', '@type': 'Product', name: need('name'), description: f('description'), image: urls('image'),
          brand: f('brand') ? { '@type': 'Brand', name: f('brand') } : undefined, sku: f('sku'), gtin: f('gtin'),
          offers: price !== undefined ? { '@type': 'Offer', price, priceCurrency: f('currency')!.toUpperCase(), availability: stock ? `https://schema.org/${stock}` : undefined, url: f('url') } : undefined,
          aggregateRating: rating ? { '@type': 'AggregateRating', ratingValue: rating, reviewCount: need('reviewcount') } : undefined,
        };
      } else if (type === 'organization') {
        doc = {
          '@context': 'https://schema.org', '@type': 'Organization', name: need('name'), url: f('url'), logo: f('logo'),
          description: f('description'), email: f('email'), telephone: f('telephone'), sameAs: urls('sameas'),
        };
      } else {
        doc = {
          '@context': 'https://schema.org', '@type': 'LocalBusiness', name: need('name'), url: f('url'), image: urls('image'), telephone: f('telephone'),
          priceRange: f('pricerange'),
          address: f('street') || f('city') ? { '@type': 'PostalAddress', streetAddress: f('street'), addressLocality: f('city'), addressRegion: f('region'), postalCode: f('postcode'), addressCountry: f('country') } : undefined,
          openingHours: many('opening'),
        };
      }
    }
    const json = JSON.stringify(doc, null, 2);
    // "</" inside a string would end the script element early.
    return { text: `<script type="application/ld+json">\n${json.replace(/<\//g, '<\\/')}\n</script>`, data: JSON.parse(json) };
  },
};

// ------------------------------------------------------------------ site.webmanifest

const ICON_TYPES: Record<string, string> = { png: 'image/png', svg: 'image/svg+xml', webp: 'image/webp', ico: 'image/x-icon', jpg: 'image/jpeg', jpeg: 'image/jpeg' };


export const webManifest: Engine = {
  id: 'web-manifest',
  params: {
    name: { type: 'string', description: 'Full app name.', required: true },
    shortName: { type: 'string', description: 'Name under the home-screen icon (12 characters or fewer is safest).', default: '' },
    description: { type: 'string', description: 'What the app does.', default: '' },
    startUrl: { type: 'string', description: 'Page the app opens on.', default: '/' },
    scope: { type: 'string', description: 'Paths that belong to the app; empty means the folder of start_url.', default: '' },
    display: { type: 'enum', values: ['standalone', 'fullscreen', 'minimal-ui', 'browser'], default: 'standalone', description: 'How much browser UI to show.', asWritten: true },
    orientation: { type: 'enum', values: ['', 'any', 'portrait', 'landscape'], default: '', description: 'Lock the orientation; empty leaves it free.' },
    themeColor: { type: 'string', description: 'Colour of the title bar, such as #0f172a.', default: '#ffffff' },
    backgroundColor: { type: 'string', description: 'Splash-screen background colour.', default: '#ffffff' },
    icons: { type: 'text', description: 'One icon per line: path and size, optionally "maskable", such as /icon-512.png 512x512 maskable.', default: '/icon-192.png 192x192\n/icon-512.png 512x512' },
    lang: { type: 'string', description: 'Language tag such as en-GB; empty leaves it out.', default: '' },
  },
  run({ name, shortName, description, startUrl, scope, display, orientation, themeColor, backgroundColor, icons, lang }) {
    if (!String(name).trim()) throw new ToolError('name is empty');
    // Any colour CSS reads (hex, a colour name, rgb(), hsl() and the rest); unknown words are refused.
    const colour = (value: string, key: string) => (value.trim() ? readCssColor(value, key).css : undefined);
    const theme = colour(themeColor, 'themeColor');
    const background = colour(backgroundColor, 'backgroundColor');
    const iconList = list(icons).map((line, i) => {
      const [src, sizes, ...flags] = line.split(/\s+/);
      if (!src || !sizes || !/^(\d+x\d+|any)( \d+x\d+)*$/.test(sizes)) throw new ToolError(`Icon line ${i + 1}: write "path WIDTHxHEIGHT", such as /icon-192.png 192x192`);
      const ext = /\.([a-z]+)(\?.*)?$/i.exec(src)?.[1]?.toLowerCase();
      const purpose = flags.filter((flag) => ['maskable', 'any', 'monochrome'].includes(flag.toLowerCase())).map((p) => p.toLowerCase());
      if (purpose.length !== flags.length) throw new ToolError(`Icon line ${i + 1}: only "maskable", "any" or "monochrome" may follow the size`);
      return { src, sizes, ...(ext && ICON_TYPES[ext] ? { type: ICON_TYPES[ext] } : {}), ...(purpose.length ? { purpose: purpose.join(' ') } : {}) };
    });
    for (const [key, value] of [['name', name], ['shortName', shortName], ['description', description], ['startUrl', startUrl], ['scope', scope], ['lang', lang]] as const) {
      if (/[\r\n]/.test(String(value))) throw new ToolError(`${key} must be one line`);
    }
    const start = startUrl.trim() || '/';
    const resolve = (value: string, key: string) => {
      let url: URL;
      try { url = new URL(value, 'https://app.invalid/'); } catch { throw new ToolError(`${key} "${value}" is not a path or URL`); }
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ToolError(`${key} "${value}" must be a path such as / or an http(s) URL`);
      return url;
    };
    const startParsed = resolve(start, 'startUrl');
    const scopeParsed = scope.trim() ? resolve(scope.trim(), 'scope') : undefined;
    if (lang.trim() && !/^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(lang.trim())) throw new ToolError(`lang "${lang.trim()}" is not a language tag such as en or en-GB`);
    const manifest = {
      name: name.trim(), short_name: shortName.trim() || undefined, description: description.trim() || undefined,
      start_url: start, scope: scope.trim() || undefined, display, orientation: orientation || undefined,
      theme_color: theme, background_color: background,
      lang: lang.trim() || undefined, icons: iconList,
    };
    const warnings: string[] = [];
    const sizes = iconList.flatMap((icon) => icon.sizes.split(' '));
    if (!sizes.includes('192x192') || !sizes.includes('512x512')) warnings.push('installable apps need a 192x192 and a 512x512 icon');
    if (!shortName.trim() && [...name.trim()].length > 12) warnings.push('the name is long and there is no short_name; home screens may cut it off');
    if (shortName && [...shortName.trim()].length > 12) warnings.push('short_name is over 12 characters and may be cut off');
    if (scopeParsed && (startParsed.origin !== scopeParsed.origin || !startParsed.pathname.startsWith(scopeParsed.pathname))) {
      warnings.push(`start_url ${start} is outside the scope ${scope.trim()}; browsers then ignore the scope`);
    }
    const text = JSON.stringify(manifest, null, 2);
    return { text, data: { warnings, link: '<link rel="manifest" href="/site.webmanifest">' }, ...warningNote(warnings) };
  },
};

// ------------------------------------------------------------------ security.txt

export const securityTxt: Engine = {
  id: 'security-txt',
  params: {
    contact: { type: 'text', description: 'Ways to report a vulnerability, one per line: an email address, a full https:// URL or a tel: number. The first is preferred.', required: true },
    expires: { type: 'string', description: 'When the file stops being valid, as a date (YYYY-MM-DD) or date-time; RFC 9116 asks for less than a year ahead.', required: true },
    encryption: { type: 'string', description: 'Full URL of your PGP key.', default: '' },
    policy: { type: 'string', description: 'Full URL of your disclosure policy.', default: '' },
    acknowledgments: { type: 'string', description: 'Full URL of your hall of fame page.', default: '' },
    preferredLanguages: { type: 'string', description: 'Languages for reports, comma-separated, such as en, de.', default: '' },
    canonical: { type: 'string', description: 'Full URL where this file lives, such as https://example.com/.well-known/security.txt.', default: '' },
    hiring: { type: 'string', description: 'Full URL of security job openings.', default: '' },
    today: { type: 'string', description: 'The date to measure the expiry against (YYYY-MM-DD); empty uses today.', default: '', agentOnly: true },
  },
  run({ contact, expires, encryption, policy, acknowledgments, preferredLanguages, canonical, hiring, today }) {
    const contacts = list(contact).map((value) => {
      if (!/^mailto:/i.test(value) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return `mailto:${value}`;
      if (/^(mailto|tel):\S+$/i.test(value)) return value;
      const url = absoluteUrl(value, 'Contact');
      if (url.protocol !== 'https:') throw new ToolError(`Contact "${value}" must use https (RFC 9116)`);
      return url.href;
    });
    if (!contacts.length) throw new ToolError('Give at least one contact');
    // Every value becomes one line of the file: a line break in one would add fields of its own.
    const oneLine = { expires, encryption, policy, acknowledgments, preferredLanguages, canonical, hiring, today };
    for (const [key, value] of Object.entries(oneLine)) {
      if (/[\r\n]/.test(String(value))) throw new ToolError(`${key} must be one line; a line break would add a field to the file`);
    }
    const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2})?)(Z|[+-]\d{2}:\d{2})?)?$/.exec(String(expires).trim());
    if (!m) throw new ToolError('expires must be a date such as 2026-12-31 or 2026-12-31T23:59:00Z');
    try { parseDateTime(`${m[1]}${m[2] ? `T${m[2]}` : ''}`, 'expires'); } catch { throw new ToolError(`expires "${String(expires).trim()}" is not a real date and time`); }
    const stamp = `${m[1]}T${m[2] ? (m[2].length === 5 ? `${m[2]}:00` : m[2]) : '23:59:59'}${m[3] ?? 'Z'}`.replace(/\+00:00$/, 'Z');
    const expiry = new Date(stamp);
    const base = today.trim() ? new Date(utcMs(parseDate(today.trim(), 'today'))) : new Date();
    const warnings: string[] = [];
    const days = (expiry.getTime() - base.getTime()) / 86400000;
    if (days < 0) warnings.push('the expiry date has passed; researchers will treat the file as stale');
    else if (days > 366) warnings.push('the expiry is more than a year away; RFC 9116 recommends less than a year');
    const https = (value: string, what: string) => {
      if (!value.trim()) return undefined;
      const url = absoluteUrl(value.trim(), what);
      if (url.protocol !== 'https:') throw new ToolError(`${what} must use https`);
      return url.href;
    };
    const lines = contacts.map((c) => `Contact: ${c}`);
    lines.push(`Expires: ${stamp}`);
    const optional: [string, string | undefined][] = [
      ['Encryption', https(encryption, 'encryption')], ['Acknowledgments', https(acknowledgments, 'acknowledgments')],
      ['Preferred-Languages', preferredLanguages.trim() ? String(preferredLanguages).split(',').map((l) => l.trim()).filter(Boolean).map((tag) => {
        if (!/^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(tag)) throw new ToolError(`"${tag}" in preferredLanguages is not a language tag such as en or de-AT`);
        return tag;
      }).join(', ') : undefined],
      ['Canonical', https(canonical, 'canonical')], ['Policy', https(policy, 'policy')], ['Hiring', https(hiring, 'hiring')],
    ];
    for (const [key, value] of optional) if (value) lines.push(`${key}: ${value}`);
    return { text: `${lines.join('\n')}\n`, data: { warnings, path: '/.well-known/security.txt' }, ...warningNote(warnings) };
  },
};

// ------------------------------------------------------------------ redirects

const regexEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A path's bytes once %XX escapes are decoded, as Apache and nginx decode the request path before matching. %2F stays as typed. */
function decodedBytes(path: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < path.length; i++) {
    const m = /^%([0-9a-f]{2})/i.exec(path.slice(i, i + 3));
    if (m && m[1]!.toUpperCase() !== '2F') { bytes.push(parseInt(m[1]!, 16)); i += 2; continue; }
    const c = String.fromCodePoint(path.codePointAt(i)!);
    if (c.length === 2) i++;
    bytes.push(...new TextEncoder().encode(c));
  }
  return bytes;
}

/** The decoded path as text, or undefined when its bytes are not UTF-8. */
function decodedPath(path: string): string | undefined {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(decodedBytes(path))); } catch { return undefined; }
}

/**
 * The anchored RedirectMatch pattern for a path. mod_alias matches against the decoded path, so
 * "/Old%20Page.html" must be written as its bytes: printable ASCII as itself (escaped for the
 * regex), and spaces, controls and non-ASCII bytes as \xHH, which also keeps the argument one word.
 */
const apachePattern = (path: string) => `^${decodedBytes(path).map((b) => (b > 0x20 && b < 0x7f ? regexEscape(String.fromCharCode(b)) : `\\x${b.toString(16).toUpperCase().padStart(2, '0')}`)).join('')}$`;

export const redirects: Engine = {
  id: 'redirects',
  params: {
    input: { type: 'text', description: 'One redirect per line: the old path, then the new path or URL, separated by spaces, a comma or ->.', required: true },
    server: { type: 'enum', values: ['apache', 'nginx', 'netlify', 'vercel', 'cloudflare'], default: 'apache', description: 'apache: .htaccess. nginx: server-block lines. netlify and cloudflare: a _redirects file. vercel: vercel.json.' },
    status: { type: 'enum', values: ['301', '302', '307', '308'], default: '301', description: '301 or 308 for a permanent move, 302 or 307 for a temporary one.', valueLabels: { 301: '301 (permanent)', 302: '302 (temporary)', 307: '307 (temporary, same method)', 308: '308 (permanent, same method)' } },
  },
  run({ input, server, status }) {
    const notes: string[] = [];
    let lines = list(input).filter((line) => !line.startsWith('#'));
    // A spreadsheet export often starts with a header row such as "Old URL,New URL".
    if (lines.length && !lines[0]!.split(/\s*->\s*|\s*,\s*|\s+/).some((part) => /^(\/|https?:\/\/)/i.test(part))) {
      notes.push(`Skipped the first line "${lines[0]}", which looks like a header row`);
      lines = lines.slice(1);
    }
    const pairs = lines.map((line, i) => {
      const parts = line.split(/\s*->\s*|\s*,\s*|\s+/).filter(Boolean);
      if (parts.length !== 2) throw new ToolError(`Line ${i + 1}: expected an old path and a new one, found "${line}"`);
      let [from, to] = parts as [string, string];
      if (/^https?:\/\//i.test(from)) {
        const url = absoluteUrl(from, `Line ${i + 1}:`);
        from = url.pathname + url.search;
      }
      if (!from.startsWith('/')) throw new ToolError(`Line ${i + 1}: the old path "${from}" must start with /`);
      if (from.includes('?')) throw new ToolError(`Line ${i + 1}: "${from}" has a query string; redirects here match the path only`);
      if (!to.startsWith('/') && !/^https?:\/\//i.test(to)) throw new ToolError(`Line ${i + 1}: the new location "${to}" must start with / or http(s)://`);
      if (/\s/.test(to)) throw new ToolError(`Line ${i + 1}: the new location contains a space; percent-encode it`);
      return { from, to };
    });
    if (!pairs.length) throw new ToolError('Give at least one "old new" line');
    const seen = new Map<string, string>();
    for (const { from, to } of pairs) {
      if (seen.has(from) && seen.get(from) !== to) throw new ToolError(`${from} is redirected twice, to different places`);
      seen.set(from, to);
    }
    // Follow each rule through the others, comparing decoded paths (/a%20b and "/a b" are one
    // page). A path that comes back to itself loops forever, so it is refused; a longer chain works
    // but costs a round trip per hop, so it is reported.
    const key = (path: string) => decodedPath(path) ?? path;
    const rule = new Map(pairs.map(({ from, to }) => [key(from), to]));
    const chains: string[] = [];
    for (const { from } of pairs) {
      const hops = [key(from)];
      for (let to = rule.get(hops[0]!)!; ;) {
        const at = to.startsWith('/') ? key(to) : undefined;
        if (at !== undefined && hops.includes(at)) {
          if (at !== hops[0]) break; // a loop further on, reported from its own start
          throw new ToolError(hops.length === 1
            ? `${from} redirects to itself, which loops forever`
            : `${[...hops, at].join(' → ')} is a redirect loop; browsers stop with "too many redirects"`);
        }
        hops.push(at ?? to);
        if (at === undefined || !rule.has(at)) break;
        to = rule.get(at)!;
      }
      if (hops.length > 2) {
        chains.push(from);
        notes.push(`${hops.join(' → ')} is a chain; point ${from} straight at ${hops.at(-1)}`);
      }
    }
    let text: string;
    if (server === 'apache') {
      // RedirectMatch with anchors: plain Redirect would also catch /old-page/anything.
      text = pairs.map(({ from, to }) => `RedirectMatch ${status} ${apachePattern(from)} ${to.replace(/\$/g, '\\$')}`).join('\n');
    } else if (server === 'nginx') {
      // The new location is written unquoted after return: ; { } would end the directive or the
      // block and start new ones, and $ expands a variable. Quotes and backslashes would break the
      // quoting of the old path.
      for (const { from, to } of pairs) {
        for (const [value, chars] of [[to, /[;{}$"'\\]/], [from, /[$"'\\]/]] as const) {
          const bad = chars.exec(value)?.[0];
          if (bad) throw new ToolError(`"${value}" contains ${bad}, which nginx would read as configuration; percent-encode it as %${bad.charCodeAt(0).toString(16).toUpperCase()}`);
        }
      }
      // location = compares the decoded path, so /Old%20Page.html is written as "/Old Page.html".
      const located = pairs.map(({ from, to }) => {
        const path = decodedPath(from);
        if (path === undefined) throw new ToolError(`"${from}" does not decode to UTF-8 text, so it cannot be written as an nginx location`);
        if (/[\x00-\x1f\x7f$"'\\]/.test(path)) throw new ToolError(`"${from}" decodes to a path with a control character, quote, backslash or $, which this tool cannot write as an nginx location`);
        return { from: path, to };
      });
      text = located.map(({ from, to }) => `location = ${/[\s;{}#]/.test(from) ? `"${from}"` : from} {\n    return ${status} ${to};\n}`).join('\n');
    } else if (server === 'vercel') {
      text = JSON.stringify({ redirects: pairs.map(({ from, to }) => ({ source: from.replace(/[:()*+?{}]/g, '\\$&'), destination: to, statusCode: Number(status) })) }, null, 2);
    } else text = pairs.map(({ from, to }) => `${from} ${to} ${status}`).join('\n');
    return { text, data: { redirects: pairs.length, chains }, ...(notes.length ? { note: `${notes.join('. ')}.` } : {}) };
  },
};
