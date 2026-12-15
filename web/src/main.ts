// The website: one page script for every address. Links inside the site change the
// page without a reload (History API); the pages built ahead of time by
// scripts/prerender.ts are taken over once the script has loaded.
// First, before any tool's code can keep a reference to the browser's random numbers: see draws.ts.
import './draws.ts';
import { getAlias, type Alias } from '../../src/aliases.ts';
import type { Tool } from '../../src/registry.ts';
import { placeOf, sectionBySlug } from '../../src/taxonomy.ts';
import { apps } from './apps/index.ts';
import { renderCategory } from './category.ts';
import { h, setNamedTitle, setNavigator } from './dom.ts';
import { index, loadTool, loaders } from './entries.ts';
import { renderHome } from './home.ts';
import { rankScored } from './search-box.ts';
import { initPalette } from './palette.ts';
import { afterRoute, initShell } from './shell.ts';
import { addRecent } from './storage.ts';
import { initTheme } from './theme.ts';
import { HOME_DESCRIPTION, NOT_FOUND_TITLE, PAGE_META, homeTitle, namedTitle, notFoundHtml, pageTitle, sectionDescription, sectionTitle, snippet, worksOnLocalFiles, type Tagline } from './views.ts';

const main = document.getElementById('main')!;
/** The address the site was opened at: the page built ahead of time (scripts/prerender.ts) is that address's page. */
const OPENED = location.pathname;
/** The page built ahead of time, while it is still on screen and the address is still its own. */
const builtPage = (): HTMLElement | null => (location.pathname === OPENED ? main.querySelector<HTMLElement>('.prerendered') : null);

/**
 * Keep the title, description and canonical address in step with the page shown. `tagline` says what a tool's
 * description ends with (see snippet); `named` is the page's name with the site's, for a tab that shows a countdown.
 * `canonical` is null for the page shown at an address the site does not have: 404.html names no canonical address,
 * so the link is taken out when that page is reached from another, and put back on the way to a real one.
 */
function setMeta(title: string, description: string, path: string, canonical: string | null = path, tagline: Tagline = 'none', named = title) {
  document.title = title;
  setNamedTitle(named);
  document.querySelector('meta[name="description"]')?.setAttribute('content', snippet(description, tagline));
  let link = document.querySelector('link[rel="canonical"]');
  if (canonical === null) { link?.remove(); return; }
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.querySelector('meta[name="description"]')?.after(link);
  }
  link.setAttribute('href', `https://gruntkit.com${canonical}`);
}

/** The title and description of a tool, app or alias page, exactly as scripts/prerender.ts writes them. */
function setToolMeta(name: string, description: string, path: string, canonical: string, localFiles: boolean) {
  setMeta(pageTitle(name, localFiles), description, path, canonical, localFiles ? 'local' : 'plain', namedTitle(name));
}

/** Breadcrumb for a tool, app or alias: its section, then its name. */
function trailFor(id: string, name: string): [string, string?][] {
  const section = placeOf(id)?.section;
  return section ? [[section.title, `/${section.slug}`], [name]] : [[name]];
}

let navigation = 0;
let cleanup: (() => void) | void;

/**
 * Says that the code of a tool, an app or one of the site's own pages did not arrive: the device is offline, or the site was updated and the files
 * this page's script asks for are gone. The page built ahead of time stays, with the line under its heading, so
 * a visitor still has the description, options and examples, and a search engine that draws the page with stale
 * scripts reads the tool's own text and not an error in its place. Reached from another page there is nothing
 * built to keep, and the line stands alone.
 */
function showLoadFailure(what: 'tool' | 'app' | 'page'): void {
  // A <div> with data-nosnippet: search engines honour it on div, span and section, and leave the line out of results.
  const notice = h('div', { className: 'load-failed', attrs: { role: 'alert', 'data-nosnippet': '' }, textContent: `This ${what} could not be loaded. Check your connection and reload the page.` });
  const built = builtPage();
  if (!built) return main.replaceChildren(notice);
  const head = built.querySelector('.tool-head');
  if (head) head.after(notice);
  else built.prepend(notice);
}

/**
 * The code of one of the site's own pages (For agents, Your data, Recent, Favourites, the self-test), or nothing
 * when it did not arrive. Leaving the page while the code is on its way ends the request, which Firefox and Safari
 * report as a failed import: it is caught here like any other, and the line is shown only if the visitor is still there.
 */
async function pageCode<T>(load: () => Promise<T>, current: () => boolean): Promise<T | undefined> {
  try {
    return await load();
  } catch {
    if (current()) showLoadFailure('page');
    return undefined;
  }
}

async function route() {
  const path = decodeURIComponent(location.pathname).replace(/^\/+|\/+$/g, '');
  const turn = ++navigation;
  const current = () => turn === navigation;
  // Stop whatever the previous page left running (timers, camera, audio, listeners).
  cleanup?.();
  cleanup = undefined;
  main.querySelector('.load-failed')?.remove();
  const alias: Alias | undefined = getAlias(path);
  const toolId = alias && !alias.app ? alias.target : path;
  const app = apps.find((candidate) => candidate.id === (alias?.app ? alias.target : path));
  const section = sectionBySlug(path);
  let trail: [string, string?][] = [];

  if (index.some((entry) => entry.id === toolId)) {
    // A page built ahead of time already shows the tool, so keep it until the code arrives.
    if (!builtPage()) main.replaceChildren(h('p', { className: 'note', attrs: { role: 'status' }, textContent: 'Loading tool…' }));
    let tool: Tool | undefined;
    let page: typeof import('./tool-page.ts');
    try {
      // The page frame and the tool's own code arrive together.
      [tool, page] = await Promise.all([loadTool(toolId), import('./tool-page.ts')]);
    } catch {
      if (current()) showLoadFailure('tool');
      return;
    }
    if (!current()) return; // The visitor moved on while it loaded.
    if (!tool) return renderNotFoundPage(path);
    // An alias with its target's name and no preset is the same page (as scripts/prerender.ts says).
    const same = alias && !alias.preset && alias.name === tool.name;
    setToolMeta(alias?.name ?? tool.name, alias?.blurb ?? tool.description, `/${path}`, same ? `/${tool.id}` : `/${path}`, worksOnLocalFiles(tool.params));
    cleanup = page.renderTool(main, tool, alias);
    trail = trailFor(tool.id, alias?.name ?? tool.name);
    addRecent(path);
  } else if (app) {
    const same = alias && !alias.preset && alias.name === app.name;
    // An app says nothing about what it takes in, so its page makes no claim about files.
    setToolMeta(alias?.name ?? app.name, alias?.blurb ?? app.description, `/${path}`, same ? `/${app.id}` : `/${path}`, false);
    trail = trailFor(app.id, alias?.name ?? app.name);
    afterRoute(path, trail);
    addRecent(path);
    let page: typeof import('./tool-page.ts');
    try {
      page = await import('./tool-page.ts');
    } catch {
      if (current()) showLoadFailure('app');
      return;
    }
    if (!current()) return;
    const stop = await page.renderApp(main, app, alias, current);
    if (current()) cleanup = stop;
    else stop?.();
    window.scrollTo(0, 0);
    return;
  } else if (section) {
    setMeta(sectionTitle(section), sectionDescription(section), `/${path}`);
    renderCategory(main, section);
    trail = [[section.title]];
  } else if (path === 'selftest' || path.startsWith('selftest/')) {
    // Whichever tools it is asked to run, it is the one self-test page.
    setMeta(PAGE_META.selftest.title, PAGE_META.selftest.description, '/selftest');
    const selftest = await pageCode(() => import('./selftest-page.ts'), current);
    if (!selftest || !current()) return;
    const { renderSelftest } = selftest;
    const loadAll = async () => (await Promise.all(Object.values(loaders).map((load) => load()))).flatMap((module) => (Object.values(module).filter(Array.isArray) as Tool[][]).flat());
    trail = [['Self-test']];
    afterRoute(path, trail);
    await renderSelftest(main, loadAll, path.split('/')[1]?.split(','), current);
    return;
  } else if (path === 'agents') {
    setMeta(PAGE_META.agents.title, PAGE_META.agents.description, '/agents');
    const pages = await pageCode(() => import('./pages.ts'), current);
    if (!pages || !current()) return;
    pages.renderAgents(main);
    trail = [['For agents']];
  } else if (path === 'recent') {
    setMeta(PAGE_META.recent.title, PAGE_META.recent.description, '/recent');
    const pages = await pageCode(() => import('./pages.ts'), current);
    if (!pages || !current()) return;
    cleanup = pages.renderRecent(main);
    trail = [['Recent']];
  } else if (path === 'favourites') {
    setMeta(PAGE_META.favourites.title, PAGE_META.favourites.description, '/favourites');
    trail = [['Favourites']];
    main.replaceChildren(h('p', { className: 'note', textContent: 'Loading…' }));
    const manage = await pageCode(() => import('./manage.ts'), current);
    if (!manage || !current()) return;
    cleanup = manage.renderManage(main);
  } else if (path === 'your-data') {
    setMeta(PAGE_META['your-data'].title, PAGE_META['your-data'].description, '/your-data');
    const pages = await pageCode(() => import('./pages.ts'), current);
    if (!pages || !current()) return;
    cleanup = pages.renderYourData(main);
    trail = [['Your data']];
  } else if (path === '') {
    setMeta(homeTitle(), HOME_DESCRIPTION, '/');
    cleanup = renderHome(main);
  } else return renderNotFoundPage(path);
  afterRoute(path, trail);
  if (!location.hash) window.scrollTo(0, 0);
}

/**
 * The page for an address the site does not have: the markup 404.html holds (notFoundHtml), then, in its marked
 * part, what only the browser can work out from the address.
 */
function renderNotFoundPage(path: string) {
  setMeta(NOT_FOUND_TITLE, HOME_DESCRIPTION, `/${path}`, null);
  main.innerHTML = notFoundHtml();
  // A mistyped address (/json-formater) most often means a tool with a near name: offer the closest few.
  const near = rankScored(path.replace(/[-_/.]+/g, ' ').trim(), 5).map((match) => match.entry);
  if (near.length) {
    main.querySelector('.near')!.append(h('p', { textContent: 'Did you mean one of these?' }),
      h('ul', { className: 'near-list' }, ...near.map((entry) => h('li', {}, h('a', { href: `/${entry.id}`, textContent: entry.name }), ` · ${snippet(entry.description)}`))));
  }
  afterRoute(path, [['Not found']]);
}

function go(path: string) {
  if (path !== location.pathname) history.pushState(null, '', path);
  void route().then(() => main.focus({ preventScroll: true }));
}

// Links that once used #/tool keep working.
if (location.hash.startsWith('#/')) history.replaceState(null, '', `/${location.hash.slice(2)}`);

// Follow links inside the site without reloading the page.
document.addEventListener('click', (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = (event.target as Element | null)?.closest?.('a');
  if (!link || link.target || link.hasAttribute('download')) return;
  const url = new URL(link.href, location.href);
  // Files such as catalog.json and llms.txt load normally; so do links within the page.
  if (url.origin !== location.origin || url.pathname.includes('.') || url.hash) return;
  event.preventDefault();
  go(url.pathname);
});
addEventListener('popstate', () => void route());

setNavigator(go);
initTheme(document.getElementById('theme-btn') as HTMLButtonElement | null);
initShell();
initPalette(document.getElementById('search-trigger'));
void route();
