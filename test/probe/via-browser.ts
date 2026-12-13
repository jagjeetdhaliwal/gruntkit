// Replays probe cases in a real browser, on the site's own browser platform (canvas, Web Workers,
// WebAssembly builds), which differs from Node's. It serves the built site (web/dist; run
// `npm run build:web` first) with vite preview and calls window.gruntkitProbe on /selftest/probe.
import { spawn, type ChildProcess } from 'node:child_process';
import { chromium, firefox, webkit, type Browser, type Page } from '@playwright/test';
import { nodePlatform } from '../../src/node/platform.ts';
import type { ToolResult } from '../../src/registry.ts';
import type { BrowserOutcome } from '../../web/src/selftest-page.ts';
import { caseKey } from './via-adapters.ts';
import { judge, type Outcome } from './judge.ts';
import type { CaseRun, Layer } from './types.ts';
import type { Job } from './worker.ts';

type BrowserLayer = Extract<Layer, 'chromium' | 'firefox' | 'webkit'>;
const ENGINES = { chromium, firefox, webkit };
const MUTED = { chromium: { args: ['--mute-audio'] }, firefox: { firefoxUserPrefs: { 'media.volume_scale': '0.0' } }, webkit: {} };

export async function serve(port: number): Promise<ChildProcess> {
  const server = spawn('npx', ['vite', 'preview', 'web', '--port', String(port), '--strictPort', '--bypass-lock'], { stdio: 'ignore', cwd: new URL('../../', import.meta.url) });
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`http://localhost:${port}/agents`)).ok) return server; } catch { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  server.kill();
  throw new Error(`vite preview did not start on port ${port}`);
}

async function openProbe(browser: Browser, port: number): Promise<Page> {
  const page = await browser.newPage();
  await page.goto(`http://localhost:${port}/selftest/probe`);
  await page.waitForFunction(() => typeof window.gruntkitProbe === 'function', null, { timeout: 120_000 });
  return page;
}

const toOutcome = (reply: BrowserOutcome): Outcome => {
  if (reply.kind !== 'answer') return reply;
  const result: ToolResult = { text: reply.text, data: reply.data };
  if (reply.files.length) result.files = reply.files.map((file) => ({ name: file.name, type: file.type, bytes: new Uint8Array(Buffer.from(file.base64, 'base64')) }));
  return { kind: 'answer', result };
};

/**
 * Run one case in the page and bring its answer back. The answer travels as a JSON string, since Playwright cannot
 * carry an object nested a few thousand levels deep, and without the files' contents, which follow one file per call:
 * Firefox's automation channel gives up on a single message of a few hundred megabytes (250 large JPEG pages).
 */
async function fetchOutcome(page: Page, tool: string, args: unknown): Promise<BrowserOutcome> {
  const head = JSON.parse(await page.evaluate(async ([id, given]) => {
    const outcome = await window.gruntkitProbe!(id, given as Record<string, unknown>);
    (window as unknown as { gruntkitLast?: unknown }).gruntkitLast = outcome;
    return JSON.stringify(outcome.kind === 'answer' ? { ...outcome, files: outcome.files.map((file) => ({ ...file, base64: '' })) } : outcome);
  }, [tool, args] as const)) as BrowserOutcome;
  if (head.kind === 'answer') {
    for (let i = 0; i < head.files.length; i++) {
      head.files[i]!.base64 = await page.evaluate((n) => (window as unknown as { gruntkitLast: { files: { base64: string }[] } }).gruntkitLast.files[n]!.base64, i);
    }
  }
  await page.evaluate(() => { delete (window as unknown as { gruntkitLast?: unknown }).gruntkitLast; });
  return head;
}

interface Options { port?: number; timeoutMs?: number; skip?: Set<string>; onRun?: (run: CaseRun) => void }

/** Runs every job's cases in one browser, one case at a time. */
export async function runViaBrowser(layer: BrowserLayer, jobs: Job[], options: Options = {}): Promise<CaseRun[]> {
  const port = options.port ?? 4620;
  const platform = await nodePlatform();
  const server = await serve(port);
  const browser = await ENGINES[layer].launch(MUTED[layer]);
  const results: CaseRun[] = [];
  try {
    let page = await openProbe(browser, port);
    for (const job of jobs) {
      for (const test of job.cases) {
        const base = { tool: job.tool, layer, caseId: test.id, kind: test.kind, title: test.title, origin: job.origin } as const;
        const finish = (run: CaseRun) => { results.push(run); options.onRun?.(run); };
        if (options.skip?.has(caseKey(job.tool, job.origin, test.id))) {
          finish({ ...base, verdict: 'skipped', detail: 'skipped on the engine too', ms: 0 });
          continue;
        }
        const limit = test.timeoutMs ?? options.timeoutMs ?? 20_000;
        const started = performance.now();
        let timer: NodeJS.Timeout | undefined;
        const reply = await Promise.race([
          fetchOutcome(page, job.tool, test.args).catch((error: Error) => ({ kind: 'crash', detail: `the page failed: ${error.message}` }) as BrowserOutcome),
          new Promise<'hang'>((resolve) => { timer = setTimeout(() => resolve('hang'), limit); }),
        ]);
        clearTimeout(timer);
        const ms = Math.round(performance.now() - started);
        if (reply === 'hang') {
          finish({ ...base, verdict: 'hang', detail: `no answer within ${limit / 1000} s`, ms });
          // A stuck page is thrown away, so the next case starts clean.
          await page.close().catch(() => {});
          page = await openProbe(browser, port);
          continue;
        }
        finish({ ...base, ...(await judge(test, toOutcome(reply), platform, { trusted: job.origin === 'examples' })), ms });
        if (reply.kind === 'crash' && reply.detail.startsWith('the page failed')) {
          await page.close().catch(() => {});
          page = await openProbe(browser, port);
        }
      }
    }
  } finally {
    await browser.close();
    server.kill();
  }
  return results;
}
