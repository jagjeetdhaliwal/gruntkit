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

function csvApp(initial: Tab, meta: Pick<WebApp, 'id' | 'name' | 'description' | 'keywords'>): WebApp {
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
          const th = h('th', { scope: 'col' }, button(`${name}${sortBy === i ? (descending ? ' ↓' : ' ↑') : ''}`, () => {
            if (sortBy !== i) { sortBy = i; descending = false; }
            else if (!descending) descending = true;
            else sortBy = -1;
            shown = PAGE;
            computeView();
            renderTable();
            setStatus(status, sortBy < 0 ? 'Back to the original order.' : `Sorted by ${name}, ${descending ? 'descending' : 'ascending'}.`);
          }));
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
        count.textContent = `${Math.min(shown, view.length)} of ${view.length} rows shown${view.length === rows.length ? '' : ` (${rows.length} in total)`}, ${header.length} columns.`;
      };
      filter.addEventListener('input', () => { shown = PAGE; computeView(); renderTable(); });
      const exportCsv = () => [header, ...view].map((r) => r.map((cell) => quote(cell, used)).join(used)).join('\n');
      const exportJson = () => JSON.stringify(view.map((r) => Object.fromEntries(header.map((name, i) => [name, r[i] ?? '']))), null, 2);
      const tablePanel = h('div', {},
        h('div', { className: 'wa-row end' }, field('Filter', filter), copyButton(exportCsv, 'Copy as CSV'),
          button('Download CSV', () => saveBlob(new Blob([exportCsv()], { type: 'text/csv' }), 'table.csv')),
          button('Download JSON', () => saveBlob(new Blob([exportJson()], { type: 'application/json' }), 'table.json'))),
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
        if (spec.ys.length === 0) return setStatus(chartStatus, `Nothing to draw: "${yName}"${scatter ? ` and "${xName}" need` : ' needs'} numbers.`, 'error');
        if ((chosen === 'pie' || chosen === 'donut') && spec.ys.some((value) => value < 0)) return setStatus(chartStatus, `A ${chosen} chart cannot show negative values; choose bars or a line for "${yName}".`, 'error');
        if ((chosen === 'pie' || chosen === 'donut') && spec.ys.every((value) => value === 0)) return setStatus(chartStatus, `Every value is 0, so a ${chosen} chart has nothing to show.`, 'error');
        chart = drawChart(spec);
        chartBox.append(chart);
        const what = scatter ? 'points' : histogram ? `bins of ${yName}` : box ? `boxes of ${yName}` : 'values';
        setStatus(chartStatus, `${spec.ys.length} ${what} drawn.${skipped ? ` ${skipped} rows without a number were left out.` : ''}${cut ? ` ${cut}` : ''}`, 'ok');
      };
      for (const control of [kind, xColumn, yColumn, combine]) control.addEventListener('change', renderChart);
      const svgText = () => (chart ? new XMLSerializer().serializeToString(chart) : '');
      const savePng = () => {
        if (!chart) return;
        const url = URL.createObjectURL(new Blob([svgText()], { type: 'image/svg+xml' }));
        const image = new Image();
        image.onload = () => {
          const canvas = h('canvas', { width: 1520, height: 860 });
          canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
          URL.revokeObjectURL(url);
          canvas.toBlob((blob) => { if (blob) saveBlob(blob, 'chart.png'); }, 'image/png');
        };
        image.onerror = () => { URL.revokeObjectURL(url); setStatus(chartStatus, 'The browser could not make the PNG.', 'error'); };
        image.src = url;
      };
      const chartPanel = h('div', {},
        h('div', { className: 'wa-row end' }, field('Chart', kind), field('Across (X)', xColumn), field('Up (Y)', yColumn), field('Rows sharing an X value', combine)),
        chartBox, chartStatus,
        row(button('Download SVG', () => { if (chart) saveBlob(new Blob([svgText()], { type: 'image/svg+xml' }), 'chart.svg'); }), button('Download PNG', savePng)),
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
        const first = hasHeader.input.checked ? parsed.shift() ?? [] : [];
        header = Array.from({ length: width }, (_, i) => first[i]?.trim() || `column ${i + 1}`);
        rows = parsed;
        sortBy = -1;
        shown = PAGE;
        const previous = [xColumn.selectedIndex, yColumn.selectedIndex];
        const numeric = header.map((_, c) => c).filter((c) => rows.length > 0 && rows.every((r) => (r[c] ?? '').trim() === '' || toNumber(r[c] ?? '') !== undefined) && rows.some((r) => (r[c] ?? '').trim() !== ''));
        const numericGuess = numeric[0] ?? -1;
        // A scatter plot needs numbers both ways, so it starts on the first two numeric columns.
        const scatterStart = kind.value === 'scatter' && numeric.length >= 2 ? numeric : undefined;
        for (const [i, control] of [xColumn, yColumn].entries()) {
          control.replaceChildren(...header.map((name, c) => h('option', { value: String(c), textContent: name })));
          const keep = previous[i]!;
          control.selectedIndex = keep >= 0 && keep < width ? keep : scatterStart ? scatterStart[i]! : i === 0 ? 0 : Math.max(numericGuess, Math.min(1, width - 1));
        }
        computeView();
        renderTable();
        renderColumns();
        if (currentTab === 'chart') renderChart();
        const ragged = parsed.filter((r) => r.length !== width).length;
        const name = DELIMITERS.find(([value]) => value === used)?.[1].toLowerCase() ?? used;
        setStatus(status, `${rows.length} rows, ${width} columns, split on ${name}.${ragged ? ` ${ragged} rows have a different number of fields.` : ''}`, ragged ? '' : 'ok');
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
});

export const csvChart = csvApp('chart', {
  id: 'csv-chart',
  name: 'CSV Chart',
  description: 'Turn columns of a CSV file into a bar, line, pie or donut chart, a scatter plot, a histogram or a box plot, and save it as SVG or PNG.',
  keywords: ['plot csv', 'graph', 'bar chart', 'line chart', 'scatter plot', 'pie chart', 'donut chart', 'histogram', 'box plot', 'visualize data'],
});
