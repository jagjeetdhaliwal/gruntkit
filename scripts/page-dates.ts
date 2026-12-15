// When each page last changed, and which pages a deploy changed.
//
// A sitemap's <lastmod> is only worth sending if it is true: a date that moves on every build says nothing, and
// search engines stop reading it. So a page's date moves only when what the page says changes. The build gives each
// page a fingerprint of its own content (scripts/prerender.ts) and writes them all to /pages.json, which is deployed
// with the site. Before the next build, `npm run pages:snapshot` saves the live site's copy; the build then keeps the
// date of every page whose fingerprint is unchanged and gives today's date to the rest. Nothing is kept in the
// repository, and a build with no snapshot simply writes no dates.
//
// The same two files say which pages a deploy changed, which is what IndexNow asks to be told (and all it asks: "Do
// not resubmit unchanged URLs", https://www.indexnow.org/faq, read 15 December 2026). scripts/indexnow.ts sends them.
import { createHash } from 'node:crypto';

export const SITE = 'https://gruntkit.com';
/** The file the build writes and the site serves: every page in the sitemap, its fingerprint and its date. */
export const PAGES_FILE = 'pages.json';
/** The live site's copy, saved by scripts/pages-snapshot.ts before a build. In .cache/, which git ignores. */
export const SNAPSHOT = new URL('../.cache/live-pages.json', import.meta.url);

/**
 * The key that proves to IndexNow that a request comes from this site: the site serves it at /<key>.txt
 * (web/public/). It is public by design, not a secret: anyone can read the file. 8 to 128 characters of a-z, A-Z,
 * 0-9 and "-" (https://www.indexnow.org/documentation).
 */
export const INDEXNOW_KEY = 'af030390e1d07945e23a9d076a6da48b';
export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
/** "You can submit up to 10,000 URLs per post" (the same page). */
export const INDEXNOW_MOST = 10_000;

export interface PageRecord { hash: string; lastmod?: string }
/** `pages` is keyed by path with no leading slash; the home page is "". */
export interface PagesFile { version: 1; pages: Record<string, PageRecord> }

/** A page's fingerprint: the same parts give the same fingerprint on any machine and any day. */
export const fingerprint = (parts: string[]): string => createHash('sha256').update(parts.join('\n\u0000\n')).digest('hex').slice(0, 16);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HASH = /^[0-9a-f]{16}$/;

/** The file's contents, or undefined when the text is not such a file (an error page, an older format). */
export function readPagesFile(text: string): PagesFile | undefined {
  let data: unknown;
  try { data = JSON.parse(text); } catch { return undefined; }
  if (typeof data !== 'object' || data === null || (data as PagesFile).version !== 1) return undefined;
  const pages = (data as PagesFile).pages;
  if (typeof pages !== 'object' || pages === null || Array.isArray(pages)) return undefined;
  for (const record of Object.values(pages)) {
    if (typeof record !== 'object' || record === null || !HASH.test(record.hash)) return undefined;
    if (record.lastmod !== undefined && !DAY.test(record.lastmod)) return undefined;
  }
  return { version: 1, pages };
}

/**
 * Each page with its date: a page whose fingerprint is the one the live site has keeps the live site's date (none,
 * if the live site had none for it); a new or changed page gets `today`. With no record of the live site there is
 * nothing to compare with, so no page gets a date.
 */
export function datePages(hashes: ReadonlyMap<string, string>, live: PagesFile | undefined, today: string): PagesFile {
  if (!DAY.test(today)) throw new Error(`"${today}" is not a date written YYYY-MM-DD`);
  const pages: Record<string, PageRecord> = {};
  for (const [path, hash] of [...hashes].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const was = live?.pages[path];
    const lastmod = !live ? undefined : was?.hash === hash ? was.lastmod : today;
    pages[path] = lastmod ? { hash, lastmod } : { hash };
  }
  return { version: 1, pages };
}

/** The pages a deploy adds, changes and takes away, each list in order. */
export function changedPages(before: PagesFile, after: PagesFile): { added: string[]; changed: string[]; removed: string[] } {
  const added: string[] = [];
  const changed: string[] = [];
  for (const [path, record] of Object.entries(after.pages)) {
    const was = before.pages[path];
    if (!was) added.push(path);
    else if (was.hash !== record.hash) changed.push(path);
  }
  const removed = Object.keys(before.pages).filter((path) => !(path in after.pages));
  return { added: added.sort(), changed: changed.sort(), removed: removed.sort() };
}

const XML = '<?xml version="1.0" encoding="UTF-8"?>\n';

/** A sitemap of the pages given, each with its date when it has one. */
export function sitemapXml(paths: readonly string[], pages: PagesFile['pages']): string {
  const line = (path: string) => `  <url><loc>${SITE}/${path}</loc>${pages[path]?.lastmod ? `<lastmod>${pages[path]!.lastmod}</lastmod>` : ''}</url>`;
  return `${XML}<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map(line).join('\n')}\n</urlset>\n`;
}

/** The newest date among the pages given, or undefined when none has one. */
export const newestDate = (paths: readonly string[], pages: PagesFile['pages']): string | undefined =>
  paths.map((path) => pages[path]?.lastmod).filter((date): date is string => !!date).sort().at(-1);

/** A sitemap index: each sitemap with the date of its newest page, when it has one. */
export function sitemapIndexXml(files: readonly { file: string; lastmod?: string }[]): string {
  return `${XML}<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${files.map(({ file, lastmod }) => `  <sitemap><loc>${SITE}/${file}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</sitemap>`).join('\n')}\n</sitemapindex>\n`;
}

/** The body of one IndexNow request for the addresses given (at most INDEXNOW_MOST of them). */
export function indexNowBody(urls: readonly string[]): { host: string; key: string; keyLocation: string; urlList: string[] } {
  if (urls.length === 0 || urls.length > INDEXNOW_MOST) throw new Error(`An IndexNow request takes 1 to ${INDEXNOW_MOST} addresses, not ${urls.length}`);
  const host = new URL(SITE).host;
  for (const url of urls) if (new URL(url).host !== host) throw new Error(`${url} is not an address of ${host}`);
  return { host, key: INDEXNOW_KEY, keyLocation: `${SITE}/${INDEXNOW_KEY}.txt`, urlList: [...urls] };
}
