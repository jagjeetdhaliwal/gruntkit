// An interactive periodic table, drawn from the same data as the element-lookup tool.
import './everyday.css';
import { ELEMENTS, findElement, type Element, type ElementCategory } from '../../../src/engines/everyday/elements.ts';
import { periodicTableMeta } from './everyday-meta.ts';
import { Scope, field, h, note, row, setStatus, statusLine } from './dom.ts';
import type { WebApp } from './types.ts';

const COLOURS: Record<ElementCategory, string> = {
  'alkali metal': '#e4572e', 'alkaline earth metal': '#f3a712', 'transition metal': '#5b8def', 'post-transition metal': '#8e9aaf',
  metalloid: '#2bb39b', nonmetal: '#5fbf3f', halogen: '#c86fd1', 'noble gas': '#8a63d2', lanthanide: '#e86a92', actinide: '#b5653a',
};

/** Row and column of an element's cell: the main table, then the two f-block rows. */
function cellOf(element: Element): [row: number, column: number] {
  if (element.group !== null) return [element.period, element.group];
  const first = element.period === 6 ? 57 : 89;
  return [element.period === 6 ? 9 : 10, 3 + element.number - first];
}

/** Grid rows that hold elements, top to bottom (row 8 is the gap above the f-block). */
const ROWS = [1, 2, 3, 4, 5, 6, 7, 9, 10];

const massText = (element: Element) => (element.massIsotope ? `[${element.mass}]` : String(element.mass));

export const periodicTable: WebApp = {
  ...periodicTableMeta,
  mount(root) {
    const scope = new Scope();
    const search = h('input', { type: 'search', placeholder: 'Fe, iron or 26', autocomplete: 'off' });
    const grid = h('div', { className: 'pt-grid', attrs: { role: 'group', 'aria-label': 'Periodic table' } });
    const status = statusLine('Pick an element.');
    const cells = new Map<string, HTMLElement>();
    const facts = h('dl', { className: 'wa-facts', attrs: { 'aria-label': 'Element details' } }, ...[
      ['name', 'Element'], ['number', 'Atomic number'], ['mass', 'Atomic mass'], ['category', 'Category'],
      ['place', 'Group, period, block'], ['configuration', 'Electron configuration'], ['state', 'State at 20 °C'],
    ].map(([key, label]) => {
      const value = h('dd', { textContent: '–' });
      cells.set(key!, value);
      return h('div', {}, h('dt', { textContent: label! }), value);
    }));
    const buttons = new Map<number, HTMLButtonElement>();
    // Elements in each grid row, left to right, for arrow-key movement.
    const rows = new Map<number, Element[]>(ROWS.map((r) => [r, []]));
    let picked: Element | undefined;

    const pickedText = (element: Element) => `${element.name}: atomic number ${element.number}.`;
    const pick = (element: Element) => {
      picked = element;
      for (const [number, b] of buttons) b.setAttribute('aria-pressed', String(number === element.number));
      cells.get('name')!.textContent = `${element.name} (${element.symbol})`;
      cells.get('number')!.textContent = String(element.number);
      cells.get('mass')!.textContent = massText(element) + (element.massIsotope ? ' (longest-lived isotope)' : '');
      cells.get('category')!.textContent = element.category;
      cells.get('place')!.textContent = `${element.group ?? 'none (f-block)'}, ${element.period}, ${element.block}`;
      cells.get('configuration')!.textContent = element.configuration + (element.predicted ? ' (predicted)' : '');
      cells.get('state')!.textContent = element.state;
      setStatus(status, pickedText(element));
    };

    // One Tab stop for the whole table; the arrow keys move between cells.
    const focusCell = (element: Element) => {
      for (const [number, b] of buttons) b.tabIndex = number === element.number ? 0 : -1;
      buttons.get(element.number)!.focus();
    };
    const neighbour = (element: Element, key: string): Element | undefined => {
      const [r, c] = cellOf(element);
      const line = rows.get(r)!;
      const at = line.indexOf(element);
      if (key === 'ArrowLeft') return line[at - 1];
      if (key === 'ArrowRight') return line[at + 1];
      if (key === 'Home') return line[0];
      if (key === 'End') return line[line.length - 1];
      const next = rows.get(ROWS[ROWS.indexOf(r) + (key === 'ArrowDown' ? 1 : -1)] ?? 0);
      if (!next) return undefined;
      // The cell straight above or below, or the nearest one in that row.
      return next.reduce((best, e) => (Math.abs(cellOf(e)[1] - c) < Math.abs(cellOf(best)[1] - c) ? e : best));
    };

    for (const element of ELEMENTS) {
      const [r, c] = cellOf(element);
      const b = h('button', { type: 'button', title: element.name, tabIndex: element.number === 1 ? 0 : -1 },
        h('span', { textContent: String(element.number) }), h('b', { textContent: element.symbol }), h('span', { textContent: element.name }));
      b.setAttribute('aria-label', `${element.number} ${element.name} (${element.symbol})`);
      b.setAttribute('aria-pressed', 'false');
      b.style.gridRow = String(r);
      b.style.gridColumn = String(c);
      b.style.setProperty('--cat', COLOURS[element.category]);
      b.addEventListener('click', () => {
        for (const [number, other] of buttons) other.tabIndex = number === element.number ? 0 : -1;
        pick(element);
      });
      b.addEventListener('keydown', (event) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const to = neighbour(element, event.key);
        if (to) focusCell(to);
      });
      buttons.set(element.number, b);
      rows.get(r)!.push(element);
      grid.append(b);
    }
    for (const line of rows.values()) line.sort((a, b) => cellOf(a)[1] - cellOf(b)[1]);
    // Labels for the two f-block rows, and a gap above them.
    grid.append(
      h('div', { className: 'pt-gap', attrs: { style: 'grid-row: 8; grid-column: 1 / -1' } }),
      h('span', { className: 'pt-label', textContent: 'Lanthanides', attrs: { style: 'grid-row: 9; grid-column: 1 / 3' } }),
      h('span', { className: 'pt-label', textContent: 'Actinides', attrs: { style: 'grid-row: 10; grid-column: 1 / 3' } }),
    );

    scope.on(search, 'input', () => {
      const q = search.value.trim().toLowerCase();
      const exact = q ? findElement(q) : undefined;
      let count = 0;
      for (const element of ELEMENTS) {
        const match = q === '' || element === exact || element.name.toLowerCase().includes(q) || element.category.includes(q);
        buttons.get(element.number)!.classList.toggle('dim', !match);
        if (match) count++;
      }
      if (exact) {
        pick(exact);
        for (const [number, b] of buttons) b.tabIndex = number === exact.number ? 0 : -1;
      } else if (q) setStatus(status, count ? `${count} element${count === 1 ? '' : 's'} match.` : `No element matches "${search.value.trim()}".`);
      else setStatus(status, picked ? pickedText(picked) : 'Pick an element.');
    });

    // The details sit above the table so a pick shows without scrolling.
    root.append(
      row(field('Find an element', search, 'A symbol, name, atomic number or category.')),
      status, facts,
      h('ul', { className: 'pt-legend' }, ...Object.entries(COLOURS).map(([name, colour]) => h('li', { textContent: name, attrs: { style: `--cat: ${colour}` } }))),
      h('div', { className: 'pt-wrap' }, grid),
      note('In the table, the arrow keys move between elements and Enter picks one. Atomic masses are IUPAC standard atomic weights; a mass in brackets is the mass number of the longest-lived isotope of an element with no stable form. Lutetium and lawrencium sit in group 3.'),
    );
    return scope.dispose;
  },
};
