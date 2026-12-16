// Pivot table: pick the fields for rows, columns and values and see the summary at once. The
// grouping is the same code the csv-pivot tool runs, so both give the same figures.
import { parseCsv } from '../../../src/engines/json-csv.ts';
import { detectDelimiter } from '../../../src/engines/data/chart.ts';
import { PIVOT_AGGREGATES, pivotTable, type PivotAggregate } from '../../../src/engines/data/table-tools.ts';
import type { WebApp } from './types.ts';
import { Scope, button, check, copyButton, field, filePicker, h, note, row, saveBlob, select, setStatus, statusLine } from './dom.ts';

const SAMPLE = 'month,region,product,units,revenue\nJan,North,Tea,12,48\nJan,South,Tea,7,28\nJan,North,Coffee,5,30\nFeb,North,Tea,9,36\nFeb,South,Coffee,11,66\nFeb,South,Tea,4,16\nMar,North,Coffee,8,48\nMar,South,Tea,10,40';
const AGGREGATE_LABELS: Record<PivotAggregate, string> = { sum: 'Sum', count: 'Count of rows', mean: 'Average', min: 'Smallest', max: 'Largest', 'count-distinct': 'Count of distinct values' };
const NONE = '';
/** What the field of values is for, said after "Choose a field under Values". */
const NEEDS_VALUES: Record<Exclude<PivotAggregate, 'count'>, string> = { sum: 'to add up', mean: 'to average', min: 'to find the smallest of', max: 'to find the largest of', 'count-distinct': 'whose distinct values to count' };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const quote = (text: string, delimiter: string) => (text.includes('"') || text.includes(delimiter) || /[\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

export const pivotTableApp: WebApp = {
  id: 'pivot-table',
  name: 'Pivot Table',
  category: 'data',
  description: 'Paste a CSV or open a file, then pick which fields become rows and columns and which one to sum, count or average: the pivot table updates as you choose, with totals, and saves as CSV.',
  keywords: ['pivot table maker', 'pivot table online', 'summarise csv', 'group by', 'crosstab', 'sum by month and region'],
  features: [
    'Choose fields for rows, a second row level, columns and values',
    'Summarise by sum, count of rows, average, smallest, largest or count of distinct values',
    'Row and column totals that can be turned off',
    'Labels in data order, or sorted A to Z and by number',
    'Updates as soon as you change a choice',
    'Counts the rows left out for not holding a number',
  ],
  opens: ['.csv,.tsv,.txt,text/csv'],
  saves: ['CSV'],
  mount(root) {
    const scope = new Scope();
    const source = h('textarea', { value: SAMPLE, spellcheck: false, rows: 7, wrap: 'off' });
    const status = statusLine('');
    const rowField = select([]);
    const thenBy = select([]);
    const columnField = select([]);
    const valueField = select([]);
    const aggregate = select(PIVOT_AGGREGATES.map((a) => [a, AGGREGATE_LABELS[a]] as const), 'sum');
    const order = select([['data', 'As in the data'], ['sorted', 'Sorted A–Z, 1–9']], 'data');
    const totals = check('Totals', true);
    const table = h('table', { className: 'wa-table' });
    const wrap = h('div', { className: 'wa-table-wrap', tabIndex: 0, attrs: { role: 'region', 'aria-label': 'Pivot table' } }, table);
    const resultStatus = statusLine('');
    let header: string[] = [];
    // The header the field choices were made for; a different one starts them afresh.
    let chosenFor = '';
    let rows: string[][] = [];
    let delimiter = ',';
    let result: string[][] = [];

    const options = (control: HTMLSelectElement, blank: string | undefined, keep: string) => {
      control.replaceChildren(...(blank !== undefined ? [h('option', { value: NONE, textContent: blank })] : []), ...header.map((name, i) => h('option', { value: String(i), textContent: name })));
      control.value = [...control.options].some((o) => o.value === keep) ? keep : control.options[0]?.value ?? '';
    };

    const render = () => {
      table.replaceChildren();
      result = [];
      if (header.length === 0 || rows.length === 0) return setStatus(resultStatus, 'Load some rows to build a pivot table.');
      const how = aggregate.value as PivotAggregate;
      const fields = [rowField.value, thenBy.value].filter((v) => v !== NONE).map(Number);
      if (fields.length === 0) return setStatus(resultStatus, 'Choose a field for the rows.', 'error');
      // Count of rows needs no values; every other summary does, so the Values choice is open for it before
      // anything can stop here.
      valueField.disabled = how === 'count';
      const value = valueField.value === NONE ? -1 : Number(valueField.value);
      if (how !== 'count' && value < 0) return setStatus(resultStatus, `Choose a field under Values ${NEEDS_VALUES[how]}.`, 'error');
      const pivot = pivotTable(header, rows, fields, columnField.value === NONE ? -1 : Number(columnField.value), value, how, totals.input.checked, order.value === 'sorted');
      if (pivot.rows.length === 0) return setStatus(resultStatus, `No row has a number in "${header[value]}".`, 'error');
      result = [pivot.header, ...pivot.rows];
      const numericFrom = fields.length;
      table.append(
        h('thead', {}, h('tr', {}, ...pivot.header.map((name) => h('th', { scope: 'col', textContent: name })))),
        h('tbody', {}, ...pivot.rows.map((r) => h('tr', { className: r[0] === 'Total' ? 'total' : '' },
          ...r.map((text, i) => (i < numericFrom ? h('th', { scope: 'row', textContent: text }) : h('td', { className: 'num', textContent: text })))))));
      const columns = pivot.header.length - fields.length;
      setStatus(resultStatus, `${plural(pivot.rows.length, 'row')} by ${plural(columns, 'value column')}.${pivot.skipped ? ` ${pivot.skipped === 1 ? '1 row without a number was' : `${pivot.skipped} rows without a number were`} left out.` : ''}`, 'ok');
    };

    const load = () => {
      const text = source.value.replace(/^﻿/, '');
      delimiter = detectDelimiter(text);
      let parsed: string[][];
      try {
        parsed = parseCsv(text, delimiter).filter((r) => r.length > 1 || r[0] !== '');
      } catch (error) {
        return setStatus(status, (error as Error).message, 'error');
      }
      const first = parsed.shift() ?? [];
      const width = parsed.reduce((most, r) => Math.max(most, r.length), first.length); // no spread: a big file overflows the stack
      header = Array.from({ length: width }, (_, i) => first[i]?.trim() || `column ${i + 1}`);
      rows = parsed.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ''));
      // Start on the first text column for rows, the second for columns and the last numeric one for values.
      const key = JSON.stringify(header);
      if (key !== chosenFor) for (const control of [rowField, thenBy, columnField, valueField]) control.replaceChildren();
      chosenFor = key;
      const numeric = header.map((_, c) => c).filter((c) => rows.length > 0 && rows.every((r) => r[c]!.trim() === '' || Number.isFinite(Number(r[c]!.trim()))) && rows.some((r) => r[c]!.trim() !== ''));
      const text0 = header.map((_, c) => c).filter((c) => !numeric.includes(c));
      options(rowField, undefined, rowField.value || String(text0[0] ?? 0));
      options(thenBy, '(none)', thenBy.value);
      options(columnField, '(none)', columnField.options.length ? columnField.value : String(text0[1] ?? NONE));
      options(valueField, '(none)', valueField.options.length && valueField.value !== NONE ? valueField.value : String(numeric.at(-1) ?? NONE));
      setStatus(status, `${plural(rows.length, 'row')}, ${plural(width, 'column')}.`, 'ok');
      render();
    };

    let pending = 0;
    scope.add(() => clearTimeout(pending));
    source.addEventListener('input', () => { clearTimeout(pending); pending = window.setTimeout(load, 400); });
    for (const control of [rowField, thenBy, columnField, valueField, aggregate, order]) control.addEventListener('change', render);
    totals.input.addEventListener('change', render);
    const asCsv = () => result.map((r) => r.map((cell) => quote(cell, delimiter)).join(delimiter)).join('\n');
    const picker = filePicker('Open a CSV file', '.csv,.tsv,.txt,text/csv', async (file) => {
      const text = await file.text();
      if (scope.done) return;
      source.value = text;
      chosenFor = '';
      load();
    }, root, 'The file is read in this page and not uploaded.');
    root.append(
      h('div', { className: 'wa-cols' }, h('div', { className: 'wa-editor' }, field('CSV text', source)), h('div', {}, picker)),
      status,
      h('div', { className: 'wa-row end' }, field('Rows', rowField), field('Then by', thenBy), field('Columns', columnField), field('Values', valueField), field('Summarise by', aggregate), field('Order', order), totals.el),
      wrap, resultStatus,
      row(copyButton(asCsv, 'Copy as CSV'), button('Download CSV', () => { if (result.length) saveBlob(new Blob([asCsv()], { type: 'text/csv' }), 'pivot.csv'); })),
      note('Labels keep the order they first appear in, or choose Sorted to put text in A–Z order and numbers by value. Sums and averages are rounded to 12 significant digits; rows whose value is not a plain number (such as "1,200") are left out of sums and counted below the table.'),
    );
    load();
    return scope.dispose;
  },
};
