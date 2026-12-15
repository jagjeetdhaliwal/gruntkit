// "Drop a file, or paste one" on the home page. The box offers tools for the file's
// type (drop-suggest.ts, loaded when a file arrives). Choosing one opens the tool
// with the file already loaded, handed over in memory: it is never uploaded, stored
// or put in the address.
import { catalogue } from './catalogue-load.ts';
import { h, handOver, navigate } from './dom.ts';
import { formatBytes } from './storage.ts';

export function initDrop(box: HTMLElement): () => void {
  const input = box.querySelector<HTMLInputElement>('#drop-input')!;
  const out = box.querySelector<HTMLElement>('#drop-out')!;
  box.querySelector('#drop-choose')!.addEventListener('click', () => input.click());

  async function take(file: File) {
    out.replaceChildren(h('span', { className: 'small', textContent: `Looking at ${file.name}…` }));
    // What is offered is a list of the site's tools by name: the catalogue's, which the home page has asked for already.
    const [{ suggest }, { lookup }] = await Promise.all([import('./drop-suggest.ts'), catalogue()]);
    const { kind, picks: list, note } = await suggest(file, lookup);
    const chips = list.map(([id, label]) => {
      const button = h('button', { type: 'button', className: 'chip', textContent: label, title: lookup(id)?.name ?? id });
      button.addEventListener('click', () => {
        handOver(id, file);
        navigate(`/${id}`);
      });
      return button;
    });
    out.replaceChildren(
      // No "a" or "an" before the kind: its names start with every sort of sound (an SVG image, a PNG image, an Excel workbook).
      h('span', { className: 'small' }, h('strong', { textContent: file.name }), `: ${kind.label}, ${formatBytes(file.size)}. ${note ? `${note} These take it as it is:` : 'Open it in:'}`),
      h('div', { className: 'chips', attrs: { role: 'group', 'aria-label': `Tools for ${file.name}` } }, ...chips),
    );
  }

  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) void take(file);
  });
  const over = (event: DragEvent) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    box.classList.add('over');
  };
  box.addEventListener('dragenter', over);
  box.addEventListener('dragover', over);
  box.addEventListener('dragleave', (event) => { if (!box.contains(event.relatedTarget as Node | null)) box.classList.remove('over'); });
  box.addEventListener('drop', (event) => {
    event.preventDefault();
    box.classList.remove('over');
    const file = event.dataTransfer?.files[0];
    if (file) void take(file);
  });
  // A file pasted anywhere on the home page, unless it is pasted into a field.
  const paste = (event: ClipboardEvent) => {
    if ((event.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable]')) return;
    const file = event.clipboardData?.files[0];
    if (!file) return;
    event.preventDefault();
    void take(file);
  };
  document.addEventListener('paste', paste);
  return () => document.removeEventListener('paste', paste);
}
