// Replays probe cases on each tool's own web page in Chromium, the way a visitor uses it: fill in the
// form by its labels, choose files, run it, then read the result pane and the download links. Catches
// what the engine layers cannot: fields the form does not offer or reads wrongly, a page stuck on
// "Working…" after an error it did not expect, broken downloads. Serves web/dist (run `npm run build:web`).
import { chromium, type Page } from '@playwright/test';
import { nodePlatform } from '../../src/node/platform.ts';
import type { FileData, Tool } from '../../src/registry.ts';
import { getTool } from '../../src/tools.ts';
import { fieldLabel, forPeople } from '../../web/src/labels.ts';
import { buildArgs } from './inputs.ts';
import { isUnexpected, judge, type Outcome } from './judge.ts';
import type { CaseRun, ProbeCase } from './types.ts';
import { caseKey } from './via-adapters.ts';
import { serve } from './via-browser.ts';
import type { Job } from './worker.ts';

const isFile = (value: unknown): value is FileData => typeof value === 'object' && value !== null && 'bytes' in value && 'name' in value;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
export class NotOnPage extends Error {}

/** Fills the form; throws NotOnPage when the case asks for something the page cannot be given. */
export async function fill(page: Page, tool: Tool, args: Record<string, unknown>): Promise<void> {
  for (const [key, value] of Object.entries(args)) {
    const param = tool.params[key];
    if (!param) throw new NotOnPage(`the page has no "${key}" field`);
    if (param.online || param.agentOnly) throw new NotOnPage(`"${key}" is not on the page form (${param.online ? 'it goes online' : 'agents only'})`);
  }
  for (const [key, param] of Object.entries(tool.params)) {
    if (param.online || param.agentOnly) continue;
    const value = args[key];
    // Within the form: a page region named after the tool (Threshold) shares the field's name.
    const control = page.locator('form.tool-form').getByLabel(fieldLabel(key, param), { exact: true });
    if (value === undefined) {
      // A required field left empty: a live page waits for it, so a visitor would never see a result.
      if (param.required && param.type !== 'file') throw new NotOnPage(`the page waits until "${key}" is filled in`);
      continue;
    }
    if (param.type === 'file') {
      const files = (Array.isArray(value) ? value : [value]).filter(isFile);
      if (files.length !== (Array.isArray(value) ? value.length : 1)) throw new NotOnPage(`"${key}" is not a file`);
      if (files.length > 1 && !param.multiple) throw new NotOnPage(`"${key}" takes one file on the page`);
      await control.setInputFiles(files.map((file) => ({ name: file.name || 'file', mimeType: file.type || 'application/octet-stream', buffer: Buffer.from(file.bytes) })));
    } else if (param.type === 'boolean') {
      if (typeof value !== 'boolean') throw new NotOnPage(`"${key}" is a checkbox; it cannot hold ${JSON.stringify(value)}`);
      await control.setChecked(value);
    } else if (param.type === 'enum') {
      if (!param.values!.includes(String(value))) throw new NotOnPage(`"${key}" is a list; it has no "${String(value).slice(0, 40)}"`);
      await control.selectOption(String(value));
    } else {
      if (value !== null && typeof value === 'object') throw new NotOnPage(`"${key}" would need a JSON value`);
      const text = String(value);
      if (LONE_SURROGATE.test(text)) throw new NotOnPage('a form field cannot hold a lone UTF-16 surrogate');
      // The HTML standard normalises what a form field holds: a text box turns CR LF and CR into LF, and a one-line
      // field drops line breaks altogether, so such text reaches the tool changed whatever the page does.
      if (param.type === 'text' && text.includes('\r')) throw new NotOnPage('a text box turns CR LF into LF (HTML standard), so a carriage return cannot be typed');
      if (param.type !== 'text' && param.type !== 'number' && /[\r\n]/.test(text)) throw new NotOnPage(`"${key}" is a one-line field; it cannot hold a line break`);
      if (param.type === 'number' && text !== '' && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text.trim())) throw new NotOnPage(`"${key}" is a number box; it does not take ${JSON.stringify(text.slice(0, 40))}`);
      // Setting the value directly: typing 100,000 characters one by one would take minutes.
      await control.evaluate((element, next) => { (element as HTMLInputElement).value = next; element.dispatchEvent(new Event('input', { bubbles: true })); }, text);
    }
  }
}

export interface PageReply { state: 'ok' | 'error' | 'invalid'; text: string; files: { name: string; type: string; base64: string }[] }

/** Runs the filled form and waits for the result pane to settle. */
export async function submit(page: Page, limit: number): Promise<PageReply | 'hang'> {
  const invalid = await page.evaluate(() => {
    const form = document.querySelector<HTMLFormElement>('form.tool-form')!;
    const bad = Array.from(form.elements).find((element) => !(element as HTMLInputElement).checkValidity?.()) as HTMLInputElement | undefined;
    if (bad) return bad.validationMessage || 'a field is not valid';
    delete document.querySelector<HTMLElement>('.pane-head.bar')!.dataset.state;
    form.requestSubmit();
    return undefined;
  });
  // The Run button would not submit: the browser's own form check stops it, which a visitor sees.
  if (invalid) return { state: 'invalid', text: invalid, files: [] };
  try {
    await page.waitForFunction(() => {
      const bar = document.querySelector<HTMLElement>('.pane-head.bar');
      return bar?.dataset.state && bar.querySelector('.status')?.textContent !== 'Working…';
    }, null, { timeout: limit, polling: 100 });
  } catch {
    return 'hang';
  }
  await page.waitForTimeout(250); // A live page may still be finishing a newer run.
  return page.evaluate(async () => {
    const state = document.querySelector<HTMLElement>('.pane-head.bar')!.dataset.state as 'ok' | 'error';
    // The page shows a very long result cut short; the element keeps the whole text as fullText.
    // A QR code's "The code holds this text" box (pre.payload) is a check for people, not the answer.
    const output = document.querySelector<HTMLElement & { fullText?: string }>('pre.output-text:not(.payload)');
    const text = output?.fullText ?? output?.textContent ?? '';
    const files = await Promise.all(Array.from(document.querySelectorAll<HTMLAnchorElement>('ul.downloads a[download]')).map(async (link) => {
      const blob = await (await fetch(link.href)).blob();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return { name: link.download, type: blob.type, base64: btoa(binary) };
    }));
    return { state, text, files };
  });
}

interface Options { port?: number; timeoutMs?: number; skip?: Set<string>; onRun?: (run: CaseRun) => void }

export async function runViaPage(jobs: Job[], options: Options = {}): Promise<CaseRun[]> {
  const port = options.port ?? 4620;
  const platform = await nodePlatform();
  const server = await serve(port);
  const browser = await chromium.launch({ args: ['--mute-audio'] });
  const context = await browser.newContext({ acceptDownloads: true });
  const results: CaseRun[] = [];
  try {
    for (const job of jobs) {
      const tool = getTool(job.tool)!;
      for (const test of job.cases as ProbeCase[]) {
        const base = { tool: job.tool, layer: 'page', caseId: test.id, kind: test.kind, title: test.title, origin: job.origin } as const;
        const finish = (run: CaseRun) => { results.push(run); options.onRun?.(run); };
        if (options.skip?.has(caseKey(job.tool, job.origin, test.id))) {
          finish({ ...base, verdict: 'skipped', detail: 'skipped on the engine too', ms: 0 });
          continue;
        }
        const limit = test.timeoutMs ?? options.timeoutMs ?? 20_000;
        const started = performance.now();
        const page = await context.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
        let outcome: Outcome | 'hang';
        try {
          await page.goto(`http://localhost:${port}/${job.tool}`);
          await page.locator('form.tool-form').waitFor({ timeout: 30_000 });
          await fill(page, tool, await buildArgs(test.args, platform));
          const reply = await submit(page, limit);
          if (reply === 'hang') outcome = errors.length ? { kind: 'crash', detail: `the page stopped at "Working…" after an error: ${errors[0]}` } : 'hang';
          else if (reply.state === 'invalid') outcome = { kind: 'refused', message: `the form will not submit: ${reply.text}` };
          else if (reply.state === 'error' && isUnexpected(reply.text, tool.id)) outcome = { kind: 'crash', detail: errors.length ? `${reply.text}\n${errors[0]}` : reply.text };
          else if (reply.state === 'error') outcome = { kind: 'refused', message: reply.text };
          else outcome = { kind: 'answer', result: { text: reply.text, ...(reply.files.length ? { files: reply.files.map((file) => ({ name: file.name, type: file.type, bytes: new Uint8Array(Buffer.from(file.base64, 'base64')) })) } : {}) } };
        } catch (error) {
          outcome = error instanceof NotOnPage ? { kind: 'not-applicable', reason: error.message } : { kind: 'crash', detail: `the page could not be used: ${error instanceof Error ? error.message : String(error)}` };
        } finally {
          await page.close().catch(() => {});
        }
        const ms = Math.round(performance.now() - started);
        if (outcome === 'hang') finish({ ...base, verdict: 'hang', detail: `the page showed no result within ${limit / 1000} s`, ms });
        else finish({ ...base, ...(await judge(test, outcome, platform, { noData: true, loose: true, relabel: (text) => forPeople(text, tool.params), trusted: job.origin === 'examples' })), ms });
      }
    }
  } finally {
    await browser.close();
    server.kill();
  }
  return results;
}
