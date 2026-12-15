// Game-night apps: a tally counter, a scoreboard, a chess clock and a bingo caller.
// Counts and scores are kept in this browser only; draws use the device's secure
// random generator; nothing is sent anywhere.
import { KEYS, SESSION_KEYS, readSetting, writeSetting } from '../storage.ts';
import { Scope, button, check, clock, controlKeys, field, h, note, numberInput, readNumber, row, select, setStatus, statusLine } from './dom.ts';
import { bingoCallerMeta, chessClockMeta, scoreboardMeta, tallyCounterMeta } from './games-meta.ts';
import { makeChime, titleKeeper } from './timers.ts';
import type { WebApp } from './types.ts';
import './games.css';

function load<T>(key: string, check: (value: unknown) => value is T): T | undefined {
  try {
    const value = JSON.parse(readSetting(key) ?? 'null') as unknown;
    return check(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

// ----- tally counter -----

type Tally = { count: number; label: string };
const isTally = (v: unknown): v is Tally => !!v && typeof v === 'object' && Number.isSafeInteger((v as Tally).count) && typeof (v as Tally).label === 'string';

export const tallyCounter: WebApp = {
  ...tallyCounterMeta,
  mount(root) {
    const scope = new Scope();
    const saved = load(KEYS.tally, isTally) ?? { count: 0, label: '' };
    let count = saved.count;
    const display = h('div', { className: 'wa-big wa-tally', attrs: { 'aria-live': 'polite' } });
    const label = h('input', { type: 'text', maxLength: 60, value: saved.label, placeholder: 'Visitors' });
    const step = numberInput(1, 1, 1000);
    const status = statusLine('');
    const ownKey = controlKeys(scope, root, 'input, textarea, select, button, a');
    const save = () => writeSetting(KEYS.tally, count === 0 && label.value === '' ? null : JSON.stringify({ count, label: label.value } satisfies Tally));
    // Reset sits beside the minus button, so a mis-tap can be undone until the next count.
    let beforeReset = 0;
    const undo = button('Undo reset', () => { const was = beforeReset; set(was); setStatus(status, `Count put back to ${was}.`); });
    undo.hidden = true;
    const set = (next: number) => {
      count = Math.max(-1_000_000_000, Math.min(1_000_000_000, next));
      display.textContent = String(count);
      undo.hidden = true;
      save();
    };
    const add = button('+', () => set(count + readNumber(step, 1, 1, 1000)), 'primary wa-tally-add');
    add.setAttribute('aria-label', 'Add');
    const less = button('−', () => set(count - readNumber(step, 1, 1, 1000)));
    less.setAttribute('aria-label', 'Take one away');
    const reset = button('Reset', () => {
      const was = count;
      set(0);
      setStatus(status, 'Count reset to 0.');
      if (was !== 0) { beforeReset = was; undo.hidden = false; }
    });
    label.addEventListener('input', save);
    scope.on(window, 'keydown', (event: KeyboardEvent) => {
      if (ownKey(event)) return;
      if (event.key === ' ' || event.key === 'ArrowUp' || event.key === '+') { event.preventDefault(); set(count + readNumber(step, 1, 1, 1000)); }
      else if (event.key === 'ArrowDown' || event.key === '-') { event.preventDefault(); set(count - readNumber(step, 1, 1, 1000)); }
    });
    set(count);
    root.append(
      display, row(add, less, reset, undo), status,
      h('div', { className: 'wa-row end' }, field('What you are counting', label), field('Step', step)),
      note('Space or the up arrow adds, the down arrow takes away. The count is kept in this browser until you reset it.'),
    );
    return scope.dispose;
  },
};

// ----- scoreboard -----

type Board = { names: string[]; scores: number[] };
const isBoard = (v: unknown): v is Board => !!v && typeof v === 'object' && Array.isArray((v as Board).names) && Array.isArray((v as Board).scores)
  && (v as Board).names.length >= 2 && (v as Board).names.length <= 6 && (v as Board).names.length === (v as Board).scores.length
  && (v as Board).names.every((n) => typeof n === 'string') && (v as Board).scores.every(Number.isSafeInteger);

export const scoreboard: WebApp = {
  ...scoreboardMeta,
  mount(root) {
    const scope = new Scope();
    let board: Board = load(KEYS.scoreboard, isBoard) ?? { names: ['Home', 'Away'], scores: [0, 0] };
    const grid = h('div', { className: 'wa-score-grid' });
    const status = statusLine('');
    const players = select(['2', '3', '4', '5', '6'], String(board.names.length));
    const save = () => writeSetting(KEYS.scoreboard, JSON.stringify(board));
    // A blank name still needs something to call the player.
    const nameOf = (i: number) => board.names[i]!.trim() || `Player ${i + 1}`;
    const lead = () => {
      const best = Math.max(...board.scores);
      const leaders = board.names.map((_, i) => nameOf(i)).filter((_, i) => board.scores[i] === best);
      setStatus(status, board.scores.every((s) => s === best) ? `All level on ${best}.` : leaders.length > 1 ? `${leaders.join(' and ')} lead with ${best}.` : `${leaders[0]} leads with ${best}.`);
    };
    const draw = () => {
      grid.replaceChildren(...board.names.map((name, i) => {
        const nameInput = h('input', { type: 'text', value: name, maxLength: 30, attrs: { 'aria-label': `Name of player ${i + 1}` } });
        // Read out when it changes, so a screen reader hears the new score after a button press.
        const score = h('div', { className: 'wa-score', textContent: String(board.scores[i]), attrs: { 'aria-live': 'polite', 'aria-atomic': 'true' } });
        const change = (by: number) => () => { board.scores[i]! += by; score.textContent = String(board.scores[i]); save(); lead(); };
        const plus = (by: number) => button(`+${by}`, change(by), by === 1 ? 'primary' : '');
        const buttons: [HTMLButtonElement, string][] = [[plus(1), 'Add 1 to'], [plus(2), 'Add 2 to'], [plus(3), 'Add 3 to'], [button('−1', change(-1)), 'Take 1 from']];
        const card = h('section', { className: 'wa-score-card', attrs: { role: 'group' } }, nameInput, score, row(...buttons.map(([b]) => b)));
        const label = () => {
          card.setAttribute('aria-label', nameOf(i));
          for (const [b, words] of buttons) b.setAttribute('aria-label', `${words} ${nameOf(i)}`);
        };
        nameInput.addEventListener('input', () => { board.names[i] = nameInput.value; save(); label(); lead(); });
        label();
        return card;
      }));
      lead();
    };
    players.addEventListener('change', () => {
      const n = Number(players.value);
      // Fewer players drops the last ones; ask first if that loses a score.
      const lost = board.names.slice(n).map((_, j) => n + j).filter((i) => board.scores[i] !== 0);
      if (lost.length && !confirm(`Remove ${lost.map(nameOf).join(' and ')} and ${lost.length === 1 ? 'that score' : 'their scores'}?`)) {
        players.value = String(board.names.length);
        return;
      }
      const names = Array.from({ length: n }, (_, i) => board.names[i] ?? `Player ${i + 1}`);
      board = { names, scores: Array.from({ length: n }, (_, i) => board.scores[i] ?? 0) };
      save();
      draw();
    });
    const reset = button('Reset scores', () => {
      if (board.scores.some((s) => s !== 0) && !confirm('Set every score back to 0?')) return;
      board.scores = board.scores.map(() => 0);
      save();
      draw();
    });
    draw();
    root.append(grid, status, h('div', { className: 'wa-row end' }, field('Players or teams', players), reset), note('Scores are kept in this browser, so a reload does not lose them.'));
    return scope.dispose;
  },
};

// ----- chess clock -----

export const chessClock: WebApp = {
  ...chessClockMeta,
  mount(root) {
    const scope = new Scope();
    const chime = makeChime(scope);
    const setTitle = titleKeeper(scope);
    const minutes = numberInput(5, 0.5, 180, 'any');
    const increment = numberInput(0, 0, 60);
    const status = statusLine('');
    const left = [0, 0];
    let turn: 0 | 1 | null = null;
    let since = 0;
    let moves = [0, 0];
    let over = false;
    const faces = [0, 1].map((i) => {
      const time = h('div', { className: 'wa-chess-time', attrs: { role: 'timer', 'aria-label': `${i ? 'Black' : 'White'} time` } });
      const face = button('', () => press(i as 0 | 1), 'wa-chess-face');
      face.append(h('span', { className: 'wa-chess-name', textContent: i ? 'Black' : 'White' }), time);
      face.setAttribute('aria-label', `${i ? 'Black' : 'White'}: end my move`);
      return { face, time };
    });
    const remaining = (i: number) => (turn === i ? Math.max(0, left[i]! - (Date.now() - since)) : left[i]!);
    const paint = () => {
      faces.forEach(({ face, time }, i) => {
        time.textContent = clock(remaining(i), remaining(i) < 10_000);
        face.dataset.state = turn === i ? 'running' : remaining(i) === 0 ? 'flag' : '';
      });
    };
    const reset = () => {
      const ms = readNumber(minutes, 5, 0.5, 180) * 60_000;
      left[0] = ms; left[1] = ms;
      turn = null; over = false; moves = [0, 0];
      setTitle(null);
      setStatus(status, 'Ready. Press Start to run White\'s clock.');
      sync();
      paint();
    };
    // Pressing your own clock ends your move: your time stops, the increment is added, the other side's time runs.
    function press(i: 0 | 1) {
      if (over || pausedTurn !== null) return;
      chime.arm();
      const now = Date.now();
      if (turn === null) {
        turn = (1 - i) as 0 | 1;
        since = now;
      } else if (turn === i) {
        left[i] = Math.max(0, left[i]! - (now - since)) + readNumber(increment, 0, 0, 60) * 1000;
        moves[i]!++;
        turn = (1 - i) as 0 | 1;
        since = now;
      } else return;
      setStatus(status, `${turn ? 'Black' : 'White'} to move.`);
      sync();
      paint();
    }
    function tick() {
      if (turn === null || over) return;
      if (remaining(turn) === 0) {
        left[turn] = 0;
        over = true;
        setStatus(status, `${turn ? 'Black' : 'White'} is out of time.`, 'error');
        setTitle('Flag fell');
        chime.play(3);
        const was = turn;
        turn = null;
        paint();
        faces[was]!.face.dataset.state = 'flag';
        sync();
        return;
      }
      paint();
      setTitle(`${clock(remaining(0))} – ${clock(remaining(1))}`);
    }
    const pause = button('Pause', () => {
      if (turn === null) return;
      left[turn] = remaining(turn);
      setStatus(status, `Paused with ${turn ? 'Black' : 'White'} to move.`);
      pausedTurn = turn;
      turn = null;
      sync();
      paint();
    });
    let pausedTurn: 0 | 1 | null = null;
    const resume = button('Resume', () => {
      if (pausedTurn === null || over) return;
      turn = pausedTurn;
      pausedTurn = null;
      since = Date.now();
      setStatus(status, `${turn ? 'Black' : 'White'} to move.`);
      sync();
    }, 'primary');
    const start = button('Start', () => {
      if (turn !== null || over) return;
      chime.arm();
      turn = 0;
      since = Date.now();
      setStatus(status, 'White to move.');
      sync();
      paint();
    }, 'primary');
    function sync() {
      pause.hidden = turn === null;
      resume.hidden = pausedTurn === null || turn !== null || over;
      start.hidden = turn !== null || pausedTurn !== null || over || moves[0]! + moves[1]! > 0;
    }
    // Reset sits beside Pause, so a game in progress is only thrown away after a yes.
    const keepGame = () => !over && (turn !== null || pausedTurn !== null || moves[0]! + moves[1]! > 0)
      && !confirm('Reset both clocks and end this game?');
    const presets = ([['1 + 0', 1, 0], ['3 + 2', 3, 2], ['5 + 0', 5, 0], ['10 + 0', 10, 0], ['15 + 10', 15, 10]] as const).map(([name, m, inc]) => button(name, () => {
      if (keepGame()) return;
      minutes.value = String(m);
      increment.value = String(inc);
      pausedTurn = null;
      reset();
    }));
    const ownKey = controlKeys(scope, root, 'input, textarea, select, button, a');
    scope.on(window, 'keydown', (event: KeyboardEvent) => {
      // Space on a clock face counts as the clock's key too: a face keeps focus after it is tapped, and Space would
      // otherwise press that face again (the wrong player's) instead of ending the current turn.
      const onFace = event.target instanceof HTMLElement && event.target.closest('.wa-chess-face') !== null;
      if ((ownKey(event) && !onFace) || event.key !== ' ') return;
      event.preventDefault();
      if (turn !== null) press(turn);
    });
    for (const input of [minutes, increment]) input.addEventListener('input', () => { if (turn === null && pausedTurn === null) reset(); });
    reset();
    scope.interval(tick, 100);
    root.append(
      h('div', { className: 'wa-chess' }, faces[0]!.face, faces[1]!.face), status,
      row(start, pause, resume, button('Reset', () => { if (keepGame()) return; pausedTurn = null; reset(); })),
      h('div', { className: 'wa-row end' }, field('Minutes each', minutes), field('Increment (seconds)', increment)),
      h('div', { className: 'wa-row', attrs: { role: 'group', 'aria-label': 'Time controls' } }, ...presets),
      note('Tap your own clock, or press the space bar, when you finish a move. The increment is added to your time after each move.'),
    );
    return scope.dispose;
  },
};

// ----- bingo caller -----

/** A uniform whole number below n from the secure generator. */
function randomBelow(n: number): number {
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    if (buffer[0]! < limit) return buffer[0]! % n;
  }
}

const LETTERS = 'BINGO';
const callName = (n: number, balls: number) => (balls === 75 ? `${LETTERS[Math.floor((n - 1) / 15)]} ${n}` : String(n));

export const bingoCaller: WebApp = {
  ...bingoCallerMeta,
  mount(root) {
    const scope = new Scope();
    const kind = select([['75', '75 balls'], ['90', '90 balls']], '75');
    const every = numberInput(5, 2, 60);
    const auto = check('Call automatically');
    const speak = check('Read numbers aloud');
    const current = h('div', { className: 'wa-big wa-bingo-now', attrs: { 'aria-live': 'polite', 'aria-label': 'Last number called' } });
    const status = statusLine('');
    const board = h('div', { className: 'wa-bingo-board', attrs: { role: 'list', 'aria-label': 'Board' } });
    const history = h('p', { className: 'wa-note' });
    let balls = 75;
    let called: number[] = [];
    let stopAuto: (() => void) | undefined;
    const cells = new Map<number, HTMLElement>();
    // The game in progress outlives a reload of this tab (sessionStorage: gone when the tab closes).
    const SAVED = SESSION_KEYS.bingo;
    const save = () => {
      try { sessionStorage.setItem(SAVED, JSON.stringify({ balls, called })); } catch { /* storage off: just forget */ }
    };
    const mark = (n: number) => {
      const cell = cells.get(n)!;
      cell.dataset.called = 'true';
      // Colour alone does not reach a screen reader, so the state is in the name too.
      cell.setAttribute('aria-label', `${callName(n, balls)}, called`);
    };
    const build = () => {
      balls = Number(kind.value);
      called = [];
      cells.clear();
      board.dataset.balls = String(balls);
      const items: HTMLElement[] = [];
      for (let n = 1; n <= balls; n++) {
        // On the 75-ball board each row of 15 is one letter; show it at the start of the row.
        if (balls === 75 && (n - 1) % 15 === 0) items.push(h('span', { className: 'wa-bingo-letter', textContent: LETTERS[(n - 1) / 15]!, attrs: { 'aria-hidden': 'true' } }));
        const cell = h('span', { className: 'wa-bingo-cell', textContent: String(n), attrs: { role: 'listitem', 'aria-label': `${callName(n, balls)}, not called` } });
        cells.set(n, cell);
        items.push(cell);
      }
      board.replaceChildren(...items);
      current.textContent = '–';
      history.textContent = '';
      setStatus(status, `0 of ${balls} called.`);
      save();
    };
    const say = (text: string) => {
      if (!speak.input.checked || !('speechSynthesis' in window)) return;
      speechSynthesis.cancel();
      speechSynthesis.speak(new SpeechSynthesisUtterance(text));
    };
    const call = () => {
      if (called.length >= balls) { setStatus(status, `All ${balls} numbers have been called.`, 'ok'); halt(); return; }
      const left = Array.from({ length: balls }, (_, i) => i + 1).filter((n) => !called.includes(n));
      const n = left[randomBelow(left.length)]!;
      called.push(n);
      mark(n);
      save();
      current.textContent = callName(n, balls);
      history.textContent = `Called so far: ${called.map((x) => callName(x, balls)).join(', ')}`;
      setStatus(status, `${called.length} of ${balls} called.`);
      say(callName(n, balls).replace(' ', ', '));
    };
    const halt = () => { stopAuto?.(); stopAuto = undefined; auto.input.checked = false; };
    scope.add(() => { if ('speechSynthesis' in window) speechSynthesis.cancel(); });
    auto.input.addEventListener('change', () => {
      stopAuto?.();
      stopAuto = auto.input.checked ? scope.interval(call, readNumber(every, 5, 2, 60) * 1000) : undefined;
    });
    every.addEventListener('input', () => { if (auto.input.checked) { stopAuto?.(); stopAuto = scope.interval(call, readNumber(every, 5, 2, 60) * 1000); } });
    // One slip on New game or the Game list must not lose a board in play.
    const startOver = () => called.length === 0 || called.length >= balls || confirm(`Start a new game? The ${called.length} numbers called so far will be cleared.`);
    kind.addEventListener('change', () => {
      if (!startOver()) { kind.value = String(balls); return; }
      halt();
      build();
    });
    // Read before build(), which saves the empty board over it.
    const saved = ((): { balls?: unknown; called?: unknown } | null => {
      try { return JSON.parse(sessionStorage.getItem(SAVED) ?? 'null') as { balls?: unknown; called?: unknown } | null; } catch { return null; }
    })();
    build();
    {
      const savedBalls = saved?.balls;
      const savedCalled = saved?.called;
      if ((savedBalls === 75 || savedBalls === 90) && Array.isArray(savedCalled) && savedCalled.length > 0
        && savedCalled.every((n) => Number.isInteger(n) && n >= 1 && n <= savedBalls) && new Set(savedCalled).size === savedCalled.length) {
        kind.value = String(savedBalls);
        build();
        called = savedCalled as number[];
        for (const n of called) mark(n);
        current.textContent = callName(called.at(-1)!, balls);
        history.textContent = `Called so far: ${called.map((x) => callName(x, balls)).join(', ')}`;
        setStatus(status, `${called.length} of ${balls} called (game restored).`);
        save();
      }
    }
    root.append(
      current, row(button('Call next number', call, 'primary'), button('New game', () => { if (!startOver()) return; halt(); build(); })), status,
      board, history,
      h('div', { className: 'wa-row end' }, field('Game', kind), field('Seconds between calls', every), auto.el, speak.el),
      note('Numbers are drawn with this device\'s secure random generator; each is equally likely and none comes twice.'),
    );
    return scope.dispose;
  },
};
