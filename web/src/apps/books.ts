// An EPUB reader and a comic reader (CBZ, CBR, CB7). Books are unpacked in the page; each
// chapter is shown in a sandboxed frame that runs no scripts, with its pictures
// and stylesheets served from blob URLs, so nothing is fetched from the web.
import { comicPages } from '../../../src/engines/ebooks/comic.ts';
import { epubFile, readEpub, resolvePath, type Epub } from '../../../src/engines/ebooks/epub.ts';
import { Scope, button, check, filePicker, h, select, setStatus, statusLine } from './dom.ts';
import type { WebApp } from './types.ts';
import { KEYS, readSetting, writeSetting } from '../storage.ts';
import { comicReaderMeta, epubReaderMeta } from './files-meta.ts';

const THEMES = { light: ['#ffffff', '#1d1d1d'], sepia: ['#f6efdf', '#3b2f20'], dark: ['#161616', '#e6e1d6'] } as const;
const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', css: 'text/css', otf: 'font/otf', ttf: 'font/ttf', woff: 'font/woff', woff2: 'font/woff2' };

async function fileBytes(file: File): Promise<Uint8Array> { return new Uint8Array(await file.arrayBuffer()); }

export const epubReader: WebApp = {
  ...epubReaderMeta,
  mount(root) {
    const scope = new Scope();
    const status = statusLine('Open a DRM-free EPUB. It is read in this page and not uploaded.');
    const frame = h('iframe', { className: 'wa-frame', title: 'Book page', attrs: { sandbox: 'allow-same-origin' } });
    frame.style.width = '100%';
    frame.style.height = '70vh';
    frame.style.border = '1px solid var(--line, #ccc)';
    frame.hidden = true;
    const chapters = select([]);
    chapters.setAttribute('aria-label', 'Chapter');
    const theme = select([['light', 'Light'], ['sepia', 'Sepia'], ['dark', 'Dark']], 'light');
    theme.setAttribute('aria-label', 'Page colours');
    const position = h('span', { className: 'wa-note' });
    // Text size, colours and the section reached in each book are kept for next time (the last 30 books).
    type Kept = { size?: number; theme?: string; places?: [string, number][] };
    const kept = (): Kept => { try { return (JSON.parse(readSetting(KEYS.epubReader) ?? '{}') as Kept) ?? {}; } catch { return {}; } };
    const keep = (change: Partial<Kept>) => writeSetting(KEYS.epubReader, JSON.stringify({ ...kept(), ...change }));
    let fontSize = Math.min(240, Math.max(60, Number(kept().size) || 100));
    if (kept().theme && kept().theme! in THEMES) theme.value = kept().theme!;
    let bookKey = '';
    let book: Epub | undefined;
    let index = 0;
    const urls = new Map<string, string>();

    const urlFor = (path: string): string | undefined => {
      if (!book?.entries.has(path)) return undefined;
      let url = urls.get(path);
      if (!url) {
        const ext = path.split('.').pop()!.toLowerCase();
        let bytes: Uint8Array = epubFile(book, path);
        if (ext === 'css') {
          // Pictures and fonts named in the stylesheet are pointed at their blob URLs too.
          const css = new TextDecoder().decode(bytes).replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (whole, _q: string, ref: string) => {
            const target = /^[a-z]+:/i.test(ref) ? undefined : urlFor(resolvePath(path, ref));
            return target ? `url("${target}")` : /^data:/i.test(ref) ? whole : 'none';
          });
          bytes = new TextEncoder().encode(css);
        }
        url = scope.url(new Blob([bytes as BlobPart], { type: MIME[ext] ?? 'application/octet-stream' }));
        urls.set(path, url);
      }
      return url;
    };

    // Links between sections. The frame runs no scripts, and WebKit does not even run this page's
    // listeners inside it, so a link cannot rely on a click handler. Each link to another section, or
    // out of the book, points instead at an empty page made here (a blob URL, so nothing is fetched)
    // with the target in its fragment. Where the click handler runs, it follows the link at once;
    // where it does not, the frame loads that empty page and the load handler fills it in. Two such
    // pages take turns, so a link always leads to a different page and the frame always loads.
    const blanks = [0, 1].map(() => scope.url(new Blob(['<!DOCTYPE html><html><head><title></title></head><body></body></html>'], { type: 'text/html' })));
    const MARK = /#gk-(go|out)=(.*)$/s;
    let anchorAfterLoad = '';

    const pageStyle = () => {
      const [bg, fg] = THEMES[theme.value as keyof typeof THEMES];
      return `html { background: ${bg} !important; color: ${fg} !important; font-size: ${fontSize}% !important; } body { max-width: 40em; margin: 1em auto !important; padding: 0 1em; line-height: 1.55; } img, svg { max-width: 100%; height: auto; } a { color: inherit; }`;
    };

    /** New text size or colours: change the style in the page on show, keeping the reader's place in it. */
    const restyle = () => {
      const inner = frame.contentDocument;
      const style = inner?.querySelector('style[data-gk-reader]');
      const scroller = inner?.scrollingElement;
      if (!style || !scroller) { show(index); return; }
      const at = scroller.scrollHeight > 0 ? scroller.scrollTop / scroller.scrollHeight : 0;
      style.textContent = pageStyle();
      scroller.scrollTop = at * scroller.scrollHeight;
    };

    /** Section `n` as a cleaned document, its links pointing at `blank`. */
    const render = (n: number, blank: string): Document => {
      const item = book!.spine[n]!;
      const doc = new DOMParser().parseFromString(new TextDecoder().decode(epubFile(book!, item.path)), /xhtml|xml/.test(item.type) ? 'application/xhtml+xml' : 'text/html');
      const html = doc.querySelector('parsererror') ? new DOMParser().parseFromString(new TextDecoder().decode(epubFile(book!, item.path)), 'text/html') : doc;
      html.querySelectorAll('script, iframe, object, embed, form, base, meta[http-equiv]').forEach((el) => el.remove());
      for (const el of html.querySelectorAll('*')) for (const attr of [...el.attributes]) if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
      // Pictures (img src, SVG image href) and stylesheets come from the book; anything outside it is dropped.
      for (const el of html.querySelectorAll('img[src], image, link[rel~="stylesheet"]')) {
        const attr = el.localName === 'img' ? 'src' : el.localName === 'link' ? 'href' : el.hasAttribute('href') ? 'href' : 'xlink:href';
        const value = el.getAttribute(attr) ?? el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? '';
        const url = /^data:image\//i.test(value) ? value : urlFor(resolvePath(item.path, value));
        if (url) { el.setAttribute(attr === 'xlink:href' ? 'href' : attr, url); } else el.remove();
      }
      for (const link of html.querySelectorAll('a[href]')) {
        const href = link.getAttribute('href')!;
        if (href.startsWith('#')) continue; // within the section: the frame scrolls there itself
        if (/^[a-z][a-z0-9+.-]*:/i.test(href)) { link.setAttribute('href', `${blank}#gk-out=${encodeURIComponent(href)}`); continue; }
        const [file = '', hash = ''] = href.split('#');
        const target = book!.spine.findIndex((s) => s.path === resolvePath(item.path, file));
        if (target < 0) link.removeAttribute('href');
        else if (target === n) link.setAttribute('href', `#${hash}`);
        else link.setAttribute('href', `${blank}#gk-go=${target},${encodeURIComponent(hash)}`);
      }
      const style = html.createElementNS('http://www.w3.org/1999/xhtml', 'style');
      style.setAttribute('data-gk-reader', '');
      style.textContent = pageStyle();
      (html.head ?? html.documentElement).append(style);
      html.documentElement.setAttribute('data-section', String(n));
      return html;
    };

    const located = () => {
      chapters.value = String(index);
      position.textContent = `Section ${index + 1} of ${book!.spine.length}`;
    };

    const show = (n: number, anchor = '') => {
      if (!book) return;
      index = Math.max(0, Math.min(book.spine.length - 1, n));
      anchorAfterLoad = anchor;
      frame.srcdoc = new XMLSerializer().serializeToString(render(index, blanks[0]!).documentElement).replace(/^<html/, '<!DOCTYPE html>\n<html');
      located();
      if (bookKey) keep({ places: [[bookKey, index] as [string, number], ...(kept().places ?? []).filter(([key]) => key !== bookKey)].slice(0, 30) });
    };

    /** Follow a link made by render(): the section it leads to, or undefined for one out of the book (not opened). */
    const follow = (kind: string, value: string): number | undefined => {
      if (kind === 'out') { setStatus(status, `Links out of the book are not opened here: ${decodeURIComponent(value)}`); return undefined; }
      const [n = '', hash = ''] = value.split(',');
      if (!book || !(Number(n) >= 0 && Number(n) < book.spine.length)) return undefined;
      anchorAfterLoad = decodeURIComponent(hash);
      return Number(n);
    };

    frame.addEventListener('load', () => {
      const inner = frame.contentDocument;
      if (!inner || !book) return;
      const mark = MARK.exec(inner.URL);
      const blank = blanks.find((url) => inner.URL.startsWith(`${url}#`));
      if (mark && blank) {
        // A link was followed without the click handler (WebKit): fill in the empty page.
        index = follow(mark[1]!, mark[2]!) ?? index;
        const other = blanks.find((url) => url !== blank)!;
        inner.replaceChild(inner.importNode(render(index, other).documentElement, true), inner.documentElement);
      } else {
        // Back or forward in the frame's own history can bring back an earlier section.
        const shown = Number(inner.documentElement.getAttribute('data-section') ?? NaN);
        if (Number.isInteger(shown) && shown >= 0 && shown < book.spine.length) index = shown;
      }
      located();
      if (anchorAfterLoad) inner.getElementById(anchorAfterLoad)?.scrollIntoView();
      anchorAfterLoad = '';
      // Whether this page's listeners run in the frame at all; where they do not (WebKit), adding
      // them would only log a blocked-script error on every event, and the links work without them.
      let listening = false;
      const probe = () => { listening = true; };
      inner.addEventListener('gruntkit-probe', probe);
      inner.dispatchEvent(new Event('gruntkit-probe'));
      inner.removeEventListener('gruntkit-probe', probe);
      if (!listening) return;
      inner.addEventListener('click', (event) => {
        const link = (event.target as Element).closest?.('a[href]');
        const found = link && MARK.exec(link.getAttribute('href')!);
        if (!found) return;
        event.preventDefault();
        const n = follow(found[1]!, found[2]!);
        if (n === undefined) return;
        if (n !== index) { show(n, anchorAfterLoad); return; }
        if (anchorAfterLoad) inner.getElementById(anchorAfterLoad)?.scrollIntoView();
        anchorAfterLoad = '';
      });
      inner.addEventListener('keydown', keys);
    });

    const keys = (event: KeyboardEvent) => {
      if (!book || (event.target as HTMLElement).closest?.('input, select, textarea')) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') { show(index + 1); event.preventDefault(); }
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') { show(index - 1); event.preventDefault(); }
    };
    scope.on(document, 'keydown', keys);

    const open = async (file: File) => {
      try {
        const next = readEpub(await fileBytes(file));
        if (scope.done) return;
        if (next.spine.length === 0) throw new Error('The book has no chapters to show');
        for (const url of urls.values()) URL.revokeObjectURL(url);
        urls.clear();
        book = next;
        const titles = new Map(book.toc.map((t) => [t.path.split('#')[0]!, t.title]));
        chapters.replaceChildren(...book.spine.map((item, i) => h('option', { value: String(i), textContent: titles.get(item.path) ?? `Section ${i + 1}` })));
        frame.hidden = false;
        controls.hidden = false;
        const m = book.metadata;
        bookKey = `${m.title || file.name}|${m.creators.join(', ')}`;
        const place = (kept().places ?? []).find(([key]) => key === bookKey)?.[1] ?? 0;
        show(place);
        setStatus(status, `${m.title || file.name}${m.creators.length ? ` by ${m.creators.join(', ')}` : ''}: ${book.spine.length} sections.${place ? ` Opened where you left off, at section ${place + 1}.` : ''}`, 'ok');
      } catch (error) {
        setStatus(status, `${file.name}: ${(error as Error).message}`, 'error');
      }
    };

    chapters.addEventListener('change', () => show(Number(chapters.value)));
    theme.addEventListener('change', () => { keep({ theme: theme.value }); restyle(); });
    const controls = h('div', { className: 'wa-row', hidden: true },
      button('Previous', () => show(index - 1)), button('Next', () => show(index + 1)), chapters,
      button('Smaller text', () => { fontSize = Math.max(60, fontSize - 10); keep({ size: fontSize }); restyle(); }), button('Larger text', () => { fontSize = Math.min(240, fontSize + 10); keep({ size: fontSize }); restyle(); }),
      theme, position);
    root.append(filePicker('EPUB file', '.epub,application/epub+zip', (file) => void open(file), root, 'EPUB 2 or 3 without DRM. Arrow keys turn the sections.'), status, controls, frame);
    return scope.dispose;
  },
};

export const comicReader: WebApp = {
  ...comicReaderMeta,
  mount(root, preset) {
    const scope = new Scope();
    const status = statusLine('Open a CBZ, CBR or CB7 comic. It is read in this page and not uploaded.');
    const left = h('img', { alt: '' });
    const right = h('img', { alt: '' });
    for (const img of [left, right]) { img.style.maxWidth = '100%'; img.style.maxHeight = '80vh'; img.style.objectFit = 'contain'; }
    const stage = h('div', { className: 'wa-stage', tabIndex: 0, hidden: true, attrs: { role: 'region', 'aria-label': 'Comic page', 'data-bg': 'dark' } }, left, right);
    stage.style.display = 'flex';
    stage.style.justifyContent = 'center';
    const pageSelect = select([]);
    pageSelect.setAttribute('aria-label', 'Page');
    const spread = check('Two pages side by side');
    const manga = check('Right to left (manga)', preset?.manga === true);
    const position = h('span', { className: 'wa-note' });
    let pages: { name: string; url: string }[] = [];
    let index = 0;

    const show = (n: number) => {
      if (!pages.length) return;
      index = Math.max(0, Math.min(pages.length - 1, n));
      // In two-page view the cover stands alone and later pages pair up (2-3, 4-5 ...), as printed books do.
      if (spread.input.checked && index > 0 && index % 2 === 0) index -= 1;
      const pair = spread.input.checked && index > 0 && index + 1 < pages.length ? [pages[index]!, pages[index + 1]!] : [pages[index]!];
      const [first, second] = manga.input.checked ? [...pair].reverse() : pair;
      left.src = first!.url; left.alt = first!.name;
      right.hidden = !second;
      if (second) { right.src = second.url; right.alt = second.name; }
      pageSelect.value = String(index);
      position.textContent = pair.length === 2 ? `Pages ${index + 1}-${index + 2} of ${pages.length}` : `Page ${index + 1} of ${pages.length}`;
    };
    const forward = () => show(spread.input.checked ? (index === 0 ? 1 : index + 2) : index + 1);
    const back = () => show(spread.input.checked ? (index <= 1 ? 0 : index - 2) : index - 1);
    // Tapping the page turns it, so a phone reader need not scroll back up to the buttons: the right half goes on,
    // the left half back (the other way round in manga order).
    stage.addEventListener('click', (event) => {
      if (!pages.length) return;
      const box = stage.getBoundingClientRect();
      const rightHalf = event.clientX - box.left > box.width / 2;
      if (rightHalf !== manga.input.checked) forward(); else back();
      if (box.top < 0) stage.scrollIntoView({ block: 'start' });
    });
    scope.on(document, 'keydown', (event: KeyboardEvent) => {
      if (!pages.length || (event.target as HTMLElement).closest?.('input, select, textarea')) return;
      const next = manga.input.checked ? 'ArrowLeft' : 'ArrowRight';
      const prev = manga.input.checked ? 'ArrowRight' : 'ArrowLeft';
      if (event.key === next || event.key === ' ') { forward(); event.preventDefault(); }
      if (event.key === prev) { back(); event.preventDefault(); }
    });

    const open = async (file: File) => {
      try {
        const found = await comicPages({ name: file.name, type: file.type, bytes: await fileBytes(file) });
        if (scope.done) return;
        for (const p of pages) URL.revokeObjectURL(p.url);
        pages = found.map((p) => ({ name: p.name, url: URL.createObjectURL(new Blob([p.bytes as BlobPart], { type: p.type })) }));
        pageSelect.replaceChildren(...pages.map((p, i) => h('option', { value: String(i), textContent: `${i + 1}: ${p.name}` })));
        stage.hidden = controls.hidden = false;
        show(0);
        setStatus(status, `${file.name}: ${pages.length} pages.`, 'ok');
      } catch (error) {
        // The message often names the file already; say it once, as a sentence, with what to do.
        let message = (error as Error).message;
        if (!message.includes(file.name)) message = `${file.name}: ${message}`;
        if (!/[.!?]$/.test(message)) message += '.';
        if (/no pictures/i.test(message)) message += ' Choose a CBZ, CBR or CB7 made of page images.';
        setStatus(status, message, 'error');
      }
    };
    scope.add(() => { for (const p of pages) URL.revokeObjectURL(p.url); });
    pageSelect.addEventListener('change', () => show(Number(pageSelect.value)));
    spread.input.addEventListener('change', () => show(index));
    manga.input.addEventListener('change', () => show(index));
    const controls = h('div', { className: 'wa-row', hidden: true }, button('Previous page', back), button('Next page', forward), pageSelect, spread.el, manga.el, position);
    root.append(filePicker('Comic file', '.cbz,.cbr,.cb7,.zip,.rar,.7z,application/vnd.comicbook+zip,application/vnd.comicbook-rar', (file) => void open(file), root, 'CBZ, CBR or CB7: a ZIP, RAR or 7-Zip archive of page pictures. Tap the right or left half of a page to turn it.'), status, controls, stage);
    return scope.dispose;
  },
};
