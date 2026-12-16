// CSV workbench: a sortable, filterable table, per-column facts, and a chart.
// Parsing uses the same RFC 4180 parser as the csv-* tools.
import { parseCsv } from '../../../src/engines/json-csv.ts';
import { buildChart, chartSvg, detectDelimiter, tidy, type ChartKind, type ChartSpec, type Combine } from '../../../src/engines/data/chart.ts';
import type { WebApp } from './types.ts';
import { Scope, button, check, copyButton, cssVar, field, filePicker, h, note, row, saveBlob, select, setStatus, statusLine, tabs } from './dom.ts';

const SAMPLE = 'month,region,orders,revenue\nJan,North,120,8400.50\nJan,South,95,6100\nFeb,North,134,9120.25\nFeb,South,101,6650\nMar,North,150,10400\nMar,South,88,5900.75\nApr,North,161,11250\nApr,South,112,7300';
const DELIMITERS = [['auto', 'Detect'], [',', 'Comma'], [';', 'Semicolon'], ['\t', 'Tab'], ['|', 'Pipe']] as const;
const PAGE = 250;

const toNumber = (text: string): number | undefined => {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
};

const quote = (text: string, delimiter: string) => (text.includes('"') || text.includes(delimiter) || /[\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

/** Draw a chart as an SVG element. Colours are resolved now so a saved file looks the same. */
function drawChart(spec: ChartSpec): SVGElement {
  const theme = { ink: cssVar('--text'), dim: cssVar('--dim'), line: cssVar('--line'), accent: cssVar('--accent'), panel: cssVar('--panel') };
  const parsed = new DOMParser().parseFromString(chartSvg(spec, theme), 'image/svg+xml');
  return document.importNode(parsed.documentElement, true) as unknown as SVGElement;
}

type Tab = 'table' | 'columns' | 'chart';

function csvApp(initial: Tab, meta: Omit<WebApp, 'category' | 'mount'>): WebApp {
  return {
    ...meta,
    category: 'data',
    mount(root, preset = {}) {
      const scope = new Scope();
      const source = h('textarea', { value: SAMPLE, spellcheck: false, rows: 7, wrap: 'off' });
      const delimiter = select(DELIMITERS, 'auto');
      const hasHeader = check('First row is the header', true);
      const status = statusLine('');
      const filter = h('input', { type: 'search', placeholder: 'Rows containing…' });

      let header: string[] = [];
      let rows: string[][] = [];
      let used = ',';
      let sortBy = -1;
      let descending = false;
      let shown = PAGE;
      let view: string[][] = [];
      // Columns holding only numbers, and the opened file's name (downloads are named after it).
      let numericColumns: number[] = [];
      let baseName: string | undefined;

      // --- table
      const table = h('table', { className: 'wa-table' });
      const tableWrap = h('div', { className: 'wa-table-wrap', tabIndex: 0, attrs: { role: 'region', 'aria-label': 'CSV rows' } }, table);
      const more = button('Show more rows', () => { shown += PAGE; renderTable(); });
      const count = h('span', { className: 'wa-note' });
      const compare = (a: string, b: string) => {
        const x = toNumber(a), y = toNumber(b);
        if (x !== undefined && y !== undefined) return x - y;
        if (x !== undefined) return -1;
        if (y !== undefined) return 1;
        return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
      };
      const computeView = () => {
        const needle = filter.value.trim().toLowerCase();
        view = needle ? rows.filter((r) => r.some((cell) => cell.toLowerCase().includes(needle))) : [...rows];
        if (sortBy >= 0) view.sort((a, b) => compare(a[sortBy] ?? '', b[sortBy] ?? '') * (descending ? -1 : 1));
      };
      const renderTable = () => {
        const head = h('tr', {}, h('th', { scope: 'col', textContent: '#' }), ...header.map((name, i) => {
          const sortButton = button(`${name}${sortBy === i ? (descending ? ' ↓' : ' ↑') : ''}`, () => {
            if (sortBy !== i) { sortBy = i; descending = false; }
            else if (!descending) descending = true;
            else sortBy = -1;
            shown = PAGE;
            computeView();
            renderTable();
            setStatus(status, sortBy < 0 ? 'Back to the original order.' : `Sorted by ${name}, ${descending ? 'descending' : 'ascending'}.`);
          });
          // A faint arrow says an unsorted heading can be clicked; it is left out of the button's name.
          if (sortBy !== i) sortButton.append(h('span', { className: 'sortable', textContent: ' ↕', attrs: { 'aria-hidden': 'true' } }));
          const th = h('th', { scope: 'col' }, sortButton);
          th.setAttribute('aria-sort', sortBy === i ? (descending ? 'descending' : 'ascending') : 'none');
          return th;
        }));
        const body = h('tbody', {}, ...view.slice(0, shown).map((r, i) =>
          h('tr', {}, h('th', { scope: 'row', textContent: String(i + 1) }), ...header.map((_, c) => {
            const cell = r[c] ?? '';
            return h('td', { textContent: cell, className: toNumber(cell) === undefined ? '' : 'num' });
          }))));
        table.replaceChildren(h('thead', {}, head), body);
        more.hidden = view.length <= shown;
        count.textContent = view.length === 0 && rows.length > 0
          ? `No rows match the filter (${rows.length} in total), ${header.length} columns.`
          : view.length === rows.length
            ? `${Math.min(shown, view.length)} of ${view.length} rows shown, ${header.length} column${header.length === 1 ? '' : 's'}.`
            : `${view.length} of ${rows.length} rows match the filter${view.length > shown ? `, the first ${shown} shown` : ''}, ${header.length} column${header.length === 1 ? '' : 's'}.`;
      };
      filter.addEventListener('input', () => { shown = PAGE; computeView(); renderTable(); });
      const exportCsv = () => [header, ...view].map((r) => r.map((cell) => quote(cell, used)).join(used)).join('\n');
      const exportJson = () => JSON.stringify(view.map((r) => Object.fromEntries(header.map((name, i) => [name, r[i] ?? '']))), null, 2);
      const tablePanel = h('div', {},
        h('div', { className: 'wa-row end' }, field('Filter', filter), copyButton(exportCsv, 'Copy as CSV'),
          button('Download CSV', () => saveBlob(new Blob([exportCsv()], { type: 'text/csv' }), `${baseName ?? 'table'}${filter.value.trim() ? '-filtered' : ''}.csv`)),
          button('Download JSON', () => saveBlob(new Blob([exportJson()], { type: 'application/json' }), `${baseName ?? 'table'}${filter.value.trim() ? '-filtered' : ''}.json`))),
        tableWrap, row(count, more),
        note('Click a column heading to sort by it. Copy and download give the rows as filtered and sorted here.'));

      // --- columns
      const columnsPanel = h('div');
      const renderColumns = () => {
        const facts = header.map((name, c) => {
          const cells = rows.map((r) => r[c] ?? '');
          const filled = cells.filter((cell) => cell.trim() !== '');
          const numbers = filled.map(toNumber).filter((v): v is number => v !== undefined);
          const numeric = filled.length > 0 && numbers.length === filled.length;
          const sorted = numeric ? [...numbers].sort((a, b) => a - b) : [];
          const sum = numbers.reduce((a, b) => a + b, 0);
          return [
            name, filled.length === 0 ? 'empty' : numeric ? 'number' : numbers.length > 0 ? 'mixed' : 'text',
            String(filled.length), String(cells.length - filled.length), String(new Set(cells).size),
            numeric ? tidy(sorted[0]!) : '', numeric ? tidy(sorted.at(-1)!) : '', numeric ? tidy(sum / numbers.length) : '', numeric ? tidy(sum) : '',
          ];
        });
        const headings = ['Column', 'Kind', 'Filled', 'Empty', 'Distinct', 'Min', 'Max', 'Mean', 'Sum'];
        columnsPanel.replaceChildren(h('div', { className: 'wa-table-wrap', tabIndex: 0, attrs: { role: 'region', 'aria-label': 'Column facts' } }, h('table', { className: 'wa-table' },
          h('thead', {}, h('tr', {}, ...headings.map((text) => h('th', { scope: 'col', textContent: text })))),
          h('tbody', {}, ...facts.map((f) => h('tr', {}, h('th', { scope: 'row', textContent: f[0]! }), ...f.slice(1).map((text, i) => h('td', { textContent: text, className: i > 0 ? 'num' : '' })))))),
        ), note('Numbers are read as written with a dot for decimals; cells such as "1,200" or "12%" count as text.'));
      };

      // --- chart
      // An alias page such as /line-graph-maker starts with its own kind of chart.
      const KINDS = [['bar', 'Bars'], ['line', 'Line'], ['scatter', 'Scatter'], ['pie', 'Pie'], ['donut', 'Donut'], ['histogram', 'Histogram'], ['box', 'Box plot']] as const;
      const kind = select(KINDS, KINDS.some(([value]) => value === preset.kind) ? String(preset.kind) : 'bar');
      const xColumn = select([]);
      const yColumn = select([]);
      const combine = select([['sum', 'Sum'], ['mean', 'Mean'], ['count', 'Count of rows'], ['min', 'Smallest'], ['max', 'Largest']], 'sum');
      const chartBox = h('div', { className: 'wa-chart' });
      const chartStatus = statusLine('');
      let chart: SVGElement | undefined;
      const renderChart = () => {
        chart = undefined;
        chartBox.replaceChildren();
        const xi = xColumn.selectedIndex, yi = yColumn.selectedIndex;
        if (xi < 0 || yi < 0 || rows.length === 0) return setStatus(chartStatus, 'Load some rows to draw a chart.');
        const chosen = kind.value as ChartKind;
        const scatter = chosen === 'scatter', histogram = chosen === 'histogram', box = chosen === 'box';
        combine.disabled = scatter || histogram || box;
        xColumn.disabled = histogram;
        const { spec, skipped, cut } = buildChart({ header, rows }, chosen, xi, yi, combine.value as Combine);
        const yName = header[yi]!, xName = header[xi]!;
        if (spec.ys.length === 0) {
          // Name only the columns that are not numbers, and say so when they are numbers with a decimal comma.
          const columns = (scatter ? [xi, yi] : [yi]).filter((c, n, all) => all.indexOf(c) === n && !numericColumns.includes(c));
          const names = (columns.length ? columns : scatter ? [xi, yi] : [yi]).map((c) => `"${header[c]}"`);
          const commas = columns.some((c) => rows.filter((r) => /^-?\d+(\.\d{3})*,\d+$/.test((r[c] ?? '').trim())).length > rows.length / 2);
          return setStatus(chartStatus, `Nothing to draw: ${names.join(' and ')} ${names.length > 1 ? 'need' : 'needs'} numbers.`
            + (commas ? ' Its numbers use a comma for decimals; only dot decimals are read (1.5, not 1,5).' : ''), 'error');
        }
        if ((chosen === 'pie' || chosen === 'donut') && spec.ys.some((value) => value < 0)) return setStatus(chartStatus, `A ${chosen} chart cannot show negative values; choose bars or a line for "${yName}".`, 'error');
        if ((chosen === 'pie' || chosen === 'donut') && spec.ys.every((value) => value === 0)) return setStatus(chartStatus, `Every value is 0, so a ${chosen} chart has nothing to show.`, 'error');
        chart = drawChart(spec);
        chartBox.append(chart);
        const what = scatter ? 'points' : histogram ? `bins of ${yName}` : box ? `boxes of ${yName}` : 'values';
        setStatus(chartStatus, `${spec.ys.length} ${what} drawn.${skipped ? ` ${skipped} rows without a number were left out.` : ''}${cut ? ` ${cut}` : ''}`, 'ok');
      };
      // A scatter plot needs numbers both ways: moving to it, a text X column gives way to a numeric one.
      kind.addEventListener('change', () => {
        if (kind.value !== 'scatter' || numericColumns.includes(xColumn.selectedIndex)) return;
        const other = numericColumns.find((c) => c !== yColumn.selectedIndex);
        if (other !== undefined) xColumn.selectedIndex = other;
      });
      for (const control of [kind, xColumn, yColumn, combine]) control.addEventListener('change', renderChart);
      const svgText = () => (chart ? new XMLSerializer().serializeToString(chart) : '');
      const chartName = (ext: string) => (baseName ? `${baseName}-chart.${ext}` : `chart.${ext}`);
      const savePng = () => {
        if (!chart) return;
        const url = URL.createObjectURL(new Blob([svgText()], { type: 'image/svg+xml' }));
        const image = new Image();
        image.onload = () => {
          const canvas = h('canvas', { width: 1520, height: 860 });
          canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
          URL.revokeObjectURL(url);
          canvas.toBlob((blob) => { if (blob) saveBlob(blob, chartName('png')); }, 'image/png');
        };
        image.onerror = () => { URL.revokeObjectURL(url); setStatus(chartStatus, 'The browser could not make the PNG.', 'error'); };
        image.src = url;
      };
      const chartPanel = h('div', {},
        h('div', { className: 'wa-row end' }, field('Chart', kind), field('Across (X)', xColumn), field('Up (Y)', yColumn), field('Rows sharing an X value', combine)),
        chartBox, chartStatus,
        row(button('Download SVG', () => { if (chart) saveBlob(new Blob([svgText()], { type: 'image/svg+xml' }), chartName('svg')); }), button('Download PNG', savePng)),
        note('The chart is a picture of the numbers in the table view; hover a bar, slice or point for its value. The Columns view gives the same figures as text.'));

      // --- loading
      const panels: Record<Tab, HTMLElement> = { table: tablePanel, columns: columnsPanel, chart: chartPanel };
      let currentTab: Tab = initial;
      const switcher = tabs<Tab>([['table', 'Table'], ['columns', 'Columns'], ['chart', 'Chart']], initial, (id) => {
        currentTab = id;
        for (const [key, panel] of Object.entries(panels)) panel.hidden = key !== id;
        if (id === 'chart') renderChart();
      });
      const load = () => {
        const text = source.value.replace(/^﻿/, '');
        used = delimiter.value === 'auto' ? detectDelimiter(text) : delimiter.value;
        let parsed: string[][];
        try {
          parsed = parseCsv(text, used).filter((r) => r.length > 1 || r[0] !== '');
        } catch (error) {
          return setStatus(status, (error as Error).message, 'error');
        }
        const width = parsed.reduce((max, r) => Math.max(max, r.length), 0);
        // A first row of nothing but numbers is data, not names: taking it as the header would lose a value.
        const allNumbers = (r: string[] | undefined) => !!r && r.some((cell) => cell.trim() !== '') && r.every((cell) => cell.trim() === '' || toNumber(cell) !== undefined);
        const numberRow = hasHeader.input.checked && allNumbers(parsed[0]);
        const first = hasHeader.input.checked && !numberRow ? parsed.shift() ?? [] : [];
        header = Array.from({ length: width }, (_, i) => first[i]?.trim() || `column ${i + 1}`);
        rows = parsed;
        sortBy = -1;
        shown = PAGE;
        const previous = [xColumn.selectedIndex, yColumn.selectedIndex];
        const numeric = header.map((_, c) => c).filter((c) => rows.length > 0 && rows.every((r) => (r[c] ?? '').trim() === '' || toNumber(r[c] ?? '') !== undefined) && rows.some((r) => (r[c] ?? '').trim() !== ''));
        numericColumns = numeric;
        const numericGuess = numeric[0] ?? -1;
        // Up (Y) starts on the first column of numbers other than X (an id column first must not push Y onto text).
        // A scatter plot needs numbers both ways, so it starts on the first two numeric columns.
        const scatterStart = kind.value === 'scatter' && numeric.length >= 2 ? numeric : undefined;
        // A box needs several numbers each, so a box plot groups by the text column with the fewest values (region, not month).
        const groups = header.map((_, c) => c).filter((c) => !numeric.includes(c))
          .map((c) => ({ c, n: new Set(rows.map((r) => r[c] ?? '')).size })).filter(({ n }) => n >= 2 && n < rows.length)
          .sort((a, b) => a.n - b.n)[0]?.c;
        const boxStart = kind.value === 'box' && groups !== undefined ? groups : undefined;
        for (const [i, control] of [xColumn, yColumn].entries()) {
          control.replaceChildren(...header.map((name, c) => h('option', { value: String(c), textContent: name })));
          const keep = previous[i]!;
          control.selectedIndex = keep >= 0 && keep < width ? keep : scatterStart ? scatterStart[i]! : i === 0 ? boxStart ?? 0 : (numeric.find((c) => c !== 0) ?? Math.max(numericGuess, Math.min(1, width - 1)));
        }
        computeView();
        renderTable();
        renderColumns();
        if (currentTab === 'chart') renderChart();
        // Odd rows are those that differ from the usual (most common) number of fields, named by their place in the file.
        const all = hasHeader.input.checked && !numberRow ? [first, ...rows] : rows;
        const lengths = new Map<number, number>();
        for (const r of all) lengths.set(r.length, (lengths.get(r.length) ?? 0) + 1);
        const usual = [...lengths].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? width;
        const odd = all.flatMap((r, i) => (r.length === usual ? [] : [i + 1]));
        const list = odd.length > 5 ? `${odd.slice(0, 5).join(', ')} …` : odd.join(', ');
        const raggedText = odd.length === 0 ? ''
          : odd.length === 1 ? ` 1 row (row ${list}) has ${all[odd[0]! - 1]!.length} fields; the others have ${usual}.`
          : ` ${odd.length} rows (rows ${list}) do not have the usual ${usual} fields.`;
        const name = DELIMITERS.find(([value]) => value === used)?.[1].toLowerCase() ?? used;
        setStatus(status, `${rows.length} row${rows.length === 1 ? '' : 's'}, ${width} column${width === 1 ? '' : 's'}, split on ${name}.${raggedText}${numberRow ? ' The first row is all numbers, so it is read as data, not column names.' : ''}`, odd.length ? '' : 'ok');
      };
      let pending = 0;
      scope.add(() => clearTimeout(pending));
      source.addEventListener('input', () => {
        clearTimeout(pending);
        pending = window.setTimeout(load, 400);
      });
      delimiter.addEventListener('change', load);
      hasHeader.input.addEventListener('change', load);
      const picker = filePicker('Open a CSV file', '.csv,.tsv,.tab,.txt,text/csv,text/tab-separated-values', async (file) => {
        const text = await file.text();
        if (scope.done) return;
        source.value = text;
        baseName = file.name.replace(/\.[^.]*$/, '').replace(/[\\/:*?"<>|]+/g, '-') || undefined;
        xColumn.selectedIndex = yColumn.selectedIndex = -1;
        xColumn.replaceChildren();
        yColumn.replaceChildren();
        load();
      }, root, 'The file is read in this page and not uploaded.');
      root.append(
        h('div', { className: 'wa-cols' },
          h('div', { className: 'wa-editor' }, field('CSV text', source)),
          h('div', {}, picker, h('div', { className: 'wa-row end' }, field('Delimiter', delimiter), hasHeader.el))),
        status, switcher.el, tablePanel, columnsPanel, chartPanel,
      );
      load();
      return scope.dispose;
    },
  };
}

export const csvStudio = csvApp('table', {
  id: 'csv-studio',
  name: 'CSV Workbench',
  description: 'Open a CSV file as a table you can sort and filter, see facts about each column, draw a chart, and export what you see.',
  keywords: ['csv viewer', 'spreadsheet', 'table', 'sort csv', 'filter csv', 'explore data', 'tsv'],
  features: [
    'Click a column heading to sort by it, with numbers in numeric order',
    'Filter to the rows that contain a piece of text',
    'Detects comma, semicolon, tab or pipe delimiters, or you choose one',
    'Facts for each column: kind, filled, empty, distinct, min, max, mean and sum',
    'Bar, line, scatter, pie, donut, histogram and box plot charts',
    'Rows that share an X value are combined by sum, mean, count, smallest or largest',
    'Points out rows with a different number of fields from the rest',
    'Copy or download the rows as filtered and sorted',
  ],
  opens: ['.csv,.tsv,.tab,.txt,text/csv,text/tab-separated-values'],
  saves: ['CSV', 'JSON', 'SVG', 'PNG'],
});

export const csvChart = csvApp('chart', {
  id: 'csv-chart',
  name: 'CSV Chart',
  description: 'Turn columns of a CSV file into a bar, line, pie or donut chart, a scatter plot, a histogram or a box plot, and save it as SVG or PNG.',
  keywords: ['plot csv', 'graph', 'bar chart', 'line chart', 'scatter plot', 'pie chart', 'donut chart', 'histogram', 'box plot', 'visualize data'],
  features: [
    'Bar, line, scatter, pie, donut, histogram and box plot charts',
    'Pick any column for X and Y',
    'Rows that share an X value are combined by sum, mean, count, smallest or largest',
    'Hover a bar, slice or point to read its value',
    'Says which rows were left out for not holding a number',
    'Also a sortable, filterable table and facts for each column',
  ],
  opens: ['.csv,.tsv,.tab,.txt,text/csv,text/tab-separated-values'],
  saves: ['SVG', 'PNG', 'CSV', 'JSON'],
});
