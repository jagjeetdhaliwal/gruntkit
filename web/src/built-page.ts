// What a page built ahead of time (scripts/prerender.ts) carries for the script that takes it over, so that a
// visitor who opens the site at a tool's page gets the tool without the list of every other page arriving first.
//
// Two things. On the page's wrapper, what the page is: which tool, app or section, which file holds the tool's or
// the app's code, and the other name the page goes by, if it has one (saidAttribute writes it). And in the page
// itself, the parts that name other pages: the intro with their ids as links, "Also called", Related and Presets
// (PageParts). The build draws those with pageParts (catalogue-views.ts). The browser lifts them out of the page as
// they stand (foundIn); it draws them itself, with the same pageParts, only for a page reached from another page
// (pageAt in catalogue.ts), by which time the list of every page is there or on its way.
import type { Alias } from '../../src/aliases.ts';

/** A breadcrumb after "Home": each part's label, and where it leads unless it is the page itself. */
export type Trail = [label: string, href?: string][];

/** What a built page says it is. `id` is the page's own address, so a page served at another address is not believed. */
export type Said = { id: string } & (
  | { tool: string; /** The file of src/tools/ with the tool's code (loaders.ts). */ group: string; alias?: Alias }
  | { app: string; /** The file of web/src/apps/ with the app's code (app-files.ts). */ file: string; alias?: Alias }
  | { section: string }
);

/** The parts of a tool's or app's page that name other pages, each as the markup of one element, or '' when the page has none. */
export interface PageParts {
  /** The intro, with the ids of other pages in it as links. */
  lede: string;
  alsoCalled: string;
  related: string;
  presets: string;
}

/** An alias as a page carries it: without its search words, which only search reads. */
export const carriedAlias = ({ keywords: _searchWords, ...alias }: Alias): Alias => alias;

/** The value of the wrapper's data-page attribute. */
export const saidAttribute = (said: Said): string => JSON.stringify(said);

/**
 * What stands at an address, as the router (main.ts) needs it: a tool or an app with the other name its page goes
 * by and the parts that name other pages, or a section. `trail` is the breadcrumb; a page built ahead of time has
 * its own already drawn, and gives none.
 */
export type Found =
  | { kind: 'tool'; id: string; group: string; alias?: Alias; parts: PageParts; trail?: Trail }
  | { kind: 'app'; id: string; file: string; alias?: Alias; parts: PageParts; trail?: Trail }
  | { kind: 'section'; slug: string };

/** What the built page in `built` holds, when it was built for the address `path` and says what it is. */
export function foundIn(built: HTMLElement, path: string): Found | undefined {
  let said: Said | null;
  try {
    said = JSON.parse(built.dataset.page ?? 'null') as Said | null;
  } catch {
    return undefined;
  }
  if (!said || said.id !== path) return undefined;
  if ('section' in said) return { kind: 'section', slug: said.section };
  const part = (selector: string) => built.querySelector(selector)?.outerHTML ?? '';
  const parts: PageParts = { lede: part('.tool-intro > .lede'), alsoCalled: part('.tool-intro > .also-called'), related: part('.tool-more > .related'), presets: part('.tool-more > .presets') };
  return 'tool' in said ? { kind: 'tool', id: said.tool, group: said.group, alias: said.alias, parts } : { kind: 'app', id: said.app, file: said.file, alias: said.alias, parts };
}
