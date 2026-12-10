// The ⌘K palette: a modal dialog with the search box, opened from any page with
// ⌘K / Ctrl+K or "/", or the search field in the top bar. Matches are ranked on
// this device as you type. AI search (palette-ai.ts, loaded only when needed) runs
// only when the visitor chooses "Ask AI".
import { h } from './dom.ts';
import { searchBox, starters } from './search-box.ts';

let dialog: HTMLDialogElement | undefined;
let box: ReturnType<typeof searchBox> | undefined;
let input: HTMLInputElement;
let instant: HTMLElement;
let ai: HTMLElement;
let opener: Element | null = null;

function build(): HTMLDialogElement {
  input = h('input', { type: 'text', id: 'palette-input', spellcheck: false, placeholder: 'Search tools, or describe the job', attrs: { 'aria-label': 'Search tools' } });
  const list = h('ul', { id: 'palette-list', className: 'results', attrs: { 'aria-label': 'Tools' } });
  instant = h('div', { className: 'pal-body' }, h('p', { className: 'eyebrow', textContent: 'Tools', attrs: { 'aria-hidden': 'true' } }), list);
  ai = h('div', { className: 'pal-ai', hidden: true });
  const close = h('button', { type: 'button', className: 'kbd-btn', textContent: 'esc', attrs: { 'aria-label': 'Close search' } });
  close.addEventListener('click', () => dialog?.close());
  const panel = h('div', { className: 'pal-box' },
    h('div', { className: 'pal-input' }, h('span', { className: 'prompt', textContent: '❯', attrs: { 'aria-hidden': 'true' } }), input, close),
    ai, instant,
    h('div', { className: 'pal-foot', attrs: { 'aria-hidden': 'true' } }, h('span', { textContent: '↑↓ move' }), h('span', { textContent: '↵ open' }), h('span', { textContent: 'esc close' })),
  );
  const el = h('dialog', { className: 'palette', attrs: { 'aria-label': 'Search tools' } }, panel);
  // A click on the backdrop (outside the panel) closes it.
  el.addEventListener('click', (event) => { if (event.target === el) el.close(); });
  el.addEventListener('close', () => {
    document.documentElement.classList.remove('palette-open');
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  });
  document.body.append(el);
  box = searchBox({ input, list, limit: 8, empty: starters, onAsk: (query) => void ask(query), onOpen: () => el.close() });
  input.addEventListener('input', () => { ai.hidden = true; instant.hidden = false; asking++; });
  return el;
}

// Bumped when the query changes, so a slow answer to an old question is dropped.
let asking = 0;

async function ask(query: string): Promise<void> {
  const turn = ++asking;
  ai.hidden = false;
  ai.replaceChildren(h('p', { className: 'small', textContent: 'Asking AI search…', attrs: { 'aria-live': 'polite' } }));
  try {
    const { askAi } = await import('./palette-ai.ts');
    const target = h('div');
    const found = await askAi(query, target, () => dialog?.close());
    if (turn !== asking) return;
    ai.replaceChildren(...target.childNodes);
    // With an answer, the AI panel replaces the instant list; without one, both stay.
    instant.hidden = found;
    if (found) ai.querySelector<HTMLElement>('.ai-best')?.focus();
  } catch {
    if (turn !== asking) return;
    ai.replaceChildren(h('p', { className: 'ai-error', attrs: { role: 'alert' }, textContent: 'AI search could not be loaded. The matches below are from your device.' }));
  }
}

export function openPalette(query = '', askNow = false): void {
  dialog ??= build();
  opener = document.activeElement;
  if (!dialog.open) {
    dialog.showModal();
    document.documentElement.classList.add('palette-open');
  }
  input.value = query;
  asking++;
  ai.hidden = true;
  instant.hidden = false;
  box!.render();
  input.focus();
  if (askNow && query.trim()) void ask(query.trim());
}

export const closePalette = (): void => dialog?.close();

/** ⌘K / Ctrl+K and "/" open the palette from anywhere. */
export function initPalette(trigger: HTMLElement | null): void {
  trigger?.addEventListener('click', () => openPalette());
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
