// Tells search engines which pages a deploy changed, through IndexNow (https://www.indexnow.org: Bing, Yandex,
// Naver, Seznam and others share what any one of them is told; Google does not take part).
//
//   npm run indexnow              lists what the build in web/dist changes against the live site's record. Sends nothing.
//   npm run indexnow -- --send    after deploying that build: checks the live site is serving it, then sends the list.
//
// Only pages that were added, changed or removed are sent: IndexNow asks for exactly that, and answers 422 or 429
// to a site that keeps sending pages that did not change. "Changed" is decided by comparing two records of every
// page's fingerprint (scripts/page-dates.ts): the live site's as it was before the deploy, which
// `npm run pages:snapshot` saved to .cache/live-pages.json, and the one the build wrote to web/dist/pages.json.
// After a send that record becomes the saved one, so a second run finds nothing left to send.
//
// The first time, the live site has no record, so every page counts as added. IndexNow says it "is not designed for
// submitting every URL on your site at once" other than after a migration or redesign, so that list is sent only
// when asked for by name, with --first.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { changedPages, indexNowBody, readPagesFile, INDEXNOW_ENDPOINT, INDEXNOW_KEY, INDEXNOW_MOST, PAGES_FILE, SITE, SNAPSHOT } from './page-dates.ts';

const argv = process.argv.slice(2);
const send = argv.includes('--send');
const first = argv.includes('--first');
const stop = (message: string): never => { console.error(`indexnow: ${message}`); process.exit(1); };

const builtFile = new URL(`../web/dist/${PAGES_FILE}`, import.meta.url);
if (!existsSync(builtFile)) stop('web/dist/pages.json is missing: build the site first (npm run build:web).');
if (!existsSync(SNAPSHOT)) stop('there is no record of the live site before this deploy (.cache/live-pages.json), so what changed cannot be known. Next time run npm run pages:snapshot before building (npm run deploy does). Nothing was sent.');
const builtText = readFileSync(builtFile, 'utf8');
const built = readPagesFile(builtText) ?? stop('web/dist/pages.json is not a record of the site\'s pages.');
const before = readPagesFile(readFileSync(SNAPSHOT, 'utf8')) ?? stop('.cache/live-pages.json is not a record of the site\'s pages: run npm run pages:snapshot again.');

const { added, changed, removed } = changedPages(before, built);
const urls = [...added, ...changed, ...removed].map((path) => `${SITE}/${path}`);
console.log(`indexnow: against the live site's record, this build adds ${added.length} pages, changes ${changed.length} and removes ${removed.length}.`);
for (const [label, list] of [['added', added], ['changed', changed], ['removed', removed]] as const) {
  if (list.length) console.log(`  ${label}: ${list.slice(0, 12).map((path) => `/${path}`).join(', ')}${list.length > 12 ? `, and ${list.length - 12} more` : ''}`);
}
if (urls.length === 0) { console.log('indexnow: nothing to send.'); process.exit(0); }
if (!send) { console.log('indexnow: nothing was sent. After deploying this build, run: npm run indexnow -- --send'); process.exit(0); }
if (Object.keys(before.pages).length === 0 && !first) {
  stop(`the live site had no record of its pages, so all ${urls.length} count as added. IndexNow is for pages that changed, not for a whole site at once (other than after a redesign). To send them all this once, run: npm run indexnow -- --send --first. Nothing was sent.`);
}

// The live site must be serving this build: its key file, so the request is believed, and this very record of
// pages, so the addresses sent are the ones that just changed there.
const live = async (path: string): Promise<string> => {
  const response = await fetch(`${SITE}/${path}`).catch((error: unknown) => stop(`${SITE}/${path} could not be reached (${error instanceof Error ? error.message : String(error)}). Nothing was sent.`));
  if (!response.ok) stop(`${SITE}/${path} answered ${response.status}: this build is not what the live site serves. Deploy it first. Nothing was sent.`);
  return response.text();
};
if ((await live(`${INDEXNOW_KEY}.txt`)).trim() !== INDEXNOW_KEY) stop('the live site\'s key file does not hold the key. Nothing was sent.');
if ((await live(PAGES_FILE)).trim() !== builtText.trim()) stop('the live site\'s pages.json is not the one in web/dist: deploy this build first (or rebuild from what is deployed). Nothing was sent.');

for (let at = 0; at < urls.length; at += INDEXNOW_MOST) {
  const batch = urls.slice(at, at + INDEXNOW_MOST);
  const response = await fetch(INDEXNOW_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(indexNowBody(batch)) })
    .catch((error: unknown) => stop(`IndexNow could not be reached (${error instanceof Error ? error.message : String(error)}). ${at} of ${urls.length} addresses were sent.`));
  // 200: received. 202: received, and the key is still being checked (usual for a site's first request).
  if (response.status !== 200 && response.status !== 202) {
    const wait = response.headers.get('Retry-After');
    stop(`IndexNow answered ${response.status}${wait ? ` (try again after ${wait} s)` : ''}: ${(await response.text()).slice(0, 300) || 'no explanation'}. ${at} of ${urls.length} addresses were sent.`);
  }
  console.log(`indexnow: sent ${batch.length} addresses (answer ${response.status}${response.status === 202 ? ': received, the key is being checked' : ''}).`);
}
// What was just sent is now what search engines were last told.
writeFileSync(SNAPSHOT, builtText);
console.log('indexnow: done. The saved record of the live site is now this build\'s.');
