// Saves the live site's record of its pages (https://gruntkit.com/pages.json: every page in the sitemap with a
// fingerprint of what it says and the day that last changed) to .cache/live-pages.json, for the next build to compare
// with. Run it before building what you are about to deploy:
//
//   npm run pages:snapshot && npm run build:web && npx wrangler deploy     (npm run deploy does the three)
//
// The build then dates only the pages that changed (scripts/page-dates.ts), and `npm run indexnow` can tell search
// engines which those were. A live site that has no such record yet (one deployed before this existed) is saved as
// an empty record: every page is then new to it, and the build dates them all today.
import { mkdirSync, writeFileSync } from 'node:fs';
import { readPagesFile, PAGES_FILE, SITE, SNAPSHOT, type PagesFile } from './page-dates.ts';

const url = `${SITE}/${PAGES_FILE}`;
let response: Response;
try {
  response = await fetch(url, { headers: { Accept: 'application/json' } });
} catch (error) {
  console.error(`pages:snapshot: ${url} could not be reached (${error instanceof Error ? error.message : String(error)}). Nothing was saved.`);
  process.exit(1);
}

let record: PagesFile | undefined;
if (response.status === 404) {
  record = { version: 1, pages: {} };
  console.log(`pages:snapshot: the live site has no ${PAGES_FILE} yet, so every page will count as new.`);
} else if (response.ok) {
  record = readPagesFile(await response.text());
  if (!record) {
    console.error(`pages:snapshot: ${url} answered, but not with a record of the site's pages. Nothing was saved.`);
    process.exit(1);
  }
  const dated = Object.values(record.pages).filter((page) => page.lastmod).length;
  console.log(`pages:snapshot: the live site lists ${Object.keys(record.pages).length} pages, ${dated} with a date.`);
} else {
  console.error(`pages:snapshot: ${url} answered ${response.status}. Nothing was saved.`);
  process.exit(1);
}
mkdirSync(new URL('.', SNAPSHOT), { recursive: true });
writeFileSync(SNAPSHOT, `${JSON.stringify(record)}\n`);
console.log(`pages:snapshot: saved to ${SNAPSHOT.pathname}`);
