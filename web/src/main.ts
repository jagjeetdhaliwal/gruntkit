// The website: one page script for every address. Links inside the site change the
// page without a reload (History API); the pages built ahead of time by
// scripts/prerender.ts are taken over once the script has loaded.
//
// This script holds no list of the site's pages and no app. The page the site was opened at says what it is and
// what it has to say about other pages (built-page.ts), so a tool's page needs this script, the frame of a tool's
// page (tool-page.ts) and the tool's own code; an app's page this script, the frame of an app's page (app-page.ts)
// and the one file that holds the app (app-files.ts); and no more. The built page names those files, so the browser
// fetches them beside this script (scripts/page-preloads.ts). Every other page is looked up in the catalogue
// (catalogue.ts), which is fetched once the first page is drawn, or the moment a link or a search asks for it
// (catalogue-load.ts).
// First, before any tool's code can keep a reference to the browser's random numbers: see draws.ts.
import './draws.ts';
import type { Alias } from '../../src/aliases.ts';
import { pageBlurb } from '../../src/needs.ts';
import type { Tool } from '../../src/registry.ts';
import type { WebApp } from './apps/types.ts';
import { builtOf, type Built } from './built-details.ts';
import { foundIn, type Found, type Trail } from './built-page.ts';
import { catalogue, fetchWhenIdle, known } from './catalogue-load.ts';
import { h, setNamedTitle, setNavigator } from './dom.ts';
import { renderHome } from './home.ts';
import { reloadIfNewBuild } from './new-build.ts';
import { startOffline } from './offline.ts';
import { loadFrom, loaders } from './loaders.ts';
import { initPalette } from './palette.ts';
import { afterRoute, initShell } from './shell.ts';
import { addRecent } from './storage.ts';
import { initTheme } from './theme.ts';
import { HOME_DESCRIPTION, NOT_FOUND_TITLE, PAGE_META, namedTitle, notFoundHtml, pageTitle, snippet, worksOnLocalFiles, type Tagline } from './views.ts';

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

/**
 * The canonical address of a tool's or app's page: the one the page was built with (a page under another name is
 * its tool's page unless it shows something of its own, which only the build can tell). Without the built page, the
 * rules that need no build: a preset page that is a copy of another names that page (Alias.copyOf), and a page under
 * the tool's own name and no preset is the tool's page.
 */
function canonicalOf(made: Built, path: string, alias: Alias | undefined, target: { id: string; name: string }): string {
  if (made.canonical) return made.canonical;
  if (alias?.copyOf) return `/${alias.copyOf}`;
  return alias && !alias.preset && alias.name === target.name ? `/${target.id}` : `/${path}`;
}

let navigation = 0;
let cleanup: (() => void) | void;

/**
 * Which file holds each browser app's code, with the fetching of it (app-files.ts): asked for by the first app
 * opened, or ahead of that once the page the site was opened at is drawn and the catalogue is in, so that an app
 * reached by a link is then one fetch away, as a tool is. No app's own code is fetched ahead.
 */
const appFiles = () => import('./app-files.ts');

/**
 * Says that the code of a tool, an app or one of the site's own pages did not arrive: the device is offline, or the site was updated and the files
 * this page's script asks for are gone. The page built ahead of time stays, with the line under its heading, so
 * a visitor still has the description, options and examples, and a search engine that draws the page with stale
 * scripts reads the tool's own text and not an error in its place. Reached from another page there is nothing
 * built to keep, and the line stands alone.
 */
function showLoadFailure(what: 'tool' | 'app' | 'page', current: () => boolean): void {
  // A page from the build before the one now live asks for files that are gone: it is loaded again, once, from the
  // new build (new-build.ts). Otherwise the line says so.
  void reloadIfNewBuild().then((reloading) => { if (!reloading && current()) sayLoadFailure(what); });
}

function sayLoadFailure(what: 'tool' | 'app' | 'page'): void {
  // A <div> with data-nosnippet: search engines honour it on div, span and section, and leave the line out of results.
  const notice = h('div', { className: 'load-failed', attrs: { role: 'alert', 'data-nosnippet': '' }, textContent: `This ${what} could not be loaded. Check your connection and reload the page.` });
  const built = builtPage();
  if (!built) return main.replaceChildren(notice);
  const head = built.querySelector('.tool-head');
  if (head) head.after(notice);
  else built.prepend(notice);
}

/**
 * The code of one of the site's own pages (For agents, About, Changelog, Privacy, Your data, Recent, Favourites, the self-test), or nothing
 * when it did not arrive. Leaving the page while the code is on its way ends the request, which Firefox and Safari
 * report as a failed import: it is caught here like any other, and the line is shown only if the visitor is still there.
 */
async function pageCode<T>(load: () => Promise<T>, current: () => boolean): Promise<T | undefined> {
  try {
    return await load();
  } catch {
    if (current()) showLoadFailure('page', current);
    return undefined;
  }
}

/** The catalogue, or nothing when it did not arrive: the line that says so is shown if the visitor is still there. */
const listOfPages = (current: () => boolean) => pageCode(catalogue, current);

/** A line in place of the page while its code, or the list of pages, is on its way. */
const waiting = (text: string): void => main.replaceChildren(h('p', { className: 'note', attrs: { role: 'status' }, textContent: text }));

/** Takes over the page built ahead of time just as it stands: nothing in it is drawn again. */
const keep = (built: HTMLElement): void => main.replaceChildren(...built.childNodes);

/**
 * The address the page now shown was drawn for. A move within it (a link to a heading on the page, the skip link,
 * back and forward between such places) is the browser's to scroll, and the page is not drawn again: that would
 * empty a tool's form, and while the list of pages is on its way it would put "Loading…" in the page's place and
 * lose the place scrolled to.
 */
let drawnFor: string | undefined;
const address = (): string => location.pathname + location.search;

async function route() {
  const path = decodeURIComponent(location.pathname).replace(/^\/+|\/+$/g, '');
  drawnFor = address();
  const turn = ++navigation;
  const current = () => turn === navigation;
  // Stop whatever the previous page left running (timers, camera, audio, listeners).
  cleanup?.();
  cleanup = undefined;
  main.querySelector('.load-failed')?.remove();
  // The page built ahead of time, the first time the address the site was opened at is drawn; later, and at every
  // other address, there is none.
  const built = builtPage();
  // The breadcrumb after "Home". A page taken over as built leaves it undefined: its breadcrumb is drawn already.
  let trail: Trail | undefined = [];

  if (path === 'selftest' || path.startsWith('selftest/')) {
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
  } else if (path === 'about' || path === 'changelog' || path === 'privacy') {
    setMeta(PAGE_META[path].title, PAGE_META[path].description, `/${path}`);
    const pages = await pageCode(() => import('./pages.ts'), current);
    if (!pages || !current()) return;
    ({ about: pages.renderAbout, changelog: pages.renderChangelog, privacy: pages.renderPrivacy })[path](main);
    trail = [[{ about: 'About', changelog: 'Changelog', privacy: 'Privacy' }[path]]];
  } else if (path === 'recent') {
    // The two lists a browser keeps are lists of pages by name: they wait for the catalogue.
    setMeta(PAGE_META.recent.title, PAGE_META.recent.description, '/recent');
    const [pages, list] = await Promise.all([pageCode(() => import('./pages.ts'), current), listOfPages(current)]);
    if (!pages || !list || !current()) return;
    cleanup = pages.renderRecent(main, list.lookup);
    trail = [['Recent']];
  } else if (path === 'favourites') {
    setMeta(PAGE_META.favourites.title, PAGE_META.favourites.description, '/favourites');
    trail = [['Favourites']];
    main.replaceChildren(h('p', { className: 'note', textContent: 'Loading…' }));
    const [manage, list] = await Promise.all([pageCode(() => import('./manage.ts'), current), listOfPages(current)]);
    if (!manage || !list || !current()) return;
    cleanup = manage.renderManage(main, list.lookup);
  } else if (path === 'your-data') {
    setMeta(PAGE_META['your-data'].title, PAGE_META['your-data'].description, '/your-data');
    const pages = await pageCode(() => import('./pages.ts'), current);
    if (!pages || !current()) return;
    cleanup = pages.renderYourData(main);
    trail = [['Your data']];
  } else if (path === '' && built) {
    // The home page as built, with its search box and its lists made live. Search needs the catalogue at once.
    keep(built);
    cleanup = renderHome(main);
    trail = undefined;
  } else if (path === '') {
    if (!known()) waiting('Loading…');
    const list = await listOfPages(current);
    if (!list || !current()) return;
    setMeta(list.homeTitle(), HOME_DESCRIPTION, '/');
    main.innerHTML = list.homeHtml(list.lookup);
    cleanup = renderHome(main);
  } else {
    // A tool, an app or a section. The page built ahead of time says which it is, and what it says of other pages;
    // for any other page the catalogue does.
    const own = built ? foundIn(built, path) : undefined;
    let found: Found | undefined = own;
    let all: Awaited<ReturnType<typeof catalogue>> | undefined;
    if (!found) {
      // A built page that does not say what it is (the one for an address the site does not have) stays meanwhile.
      if (!built && !known()) waiting('Loading…');
      all = await listOfPages(current);
      if (!all || !current()) return;
      found = all.pageAt(path);
      if (!found) return renderNotFoundPage(path, all);
    }
    if (found.kind === 'tool') {
      const { alias } = found;
      // A page built ahead of time already shows the tool, so keep it until the code arrives.
      if (!built) waiting('Loading tool…');
      let tool: Tool | undefined;
      let page: typeof import('./tool-page.ts');
      let made: Built;
      try {
        // The page frame and the tool's own code arrive together, and with them what the page was built with.
        [tool, page, made] = await Promise.all([loadFrom(found.group, found.id), import('./tool-page.ts'), builtOf(path)]);
      } catch {
        if (current()) showLoadFailure('tool', current);
        return;
      }
      if (!current()) return; // The visitor moved on while it loaded.
      if (!tool) return missing(path, current);
      setToolMeta(alias?.name ?? tool.name, alias?.blurb ?? pageBlurb(tool), `/${path}`, canonicalOf(made, path, alias, tool), worksOnLocalFiles(tool.params));
      cleanup = page.renderTool(main, tool, alias, found.parts, made.details);
      trail = found.trail;
      addRecent(path);
    } else if (found.kind === 'app') {
      const { alias } = found;
      if (!built) waiting('Loading app…');
      let app: WebApp | undefined;
      let page: typeof import('./app-page.ts');
      let made: Built;
      try {
        // As for a tool: the page's frame and the code of this app, from the one file that holds it.
        [app, page, made] = await Promise.all([appFiles().then((files) => files.loadApp(found.file, found.id)), import('./app-page.ts'), builtOf(path)]);
      } catch {
        if (current()) showLoadFailure('app', current);
        return;
      }
      if (!current()) return;
      if (!app) return missing(path, current);
      // An app says nothing about what it takes in, so its page makes no claim about files.
      setToolMeta(alias?.name ?? app.name, alias?.blurb ?? app.description, `/${path}`, canonicalOf(made, path, alias, app), false);
      afterRoute(path, found.trail);
      addRecent(path);
      const stop = await page.renderApp(main, app, alias, current, found.parts, made.details);
      if (current()) cleanup = stop;
      else stop?.();
      window.scrollTo(0, 0);
      return;
    } else if (own && built) {
      // A section page is its list of tools and nothing else: the page as built is the page.
      keep(built);
      trail = undefined;
    } else {
      const section = all?.sectionBySlug(found.slug);
      if (!all || !section) return;
      setMeta(all.sectionTitle(section), all.sectionDescription(section), `/${path}`);
      main.innerHTML = all.categoryHtml(section, all.lookup);
      trail = [[section.title]];
    }
  }
  afterRoute(path, trail);
  if (!location.hash) window.scrollTo(0, 0);
}

/**
 * The page for an address the site does not have: the markup 404.html holds (notFoundHtml), then, in its marked
 * part, what only the browser can work out from the address.
 */
function renderNotFoundPage(path: string, all: Awaited<ReturnType<typeof catalogue>>) {
  setMeta(NOT_FOUND_TITLE, HOME_DESCRIPTION, `/${path}`, null);
  main.innerHTML = notFoundHtml();
  // A mistyped address (/json-formater) most often means a tool with a near name: offer the closest few.
  const near = all.rankScored(path.replace(/[-_/.]+/g, ' ').trim(), 5).map((match) => match.entry);
  if (near.length) {
    main.querySelector('.near')!.append(h('p', { textContent: 'Did you mean one of these?' }),
      h('ul', { className: 'near-list' }, ...near.map((entry) => h('li', {}, h('a', { href: `/${entry.id}`, textContent: entry.name }), ` · ${snippet(entry.description)}`))));
  }
  afterRoute(path, [['Not found']]);
}

/** The same page for a tool or an app that is listed and whose code does not hold it. */
async function missing(path: string, current: () => boolean): Promise<void> {
  const all = await listOfPages(current);
  if (all && current()) renderNotFoundPage(path, all);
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
// Back, forward, and a link within the page: only a change of address draws a page.
addEventListener('popstate', () => { if (address() !== drawnFor) void route(); });

setNavigator(go);
initTheme(document.getElementById('theme-btn') as HTMLButtonElement | null);
initShell();
initPalette(document.getElementById('search-trigger'));
// The catalogue is asked for once the page the site was opened at is drawn, so it never holds that page's own code
// up; after it, the short list of the apps' files. The service worker that keeps used pages for offline use
// (offline.ts) is registered once the page is drawn too.
void route().finally(() => {
  startOffline();
  fetchWhenIdle(() => void appFiles().catch(() => undefined));
});
