// A page whose code did not arrive may be one the site has moved on from: the host serves only the newest build's
// /assets/, so a page from the build before it (a tab left open over a deploy, or a page fetched seconds before one)
// asks for files that are gone. Then the page is loaded again, once, from the new build. Otherwise (offline, or the
// same build) the caller says plainly that the code could not be loaded.

/** The script every page of a build starts with, as the HTML names it: its name changes with each build. */
export function entryScriptIn(html: string): string | undefined {
  return /<script type="module"[^>]*\bsrc="([^"]+)"/.exec(html)?.[1];
}

/** Set in the history entry of a page loaded again for this, so it is done once and never in a loop. */
const MARK = 'gruntkitNewBuild';

/**
 * Asks the network for this page's HTML; when it names another start script than the one running, a newer build is
 * live, and the page is loaded again. Resolves true when it is being loaded again.
 */
export async function reloadIfNewBuild(): Promise<boolean> {
  const state: unknown = history.state;
  if (state && typeof state === 'object' && MARK in state) return false;
  const running = document.querySelector('script[type="module"][src]')?.getAttribute('src') ?? undefined;
  if (!running) return false;
  let served: string | undefined;
  try {
    const response = await fetch(location.pathname, { headers: { Accept: 'text/html' }, cache: 'no-store' });
    if (!response.ok) return false;
    served = entryScriptIn(await response.text());
  } catch {
    return false;
  }
  if (!served || served === running) return false;
  history.replaceState({ ...(state && typeof state === 'object' ? state : {}), [MARK]: true }, '');
  location.reload();
  return true;
}
