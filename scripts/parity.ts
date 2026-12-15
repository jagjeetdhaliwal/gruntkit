// Compares pages as built ahead of time with the same pages once the browser has drawn them, over a wide spread of
// the site, and lists every way the two differ: headings, links (text and address), text, the <title>, description
// and canonical address, the number of <h1>, and errors in the console. Each page is drawn twice: opened at its own
// address, where the browser takes the built page over, and reached from another page by a link, where it draws the
// page from the catalogue. test/browser/parity.ts does the comparing; test/browser/parity.spec.ts runs it over a
// small sample with the browser tests.
//
//   npm run build:web
//   node scripts/parity.ts [--small] [--only /path,/path] [--port 4396] [--json gaps.json] [--quiet]
//
// It serves web/dist itself (`vite preview`), opens the pages one at a time in Chromium, each with empty storage,
// and exits 1 when it finds a difference that is not on the short list of known ones (KNOWN_GAPS in
// test/browser/parity.ts, each with its reason), which it prints apart.
import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { preview } from 'vite';
import { compare, compareLinked, gapsOf, isKnown, pathsOf, samplePages, KNOWN_GAPS, LIVE, type Gap } from '../test/browser/parity.ts';

const argv = process.argv.slice(2);
const option = (name: string) => { const at = argv.indexOf(name); return at < 0 ? undefined : argv[at + 1]; };
const port = Number(option('--port') ?? 4396);
const quiet = argv.includes('--quiet');

const sample = samplePages(argv.includes('--small') ? 'small' : 'wide');
const paths = option('--only')?.split(',') ?? pathsOf(sample);

const server = await preview({ root: 'web', logLevel: 'error', preview: { port, strictPort: true } });
const browser = await chromium.launch({ args: ['--mute-audio', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const gaps: Gap[] = [];
const known: Gap[] = [];
const failed: string[] = [];
try {
  for (const [index, path] of paths.entries()) {
    const all: Gap[] = [];
    try {
      // Opened at its own address, then reached by a link. A context of its own each time: nothing stored, so no
      // recent tools, favourites or settings from the page before.
      for (const read of [compare, compareLinked]) {
        // No service worker (web/src/offline-sw.ts): each page is compared as the network serves it, as in the browser tests.
        const context = await browser.newContext({ baseURL: `http://localhost:${port}`, permissions: ['camera', 'microphone'], serviceWorkers: 'block' });
        try {
          all.push(...gapsOf(await read(await context.newPage(), path)));
        } finally {
          await context.close();
        }
      }
      const found = all.filter((gap) => !isKnown(gap));
      gaps.push(...found);
      known.push(...all.filter(isKnown));
      if (!quiet) console.log(`${String(index + 1).padStart(3)}/${paths.length} ${path}: ${found.length ? `${found.length} gap${found.length === 1 ? '' : 's'}` : all.length ? 'same, but for a known gap' : 'same'}`);
      for (const gap of quiet ? [] : found) console.log(`        ${gap.kind}: ${gap.detail}`);
    } catch (error) {
      failed.push(path);
      gaps.push({ path, kind: 'could not be compared', detail: (error as Error).message.split('\n')[0]! });
      console.log(`${String(index + 1).padStart(3)}/${paths.length} ${path}: could not be compared: ${(error as Error).message.split('\n')[0]}`);
    }
  }
} finally {
  await browser.close();
  await new Promise<void>((resolve) => server.httpServer.close(() => resolve()));
}

// By kind: how many gaps and on how many pages, with one page as an example.
const kinds = new Map<string, Gap[]>();
for (const gap of gaps) kinds.set(gap.kind, [...(kinds.get(gap.kind) ?? []), gap]);
console.log(`\n${paths.length} pages compared${option('--only') ? ' (the ones named)' : `: ${sample.tools.length} tools, ${sample.apps.length} apps, ${sample.presets.length} preset pages, ${sample.otherNames.length} under another name, ${sample.hubs.length} sections, ${sample.others.length} others`}.`);
console.log('Each was opened at its own address, and reached from another page by a link.');
console.log(`Set aside in both renderings as live: ${Object.keys(LIVE).join(', ')}, and .agent-cli once a tool has run.`);
if (gaps.length === 0) console.log(`No gaps${known.length ? ' but the known ones' : ''}: every page says the same before and after its script runs, however it is reached.`);
for (const gap of known.filter((gap, at) => known.findIndex((each) => each.path === gap.path && each.kind === gap.kind) === at)) console.log(`Known, not closed: ${gap.path}: ${gap.kind} (${KNOWN_GAPS.find((each) => each.path === gap.path && each.kind === gap.kind)!.why}).`);
for (const [kind, list] of [...kinds].sort((a, b) => b[1].length - a[1].length)) {
  const pages = [...new Set(list.map((gap) => gap.path))];
  console.log(`\n${kind}: ${list.length} on ${pages.length} page${pages.length === 1 ? '' : 's'} (${pages.slice(0, 6).join(', ')}${pages.length > 6 ? ', …' : ''})`);
  console.log(`    e.g. ${list[0]!.path}: ${list[0]!.detail}`);
}
const out = option('--json');
if (out) writeFileSync(out, `${JSON.stringify({ pages: paths, sample, gaps, known }, null, 2)}\n`);
process.exit(gaps.length || failed.length ? 1 : 0);
