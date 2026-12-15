// What only the build knows about a page, read from the HTML built for it. Two things:
//
// - its section of worked examples, formats, limits and options (#details), which also carries what the page's
//   example and its conversion table are drawn from (scripts/prerender.ts runs the tool for them);
// - its canonical address: a page under another name for a tool is its own page only when it shows something the
//   tool's page does not, which the build finds out by running both (see `ownPage` in scripts/prerender.ts).
//
// A page opened at its own address has both in the document. A page reached by a link inside the site is drawn
// from the tool's code and the list of pages, so both are read from the HTML built for it: one small fetch beside
// the tool's code, and the page then says what it says when opened directly.

/** What a built page says that only the build could work out. */
export interface Built {
  /** The section of worked examples; none when the page has none or its HTML could not be fetched. */
  details?: HTMLElement;
  /** The page's canonical address as a path ("/json-format"); none when its HTML could not be fetched. */
  canonical?: string;
}

/** An address as the router (main.ts) reads it: without the slashes around it. */
function addressOf(pathname: string): string {
  return decodeURIComponent(pathname).replace(/^\/+|\/+$/g, '');
}

/** The canonical address a document names, as a path. */
function canonicalIn(doc: Document): string | undefined {
  const href = doc.querySelector('link[rel="canonical"]')?.getAttribute('href');
  if (!href) return undefined;
  try {
    return new URL(href).pathname;
  } catch {
    return undefined;
  }
}

/** The section in the HTML of a built page, when that page was built for `path`. */
export function detailsIn(doc: Document, path: string): HTMLElement | undefined {
  const found = doc.getElementById('details');
  return found && found.dataset.path === path ? found : undefined;
}

/** The document the site was opened at, read before the page is redrawn: the address it was served at, and what it says. */
const openedAt = typeof location === 'object' ? addressOf(location.pathname) : undefined;
const opened: Built = typeof document === 'object' && openedAt !== undefined
  ? { details: detailsIn(document, openedAt), canonical: canonicalIn(document) }
  : {};

/** How many pages are kept: enough for going back and forward, without holding every page visited. */
const KEPT = 24;
const kept = new Map<string, Promise<Built>>();

async function fetched(path: string): Promise<Built> {
  const response = await fetch(`/${path}`, { headers: { accept: 'text/html' } });
  // An address the site has no page for answers with the "not found" page, which says nothing of this one.
  if (!response.ok) return {};
  const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
  const details = detailsIn(doc, path);
  return { details: details && document.adoptNode(details), canonical: canonicalIn(doc) };
}

/**
 * What the page at `path` was built with. Nothing when its HTML cannot be fetched: the page is then drawn without
 * its examples and the router falls back on its own rule for the canonical address, and the next visit asks again.
 * Never rejects.
 */
export function builtOf(path: string): Promise<Built> {
  if (path === openedAt) return Promise.resolve(opened);
  const known = kept.get(path);
  if (known) return known;
  const asked = fetched(path).catch((): Built => {
    kept.delete(path);
    return {};
  });
  kept.set(path, asked);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return asked;
}
