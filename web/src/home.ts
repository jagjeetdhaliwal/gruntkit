// The home page: the markup comes from catalogue-views.ts (shared with the pre-built page) and is in <main> already,
// as built or as main.ts drew it; this adds the live parts: the hero search, the drop box and the two lists kept in
// this browser (recently used and favourites). The search and the names in the lists are the catalogue's, which is
// asked for at once (catalogue-load.ts); the page built ahead of time shows both lists empty until it is here.
import { catalogue, known } from './catalogue-load.ts';
import { h } from './dom.ts';
import { initDrop } from './drop.ts';
import { searchBox } from './search-box.ts';
import { CHANGED, clearRecent, favourites, recent, removeRecent } from './storage.ts';
import type { Lookup } from './views.ts';

/** "Today", "Yesterday", a weekday within the week, else a date. */
export function when(at: number, now = Date.now()): string {
  const day = (time: number) => Math.floor((time - new Date(time).getTimezoneOffset() * 60_000) / 86_400_000);
  const days = day(now) - day(at);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  const date = new Date(at);
  if (days < 7) return date.toLocaleDateString(undefined, { weekday: 'long' });
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function fillRecent(list: HTMLElement, clear: HTMLButtonElement, lookup: Lookup): void {
  const items = recent().filter((item) => lookup(item.id)).slice(0, 5);
  clear.hidden = items.length === 0;
  if (items.length === 0) {
    list.replaceChildren(h('li', { className: 'empty-row', textContent: 'Tools you open appear here.' }));
    return;
  }
  list.replaceChildren(...items.map((item) => {
    const entry = lookup(item.id)!;
    const remove = h('button', { type: 'button', className: 'x-btn', textContent: '×', attrs: { 'aria-label': `Remove ${entry.name} from recent` } });
    remove.addEventListener('click', () => removeRecent(item.id));
    return h('li', { className: 'row' },
      h('a', { href: `/${item.id}`, className: 'row-link' }, h('span', { className: 'row-name', textContent: entry.name }), h('span', { className: 'small', textContent: when(item.at) })),
      remove);
  }));
}

export function favouriteRows(list: HTMLElement, lookup: Lookup, limit = 6): void {
  const ids = favourites().filter((id) => lookup(id)).slice(0, limit);
  if (ids.length === 0) {
    list.replaceChildren(h('li', { className: 'empty-row', textContent: 'No favourites yet.' }));
    return;
  }
  list.replaceChildren(...ids.map((id) => h('li', { className: 'row' },
    h('a', { href: `/${id}`, className: 'row-link' },
      h('span', { className: 'fav-star', attrs: { 'aria-hidden': 'true' }, textContent: '★' }),
      h('span', { className: 'row-name', textContent: lookup(id)!.name }),
      h('span', { className: 'tid dim', textContent: id })))));
}

export function renderHome(main: HTMLElement): () => void {
  const input = main.querySelector<HTMLInputElement>('#ask')!;
  const box = searchBox({
    input,
    list: main.querySelector<HTMLUListElement>('#ask-list')!,
    panel: main.querySelector<HTMLElement>('#ask-results')!,
    limit: 5,
  });
  main.querySelector('#ask-form')!.addEventListener('submit', (event) => {
    event.preventDefault();
    box.submit();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && input.value) { input.value = ''; box.render(); }
  });
  // The list closes when focus leaves the search (another field, the ⌘K palette, a
  // click elsewhere) and comes back with the same matches on return. Pressing on the
  // list keeps focus in the box, so choosing a row with the mouse still works.
  const form = main.querySelector<HTMLFormElement>('#ask-form')!;
  const panel = main.querySelector<HTMLElement>('#ask-results')!;
  panel.addEventListener('mousedown', (event) => event.preventDefault());
  form.addEventListener('focusout', (event) => {
    if (event.relatedTarget instanceof Node && form.contains(event.relatedTarget)) return;
    panel.hidden = true;
    input.setAttribute('aria-expanded', 'false');
  });
  input.addEventListener('focus', () => { if (input.value.trim()) box.render(); });

  const stopDrop = initDrop(main.querySelector<HTMLElement>('#drop')!);

  const recentList = main.querySelector<HTMLElement>('#recent-list')!;
  const clear = main.querySelector<HTMLButtonElement>('#recent-clear')!;
  clear.addEventListener('click', () => clearRecent());
  const favList = main.querySelector<HTMLElement>('#fav-list')!;
  const redraw = () => {
    const all = known();
    if (!all) return;
    fillRecent(recentList, clear, all.lookup);
    favouriteRows(favList, all.lookup);
  };
  redraw();
  let left = false;
  if (!known()) void catalogue().then(() => { if (!left) redraw(); }, () => undefined);
  addEventListener(CHANGED, redraw);
  return () => {
    left = true;
    removeEventListener(CHANGED, redraw);
    box.stop();
    stopDrop();
  };
}
