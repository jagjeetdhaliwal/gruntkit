// The smaller pages, loaded when opened: For agents, About, Changelog, Privacy, Recent and Your data.
import { aboutHtml } from './about-view.ts';
import { agentsHtml } from './agents-view.ts';
import { changelogHtml, type Changelog } from './changelog-view.ts';
import { copyText, h } from './dom.ts';
import facts from './generated/agents-facts.json';
import changelog from './generated/changelog.json';
import { when } from './home.ts';
import { cachedModels, eraseModels } from './model-cache.ts';
import { clearOffline, offlineKept, offlineTurnedOff, setOfflineKeeping } from './offline.ts';
import { shortTitle } from './offline-rules.ts';
import { privacyHtml } from './privacy-view.ts';
import { PERSONAL_PAGES, pageHeadHtml, type Lookup } from './views.ts';
import { CHANGED, KEYS, PREFIX, clearRecent, eraseAll, formatBytes, recent, removeRecent, stored, writeSetting } from './storage.ts';
import { KEPT, yourDataHtml } from './your-data-view.ts';

/** A page's heading and intro, in the markup the page built ahead of time has (pageHeadHtml). */
export function pageHead({ title, lede }: { title: string; lede: string }): DocumentFragment {
  const holder = document.createElement('template');
  holder.innerHTML = pageHeadHtml(title, lede);
  return holder.content;
}

/**
 * The same markup as the page built ahead of time (agents-view.ts makes both, from the same figures). The browser
 * adds one thing: a Copy button on each box of code.
 */
export function renderAgents(main: HTMLElement): void {
  main.innerHTML = agentsHtml(facts);
  for (const box of main.querySelectorAll<HTMLElement>('.snippet')) {
    const button = h('button', { type: 'button', className: 'btn copy', textContent: 'Copy', attrs: { 'aria-label': `Copy: ${box.querySelector('.label')?.textContent ?? ''}` } });
    button.addEventListener('click', () => void copyText(box.querySelector('code')?.textContent ?? '', button));
    box.append(button);
  }
}

/** About, Changelog and Privacy: the same markup as the pages built ahead of time, with nothing added. */
export const renderAbout = (main: HTMLElement): void => { main.innerHTML = aboutHtml(facts); };
export const renderChangelog = (main: HTMLElement): void => { main.innerHTML = changelogHtml(changelog as Changelog); };
export const renderPrivacy = (main: HTMLElement): void => { main.innerHTML = privacyHtml(facts); };

/** `lookup` is the catalogue's (catalogue.ts): the list names each page, so main.ts waits for it before calling this. */
export function renderRecent(main: HTMLElement, lookup: Lookup): () => void {
  const list = h('ul', { className: 'card-list big' });
  const clear = h('button', { type: 'button', className: 'btn', textContent: 'Clear recent' });
  clear.addEventListener('click', () => clearRecent());
  const draw = () => {
    const items = recent().filter((item) => lookup(item.id));
    clear.hidden = items.length === 0;
    list.replaceChildren(...(items.length ? items.map((item) => {
      const entry = lookup(item.id)!;
      const remove = h('button', { type: 'button', className: 'x-btn', textContent: '×', attrs: { 'aria-label': `Remove ${entry.name} from recent` } });
      remove.addEventListener('click', () => removeRecent(item.id));
      return h('li', { className: 'row' }, h('a', { href: `/${item.id}`, className: 'row-link' },
        h('span', { className: 'row-name', textContent: entry.name }), h('span', { className: 'tid dim', textContent: item.id }), h('span', { className: 'small', textContent: when(item.at) })), remove);
    }) : [h('li', { className: 'empty-row', textContent: 'Nothing yet. The tools you open appear here, newest first.' })]));
  };
  draw();
  addEventListener(CHANGED, draw);
  main.replaceChildren(h('div', { className: 'prose' },
    pageHead(PERSONAL_PAGES.recent),
    // The list is this browser's own, so the page built ahead of time has none of it.
    h('div', { className: 'card', attrs: { 'data-live': '' } }, list), h('div', { className: 'actions', attrs: { 'data-live': '' } }, clear)));
  return () => removeEventListener(CHANGED, draw);
}

/**
 * The page built ahead of time (your-data-view.ts makes both), with what only this browser knows filled into the
 * parts marked data-live: the size of each thing kept here, anything else in this site's storage, the models
 * downloaded, and the buttons that erase.
 */
export function renderYourData(main: HTMLElement): () => void {
  main.innerHTML = yourDataHtml();
  const part = (id: string) => main.querySelector<HTMLElement>(`#${id}`)!;
  const rows = part('kept');
  const total = h('strong');
  part('kept-total').append(total, ' stored here.');
  const erase = h('button', { type: 'button', className: 'btn-danger', textContent: 'Erase all' });
  const confirmBox = h('div', { className: 'confirm', hidden: true, attrs: { role: 'group', 'aria-label': 'Confirm erasing' } });
  const done = part('erase-said');

  // The bytes of the downloaded models and of the offline copies, which the browser reports later than the rest.
  const elsewhere = { models: 0, offline: 0 };
  const draw = () => {
    const all = stored();
    const size = new Map(all.map((entry) => [entry.key, entry.bytes]));
    for (const row of rows.querySelectorAll<HTMLElement>('.kept-row[data-key]')) {
      const bytes = size.get(row.dataset.key!);
      row.querySelector('.kept-size')!.textContent = bytes === undefined ? 'Not stored' : formatBytes(bytes);
    }
    // Anything else on this site's storage is listed too, so the page is the whole truth.
    for (const row of rows.querySelectorAll('.kept-row[data-live]')) row.remove();
    const known = new Set(KEPT.map((item) => item.key));
    for (const entry of all.filter((item) => !known.has(item.key))) {
      rows.append(h('div', { className: 'kept-row', attrs: { 'data-live': '' } },
        h('div', { className: 'kept-what' }, h('span', { className: 'kept-name', textContent: entry.key }), ' ', h('span', { className: 'small', textContent: entry.key.startsWith(PREFIX) ? 'Left by another version of this site.' : 'Not written by Gruntkit’s own pages.' })),
        ' ', h('span', { className: 'kept-size', textContent: formatBytes(entry.bytes) }), ' ', h('span', { className: 'kept-where', textContent: 'Erase all' })));
    }
    const bytes = all.reduce((sum, entry) => sum + entry.bytes, 0) + elsewhere.models + elsewhere.offline;
    total.textContent = bytes === 0 ? 'Nothing is' : `${formatBytes(bytes)} ${bytes === 1 ? 'is' : 'are'}`;
    erase.disabled = bytes === 0;
  };

  // The AI image tools' models, kept with the Cache API (they are far too big for localStorage).
  const models = h('div', { className: 'kept', hidden: true });
  const eraseModelsButton = h('button', { type: 'button', className: 'btn', textContent: 'Erase downloaded models', hidden: true });
  part('kept-models').append(models, h('div', { className: 'actions' }, eraseModelsButton));
  /** Lists the models and returns how many there are. */
  const drawModels = async (): Promise<number> => {
    const files = await cachedModels().catch(() => []);
    models.replaceChildren(...files.map((file) => h('div', { className: 'kept-row' },
      h('div', { className: 'kept-what' }, h('span', { className: 'kept-name', textContent: decodeURIComponent(new URL(file.url).pathname.replace(/^\/vendor\//, '')) })),
      h('span', { className: 'kept-size', textContent: formatBytes(file.bytes) }), h('span', { className: 'kept-where', textContent: 'Erase downloaded models' }))));
    models.hidden = files.length === 0;
    eraseModelsButton.hidden = files.length === 0;
    elsewhere.models = files.reduce((sum, file) => sum + file.bytes, 0);
    draw();
    return files.length;
  };
  /** Erases the models, lists what is there afterwards, and returns how many are left: none, unless the browser would not let them go. */
  const forgetModels = async (): Promise<number> => {
    await eraseModels();
    return drawModels();
  };
  const NOT_ERASED = 'The downloaded models could not be erased; the browser kept them. Try again, or clear this site’s data in the browser’s own settings.';
  eraseModelsButton.addEventListener('click', () => void forgetModels().then((left) => { done.textContent = left === 0 ? 'The downloaded models were erased.' : NOT_ERASED; }));
  void drawModels();

  // The pages the service worker keeps for offline use, from its own index (offline.ts).
  const offlineSaid = h('p', { className: 'small' });
  const offline = h('div', { className: 'kept', hidden: true });
  const clearOfflineButton = h('button', { type: 'button', className: 'btn', textContent: 'Clear offline copies', hidden: true });
  // The visitor's choice: keep the pages they open (the default), or keep none.
  const keepBox = h('input', { type: 'checkbox', id: 'keep-offline', checked: !offlineTurnedOff() });
  const keepField = h('div', { className: 'field check' }, keepBox, h('label', { htmlFor: 'keep-offline', textContent: 'Keep the pages I open for offline use' }));
  part('kept-offline').append(keepField, offlineSaid, offline, h('div', { className: 'actions' }, clearOfflineButton));
  keepBox.addEventListener('change', () => {
    const on = keepBox.checked;
    keepBox.disabled = true;
    void setOfflineKeeping(on).then(async (took) => {
      keepBox.disabled = false;
      if (!took) { keepBox.checked = !on; done.textContent = 'This browser would not save the choice.'; return; }
      await drawOffline();
      done.textContent = on ? 'Pages you open from now on are kept for offline use.' : 'Pages are no longer kept, and the offline copies were deleted.';
    });
  });
  /** Lists the kept pages and returns how many there are. */
  const drawOffline = async (): Promise<number> => {
    const kept = await offlineKept();
    const count = kept.pages.length;
    offlineSaid.textContent = count === 0 ? (offlineTurnedOff() ? 'No pages are kept: keeping is turned off in this browser.' : 'No pages are kept in this browser.') : `${count} page${count === 1 ? '' : 's'} kept, ${formatBytes(kept.bytes)} with the files they use.`;
    offline.replaceChildren(...kept.pages.map((page) => h('div', { className: 'kept-row' },
      h('div', { className: 'kept-what' }, h('a', { className: 'kept-name', href: page.path, textContent: shortTitle(page.title, page.path) }), ' ', h('span', { className: 'small', textContent: `Last opened ${when(page.at)}` })),
      h('span', { className: 'kept-size', textContent: page.path }), h('span', { className: 'kept-where', textContent: 'Clear offline copies' }))));
    offline.hidden = count === 0;
    clearOfflineButton.hidden = count === 0 && kept.bytes === 0;
    elsewhere.offline = kept.bytes;
    draw();
    return count;
  };
  const NOT_CLEARED = 'The offline copies could not all be deleted; the browser kept some. Try again, or clear this site’s data in the browser’s own settings.';
  /** Deletes the offline copies, lists what is left, and returns whether nothing is. */
  const forgetOffline = async (): Promise<boolean> => {
    const gone = await clearOffline();
    await drawOffline();
    return gone;
  };
  clearOfflineButton.addEventListener('click', () => void forgetOffline().then((gone) => { done.textContent = gone ? `The offline copies were deleted.${offlineTurnedOff() ? '' : ' Pages you open from now on are kept again.'}` : NOT_CLEARED; }));
  void drawOffline();

  const yes = h('button', { type: 'button', className: 'btn-danger', textContent: 'Yes, erase everything' });
  const no = h('button', { type: 'button', className: 'btn', textContent: 'Keep it' });
  confirmBox.append(h('p', { textContent: 'Erase everything listed on this page from this browser: your settings, recent tools and favourites, what you made in the apps (drawings, lists, boards, decks, documents), any downloaded AI models and the pages kept for offline use? This cannot be undone.' }), h('div', { className: 'actions' }, yes, no));
  erase.addEventListener('click', () => { confirmBox.hidden = false; erase.hidden = true; no.focus(); });
  no.addEventListener('click', () => { confirmBox.hidden = true; erase.hidden = false; erase.focus(); });
  yes.addEventListener('click', () => {
    // A choice not to keep pages is a choice to store less: erasing keeps it.
    const keepOff = offlineTurnedOff();
    eraseAll();
    if (keepOff) writeSetting(KEYS.offlineOff, '1');
    confirmBox.hidden = true;
    erase.hidden = false;
    erase.focus();
    // Said once it is true: the models and the offline copies are erased last, and the browser is asked what it still holds.
    void Promise.all([forgetModels(), forgetOffline()]).then(([left, gone]) => {
      done.textContent = left === 0 && gone ? 'Erased. This browser now keeps nothing for Gruntkit.' : `Your settings and your work were erased. ${left === 0 ? '' : `${NOT_ERASED} `}${gone ? '' : NOT_CLEARED}`.trim();
    });
  });
  part('erase-buttons').append(erase, confirmBox);

  draw();
  addEventListener(CHANGED, draw);
  return () => removeEventListener(CHANGED, draw);
}
