// Planning apps: a to-do list, a kanban board, a habit tracker and a mind map drawn
// from an outline. Everything is kept in this browser's localStorage under the keys
// in storage.ts; nothing is sent anywhere.
import { KEYS, readSetting, writeSetting } from '../storage.ts';
import { currentTheme } from '../theme.ts';
import { Scope, button, check, copyButton, field, h, note, row, saveBlob, setStatus, statusLine } from './dom.ts';
import { habitTrackerMeta, kanbanBoardMeta, mindMapMeta, todoListMeta } from './planner-meta.ts';
import type { WebApp } from './types.ts';
import './planner.css';

function load<T>(key: string, check: (value: unknown) => value is T): T | undefined {
  try {
    const value = JSON.parse(readSetting(key) ?? 'null') as unknown;
    return check(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

const newId = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const LIMIT = 500;

function iconButton(label: string, text: string, onClick: () => void, className = 'wa-mini'): HTMLButtonElement {
  const b = button(text, onClick, className);
  b.setAttribute('aria-label', label);
  b.title = label;
  return b;
}

// ----- to-do list -----

interface Todo { id: string; text: string; done: boolean }
const isTodos = (v: unknown): v is Todo[] => Array.isArray(v) && v.every((t) => isObj(t) && typeof t.id === 'string' && typeof t.text === 'string' && typeof t.done === 'boolean');

export const todoList: WebApp = {
  ...todoListMeta,
  mount(root) {
    const scope = new Scope();
    let todos: Todo[] = load(KEYS.todo, isTodos) ?? [];
    let filter: 'all' | 'active' | 'done' = 'all';
    const input = h('input', { type: 'text', maxLength: 300, placeholder: 'Buy milk', attrs: { 'aria-label': 'New task' } });
    const list = h('ul', { className: 'wa-todo', attrs: { 'aria-label': 'Tasks' } });
    const status = statusLine('');
    const save = () => writeSetting(KEYS.todo, todos.length ? JSON.stringify(todos) : null);
    const filters = h('div', { className: 'wa-tabs', attrs: { role: 'group', 'aria-label': 'Show' } });
    const filterButtons = (['all', 'active', 'done'] as const).map((f) => {
      const b = button(f === 'all' ? 'All' : f === 'active' ? 'To do' : 'Done', () => { filter = f; draw(); });
      filters.append(b);
      return [f, b] as const;
    });
    const shownNow = (todo: Todo) => filter === 'all' || (filter === 'done') === todo.done;
    // A task moves past the next task on screen: in "To do" or "Done" the tasks the filter hides are stepped over.
    const move = (i: number, by: number) => {
      let j = i + by;
      while (j >= 0 && j < todos.length && !shownNow(todos[j]!)) j += by;
      if (j < 0 || j >= todos.length) return;
      [todos[i], todos[j]] = [todos[j]!, todos[i]!];
      save();
      draw();
      (list.querySelector(`[data-id="${todos[j]!.id}"] .wa-mini[aria-label^="Move ${by < 0 ? 'up' : 'down'}"]`) as HTMLElement | null)?.focus();
    };
    const draw = () => {
      for (const [f, b] of filterButtons) b.setAttribute('aria-pressed', String(f === filter));
      // Redrawing replaces every row, so note which control of which row had focus and put it back after.
      const active = document.activeElement;
      const was = active instanceof HTMLElement && list.contains(active) ? active.closest('li') : null;
      const slot = was ? [...was.children].indexOf(active as Element) : -1;
      const place = was ? [...list.children].indexOf(was) : -1;
      const shown = todos.map((t, i) => [t, i] as const).filter(([t]) => shownNow(t));
      list.replaceChildren(...shown.map(([todo, i]) => {
        const box = h('input', { type: 'checkbox', checked: todo.done });
        box.addEventListener('change', () => { todo.done = box.checked; save(); draw(); });
        const text = h('input', { type: 'text', value: todo.text, maxLength: 300, className: 'wa-todo-text', attrs: { 'aria-label': 'Task' } });
        const up = iconButton('', '↑', () => move(i, -1));
        const down = iconButton('', '↓', () => move(i, 1));
        const remove = iconButton('', '×', () => { todos = todos.filter((t) => t !== todo); save(); draw(); setStatus(status, `Deleted "${todo.text}".`); });
        const name = () => {
          box.setAttribute('aria-label', `Done: ${todo.text}`);
          for (const [b, label] of [[up, 'Move up'], [down, 'Move down'], [remove, 'Delete']] as const) { b.setAttribute('aria-label', `${label}: ${todo.text}`); b.title = b.getAttribute('aria-label')!; }
        };
        name();
        // An edit renames the row in place, so Tab out of the box still lands on the next control.
        text.addEventListener('change', () => {
          const value = text.value.trim();
          if (value) { todo.text = value; text.value = value; name(); save(); return; }
          todos = todos.filter((t) => t !== todo);
          save();
          // Let focus land first, so the redraw can put it back on the next task.
          setTimeout(() => { if (!scope.done) draw(); });
        });
        return h('li', { attrs: { 'data-id': todo.id, 'data-done': String(todo.done) } }, box, text, up, down, remove);
      }));
      if (was) {
        const same = list.querySelector<HTMLElement>(`[data-id="${was.dataset.id}"]`);
        const next = (list.children[place] ?? list.children[place - 1])?.firstElementChild;
        ((same ? same.children[slot] : next) as HTMLElement | null | undefined ?? input).focus();
      }
      const left = todos.filter((t) => !t.done).length;
      if (todos.length === 0) setStatus(status, 'Nothing to do yet. Type a task and press Enter.');
      else setStatus(status, `${left} of ${todos.length} left to do.`);
    };
    const add = () => {
      const text = input.value.trim();
      if (!text) return;
      if (todos.length >= LIMIT) return setStatus(status, `The list holds up to ${LIMIT} tasks; clear some first.`, 'error');
      todos.push({ id: newId(), text, done: false });
      input.value = '';
      save();
      draw();
    };
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); add(); } });
    const clear = button('Clear done', () => { const n = todos.filter((t) => t.done).length; todos = todos.filter((t) => !t.done); save(); draw(); setStatus(status, `Cleared ${n} done task${n === 1 ? '' : 's'}.`); });
    const copy = copyButton(() => todos.map((t) => `- [${t.done ? 'x' : ' '}] ${t.text}`).join('\n'), 'Copy as text');
    draw();
    root.append(
      h('div', { className: 'wa-row end' }, field('New task', input), button('Add', add, 'primary')),
      filters, list, status, row(clear, copy),
      note('Your list is kept in this browser only. Copy as text gives a Markdown checklist.'),
    );
    return scope.dispose;
  },
};

// ----- kanban board -----

interface Card { id: string; text: string }
interface Column { id: string; title: string; cards: Card[] }
const isBoard = (v: unknown): v is Column[] => Array.isArray(v) && v.length > 0 && v.every((c) => isObj(c) && typeof c.id === 'string' && typeof c.title === 'string'
  && Array.isArray(c.cards) && c.cards.every((k: unknown) => isObj(k) && typeof k.id === 'string' && typeof k.text === 'string'));
const freshBoard = (): Column[] => ['To do', 'Doing', 'Done'].map((title) => ({ id: newId(), title, cards: [] }));

export const kanbanBoard: WebApp = {
  ...kanbanBoardMeta,
  mount(root) {
    const scope = new Scope();
    let board: Column[] = load(KEYS.kanban, isBoard) ?? freshBoard();
    const grid = h('div', { className: 'wa-kanban' });
    const status = statusLine('');
    const save = () => writeSetting(KEYS.kanban, JSON.stringify(board));
    let dragging: { card: Card; from: Column } | undefined;
    // A column's name for labels, with its position when another column shares the name.
    const nameOf = (column: Column) => {
      const i = board.indexOf(column);
      return board.some((c) => c !== column && c.title === column.title) ? `${column.title} (column ${i + 1})` : column.title;
    };
    const inColumn = (column: Column, selector: string) => grid.querySelector<HTMLElement>(`[data-column="${column.id}"] ${selector}`);
    const moveCard = (card: Card, from: Column, to: Column, at = to.cards.length) => {
      from.cards = from.cards.filter((c) => c !== card);
      to.cards.splice(Math.min(at, to.cards.length), 0, card);
      save();
      draw();
      setStatus(status, `Moved "${card.text}" to ${nameOf(to)}.`);
      (grid.querySelector(`[data-card="${card.id}"] textarea`) as HTMLElement | null)?.focus();
    };
    const draw = () => {
      grid.replaceChildren(...board.map((column, ci) => {
        const label = nameOf(column);
        const title = h('input', { type: 'text', value: column.title, maxLength: 40, className: 'wa-kanban-title', attrs: { 'aria-label': `Column ${ci + 1} name` } });
        title.addEventListener('change', () => {
          column.title = title.value.trim() || column.title;
          save();
          // Change also fires when Tab leaves the box: redraw once focus has moved, and put it back on the control
          // in the same place, so Tab goes on to the next control instead of back to the title.
          setTimeout(() => {
            const controls = () => [...grid.querySelectorAll<HTMLElement>('input, textarea, button, select')];
            const at = controls().indexOf(document.activeElement as HTMLElement);
            const elsewhere = at < 0 && document.activeElement !== document.body;
            draw();
            // Focus that left the board stays where it went.
            if (!elsewhere) (at >= 0 ? controls()[at] : inColumn(column, '.wa-kanban-title'))?.focus();
          });
        });
        const cards = h('ul', { className: 'wa-kanban-cards', attrs: { 'aria-label': `${label} cards` } });
        for (const [k, card] of column.cards.entries()) {
          const text = h('textarea', { value: card.text, rows: 2, maxLength: 500, attrs: { 'aria-label': `Card: ${card.text}` } });
          text.addEventListener('change', () => {
            const value = text.value.trim();
            if (value) card.text = value; else column.cards = column.cards.filter((c) => c !== card);
            save();
            draw();
          });
          const item = h('li', { className: 'wa-kanban-card', draggable: true, attrs: { 'data-card': card.id } }, text,
            h('div', { className: 'wa-kanban-tools' },
              // A handle to drag by: Firefox starts no drag from inside the card's text box.
              h('span', { className: 'wa-kanban-grip', textContent: '⠿', title: 'Drag to move', attrs: { 'aria-hidden': 'true' } }),
              ci > 0 ? iconButton(`Move "${card.text}" to ${nameOf(board[ci - 1]!)}`, '←', () => moveCard(card, column, board[ci - 1]!)) : null,
              k > 0 ? iconButton(`Move "${card.text}" up`, '↑', () => moveCard(card, column, column, k - 1)) : null,
              k < column.cards.length - 1 ? iconButton(`Move "${card.text}" down`, '↓', () => moveCard(card, column, column, k + 1)) : null,
              ci < board.length - 1 ? iconButton(`Move "${card.text}" to ${nameOf(board[ci + 1]!)}`, '→', () => moveCard(card, column, board[ci + 1]!)) : null,
              iconButton(`Delete "${card.text}"`, '×', () => {
                column.cards = column.cards.filter((c) => c !== card);
                save();
                draw();
                setStatus(status, `Deleted "${card.text}".`);
                // Keep the keyboard in place: the card that took its spot, else the one above, else the add box.
                const next = column.cards[k] ?? column.cards[k - 1];
                (next ? grid.querySelector<HTMLElement>(`[data-card="${next.id}"] textarea`) : inColumn(column, '.wa-kanban-add input'))?.focus();
              })));
          item.addEventListener('dragstart', (event) => { dragging = { card, from: column }; event.dataTransfer?.setData('text/plain', card.text); item.classList.add('dragging'); });
          item.addEventListener('dragend', () => { dragging = undefined; item.classList.remove('dragging'); });
          cards.append(item);
        }
        const section = h('section', { className: 'wa-kanban-col', attrs: { 'aria-label': label, 'data-column': column.id } });
        section.addEventListener('dragover', (event) => { if (dragging) { event.preventDefault(); section.classList.add('over'); } });
        section.addEventListener('dragleave', () => section.classList.remove('over'));
        section.addEventListener('drop', (event) => {
          event.preventDefault();
          section.classList.remove('over');
          if (!dragging) return;
          // Drop above the card under the pointer, or at the end.
          const target = (event.target as HTMLElement).closest<HTMLElement>('[data-card]');
          let at = target ? column.cards.findIndex((c) => c.id === target.dataset.card) : column.cards.length;
          if (at < 0) at = column.cards.length;
          // Within one column the dragged card is taken out first, so later places shift up by one.
          const own = dragging.from === column ? column.cards.indexOf(dragging.card) : -1;
          if (own >= 0 && own < at) at--;
          moveCard(dragging.card, dragging.from, column, at);
        });
        const input = h('input', { type: 'text', maxLength: 500, placeholder: 'Add a card', attrs: { 'aria-label': `New card in ${label}` } });
        const addCard = () => {
          const text = input.value.trim();
          if (!text) return;
          if (board.reduce((n, c) => n + c.cards.length, 0) >= LIMIT) return setStatus(status, `The board holds up to ${LIMIT} cards.`, 'error');
          column.cards.push({ id: newId(), text });
          save();
          draw();
          inColumn(column, '.wa-kanban-add input')?.focus();
        };
        input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); addCard(); } });
        const remove = board.length > 1 ? iconButton(`Delete column ${label}`, '×', () => {
          if (column.cards.length && !confirm(`Delete "${column.title}" and its ${column.cards.length} card${column.cards.length === 1 ? '' : 's'}?`)) return;
          board = board.filter((c) => c !== column);
          save();
          draw();
          grid.querySelectorAll<HTMLElement>('.wa-kanban-title')[Math.max(0, ci - 1)]?.focus();
        }) : null;
        section.append(h('div', { className: 'wa-kanban-head' }, title, h('span', { className: 'wa-kanban-count', textContent: String(column.cards.length) }), remove), cards,
          h('div', { className: 'wa-kanban-add' }, input, iconButton(`Add card to ${label}`, '+', addCard)));
        return section;
      }));
    };
    const addColumn = button('Add column', () => {
      if (board.length >= 8) return setStatus(status, 'A board has at most 8 columns.', 'error');
      board.push({ id: newId(), title: `Column ${board.length + 1}`, cards: [] });
      save();
      draw();
    });
    const reset = button('Clear board', () => {
      if (!confirm('Remove every card and go back to To do, Doing and Done?')) return;
      board = freshBoard();
      writeSetting(KEYS.kanban, null);
      draw();
      setStatus(status, 'Board cleared.');
    });
    const copy = copyButton(() => board.map((c) => `## ${c.title}\n${c.cards.map((k) => `- ${k.text}`).join('\n')}`).join('\n\n'), 'Copy as Markdown');
    draw();
    root.append(grid, status, row(addColumn, copy, reset), note('Drag cards between columns, or use the arrow buttons. The board is kept in this browser only.'));
    return scope.dispose;
  },
};

// ----- habit tracker -----

interface Habit { id: string; name: string; days: string[] }
const isHabits = (v: unknown): v is Habit[] => Array.isArray(v) && v.every((x) => isObj(x) && typeof x.id === 'string' && typeof x.name === 'string' && Array.isArray(x.days) && x.days.every((d: unknown) => typeof d === 'string'));

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** Current streak (ending today, or yesterday when today is not yet ticked) and the longest run. */
export function streaks(days: readonly string[], today: Date): { current: number; best: number } {
  const set = new Set(days);
  let current = 0;
  let cursor = set.has(dayKey(today)) ? today : addDays(today, -1);
  while (set.has(dayKey(cursor))) { current++; cursor = addDays(cursor, -1); }
  let best = 0;
  for (const day of set) {
    const [y, m, d] = day.split('-').map(Number) as [number, number, number];
    const start = new Date(y, m - 1, d);
    if (set.has(dayKey(addDays(start, -1)))) continue; // not the first day of a run
    let run = 0;
    let at = start;
    while (set.has(dayKey(at))) { run++; at = addDays(at, 1); }
    best = Math.max(best, run);
  }
  return { current, best };
}

export const habitTracker: WebApp = {
  ...habitTrackerMeta,
  mount(root) {
    const scope = new Scope();
    let habits: Habit[] = load(KEYS.habits, isHabits) ?? [];
    let offset = 0; // weeks back from this one
    const table = h('table', { className: 'wa-table wa-habits' });
    const status = statusLine('');
    const range = h('span', { className: 'wa-habit-range' });
    const save = () => writeSetting(KEYS.habits, habits.length ? JSON.stringify(habits) : null);
    const draw = () => {
      const today = new Date();
      const end = addDays(today, -7 * offset);
      const days = Array.from({ length: 7 }, (_, i) => addDays(end, i - 6));
      const fmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric' });
      range.textContent = `${days[0]!.toLocaleDateString()} – ${days[6]!.toLocaleDateString()}`;
      const month = dayKey(today).slice(0, 7);
      table.replaceChildren(
        h('thead', {}, h('tr', {}, h('th', { textContent: 'Habit', scope: 'col' }), ...days.map((d) => h('th', { textContent: fmt.format(d), scope: 'col', className: dayKey(d) === dayKey(today) ? 'today' : '' })),
          h('th', { textContent: 'Streak', scope: 'col' }), h('th', { textContent: 'Best', scope: 'col' }), h('th', { textContent: 'This month', scope: 'col' }), h('th', { textContent: '', scope: 'col' }))),
        h('tbody', {}, ...habits.map((habit) => {
          const { current, best } = streaks(habit.days, today);
          const cells = days.map((d) => {
            const key = dayKey(d);
            const on = habit.days.includes(key);
            const future = d > today;
            const b = button(on ? '✓' : '', () => {
              habit.days = on ? habit.days.filter((x) => x !== key) : [...habit.days, key].sort();
              save();
              draw();
              (table.querySelector(`[data-day="${key}"][data-habit="${habit.id}"]`) as HTMLElement | null)?.focus();
            }, 'wa-habit-day');
            b.disabled = future;
            b.dataset.day = key;
            b.dataset.habit = habit.id;
            b.setAttribute('aria-pressed', String(on));
            b.setAttribute('aria-label', `${habit.name}, ${d.toDateString()}`);
            return h('td', {}, b);
          });
          const name = h('input', { type: 'text', value: habit.name, maxLength: 60, attrs: { 'aria-label': 'Habit name' } });
          name.addEventListener('change', () => { habit.name = name.value.trim() || habit.name; save(); draw(); });
          return h('tr', {}, h('th', { scope: 'row' }, name), ...cells,
            h('td', { className: 'num', textContent: `${current} day${current === 1 ? '' : 's'}` }), h('td', { className: 'num', textContent: String(best) }),
            h('td', { className: 'num', textContent: String(habit.days.filter((d) => d.startsWith(month)).length) }),
            h('td', {}, iconButton(`Delete habit ${habit.name}`, '×', () => {
              if (habit.days.length && !confirm(`Delete "${habit.name}" and its ${habit.days.length} ticked days?`)) return;
              habits = habits.filter((x) => x !== habit);
              save();
              draw();
            })));
        })),
      );
      next.disabled = offset === 0;
      setStatus(status, habits.length === 0 ? 'Add a habit to start, such as "Walk 20 minutes".' : `${habits.filter((x) => x.days.includes(dayKey(today))).length} of ${habits.length} done today.`);
    };
    const input = h('input', { type: 'text', maxLength: 60, placeholder: 'Read 10 pages', attrs: { 'aria-label': 'New habit' } });
    const add = () => {
      const name = input.value.trim();
      if (!name) return;
      if (habits.length >= 30) return setStatus(status, 'Track up to 30 habits.', 'error');
      habits.push({ id: newId(), name, days: [] });
      input.value = '';
      save();
      draw();
    };
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); add(); } });
    const prev = button('← Earlier week', () => { offset++; draw(); });
    const next = button('Later week →', () => { offset = Math.max(0, offset - 1); draw(); });
    const wrap = h('div', { className: 'wa-table-wrap' }, table);
    draw();
    root.append(
      h('div', { className: 'wa-row end' }, field('New habit', input), button('Add', add, 'primary')),
      row(prev, range, next), wrap, status,
      note('Tap a day to tick it. A streak counts days in a row up to today (or yesterday, until you tick today). Kept in this browser only.'),
    );
    // On a narrow screen start at the right end, so today and the streaks show beside the sticky names.
    requestAnimationFrame(() => { wrap.scrollLeft = wrap.scrollWidth; });
    return scope.dispose;
  },
};

// ----- mind map -----

export interface MapNode { text: string; children: MapNode[] }

/** Read an indented outline (spaces, tabs, or "-", "*", "+" bullets) as a tree; the first line is the centre. */
export function parseOutline(text: string): MapNode | undefined {
  const lines = text.split(/\r?\n/).map((raw) => {
    const indent = raw.match(/^[ \t]*/)![0].replace(/\t/g, '    ').length;
    return { indent, text: raw.trim().replace(/^([-*+]|\d+[.)])\s+/, '') };
  }).filter((l) => l.text !== '');
  if (lines.length === 0) return undefined;
  const root: MapNode = { text: lines[0]!.text, children: [] };
  const stack: { indent: number; node: MapNode }[] = [];
  for (const line of lines.slice(1)) {
    while (stack.length && stack[stack.length - 1]!.indent >= line.indent) stack.pop();
    const node: MapNode = { text: line.text, children: [] };
    (stack.length ? stack[stack.length - 1]!.node : root).children.push(node);
    stack.push({ indent: line.indent, node });
  }
  return root;
}

const BRANCH_COLOURS = ['#e4572e', '#2e86ab', '#7bb661', '#f3a712', '#8e5bd0', '#d1495b', '#00a6a6', '#c17c74'];

interface Placed { node: MapNode; x: number; y: number; w: number; h: number; side: 1 | -1; colour: string; depth: number }

/** Lay the tree out with the centre in the middle and first-level branches split between the right and left. */
function layoutMap(root: MapNode, measure: (text: string, depth: number) => number): { placed: Placed[]; links: [Placed, Placed][]; width: number; height: number } {
  const ROW = 34;
  const GAP = 40;
  const leaves = (n: MapNode): number => (n.children.length ? n.children.reduce((s, c) => s + leaves(c), 0) : 1);
  const total = root.children.reduce((s, c) => s + leaves(c), 0);
  const right: MapNode[] = [];
  const left: MapNode[] = [];
  let acc = 0;
  for (const child of root.children) { (acc < total / 2 ? right : left).push(child); acc += leaves(child); }
  const placed: Placed[] = [];
  const links: [Placed, Placed][] = [];
  const centre: Placed = { node: root, x: 0, y: 0, w: measure(root.text, 0), h: 44, side: 1, colour: '#333', depth: 0 };
  placed.push(centre);
  const place = (nodes: MapNode[], side: 1 | -1) => {
    const height = nodes.reduce((s, n) => s + leaves(n), 0) * ROW;
    let top = -height / 2;
    const walk = (node: MapNode, parent: Placed, depth: number, colour: string, start: number) => {
      const span = leaves(node) * ROW;
      const w = measure(node.text, depth);
      const x = side === 1 ? parent.x + parent.w / 2 + GAP + w / 2 : parent.x - parent.w / 2 - GAP - w / 2;
      const p: Placed = { node, x: depth === 1 ? x + side * 10 : x, y: start + span / 2, w, h: 26, side, colour, depth };
      placed.push(p);
      links.push([parent, p]);
      let at = start;
      for (const child of node.children) { walk(child, p, depth + 1, colour, at); at += leaves(child) * ROW; }
    };
    nodes.forEach((node, i) => {
      const colour = BRANCH_COLOURS[(side === 1 ? i : right.length + i) % BRANCH_COLOURS.length]!;
      walk(node, centre, 1, colour, top);
      top += leaves(node) * ROW;
    });
  };
  place(right, 1);
  place(left, -1);
  const minX = Math.min(...placed.map((p) => p.x - p.w / 2)) - 20;
  const maxX = Math.max(...placed.map((p) => p.x + p.w / 2)) + 20;
  const minY = Math.min(...placed.map((p) => p.y - p.h / 2)) - 20;
  const maxY = Math.max(...placed.map((p) => p.y + p.h / 2)) + 20;
  for (const p of placed) { p.x -= minX; p.y -= minY; }
  return { placed, links, width: Math.ceil(maxX - minX), height: Math.ceil(maxY - minY) };
}

const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FONT = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';

function mapSvg(root: MapNode, dark: boolean): { svg: string; width: number; height: number; centre: { x: number; y: number } } {
  const probe = document.createElement('canvas').getContext('2d')!;
  const measure = (text: string, depth: number) => {
    probe.font = `${depth === 0 ? 600 : depth === 1 ? 600 : 400} ${depth === 0 ? 18 : 14}px ${FONT}`;
    return Math.ceil(probe.measureText(text).width) + (depth === 0 ? 36 : 20);
  };
  const { placed, links, width, height } = layoutMap(root, measure);
  const ink = dark ? '#f2f2f2' : '#1f1f1f';
  const paper = dark ? '#1b1b1b' : '#ffffff';
  const paths = links.map(([a, b]) => {
    const x1 = a.x + (b.side * a.w) / 2;
    const x2 = b.x - (b.side * b.w) / 2;
    const mid = (x1 + x2) / 2;
    return `<path d="M${x1.toFixed(1)} ${a.y.toFixed(1)} C${mid.toFixed(1)} ${a.y.toFixed(1)} ${mid.toFixed(1)} ${b.y.toFixed(1)} ${x2.toFixed(1)} ${b.y.toFixed(1)}" fill="none" stroke="${b.colour}" stroke-width="${b.depth === 1 ? 3 : 2}"/>`;
  });
  const boxes = placed.map((p) => {
    const x = p.x - p.w / 2;
    const y = p.y - p.h / 2;
    if (p.depth === 0) return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${p.w}" height="${p.h}" rx="22" fill="${ink}"/><text x="${p.x.toFixed(1)}" y="${p.y.toFixed(1)}" fill="${paper}" font-size="18" font-weight="600" text-anchor="middle" dominant-baseline="central">${xmlEscape(p.node.text)}</text>`;
    if (p.depth === 1) return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${p.w}" height="${p.h}" rx="13" fill="${paper}" stroke="${p.colour}" stroke-width="2"/><text x="${p.x.toFixed(1)}" y="${p.y.toFixed(1)}" fill="${ink}" font-size="14" font-weight="600" text-anchor="middle" dominant-baseline="central">${xmlEscape(p.node.text)}</text>`;
    return `<text x="${p.x.toFixed(1)}" y="${p.y.toFixed(1)}" fill="${ink}" font-size="14" text-anchor="middle" dominant-baseline="central">${xmlEscape(p.node.text)}</text>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}"><rect width="100%" height="100%" fill="${paper}"/>${paths.join('')}${boxes.join('')}</svg>`;
  const middle = placed.find((p) => p.depth === 0);
  return { svg, width, height, centre: { x: middle?.x ?? width / 2, y: middle?.y ?? height / 2 } };
}

const SAMPLE_OUTLINE = 'Trip to Lisbon\n  Travel\n    Flights\n    Airport transfer\n  Stay\n    Alfama flat\n  See\n    Belém Tower\n    Tram 28\n    LX Factory\n  Eat\n    Pastéis de nata\n    Seafood';

export const mindMap: WebApp = {
  ...mindMapMeta,
  mount(root) {
    const scope = new Scope();
    const area = h('textarea', { rows: 16, spellcheck: true, value: readSetting(KEYS.mindMap) ?? SAMPLE_OUTLINE, attrs: { 'aria-label': 'Outline' } });
    const stage = h('div', { className: 'wa-mindmap', attrs: { role: 'img', 'aria-label': 'Mind map' } });
    const status = statusLine('');
    const fit = check('Fit the map to the panel', true);
    let current: ReturnType<typeof mapSvg> | undefined;
    // Fitted, the map shrinks to the panel; at actual size the panel scrolls, so bring the centre idea into view.
    const place = () => {
      stage.classList.toggle('fit', fit.input.checked);
      if (!current || fit.input.checked) return;
      stage.scrollLeft = current.centre.x - stage.clientWidth / 2;
      stage.scrollTop = current.centre.y - stage.clientHeight / 2;
    };
    fit.input.addEventListener('change', place);
    const draw = () => {
      const tree = parseOutline(area.value);
      if (!tree) { stage.replaceChildren(); current = undefined; setStatus(status, 'Type a central idea on the first line, then indented ideas below it.'); return; }
      const count = (n: MapNode): number => 1 + n.children.reduce((s, c) => s + count(c), 0);
      if (count(tree) > 400) { setStatus(status, 'The map is limited to 400 ideas.', 'error'); return; }
      current = mapSvg(tree, currentTheme() === 'dark');
      const doc = new DOMParser().parseFromString(current.svg, 'image/svg+xml');
      stage.replaceChildren(document.importNode(doc.documentElement, true));
      stage.setAttribute('aria-label', `Mind map of ${tree.text} with ${count(tree) - 1} ideas`);
      place();
      setStatus(status, `${count(tree) - 1} idea${count(tree) === 2 ? '' : 's'} around "${tree.text}".`);
    };
    let pending = 0;
    area.addEventListener('input', () => {
      writeSetting(KEYS.mindMap, area.value === SAMPLE_OUTLINE ? null : area.value);
      clearTimeout(pending);
      pending = window.setTimeout(draw, 150);
    });
    scope.add(() => clearTimeout(pending));
    // Tab and Shift+Tab indent and outdent the current line. Escape lets the next Tab leave the box, so it is not a trap.
    let release = false;
    area.addEventListener('focus', () => { release = false; });
    area.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { release = true; return; }
      if (event.key !== 'Tab') { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) release = false; return; }
      if (release) return;
      event.preventDefault();
      const start = area.value.lastIndexOf('\n', area.selectionStart - 1) + 1;
      const line = area.value.slice(start);
      const caret = area.selectionStart;
      if (event.shiftKey) {
        const cut = /^( {1,2}|\t)/.exec(line)?.[0].length ?? 0;
        area.setRangeText('', start, start + cut, 'preserve');
        area.selectionStart = area.selectionEnd = Math.max(start, caret - cut);
      } else {
        area.setRangeText('  ', start, start, 'preserve');
        area.selectionStart = area.selectionEnd = caret + 2;
      }
      area.dispatchEvent(new Event('input'));
    });
    const saveSvg = button('Save SVG', () => { if (current) saveBlob(new Blob([current.svg], { type: 'image/svg+xml' }), 'mind-map.svg'); });
    const savePng = button('Save PNG', async () => {
      if (!current) return;
      const image = new Image();
      const url = scope.url(new Blob([current.svg], { type: 'image/svg+xml' }));
      image.src = url;
      await image.decode();
      const canvas = h('canvas', { width: current.width * 2, height: current.height * 2 });
      const c = canvas.getContext('2d')!;
      c.scale(2, 2);
      c.drawImage(image, 0, 0);
      canvas.toBlob((blob) => { if (blob) saveBlob(blob, 'mind-map.png'); }, 'image/png');
    });
    const reset = button('Start again', () => {
      if (area.value !== SAMPLE_OUTLINE && !confirm('Start again from the sample outline? Your outline will be replaced.')) return;
      area.value = SAMPLE_OUTLINE; writeSetting(KEYS.mindMap, null); draw(); });
    draw();
    root.append(
      h('div', { className: 'wa-mindmap-layout' }, field('Outline: one idea per line, indent to branch off', area, 'Tab indents, Shift+Tab outdents. Press Esc, then Tab, to leave the box.'), stage),
      status, row(saveSvg, savePng, reset, fit.el),
      note('The first line is the centre; each indented line hangs off the line above it. The outline is kept in this browser only.'),
    );
    return scope.dispose;
  },
};
