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

    const pick = (element: Element) => {
      for (const [number, b] of buttons) b.setAttribute('aria-pressed', String(number === element.number));
      cells.get('name')!.textContent = `${element.name} (${element.symbol})`;
      cells.get('number')!.textContent = String(element.number);
      cells.get('mass')!.textContent = massText(element) + (element.massIsotope ? ' (longest-lived isotope)' : '');
      cells.get('category')!.textContent = element.category;
      cells.get('place')!.textContent = `${element.group ?? 'f-block'}, ${element.period}, ${element.block}`;
      cells.get('configuration')!.textContent = element.configuration + (element.predicted ? ' (predicted)' : '');
      cells.get('state')!.textContent = element.state;
      setStatus(status, `${element.name}: atomic number ${element.number}.`);
    };

    for (const element of ELEMENTS) {
      const [r, c] = cellOf(element);
      const b = h('button', { type: 'button', title: element.name },
        h('span', { textContent: String(element.number) }), h('b', { textContent: element.symbol }), h('span', { textContent: element.name }));
      b.setAttribute('aria-label', `${element.number} ${element.name} (${element.symbol})`);
      b.setAttribute('aria-pressed', 'false');
      b.style.gridRow = String(r);
      b.style.gridColumn = String(c);
      b.style.setProperty('--cat', COLOURS[element.category]);
      b.addEventListener('click', () => pick(element));
      buttons.set(element.number, b);
      grid.append(b);
    }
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
      if (exact) pick(exact);
      else if (q) setStatus(status, count ? `${count} element${count === 1 ? '' : 's'} match.` : `No element matches "${search.value.trim()}".`);
    });

    root.append(
      row(field('Find an element', search, 'A symbol, name, atomic number or category.')),
      h('ul', { className: 'pt-legend' }, ...Object.entries(COLOURS).map(([name, colour]) => h('li', { textContent: name, attrs: { style: `--cat: ${colour}` } }))),
      h('div', { className: 'pt-wrap' }, grid),
      status, facts,
      note('Atomic masses are IUPAC standard atomic weights; a mass in brackets is the mass number of the longest-lived isotope of an element with no stable form. Lutetium and lawrencium sit in group 3.'),
    );
    return scope.dispose;
  },
};
