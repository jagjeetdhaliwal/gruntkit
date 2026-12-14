// The email signature's live preview and its "copy as formatted text" button, loaded only on
// that tool's page. Pasting formatted HTML into Gmail's or Outlook's signature box keeps the
// layout; pasting the HTML source does not, so this is the copy most people want.
import { h } from './dom.ts';

interface Signature { html: string; plainText: string }

const isSignature = (data: unknown): data is Signature =>
  !!data && typeof (data as Signature).html === 'string' && typeof (data as Signature).plainText === 'string';

/** Copy through a selection, for browsers without ClipboardItem. */
function copyBySelection(html: string): boolean {
  const holder = h('div', { attrs: { contenteditable: 'true', 'aria-hidden': 'true' } });
  holder.style.cssText = 'position:fixed;left:-10000px;top:0;';
  holder.innerHTML = html;
  document.body.append(holder);
  const range = document.createRange();
  range.selectNodeContents(holder);
  const selection = getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  let done = false;
  try { done = document.execCommand('copy'); } catch { done = false; }
  selection?.removeAllRanges();
  holder.remove();
  return done;
}

/** Words for a page that renders formatted HTML with a copy-as-formatted-text button. */
export interface PreviewWords { region: string; copy: string; hint: string }

const SIGNATURE_WORDS: PreviewWords = {
  region: 'Signature preview',
  copy: 'Copy signature',
  hint: 'Copy signature, then paste it into the signature box in Gmail, Outlook or Apple Mail settings.',
};

export function signaturePreview(words: PreviewWords = SIGNATURE_WORDS): { el: HTMLElement; update: (data: unknown) => void } {
  // A shadow root keeps the site's styles off the signature, so the preview is what the mail client shows.
  const frame = h('div', { className: 'signature-frame', attrs: { role: 'region', 'aria-label': words.region } });
  const shadow = frame.attachShadow({ mode: 'open' });
  const copy = h('button', { type: 'button', className: 'btn-fill', textContent: words.copy, disabled: true });
  const plain = h('button', { type: 'button', className: 'btn', textContent: 'Copy plain text', disabled: true });
  const hint = h('p', { className: 'hint', textContent: words.hint });
  let current: Signature | undefined;

  const flash = (button: HTMLButtonElement, text: string) => {
    const label = button.dataset.label ?? button.textContent ?? '';
    button.dataset.label = label;
    button.textContent = text;
    setTimeout(() => (button.textContent = label), 1500);
  };
  copy.addEventListener('click', async () => {
    if (!current) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([current.html], { type: 'text/html' }),
        'text/plain': new Blob([current.plainText], { type: 'text/plain' }),
      })]);
      flash(copy, 'Copied');
    } catch {
      flash(copy, copyBySelection(current.html) ? 'Copied' : 'Copy failed');
    }
  });
  plain.addEventListener('click', async () => {
    if (!current) return;
    try {
      await navigator.clipboard.writeText(current.plainText);
      flash(plain, 'Copied');
    } catch {
      flash(plain, 'Copy failed');
    }
  });

  const update = (data: unknown) => {
    current = isSignature(data) ? data : undefined;
    copy.disabled = plain.disabled = !current;
    // The HTML comes from an engine that escapes every value (the signature allows only http, https, mailto and tel links).
    shadow.innerHTML = current ? `<div style="padding:12px;background:#ffffff;color:#222222;">${current.html}</div>` : '';
  };
  const el = h('div', { className: 'signature-preview' }, frame, h('div', { className: 'signature-actions' }, copy, plain), hint);
  return { el, update };
}
