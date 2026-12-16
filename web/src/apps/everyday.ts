// The symbol picker, the typing and click speed tests, and flashcards.
import './everyday.css';
import { findSymbols, SYMBOL_GROUPS } from '../../../src/engines/everyday/symbols.ts';
import { KEYS, readSetting, writeSetting } from '../storage.ts';
import { clickSpeedMeta, flashcardsMeta, symbolsMeta, typingTestMeta } from './everyday-meta.ts';
import { Scope, button, check, copyButton, field, h, note, row, select, setStatus, statusLine } from './dom.ts';
import type { WebApp } from './types.ts';

// ----- symbols -----

const GROUP_LABELS: Record<string, string> = {
  arrows: 'Arrows', stars: 'Stars', hearts: 'Hearts', checks: 'Ticks and crosses', currency: 'Currency', maths: 'Maths',
  punctuation: 'Punctuation and marks', shapes: 'Shapes and boxes', weather: 'Weather and nature', music: 'Music',
  games: 'Games and signs', zodiac: 'Zodiac and planets', greek: 'Greek letters',
};

export const symbolsCopyPaste: WebApp = {
  ...symbolsMeta,
  mount(root, preset) {
    const scope = new Scope();
    const start = typeof preset?.group === 'string' && SYMBOL_GROUPS.includes(preset.group) ? preset.group : 'all';
    const search = h('input', { type: 'search', placeholder: 'heart, arrow, euro…', autocomplete: 'off' });
    const group = select([['all', 'All groups'], ...SYMBOL_GROUPS.map((id) => [id, GROUP_LABELS[id] ?? id] as const)], start);
    const grid = h('ul', { className: 'sy-grid', attrs: { 'aria-label': 'Symbols' } });
    const status = statusLine('Pick a symbol to copy it.');
    const picked = h('textarea', { className: 'sy-picked', rows: 2, spellcheck: false });
    const everywhere = button('Search all groups', () => { group.value = 'all'; draw(); });

    const draw = () => {
      const seen = new Set<string>();
      const list = findSymbols(search.value, group.value).filter((entry) => !seen.has(entry.char) && seen.add(entry.char));
      grid.replaceChildren(...list.map((entry, i) => {
        const b = button(entry.char, async () => {
          picked.value += entry.char;
          try {
            await navigator.clipboard.writeText(entry.char);
            setStatus(status, `Copied ${entry.char} (${entry.name}).`, 'ok');
          } catch {
            setStatus(status, `Added ${entry.char} (${entry.name}) to Your symbols; copying was blocked by the browser.`);
          }
        });
        b.title = entry.name;
        b.setAttribute('aria-label', entry.name);
        // The grid is one Tab stop; the arrow keys move inside it.
        b.tabIndex = i === 0 ? 0 : -1;
        return h('li', {}, b);
      }));
      // A group can hide what the search would find elsewhere.
      const elsewhere = list.length === 0 && group.value !== 'all' ? findSymbols(search.value, 'all').length : 0;
      everywhere.hidden = elsewhere === 0;
      if (list.length === 0) setStatus(status, `No symbols match "${search.value.trim()}"${group.value === 'all' ? '' : ` in ${GROUP_LABELS[group.value] ?? group.value}`}.${elsewhere ? ` ${elsewhere} match in all groups.` : ''}`);
      else setStatus(status, `${list.length} symbol${list.length === 1 ? '' : 's'}. Pick one to copy it.`);
    };
    scope.on(grid, 'keydown', (event: KeyboardEvent) => {
      const buttons = [...grid.querySelectorAll('button')];
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (at < 0) return;
      // Symbols in the first row give the row length, for up and down.
      const top = buttons[0]!.getBoundingClientRect().top;
      const wrap = buttons.findIndex((b) => b.getBoundingClientRect().top !== top);
      const across = wrap > 0 ? wrap : buttons.length;
      const to = { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + across, ArrowUp: at - across, Home: 0, End: buttons.length - 1 }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      const next = buttons[Math.max(0, Math.min(buttons.length - 1, to))]!;
      buttons[at]!.tabIndex = -1;
      next.tabIndex = 0;
      next.focus();
    });
    scope.on(search, 'input', draw);
    scope.on(group, 'change', draw);
    draw();
    // What you have picked stays above the long grid, so it is in sight while picking.
    root.append(
      row(field('Search symbols', search), field('Group', group)),
      field('Your symbols', picked, 'Every symbol you pick is added here too, so you can copy several at once.'),
      row(copyButton(() => picked.value, 'Copy all'), button('Clear', () => { picked.value = ''; })),
      row(status, everywhere), grid,
      note('Tab moves into the symbols; the arrow keys, Home and End move between them.'),
    );
    return scope.dispose;
  },
};

// ----- typing test -----

// Passages written for this site: plain words, ordinary punctuation, nothing to trip on but the keys.
export const PASSAGES = [
  'The kettle clicked off just as the rain began. She poured the water slowly, watched the steam curl past the window, and decided the letters could wait until the storm had passed.',
  'A good map does not show everything. It leaves out what you do not need, so the road you want stands clear of the noise around it. Writing works the same way.',
  'Every spring the river rises over the lower field, and every summer it gives the field back, a little richer than before. The farmers plant late and never complain.',
  'He kept a notebook of small repairs: a hinge that squeaked, a drawer that stuck, a lamp that flickered when the fridge came on. Fixing one a week kept the house quiet.',
  'Bread needs only flour, water, salt and time. Most of the work happens while you are doing something else, which is perhaps why so many people find it calming to bake.',
  'The last train left at ten past eleven. If you missed it, you walked the four miles home along the canal, counting the bridges and listening to the ducks argue in the dark.',
  'Learning to type well is mostly learning not to look. Keep your eyes on the words, let your fingers find the keys, and accept a few mistakes while the habit settles in.',
];

/**
 * Lines the typing up with the passage using the fewest edits (the passage may run on past the typing), so a wrong,
 * doubled or dropped letter costs one error instead of throwing out everything after it. For each passage character:
 * 'ok', 'bad' (wrong or skipped) or '' (not reached); `extra` holds the passage positions an extra key was typed before.
 */
export function alignTyping(target: string, typed: string) {
  const n = typed.length;
  const m = target.length;
  const w = m + 1;
  const d = new Int32Array((n + 1) * w);
  for (let j = 0; j <= m; j++) d[j] = j;
  for (let i = 1; i <= n; i++) {
    d[i * w] = i;
    for (let j = 1; j <= m; j++) {
      d[i * w + j] = Math.min(d[(i - 1) * w + j - 1]! + (typed[i - 1] === target[j - 1] ? 0 : 1), d[(i - 1) * w + j]! + 1, d[i * w + j - 1]! + 1);
    }
  }
  // How far into the passage the typing reaches: the cheapest end, the furthest on a tie.
  let end = 0;
  for (let j = 1; j <= m; j++) if (d[n * w + j]! <= d[n * w + end]!) end = j;
  const marks: ('ok' | 'bad' | '')[] = Array.from({ length: m }, () => '');
  const extra = new Set<number>();
  for (let i = n, j = end; i > 0 || j > 0;) {
    const here = d[i * w + j]!;
    if (i > 0 && j > 0 && here === d[(i - 1) * w + j - 1]! + (typed[i - 1] === target[j - 1] ? 0 : 1)) {
      marks[j - 1] = typed[i - 1] === target[j - 1] ? 'ok' : 'bad';
      i--; j--;
    } else if (i > 0 && here === d[(i - 1) * w + j]! + 1) { extra.add(j); i--; }
    else { marks[j - 1] = 'bad'; j--; }
  }
  return { marks, extra, end, errors: d[n * w + end]!, correct: marks.filter((x) => x === 'ok').length };
}

/** Net words per minute (five characters to a word, correct characters only) and accuracy (correct out of correct plus errors). */
function score(typed: string, line: ReturnType<typeof alignTyping>, ms: number) {
  const minutes = Math.max(ms, 1000) / 60_000;
  const { correct, errors } = line;
  return {
    wpm: Math.round(correct / 5 / minutes),
    raw: Math.round(typed.length / 5 / minutes),
    accuracy: correct + errors === 0 ? 100 : Math.round((correct / (correct + errors)) * 1000) / 10,
    errors,
  };
}

export const typingTest: WebApp = {
  ...typingTestMeta,
  mount(root) {
    const scope = new Scope();
    let index = Math.floor(Math.random() * PASSAGES.length);
    let startedAt: number | null = null;
    let finished = false;
    let stopTimer: (() => void) | undefined;
    const limit = select([['0', 'To the end of the passage'], ['30', '30 seconds'], ['60', '1 minute'], ['120', '2 minutes']], '0');
    const passage = h('div', { className: 'tt-passage', attrs: { 'aria-label': 'Passage to type' } });
    const input = h('textarea', { className: 'tt-input', spellcheck: false, autocomplete: 'off' });
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('autocorrect', 'off');
    const status = statusLine('Start typing the passage; the clock starts with your first key.');
    const cells = new Map<string, HTMLElement>();
    const facts = h('dl', { className: 'wa-facts' }, ...[['wpm', 'Words per minute'], ['accuracy', 'Accuracy'], ['errors', 'Errors'], ['time', 'Time']].map(([key, label]) => {
      const value = h('dd', { textContent: '–' });
      cells.set(key!, value);
      return h('div', {}, h('dt', { textContent: label! }), value);
    }));

    const elapsed = () => (startedAt === null ? 0 : performance.now() - startedAt);
    const paint = () => {
      const target = PASSAGES[index]!;
      const typed = input.value;
      const line = alignTyping(target, typed);
      passage.replaceChildren(...[...target].map((ch, i) => h('span', {
        textContent: ch,
        className: `${i === line.end ? 'at' : line.marks[i]}${line.extra.has(i) ? ' extra' : ''}`.trim(),
      })));
      const s = score(typed, line, elapsed());
      const seconds = elapsed() / 1000;
      cells.get('wpm')!.textContent = startedAt === null ? '–' : String(s.wpm);
      cells.get('accuracy')!.textContent = startedAt === null ? '–' : `${s.accuracy}%`;
      cells.get('errors')!.textContent = startedAt === null ? '–' : String(s.errors);
      const cap = Number(limit.value);
      cells.get('time')!.textContent = `${(cap > 0 ? Math.max(0, cap - seconds) : seconds).toFixed(1)} s`;
      return s;
    };
    const finish = (why: string) => {
      if (finished) return;
      finished = true;
      stopTimer?.();
      input.readOnly = true;
      const s = paint();
      setStatus(status, `${why} ${s.wpm} words per minute at ${s.accuracy}% accuracy (${s.raw} raw, ${s.errors} error${s.errors === 1 ? '' : 's'}).`, 'ok');
    };
    const reset = (next: boolean) => {
      stopTimer?.();
      if (next) index = (index + 1) % PASSAGES.length;
      startedAt = null;
      finished = false;
      input.readOnly = false;
      input.value = '';
      setStatus(status, 'Start typing the passage; the clock starts with your first key.');
      paint();
      input.focus();
    };
    scope.on(input, 'input', () => {
      if (finished) return;
      if (startedAt === null && input.value !== '') {
        startedAt = performance.now();
        stopTimer = scope.interval(() => {
          const cap = Number(limit.value);
          if (cap > 0 && elapsed() >= cap * 1000) finish('Time is up:');
          else paint();
        }, 100);
        setStatus(status, 'Typing…');
      }
      // Done once the typing reaches the last character of the passage, whatever slips came on the way.
      const target = PASSAGES[index]!;
      if (alignTyping(target, input.value).end === target.length || input.value.length >= target.length * 2) finish('Done:');
      else paint();
    });
    // Pasting would not be typing.
    scope.on(input, 'paste', (event: Event) => event.preventDefault());
    scope.on(limit, 'change', () => reset(false));
    paint();
    root.append(
      row(field('Time limit', limit), button('Restart', () => reset(false)), button('New passage', () => reset(true))),
      passage,
      field('Type here', input),
      status, facts,
      note('Words per minute counts five correct characters as one word. A wrong, missed or extra letter counts as one error. Nothing you type is stored or sent.'),
    );
    return scope.dispose;
  },
};

// ----- click speed test -----

export const clickSpeedTest: WebApp = {
  ...clickSpeedMeta,
  mount(root) {
    const scope = new Scope();
    let seconds = 10;
    let clicks = 0;
    let startedAt: number | null = null;
    let resting = false;
    let stopTimer: (() => void) | undefined;
    const best = new Map<number, number>();
    const length = select([['5', '5 seconds'], ['10', '10 seconds'], ['30', '30 seconds']], '10');
    const pad = h('button', { type: 'button', className: 'ck-pad', textContent: 'Click here to start' });
    const status = statusLine('The clock starts with your first click.');
    const cells = new Map<string, HTMLElement>();
    const facts = h('dl', { className: 'wa-facts' }, ...[['clicks', 'Clicks'], ['cps', 'Clicks per second'], ['time', 'Time left'], ['best', 'Best']].map(([key, label]) => {
      const value = h('dd', { textContent: '–' });
      cells.set(key!, value);
      return h('div', {}, h('dt', { textContent: label! }), value);
    }));
    const now = () => Date.now();
    const paint = () => {
      const used = startedAt === null ? 0 : Math.min(seconds * 1000, now() - startedAt);
      cells.get('clicks')!.textContent = String(clicks);
      cells.get('cps')!.textContent = used > 0 ? (clicks / (used / 1000)).toFixed(2) : '–';
      cells.get('time')!.textContent = `${((seconds * 1000 - used) / 1000).toFixed(1)} s`;
      const top = best.get(seconds);
      cells.get('best')!.textContent = top === undefined ? '–' : top.toFixed(2);
    };
    const end = () => {
      stopTimer?.();
      const cps = clicks / seconds;
      best.set(seconds, Math.max(best.get(seconds) ?? 0, cps));
      startedAt = null;
      resting = true;
      pad.dataset.state = '';
      pad.textContent = 'Click here to try again';
      paint();
      cells.get('cps')!.textContent = cps.toFixed(2);
      cells.get('time')!.textContent = '0.0 s';
      setStatus(status, `${clicks} clicks in ${seconds} seconds: ${cps.toFixed(2)} clicks per second.`, 'ok');
      // A short pause, so the last frantic clicks do not start a new round.
      const pause = setTimeout(() => { resting = false; }, 800);
      scope.add(() => clearTimeout(pause));
    };
    scope.on(pad, 'click', () => {
      if (resting) return;
      // The timer looks only every 50 ms; a click after the round's end closes the round and does not count.
      if (startedAt !== null && now() - startedAt >= seconds * 1000) { end(); return; }
      if (startedAt === null) {
        clicks = 0;
        startedAt = now();
        pad.dataset.state = 'running';
        pad.textContent = 'Keep clicking!';
        setStatus(status, 'Go!');
        stopTimer = scope.interval(() => {
          if (startedAt !== null && now() - startedAt >= seconds * 1000) end();
          else paint();
        }, 50);
      }
      clicks++;
      paint();
    });
    scope.on(length, 'change', () => {
      stopTimer?.();
      seconds = Number(length.value);
      clicks = 0;
      startedAt = null;
      resting = false;
      pad.dataset.state = '';
      pad.textContent = 'Click here to start';
      setStatus(status, 'The clock starts with your first click.');
      paint();
    });
    paint();
    root.append(row(field('Length', length)), pad, status, facts, note('Clicks are counted only on this page; nothing is stored or sent.'));
    return scope.dispose;
  },
};

// ----- flashcards -----

interface Card { term: string; definition: string }
interface Saved { source: string; known: string[] }

/** One card per line: term and definition split at the first tab, or failing that the first comma. */
export function parseCards(source: string): Card[] {
  return source.split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean).flatMap((line) => {
    const at = line.includes('\t') ? line.indexOf('\t') : line.indexOf(',');
    if (at < 0) return [];
    const term = line.slice(0, at).trim();
    const definition = line.slice(at + 1).trim();
    return term && definition ? [{ term, definition }] : [];
  });
}

/** Line numbers (from 1) of non-empty lines that parseCards cannot turn into a card. */
function skippedLines(source: string): number[] {
  return source.split(/\r\n|\r|\n/).flatMap((line, i) => (line.trim() && parseCards(line).length === 0 ? [i + 1] : []));
}

const SAMPLE = 'bonjour, hello\nmerci, thank you\nau revoir, goodbye\ns\'il vous plaît, please\noui, yes\nnon, no';

function loadDeck(): Saved {
  try {
    const parsed = JSON.parse(readSetting(KEYS.flashcards) ?? 'null') as Saved | null;
    if (parsed && typeof parsed.source === 'string' && Array.isArray(parsed.known)) return { source: parsed.source, known: parsed.known.filter((item) => typeof item === 'string') };
  } catch { /* fall through to the sample */ }
  return { source: SAMPLE, known: [] };
}

export const flashcards: WebApp = {
  ...flashcardsMeta,
  mount(root) {
    const scope = new Scope();
    const saved = loadDeck();
    let cards = parseCards(saved.source);
    const known = new Set(saved.known);
    let order: number[] = [];
    let at = 0;
    let back = false;

    const source = h('textarea', { className: 'fc-source', value: saved.source, spellcheck: false });
    const card = h('button', { type: 'button', className: 'fc-card', attrs: { 'aria-live': 'polite' } });
    const status = statusLine();
    const reverse = check('Show the definition first');
    const save = () => writeSetting(KEYS.flashcards, JSON.stringify({ source: source.value, known: [...known] } satisfies Saved));

    const remaining = () => order.filter((i) => !known.has(cards[i]!.term));
    const show = () => {
      const left = remaining();
      const total = cards.length;
      if (total === 0) {
        card.textContent = 'No cards yet. Write "term, definition" lines above and press Make deck.';
        card.dataset.side = 'front';
        setStatus(status, '0 cards.');
        return;
      }
      if (left.length === 0) {
        card.textContent = 'You know every card in this deck.';
        card.dataset.side = 'front';
        setStatus(status, `${total} of ${total} known. Press Start over to go again.`, 'ok');
        return;
      }
      at %= left.length;
      const current = cards[left[at]!]!;
      const front = reverse.input.checked ? current.definition : current.term;
      const rear = reverse.input.checked ? current.term : current.definition;
      card.textContent = back ? rear : front;
      card.dataset.side = back ? 'back' : 'front';
      card.setAttribute('aria-label', `${back ? 'Back' : 'Front'} of card: ${card.textContent}. Press to turn over.`);
      setStatus(status, `Card ${at + 1} of ${left.length} to go; ${total - left.length} of ${total} known.`);
    };
    const flip = () => { back = !back; show(); };
    const next = () => { back = false; at++; show(); };
    const shuffle = () => {
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i], order[j]] = [order[j]!, order[i]!];
      }
      at = 0; back = false; show();
    };
    const build = () => {
      cards = parseCards(source.value);
      // Progress is kept for terms that are still in the deck.
      const terms = new Set(cards.map((c) => c.term));
      for (const term of [...known]) if (!terms.has(term)) known.delete(term);
      order = cards.map((_, i) => i);
      at = 0; back = false;
      save();
      show();
      // Say which lines did not become cards, rather than dropping them unseen.
      const skipped = skippedLines(source.value);
      if (skipped.length) {
        const list = skipped.length > 8 ? `${skipped.slice(0, 8).join(', ')} …` : skipped.join(', ');
        setStatus(status, `Made ${cards.length} card${cards.length === 1 ? '' : 's'}; skipped ${skipped.length} line${skipped.length === 1 ? '' : 's'} with no comma or tab, or an empty side (line${skipped.length === 1 ? '' : 's'} ${list}).`, 'error');
      }
    };
    // The text is kept as it is typed, so a reload does not lose cards not yet made into a deck.
    scope.on(source, 'input', save);

    scope.on(card, 'click', flip);
    scope.on(reverse.input, 'change', () => { back = false; show(); });
    const gotIt = button('I knew it', () => {
      const left = remaining();
      if (left.length === 0) return;
      known.add(cards[left[at % left.length]!]!.term);
      back = false;
      save();
      show();
    });
    const notYet = button('Not yet', next);
    // Keys while the card has focus: Space or Enter turns it (the button does that), arrows move on.
    scope.on(card, 'keydown', (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') { event.preventDefault(); next(); }
    });
    build();
    root.append(
      field('Cards, one per line: term, definition', source, 'Split at the first tab, or else the first comma. Saved in this browser only.'),
      row(button('Make deck', build), button('Shuffle', shuffle), button('Start over', () => { known.clear(); save(); order = cards.map((_, i) => i); at = 0; back = false; show(); }), reverse.el),
      card,
      row(button('Turn over', flip), gotIt, notYet),
      status,
      note('Press the card to turn it over. "I knew it" takes a card out of the round; "Not yet" moves on and keeps it.'),
    );
    return scope.dispose;
  },
};
