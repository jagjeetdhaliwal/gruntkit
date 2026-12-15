// /favourites: the starred tools, to reorder, remove, and carry to another browser
// as a small JSON file. Loaded only when the page is opened.
import { h } from './dom.ts';
import { CHANGED, favourites, setFavourites } from './storage.ts';
import { PERSONAL_PAGES, type Lookup } from './views.ts';

const FORMAT = 'gruntkit-favourites';

/** Read an exported file: the current format, or a bare list of ids. `lookup` is the catalogue's: an id the site has no page for is left out. */
export function parseFavourites(text: string, lookup: Lookup): string[] {
  const value: unknown = JSON.parse(text);
  const list = Array.isArray(value) ? value : (value as { format?: string; favourites?: unknown }).format === FORMAT ? (value as { favourites: unknown }).favourites : null;
  if (!Array.isArray(list)) throw new Error('This is not a Gruntkit favourites file. Choose the gruntkit-favourites.json you saved with “Export as a file”.');
  return list.filter((id): id is string => typeof id === 'string' && lookup(id) !== undefined);
}

export function renderManage(main: HTMLElement, lookup: Lookup): () => void {
  const list = h('ol', { className: 'manage-list' });
  const message = h('p', { className: 'small', attrs: { 'aria-live': 'polite' } });
  const say = (text: string) => { message.textContent = text; };

  function move(index: number, by: number) {
    const ids = favourites();
    const to = index + by;
    if (to < 0 || to >= ids.length) return;
    [ids[index], ids[to]] = [ids[to]!, ids[index]!];
    setFavourites(ids);
    // Keep focus on the same button of the moved tool.
    list.querySelectorAll<HTMLButtonElement>(`[data-move="${by}"]`)[to]?.focus();
    say(`Moved ${lookup(ids[to]!)?.name ?? ids[to]} to position ${to + 1}.`);
  }

  const draw = () => {
    const ids = favourites().filter((id) => lookup(id));
    exportButton.disabled = ids.length === 0;
    if (ids.length === 0) {
      list.replaceChildren(h('li', { className: 'empty-row', textContent: 'No favourites yet. Open a tool and press “Add to favourites”.' }));
      return;
    }
    list.replaceChildren(...ids.map((id, i) => {
      const entry = lookup(id)!;
      const up = h('button', { type: 'button', className: 'icon-btn small-btn', textContent: '↑', disabled: i === 0, dataset: { move: '-1' }, attrs: { 'aria-label': `Move ${entry.name} up` } });
      const down = h('button', { type: 'button', className: 'icon-btn small-btn', textContent: '↓', disabled: i === ids.length - 1, dataset: { move: '1' }, attrs: { 'aria-label': `Move ${entry.name} down` } });
      const remove = h('button', { type: 'button', className: 'btn', textContent: 'Remove', attrs: { 'aria-label': `Remove ${entry.name} from favourites` } });
      up.addEventListener('click', () => move(i, -1));
      down.addEventListener('click', () => move(i, 1));
      remove.addEventListener('click', () => {
        setFavourites(favourites().filter((item) => item !== id));
        say(`Removed ${entry.name}.`);
      });
      return h('li', { className: 'manage-row' },
        h('a', { href: `/${id}`, className: 'row-link' }, h('span', { className: 'fav-star', attrs: { 'aria-hidden': 'true' }, textContent: '★' }), h('span', { className: 'row-name', textContent: entry.name }), h('span', { className: 'tid dim', textContent: id })),
        h('span', { className: 'manage-actions' }, up, down, remove));
    }));
  };

  const exportButton = h('button', { type: 'button', className: 'btn', textContent: 'Export as a file' });
  exportButton.addEventListener('click', () => {
    const body = JSON.stringify({ format: FORMAT, version: 1, favourites: favourites() }, null, 2) + '\n';
    const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
    const link = h('a', { href: url, download: 'gruntkit-favourites.json' });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    say('Saved gruntkit-favourites.json.');
  });
  const picker = h('input', { type: 'file', accept: '.json,application/json', className: 'vh', tabIndex: -1, attrs: { 'aria-label': 'Favourites file to import' } });
  const importButton = h('button', { type: 'button', className: 'btn', textContent: 'Import a file' });
  importButton.addEventListener('click', () => picker.click());
  picker.addEventListener('change', async () => {
    const file = picker.files?.[0];
    picker.value = '';
    if (!file) return;
    try {
      const incoming = parseFavourites(await file.text(), lookup);
      const before = favourites();
      const added = incoming.filter((id) => !before.includes(id));
      setFavourites([...before, ...added]);
      say(`Imported ${added.length} new favourite${added.length === 1 ? '' : 's'} from ${file.name}.`);
    } catch (error) {
      say(error instanceof SyntaxError ? `${file.name} is not a favourites file. Choose the gruntkit-favourites.json you saved with “Export as a file”.` : error instanceof Error ? error.message : 'That file could not be read.');
    }
  });

  draw();
  addEventListener(CHANGED, draw);
  main.replaceChildren(h('div', { className: 'prose' },
    // The heading and intro are the ones the page built ahead of time has; the list and its buttons are this browser's own.
    h('div', { className: 'page-head' }, h('h1', { className: 'tool-title', textContent: PERSONAL_PAGES.favourites.title }),
      h('p', { className: 'lede', textContent: PERSONAL_PAGES.favourites.lede })),
    h('div', { className: 'card', attrs: { 'data-live': '' } }, list),
    h('div', { className: 'actions', attrs: { 'data-live': '' } }, exportButton, importButton, picker),
    message));
  return () => removeEventListener(CHANGED, draw);
}
