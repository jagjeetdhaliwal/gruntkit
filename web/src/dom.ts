// Small helpers shared by the site's pages: an element builder, copying to the
// clipboard, and a way to move to another page without reloading.

export type Child = Node | string | null | undefined | false;
type Props<K extends keyof HTMLElementTagNameMap> = Partial<HTMLElementTagNameMap[K]> & { attrs?: Record<string, string>; dataset?: Record<string, string> };

/** Element builder. Text is always set as text, never as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props<K> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const { attrs, dataset, ...rest } = props;
  const el = Object.assign(document.createElement(tag), rest);
  for (const [key, value] of Object.entries(attrs ?? {})) el.setAttribute(key, value);
  for (const [key, value] of Object.entries(dataset ?? {})) el.dataset[key] = value;
  el.append(...children.filter((c): c is Node | string => Boolean(c)));
  return el;
}

/** Start a download of data made on the spot. The link is put in the document for its click, as some browsers
 * download only from a link that is in the page. The address is let go a minute later. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = h('a', { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Copy text and say so on the button for a moment. */
let liveRegion: HTMLElement | undefined;
/** Say something to screen readers without moving focus (one polite live region for the whole site). */
export function say(message: string): void {
  if (!liveRegion?.isConnected) {
    liveRegion = h('div', { className: 'vh', attrs: { role: 'status', 'aria-live': 'polite' } });
    document.body.append(liveRegion);
  }
  // Emptied first, so the same words said twice are announced twice.
  liveRegion.textContent = '';
  setTimeout(() => { liveRegion!.textContent = message; }, 50);
}

export async function copyText(text: string, button: HTMLButtonElement): Promise<void> {
  const label = button.dataset.label ?? button.textContent ?? 'Copy';
  button.dataset.label = label;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
    say('Copied to the clipboard');
  } catch {
    button.textContent = 'Copy failed';
    say('Copy failed: the browser did not allow access to the clipboard');
  }
  setTimeout(() => (button.textContent = label), 1500);
}

let go: (path: string) => void = (path) => location.assign(path);

/** Set by main.ts: show another page of the site without reloading. */
export const setNavigator = (fn: (path: string) => void): void => { go = fn; };
export const navigate = (path: string): void => go(path);

// The page's name with the site's ("Countdown Timer · Gruntkit"), kept beside the longer <title> written for search
// results: a timer puts its countdown in front of this, so a tab reads "00:40 · Countdown Timer · Gruntkit".
let named = '';
/** Set by main.ts with each page's title. */
export const setNamedTitle = (title: string): void => { named = title; };
export const namedPageTitle = (): string => named || document.title;

// A file chosen on the home page, handed to the tool picked for it. It stays in
// memory: it is never put in the address or stored.
let handoff: { id: string; file: File } | undefined;
export const handOver = (id: string, file: File): void => { handoff = { id, file }; };
export function takeHandoff(id: string): File | undefined {
  if (handoff?.id !== id) return undefined;
  const { file } = handoff;
  handoff = undefined;
  return file;
}
