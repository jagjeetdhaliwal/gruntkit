// A search field with a list of matches under it: the home page's hero box and the
// ⌘K palette. It follows the ARIA combobox pattern: the input keeps focus, the
// arrow keys move the active option (aria-activedescendant), Enter opens it.
// Ranking is src/search.ts, the same as the CLI's, with recently used tools nudged up.
import { searchTools } from '../../src/search.ts';
import { COMMON_JOBS, placeOf } from '../../src/taxonomy.ts';
import { h, navigate } from './dom.ts';
import { entries, lookup } from './entries.ts';
import { RECENT_LIMIT, recent } from './storage.ts';
import type { Entry } from './views.ts';

export const ASK_ID = '__ask';

export interface BoxOptions {
  input: HTMLInputElement;
  list: HTMLUListElement;
  /** Shown when there is something in the list. */
  panel?: HTMLElement;
  limit: number;
  /** What to show for an empty query; nothing when absent. */
  empty?: () => Entry[];
  /** The visitor chose "Ask AI". */
  onAsk: (query: string) => void;
  /** Called after a tool is opened. */
  onOpen?: () => void;
}

export function rank(query: string, limit: number): Entry[] {
  const order = new Map(recent().map((item, i) => [item.id, i]));
  return searchTools(entries, query, {
    limit,
    boost: (id) => {
      const at = order.get(id);
      return at === undefined ? 0 : 1.5 * (1 - at / RECENT_LIMIT);
    },
  });
}

/** Recently used pages, else the common jobs: what a palette shows before typing. */
export const starters = (): Entry[] => {
  const seen = recent().map((item) => lookup(item.id)).filter((entry): entry is Entry => Boolean(entry));
  return (seen.length ? seen : COMMON_JOBS.map((job) => lookup(job.id)).filter((entry): entry is Entry => Boolean(entry))).slice(0, 6);
};

const glyphOf = (entry: Entry) => placeOf(entry.target ?? entry.id)?.section.glyph ?? '';

let boxes = 0;

export function searchBox(options: BoxOptions) {
  const { input, list, panel, limit } = options;
  const prefix = `sb${++boxes}`;
  let items: Entry[] = [];
  let active = -1;
  const announce = h('div', { className: 'vh', attrs: { 'aria-live': 'polite' } });
  list.after(announce);

  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', list.id);
  list.setAttribute('role', 'listbox');

  const options_ = () => [...list.querySelectorAll<HTMLElement>('[role="option"]')];

  function setActive(index: number) {
    const all = options_();
    active = all.length === 0 ? -1 : (index + all.length) % all.length;
    all.forEach((el, i) => el.setAttribute('aria-selected', String(i === active)));
    const current = all[active];
    if (current) {
      input.setAttribute('aria-activedescendant', current.id);
      current.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  function render() {
    const query = input.value.trim();
    items = query ? rank(query, limit) : (options.empty?.() ?? []);
    const rows = items.map((entry, i) => h('li', { id: `${prefix}-${i}`, className: 'result', attrs: { role: 'option', 'aria-selected': 'false' }, dataset: { id: entry.id } },
      h('span', { className: 'r-glyph', textContent: glyphOf(entry), attrs: { 'aria-hidden': 'true' } }),
      h('span', { className: 'r-text' }, h('span', { className: 'r-name', textContent: entry.name }), h('span', { className: 'r-desc', textContent: ` ${entry.description}` })),
      h('span', { className: 'tid', textContent: entry.id }),
    ));
    if (query) {
      rows.push(h('li', { id: `${prefix}-ask`, className: 'result ask-row', attrs: { role: 'option', 'aria-selected': 'false' }, dataset: { id: ASK_ID } },
        h('span', { className: 'r-glyph accent', textContent: '✦', attrs: { 'aria-hidden': 'true' } }),
        h('span', { className: 'r-text' }, h('span', { className: 'r-name', textContent: 'Ask AI to pick a tool' })),
        h('span', { className: 'r-note', textContent: 'sends your words to Cloudflare, never files' }),
      ));
    }
    list.replaceChildren(...rows);
    const open = rows.length > 0;
    input.setAttribute('aria-expanded', String(open));
    if (panel) panel.hidden = !open;
    setActive(query && items.length ? 0 : -1);
    announce.textContent = query ? (items.length ? `${items.length} matching tool${items.length === 1 ? '' : 's'}.` : 'No tool matches. Ask AI is the only option.') : '';
  }

  function choose(index: number) {
    const el = options_()[index];
    const id = el?.dataset.id;
    if (!id) return;
    if (id === ASK_ID) {
      options.onAsk(input.value.trim());
      return;
    }
    options.onOpen?.();
    navigate(`/${id}`);
  }

  input.addEventListener('input', render);
  input.addEventListener('keydown', (event) => {
    const count = options_().length;
    if (event.key === 'ArrowDown' && count) { event.preventDefault(); setActive(active + 1); }
    else if (event.key === 'ArrowUp' && count) { event.preventDefault(); setActive(active - 1); }
    else if (event.key === 'Home' && count && event.ctrlKey) { event.preventDefault(); setActive(0); }
    else if (event.key === 'End' && count && event.ctrlKey) { event.preventDefault(); setActive(count - 1); }
    else if (event.key === 'Enter') {
      event.preventDefault();
      if (event.isComposing) return;
      if (active >= 0) choose(active);
      else if (input.value.trim()) choose(count - 1); // Only "Ask AI" is left.
    }
  });
  // Clicking an option must not take focus away from the input first.
  list.addEventListener('mousedown', (event) => event.preventDefault());
  list.addEventListener('click', (event) => {
    const option = (event.target as Element).closest<HTMLElement>('[role="option"]');
    if (option) choose(options_().indexOf(option));
  });
  list.addEventListener('mousemove', (event) => {
    const option = (event.target as Element).closest<HTMLElement>('[role="option"]');
    const index = option ? options_().indexOf(option) : -1;
    if (index >= 0 && index !== active) setActive(index);
  });

  return {
    render,
    /** Open the active option (the hero's Go button). */
    submit: () => {
      if (active >= 0) choose(active);
      else if (input.value.trim()) choose(options_().length - 1);
    },
    items: () => items,
  };
}
