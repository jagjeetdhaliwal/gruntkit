// When a page last changed (scripts/page-dates.ts): a date moves only when what the page says does, the list sent
// to IndexNow holds only the pages a deploy changed, and the key the site serves is the one the requests carry.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { changedPages, datePages, fingerprint, indexNowBody, newestDate, readPagesFile, sitemapIndexXml, sitemapXml, INDEXNOW_KEY, INDEXNOW_MOST, SITE, type PagesFile } from '../scripts/page-dates.ts';

const A = fingerprint(['a']);
const B = fingerprint(['b']);
const C = fingerprint(['c']);

test('a fingerprint is the same for the same parts, and differs when a part or the split between parts does', () => {
  assert.match(A, /^[0-9a-f]{16}$/);
  assert.equal(fingerprint(['Merge PDFs', 'Join files.']), fingerprint(['Merge PDFs', 'Join files.']));
  assert.notEqual(fingerprint(['Merge PDFs', 'Join files.']), fingerprint(['Merge PDFs', 'Join files']));
  assert.notEqual(fingerprint(['ab', 'c']), fingerprint(['a', 'bc']));
});

test('a page that says what it said keeps its date; a changed or new page gets today\'s; with no record, none has a date', () => {
  const live: PagesFile = { version: 1, pages: { '': { hash: A, lastmod: '2026-11-02' }, 'pdf-merge': { hash: A, lastmod: '2026-12-01' }, undated: { hash: C }, gone: { hash: B, lastmod: '2026-10-10' } } };
  const built = new Map([['pdf-merge', B], ['', A], ['undated', C], ['new-tool', C]]);
  const dated = datePages(built, live, '2026-12-15');
  assert.deepEqual(dated.pages, {
    '': { hash: A, lastmod: '2026-11-02' }, // unchanged: the live date
    'new-tool': { hash: C, lastmod: '2026-12-15' }, // new
    'pdf-merge': { hash: B, lastmod: '2026-12-15' }, // changed
    undated: { hash: C }, // unchanged, and the live site had no date for it: still unknown
  });
  // In order of path, so the same pages always give the same file.
  assert.deepEqual(Object.keys(dated.pages), ['', 'new-tool', 'pdf-merge', 'undated']);
  // The same build the next day, against a record of itself: nothing moves.
  assert.deepEqual(datePages(built, dated, '2026-12-16'), dated);
  // A live site with a record but no pages in it (deployed before records existed): every page is new.
  assert.deepEqual(Object.values(datePages(built, { version: 1, pages: {} }, '2026-12-15').pages).map((page) => page.lastmod), ['2026-12-15', '2026-12-15', '2026-12-15', '2026-12-15']);
  // No record at all: nothing to compare with, so no date is claimed.
  assert.deepEqual(Object.values(datePages(built, undefined, '2026-12-15').pages).map((page) => page.lastmod), [undefined, undefined, undefined, undefined]);
  assert.throws(() => datePages(built, live, '15/12/2026'), /YYYY-MM-DD/);
});

test('what a deploy changed: pages added, pages whose fingerprint moved, pages taken away, and nothing else', () => {
  const before: PagesFile = { version: 1, pages: { '': { hash: A }, same: { hash: A, lastmod: '2026-01-01' }, edited: { hash: A }, dropped: { hash: B } } };
  const after: PagesFile = { version: 1, pages: { '': { hash: A }, same: { hash: A, lastmod: '2026-06-06' }, edited: { hash: B }, fresh: { hash: C } } };
  assert.deepEqual(changedPages(before, after), { added: ['fresh'], changed: ['edited'], removed: ['dropped'] });
  assert.deepEqual(changedPages(after, after), { added: [], changed: [], removed: [] });
});

test('a record that is not one is refused: other JSON, an error page, a bad fingerprint or date', () => {
  const good = { version: 1, pages: { '': { hash: A, lastmod: '2026-12-15' }, x: { hash: B } } };
  assert.deepEqual(readPagesFile(JSON.stringify(good)), good);
  assert.deepEqual(readPagesFile('{"version":1,"pages":{}}'), { version: 1, pages: {} });
  for (const bad of ['<!doctype html><title>Not found</title>', '[]', 'null', '{"version":2,"pages":{}}', '{"version":1}', '{"version":1,"pages":[]}',
    '{"version":1,"pages":{"x":{"hash":"short"}}}', '{"version":1,"pages":{"x":{"hash":"0123456789abcdef","lastmod":"today"}}}', '{"version":1,"pages":{"x":null}}']) {
    assert.equal(readPagesFile(bad), undefined, bad);
  }
});

test('a sitemap gives a page its date when it has one, and a sitemap index the newest date of each sitemap', () => {
  const pages = { '': { hash: A, lastmod: '2026-11-02' }, 'pdf-merge': { hash: B, lastmod: '2026-12-15' }, undated: { hash: C } };
  assert.equal(sitemapXml(['', 'pdf-merge', 'undated'], pages),
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + `  <url><loc>${SITE}/</loc><lastmod>2026-11-02</lastmod></url>\n  <url><loc>${SITE}/pdf-merge</loc><lastmod>2026-12-15</lastmod></url>\n  <url><loc>${SITE}/undated</loc></url>\n</urlset>\n`);
  assert.equal(newestDate(['', 'pdf-merge', 'undated'], pages), '2026-12-15');
  assert.equal(newestDate(['undated'], pages), undefined);
  assert.equal(sitemapIndexXml([{ file: 'sitemap-tools.xml', lastmod: '2026-12-15' }, { file: 'sitemap-apps.xml' }]),
    '<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + `  <sitemap><loc>${SITE}/sitemap-tools.xml</loc><lastmod>2026-12-15</lastmod></sitemap>\n  <sitemap><loc>${SITE}/sitemap-apps.xml</loc></sitemap>\n</sitemapindex>\n`);
});

test('the IndexNow key is one the protocol allows, the site serves it under its own name, and a request names it', () => {
  // 8 to 128 characters of a-z, A-Z, 0-9 and "-" (https://www.indexnow.org/documentation).
  assert.match(INDEXNOW_KEY, /^[A-Za-z0-9-]{8,128}$/);
  // "{your-key}.txt listing the key in the file at the root directory of your website": the key and nothing else.
  assert.equal(readFileSync(new URL(`../web/public/${INDEXNOW_KEY}.txt`, import.meta.url), 'utf8'), INDEXNOW_KEY);
  const body = indexNowBody([`${SITE}/`, `${SITE}/pdf-merge`]);
  assert.deepEqual(body, { host: 'gruntkit.com', key: INDEXNOW_KEY, keyLocation: `${SITE}/${INDEXNOW_KEY}.txt`, urlList: [`${SITE}/`, `${SITE}/pdf-merge`] });
  assert.throws(() => indexNowBody([]), /1 to 10000/);
  assert.throws(() => indexNowBody(Array.from({ length: INDEXNOW_MOST + 1 }, (_, i) => `${SITE}/${i}`)), /1 to 10000/);
  assert.throws(() => indexNowBody(['https://example.com/pdf-merge']), /not an address of gruntkit\.com/);
});
