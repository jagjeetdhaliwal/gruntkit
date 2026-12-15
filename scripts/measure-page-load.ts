// What a first visit to a page downloads as script before the page can be used, measured on the built site.
//
//   sh scripts/build-web-swap.sh
//   node scripts/measure-page-load.ts [--port 4397] [--runs 5] [--json out.json] [--dist web/dist] [/path ...]
//
// It serves web/dist itself (or the folder --dist names, for one build held against another), gzipped as the site's
// host sends it, and opens each page in Chromium with nothing stored or cached. For each page it lists the scripts
// asked for up to the moment the page is ready to use (the page built ahead of time has been taken over:
// `main .prerendered` is gone, as the page itself timed it), with their size on disk and gzipped, then the scripts
// asked for after that while the page sat idle, each with how long after. The catalogue (web/src/catalogue.ts: the
// list of every page, for search and for links) belongs there. A file the page names in a preload line counts from
// the moment the browser asks for it, whether or not the page's script goes on to use it.
//
// Two times, each the median of --runs visits, from the start of the navigation to that moment: "ready" on this
// machine as it is, and "ready, slow" on a phone as Lighthouse imagines one (a processor four times slower, 150 ms
// to the server and back, 1.6 Mbit/s). They are for comparing one build with another, not figures a visitor would see.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { chromium, type Page } from '@playwright/test';

const argv = process.argv.slice(2);
const option = (name: string) => { const at = argv.indexOf(name); return at < 0 ? undefined : argv[at + 1]; };
const port = Number(option('--port') ?? 4397);
const runs = Number(option('--runs') ?? 5);
const named = argv.filter((arg, at) => arg.startsWith('/') && !argv[at - 1]?.startsWith('--'));
// A tool, a preset page, a small app, a large app, a section, the home page.
const paths = named.length ? named : ['/json-format', '/kg-to-lbs', '/stopwatch', '/pdf-editor', '/images', '/'];

const dist = pathToFileURL(`${resolve(option('--dist') ?? fileURLToPath(new URL('../web/dist', import.meta.url)))}/`);
const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon', woff2: 'font/woff2', wasm: 'application/wasm' };
const files = new Map<string, { raw: Buffer; gzip: Buffer; type: string } | null>();
/** A file of the built site by its address: /json-format is json-format.html, as the host serves it. */
function fileAt(path: string): { raw: Buffer; gzip: Buffer; type: string } | null {
  if (!files.has(path)) {
    const name = path === '/' ? 'index.html' : /\.[a-z0-9]+$/i.test(path) ? path.slice(1) : `${path.slice(1)}.html`;
    const at = new URL(name, dist);
    if (!at.pathname.startsWith(dist.pathname) || !existsSync(at)) files.set(path, null);
    else {
      const raw = readFileSync(at);
      files.set(path, { raw, gzip: gzipSync(raw, { level: 9 }), type: TYPES[name.slice(name.lastIndexOf('.') + 1)] ?? 'application/octet-stream' });
    }
  }
  return files.get(path)!;
}
const server = createServer((request, response) => {
  const file = fileAt(decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname));
  if (!file) { response.writeHead(404).end('Not found'); return; }
  const packed = /\bgzip\b/.test(String(request.headers['accept-encoding'] ?? '')) && !/^(image\/png|font\/)/.test(file.type);
  response.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-store', ...(packed ? { 'Content-Encoding': 'gzip' } : {}) }).end(packed ? file.gzip : file.raw);
});
await new Promise<void>((resolve) => server.listen(port, resolve));

const sizeOf = (path: string) => { const file = fileAt(path)!; return { raw: file.raw.length, gzip: file.gzip.length }; };
const isScript = (path: string) => /\.(js|mjs|json)$/.test(path);
const total = (list: string[]) => list.reduce((sum, path) => ({ raw: sum.raw + sizeOf(path).raw, gzip: sum.gzip + sizeOf(path).gzip }), { raw: 0, gzip: 0 });
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

/** Runs in the page before anything else: notes the moment the page built ahead of time is taken over. */
function watchTakeover(): void {
  let built = false;
  const look = () => {
    if (document.querySelector('main .prerendered')) built = true;
    else if (built && (window as { takenAt?: number }).takenAt === undefined) (window as { takenAt?: number }).takenAt = performance.now();
  };
  new MutationObserver(look).observe(document, { childList: true, subtree: true });
}
/** When the page was taken over, and when each script was asked for, both from the start of the navigation. */
async function timings(page: Page): Promise<{ taken: number; asked: { path: string; at: number }[] }> {
  await page.waitForFunction(() => (window as { takenAt?: number }).takenAt !== undefined, undefined, { timeout: 120_000 });
  return page.evaluate(() => ({
    taken: (window as { takenAt?: number }).takenAt!,
    asked: performance.getEntriesByType('resource').map((entry) => ({ path: new URL(entry.name).pathname, at: entry.startTime })),
  }));
}

const browser = await chromium.launch();
const report: Record<string, unknown> = {};
try {
  for (const path of paths) {
    const ready: number[] = [];
    const slow: number[] = [];
    let before: string[] = [];
    let after: { path: string; later: number }[] = [];
    for (let run = 0; run < runs; run++) {
      const context = await browser.newContext({ baseURL: `http://localhost:${port}` });
      const page = await context.newPage();
      await page.addInitScript(watchTakeover);
      await page.goto(path, { waitUntil: 'commit' });
      await timings(page);
      // Left alone: what the page fetches by itself once it is idle.
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2500);
      const { taken, asked } = await timings(page);
      const scripts = asked.filter((each) => isScript(each.path));
      ready.push(taken);
      before = scripts.filter((each) => each.at <= taken).map((each) => each.path);
      after = scripts.filter((each) => each.at > taken).map((each) => ({ path: each.path, later: Math.round(each.at - taken) }));
      await context.close();

      const phone = await browser.newContext({ baseURL: `http://localhost:${port}` });
      const small = await phone.newPage();
      await small.addInitScript(watchTakeover);
      const session = await phone.newCDPSession(small);
      await session.send('Network.enable');
      await session.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
      await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await small.goto(path, { waitUntil: 'commit', timeout: 120_000 });
      slow.push((await timings(small)).taken);
      await phone.close();
    }
    const [first, later] = [total(before), total(after.map((each) => each.path))];
    report[path] = { readyMs: Math.round(median(ready)), slowReadyMs: Math.round(median(slow)), before: { ...first, files: before.map((file) => ({ file, ...sizeOf(file) })) }, later: { ...later, files: after.map(({ path: file, later: ms }) => ({ file, ms, ...sizeOf(file) })) } };
    console.log(`\n${path}: ready in ${Math.round(median(ready))} ms; ready, slow, in ${Math.round(median(slow))} ms (medians of ${runs})`);
    console.log(`  script before ready: ${first.raw.toLocaleString('en')} bytes, ${first.gzip.toLocaleString('en')} gzipped, in ${before.length} files`);
    for (const file of before) console.log(`    ${String(sizeOf(file).raw).padStart(9)} ${String(sizeOf(file).gzip).padStart(8)} gz  ${file}`);
    console.log(`  after it: ${later.raw.toLocaleString('en')} bytes, ${later.gzip.toLocaleString('en')} gzipped, in ${after.length} files`);
    for (const { path: file, later: ms } of after) console.log(`    ${String(sizeOf(file).raw).padStart(9)} ${String(sizeOf(file).gzip).padStart(8)} gz  ${file}  (${ms} ms after)`);
  }
} finally {
  await browser.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
const out = option('--json');
if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
