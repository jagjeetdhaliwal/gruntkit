// The heading block of a tool's page and of an app's: the name, the intro, "Also called", and the buttons that star
// the page and share its address. A file of its own because both pages draw it: an app's page (app-page.ts) then
// needs none of the form and result code a tool's page is made of (tool-page.ts).
import type { PageParts } from './built-page.ts';
import { copyText, h, namedPageTitle, type Child } from './dom.ts';
import { CHANGED, isFavourite, toggleFavourite } from './storage.ts';
import { ICONS } from './views.ts';

function starButton(pageId: string, name: string): HTMLButtonElement {
  const button = h('button', { type: 'button', className: 'btn star-btn' });
  let painted = false;
  const paint = () => {
    // The listener goes once the page that held the button is gone.
    if (painted && !button.isConnected) { removeEventListener(CHANGED, paint); return; }
    painted = true;
    const on = isFavourite(pageId);
    button.setAttribute('aria-pressed', String(on));
    button.innerHTML = ICONS.star;
    button.append(on ? 'In favourites' : 'Add to favourites');
    button.title = on ? `Remove ${name} from favourites` : `Add ${name} to favourites`;
  };
  paint();
  button.addEventListener('click', () => toggleFavourite(pageId));
  addEventListener(CHANGED, paint);
  return button;
}

function shareButton(): HTMLButtonElement {
  const button = h('button', { type: 'button', className: 'btn', textContent: 'Share link' });
  button.addEventListener('click', async () => {
    const url = location.origin + location.pathname;
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      // The page's own name with the site's ("Merge PDFs · Gruntkit"). document.title is the longer line written for
      // search results ("Merge PDFs Online – Free, No Upload · Gruntkit"), and a running timer puts its count in it.
      try { await navigator.share({ title: namedPageTitle(), url }); return; } catch { /* fall back to copying */ }
    }
    void copyText(url, button);
  });
  return button;
}

/** Markup the pre-built page shares (views.ts), as nodes: what the page shows is then the same before and after this script runs. */
export function shared(html: string): DocumentFragment | '' {
  if (!html) return '';
  const holder = document.createElement('template');
  holder.innerHTML = html;
  return holder.content;
}
/** The same, for markup that is one element the page goes on to change. */
export function sharedElement(html: string): HTMLElement {
  const holder = document.createElement('template');
  holder.innerHTML = html;
  return holder.content.firstElementChild as HTMLElement;
}

/**
 * The page's heading block. A <div>, as scripts/prerender.ts writes it: the markdown version of a page leaves out
 * <header>. The intro (with the page ids it mentions as links) and the "Also called" line are the page's parts.
 */
export function header(pageId: string, name: string, parts: PageParts, note: Child): HTMLElement {
  return h('div', { className: 'tool-head' },
    h('div', { className: 'tool-intro' }, h('h1', { className: 'tool-title', textContent: name }), shared(parts.lede), shared(parts.alsoCalled), note),
    h('div', { className: 'tool-actions' }, starButton(pageId, name), shareButton()));
}
