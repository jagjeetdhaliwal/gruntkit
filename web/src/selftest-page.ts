// /selftest: runs every tool's worked examples in this browser, the same ones
// `gruntkit selftest` runs in Node. Results also go to window.gruntkitSelftest
// so a headless browser can read them.
import type { Tool } from '../../src/registry.ts';
import type { CaseResult } from '../../src/selftest.ts';
import { browserPlatform } from './platform.ts';

declare global {
  interface Window { gruntkitSelftest?: { done: boolean; results: CaseResult[] } }
}

export async function renderSelftest(main: HTMLElement, loadAll: () => Promise<Tool[]>, only?: string[]): Promise<void> {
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
  main.replaceChildren(heading, lede, status, failures);

  const state = { done: false, results: [] as CaseResult[] };
  window.gruntkitSelftest = state;
  const [{ selftest }, all] = await Promise.all([import('../../src/selftest.ts'), loadAll()]);
  const tools = only?.length ? all.filter((tool) => only.includes(tool.id)) : all;
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  await selftest(tools, browserPlatform, (result) => {
    state.results.push(result);
    if (result.ok) passed++;
    else if (result.problem?.startsWith('skipped:')) skipped++;
    else {
      failed++;
      const item = document.createElement('li');
      item.textContent = `${result.tool}#${result.index}${result.title ? ` (${result.title})` : ''}: ${result.problem}`;
      failures.append(item);
    }
    status.textContent = `${passed} passed, ${failed} failed, ${skipped} skipped…`;
  });
  status.textContent = `${passed} passed, ${failed} failed, ${skipped} skipped (${tools.length} tools).`;
  state.done = true;
}
