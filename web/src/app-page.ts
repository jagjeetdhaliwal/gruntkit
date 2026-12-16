// A browser app's page: the heading block, the frame the app draws itself in, and what the page says under it. It
// shares the heading with a tool's page (page-head.ts) and nothing else, so an app's page is ready on this file, the
// app's own code and the script every page starts with.
import type { Alias } from '../../src/aliases.ts';
import type { WebApp } from './apps/types.ts';
import type { PageParts } from './built-page.ts';
import { h } from './dom.ts';
import { appFactsHtml } from './app-facts.ts';
import { appNotesHtml } from './app-notices.ts';
import { reloadIfNewBuild } from './new-build.ts';
import { header, shared } from './page-head.ts';
import { carriedTables, tablesHtml } from './views.ts';

export async function renderApp(main: HTMLElement, app: WebApp, alias: Alias | undefined, current: () => boolean, parts: PageParts, details?: HTMLElement): Promise<(() => void) | void> {
  const pageId = alias?.id ?? app.id;
  const name = alias?.name ?? app.name;
  const root = h('div', { className: 'app' });
  main.replaceChildren(
    header(pageId, name, parts,
      alias ? h('p', { className: 'note' }, 'This opens the ', h('a', { href: `/${app.id}`, textContent: app.name }), '.') : ''),
    h('div', { className: 'app-frame' }, root),
    shared(appNotesHtml(app.id)),
    // What the app does, its keys and files, what it keeps and whether it works offline, as the built page says it.
    shared(appFactsHtml(app)),
    // The tables of the tool whose answers this page shows (Alias.shows), from what its built section carries.
    shared(tablesHtml(carriedTables(details?.dataset.tables))),
    h('section', { className: 'tool-more' }, shared(parts.related), shared(parts.presets)),
    details ?? '',
  );
  try {
    const cleanup = await app.mount(root, alias?.preset);
    // If the visitor left while the app was loading, stop it straight away.
    if (!current()) { cleanup?.(); return; }
    return cleanup;
  } catch {
    // An app that fetches more of its code as it starts meets a newer build the same way (new-build.ts).
    if (current() && !(await reloadIfNewBuild()) && current()) root.replaceChildren(h('p', { className: 'note', attrs: { role: 'alert' }, textContent: 'This app could not be loaded. Check your connection and reload the page.' }));
  }
}
