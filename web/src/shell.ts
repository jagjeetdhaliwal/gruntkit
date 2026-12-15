// The frame around every page: the sidebar (collapsible, and a slide-in menu on
// phones), the breadcrumb in the top bar, and the favourites listed in the sidebar.
import type { Trail } from './built-page.ts';
import { catalogue, whenKnown } from './catalogue-load.ts';
import { h } from './dom.ts';
import { CHANGED, KEYS, favourites, readSetting, writeSetting } from './storage.ts';
import { crumbHtml } from './views.ts';

const root = document.documentElement;
const sidebar = document.getElementById('sidebar')!;
const nav = document.getElementById('side-nav')!;
const collapse = document.getElementById('side-collapse') as HTMLButtonElement | null;
const menu = document.getElementById('menu-btn') as HTMLButtonElement | null;
const crumb = document.getElementById('crumb');
const phone = matchMedia('(max-width: 860px)');

/** The starred tools under "Favourites", by name. The names are the catalogue's, so a visitor with none starred never waits for it here. */
function drawFavourites(): void {
  const list = document.getElementById('side-favs');
  if (!list) return;
  list.setAttribute('aria-label', 'Favourite tools');
  if (favourites().length === 0) {
    list.replaceChildren();
    list.hidden = true;
    return;
  }
  whenKnown(({ lookup }) => {
    const ids = favourites().filter((id) => lookup(id)).slice(0, 8);
    list.replaceChildren(...ids.map((id) => h('li', {}, h('a', { href: `/${id}`, className: 'side-fav' },
      h('span', { className: 'fav-star', attrs: { 'aria-hidden': 'true' }, textContent: '★' }), h('span', { className: 'side-label', textContent: lookup(id)!.name })))));
    list.hidden = ids.length === 0;
  });
}

function applyCollapsed(): void {
  const collapsed = readSetting(KEYS.sidebar) === 'collapsed';
  if (collapsed) root.dataset.sidebar = 'collapsed';
  else delete root.dataset.sidebar;
  if (collapse) {
    collapse.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
    collapse.setAttribute('aria-expanded', String(!collapsed));
    collapse.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  }
}

/** Everything a phone menu covers: made inert while the menu is open, so Tab stays in the menu and its button. */
const covered = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.page > :not(.top), .top > :not(#menu-btn)')];

function setMenu(open: boolean): void {
  root.classList.toggle('menu-open', open);
  menu?.setAttribute('aria-expanded', String(open));
  if (phone.matches) sidebar.inert = !open;
  for (const element of covered()) element.inert = open && phone.matches;
  // The drawer is still hidden in this frame (it slides in), and a hidden link cannot take focus.
  if (open) requestAnimationFrame(() => requestAnimationFrame(() => sidebar.querySelector<HTMLElement>('a')?.focus()));
}

/** In the open phone menu, Tab goes round the menu's links and the menu button, as in a dialog. */
function keepFocusInMenu(event: KeyboardEvent): void {
  if (event.key !== 'Tab' || !root.classList.contains('menu-open') || !menu) return;
  const links = [...sidebar.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')].filter((element) => element.offsetParent !== null);
  const ring = [menu, ...links];
  const at = ring.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  const next = (at + (event.shiftKey ? -1 : 1) + ring.length) % ring.length;
  event.preventDefault();
  ring[next]!.focus();
}

export function initShell(): void {
  // The pre-built pages already carry the sidebar and the number of tools on the search button; a page served by
  // Vite in development carries neither, and gets them when the catalogue arrives (the first page waits for it too).
  if (!nav.querySelector('a')) {
    void catalogue().then(({ sidebarHtml, totalCount }) => {
      nav.innerHTML = sidebarHtml();
      const trigger = document.querySelector('#search-trigger .search-label');
      if (trigger) trigger.textContent = `Search ${totalCount()} tools`;
      drawFavourites();
    }, () => undefined);
  }
  drawFavourites();
  applyCollapsed();
  collapse?.addEventListener('click', () => writeSetting(KEYS.sidebar, readSetting(KEYS.sidebar) === 'collapsed' ? null : 'collapsed'));
  initSideTips();
  addEventListener(CHANGED, () => { drawFavourites(); applyCollapsed(); });

  menu?.addEventListener('click', () => setMenu(!root.classList.contains('menu-open')));
  document.getElementById('menu-scrim')?.addEventListener('click', () => setMenu(false));
  addEventListener('keydown', keepFocusInMenu);
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && root.classList.contains('menu-open')) {
      setMenu(false);
      menu?.focus();
    }
  });
  const fit = () => { sidebar.inert = phone.matches && !root.classList.contains('menu-open'); };
  phone.addEventListener('change', () => { if (root.classList.contains('menu-open')) setMenu(false); fit(); });
  fit();
}

/**
 * After each navigation: close the phone menu, mark the current link, set the breadcrumb. With no trail the
 * breadcrumb stays as it is: a page taken over as built (main.ts) has its own drawn already.
 */
export function afterRoute(path: string, trail: Trail | undefined): void {
  if (root.classList.contains('menu-open')) setMenu(false);
  for (const link of document.querySelectorAll<HTMLAnchorElement>('#side-nav a')) {
    if (link.getAttribute('href') === `/${path}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (crumb && trail) crumb.innerHTML = crumbHtml(trail);
}

/**
 * Collapsed to icons, the sidebar names each icon in a tooltip on hover and on
 * keyboard focus. It is a fixed element so the sidebar's scrolling cannot clip it.
 */
function initSideTips(): void {
  const side = document.getElementById('sidebar');
  if (!side) return;
  const tip = document.createElement('div');
  tip.className = 'side-tip';
  tip.setAttribute('aria-hidden', 'true'); // Each link already has its name as text for screen readers.
  tip.hidden = true;
  document.body.append(tip);
  const show = (target: EventTarget | null) => {
    const anchor = (target as Element | null)?.closest?.('[data-tip]');
    if (!anchor || !side.contains(anchor) || document.documentElement.dataset.sidebar !== 'collapsed') return hide();
    const box = anchor.getBoundingClientRect();
    tip.textContent = anchor.getAttribute('data-tip');
    tip.style.left = `${box.right + 10}px`;
    tip.style.top = `${box.top + box.height / 2}px`;
    tip.hidden = false;
  };
  const hide = () => { tip.hidden = true; };
  side.addEventListener('pointerover', (event) => show(event.target));
  side.addEventListener('pointerleave', hide);
  side.addEventListener('focusin', (event) => { if ((event.target as Element).matches(':focus-visible')) show(event.target); });
  side.addEventListener('focusout', hide);
  side.addEventListener('scroll', hide);
  addEventListener('keydown', (event) => { if (event.key === 'Escape') hide(); });
}
