// The part of a built page that only the build can make: its section of worked examples, formats, limits and
// options (#details), which also carries what the page's example and its conversion table are drawn from
// (scripts/prerender.ts runs the tool for them). A page opened at its own address has it in the document. A page
// reached by a link inside the site is drawn here, from the tool's code and the list of pages, so its section is
// read from the HTML built for it: one small fetch beside the tool's code, and the page then says what it says
// when opened directly.

/** The section in the document the site was opened at, read before the page is redrawn. */
const opened = typeof document === 'object' ? document.getElementById('details') : null;
/** The address that document was served at. Its HTML is the document: the page's section is in it, or the page has none. */
const openedAt = typeof location === 'object' ? addressOf(location.pathname) : undefined;

/** An address as the router (main.ts) reads it: without the slashes around it. */
function addressOf(pathname: string): string {
  return decodeURIComponent(pathname).replace(/^\/+|\/+$/g, '');
}

/** How many pages' sections are kept: enough for going back and forward, without holding every page visited. */
const KEPT = 24;
const kept = new Map<string, Promise<HTMLElement | undefined>>();

/** The section in the HTML of a built page, when that page was built for `path`. */
export function detailsIn(html: string, path: string): HTMLElement | undefined {
  const found = new DOMParser().parseFromString(html, 'text/html').getElementById('details');
  return found && found.dataset.path === path ? document.adoptNode(found) : undefined;
}

async function fetched(path: string): Promise<HTMLElement | undefined> {
  const response = await fetch(`/${path}`, { headers: { accept: 'text/html' } });
  // An address the site has no page for answers with the "not found" page, which carries no section.
  return response.ok ? detailsIn(await response.text(), path) : undefined;
}

/**
 * The section the page at `path` was built with, or nothing when the page has none or it cannot be fetched (the
 * page is then drawn without it, and the next visit asks again). Never rejects.
 */
export function detailsOf(path: string): Promise<HTMLElement | undefined> {
  if (opened && opened.dataset.path === path) return Promise.resolve(opened);
  // A page opened at its own address with no section in it (most app pages) has none: its HTML is not asked for again.
  if (path === openedAt) return Promise.resolve(undefined);
  const known = kept.get(path);
  if (known) return known;
  const asked = fetched(path).catch(() => {
    kept.delete(path);
    return undefined;
  });
  kept.set(path, asked);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return asked;
}
