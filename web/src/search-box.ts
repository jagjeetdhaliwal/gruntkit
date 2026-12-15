// A search field with a list of matches under it: the home page's hero box and the
// ⌘K palette. It follows the ARIA combobox pattern: the input keeps focus, the
// arrow keys move the active option (aria-activedescendant), Enter opens it.
// Ranking is src/search.ts, the same as the CLI's, with recently used tools nudged up.
//
// The box is part of the script every page starts with; what it searches (every page's name, description and search
// words, and the ranking: search-rank.ts) is in the catalogue, which is fetched when the page is idle or when a box
// is opened or focused, whichever is first (catalogue-load.ts). Once it has arrived every key pressed is answered
// at once, as before. Until then the box says the list is on its way, and shows the matches the moment it is here.
//
// Local matches appear on every keystroke and never leave the device. When a query
// has AI_WORDS words or more and the local matches are weak (weakMatches in
// src/search.ts), the words are sent to our search service (palette-ai.ts) once the
// visitor pauses for AI_PAUSE ms, and its suggestions appear in a group under the
// local matches, in the same listbox. The last option, "Describe it, and we'll find
// the tool", asks at once for any query.
import { catalogue, known } from './catalogue-load.ts';
import { h, navigate } from './dom.ts';
import type { Entry } from './views.ts';

export const ASK_ID = '__ask';
/** Queries shorter than this never leave the device on their own. */
export const AI_WORDS = 3;
/** How long the visitor must stop typing before a query is sent. */
export const AI_PAUSE = 700;
/** The search service's best match, then up to this many more. */
const AI_MORE = 4;

export const AI_HEADING = 'Suggested by our search service';
export const ASK_TITLE = 'Describe it, and we’ll find the tool';
export const ASK_NOTE = 'your words go to our search service, never your files';
/**
 * Said in the list while the catalogue is on its way, and when it could not be fetched. The second is worded like
 * the line for a tool whose code did not arrive (main.ts): the next key pressed does ask again, but not every
 * browser fetches a script a second time once it has failed, and a reload always does.
 */
export const LIST_LOADING = 'Loading the list of tools…';
export const LIST_FAILED = 'The list of tools could not be loaded. Check your connection and reload the page.';

export interface BoxOptions {
  input: HTMLInputElement;
  list: HTMLUListElement;
  /** Shown when there is something in the list. */
  panel?: HTMLElement;
  limit: number;
  /** What to show for an empty query; nothing when absent. */
  empty?: () => Entry[];
  /** Called after a tool is opened. */
  onOpen?: () => void;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** What the search service has to show for the current query. */
type Suggestions =
  | { state: 'off' }
  | { state: 'loading' }
  | { state: 'failed'; nearby: Entry[] }
  | { state: 'done'; found: Entry[] };

let boxes = 0;

export function searchBox(options: BoxOptions) {
  const { input, list, panel, limit } = options;
  const prefix = `sb${++boxes}`;
  let items: Entry[] = [];
  let active = -1;
  let ai: Suggestions = { state: 'off' };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let request: AbortController | undefined;
  // Bumped whenever the query changes, so a late answer to an old query is dropped.
  let turn = 0;
  const announce = h('div', { className: 'vh', attrs: { role: 'status', 'aria-live': 'polite' } });
  list.after(announce);

  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', list.id);
  list.setAttribute('role', 'listbox');

  const options_ = () => [...list.querySelectorAll<HTMLElement>('[role="option"]')];

  function setActive(index: number) {
    const all = options_();
    active = all.length === 0 || index < 0 ? -1 : index % all.length;
    all.forEach((el, i) => el.setAttribute('aria-selected', String(i === active)));
    const current = all[active];
    if (current) {
      input.setAttribute('aria-activedescendant', current.id);
      current.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }
  const move = (by: number) => {
    const count = options_().length;
    setActive(active < 0 ? (by > 0 ? 0 : count - 1) : (active + by + count) % count);
  };

  // A row is only ever drawn for an entry of the catalogue, so the catalogue is here.
  const row = (id: string, entry: Entry, extra = '', tag?: string) =>
    h('li', { id, className: `result${extra}`, attrs: { role: 'option', 'aria-selected': 'false' }, dataset: { id: entry.id } },
      h('span', { className: 'r-glyph', textContent: known()?.glyphOf(entry) ?? '', attrs: { 'aria-hidden': 'true' } }),
      h('span', { className: 'r-text' },
        h('span', { className: 'r-name', textContent: entry.name }),
        tag ? h('span', { className: 'ai-tag', textContent: ` ${tag}` }) : '',
        h('span', { className: 'r-desc', textContent: ` ${entry.description}` })),
      h('span', { className: 'tid', textContent: entry.id }));

  function aiGroup(): HTMLElement | undefined {
    const status = (text: string) => h('li', { className: 'ai-status', attrs: { role: 'presentation' }, textContent: text });
    let body: HTMLElement[];
    if (ai.state === 'loading') body = [status('Searching…')];
    else if (ai.state === 'failed') {
      body = ai.nearby.length
        ? [status('Our search service is unavailable right now. Closest matches for your words:'), ...ai.nearby.map((entry, i) => row(`${prefix}-near-${i}`, entry, ' ai-row'))]
        : [status('Our search service is unavailable right now; try fewer, simpler words.')];
    }
    else if (ai.state === 'done') {
      body = ai.found.length
        ? ai.found.map((entry, i) => row(`${prefix}-ai-${i}`, entry, i === 0 ? ' ai-row ai-first' : ' ai-row', i === 0 ? 'Best match' : undefined))
        : [status('Our search service has nothing to add to the matches above.')];
    } else return undefined;
    const heading = `${prefix}-ai-h`;
    return h('li', { className: 'ai-group', attrs: { role: 'none' } },
      h('ul', { attrs: { role: 'group', 'aria-labelledby': heading } },
        h('li', { id: heading, className: 'ai-head', attrs: { role: 'presentation' }, textContent: AI_HEADING }),
        ...body));
  }

  /** Fill the list. The active option stays the same one, wherever it ends up. */
  function draw(keep: boolean) {
    const was = keep ? options_()[active]?.id : undefined;
    const query = input.value.trim();
    const rows: HTMLElement[] = items.map((entry, i) => row(`${prefix}-${i}`, entry));
    if (query && !items.length && ai.state === 'off') rows.push(h('li', { className: 'ai-status no-match', attrs: { role: 'presentation' }, textContent: `No tool names match “${query.length > 40 ? `${query.slice(0, 40)}…` : query}”. Describe the job instead:` }));
    const group = query ? aiGroup() : undefined;
    if (group) rows.push(group);
    if (query) {
      rows.push(h('li', { id: `${prefix}-ask`, className: 'result ask-row', attrs: { role: 'option', 'aria-selected': 'false' }, dataset: { id: ASK_ID } },
        h('span', { className: 'r-glyph accent', textContent: '✦', attrs: { 'aria-hidden': 'true' } }),
        h('span', { className: 'r-text' }, h('span', { className: 'r-name', textContent: ASK_TITLE })),
        h('span', { className: 'r-note', textContent: ASK_NOTE }),
      ));
    }
    list.replaceChildren(...rows);
    const open = rows.length > 0;
    input.setAttribute('aria-expanded', String(open));
    if (panel) panel.hidden = !open;
    if (keep) setActive(was ? options_().findIndex((el) => el.id === was) : -1);
  }

  /** Forget the service's answer for the last query and any request still running. */
  function stop() {
    clearTimeout(timer);
    timer = undefined;
    request?.abort();
    request = undefined;
    turn++;
    ai = { state: 'off' };
  }

  /**
   * Before the catalogue has arrived there is nothing to match against: with something typed the list says so in one
   * line, and whatever the box holds by then is searched the moment the catalogue is here.
   */
  function awaitList(query: string) {
    const mine = turn;
    const line = (text: string) => {
      items = [];
      list.replaceChildren(...(query ? [h('li', { className: 'ai-status', attrs: { role: 'presentation' }, textContent: text })] : []));
      input.setAttribute('aria-expanded', String(Boolean(query)));
      if (panel) panel.hidden = !query;
      setActive(-1);
      announce.textContent = query ? text : '';
    };
    line(LIST_LOADING);
    catalogue().then(() => { if (mine === turn) render(); }, () => { if (mine === turn) line(LIST_FAILED); });
  }

  function render() {
    stop();
    const query = input.value.trim();
    const all = known();
    if (!all) return awaitList(query);
    const matches = query ? all.rankScored(query, limit) : [];
    items = query ? matches.map((match) => match.entry) : (options.empty?.() ?? []);
    draw(false);
    setActive(query && items.length ? 0 : -1);
    announce.textContent = query ? (items.length ? `${plural(items.length, 'matching tool')}.` : 'No tool matches on this device.') : '';
    if (query && all.typedWords(query) >= AI_WORDS && all.weakMatches(matches, query)) timer = setTimeout(() => void ask(query, false), AI_PAUSE);
  }

  /** Ask the search service about `query`: after a pause, or at once when the visitor chose to. */
  async function ask(query: string, onPurpose: boolean) {
    // Its suggestions are pages of the catalogue, which every way of asking (a pause after typing, the last row of
    // the list) already needed.
    const all = known();
    if (!all) return;
    stop();
    const mine = turn;
    const controller = new AbortController();
    request = controller;
    ai = { state: 'loading' };
    draw(true);
    let ids: string[];
    try {
      const { suggest } = await import('./palette-ai.ts');
      ids = await suggest(query, controller.signal, onPurpose);
    } catch {
      if (mine !== turn) return;
      const nearby = all.byWords(query, AI_MORE + 1, new Set(items.map((entry) => entry.target ?? entry.id)));
      ai = { state: 'failed', nearby };
      draw(true);
      announce.textContent = nearby.length ? `Our search service is unavailable; ${plural(nearby.length, 'close match')} for your words.` : 'Our search service is unavailable right now.';
      return;
    } finally {
      if (request === controller) request = undefined;
    }
    if (mine !== turn) return;
    // Leave out what the local matches already show, by id or by the page an alias opens.
    const shown = new Set(items.flatMap((entry) => [entry.id, entry.target ?? entry.id]));
    const found: Entry[] = [];
    for (const id of ids) {
      const entry = all.lookup(id);
      if (!entry || shown.has(entry.id) || shown.has(entry.target ?? entry.id)) continue;
      shown.add(entry.id);
      found.push(entry);
      if (found.length > AI_MORE) break;
    }
    if (!found.length && !onPurpose) {
      ai = { state: 'off' };
      draw(true);
      return;
    }
    ai = { state: 'done', found };
    draw(true);
    announce.textContent = found.length ? `${plural(found.length, 'suggestion')} from our search service.` : 'Our search service has nothing to add.';
  }

  function choose(index: number) {
    const el = options_()[index];
    const id = el?.dataset.id;
    if (!id) return;
    if (id === ASK_ID) {
      const query = input.value.trim();
      if (query) void ask(query, true);
      return;
    }
    stop();
    options.onOpen?.();
    navigate(`/${id}`);
  }

  input.addEventListener('input', render);
  input.addEventListener('keydown', (event) => {
    const count = options_().length;
    if (event.key === 'ArrowDown' && count) { event.preventDefault(); move(1); }
    else if (event.key === 'ArrowUp' && count) { event.preventDefault(); move(-1); }
    else if (event.key === 'Home' && count && event.ctrlKey) { event.preventDefault(); setActive(0); }
    else if (event.key === 'End' && count && event.ctrlKey) { event.preventDefault(); setActive(count - 1); }
    else if (event.key === 'Enter') {
      event.preventDefault();
      if (event.isComposing) return;
      if (active >= 0) choose(active);
      else if (input.value.trim()) choose(count - 1); // The "describe it" row, always last.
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
    /** Ask the search service about the current query now. */
    ask: () => {
      const query = input.value.trim();
      if (query) void ask(query, true);
    },
    /** Stop waiting for suggestions (the box was closed or left). */
    stop,
    /** Open the active option (the hero's Go button). */
    submit: () => {
      if (active >= 0) choose(active);
      else if (input.value.trim()) choose(options_().length - 1);
    },
    items: () => items,
  };
}
