// The ⌘K palette: a modal dialog with the search box, opened from any page with
// ⌘K / Ctrl+K or "/", or the search field in the top bar. Matches are ranked on
// this device as you type; for a described job, search-box.ts adds suggestions
// from our search service under them.
import { catalogue, known } from './catalogue-load.ts';
import { h } from './dom.ts';
import { searchBox } from './search-box.ts';

let dialog: HTMLDialogElement | undefined;
let box: ReturnType<typeof searchBox> | undefined;
let input: HTMLInputElement;
let opener: Element | null = null;

function build(): HTMLDialogElement {
  input = h('input', { type: 'text', id: 'palette-input', spellcheck: false, placeholder: 'Search tools, or describe the job', attrs: { 'aria-label': 'Search tools' } });
  const list = h('ul', { id: 'palette-list', className: 'results', attrs: { 'aria-label': 'Tools' } });
  const body = h('div', { className: 'pal-body' }, h('p', { className: 'eyebrow', textContent: 'Tools', attrs: { 'aria-hidden': 'true' } }), list);
  const close = h('button', { type: 'button', className: 'kbd-btn', textContent: 'esc', attrs: { 'aria-label': 'Close search' } });
  close.addEventListener('click', () => dialog?.close());
  const panel = h('div', { className: 'pal-box' },
    h('div', { className: 'pal-input' }, h('span', { className: 'prompt', textContent: '❯', attrs: { 'aria-hidden': 'true' } }), input, close),
    body,
    h('div', { className: 'pal-foot', attrs: { 'aria-hidden': 'true' } }, h('span', { textContent: '↑↓ move' }), h('span', { textContent: '↵ open' }), h('span', { textContent: 'esc close' })),
  );
  const el = h('dialog', { className: 'palette', attrs: { 'aria-label': 'Search tools' } }, panel);
  // A click on the backdrop (outside the panel) closes it.
  el.addEventListener('click', (event) => { if (event.target === el) el.close(); });
  el.addEventListener('close', () => {
    box?.stop();
    document.documentElement.classList.remove('palette-open');
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  });
  document.body.append(el);
  // Before anything is typed: recently used pages, else the common jobs (starters in search-rank.ts).
  box = searchBox({ input, list, limit: 8, empty: () => known()?.starters() ?? [], onOpen: () => el.close() });
  return el;
}

export function openPalette(query = ''): void {
  dialog ??= build();
  opener = document.activeElement;
  if (!dialog.open) {
    dialog.showModal();
    document.documentElement.classList.add('palette-open');
  }
  input.value = query;
  box!.render();
  input.focus();
}

export const closePalette = (): void => dialog?.close();

/** ⌘K / Ctrl+K and "/" open the palette from anywhere. */
export function initPalette(trigger: HTMLElement | null): void {
  trigger?.addEventListener('click', () => openPalette());
  // Pointing at the search button, or tabbing to it, is reason enough to fetch what it searches: by the click the
  // list is here or nearly so. (Opened from the keyboard, the box asks for it itself: search-box.ts.)
  const fetchList = () => void catalogue().catch(() => undefined);
  trigger?.addEventListener('pointerenter', fetchList);
  trigger?.addEventListener('focus', fetchList);
  addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (dialog?.open) dialog.close();
      else openPalette();
      return;
    }
    if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], .app')) return;
    event.preventDefault();
    openPalette();
  });
}
