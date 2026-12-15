// The catalogue: what the site knows about every page (the name, description and search words of each tool, app
// and alias; the sections and their groups), the ranking for search, and the markup drawn from them. It is most of
// the script the site's own pages are made of, and a visitor who opens the site at one tool's page needs none of it
// to use that tool: the page as built already says everything it has to say about the pages around it
// (built-page.ts). So it is one file of its own, which catalogue-load.ts fetches once that first page is drawn, or
// sooner when something asks for it: a search, a link to another page, the home page's lists.
//
// The modules it is made of (src/aliases.ts, src/taxonomy.ts, src/search.ts, entries.ts, related.ts,
// catalogue-views.ts, search-rank.ts) are imported here and by each other, and by no other part of the site: a
// plain import of one of them from the script a page starts with, or from a tool's page, would put the whole list
// back in front of every first visit. test/browser/site.spec.ts holds a tool page to that.
import { getAlias } from '../../src/aliases.ts';
import { placeOf, sectionBySlug } from '../../src/taxonomy.ts';
import type { Found, Trail } from './built-page.ts';
import { pageParts } from './catalogue-views.ts';
import { appFileOf, groupOf, lookup } from './entries.ts';

export { typedWords, weakMatches } from '../../src/search.ts';
export { sectionBySlug } from '../../src/taxonomy.ts';
export { categoryHtml, homeHtml, homeTitle, sectionDescription, sectionTitle, sidebarHtml, totalCount } from './catalogue-views.ts';
export { lookup } from './entries.ts';
export { byWords, glyphOf, rankScored, starters } from './search-rank.ts';

/** Breadcrumb for a tool, app or alias: its section, then its name. */
function trailFor(id: string, name: string): Trail {
  const section = placeOf(id)?.section;
  return section ? [[section.title, `/${section.slug}`], [name]] : [[name]];
}

/**
 * What stands at an address: a tool or an app, under its own id or another name, or a section; undefined when the
 * site has no such page. What foundIn (built-page.ts) reads out of a page built ahead of time, this works out for
 * any page, with the same functions the build used.
 */
export function pageAt(path: string): Found | undefined {
  const alias = getAlias(path);
  const id = alias ? alias.target : path;
  const entry = lookup(id);
  const group = groupOf(id);
  const file = appFileOf(id);
  // An alias says which it stands for: a tool, or (with `app`) a browser app.
  const kind = entry?.kind === 'tool' && group && !alias?.app ? 'tool' : entry?.kind === 'app' && file && (!alias || alias.app) ? 'app' : undefined;
  if (entry && kind) {
    const parts = pageParts(path, alias?.blurb ?? entry.description, id, lookup);
    const trail = trailFor(id, alias?.name ?? entry.name);
    return kind === 'tool' ? { kind, id, group: group!, alias, parts, trail } : { kind, id, file: file!, alias, parts, trail };
  }
  return sectionBySlug(path) ? { kind: 'section', slug: path } : undefined;
}
