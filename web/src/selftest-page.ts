// /selftest: runs every tool's worked examples in this browser, the same ones
// `gruntkit selftest` runs in Node. Results also go to window.gruntkitSelftest
// so a headless browser can read them.
import type { Tool } from '../../src/registry.ts';
import type { CaseResult } from '../../src/selftest.ts';
import { browserPlatform } from './platform.ts';

/** What one probe case did in this browser (see test/probe/via-browser.ts); files come back as base64. */
export type BrowserOutcome =
  | { kind: 'answer'; text: string; data?: unknown; files: { name: string; type: string; base64: string }[] }
  | { kind: 'refused'; message: string; unsupported: boolean }
  | { kind: 'crash'; detail: string }
  | { kind: 'not-applicable'; reason: string };

declare global {
  interface Window {
    gruntkitSelftest?: { done: boolean; results: CaseResult[] };
    /** Set on /selftest/probe: runs one tool with probe-case arguments on this browser's platform. */
    gruntkitProbe?: (tool: string, args: Record<string, unknown>) => Promise<BrowserOutcome>;
  }
}

function base64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

/**
 * The code the page needs (the self-test and every tool), or undefined when some of it did not arrive: the page
 * then says so. Leaving the page while the code is on its way ends the requests, which Firefox and Safari report
 * as failed imports; that is caught here like any other failure, and the line goes to a page nobody is looking at.
 */
async function arrived<T>(status: HTMLElement, load: () => Promise<T>): Promise<T | undefined> {
  try {
    return await load();
  } catch {
    status.textContent = 'The tools could not be loaded. Check your connection and reload the page.';
    status.dataset.state = 'error';
    return undefined;
  }
}

/** /selftest/probe: no examples run; the page waits for a test harness to call window.gruntkitProbe. */
async function exposeProbe(status: HTMLElement, loadAll: () => Promise<Tool[]>): Promise<void> {
  const code = await arrived(status, () => Promise.all([
    loadAll(), import('../../test/probe/inputs.ts'), import('../../src/registry.ts'), import('../../src/errors.ts'),
  ]));
  if (!code) return;
  const [all, { buildArgs }, { runTool }, { ToolError, UnsupportedError }] = code;
  const byId = new Map(all.map((tool) => [tool.id, tool]));
  window.gruntkitProbe = async (id, raw) => {
    const tool = byId.get(id);
    if (!tool) return { kind: 'not-applicable', reason: `no tool "${id}" in this browser` };
    let args: Record<string, unknown>;
    try {
      args = await buildArgs(raw, browserPlatform);
    } catch (error) {
      return { kind: 'not-applicable', reason: `the case's arguments could not be built: ${String(error)}` };
    }
    try {
      const result = await runTool(tool, args, browserPlatform);
      let data: unknown;
      try { data = result.data === undefined ? undefined : JSON.parse(JSON.stringify(result.data)); } catch { data = String(result.data); }
      return { kind: 'answer', text: result.text, data, files: (result.files ?? []).map((file) => ({ name: file.name, type: file.type, base64: base64(file.bytes) })) };
    } catch (error) {
      if (error instanceof ToolError) return { kind: 'refused', message: error.message, unsupported: error instanceof UnsupportedError };
      return { kind: 'crash', detail: error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : String(error) };
    }
  };
  status.textContent = `Ready to probe ${all.length} tools.`;
}

/**
 * `current` answers whether the visitor is still on this page: once they have left, no further example is run (a
 * full run is thousands of them, some loading FFmpeg or a model) and nothing more is written.
 */
export async function renderSelftest(main: HTMLElement, loadAll: () => Promise<Tool[]>, only: string[] | undefined, current: () => boolean): Promise<void> {
  document.title = 'Self-test · Gruntkit';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = 'Loading tools…';
  const failures = document.createElement('ul');
  failures.className = 'selftest-failures';
  const heading = document.createElement('h1');
  heading.className = 'tool-title';
  heading.textContent = 'Self-test';
  const lede = document.createElement('p');
  lede.className = 'lede';
  lede.textContent = 'Runs every tool’s worked examples in this browser and checks the results. Nothing is uploaded.';
  const skippedList = document.createElement('ul');
  skippedList.className = 'selftest-failures';
  const skippedBox = document.createElement('details');
  skippedBox.hidden = true;
  const skippedSummary = document.createElement('summary');
  skippedBox.append(skippedSummary, skippedList);
  // The same heading block as every other page, so the spacing matches.
  const head = document.createElement('div');
  head.className = 'page-head';
  head.append(heading, lede);
  const page = document.createElement('div');
  page.className = 'prose';
  page.append(head, status, failures, skippedBox);
  main.replaceChildren(page);

  if (only?.[0] === 'probe') return exposeProbe(status, loadAll);

  const state = { done: false, results: [] as CaseResult[] };
  window.gruntkitSelftest = state;
  const code = await arrived(status, () => Promise.all([import('../../src/selftest.ts'), loadAll()]));
  if (!code || !current()) return;
  const [{ selftest }, all] = code;
  const tools = only?.length ? all.filter((tool) => only.includes(tool.id)) : all;
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  const reached = new Set<string>();
  await selftest(tools, browserPlatform, (result) => {
    state.results.push(result);
    reached.add(result.tool);
    if (result.ok) passed++;
    else if (result.problem?.startsWith('skipped:')) {
      skipped++;
      const item = document.createElement('li');
      item.textContent = `${result.tool}#${result.index}${result.title ? ` (${result.title})` : ''}: ${result.problem.replace(/^skipped:\s*/, '')}`;
      skippedList.append(item);
      skippedBox.hidden = false;
      skippedSummary.textContent = `${skipped} skipped, and why`;
    } else {
      failed++;
      const item = document.createElement('li');
      item.textContent = `${result.tool}#${result.index}${result.title ? ` (${result.title})` : ''}: ${result.problem}`;
      failures.append(item);
    }
    status.textContent = `${reached.size} of ${tools.length} tools: ${passed} passed, ${failed} failed, ${skipped} skipped…`;
  }, () => !current());
  // Left before the end: the run stopped where it was, and is not reported as a finished one.
  if (!current()) return;
  status.textContent = `${passed} passed, ${failed} failed, ${skipped} skipped (${tools.length} tools).`;
  state.done = true;
}
