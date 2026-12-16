// Each browser app doing its job the way a person would use it. The sound apps
// and the recorders have their own files (audio.spec.ts, recorders.spec.ts).
import type { Locator, Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { PDFDocument, degrees } from 'pdf-lib';
import { SVG, download, expect, makePdf, makePng, nextControlKey, onPage, openPage, pngPixel, pngSize, test, wholePage } from './helpers.ts';
import { pdfColours, pdfText } from './pdf-read.ts';
import { rar5 } from '../../src/examples/rar-samples.ts';
import { stepBox } from '../../src/examples/cad-models.ts';

const status = (page: Page): Locator => page.locator('.app [role=status]').first();
/** The value cell of the table row headed `label`. */
const cell = (page: Page, label: string): Locator => page.locator('tr').filter({ has: page.getByRole('rowheader', { name: label, exact: true }) }).locator('td');
const near = (actual: number[], expected: number[], tolerance = 12) => actual.forEach((value, i) => expect(Math.abs(value - expected[i]!), `channel ${i} of ${actual} against ${expected}`).toBeLessThanOrEqual(tolerance));

// ----- data -----

test('csv-studio reads a file, sorts, filters, describes and exports it', async ({ page }) => {
  await openPage(page, '/csv-studio');
  await expect(status(page)).toHaveText('8 rows, 4 columns, split on comma.');
  await page.getByLabel('Open a CSV file').setInputFiles({ name: 'scores.csv', mimeType: 'text/csv', buffer: Buffer.from('name;score;team\nAda;3;red\nBob;10;blue\nCy;7;red\n"Dee; Jr";12;blue\n') });
  await expect(status(page)).toHaveText('4 rows, 3 columns, split on semicolon.');
  const table = page.getByRole('region', { name: 'CSV rows' });
  const column = (n: number) => table.locator(`tbody tr td:nth-of-type(${n})`);
  await expect(column(1)).toHaveText(['Ada', 'Bob', 'Cy', 'Dee; Jr']);

  // Numbers sort as numbers (3, 7, 10, 12), not as text.
  await table.getByRole('button', { name: 'score' }).click();
  await expect(column(2)).toHaveText(['3', '7', '10', '12']);
  await table.getByRole('button', { name: 'score ↑' }).click();
  await expect(column(2)).toHaveText(['12', '10', '7', '3']);
  await page.getByLabel('Filter').fill('blue');
  await expect(column(1)).toHaveText(['Dee; Jr', 'Bob']);
  await expect(page.getByText('2 of 4 rows match the filter, 3 columns.')).toBeVisible();

  const csv = await download(page, () => page.getByRole('button', { name: 'Download CSV' }).click());
  expect(csv.name).toBe('scores-filtered.csv');
  expect(csv.bytes.toString()).toBe('name;score;team\n"Dee; Jr";12;blue\nBob;10;blue');
  const json = await download(page, () => page.getByRole('button', { name: 'Download JSON' }).click());
  expect(JSON.parse(json.bytes.toString())).toEqual([{ name: 'Dee; Jr', score: '12', team: 'blue' }, { name: 'Bob', score: '10', team: 'blue' }]);

  await page.getByRole('button', { name: 'Columns' }).click();
  const facts = page.getByRole('region', { name: 'Column facts' });
  await expect(facts.getByRole('row', { name: /^score/ }).getByRole('cell')).toHaveText(['number', '4', '0', '4', '3', '12', '8', '32']);
  await expect(facts.getByRole('row', { name: /^team/ }).getByRole('cell')).toHaveText(['text', '4', '0', '2', '', '', '', '']);

  await page.getByRole('button', { name: 'Chart' }).click();
  await page.getByLabel('Across (X)').selectOption({ label: 'team' });
  await page.getByLabel('Up (Y)').selectOption({ label: 'score' });
  await expect(page.locator('.wa-chart svg rect title')).toHaveText(['red: 10', 'blue: 22']);
});

test('csv-studio names the rows with an unusual number of fields', async ({ page }) => {
  await openPage(page, '/csv-studio');
  await page.getByLabel('CSV text').fill('a,b,c\n1,2,3\n4,5,6\n7,8,9\n1,2,3,4');
  await expect(status(page)).toHaveText('4 rows, 4 columns, split on comma. 1 row (row 5) has 4 fields; the others have 3.');
});

test('pivot-table sums the sample, regroups on demand and saves CSV', async ({ page }) => {
  await openPage(page, '/pivot-table');
  const table = page.getByRole('region', { name: 'Pivot table' });
  // The sample: revenue by month (rows) and region (columns).
  await expect(table.locator('thead th')).toHaveText(['month', 'North', 'South', 'Total']);
  // Labels keep the order of the data (Jan, Feb, Mar) unless sorted.
  await expect(table.locator('tbody tr th:first-child')).toHaveText(['Jan', 'Feb', 'Mar', 'Total']);
  await expect(table.locator('tbody tr').first().locator('th, td')).toHaveText(['Jan', '78', '28', '106']);
  await expect(table.locator('tbody tr').last().locator('th, td')).toHaveText(['Total', '162', '150', '312']);
  await page.getByLabel('Order').selectOption({ label: 'Sorted A–Z, 1–9' });
  await expect(table.locator('tbody tr').first().locator('th, td')).toHaveText(['Feb', '36', '82', '118']);

  await page.getByLabel('Columns').selectOption({ label: 'product' });
  await page.getByLabel('Summarise by').selectOption({ label: 'Count of rows' });
  await expect(table.locator('thead th')).toHaveText(['month', 'Coffee', 'Tea', 'Total']);
  await expect(table.locator('tbody tr').last().locator('th, td')).toHaveText(['Total', '3', '5', '8']);

  await page.getByLabel('Open a CSV file').setInputFiles({ name: 'pets.csv', mimeType: 'text/csv', buffer: Buffer.from('pet;owner;age\ncat;Ada;3\ndog;Bob;5\ncat;Cy;7\n') });
  await expect(page.getByText('3 rows, 3 columns.')).toBeVisible();
  await page.getByLabel('Columns').selectOption({ label: '(none)' });
  await page.getByLabel('Summarise by').selectOption({ label: 'Average' });
  await expect(table.locator('tbody tr').first().locator('th, td')).toHaveText(['cat', '5']);
  const csv = await download(page, () => page.getByRole('button', { name: 'Download CSV' }).click());
  expect(csv.name).toBe('pivot.csv');
  expect(csv.bytes.toString()).toBe('pet;mean of age\ncat;5\ndog;5\nTotal;5');

  // Typing a table with other columns picks fresh fields rather than keeping the old ones by position.
  await page.getByLabel('CSV text').fill('name,age,city,score\nAda,30,Oslo,7\nBob,40,Rome,9\nCy,50,Oslo,8');
  await expect(page.getByText('3 rows, 4 columns.')).toBeVisible();
  await expect(page.getByLabel('Rows', { exact: true })).toHaveValue('0');
  await expect(page.getByLabel('Values')).toHaveValue('3');
  await expect(page.locator('.app [role=status]').last()).toHaveAttribute('data-state', 'ok');
  await page.getByLabel('CSV text').fill('pet,age\ncat,3');
  await expect(page.getByText('1 row, 2 columns.')).toBeVisible();
});

test('pivot-table asks for a field of values in words that fit the summary, with the Values choice open', async ({ page }) => {
  await openPage(page, '/pivot-table');
  const result = page.locator('.app [role=status]').last();
  const values = page.getByLabel('Values');
  await values.selectOption({ label: '(none)' });
  await expect(result).toHaveText('Choose a field under Values to add up.');
  // Count of rows needs no values, and turns the choice off.
  await page.getByLabel('Summarise by').selectOption({ label: 'Count of rows' });
  await expect(values).toBeDisabled();
  await expect(result).toHaveAttribute('data-state', 'ok');
  // Back to a summary that needs values: the choice is open again, so the message can be acted on.
  await page.getByLabel('Summarise by').selectOption({ label: 'Smallest' });
  await expect(result).toHaveText('Choose a field under Values to find the smallest of.');
  await expect(values).toBeEnabled();
  await page.getByLabel('Summarise by').selectOption({ label: 'Count of distinct values' });
  await expect(result).toHaveText('Choose a field under Values whose distinct values to count.');
  await values.selectOption({ label: 'units' });
  await expect(result).toHaveAttribute('data-state', 'ok');
});

test('csv-chart draws bars, lines and points, and saves them', async ({ page }) => {
  await openPage(page, '/csv-chart');
  const chart = page.locator('.wa-chart svg');
  // The sample: orders per month, summed over the two regions.
  await expect(page.getByLabel('Across (X)')).toHaveValue('0');
  await expect(page.getByLabel('Up (Y)')).toHaveValue('2');
  await expect(chart.locator('rect title')).toHaveText(['Jan: 215', 'Feb: 235', 'Mar: 238', 'Apr: 273']);
  await expect(page.locator('.app [role=status]').last()).toHaveText('4 values drawn.');
  // Taller bars for bigger numbers.
  const heights = await chart.locator('rect:has(title)').evaluateAll((bars) => bars.map((bar) => Number(bar.getAttribute('height'))));
  expect(heights).toEqual([...heights].sort((a, b) => a - b));

  await page.getByLabel('Rows sharing an X value').selectOption('mean');
  await expect(chart.locator('rect title').first()).toHaveText('Jan: 107.5');
  await page.getByLabel('Chart', { exact: true }).selectOption('line');
  await expect(chart.locator('polyline')).toHaveCount(1);
  await expect(chart.locator('circle title')).toHaveText(['Jan: 107.5', 'Feb: 117.5', 'Mar: 119', 'Apr: 136.5']);
  await page.getByLabel('Chart', { exact: true }).selectOption('scatter');
  await page.getByLabel('Across (X)').selectOption({ label: 'orders' });
  await page.getByLabel('Up (Y)').selectOption({ label: 'revenue' });
  await expect(chart.locator('circle')).toHaveCount(8);
  await expect(chart.locator('circle title').first()).toHaveText('120, 8400.5');

  const svg = await download(page, () => page.getByRole('button', { name: 'Download SVG' }).click());
  expect(svg.name).toBe('chart.svg');
  expect(svg.bytes.toString()).toMatch(/^<svg[^>]*xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  expect(svg.bytes.toString()).toContain('120, 8400.5');
  const png = await download(page, () => page.getByRole('button', { name: 'Download PNG' }).click());
  expect(png.name).toBe('chart.png');
  expect(pngSize(png.bytes)).toEqual({ width: 1520, height: 860 });
});

test('json-studio shows, searches, formats and measures JSON', async ({ page }) => {
  await openPage(page, '/json-studio');
  await page.getByLabel('JSON text').fill('{"zeta": [1, 2, {"deep": true}], "alpha": {"name": "Ada", "tags": ["x"]}, "n": null}');
  await expect(status(page)).toHaveText('Valid JSON: { 3 keys }.');
  const tree = page.getByRole('region', { name: 'JSON tree' });
  await page.getByRole('button', { name: 'Open all' }).click();
  await tree.getByText('"Ada"').click();
  await expect(page.getByLabel('Path of the selected node')).toHaveValue('$.alpha.name');

  await page.getByLabel('Search').fill('deep');
  await expect(page.getByRole('button', { name: '$.zeta[2].deep' })).toBeVisible();
  await expect(page.locator('.app').getByText('1 match.')).toBeVisible();

  await page.getByRole('button', { name: 'Format' }).click();
  await page.getByLabel('Sort keys A to Z').check();
  await page.getByLabel('Indent').selectOption('0');
  await expect(page.getByLabel('Formatted JSON')).toHaveText('{"alpha":{"name":"Ada","tags":["x"]},"n":null,"zeta":[1,2,{"deep":true}]}');
  const file = await download(page, () => page.getByRole('button', { name: 'Download' }).click());
  expect(file.name).toBe('data.json');
  expect(file.bytes.toString()).toBe('{"alpha":{"name":"Ada","tags":["x"]},"n":null,"zeta":[1,2,{"deep":true}]}');

  await page.getByRole('button', { name: 'Facts' }).click();
  const fact = (label: string) => cell(page, label);
  await expect(fact('Deepest nesting')).toHaveText('3');
  await expect(fact('Keys in all objects')).toHaveText('6');
  await expect(fact('number values')).toHaveText('2');

  await page.getByLabel('JSON text').fill('{\n  "a": 1,\n  "broken": }');
  await expect(status(page)).toHaveText(/^Not valid JSON at line 3, column 13: /);
  await page.getByRole('button', { name: 'Go to the error' }).click();
  await expect(page.getByLabel('JSON text')).toBeFocused();
  expect(await page.getByLabel('JSON text').evaluate((box: HTMLTextAreaElement) => box.selectionStart)).toBe(24);

  // A file's own name is kept for Download.
  await page.getByLabel('Open a JSON file').setInputFiles({ name: 'shop.json', mimeType: 'application/json', buffer: Buffer.from('{"a": 1}') });
  await page.getByRole('button', { name: 'Format' }).click();
  const named = await download(page, () => page.getByRole('button', { name: 'Download' }).click());
  expect(named.name).toBe('shop.min.json');
});

test('json-viewer opens a file as a tree and finds paths', async ({ page }) => {
  await openPage(page, '/json-viewer');
  const data = { users: [{ id: 1, name: 'Ada' }, { id: 2, name: 'Lin', 'e-mail': 'lin@example.com' }] };
  await page.getByLabel('Open a JSON file').setInputFiles({ name: 'users.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await expect(status(page)).toHaveText('Valid JSON: { 1 key }.');
  const tree = page.getByRole('region', { name: 'JSON tree' });
  // Only the top level starts open; branches fill in as they open.
  await expect(tree.getByText('"Lin"')).toHaveCount(0);
  await tree.getByText('[ 2 items ]').click();
  await tree.getByText('{ 3 keys }').click();
  await tree.getByText('"lin@example.com"').click();
  await expect(page.getByLabel('Path of the selected node')).toHaveValue('$.users[1]["e-mail"]');
  await page.getByLabel('Search').fill('ada');
  await expect(page.getByRole('button', { name: '$.users[0].name' })).toBeVisible();
  // Plain values take focus too, so their path can be copied without a mouse.
  await tree.locator('.leaf', { hasText: '"Lin"' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByLabel('Path of the selected node')).toHaveValue('$.users[1]["e-mail"]');
  await page.getByRole('button', { name: 'Close all' }).click();
  await expect(tree.locator('details[open]')).toHaveCount(0);
});

test('jsonl-viewer reads JSON Lines as one array', async ({ page }) => {
  await openPage(page, '/jsonl-viewer');
  const lines = '{"id": 1, "event": "open"}\n\n{"id": 2, "event": "close", "ms": 40}\n';
  await page.getByLabel('Open a JSON file').setInputFiles({ name: 'events.jsonl', mimeType: 'application/x-ndjson', buffer: Buffer.from(lines) });
  await expect(status(page)).toHaveText('JSON Lines: 2 records, shown as one array.');
  await page.getByRole('button', { name: 'Open all' }).click();
  await page.getByRole('region', { name: 'JSON tree' }).getByText('"close"').click();
  await expect(page.getByLabel('Path of the selected node')).toHaveValue('$[1].event');
  await page.getByLabel('JSON text').fill('{"id": 1}\n{"id": }');
  // The second line is the broken one: its eighth character, the stray }.
  await expect(status(page)).toHaveText(/^Not valid JSON at line 2, column 8: (?!.*position)/);
});

test('sql-playground queries pasted CSV and opened SQL, then saves the result and the database', async ({ page }) => {
  await openPage(page, '/sql-playground');
  const results = page.getByRole('region', { name: 'Query results' });
  const tables = page.getByRole('list', { name: 'Tables' });
  const query = page.getByLabel('Query', { exact: true });
  // The sample: deals by region.
  await expect(results.locator('thead th')).toHaveText(['region', 'deals', 'total']);
  await expect(results.locator('tbody tr').first().locator('td')).toHaveText(['North', '2', '215']);
  await expect(tables).toContainText('data 5 rows: id, region, rep, amount');

  await query.fill('SELECT rep FROM data WHERE amount > 90 ORDER BY rep;');
  await query.press('Control+Enter');
  await expect(results.locator('tbody td')).toHaveText(['Ada', 'Cy']);

  await page.getByLabel(/Or open files/).setInputFiles({ name: 'shop.sql', mimeType: 'application/sql', buffer: Buffer.from("CREATE TABLE fruit(name TEXT, kg REAL); INSERT INTO fruit VALUES ('apple', 1.5), ('pear', 2);") });
  await expect(tables).toContainText('fruit 2 rows: name, kg');
  await query.fill("INSERT INTO fruit VALUES ('plum', 0.5); SELECT name, kg FROM fruit ORDER BY kg");
  await page.getByRole('button', { name: 'Run query' }).click();
  await expect(results.locator('tbody tr').first().locator('td')).toHaveText(['plum', '0.5']);
  await expect(tables).toContainText('fruit 3 rows: name, kg');
  const csv = await download(page, () => page.getByRole('button', { name: 'Download CSV' }).click());
  expect(csv.name).toBe('query.csv');
  expect(csv.bytes.toString()).toBe('name,kg\nplum,0.5\napple,1.5\npear,2');
  const db = await download(page, () => page.getByRole('button', { name: 'Download database' }).click());
  expect(db.bytes.subarray(0, 16).toString('latin1')).toBe('SQLite format 3\u0000');

  await query.fill('SELEC 1');
  await page.getByRole('button', { name: 'Run query' }).click();
  await expect(page.locator('.app [role=status]').nth(1)).toHaveText('SQL error: near "SELEC": syntax error');
  await page.getByRole('button', { name: 'Download CSV' }).click();
  await expect(page.locator('.app [role=status]').nth(1)).toHaveText('Run a query that returns rows first.');
  // A file named as a database that is not one is refused as such, not read as CSV.
  await page.getByLabel(/Or open files/).setInputFiles({ name: 'fake.db', mimeType: 'application/octet-stream', buffer: Buffer.from('\x89PNG\r\n\x1a\nnot a database at all, just bytes', 'latin1') });
  await expect(status(page)).toHaveText('fake.db is not a SQLite database file.');

  // While the sample query is untouched, opening other data swaps it for one that reads the new table.
  await page.reload();
  await expect(results.locator('thead th')).toHaveText(['region', 'deals', 'total']);
  await page.getByLabel(/Or open files/).setInputFiles({ name: 'shop.sql', mimeType: 'application/sql', buffer: Buffer.from("CREATE TABLE fruit(name TEXT, kg REAL); INSERT INTO fruit VALUES ('apple', 1.5), ('pear', 2);") });
  await expect(query).toHaveValue('SELECT * FROM "fruit" LIMIT 100;');
  await expect(results.locator('tbody tr')).toHaveCount(2);
  const saved = await download(page, () => page.getByRole('button', { name: 'Download database' }).click());
  expect(saved.name).toBe('shop.sqlite');
});

test('jq-playground filters JSON as you type, with raw output and errors', async ({ page }) => {
  await openPage(page, '/jq-playground');
  const output = page.getByRole('region', { name: 'jq output' });
  await expect(output).toHaveText('{\n  "name": "cake",\n  "price": 12\n}\n{\n  "name": "pie",\n  "price": 15\n}');
  await page.getByLabel('Filter', { exact: true }).fill('.items[] | select(.tags | index("hot")) | .name');
  await page.getByText('Raw strings (-r)').click();
  await expect(output).toHaveText('tea\npie');
  await page.getByLabel('Filter', { exact: true }).fill('[.items[].price] | add');
  await expect(output).toHaveText('31');
  await page.getByLabel('Filter', { exact: true }).fill('.items | foo');
  await expect(status(page)).toContainText('foo/0 is not defined');
  await expect(output).toHaveText('');
  // A filter that never ends runs in a worker: the page stays responsive, and the next filter replaces it.
  await page.getByLabel('Filter', { exact: true }).fill('last(repeat(1))');
  await page.waitForTimeout(800);
  const started = Date.now();
  expect(await page.evaluate(() => 1 + 1)).toBe(2);
  expect(Date.now() - started).toBeLessThan(500);
  await page.getByLabel('Filter', { exact: true }).fill('[.items[].price] | add');
  await expect(output).toHaveText('31');
});

// ----- developer -----

test('browser-info reports this browser and follows the window size', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1100, height: 700 });
  await openPage(page, '/browser-info');
  const value = (label: string) => cell(page, label);
  await expect(value('User agent')).toHaveText(await page.evaluate(() => navigator.userAgent));
  await expect(value('Window (viewport)')).toHaveText('1100 × 700');
  await expect(value('Secure context')).toHaveText('yes');
  await expect(value('Web Audio')).toHaveText('yes');
  await expect(value('Time zone')).toContainText(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone));
  if (browserName === 'chromium') await expect(value('Brands')).toContainText('Chrom');
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(value('Window (viewport)')).toHaveText('900 × 600');
});

test('keyboard-tester shows what each key press sends', async ({ page }) => {
  await openPage(page, '/keyboard-tester');
  const fact = (name: string) => page.locator('.wa-facts div').filter({ has: page.getByRole('term').getByText(name === 'keyCode' ? 'keyCode (legacy)' : name, { exact: true }) }).getByRole('definition');
  await page.keyboard.press('a');
  await expect(fact('key')).toHaveText('a');
  await expect(fact('code')).toHaveText('KeyA');
  await expect(fact('keyCode')).toHaveText('65');
  await expect(fact('modifiers')).toHaveText('none');
  await page.keyboard.press('Shift+KeyB');
  await expect(fact('key')).toHaveText('B');
  await expect(fact('modifiers')).toHaveText('Shift');
  await page.keyboard.press('ArrowLeft');
  await expect(fact('code')).toHaveText('ArrowLeft');
  await expect(fact('keyCode')).toHaveText('37');
  await page.keyboard.down('Control');
  await expect(page.getByRole('list', { name: 'Keys held down now' }).getByRole('listitem')).toHaveText(['Control']);
  await page.keyboard.up('Control');
  await expect(page.getByRole('list', { name: 'Keys held down now' }).getByRole('listitem')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Keys pressed so far' }).getByRole('listitem')).toHaveText(['KeyA', 'ShiftLeft', 'KeyB', 'ArrowLeft', 'ControlLeft']);
  await expect(page.locator('.wa-table tbody tr')).toHaveCount(5);
  await expect(status(page)).toHaveText('Control (ControlLeft) pressed. 5 different keys so far.');
  // After Clear, Space is tested rather than pressing Clear again.
  await page.getByRole('button', { name: 'Clear' }).click();
  await page.keyboard.press('KeyX');
  await page.keyboard.press('Space');
  await expect(page.getByRole('list', { name: 'Keys pressed so far' }).getByRole('listitem')).toHaveText(['KeyX', 'Space']);

  // Blocking keeps Tab from moving the focus; Escape turns blocking off again.
  await page.getByLabel(/Stop the browser acting on keys/).check();
  const focused = () => page.evaluate(() => document.activeElement?.outerHTML.slice(0, 60));
  const before = await focused();
  await page.keyboard.press('Tab');
  expect(await focused()).toBe(before);
  await page.keyboard.press('Escape');
  await expect(page.getByLabel(/Stop the browser acting on keys/)).not.toBeChecked();
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(fact('key')).toHaveText('–');
});

test('html-playground runs the page and passes on its console', async ({ page }) => {
  await openPage(page, '/html-playground');
  const result = page.frameLocator('iframe[title="Result"]');
  await expect(result.getByRole('heading', { name: 'Hello' })).toBeVisible();
  await result.getByRole('button', { name: 'Pressed 0 times' }).click();
  await expect(result.getByRole('button', { name: 'Pressed 1 times' })).toBeVisible();
  await expect(page.getByRole('log', { name: 'Console output' }).getByRole('listitem')).toHaveText(['presses: 1']);
  // Typing runs the page again by itself.
  await page.getByLabel('HTML (goes inside <body>)').fill('<p id="out">typed</p><button id="count">x</button>');
  await expect(result.locator('#out')).toHaveText('typed');
  // The frame is sandboxed: its code cannot reach this page.
  await page.getByLabel('JavaScript').fill('try { console.log(parent.document.title); } catch (e) { console.log("blocked: " + e.name); }');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByRole('log', { name: 'Console output' }).getByRole('listitem')).toHaveText(['blocked: SecurityError']);
  const file = await download(page, () => page.getByRole('button', { name: 'Download as one HTML file' }).click());
  expect(file.name).toMatch(/^playground-\d{8}-\d{6}\.html$/);
  expect(file.bytes.toString()).toContain('<p id="out">typed</p>');
  expect(file.bytes.toString()).not.toContain('postMessage');
});

test('css-playground restyles the markup as the CSS changes', async ({ page }) => {
  await openPage(page, '/css-playground');
  const card = page.frameLocator('iframe[title="Result"]').locator('.card').first();
  await expect(card).toHaveText('One');
  await expect(card).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.getByLabel('CSS').fill('.card { background: rgb(10, 20, 30); width: 123px; }');
  await expect(card).toHaveCSS('background-color', 'rgb(10, 20, 30)');
  await expect(card).toHaveCSS('width', '123px');
});

test('javascript-playground runs a snippet and shows its console', async ({ page, problems, browserName }) => {
  // The snippet below throws on purpose; the frame reports it to the console.
  problems.allow.push(/boom|later/);
  await openPage(page, '/javascript-playground');
  const lines = page.getByRole('log', { name: 'Console output' }).getByRole('listitem');
  await expect(lines).toHaveText(['Console output appears here.']);
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(lines).toHaveText(['GRUNT WORK DONE EXACTLY', JSON.stringify({ grunt: 5, work: 4, done: 4, exactly: 7 }, null, 2), 'warn: Warnings and errors show up here too.']);
  await page.getByLabel('JavaScript').fill('console.log(6 * 7, [1, 2]);\nPromise.reject(new Error("later"));\nthrow new Error("boom");');
  await page.getByLabel('JavaScript').press('ControlOrMeta+Enter');
  await expect(lines.first()).toHaveText('42 [\n  1,\n  2\n]');
  // Safari hides the message of an uncaught error in a sandboxed frame ("Script error.").
  await expect(lines.filter({ hasText: browserName === 'webkit' ? /^error: Script error/ : /^error: (Uncaught )?Error: boom$/ })).toHaveCount(1);
  await expect(lines.filter({ hasText: /^error: Unhandled promise rejection: Error: later\n/ })).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear console' }).click();
  await expect(lines).toHaveText(['Console output appears here.']);
});

test('javascript-playground shows Map, Set, NaN and loops as they are', async ({ page }) => {
  await openPage(page, '/javascript-playground');
  const lines = page.getByRole('log', { name: 'Console output' }).getByRole('listitem');
  await page.getByLabel('JavaScript').fill('const o = { a: 1 }; o.self = o;\nconsole.log(new Map([["a", 1]]), new Set([2]), NaN, Infinity);\nconsole.log(o);\nconsole.table([1]);\nfor (let i = 0; i < 502; i++) console.log(i);');
  await page.getByLabel('JavaScript').press('ControlOrMeta+Enter');
  await expect(lines.first()).toHaveText('… 5 earlier lines not shown');
  await expect(lines.nth(1)).toHaveText('2');
  await expect(lines.last()).toHaveText('501');
  await page.getByLabel('JavaScript').fill('const o = { a: 1 }; o.self = o;\nconsole.log(new Map([["a", 1]]), new Set([2]), NaN, Infinity);\nconsole.log(o);\nconsole.table([1]);');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(lines).toHaveText(['Map(1) {\n  "a" => 1\n} Set(1) {\n  2\n} NaN Infinity', '{\n  "a": 1,\n  "self": [Circular]\n}', '[\n  1\n]']);
});

test('http-client fetches this site\'s catalog and shows the response', async ({ page, baseURL }) => {
  await openPage(page, '/http-client');
  await page.getByLabel('Address').fill(`${baseURL}/catalog.json`);
  await page.getByLabel('Request headers').fill('Accept: application/json');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(status(page)).toHaveText(/^200 OK in \d+ ms\.$/);
  const catalog = await (await page.request.get('/catalog.json')).json() as { tools: { id: string }[] };
  const body = page.getByLabel('Response body');
  await expect(body).toContainText('"id": "text-stats"');
  await expect(page.locator('.wa-facts div', { hasText: 'Type' }).locator('dd')).toContainText('application/json');
  const saved = await download(page, () => page.getByRole('button', { name: 'Download body' }).click());
  expect(saved.name).toBe('response.json');
  expect((JSON.parse(saved.bytes.toString()) as typeof catalog).tools.length).toBe(catalog.tools.length);

  await page.getByLabel('Address').fill('not a url');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(status(page)).toHaveText('Enter a full address starting with http:// or https://.');
  await page.getByLabel('Address').fill(`${baseURL}/catalog.json`);
  await page.getByLabel('Request headers').fill('no colon here');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(status(page)).toHaveText('Header line 1 needs the form "Name: value".');
});

test('websocket-tester connects, sends text and JSON, and logs the replies', async ({ page }) => {
  // A stand-in server inside the test: Playwright answers the socket, so nothing leaves the machine.
  await page.routeWebSocket('wss://echo.test/socket', (ws) => {
    ws.onMessage((message) => {
      if (message === 'bye') ws.close({ code: 4000, reason: 'asked to' });
      else ws.send(`echo: ${String(message)}`);
    });
  });
  await openPage(page, '/websocket-tester');
  await page.getByLabel('Address').fill('ftp://echo.test/socket');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(status(page)).toHaveText('Enter a full address starting with ws:// or wss://.');

  await page.getByLabel('Address').fill('wss://echo.test/socket');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(status(page)).toHaveText('Connected to echo.test.');
  const log = page.getByRole('list', { name: 'Message log' });
  await page.getByLabel('Message', { exact: true }).fill('hello');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(log.locator('li').filter({ hasText: '↓ received' }).locator('pre')).toHaveText('echo: hello');

  await page.getByLabel('Send as').selectOption('json');
  await page.getByLabel('Message', { exact: true }).fill('{ "a": [1, 2] }');
  await page.getByLabel('Message', { exact: true }).press('Control+Enter');
  await expect(log.locator('li').filter({ hasText: '↑ sent' }).nth(1).locator('pre')).toHaveText('{\n  "a": [\n    1,\n    2\n  ]\n}');
  await expect(log.locator('li').filter({ hasText: '↓ received' })).toHaveCount(2);
  await expect(page.getByText(/^2 sent \(\d+ B\), 2 received/)).toBeVisible();

  await page.getByLabel('Message', { exact: true }).fill('{oops');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  // Why it is not JSON is in the page's own words, the same in every browser.
  await expect(status(page)).toHaveText('Not valid JSON: expected a property name in double quotes at line 1, column 2, found "o"');

  await page.getByLabel('Send as').selectOption('text');
  await page.getByLabel('Message', { exact: true }).fill('bye');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(status(page)).toHaveText('Closed (4000: asked to).');
  await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeEnabled();
  const saved = await download(page, () => page.getByRole('button', { name: 'Download log' }).click());
  expect(saved.name).toBe('websocket-log.txt');
  expect(saved.bytes.toString()).toContain('received 11B\techo: hello');
});

test('websocket-tester says plainly when nothing answers', async ({ page, problems, browserName }) => {
  // The browser itself logs the refused connection, each engine in its own words; the page's own message is what
  // is checked, and it is the same in all three.
  problems.allow.push(browserName === 'firefox'
    ? /Firefox can’t establish a connection to the server at ws:\/\/127\.0\.0\.1:47613\/\./
    : /WebSocket connection to 'ws:\/\/127\.0\.0\.1:47613\/' failed/);
  await openPage(page, '/websocket-tester');
  // A local port with, almost surely, nothing listening.
  await page.getByLabel('Address').fill('ws://127.0.0.1:47613/');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(status(page)).toHaveText('Could not connect to 127.0.0.1:47613 (refused, wrong address, bad certificate, or not a WebSocket endpoint).');
  await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeEnabled();
  // The log says what happened in the page's words too: the error, then the close without a close frame.
  const log = page.getByRole('list', { name: 'Message log' });
  await expect(log.locator('li').filter({ hasText: 'Error. The browser gives no detail' })).toHaveCount(1);
  await expect(log.locator('li').filter({ hasText: 'Closed (1006 closed without a close frame)' })).toHaveCount(1);
});

// ----- timers, on a fake clock -----

// The fake clock is paused once the page has loaded, so it moves only when the test moves it.
test('stopwatch counts time and records laps', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-03-01T09:00:00Z') });
  await openPage(page, '/stopwatch');
  await page.clock.pauseAt(new Date('2026-03-01T10:00:00Z'));
  const display = page.getByRole('timer', { name: 'Elapsed time' });
  await expect(display).toHaveText('00:00.00');
  await page.getByRole('button', { name: 'Start' }).click();
  await page.clock.runFor(12_340);
  await page.getByRole('button', { name: 'Lap', exact: true }).click();
  await page.clock.runFor(65_000);
  await page.getByRole('button', { name: 'Lap', exact: true }).click();
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(display).toHaveText(/^01:17\.3\d$/);
  await page.clock.runFor(5_000);
  await expect(display).toHaveText(/^01:17\.3\d$/);
  const laps = page.locator('.wa-table tbody tr');
  await expect(laps).toHaveCount(2);
  await expect(laps.first().getByRole('cell')).toHaveText([/^01:05\.0\d$/, /^01:17\.3\d$/]);
  await expect(laps.last().getByRole('cell')).toHaveText([/^00:12\.3\d$/, /^00:12\.3\d$/]);
  await page.getByRole('button', { name: 'Resume' }).click();
  await page.clock.runFor(1_000);
  await expect(display).toHaveText(/^01:18\.3\d$/);
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(display).toHaveText('00:00.00');
  await expect(laps).toHaveCount(0);
});

test('timer counts down, pauses and announces the end', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-03-01T09:00:00Z') });
  await openPage(page, '/timer');
  await page.clock.pauseAt(new Date('2026-03-01T10:00:00Z'));
  const display = page.getByRole('timer', { name: 'Time left' });
  await page.getByRole('button', { name: '1 min' }).click();
  await expect(display).toHaveText('01:00');
  await page.getByRole('button', { name: 'Start' }).click();
  await page.clock.runFor(20_500);
  await expect(display).toHaveText('00:40');
  await expect(page).toHaveTitle('00:40 · Countdown Timer · Gruntkit');
  // A quick length cannot throw a running countdown away.
  await expect(page.getByRole('button', { name: '3 min' })).toBeDisabled();
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('button', { name: '3 min' })).toBeEnabled();
  await page.clock.runFor(30_000);
  await expect(display).toHaveText('00:40');
  await page.getByRole('button', { name: 'Resume' }).click();
  await page.clock.runFor(40_000);
  await expect(display).toHaveText('00:00');
  await expect(status(page)).toHaveText('Time is up.');
  await expect(page).toHaveTitle('Time is up · Countdown Timer · Gruntkit');
  await page.getByLabel('Seconds').fill('5');
  await page.getByLabel('Minutes').fill('0');
  await expect(display).toHaveText('00:05');
  // With no time to show, the page's own title is back (the time goes in front of its plain name).
  await expect(page).toHaveTitle('Countdown Timer – Free Online · Gruntkit');
});

test('timer alias pages start at their own length', async ({ page }) => {
  await openPage(page, '/30-minute-timer');
  const display = page.getByRole('timer', { name: 'Time left' });
  await expect(display).toHaveText('30:00');
  await expect(page.getByLabel('Minutes')).toHaveValue('30');
  await expect(page.locator('main').getByRole('link', { name: 'Countdown Timer' }).first()).toHaveAttribute('href', '/timer');
  await openPage(page, '/1-hour-timer');
  await expect(page.getByLabel('Hours')).toHaveValue('1');
  await expect(page.getByLabel('Minutes')).toHaveValue('0');
  await expect(display).toHaveText(/^(1:00:00|01:00:00|60:00)$/);
  // The plain timer keeps its usual five minutes.
  await openPage(page, '/timer');
  await expect(display).toHaveText('05:00');
});

test('meditation-timer rings a bell to begin, at each interval and three times at the end', async ({ page }) => {
  // The page counts the bells it is asked to ring; the timer's own clock is sped up so a sitting takes seconds.
  await page.addInitScript(() => {
    const bells: number[] = [];
    (window as unknown as { bells: number[] }).bells = bells;
    const started = Date.now();
    const realNow = Date.now.bind(Date);
    Date.now = () => started + (realNow() - started) * 600;
    const create = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function (this: AudioContext) {
      const osc = create.call(this);
      const start = osc.start.bind(osc);
      osc.start = (when?: number) => { if (osc.frequency.value === 432) bells.push(when ?? 0); start(when); };
      return osc;
    };
  });
  await openPage(page, '/meditation-timer');
  const display = page.getByRole('timer', { name: 'Time left' });
  await expect(display).toHaveText('15:00');
  await expect(page.getByLabel('Interval bell')).toHaveValue('5');
  await expect(page.getByLabel('Bells')).toBeChecked();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.locator('.app [role=status]').first()).toHaveText('Time is up.', { timeout: 20_000 });
  // One to begin, one at 5 and at 10 minutes, three at the end: six.
  expect(await page.evaluate(() => (window as unknown as { bells: number[] }).bells.length)).toBe(6);
  // The plain timer has no interval bell.
  await openPage(page, '/10-minute-timer');
  await expect(page.getByLabel('Interval bell')).toHaveCount(0);
  await expect(page.getByLabel('Sound when it ends')).toBeChecked();
});

test('chart alias pages start with their own kind of chart', async ({ page }) => {
  await openPage(page, '/line-graph-maker');
  await expect(page.getByLabel('Chart', { exact: true })).toHaveValue('line');
  await expect(page.locator('.wa-chart svg polyline')).toHaveCount(1);
  await openPage(page, '/scatter-plot-maker');
  await expect(page.getByLabel('Chart', { exact: true })).toHaveValue('scatter');
  // A scatter plot starts on two numeric columns of the sample, so every row is drawn.
  await expect(page.getByLabel('Across (X)')).toHaveValue('2');
  await expect(page.getByLabel('Up (Y)')).toHaveValue('3');
  await expect(page.locator('.wa-chart svg circle')).toHaveCount(8);
});

test('pie, donut and histogram pages draw slices and bins', async ({ page }) => {
  await openPage(page, '/pie-chart-maker');
  await expect(page.getByLabel('Chart', { exact: true })).toHaveValue('pie');
  // Orders per month, summed over the two regions: 215 + 235 + 238 + 273 = 961.
  await expect(page.locator('.wa-chart svg path title')).toHaveText(['Jan: 215 (22.4%)', 'Feb: 235 (24.5%)', 'Mar: 238 (24.8%)', 'Apr: 273 (28.4%)']);
  await openPage(page, '/donut-chart-maker');
  await expect(page.locator('.wa-chart svg path')).toHaveCount(4);
  await expect(page.locator('.wa-chart svg')).toContainText('961');
  await openPage(page, '/histogram-maker');
  await expect(page.getByLabel('Across (X)')).toBeDisabled();
  // Eight order counts from 88 to 161 in Sturges' 4 bins.
  await expect(page.locator('.wa-chart svg rect title')).toHaveText(['88–106.3: 3', '106.3–124.5: 2', '124.5–142.8: 1', '142.8–161: 2']);
  await expect(page.locator('.app [role=status]').last()).toHaveText('4 bins of orders drawn.');
});

test('pomodoro-timer moves from focus to a break by itself', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-03-01T09:00:00Z') });
  await openPage(page, '/pomodoro-timer');
  await page.clock.pauseAt(new Date('2026-03-01T10:00:00Z'));
  await page.getByLabel('Focus (minutes)').fill('2');
  await page.getByLabel('Short break (minutes)').fill('1');
  const display = page.getByRole('timer', { name: 'Time left in this phase' });
  await expect(display).toHaveText('02:00');
  await page.getByRole('button', { name: 'Start' }).click();
  await page.clock.runFor(120_500);
  await expect(page.locator('.wa-phase')).toHaveText('Short break');
  await expect(status(page)).toHaveText('Focus finished. Short break started.');
  await expect(page.getByText('Focus rounds finished: 1. Long break after every 4.')).toBeVisible();
  await page.clock.runFor(30_000);
  await expect(display).toHaveText('00:30');
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.locator('.wa-phase')).toHaveText('Focus');
  await expect(status(page)).toHaveText('Skipped to focus.');
});

test('pomodoro-timer keeps lengths to each box\'s range and says so', async ({ page }) => {
  await openPage(page, '/pomodoro-timer');
  const focus = page.getByLabel('Focus (minutes)');
  await focus.fill('1000');
  await focus.press('Tab');
  await expect(focus).toHaveValue('180');
  await expect(status(page)).toHaveText('Enter focus minutes from 1 to 180. Using 180.');
  await focus.fill('');
  await focus.press('Tab');
  await expect(focus).toHaveValue('25');
  await expect(page.getByRole('timer', { name: 'Time left in this phase' })).toHaveText('25:00');
});

// ----- design -----

test('font-pairing changes the specimen and the CSS', async ({ page }) => {
  await openPage(page, '/font-pairing');
  const heading = page.getByLabel('Heading font');
  const body = page.getByLabel('Body font');
  const css = page.getByLabel('CSS for this pairing');
  await expect(heading).toHaveValue('didone');
  await expect(body).toHaveValue('humanist');
  await page.getByRole('button', { name: 'Suggest a pairing' }).click();
  await expect(heading).toHaveValue('grotesque');
  await expect(body).toHaveValue('transitional');
  await expect(status(page)).toHaveText(/^Neo-grotesque sans with Transitional serif\. /);
  await expect(css).toContainText('--font-heading: "Helvetica Neue", Helvetica, Arial');
  await page.getByRole('button', { name: 'Swap heading and body' }).click();
  await expect(heading).toHaveValue('transitional');
  await expect(css).toContainText('--font-body: "Helvetica Neue"');

  await page.getByLabel('Body size (px)').fill('20');
  await page.getByLabel('Size steps').selectOption('1.5');
  await page.getByLabel('Heading weight').selectOption('900');
  await expect(css).toContainText('body { font-family: var(--font-body); font-size: 1.25rem; line-height: 1.55; }');
  await expect(css).toContainText('h1 { font-size: 3.375em; }');
  const sample = page.getByLabel('Sample heading, editable');
  await expect(sample).toHaveCSS('font-size', '67.5px');
  await expect(sample).toHaveCSS('font-weight', '900');
  await expect(page.getByLabel('Sample paragraph, editable')).toHaveCSS('font-size', '20px');
  // The table names the font this machine actually uses for each role.
  await expect(page.getByRole('row', { name: /^Heading/ }).getByRole('cell').nth(1)).not.toBeEmpty();
});

test('svg-tools draws SVG, reports its size and saves a PNG', async ({ page, problems }) => {
  // Firefox's XML parser reports bad markup to the console itself, as well as to the app.
  problems.allow.push(/XML Parsing Error: mismatched tag/);
  await openPage(page, '/svg-tools');
  await expect(status(page)).toHaveText('Drawn.');
  const fact = (label: string) => cell(page, label);
  await expect(fact('Drawn size')).toHaveText('240 × 240 pixels');
  await page.getByLabel('Open an SVG file').setInputFiles({ name: 'badge.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(SVG) });
  await expect(fact('Drawn size')).toHaveText('100 × 50 pixels');
  await expect(fact('Elements')).toHaveText('2: rect 1, circle 1');

  await page.getByLabel('PNG scale').selectOption('4');
  const png = await download(page, () => page.getByRole('button', { name: 'Save as PNG' }).click());
  expect(png.name).toBe('badge-400x200.png');
  expect(pngSize(png.bytes)).toEqual({ width: 400, height: 200 });
  near(pngPixel(png.bytes, 380, 180), [0x2a, 0x9d, 0x8f, 255]);
  near(pngPixel(png.bytes, 96, 96), [0xe7, 0x6f, 0x51, 255]);
  await expect(status(page)).toHaveText('Saved a 400 × 200 PNG.');

  await page.getByLabel('SVG code').fill('<svg xmlns="http://www.w3.org/2000/svg"><g></svg>');
  await expect(status(page)).toHaveText(/^Not valid SVG: \S/);
  await expect(status(page)).not.toContainText('This page contains');
  // Neither the last good drawing nor the broken code can be saved.
  await expect(page.getByRole('button', { name: 'Save as PNG' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Save as SVG' })).toBeDisabled();
  // Physical units are drawn at 96 pixels to the inch, as a browser does.
  await page.getByLabel('SVG code').fill('<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297"/>');
  await expect(fact('Drawn size')).toHaveText('793.7 × 1122.52 pixels');
  await expect(page.getByRole('button', { name: 'Save as PNG' })).toBeEnabled();
  await page.getByLabel('SVG code').fill('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 10" onload="alert(1)"><script>alert(2)</script></svg>');
  // With no width or height, the viewBox gives the size.
  await expect(fact('Drawn size')).toHaveText('30 × 10 pixels');
  await expect(fact('Scripts and event handlers')).toHaveText('2 found. They do not run in this preview.');
});

// ----- images -----

test('image-viewer opens a picture, zooms and turns it', async ({ page }) => {
  await openPage(page, '/image-viewer');
  await page.getByLabel('Image file').setInputFiles({ name: 'halves.png', mimeType: 'image/png', buffer: makePng(300, 200) });
  await expect(status(page)).toHaveText('Showing halves.png.');
  await expect(cell(page, 'Dimensions')).toHaveText('300 × 200 pixels');
  await expect(cell(page, 'Type')).toHaveText('image/png');
  const image = page.getByRole('img', { name: 'halves.png' });
  await page.getByRole('button', { name: 'Actual size' }).click();
  await expect(image).toHaveCSS('width', '300px');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(image).toHaveCSS('width', '375px');
  await expect(page.getByText('125%')).toBeVisible();
  await page.getByRole('button', { name: 'Rotate' }).click();
  await expect(image).toHaveAttribute('style', /rotate\(90deg\)/);
  await page.getByLabel('Backdrop').selectOption('dark');
  await expect(page.getByRole('region', { name: 'Image' })).toHaveAttribute('data-bg', 'dark');
  await page.getByLabel('Image file').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') });
  await expect(status(page)).toHaveText('notes.txt: The browser could not display this file.');
});

test('image-viewer fits a wide picture again when it is turned', async ({ page }) => {
  await openPage(page, '/image-viewer');
  await page.getByLabel('Image file').setInputFiles({ name: 'wide.png', mimeType: 'image/png', buffer: makePng(2400, 400) });
  const image = page.getByRole('img', { name: 'wide.png' });
  await expect(image).toBeVisible();
  const room = await page.getByRole('region', { name: 'Image' }).evaluate((stage) => stage.clientWidth - 2);
  expect(room).toBeGreaterThan(400);
  expect(Math.abs(await image.evaluate((img) => parseFloat(img.style.width)) - room)).toBeLessThan(1);
  await page.getByRole('button', { name: 'Rotate' }).click();
  // Turned, the 400-pixel side now runs across, so the fitted zoom is the full size.
  await expect(image).toHaveCSS('width', '2400px');
  await expect(image).toHaveCSS('height', '400px');
});

test('image-color-picker reads the pixel that is clicked on the picture', async ({ page }) => {
  await openPage(page, '/image-color-picker');
  await page.getByLabel('input (required)').setInputFiles({ name: 'halves.png', mimeType: 'image/png', buffer: makePng(40, 20) });
  const picture = page.getByLabel('Picture to pick a colour from: click a point');
  await expect(page.getByText('40 x 20 pixels. Click a point to pick its colour.')).toBeVisible();
  // Positions are from the inside of the border; the picture may be shown scaled.
  const [width, height] = await picture.evaluate((canvas: HTMLCanvasElement) => [canvas.clientWidth, canvas.clientHeight]);
  // The left half of the sample is rgb(220, 30, 30), the right half rgb(30, 30, 220).
  await picture.click({ position: { x: (5.5 * width!) / 40, y: (5.5 * height!) / 20 } });
  // Browsers round the click point to whole screen pixels, so the row can be one either side.
  await expect(page.getByLabel('X', { exact: true })).toHaveValue('5');
  await expect(page.getByLabel('Y', { exact: true })).toHaveValue(/^[456]$/);
  const row = await page.getByLabel('Y', { exact: true }).inputValue();
  await expect(page.getByLabel('Output')).toContainText(`Pixel (5, ${row}) of 40x20:\nhex: #dc1e1e\nrgb: rgb(220, 30, 30)\nhsl: hsl(0, 76%, 49%)`);
  await picture.click({ position: { x: (35.5 * width!) / 40, y: (10.5 * height!) / 20 } });
  await expect(page.getByLabel('Output')).toContainText(/Pixel \(35, (9|10|11)\) of 40x20:\nhex: #1e1edc/);
});

test('whiteboard draws, erases, undoes, saves PNG and SVG, and keeps the drawing', async ({ page }) => {
  // Tall enough that the whole board is on screen, where the mouse can reach every point of it.
  await page.setViewportSize({ width: 1280, height: 1400 });
  await openPage(page, '/whiteboard');
  const board = page.getByRole('img', { name: 'Whiteboard drawing area' });
  const marks = page.locator('.app [role=status]');
  await expect(marks).toHaveText('0 marks, saved in this browser.');
  await board.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = (await board.boundingBox())!;
  const at = (x: number, y: number): [number, number] => [box.x + (x * box.width) / 1600, box.y + (y * box.height) / 1000];
  const drag = async (from: [number, number], to: [number, number]) => {
    await page.mouse.move(...at(...from));
    await page.mouse.down();
    await page.mouse.move(...at(...to), { steps: 8 });
    await page.mouse.up();
  };

  await page.getByRole('button', { name: 'Box' }).click();
  await drag([200, 200], [600, 500]);
  await expect(marks).toHaveText('1 mark, saved in this browser.');
  await page.getByRole('button', { name: 'Pen' }).click();
  await page.getByRole('button', { name: 'Colour #dc2626' }).click();
  await drag([800, 200], [1200, 600]);
  await expect(marks).toHaveText('2 marks, saved in this browser.');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(marks).toHaveText('1 mark, saved in this browser.');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(marks).toHaveText('2 marks, saved in this browser.');

  await page.getByRole('button', { name: 'Text' }).click();
  await page.getByLabel('Text to place').fill('Hello board');
  await page.mouse.click(...at(300, 800));
  await expect(marks).toHaveText('3 marks, saved in this browser.');

  // The eraser takes the pen stroke it crosses, and only that.
  await page.getByRole('button', { name: 'Eraser' }).click();
  await drag([990, 380], [1010, 420]);
  await expect(marks).toHaveText('2 marks, saved in this browser.');
  await page.keyboard.press('Control+z');
  await expect(marks).toHaveText('3 marks, saved in this browser.');

  const svg = await download(page, () => page.getByRole('button', { name: 'Save SVG' }).click());
  expect(svg.name).toBe('whiteboard.svg');
  const text = svg.bytes.toString();
  expect(text).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="1600" height="1000"/);
  // Where the mouse lands is rounded to screen pixels, so the box is within a few board units of 200, 200, 400 x 300.
  const rect = /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="none" stroke="#1f2937"/.exec(text);
  expect(rect, text).not.toBeNull();
  near(rect!.slice(1).map(Number), [200, 200, 400, 300], 3);
  expect(text).toContain('<path d="M');
  expect(text).toContain('stroke="#dc2626"');
  expect(text).toContain('>Hello board</tspan>');

  const png = await download(page, () => page.getByRole('button', { name: 'Save PNG' }).click());
  expect(pngSize(png.bytes)).toEqual({ width: 1600, height: 1000 });
  // The middle of the box's 4-unit top edge, wherever the mouse put it.
  near(pngPixel(png.bytes, 400, Math.floor(Number(rect![2]))).slice(0, 3), [0x1f, 0x29, 0x37], 20);
  expect(pngPixel(png.bytes, 100, 100)).toEqual([255, 255, 255, 255]);
  near(pngPixel(png.bytes, 1000, 400).slice(0, 3), [0xdc, 0x26, 0x26], 20);

  // Still there after a reload; Clear empties it and the stored copy.
  await page.reload();
  await expect(page.locator('main .prerendered')).toHaveCount(0);
  await expect(marks).toHaveText('3 marks, saved in this browser.');
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(marks).toHaveText('0 marks, saved in this browser.');
  expect(await page.evaluate(() => localStorage.getItem('gruntkit:v1:whiteboard'))).toBeNull();
});

test('photo-editor crops, turns and exports at full size', async ({ page }) => {
  await openPage(page, '/photo-editor');
  await page.getByLabel('Image', { exact: true }).setInputFiles({ name: 'halves.png', mimeType: 'image/png', buffer: makePng(400, 300) });
  await expect(status(page)).toHaveText(/^Opened halves: 400 × 300 pixels\./);
  const size = page.locator('.ph-dims');
  await expect(size).toHaveText('Original 400 × 300. Export will be 400 × 300.');

  // A 200 × 100 crop straddling the red and blue halves, then a quarter turn clockwise.
  await page.getByLabel('Left (x)').fill('100');
  await page.getByLabel('Left (x)').press('Tab');
  await page.getByLabel('Width', { exact: true }).fill('200');
  await page.getByLabel('Width', { exact: true }).press('Tab');
  await page.getByLabel('Height', { exact: true }).fill('100');
  await page.getByLabel('Height', { exact: true }).press('Tab');
  await expect(size).toHaveText('Original 400 × 300. Export will be 200 × 100.');
  await page.getByRole('button', { name: 'Rotate right' }).click();
  await expect(size).toHaveText('Original 400 × 300. Export will be 100 × 200.');

  await page.getByLabel('Format').selectOption('png');
  await page.getByRole('button', { name: 'Export at full size' }).click();
  await expect(status(page)).toHaveText(/^Exported 100 × 200 in \d+ ms/);
  const file = await download(page, () => page.getByRole('link', { name: 'Download halves-edited.png' }).click());
  expect(pngSize(file.bytes)).toEqual({ width: 100, height: 200 });
  // The red part of the crop is now on top, the blue part below.
  near(pngPixel(file.bytes, 50, 20), [220, 30, 30, 255]);
  near(pngPixel(file.bytes, 50, 180), [30, 30, 220, 255]);
  // A new format or a further edit takes the old download away.
  await page.getByLabel('Format').selectOption('jpeg');
  await expect(page.getByRole('link', { name: /^Download halves-edited/ })).toHaveCount(0);

  // Undo takes back the turn; a colour look keeps the size.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(size).toHaveText('Original 400 × 300. Export will be 200 × 100.');
  await page.getByRole('button', { name: 'Black and white' }).click();
  await page.getByLabel('Format').selectOption('jpeg');
  await page.getByRole('button', { name: 'Export at full size' }).click();
  await expect(status(page)).toHaveText(/^Exported 200 × 100 in/);
  const jpeg = await download(page, () => page.getByRole('link', { name: 'Download halves-edited.jpg' }).click());
  expect(jpeg.bytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));

  // WebP in every browser: the canvas writes it where it can, libwebp in WebAssembly where it cannot (Safari).
  await page.getByLabel('Format').selectOption('webp');
  await page.getByRole('button', { name: 'Export at full size' }).click();
  await expect(status(page)).toHaveText(/^Exported 200 × 100 in/);
  // Read through the link rather than downloaded: Firefox opens a downloaded WebP in a new tab.
  const link = page.getByRole('link', { name: 'Download halves-edited.webp' });
  await expect(link).toHaveAttribute('download', 'halves-edited.webp');
  const head = await link.evaluate(async (a: HTMLAnchorElement) => [...new Uint8Array(await (await fetch(a.href)).arrayBuffer()).subarray(0, 12)]);
  expect(Buffer.from(head).toString('ascii', 8, 12)).toBe('WEBP');
});

test('photo-editor keeps letters outside ASCII in the file name', async ({ page }) => {
  await openPage(page, '/photo-editor');
  await page.getByLabel('Image', { exact: true }).setInputFiles({ name: 'Café été.png', mimeType: 'image/png', buffer: makePng(40, 30) });
  await expect(status(page)).toHaveText(/^Opened Café été: 40 × 30 pixels\./);
  await page.getByRole('button', { name: 'Export at full size' }).click();
  await expect(page.getByRole('link', { name: 'Download Café-été-edited.jpg' })).toHaveAttribute('download', 'Café-été-edited.jpg');
  await page.getByRole('button', { name: 'Rotate right' }).click();
  await expect(page.getByRole('link', { name: /^Download / })).toHaveCount(0);
});

test('photo-editor exports real WebP and AVIF files, whatever the browser can encode itself', async ({ page }) => {
  test.setTimeout(120_000);
  await openPage(page, '/photo-editor');
  // Grainy, so that a lossy encoder's quality setting makes a difference to the file.
  await page.getByLabel('Image', { exact: true }).setInputFiles({ name: 'halves.png', mimeType: 'image/png', buffer: makePng(400, 300, 24) });
  await expect(status(page)).toHaveText(/^Opened halves: 400 × 300 pixels\./);
  // A quarter turn clockwise: 300 × 400, red on top, blue below.
  await page.getByRole('button', { name: 'Rotate right' }).click();
  await expect(page.locator('.ph-dims')).toHaveText('Original 400 × 300. Export will be 300 × 400.');

  const sizes: Record<string, number> = {};
  for (const [format, quality] of [['webp', 95], ['webp', 10], ['avif', 95], ['avif', 10]] as const) {
    await page.getByLabel('Format').selectOption(format);
    await page.getByLabel('Quality', { exact: true }).fill(String(quality));
    await page.getByLabel('Quality', { exact: true }).press('Tab');
    await page.getByRole('button', { name: 'Export at full size' }).click();
    await expect(status(page)).toHaveText(/^Exported 300 × 400 in \d+ ms/, { timeout: 60_000 });
    const link = page.getByRole('link', { name: `Download halves-edited.${format}` });
    await expect(link).toHaveAttribute('download', `halves-edited.${format}`);
    // The file is decoded by the browser's own decoder, which shares nothing with the encoder that wrote it.
    const file = await link.evaluate(async (a: HTMLAnchorElement, type: string) => {
      const bytes = new Uint8Array(await (await fetch(a.href)).arrayBuffer());
      const bitmap = await createImageBitmap(new Blob([bytes], { type }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      // The mean colour of a 40 × 40 patch, which averages the grain away.
      const mean = (x: number, y: number) => {
        const data = context.getImageData(x - 20, y - 20, 40, 40).data;
        const sum = [0, 0, 0, 0];
        for (let i = 0; i < data.length; i++) sum[i % 4]! += data[i]!;
        return sum.map((value) => Math.round(value / (data.length / 4)));
      };
      return { bytes: [...bytes], width: bitmap.width, height: bitmap.height, top: mean(150, 60), bottom: mean(150, 340) };
    }, `image/${format}`);
    const bytes = Buffer.from(file.bytes);
    expect({ width: file.width, height: file.height }, `${format} at quality ${quality}: decoded size`).toEqual({ width: 300, height: 400 });
    if (format === 'webp') {
      expect(bytes.toString('ascii', 0, 4) + bytes.toString('ascii', 8, 12), 'WebP signature').toBe('RIFFWEBP');
      expect(bytes.readUInt32LE(4) + 8, 'RIFF size').toBe(bytes.length);
      // Nothing but the picture: no EXIF or XMP. (Chrome's own encoder adds an sRGB colour profile, which is kept, as for PNG and JPEG.)
      const chunks: string[] = [];
      for (let at = 12; at + 8 <= bytes.length; at += 8 + bytes.readUInt32LE(at + 4) + (bytes.readUInt32LE(at + 4) & 1)) chunks.push(bytes.toString('ascii', at, at + 4));
      expect(chunks.filter((type) => !['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ICCP'].includes(type)), 'WebP metadata chunks').toEqual([]);
    } else {
      expect(bytes.toString('ascii', 4, 8), 'AVIF box').toBe('ftyp');
      expect(['avif', 'avis'], 'AVIF brand').toContain(bytes.toString('ascii', 8, 12));
      expect(bytes.includes('Exif') || bytes.includes('xmpmeta'), 'AVIF metadata').toBe(false);
    }
    near(file.top, [220, 30, 30, 255], 24);
    near(file.bottom, [30, 30, 220, 255], 24);
    sizes[`${format}${quality}`] = bytes.length;
  }
  // The quality setting reaches the encoder: the low-quality file is the smaller one.
  expect(sizes.webp10!, 'WebP at quality 10 against 95').toBeLessThan(sizes.webp95!);
  expect(sizes.avif10!, 'AVIF at quality 10 against 95').toBeLessThan(sizes.avif95!);
});

test('photo-editor says clearly when the AVIF encoder cannot be loaded', async ({ page, problems }) => {
  problems.allow.push(/avif_enc|wasm|Failed to load resource/i);
  await page.route(/avif_enc-[^/]*\.wasm$/, (route) => route.abort());
  await openPage(page, '/photo-editor');
  await page.getByLabel('Image', { exact: true }).setInputFiles({ name: 'halves.png', mimeType: 'image/png', buffer: makePng(40, 30) });
  await expect(status(page)).toHaveText(/^Opened halves/);
  await page.getByLabel('Format').selectOption('avif');
  await page.getByRole('button', { name: 'Export at full size' }).click();
  // The one sentence for a request that got no answer (src/load-failure.ts), the same in every browser, and then what it means here.
  // Safari answers a refused request from a Worker late when the machine is busy (seen in full runs only), hence the longer wait.
  await expect(status(page)).toHaveText('The AVIF encoder could not be downloaded: the connection failed; check your connection and try again. This browser cannot write AVIF images without it.', { timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Export at full size' })).toBeEnabled();
  // The other formats are unaffected.
  await page.getByLabel('Format').selectOption('webp');
  await page.getByRole('button', { name: 'Export at full size' }).click();
  await expect(status(page)).toHaveText(/^Exported 40 × 30 in/);
});

test('latex-editor previews typed maths as MathML and flags what it does not know', async ({ page }) => {
  await openPage(page, '/latex-editor');
  await expect(page.getByRole('article', { name: 'Preview' }).locator('h1')).toHaveText('A Short Note on Least Squares');
  await page.getByRole('button', { name: 'Clear' }).click();
  const source = page.getByLabel('LaTeX source');
  await source.pressSequentially('\\section{Area}\nThe area is $\\pi r^2$ and $\\frac{a}{b}$.\n\\[ \\sqrt{x_1} \\]\n\\foo{bar}');
  const preview = page.getByRole('article', { name: 'Preview' });
  await expect(preview.locator('h2')).toHaveText('1Area');
  const inline = preview.locator('p math');
  await expect(inline).toHaveCount(2);
  await expect(inline.first().locator('msup > mi')).toHaveText('r');
  await expect(inline.first().locator('msup > mn')).toHaveText('2');
  await expect(inline.first().locator('mi').first()).toHaveText('π');
  await expect(inline.nth(1).locator('mfrac > *')).toHaveText(['a', 'b']);
  const display = preview.locator('.lx-display math[display="block"]');
  await expect(display.locator('msqrt msub > *')).toHaveText(['x', '1']);
  await expect(preview.locator('.lx-notice')).toContainText('\\foo');
  await expect(page.locator('.lx-problems li')).toHaveCount(1);
  await expect(page.locator('.lx-problems li')).toContainText('Line 4');
  await expect(status(page)).toHaveText(/0 problems, 1 unsupported item\.$/);
  const tex = await download(page, () => page.getByRole('button', { name: 'Download .tex' }).click());
  expect(tex.bytes.toString()).toBe(await source.inputValue());
});

test('latex-editor keeps typed work across a reload and refuses a binary file', async ({ page }) => {
  await openPage(page, '/latex-editor');
  await page.getByRole('button', { name: 'Clear' }).click();
  const source = page.getByLabel('LaTeX source');
  await source.fill('\\section{Kept}');
  await expect(page.getByRole('article', { name: 'Preview' }).locator('h2')).toHaveText('1Kept');
  await page.reload();
  await expect(source).toHaveValue('\\section{Kept}');
  // Opening a file that is not text leaves the document alone.
  await page.getByLabel('Open a .tex file').setInputFiles({ name: 'junk.tex', mimeType: 'application/x-tex', buffer: Buffer.from(Array.from({ length: 512 }, (_, i) => i % 256)) });
  await expect(status(page)).toHaveText('junk.tex does not look like a text .tex file, so it was not opened. The current document is unchanged.');
  await expect(source).toHaveValue('\\section{Kept}');
  // Clearing typed work asks first; saying no keeps it.
  page.once('dialog', (dialog) => void dialog.dismiss());
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(source).toHaveValue('\\section{Kept}');
});

// ----- PDF -----

const pages3 = () => makePdf(['Page one', 'Page two', 'Page three']);

test('pdf-viewer reads pages, their text, and saves a page as PNG', async ({ page }) => {
  await openPage(page, '/pdf-viewer');
  await page.getByLabel('PDF file').setInputFiles({ name: 'three.pdf', mimeType: 'application/pdf', buffer: await pages3() });
  await expect(status(page)).toHaveText('Page 1 of 3.');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(status(page)).toHaveText('Page 2 of 3.');
  await page.getByText('Text on this page').click();
  await expect(page.locator('details pre')).toHaveText('Page two');
  await page.getByLabel('Page number').fill('3');
  await page.getByLabel('Page number').press('Enter');
  await expect(status(page)).toHaveText('Page 3 of 3.');
  await expect(page.locator('details pre')).toHaveText('Page three');
  await page.getByLabel('PNG resolution').selectOption('1');
  const png = await download(page, () => page.getByRole('button', { name: 'Save this page as PNG' }).click());
  expect(png.name).toBe('three-page-3.png');
  expect(pngSize(png.bytes)).toEqual({ width: 612, height: 792 });
  // Mostly white paper with black text near the top left.
  near(pngPixel(png.bytes, 300, 400), [255, 255, 255, 255]);
  await page.getByRole('button', { name: 'Rotate' }).click();
  await page.getByLabel('PNG resolution').selectOption('2');
  const turned = await download(page, () => page.getByRole('button', { name: 'Save this page as PNG' }).click());
  expect(pngSize(turned.bytes)).toEqual({ width: 1584, height: 1224 });
  await page.getByLabel('PDF file').setInputFiles({ name: 'fake.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') });
  await expect(status(page)).toHaveText('This file is not a PDF, or it is damaged.');
});

test('pdf-presentation steps through slides with the keyboard', async ({ page }) => {
  await openPage(page, '/pdf-presentation');
  await page.getByLabel('PDF file').setInputFiles({ name: 'deck.pdf', mimeType: 'application/pdf', buffer: await pages3() });
  await expect(status(page)).toHaveText('deck.pdf: 3 slides. Press Start presenting, or click the slide and use the arrow keys.');
  const slide = page.getByRole('region', { name: /^Slide/ });
  const counter = slide.getByRole('status');
  await expect(counter).toHaveText('1 / 3');
  await expect(slide.getByRole('img', { name: 'Slide 1 of 3' })).toBeVisible();
  await slide.focus();
  await page.keyboard.press('ArrowRight');
  await expect(counter).toHaveText('2 / 3');
  await expect(slide.getByRole('img', { name: 'Slide 2 of 3' })).toBeVisible();
  await page.keyboard.press('End');
  await expect(counter).toHaveText('3 / 3');
  await page.keyboard.press('ArrowRight');
  await expect(counter).toHaveText('3 / 3');
  await page.keyboard.press('Home');
  await expect(counter).toHaveText('1 / 3');
  await page.keyboard.press('b');
  await expect(slide.locator('canvas')).toHaveCSS('visibility', 'hidden');
  await page.keyboard.press('b');
  await expect(slide.locator('canvas')).toHaveCSS('visibility', 'visible');
  await slide.getByRole('button', { name: 'Next' }).click();
  await expect(counter).toHaveText('2 / 3');
  // The bar's buttons are readable in either theme, and in the page the bar sits under the slide, not over it.
  const look = await slide.getByRole('button', { name: 'Next' }).evaluate((el) => { const css = getComputedStyle(el); return [css.color, css.backgroundColor]; });
  expect(look[0]).not.toBe(look[1]);
  const [art, bar] = await Promise.all([slide.locator('canvas').boundingBox(), slide.locator('.hud').boundingBox()]);
  expect(bar!.y).toBeGreaterThanOrEqual(art!.y + art!.height - 1);
});

test('pdf-read-aloud speaks each page with an on-device voice only', async ({ page }) => {
  // A stand-in speech engine: headless browsers have no voices. It records what it is asked to say.
  await page.addInitScript(() => {
    const spoken: string[] = [];
    (window as unknown as { spoken: string[] }).spoken = spoken;
    const voices = [
      { name: 'Cloud voice', lang: 'en-GB', localService: false, default: true, voiceURI: 'cloud' },
      { name: 'Device voice', lang: 'en-GB', localService: true, default: false, voiceURI: 'device' },
    ];
    class Utterance extends EventTarget {
      voice: unknown = null; lang = ''; rate = 1; text: string;
      onend: (() => void) | null = null; onerror: ((e: unknown) => void) | null = null;
      constructor(text: string) { super(); this.text = text; }
    }
    const engine = Object.assign(new EventTarget(), {
      getVoices: () => voices,
      speak: (u: Utterance) => { spoken.push(`${(u.voice as { name: string }).name}@${u.rate}: ${u.text}`); setTimeout(() => u.onend?.(), 20); },
      cancel: () => {}, pause: () => {}, resume: () => {},
    });
    Object.defineProperty(window, 'speechSynthesis', { value: engine, configurable: true });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance, configurable: true });
  });
  await openPage(page, '/pdf-read-aloud');
  await page.getByLabel('PDF file').setInputFiles({ name: 'three.pdf', mimeType: 'application/pdf', buffer: await pages3() });
  await expect(status(page)).toHaveText('3 pages, 6 words. Choose Read aloud to start.');
  await expect(page.getByLabel('Voice').locator('option')).toHaveText(['Device voice (en-GB)']);
  await expect(page.getByRole('region', { name: 'Text being read' })).toHaveText('Page one');
  await page.getByLabel('Speed').selectOption('1.5');
  await page.getByLabel('Start at page').fill('2');
  await page.getByLabel('Start at page').press('Enter');
  await expect(page.getByRole('region', { name: 'Text being read' })).toHaveText('Page two');
  await page.getByRole('button', { name: 'Read aloud' }).click();
  await expect(status(page)).toHaveText('Finished reading pages 2 to 3.');
  expect(await page.evaluate(() => (window as unknown as { spoken: string[] }).spoken)).toEqual(['Device voice@1.5: Page two', 'Device voice@1.5: Page three']);
  await expect(page.getByRole('button', { name: 'Read aloud' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeDisabled();
});

test('pdf-read-aloud updates its message when the voices arrive after the file', async ({ page }) => {
  // A speech engine whose voice list is empty until the page asks it to arrive, as browsers deliver it late.
  await page.addInitScript(() => {
    let voices: unknown[] = [];
    const engine = Object.assign(new EventTarget(), { getVoices: () => voices, speak: () => {}, cancel: () => {}, pause: () => {}, resume: () => {} });
    (window as unknown as { voicesArrive: () => void }).voicesArrive = () => {
      voices = [{ name: 'Device voice', lang: 'en-GB', localService: true, default: true, voiceURI: 'device' }];
      engine.dispatchEvent(new Event('voiceschanged'));
    };
    Object.defineProperty(window, 'speechSynthesis', { value: engine, configurable: true });
  });
  await openPage(page, '/pdf-read-aloud');
  await page.getByLabel('PDF file').setInputFiles({ name: 'three.pdf', mimeType: 'application/pdf', buffer: await pages3() });
  await expect(status(page)).toHaveText('3 pages, 6 words, but this device has no speech voices installed.');
  await page.evaluate(() => (window as unknown as { voicesArrive: () => void }).voicesArrive());
  await expect(status(page)).toHaveText('3 pages, 6 words. Choose Read aloud to start.');
  await expect(page.getByRole('button', { name: 'Read aloud' })).toBeEnabled();
});

/** A PDF whose pages can be told apart by width alone: 600, 610, 620 … points. */
async function numberedPdf(count: number, first = 600): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < count; i++) doc.addPage([first + 10 * i, 800]).drawText(`Page ${i + 1}`, { x: 50, y: 700, size: 20 });
  return Buffer.from(await doc.save());
}

async function pageWidths(bytes: Buffer): Promise<{ width: number; turn: number }[]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((p) => ({ width: p.getWidth(), turn: p.getRotation().angle }));
}

test('pdf-organizer reorders, turns, deletes and inserts pages, then saves', async ({ page }) => {
  await openPage(page, '/pdf-organizer');
  await page.getByLabel('PDF files').setInputFiles({ name: 'four.pdf', mimeType: 'application/pdf', buffer: await numberedPdf(4) });
  await expect(status(page)).toHaveText('4 pages from 1 file. Drag pages, or focus one and use the keys listed below.');
  const tiles = page.getByRole('listbox', { name: 'Pages, in the order they will be saved' }).getByRole('option');
  await expect(tiles).toHaveCount(4);
  await expect(tiles.locator('.po-src')).toHaveText(['p1', 'p2', 'p3', 'p4']);
  // Thumbnails are drawn.
  await expect.poll(() => tiles.first().locator('canvas').evaluate((c: HTMLCanvasElement) => c.width)).toBeGreaterThan(0);

  // Mouse: drag page 1 after page 3.
  await tiles.nth(0).dragTo(tiles.nth(2), { targetPosition: { x: 140, y: 60 } });
  await expect(tiles.locator('.po-src')).toHaveText(['p2', 'p3', 'p1', 'p4']);

  // Keyboard: page 4 one place earlier, turn it right, duplicate page 2.
  await tiles.nth(3).focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(tiles.locator('.po-src')).toHaveText(['p2', 'p3', 'p4', 'p1']);
  await page.keyboard.press('r');
  await expect(tiles.locator('.po-src')).toHaveText(['p2', 'p3', 'p4 ↻90°', 'p1']);

  // Buttons: select page 2 and delete it, then undo and redo.
  await tiles.nth(0).click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await expect(tiles.locator('.po-src')).toHaveText(['p3', 'p4 ↻90°', 'p1']);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(tiles).toHaveCount(4);
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(tiles).toHaveCount(3);

  // Insert another file's page at the end.
  await page.getByLabel('Insert pages from another PDF').setInputFiles({ name: 'extra.pdf', mimeType: 'application/pdf', buffer: await numberedPdf(1, 700) });
  await expect(status(page)).toHaveText('Inserted 1 page at the end.');
  await expect(tiles.locator('.po-src')).toHaveText(['four.pdf p3', 'four.pdf p4 ↻90°', 'four.pdf p1', 'extra.pdf p1']);

  const saved = await download(page, () => page.getByRole('button', { name: 'Save as a new PDF' }).click());
  expect(saved.name).toBe('four-organised.pdf');
  expect(await pageWidths(saved.bytes)).toEqual([{ width: 620, turn: 0 }, { width: 630, turn: 90 }, { width: 600, turn: 0 }, { width: 700, turn: 0 }]);
  expect(await pdfText(saved.bytes)).toEqual(['Page 3', 'Page 4', 'Page 1', 'Page 1']);
});

async function drag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const start = await onPage(page, ...from);
  const end = await onPage(page, ...to);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(start.x + ((end.x - start.x) * i) / 8, start.y + ((end.y - start.y) * i) / 8);
  await page.mouse.up();
}

test('pdf-editor adds text, drawing and shapes and writes them into the PDF', async ({ page, browserName }) => {
  await openPage(page, '/pdf-editor');
  await page.getByLabel('PDF file').setInputFiles({ name: 'letter.pdf', mimeType: 'application/pdf', buffer: await pages3() });
  await expect(status(page)).toHaveText(/^letter\.pdf: 3 pages\./);
  await wholePage(page);
  // Tab from the page does not stop on the drawing layer, which takes no keys: it goes on to the save button.
  await page.locator('.pe-stage').focus();
  await page.keyboard.press(nextControlKey(browserName));
  expect(await page.evaluate(() => document.activeElement?.classList.contains('pe-layer'))).toBe(false);
  await expect(page.getByRole('button', { name: 'Save as a new PDF' })).toBeFocused();

  await page.getByRole('button', { name: 'Text', exact: true }).click();
  const point = await onPage(page, 100, 300);
  await page.mouse.click(point.x, point.y);
  const text = page.getByLabel(/^Text of the selected object/);
  await expect(text).toBeFocused();
  await text.fill('Signed by Ada');
  await expect(page.locator('.pe-layer text')).toHaveText('Signed by Ada');

  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  await drag(page, [100, 400], [300, 450]);
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await drag(page, [350, 500], [500, 600]);
  await expect(page.locator('.pe-layer .pe-item')).toHaveCount(3);
  await expect(page.getByText('3 objects added on 1 page(s)')).toBeVisible();

  // Undo removes the rectangle, redo brings it back; Delete removes the selected one.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.pe-layer .pe-item')).toHaveCount(2);
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(page.locator('.pe-layer .pe-item')).toHaveCount(3);

  // Something on page 2 as well.
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(status(page)).toHaveText('Page 2 of 3.');
  await wholePage(page);
  await page.getByRole('button', { name: 'Highlight', exact: true }).click();
  await drag(page, [60, 90], [250, 110]);

  const saved = await download(page, () => page.getByRole('button', { name: 'Save as a new PDF' }).click());
  expect(saved.name).toBe('letter-edited.pdf');
  expect((await PDFDocument.load(saved.bytes)).getPageCount()).toBe(3);
  expect(await pdfText(saved.bytes)).toEqual(['Page one Signed by Ada', 'Page two', 'Page three']);
  const colours = await pdfColours(saved.bytes);
  // The ink is the drawing tool's blue, the rectangle red, the highlight yellow on page 2.
  expect(colours[0]!.stroke).toEqual(expect.arrayContaining(['#1f3fbf', '#d92d20']));
  expect(colours[1]!.fill).toContain('#ffe600');
});

test('pdf-annotate starts with the highlighter and saves the marks', async ({ page }) => {
  await openPage(page, '/pdf-annotate');
  await page.getByLabel('PDF file').setInputFiles({ name: 'paper.pdf', mimeType: 'application/pdf', buffer: await pages3() });
  await expect(page.getByRole('button', { name: 'Highlight', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await wholePage(page);
  await drag(page, [70, 80], [200, 100]);
  await expect(page.locator('.pe-layer .pe-highlight')).toHaveCount(1);
  // Arrow keys nudge the new mark, which has the focus.
  const left = page.getByLabel('Left (pt)');
  const x = Number(await left.inputValue());
  await page.keyboard.press('Shift+ArrowRight');
  await expect(left).toHaveValue(String(x + 10));
  const saved = await download(page, () => page.getByRole('button', { name: 'Save as a new PDF' }).click());
  expect((await pdfColours(saved.bytes))[0]!.fill).toContain('#ffe600');
});

test('pdf-studio arranges pages, passes them to the editor and saves both steps', async ({ page }) => {
  await openPage(page, '/pdf-studio');
  await page.getByLabel('PDF files').setInputFiles({ name: 'report.pdf', mimeType: 'application/pdf', buffer: await numberedPdf(3) });
  const tiles = page.getByRole('option');
  await expect(tiles).toHaveCount(3);
  await tiles.nth(1).click();
  await page.getByRole('button', { name: 'Move to start' }).click();
  await expect(tiles.locator('.po-src')).toHaveText(['p2', 'p1', 'p3']);
  await page.getByRole('button', { name: 'Add text and marks to this result' }).click();
  await expect(page.getByRole('button', { name: '2. Add to pages' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.app [role=status]').nth(1)).toHaveText(/^report-organised\.pdf: 3 pages\./);
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.getByRole('button', { name: 'Place in the middle' }).click();
  await page.getByLabel(/^Text of the selected object/).fill('Approved');
  const saved = await download(page, () => page.locator('.pe-pane:not([hidden])').getByRole('button', { name: 'Save as a new PDF' }).click());
  expect(saved.name).toBe('report-edited.pdf');
  expect((await pageWidths(saved.bytes)).map((p) => p.width)).toEqual([610, 600, 620]);
  expect(await pdfText(saved.bytes)).toEqual(['Page 2 Approved', 'Page 1', 'Page 3']);

  // And back: the edited file goes to the arranging step, where a page is turned.
  await page.getByRole('button', { name: 'Arrange the pages of this result' }).click();
  await expect(page.getByRole('button', { name: '1. Arrange pages' })).toHaveAttribute('aria-pressed', 'true');
  await expect(tiles.locator('.po-src')).toHaveText(['p1', 'p2', 'p3']);
  await tiles.nth(2).click();
  await page.getByRole('button', { name: 'Turn left' }).click();
  const final = await download(page, () => page.locator('.pe-pane:not([hidden])').getByRole('button', { name: 'Save as a new PDF' }).click());
  expect(final.name).toBe('report-organised.pdf');
  expect(await pageWidths(final.bytes)).toEqual([{ width: 610, turn: 0 }, { width: 600, turn: 0 }, { width: 620, turn: 270 }]);
  void degrees;
});

// ----- numbers -----

test('graphing-calculator draws functions, reads values and saves a PNG', async ({ page }) => {
  await openPage(page, '/graphing-calculator');
  const state = page.locator('.app [role=status]').first();
  const values = page.getByRole('status', { name: 'Values at x' });
  await expect(state).toHaveText('2 functions drawn.');
  await page.getByLabel('y1 =').fill('2x + 1');
  await page.getByLabel('Value at x').fill('3');
  await expect(values).toHaveText('At x = 3: y1 = 7, y2 = 0.1411200081');
  await page.getByLabel('y2 =').fill('2x +');
  await expect(state).toHaveText(/^Function 2: /);
  await expect(page.getByLabel('y2 =')).toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: 'Remove function 2' }).click();
  await page.getByRole('button', { name: 'Add function' }).click();
  await page.getByLabel('y2 =').fill('sin(x)');
  await page.getByLabel('Angles').selectOption('deg');
  await page.getByLabel('Value at x').fill('30');
  await expect(values).toHaveText('At x = 30: y1 = 61, y2 = 0.5');
  await expect(state).toHaveText('2 functions drawn.');

  // Zooming in narrows the visible range around the centre.
  const range = page.getByText(/^Showing x from/);
  await expect(range).toContainText('Showing x from -10 to 10');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(range).toContainText(/Showing x from -4\.44\d* to 4\.44\d*/);
  await page.getByRole('button', { name: 'Reset view' }).click();
  await expect(range).toContainText('Showing x from -10 to 10');
  // The first curve is drawn in its colour.
  const coloured = await page.locator('.app canvas').evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i]! - 0xc2) < 24 && Math.abs(data[i + 1]! - 0x41) < 24 && Math.abs(data[i + 2]! - 0x0c) < 24) count++;
    return count;
  });
  expect(coloured).toBeGreaterThan(200);
  const png = await download(page, () => page.getByRole('button', { name: 'Save PNG' }).click());
  expect(png.name).toBe('graph.png');
  expect(png.bytes.subarray(1, 4).toString()).toBe('PNG');
});

test('unit-circle and function-table show their drawing beside the result', async ({ page }) => {
  await openPage(page, '/unit-circle');
  await page.getByLabel('angle (required)').fill('210');
  await expect(page.locator('.output-text')).toContainText('sin = -1/2 = -0.5');
  await expect(page.getByRole('img', { name: 'Unit circle at 210° (7π/6)' })).toBeVisible();
  await openPage(page, '/function-table');
  await page.getByLabel('expression (required)').fill('x^2 - 4');
  await expect(page.locator('.output-text')).toContainText('zeros between -5 and 5: x ≈ -2, x ≈ 2');
  await expect(page.getByRole('img', { name: 'y = x^2 - 4' })).toBeVisible();
});

// ----- symbols, speed tests, flashcards, periodic table -----

/** The value shown under a heading in a .wa-facts list. */
const fact = (page: Page, label: string): Locator => page.locator('.wa-facts div').filter({ has: page.getByText(label, { exact: true }) }).locator('dd');

test('symbols-copy-paste finds a symbol by name and collects the ones picked', async ({ page }) => {
  await openPage(page, '/symbols-copy-paste');
  await page.getByLabel('Search symbols').fill('euro');
  const grid = page.getByRole('list', { name: 'Symbols' }).getByRole('button');
  await expect(grid).toHaveText(['€']);
  await grid.first().click();
  await expect(status(page)).toHaveText(/(Copied|Added) € \(euro sign\)/);
  await page.getByLabel('Search symbols').fill('heavy check');
  await expect(grid).toHaveText(['✔', '✅']);
  await grid.first().click();
  await expect(page.getByLabel('Your symbols')).toHaveValue('€✔');
  // The arrow keys move between symbols.
  await grid.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(grid.nth(1)).toBeFocused();
  // A group that hides the matches says so and offers all groups.
  await page.getByLabel('Group').selectOption('currency');
  await page.getByLabel('Search symbols').fill('star');
  await expect(status(page)).toHaveText(/^No symbols match "star" in Currency\. \d+ match in all groups\.$/);
  await page.getByRole('button', { name: 'Search all groups' }).click();
  await expect(page.getByLabel('Group')).toHaveValue('all');
  await expect(grid.filter({ hasText: '★' }).first()).toBeVisible();
  // An alias page opens the app on its group.
  await openPage(page, '/star-symbols');
  await expect(page.getByLabel('Group')).toHaveValue('stars');
  await expect(grid.first()).toHaveText('★');
});

test('typing-test scores a timed run on a fake clock', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-03-01T09:00:00Z') });
  await openPage(page, '/typing-test');
  await page.clock.pauseAt(new Date('2026-03-01T10:00:00Z'));
  await page.getByLabel('Time limit').selectOption('30');
  const passage = (await page.getByLabel('Passage to type').textContent())!;
  // Fifty characters, the last of them wrong.
  await page.getByLabel('Type here').pressSequentially(`${passage.slice(0, 49)}#`);
  await expect(page.locator('.tt-passage .bad')).toHaveCount(1);
  await page.clock.runFor(30_000);
  await expect(status(page)).toHaveText('Time is up: 20 words per minute at 98% accuracy (20 raw, 1 error).');
  await expect(fact(page, 'Words per minute')).toHaveText('20');
  await expect(page.getByLabel('Type here')).toHaveJSProperty('readOnly', true);
  await page.getByRole('button', { name: 'Restart' }).click();
  await expect(page.getByLabel('Type here')).toHaveValue('');
  await expect(fact(page, 'Words per minute')).toHaveText('–');
});

test('typing-test counts a dropped letter as one error, not everything after it', async ({ page }) => {
  await openPage(page, '/typing-test');
  const passage = (await page.getByLabel('Passage to type').textContent())!;
  const box = page.getByLabel('Type here');
  // Forty characters with the sixth left out.
  await box.pressSequentially(passage.slice(0, 5) + passage.slice(6, 40));
  await expect(page.locator('.tt-passage .bad')).toHaveCount(1);
  await expect(fact(page, 'Errors')).toHaveText('1');
  // The whole passage with that one slip still ends the test.
  await box.fill(passage.slice(0, 5) + passage.slice(6));
  await expect(status(page)).toHaveText(/^Done: \d+ words per minute at 99\.\d% accuracy \(\d+ raw, 1 error\)\.$/);
});

test('click-speed-test counts clicks per second on a fake clock', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-03-01T09:00:00Z') });
  await openPage(page, '/click-speed-test');
  await page.clock.pauseAt(new Date('2026-03-01T10:00:00Z'));
  await page.getByLabel('Length').selectOption('5');
  const pad = page.locator('.ck-pad');
  for (let i = 0; i < 20; i++) await pad.click();
  await page.clock.runFor(5_100);
  await expect(status(page)).toHaveText('20 clicks in 5 seconds: 4.00 clicks per second.');
  await expect(fact(page, 'Best')).toHaveText('4.00');
  // A click straight after the end does not start a new round.
  await pad.click();
  await expect(fact(page, 'Clicks')).toHaveText('20');
  await page.clock.runFor(1_000);
  await pad.click();
  await expect(fact(page, 'Clicks')).toHaveText('1');
});

test('click-speed-test stops counting at the end of the round, before its timer looks', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-03-01T09:00:00Z') });
  await openPage(page, '/click-speed-test');
  await page.clock.pauseAt(new Date('2026-03-01T10:00:00Z'));
  await page.getByLabel('Length').selectOption('5');
  const pad = page.locator('.ck-pad');
  for (let i = 0; i < 3; i++) await pad.click();
  // The clock moves past the end without running any timer, as in the gap between two of the timer's looks.
  await page.clock.setSystemTime(new Date('2026-03-01T10:00:05.020Z'));
  await pad.click();
  await expect(status(page)).toHaveText('3 clicks in 5 seconds: 0.60 clicks per second.');
  await expect(fact(page, 'Clicks')).toHaveText('3');
});

test('times-table-practice asks the chosen tables and lists the facts to practise', async ({ page }) => {
  await openPage(page, '/times-table-practice');
  // Only the 7 times table.
  for (let n = 1; n <= 12; n++) {
    const box = page.getByLabel(String(n), { exact: true });
    if (n === 7) await box.check(); else await box.uncheck();
  }
  await page.getByLabel('Length').selectOption('10');
  await page.getByRole('button', { name: 'Start' }).click();
  const question = page.locator('.mp-question');
  const answer = page.getByLabel('Your answer');
  for (let i = 0; i < 10; i++) {
    const text = (await question.textContent())!;
    const [, a, b] = /^(\d+) × (\d+) = \?$/.exec(text)!;
    expect(Number(a) === 7 || Number(b) === 7).toBe(true);
    // Letters are refused and the same question stays.
    if (i === 1) {
      await answer.fill('abc');
      await answer.press('Enter');
      await expect(status(page)).toHaveText('Type a number, such as 42.');
      await expect(question).toHaveText(text);
    }
    // Get the first one wrong on purpose.
    await answer.fill(String(i === 0 ? Number(a) * Number(b) + 1 : Number(a) * Number(b)));
    await answer.press('Enter');
  }
  await expect(status(page)).toHaveText(/^Right: \d+ × \d+ = \d+\. Finished: 9 of 10 right in \d+ s\.$/);
  await expect(fact(page, 'Right')).toHaveText('9');
  await expect(page.locator('.mp-review li')).toHaveCount(1);
  await expect(page.getByLabel('Your answer')).toBeDisabled();
  await expect(page.getByLabel('Your answer')).toHaveValue('');
});

test('flashcards turn over, mark known cards and remember them after a reload', async ({ page }) => {
  await openPage(page, '/flashcards');
  await page.getByLabel(/^Cards, one per line/).fill('cat, a small animal\ndog, a loyal animal, often\nno separator here');
  await page.getByRole('button', { name: 'Make deck' }).click();
  await expect(status(page)).toHaveText('Made 2 cards; skipped 1 line with no comma or tab, or an empty side (line 3).');
  const card = page.locator('.fc-card');
  await expect(card).toHaveText('cat');
  await card.click();
  await expect(card).toHaveText('a small animal');
  await page.getByRole('button', { name: 'I knew it' }).click();
  await expect(card).toHaveText('dog');
  await expect(status(page)).toHaveText('Card 1 of 1 to go; 1 of 2 known.');
  await page.reload();
  await expect(page.locator('main .prerendered')).toHaveCount(0);
  await expect(card).toHaveText('dog');
  await page.getByRole('button', { name: 'Turn over', exact: true }).click();
  await expect(card).toHaveText('a loyal animal, often');
  await page.getByRole('button', { name: 'I knew it' }).click();
  await expect(status(page)).toHaveText('2 of 2 known. Press Start over to go again.');
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(card).toHaveText('cat');
});

test('periodic-table shows an element and finds others by name or category', async ({ page }) => {
  await openPage(page, '/periodic-table');
  await expect(page.getByRole('group', { name: 'Periodic table' }).getByRole('button')).toHaveCount(118);
  await page.getByRole('button', { name: '26 Iron (Fe)' }).click();
  await expect(fact(page, 'Element')).toHaveText('Iron (Fe)');
  await expect(fact(page, 'Electron configuration')).toHaveText('[Ar] 3d6 4s2');
  await expect(fact(page, 'Group, period, block')).toHaveText('8, 4, d');
  await page.getByLabel('Find an element').fill('au');
  await expect(fact(page, 'Element')).toHaveText('Gold (Au)');
  await expect(page.getByRole('button', { name: '79 Gold (Au)' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('Find an element').fill('halogen');
  await expect(status(page)).toHaveText('6 elements match.');
  await expect(page.locator('.pt-grid button:not(.dim)')).toHaveCount(6);
  // Clearing the search puts back the picked element's status.
  await page.getByLabel('Find an element').fill('xyz');
  await expect(status(page)).toHaveText('No element matches "xyz".');
  await page.getByLabel('Find an element').fill('');
  await expect(status(page)).toHaveText('Gold: atomic number 79.');
  await expect(page.locator('.pt-grid button.dim')).toHaveCount(0);
  // One Tab stop; arrow keys move between cells.
  await page.getByRole('button', { name: '79 Gold (Au)' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: '80 Mercury (Hg)' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: '48 Cadmium (Cd)' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(fact(page, 'Element')).toHaveText('Cadmium (Cd)');
  await expect(page.locator('.pt-grid button[tabindex="0"]')).toHaveCount(1);
  await page.getByRole('button', { name: '57 Lanthanum (La)' }).click();
  await expect(fact(page, 'Group, period, block')).toHaveText('none (f-block), 6, f');
});

// ----- clocks, on a fake clock -----

test('alarm-clock rings at its time, snoozes and stops', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-03-01T09:00:00Z') });
  await openPage(page, '/alarm-clock');
  await page.clock.pauseAt(new Date('2026-03-01T10:00:00Z'));
  await page.getByLabel('Or ring in (minutes)').fill('2');
  await page.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(status(page)).toHaveText(/^Alarm set for \d\d:\d\d, in 2 min\.$/);
  await expect(page.getByRole('button', { name: 'Snooze 5 min' })).toBeHidden();
  await page.clock.runFor(121_000);
  await expect(status(page)).toHaveText(/^Ringing: it is \d\d:\d\d\.$/);
  await expect(page).toHaveTitle('⏰ Wake up · Alarm Clock · Gruntkit');
  await page.getByRole('button', { name: 'Snooze 5 min' }).click();
  await expect(status(page)).toHaveText(/in 5 min\.$/);
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(status(page)).toHaveText('Alarm off.');
  await expect(page).toHaveTitle('Alarm Clock – Free Online · Gruntkit');
});

test('alarm-clock refuses an empty or out-of-range number of minutes', async ({ page }) => {
  await openPage(page, '/alarm-clock');
  await page.getByLabel('Or ring in (minutes)').fill('');
  await page.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(status(page)).toHaveText('Enter minutes from 1 to 1440.');
  await page.getByLabel('Or ring in (minutes)').fill('0');
  await page.getByRole('button', { name: 'Set', exact: true }).click();
  await expect(status(page)).toHaveText('Enter minutes from 1 to 1440.');
  await expect(page.getByRole('button', { name: 'Stop' })).toBeHidden();
});

test('interval-timer runs work and rest rounds to the end', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-03-01T09:00:00Z') });
  await openPage(page, '/interval-timer');
  await page.clock.pauseAt(new Date('2026-03-01T10:00:00Z'));
  await page.getByLabel('Work (seconds)').fill('5');
  await page.getByLabel('Rest (seconds)').fill('3');
  await page.getByLabel('Rounds').fill('2');
  await page.getByLabel('Get ready (seconds)').fill('0');
  const display = page.getByRole('timer', { name: 'Time left in this phase' });
  await expect(display).toHaveText('00:05');
  await expect(page.getByText('Round 1 of 2 · 00:13 left in the workout')).toBeVisible();
  await page.getByRole('button', { name: 'Start' }).click();
  // The lengths are locked while the workout runs, so the progress line cannot disagree with it.
  await expect(page.getByLabel('Rounds')).toBeDisabled();
  await expect(page.getByRole('button', { name: /^Tabata/ })).toBeDisabled();
  await page.clock.runFor(5_500);
  await expect(page.locator('.wa-phase')).toHaveText('Rest');
  await expect(display).toHaveText('00:03');
  await page.clock.runFor(3_000);
  await expect(page.locator('.wa-phase')).toHaveText('Work');
  await expect(status(page)).toHaveText('Work, round 2.');
  await page.clock.runFor(5_000);
  await expect(status(page)).toHaveText('Workout finished.');
  await expect(page.getByRole('button', { name: 'Start again' })).toBeVisible();
  await expect(page.getByLabel('Rounds')).toBeEnabled();
});

test('tabata-timer starts at 20 seconds of work, 10 of rest, 8 rounds', async ({ page }) => {
  await openPage(page, '/tabata-timer');
  await expect(page.getByLabel('Work (seconds)')).toHaveValue('20');
  await expect(page.getByLabel('Rest (seconds)')).toHaveValue('10');
  await expect(page.getByLabel('Rounds')).toHaveValue('8');
});

test('fullscreen-clock shows the time in a chosen zone, with and without seconds', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-03-01T09:00:00Z') });
  await openPage(page, '/fullscreen-clock');
  await page.clock.pauseAt(new Date('2026-03-01T10:00:00Z'));
  await page.getByLabel('Time zone').fill('Asia/Tokyo');
  const time = page.getByRole('timer', { name: 'Current time' });
  await expect(time).toHaveText('19:00:00');
  await expect(page.locator('.wa-clock-date')).toHaveText(/Sunday,? 1 March 2026/);
  await page.getByLabel('Seconds').uncheck();
  await page.getByLabel('24-hour').uncheck();
  await expect(time).toHaveText('07:00 PM');
  await page.getByLabel('Time zone').fill('Nowhere/Else');
  await expect(status(page)).toHaveText('Unknown time zone "Nowhere/Else"; showing this device\'s time.');
});

test('event-countdown reads the event from the link and keeps the link up to date', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-03-01T09:00:00Z') });
  await page.goto('/event-countdown#t=2026-03-02T10:00&z=UTC&n=Launch');
  await expect(page.locator('main .prerendered')).toHaveCount(0);
  await page.clock.pauseAt(new Date('2026-03-01T10:00:00Z'));
  await expect(page.locator('.wa-phase')).toHaveText('Launch');
  await expect(page.getByRole('timer', { name: 'Time left' })).toHaveText('1d 00:00:00');
  await page.getByLabel('Event').fill('Big launch');
  await expect(page).toHaveURL(/\/event-countdown#t=2026-03-02T10%3A00&z=UTC&n=Big%20launch$/);
  await page.clock.fastForward(86_400_000);
  await expect(status(page)).toHaveText('Big launch is here.');
  // Long past, the date is said to have passed rather than to be happening now.
  await page.getByLabel('Date').fill('2026-02-20');
  await expect(status(page)).toHaveText('Big launch was 10 days ago. Check the date if that is not right.');
  // An error clears the old event's details.
  await page.getByLabel('Time zone').fill('Mars/Base');
  await expect(page.locator('.app .wa-note').first()).toHaveText('');
});

test('event-countdown keeps a plain visit\'s address clean, so a reload is still a plain visit', async ({ page }) => {
  await openPage(page, '/event-countdown');
  const own = await page.title();
  await expect(page.locator('.wa-phase')).toHaveText('New Year');
  await expect(page).toHaveURL(/\/event-countdown$/);
  await page.reload();
  await expect(page.locator('main .prerendered')).toHaveCount(0);
  await expect(page.locator('.wa-phase')).toHaveText('New Year');
  await expect(page).toHaveURL(/\/event-countdown$/);
  await expect(page).toHaveTitle(own);
  // An event the visitor sets goes into the address, and the title counts down to it.
  await page.getByLabel('Event').fill('Launch');
  await expect(page).toHaveURL(/\/event-countdown#t=\d{4}-01-01T00%3A00&n=Launch$/);
  await expect(page).toHaveTitle(/ to Launch/);
});

test('sunrise-sunset takes a city, or the visitor\'s location after a button press', async ({ page, context, browserName }) => {
  await openPage(page, '/sunrise-sunset');
  await page.locator('#f-place').fill('London');
  await page.locator('#f-date').fill('2026-06-21');
  await expect(page.getByLabel('Output')).toContainText('sunrise: 04:43\nsunset: 21:22');
  test.skip(browserName !== 'chromium', 'the location permission is granted only in Chromium here');
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 40.7128, longitude: -74.006 });
  await page.locator('#f-timeZone').fill('America/New_York');
  await page.getByRole('button', { name: 'Use my location' }).click();
  await expect(page.locator('#f-place')).toHaveValue('40.7128, -74.0060');
  await expect(page.getByLabel('Output')).toContainText('sunrise: 05:25');
});

// ----- game night -----

test('tally-counter counts with buttons and keys and keeps the count after a reload', async ({ page }) => {
  await openPage(page, '/tally-counter');
  const count = page.locator('.wa-tally');
  await expect(count).toHaveText('0');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await count.click();
  await page.keyboard.press('Space');
  await expect(count).toHaveText('3');
  await page.keyboard.press('ArrowDown');
  await expect(count).toHaveText('2');
  await page.getByLabel('Step').fill('5');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(count).toHaveText('7');
  await page.reload();
  await expect(page.locator('main .prerendered')).toHaveCount(0);
  await expect(count).toHaveText('7');
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(count).toHaveText('0');
  await expect(status(page)).toHaveText('Count reset to 0.');
  // A reset by mistake can be undone.
  await page.getByRole('button', { name: 'Undo reset' }).click();
  await expect(count).toHaveText('7');
  await expect(page.getByRole('button', { name: 'Undo reset' })).toBeHidden();
  // After a mouse click on a button, the keys still count: Space adds rather than pressing that button again.
  await page.getByLabel('Step').fill('1');
  await page.getByRole('button', { name: 'Take away', exact: true }).click();
  await expect(count).toHaveText('6');
  await page.keyboard.press('Space');
  await expect(count).toHaveText('7');
  await page.keyboard.press('ArrowUp');
  await expect(count).toHaveText('8');
});

test('scoreboard adds points, names the leader and remembers the scores', async ({ page }) => {
  await openPage(page, '/scoreboard');
  await expect(status(page)).toHaveText('All level on 0.');
  await page.getByLabel('Name of player 1').fill('Reds');
  await page.getByRole('button', { name: 'Add 3 to Reds' }).click();
  await page.getByRole('button', { name: 'Add 2 to Away' }).click();
  await page.getByRole('button', { name: 'Take 1 from Reds' }).click();
  await expect(status(page)).toHaveText('All level on 2.');
  await page.getByRole('button', { name: 'Add 1 to Reds' }).click();
  await expect(status(page)).toHaveText('Reds leads with 3.');
  // A blank name still gets a name in the leader line.
  await page.getByLabel('Name of player 1').fill('');
  await expect(status(page)).toHaveText('Player 1 leads with 3.');
  await expect(page.getByRole('button', { name: 'Add 1 to Player 1' })).toBeVisible();
  await page.getByLabel('Name of player 1').fill('Reds');
  await page.getByLabel('Players or teams').selectOption('3');
  await expect(page.getByLabel('Name of player 3')).toHaveValue('Player 3');
  await page.reload();
  await expect(page.locator('main .prerendered')).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Reds' }).locator('.wa-score')).toHaveText('3');
  await expect(page.getByLabel('Name of player 1')).toHaveValue('Reds');
  // Dropping a player with points asks first; saying no keeps them.
  await page.getByRole('button', { name: 'Add 1 to Player 3' }).click();
  page.once('dialog', (dialog) => void dialog.dismiss());
  await page.getByLabel('Players or teams').selectOption('2');
  await expect(page.getByLabel('Players or teams')).toHaveValue('3');
  await expect(page.getByRole('group', { name: 'Player 3' }).locator('.wa-score')).toHaveText('1');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Reset scores' }).click();
  await expect(page.getByRole('group', { name: 'Reds' }).locator('.wa-score')).toHaveText('0');
});

test('chess-clock runs each side in turn, adds the increment and flags at zero', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-03-01T09:00:00Z') });
  await openPage(page, '/chess-clock');
  await page.clock.pauseAt(new Date('2026-03-01T10:00:00Z'));
  const white = page.getByRole('timer', { name: 'White time' });
  const black = page.getByRole('timer', { name: 'Black time' });
  await page.getByLabel('Minutes each').fill('1');
  await page.getByLabel('Increment (seconds)').fill('2');
  await expect(white).toHaveText('01:00');
  await page.getByRole('button', { name: 'Start' }).click();
  await page.clock.runFor(10_000);
  await expect(white).toHaveText('00:50');
  await page.getByRole('button', { name: 'White: end my move' }).click();
  await expect(white).toHaveText('00:52');
  await expect(status(page)).toHaveText('Black to move.');
  await page.clock.runFor(5_000);
  await expect(black).toHaveText('00:55');
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.clock.runFor(20_000);
  await expect(black).toHaveText('00:55');
  await page.getByRole('button', { name: 'Resume' }).click();
  await page.clock.runFor(56_000);
  await expect(status(page)).toHaveText('Black is out of time.');
});

test('bingo-caller calls every number once and marks the board', async ({ page }) => {
  await openPage(page, '/bingo-caller');
  await expect(status(page)).toHaveText('0 of 75 called.');
  const next = page.getByRole('button', { name: 'Call next number' });
  for (let i = 0; i < 5; i++) await next.click();
  await expect(status(page)).toHaveText('5 of 75 called.');
  await expect(page.locator('.wa-bingo-cell[data-called="true"]')).toHaveCount(5);
  await expect(page.locator('.wa-bingo-now')).toHaveText(/^[BINGO] \d{1,2}$/);
  // Called numbers are named as called, for screen readers too.
  await expect(page.getByRole('listitem', { name: /, called$/ })).toHaveCount(5);
  // A reload keeps the game in play.
  await page.reload();
  await expect(status(page)).toHaveText('5 of 75 called (game restored).');
  // Changing the game asks first; saying no keeps the board.
  page.once('dialog', (dialog) => void dialog.dismiss());
  await page.getByLabel('Game').selectOption('90');
  await expect(page.getByLabel('Game')).toHaveValue('75');
  await expect(page.locator('.wa-bingo-cell[data-called="true"]')).toHaveCount(5);
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByLabel('Game').selectOption('90');
  await expect(status(page)).toHaveText('0 of 90 called.');
  for (let i = 0; i < 90; i++) await next.click();
  await expect(status(page)).toHaveText('90 of 90 called.');
  await expect(page.locator('.wa-bingo-cell[data-called="true"]')).toHaveCount(90);
  await next.click();
  await expect(status(page)).toHaveText('All 90 numbers have been called.');
});

// ----- measuring -----

test('ruler draws centimetres or inches and keeps a saved calibration', async ({ page }) => {
  await openPage(page, '/ruler');
  await expect(status(page)).toHaveText(/^Not calibrated: 1 cm is drawn as [\d.]+ CSS pixels/);
  await expect(page.getByRole('img', { name: 'Ruler in centimetres' })).toBeVisible();
  await page.getByLabel('Units').selectOption('in');
  await expect(page.getByRole('img', { name: 'Ruler in inches' })).toBeVisible();
  // A card 428 px wide makes 85.6 mm = 428 px, so 1 cm = 50 px.
  await page.getByLabel('Card width on screen (CSS pixels)').fill('428');
  await page.getByRole('button', { name: 'Save calibration' }).click();
  await expect(status(page)).toHaveText('Saved: 1 cm is 50 CSS pixels on this screen.');
  // Redrawing right after Save still knows the calibration is saved.
  await page.getByLabel('Units').selectOption('cm');
  await expect(status(page)).toHaveText('Calibrated: 1 cm is 50 CSS pixels on this screen.');
  await page.reload();
  await expect(status(page)).toHaveText('Calibrated: 1 cm is 50 CSS pixels on this screen.');
  await page.getByRole('button', { name: 'Forget calibration' }).click();
  await expect(status(page)).toHaveText(/^Not calibrated/);
  // Typing the old width back is not a saved calibration.
  await page.getByLabel('Card width on screen (CSS pixels)').fill('428');
  await expect(status(page)).toHaveText(/^Not calibrated: 1 cm is drawn as 50 CSS pixels/);
});

test('protractor reads typed angles and moves with the arrow keys', async ({ page }) => {
  await openPage(page, '/protractor');
  const reading = page.locator('.wa-angle');
  const handle = page.getByRole('slider', { name: 'Angle' });
  await expect(reading).toHaveText('45°');
  await page.getByLabel('Angle (degrees)').fill('120');
  await expect(reading).toHaveText('120°');
  await handle.focus();
  await page.keyboard.press('ArrowUp');
  await expect(handle).toHaveAttribute('aria-valuenow', '121');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(reading).toHaveText('111°');
  await page.keyboard.press('End');
  await expect(reading).toHaveText('180°');
  await page.getByLabel('Full circle (0-360°)').check();
  await expect(handle).toHaveAttribute('aria-valuemax', '360');
  await handle.focus();
  await page.keyboard.press('End');
  await expect(reading).toHaveText('360°');
});

test('protractor turns on the full circle past 180° and shows the angle it used', async ({ page }) => {
  await openPage(page, '/protractor');
  const box = page.getByLabel('Angle (degrees)');
  await box.fill('200');
  await expect(page.locator('.wa-angle')).toHaveText('200°');
  await expect(page.getByLabel('Full circle (0-360°)')).toBeChecked();
  await box.fill('-5');
  await box.press('Tab');
  await expect(box).toHaveValue('0');
  await expect(page.locator('.wa-angle')).toHaveText('0°');
});

test('reading-ruler shows pasted text and steps the band line by line', async ({ page }) => {
  await openPage(page, '/reading-ruler');
  await page.getByLabel('Text to read').fill('One\nTwo\nThree\nFour\nFive');
  const area = page.getByLabel('Reading area; arrow keys move the band');
  await expect(area.locator('p')).toHaveText(['One', 'Two', 'Three', 'Four', 'Five']);
  const band = page.locator('.wa-read-band');
  await expect(band).toHaveAttribute('data-line', '1');
  await area.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(band).toHaveAttribute('data-line', '3');
  await page.keyboard.press('Home');
  await expect(band).toHaveAttribute('data-line', '1');
});

test('reading-ruler keeps the band in view on a long text and pages through it', async ({ page }) => {
  await openPage(page, '/reading-ruler');
  await page.getByLabel('Text to read').fill(Array.from({ length: 80 }, (_, i) => `Line ${i + 1}`).join('\n'));
  const area = page.getByLabel('Reading area; arrow keys move the band');
  const band = page.locator('.wa-read-band');
  await area.focus();
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowDown');
  await expect(band).toHaveAttribute('data-line', '41');
  await expect(band).toBeInViewport();
  await page.keyboard.press('PageDown');
  expect(Number(await band.getAttribute('data-line'))).toBeGreaterThan(42);
  await expect(band).toBeInViewport();
  // The two-line band ends on the last line.
  await page.keyboard.press('End');
  await expect(band).toHaveAttribute('data-line', '79');
  await expect(band).toBeInViewport();
});

test('responsive-tester shows the HTML at each chosen width in sandboxed frames', async ({ page }) => {
  await openPage(page, '/responsive-tester');
  await expect(status(page)).toHaveText('Showing 3 widths.');
  await page.getByLabel('HTML to preview').fill('<!doctype html><meta name="viewport" content="width=device-width"><p id="w"></p><script>w.textContent = innerWidth</script>');
  const frame = page.getByTitle('Preview at 375 pixels wide');
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  await expect(page.frameLocator('iframe[title="Preview at 375 pixels wide"]').locator('#w')).toHaveText('375');
  await page.getByLabel('Desktop 1280').uncheck();
  await expect(status(page)).toHaveText('Showing 2 widths.');
  await expect(page.getByTitle('Preview at 1280 pixels wide')).toHaveCount(0);
  await page.getByLabel('Another width (px)').fill('150');
  await expect(status(page)).toHaveText('Showing 2 widths. Widths under 200 px are not shown.');
  await page.getByLabel('HTML to preview').fill('<p>No viewport tag</p>');
  await expect(status(page)).toContainText('no viewport meta tag');
});

// ----- e-books, comics and 3D -----

function makeEpub(): Buffer {
  const page = (body: string) => strToU8(`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title><link rel="stylesheet" href="../book.css"/></head><body>${body}</body></html>`);
  return Buffer.from(zipSync({
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'OPS/book.opf': strToU8('<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">x</dc:identifier><dc:title>Tide Tables</dc:title><dc:creator>Rhea Moss</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="a" href="text/a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="text/b.xhtml" media-type="application/xhtml+xml"/><item id="css" href="book.css" media-type="text/css"/><item id="pic" href="img/dot.png" media-type="image/png"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>'),
    'OPS/nav.xhtml': strToU8('<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="text/a.xhtml">High water</a></li><li><a href="text/b.xhtml">Low water</a></li></ol></nav></body></html>'),
    'OPS/book.css': strToU8('p { margin: 0 }'),
    'OPS/img/dot.png': new Uint8Array(makePng(8, 8)),
    'OPS/text/a.xhtml': page('<h1>High water</h1><p>The sea came in.</p><img src="../img/dot.png" alt="dot"/><p><a href="b.xhtml#ebb">Go to the ebb</a></p><script>document.title = "ran"</script>'),
    'OPS/text/b.xhtml': page('<h1>Low water</h1><p id="ebb">The sea went out.</p>'),
  }));
}

test('epub-reader shows a book, follows its links and keeps scripts out', async ({ page, problems }) => {
  // The book frame is sandboxed without scripts. Chromium logs that when the test inspects the frame;
  // WebKit when the reader checks once per page whether its listeners can run there (they cannot).
  problems.allow.push(/Blocked script execution in '(about:(blank|srcdoc)|blob:[^']*)'/);
  await openPage(page, '/epub-reader');
  const requested: string[] = [];
  page.on('request', (request) => { if (/^https?:/.test(request.url())) requested.push(new URL(request.url()).pathname); });
  await page.getByLabel('EPUB file').setInputFiles({ name: 'tides.epub', mimeType: 'application/epub+zip', buffer: makeEpub() });
  await expect(status(page)).toHaveText('Tide Tables by Rhea Moss: 2 sections.');
  const book = page.frameLocator('iframe[title="Book page"]');
  await expect(book.getByRole('heading', { name: 'High water' })).toBeVisible();
  await expect(page.getByLabel('Chapter')).toHaveValue('0');
  await expect(page.getByText('Section 1 of 2')).toBeVisible();
  // The picture is served from the book itself.
  await expect(book.getByRole('img', { name: 'dot' })).toHaveAttribute('src', /^blob:/);
  expect(await book.locator('script').count()).toBe(0);
  await book.getByRole('link', { name: 'Go to the ebb' }).click();
  await expect(book.getByText('The sea went out.')).toBeVisible();
  await expect(page.getByText('Section 2 of 2')).toBeVisible();
  // Following the link fetched nothing: the frame did not leave for the server.
  expect(requested.filter((path) => /\.x?html$/.test(path))).toEqual([]);
  await page.getByRole('button', { name: 'Previous' }).click();
  await expect(book.getByRole('heading', { name: 'High water' })).toBeVisible();
  await page.getByLabel('Page colours').selectOption('dark');
  await expect(book.locator('html')).toHaveCSS('background-color', 'rgb(22, 22, 22)');
  await page.getByLabel('EPUB file').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('plain') });
  await expect(status(page)).toHaveText('notes.txt: This is not an EPUB: it is not a ZIP archive');
});

test('comic-reader pages through a CBZ in natural order, singly and as spreads', async ({ page }) => {
  await openPage(page, '/comic-reader');
  const png = () => new Uint8Array(makePng(30, 40));
  const cbz = Buffer.from(zipSync({ 'p10.png': png(), 'p2.png': png(), 'p1.png': png(), 'p3.png': png() }));
  await page.getByLabel('Comic file').setInputFiles({ name: 'issue.cbz', mimeType: 'application/zip', buffer: cbz });
  await expect(status(page)).toHaveText('issue.cbz: 4 pages.');
  const comic = page.getByRole('region', { name: 'Comic page' });
  await expect(comic.getByRole('img', { name: 'p1.png' })).toBeVisible();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(comic.getByRole('img', { name: 'p2.png' })).toBeVisible();
  await expect(page.getByText('Page 2 of 4')).toBeVisible();
  await page.getByLabel('Two pages side by side').check();
  await expect(page.getByText('Pages 2-3 of 4')).toBeVisible();
  await page.getByLabel('Right to left (manga)').check();
  await expect(comic.getByRole('img').first()).toHaveAttribute('alt', 'p3.png');
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText('Page 4 of 4')).toBeVisible();
  await expect(comic.getByRole('img', { name: 'p10.png' })).toBeVisible();
});

test('comic-reader opens a CBR (RAR) comic with libarchive', async ({ page }) => {
  await openPage(page, '/comic-reader');
  const png = () => new Uint8Array(makePng(30, 40));
  const wasm = page.waitForResponse((response) => /\.wasm$/.test(new URL(response.url()).pathname));
  const cbr = Buffer.from(rar5([{ path: 'b/p2.png', bytes: png() }, { path: 'b/p1.png', bytes: png() }, { path: 'b/notes.txt', bytes: strToU8('hi') }]));
  await page.getByLabel('Comic file').setInputFiles({ name: 'issue.cbr', mimeType: 'application/vnd.comicbook-rar', buffer: cbr });
  await expect(status(page)).toHaveText('issue.cbr: 2 pages.');
  expect((await wasm).ok()).toBe(true);
  await expect(page.getByRole('region', { name: 'Comic page' }).getByRole('img', { name: 'p1.png' })).toBeVisible();
  await page.getByLabel('Comic file').setInputFiles({ name: 'bad.cbr', mimeType: 'application/vnd.comicbook-rar', buffer: Buffer.from('Rar!\x1a\x07\x00broken') });
  await expect(status(page)).toHaveText(/^bad\.cbr\b.*(damaged|could not be read)/);
});

test('the RAR, 7-Zip and PGP examples pass in the browser, each library loaded on its own', async ({ page }) => {
  const scripts: string[] = [];
  page.on('response', (response) => { if (/\.(js|wasm)$/.test(new URL(response.url()).pathname)) scripts.push(new URL(response.url()).pathname); });
  await page.goto('/selftest/7z-extract,rar-to-zip,cbz-to-pdf,pgp-encrypt,pgp-verify,pgp-key-generator');
  // Wait for the final line: "… skipped…" is only progress, and the archive examples may not have run yet.
  await expect(page.getByRole('status')).toHaveText(/^\d+ passed, 0 failed, 0 skipped \(6 tools\)\.$/, { timeout: 60_000 });
  expect(scripts.some((path) => /openpgp/.test(path))).toBe(true);
  expect(scripts.some((path) => /libarchive.*\.wasm$/.test(path))).toBe(true);
});

test('manga-reader opens the comic reader reading right to left', async ({ page }) => {
  await openPage(page, '/manga-reader');
  await expect(page.getByLabel('Right to left (manga)')).toBeChecked();
});

test('model-viewer-3d reads an STL, measures it and draws it', async ({ page }) => {
  await openPage(page, '/model-viewer-3d');
  const v = [[0, 0, 0], [10, 0, 0], [0, 10, 0], [0, 0, 10]];
  const faces = [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]];
  const stl = `solid t\n${faces.map((f) => `facet normal 0 0 0\nouter loop\n${f.map((i) => `vertex ${v[i]!.join(' ')}`).join('\n')}\nendloop\nendfacet`).join('\n')}\nendsolid t\n`;
  await page.getByLabel('Model file').setInputFiles({ name: 'tetra.stl', mimeType: 'model/stl', buffer: Buffer.from(stl) });
  await expect(status(page)).toHaveText('tetra.stl (ASCII STL): 4 triangles.');
  await expect(cell(page, 'Size')).toHaveText('10 × 10 × 10 units (mm for most 3D-printing files)');
  await expect(cell(page, 'Volume')).toHaveText('166.67 cubic units');
  await expect(cell(page, 'Closed surface')).toHaveText('yes');
  // A good number of pixels differ from the background colour, so the model was drawn.
  const shot = await page.getByRole('img', { name: '3D model view' }).screenshot();
  const { width, height } = pngSize(shot);
  let drawn = 0;
  for (let y = 10; y < height; y += 40) for (let x = 10; x < width; x += 40) {
    const [r, g, b] = pngPixel(shot, x, y);
    if (Math.abs(r! - 32) + Math.abs(g! - 36) + Math.abs(b! - 42) > 30) drawn++;
  }
  expect(drawn).toBeGreaterThan(5);
  // The picture is named after the model, and the view turns from the keyboard too.
  const picture = await download(page, () => page.getByRole('button', { name: 'Save picture' }).click());
  expect(picture.name).toBe('tetra.png');
  const view = page.getByRole('img', { name: '3D model view' });
  await view.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('+');
  expect((await view.screenshot()).equals(shot)).toBe(false);
  await page.getByLabel('Wireframe').check();
  await page.getByLabel('Model file').setInputFiles({ name: 'broken.stl', mimeType: 'model/stl', buffer: Buffer.from('solid x\nfacet\nvertex 1 2\nendsolid') });
  await expect(status(page)).toHaveText('broken.stl: The ASCII STL is malformed (a facet does not have three numeric vertices)');
  // The last model and its figures go, so they are not taken for the broken file's.
  await expect(view).toBeHidden();
  await expect(page.getByRole('rowheader', { name: 'Volume' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save picture' })).toBeHidden();
});

test('step-viewer reads a STEP model with Open CASCADE, measures it and draws it', async ({ page }) => {
  test.setTimeout(60_000);
  await openPage(page, '/step-viewer');
  await page.getByLabel('Model file').setInputFiles({ name: 'box.step', mimeType: 'model/step', buffer: Buffer.from(stepBox(20, 10, 5, 'Block')) });
  await expect(status(page)).toHaveText('box.step (STEP): 12 triangles.', { timeout: 45_000 });
  // A STEP file states its unit, and the converter keeps millimetres.
  await expect(cell(page, 'Size')).toHaveText('20 × 10 × 5 mm');
  await expect(cell(page, 'Volume')).toHaveText('1000 mm³');
  await expect(cell(page, 'Surface area')).toHaveText('700 mm²');
  await expect(cell(page, 'Closed surface')).toHaveText('yes');
  await expect(page.getByText(/occt-import-js 0\.0\.23/)).toBeVisible();
  await page.getByLabel('Model file').setInputFiles({ name: 'notes.step', mimeType: 'model/step', buffer: Buffer.from('hello') });
  await expect(status(page)).toHaveText('notes.step: notes.step is not a STEP file (it should start with "ISO-10303-21;") or an IGES file');
});

const TRACK_GPX = `<?xml version="1.0"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="46.0" lon="7.0"><name>Start</name></wpt>
  <trk><name>Hill</name><trkseg>
    <trkpt lat="46.0" lon="7.0"><ele>1000</ele><time>2024-06-01T09:00:00Z</time></trkpt>
    <trkpt lat="46.01" lon="7.0"><ele>1100</ele><time>2024-06-01T09:20:00Z</time></trkpt>
    <trkpt lat="46.02" lon="7.01"><ele>1050</ele><time>2024-06-01T09:45:00Z</time></trkpt>
  </trkseg></trk>
</gpx>`;

test('gpx-viewer draws a track with its facts and profile, asking no other site, without the basemap', async ({ page, problems, baseURL }) => {
  // The basemap is not here: the viewer must say so and still draw the track.
  const basemap: (string | null)[] = [];
  const elsewhere: string[] = [];
  page.on('request', (request) => { if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== new URL(baseURL!).origin) elsewhere.push(request.url()); });
  await page.route('**/vendor/protomaps/**', (route) => { basemap.push(route.request().headers().range ?? null); return route.fulfill({ status: 404, body: 'Not found' }); });
  problems.allow.push(/status of 404/);
  await openPage(page, '/gpx-viewer');
  await page.getByLabel('Track file').setInputFiles({ name: 'hill.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(TRACK_GPX) });
  await expect(status(page)).toHaveText('hill.gpx (GPX): 1 line, 3 points, 1 waypoint.');
  await expect(cell(page, 'Distance')).toHaveText('2.47 km');
  await expect(cell(page, 'Climb')).toHaveText('100 m up, 50 m down');
  await expect(cell(page, 'Elevation')).toHaveText('1000 m to 1100 m');
  await expect(cell(page, 'Time')).toHaveText('45 min 00 s (1 Jun 2024, 09:00 to 09:45 UTC)');
  await expect(cell(page, 'Waypoints')).toHaveText('1: Start (46.00000, 7.00000)');
  await expect(cell(page, 'Bounds')).toHaveText('46.00000, 7.00000 to 46.02000, 7.01000');
  await expect(page.locator('.app .wa-chart svg')).toHaveCount(1);
  const map = page.getByTestId('gpx-map');
  await expect(map).toHaveAttribute('data-renderer', /^(webgl|svg)$/, { timeout: 20_000 });
  await expect(page.locator('.app .note')).toContainText('plain background');
  expect(basemap).toEqual(['bytes=0-6']);
  expect(elsewhere).toEqual([]);
  // Miles and feet on request.
  await page.getByLabel('Units').selectOption('imperial');
  await expect(cell(page, 'Distance')).toHaveText('1.53 mi');
  await expect(cell(page, 'Climb')).toHaveText('328 ft up, 164 ft down');
  await page.getByLabel('Track file').setInputFiles({ name: 'empty.geojson', mimeType: 'application/geo+json', buffer: Buffer.from('{"type":"FeatureCollection","features":[]}') });
  await expect(status(page)).toHaveText('empty.geojson: it has no points or lines to show');
});

// ----- planning and presenting -----

test('todo-list adds, ticks, filters and keeps tasks after a reload', async ({ page }) => {
  await openPage(page, '/todo-list');
  await expect(status(page)).toHaveText('Nothing to do yet. Type a task and press Enter.');
  await page.getByLabel('New task').fill('Buy milk');
  await page.getByLabel('New task').press('Enter');
  await page.getByLabel('New task').fill('Post the letter');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(status(page)).toHaveText('2 of 2 left to do.');
  await page.getByLabel('Done: Buy milk').check();
  await expect(status(page)).toHaveText('1 of 2 left to do.');
  await page.getByRole('button', { name: 'To do', exact: true }).click();
  await expect(page.getByLabel('Task', { exact: true })).toHaveValue('Post the letter');
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.getByRole('button', { name: 'Move up: Post the letter' }).click();
  const tasks = page.getByRole('textbox', { name: 'Task', exact: true });
  await expect(tasks.first()).toHaveValue('Post the letter');
  await expect(tasks.nth(1)).toHaveValue('Buy milk');
  await page.reload();
  await expect(page.locator('main .prerendered')).toHaveCount(0);
  await expect(status(page)).toHaveText('1 of 2 left to do.');
  await page.getByRole('button', { name: 'Clear done' }).click();
  await expect(status(page)).toHaveText('Cleared 1 done task.');
  await expect(tasks).toHaveCount(1);
  await expect(tasks).toHaveValue('Post the letter');
});

test('todo-list moves a task past the next one on screen when a filter hides those between', async ({ page }) => {
  await openPage(page, '/todo-list');
  for (const task of ['First', 'Second', 'Third']) {
    await page.getByLabel('New task').fill(task);
    await page.getByLabel('New task').press('Enter');
  }
  await page.getByLabel('Done: Second').check();
  await page.getByRole('button', { name: 'To do', exact: true }).click();
  await page.getByRole('button', { name: 'Move up: Third' }).click();
  const tasks = page.getByRole('textbox', { name: 'Task', exact: true });
  await expect(tasks).toHaveCount(2);
  await expect(tasks.first()).toHaveValue('Third');
  await expect(tasks.nth(1)).toHaveValue('First');
});

test('todo-list keeps keyboard focus in place when a task is ticked, edited or deleted', async ({ page, browserName }) => {
  await openPage(page, '/todo-list');
  for (const task of ['Buy milk', 'Post the letter', 'Water the plants']) {
    await page.getByLabel('New task').fill(task);
    await page.getByLabel('New task').press('Enter');
  }
  await page.getByLabel('Done: Buy milk').focus();
  await page.keyboard.press('Space');
  await expect(page.getByLabel('Done: Buy milk')).toBeChecked();
  await expect(page.getByLabel('Done: Buy milk')).toBeFocused();
  const tasks = page.getByRole('textbox', { name: 'Task', exact: true });
  const texts = () => tasks.evaluateAll((boxes) => boxes.map((box) => (box as HTMLInputElement).value));
  // An edit renames the row in place, so the key that moves on lands on the row's next control.
  const next = nextControlKey(browserName);
  await tasks.first().fill('Buy bread');
  await page.keyboard.press(next);
  await expect(page.getByRole('button', { name: 'Move up: Buy bread' })).toBeFocused();
  // Safari's plain Tab goes from text box to text box, and an edit keeps it there too.
  if (next !== 'Tab') {
    await tasks.first().fill('Buy rye bread');
    await page.keyboard.press('Tab');
    await expect(tasks.nth(1)).toBeFocused();
    await expect(page.getByRole('button', { name: 'Move up: Buy rye bread' })).toHaveCount(1);
    await tasks.first().fill('Buy bread');
    await page.keyboard.press(next);
    await expect(page.getByRole('button', { name: 'Move up: Buy bread' })).toBeFocused();
  }
  // Moving a task keeps focus on the button that moved it, in its new row.
  await page.keyboard.press(next);
  await expect(page.getByRole('button', { name: 'Move down: Buy bread' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Move down: Buy bread' })).toBeFocused();
  expect(await texts()).toEqual(['Post the letter', 'Buy bread', 'Water the plants']);
  // Deleting a task puts focus on the task that takes its place.
  await page.getByRole('button', { name: 'Delete: Buy bread' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Done: Water the plants')).toBeFocused();
  // Emptying a task deletes it once focus has moved on, and focus stays with the next task.
  await tasks.first().fill('');
  await page.keyboard.press(next);
  await expect.poll(texts).toEqual(['Water the plants']);
  await expect(page.getByLabel('Done: Water the plants')).toBeFocused();
});

test('kanban-board adds a card, moves it along and remembers the board', async ({ page }) => {
  await openPage(page, '/kanban-board');
  await page.getByLabel('New card in To do').fill('Write report');
  await page.getByLabel('New card in To do').press('Enter');
  const todo = page.getByRole('region', { name: 'To do' });
  await expect(todo.getByRole('textbox', { name: 'Card: Write report' })).toHaveValue('Write report');
  await page.getByRole('button', { name: 'Move "Write report" to Doing' }).click();
  await expect(status(page)).toHaveText('Moved "Write report" to Doing.');
  await expect(todo.locator('[data-card]')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('main .prerendered')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Doing' }).getByRole('textbox', { name: 'Card: Write report' })).toBeVisible();
  // Drag it on to Done by its handle (Firefox starts no drag from inside the text box).
  await page.locator('[data-card] .wa-kanban-grip').first().dragTo(page.getByRole('region', { name: 'Done' }));
  await expect(page.getByRole('region', { name: 'Done' }).locator('[data-card]')).toHaveCount(1);
});

test('kanban-board drops a card above the one under it in the same column and keeps focus', async ({ page }) => {
  await openPage(page, '/kanban-board');
  const add = page.getByLabel('New card in To do');
  for (const text of ['Write report', 'Call plumber', 'Buy milk']) { await add.fill(text); await add.press('Enter'); }
  const todo = page.getByRole('region', { name: 'To do' });
  await todo.locator('[data-card]').first().locator('.wa-kanban-grip').dragTo(todo.locator('[data-card]').nth(2));
  await expect(todo.locator('[data-card] textarea').nth(0)).toHaveValue('Call plumber');
  await expect(todo.locator('[data-card] textarea').nth(1)).toHaveValue('Write report');
  await expect(todo.locator('[data-card] textarea').nth(2)).toHaveValue('Buy milk');
  // Deleting a card moves focus to the card that took its place.
  await page.getByRole('button', { name: 'Delete "Write report"' }).click();
  await expect(todo.getByRole('textbox', { name: 'Card: Buy milk' })).toBeFocused();
  // Two columns with one name: each keeps its own add box and labels.
  await page.getByLabel('Column 2 name').fill('Done');
  await page.getByLabel('Column 2 name').press('Enter');
  await expect(page.getByLabel('Column 2 name')).toBeFocused();
  const second = page.getByLabel('New card in Done (column 2)');
  await second.fill('Ship it');
  await second.press('Enter');
  await expect(second).toBeFocused();
  await expect(page.getByRole('region', { name: 'Done (column 2)' }).locator('[data-card]')).toHaveCount(1);
});

test('habit-tracker ticks today, counts the streak and keeps it after a reload', async ({ page }) => {
  await openPage(page, '/habit-tracker');
  await expect(status(page)).toHaveText('Add a habit to start, such as "Walk 20 minutes".');
  await page.getByLabel('New habit').fill('Walk');
  await page.getByLabel('New habit').press('Enter');
  const today = await page.evaluate(() => new Date().toDateString());
  const yesterday = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 1); return d.toDateString(); });
  await page.getByRole('button', { name: `Walk, ${yesterday}` }).click();
  await page.getByRole('button', { name: `Walk, ${today}` }).click();
  await expect(page.getByRole('button', { name: `Walk, ${today}` })).toHaveAttribute('aria-pressed', 'true');
  await expect(status(page)).toHaveText('1 of 1 done today.');
  await expect(page.getByRole('cell', { name: '2 days' })).toBeVisible();
  await page.reload();
  await expect(page.locator('main .prerendered')).toHaveCount(0);
  await expect(page.getByRole('button', { name: `Walk, ${today}` })).toHaveAttribute('aria-pressed', 'true');
});

test('mind-map draws the outline and saves it as SVG', async ({ page }) => {
  await openPage(page, '/mind-map');
  await expect(status(page)).toHaveText('12 ideas around "Trip to Lisbon".');
  await page.getByRole('textbox', { name: /^Outline/ }).fill('Garden\n  Veg\n    Beans\n    Peas\n  Flowers\n- Pond');
  await expect(status(page)).toHaveText('5 ideas around "Garden".');
  const map = page.getByRole('img', { name: 'Mind map of Garden with 5 ideas' });
  await expect(map.locator('text')).toHaveText(['Garden', 'Veg', 'Beans', 'Peas', 'Flowers', 'Pond']);
  const { name, bytes } = await download(page, () => page.getByRole('button', { name: 'Save SVG' }).click());
  expect(name).toBe('mind-map.svg');
  expect(bytes.toString()).toContain('>Beans</text>');
});

test('mind-map indents with Tab but lets Escape then Tab leave the outline', async ({ page }) => {
  await openPage(page, '/mind-map');
  const outline = page.getByRole('textbox', { name: /^Outline/ });
  await outline.fill('Garden\nVeg');
  await outline.press('Tab');
  await expect(outline).toHaveValue('Garden\n  Veg');
  await expect(outline).toBeFocused();
  await outline.press('Escape');
  await outline.press('Tab');
  await expect(outline).not.toBeFocused();
  await expect(outline).toHaveValue('Garden\n  Veg');
});

test('diagram-editor loads mermaid only when opened, draws every template safely and saves SVG and PNG', async ({ page }) => {
  const scripts: string[] = [];
  page.on('request', (request) => { if (request.resourceType() === 'script') scripts.push(new URL(request.url()).pathname); });
  const mermaid = () => scripts.filter((path) => /\/assets\/mermaid\.core-[\w-]+\.js$/.test(path));
  await openPage(page, '/mind-map');
  expect(mermaid()).toEqual([]);
  await openPage(page, '/diagram-editor');
  await expect(status(page)).toHaveText('Drawn as a flowchart.', { timeout: 20_000 });
  expect(mermaid()).toHaveLength(1);
  // Flowcharts are laid out with dagre; the much larger ELK layout is not fetched.
  expect(scripts.filter((path) => /\/assets\/elk-[\w-]+\.js$/.test(path))).toEqual([]);
  const preview = page.locator('.wa-diagram');
  await expect(preview.locator('svg text').filter({ hasText: 'In stock?' })).toHaveCount(1);

  // Every starter template draws, with labels as plain SVG text (no HTML inside the drawing).
  const kinds: Record<string, string> = { flowchart: 'flowchart', sequence: 'sequence diagram', class: 'class diagram', state: 'state diagram', er: 'ER diagram', gantt: 'Gantt chart', 'org-chart': 'flowchart', mindmap: 'mind map', pie: 'pie chart', timeline: 'timeline' };
  for (const [id, kind] of Object.entries(kinds)) {
    await page.getByLabel('Template').selectOption(id);
    await expect(status(page), id).toHaveText(`Drawn as ${/^ER\b/.test(kind) ? 'an' : 'a'} ${kind}.`, { timeout: 10_000 });
    await expect(preview.locator('foreignObject')).toHaveCount(0);
    // Line breaks in an org-chart box become separate lines of SVG text.
    if (id === 'org-chart') await expect(preview.locator('svg text tspan.row').filter({ hasText: /^Head teacher$/ })).toHaveCount(1);
  }

  // HTML in a label and click actions do nothing; a mistake leaves the last drawing in place.
  const area = page.getByLabel('Mermaid text');
  await area.fill('flowchart LR\n  a["<img src=x onerror=window.hit=1>"] --> b[Next]\n  click a call alert("x")\n  click b href "javascript:window.hit=2"');
  await expect(status(page)).toHaveText('Drawn as a flowchart.');
  await expect(preview.locator('img, script, [onclick]')).toHaveCount(0);
  await expect(preview.locator('[href^="javascript"]')).toHaveCount(0);
  await preview.locator('svg g.node').first().click();
  expect(await page.evaluate(() => (window as unknown as { hit?: number }).hit)).toBeUndefined();
  await area.fill('flowchart TD\n  Kettle --> Tea\n  Tea --> ');
  await expect(status(page)).toHaveText(/^Not drawn yet: /);
  await expect(preview.locator('svg')).toHaveCount(1);
  await area.fill('flowchart TD\n  Kettle --> Tea');
  await expect(status(page)).toHaveText('Drawn as a flowchart.');

  const svg = await download(page, () => page.getByRole('button', { name: 'Save SVG' }).click());
  expect(svg.name).toBe('flowchart.svg');
  const saved = svg.bytes.toString();
  expect(saved).toMatch(/^<\?xml[^>]*>\n<svg [^>]*\bwidth="\d+"/);
  expect(saved).toMatch(/^<\?xml[^>]*>\n<svg [^>]*\bheight="\d+"/);
  expect(saved).toContain('>Kettle</tspan>');
  const png = await download(page, () => page.getByRole('button', { name: 'Save PNG' }).click());
  expect(png.name).toBe('flowchart.png');
  expect(pngSize(png.bytes).width).toBeGreaterThan(50);

  // The diagram is kept; alias pages open on their own template.
  await page.reload();
  await expect(page.getByLabel('Mermaid text')).toHaveValue('flowchart TD\n  Kettle --> Tea');
  await openPage(page, '/gantt-chart-maker');
  await expect(page.getByLabel('Mermaid text')).toHaveValue(/^gantt\n  title Garden shed build/);
  await expect(status(page)).toHaveText('Drawn as a Gantt chart.', { timeout: 20_000 });
  await openPage(page, '/org-chart-maker');
  await expect(page.getByLabel('Mermaid text')).toHaveValue(/^flowchart TD\n  head\[Priya Shah<br\/>Head teacher\]/);
});

test('teleprompter counts the script and scrolls it once started', async ({ page }) => {
  await openPage(page, '/teleprompter');
  await page.getByLabel('Script', { exact: true }).fill('one two three four five six seven eight nine ten '.repeat(13));
  await page.getByLabel('Words a minute').fill('130');
  await expect(status(page)).toHaveText('130 words: about 1 min 0 s at 130 words a minute.');
  await page.getByLabel('Count down 3 seconds first').uncheck();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(status(page)).toHaveText('Scrolling at 130 words a minute.');
  const text = page.locator('.wa-prompter-text');
  await expect.poll(() => text.evaluate((el: HTMLElement) => el.style.transform)).toMatch(/translateY\(-[1-9]/);
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('button', { name: 'Back to the top' }).click();
  await expect(text).toHaveAttribute('style', /translateY\(0px\)/);
  // After a mouse click on Start, the arrow keys still change the speed.
  await page.getByRole('button', { name: 'Start' }).click();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByLabel('Words a minute')).toHaveValue('140');
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
});

test('teleprompter scrolls until the last line reaches the reading band', async ({ page }) => {
  await openPage(page, '/teleprompter');
  await page.getByLabel('Script', { exact: true }).fill('First line.\nSecond line.\nThe very last line.');
  await page.getByLabel('Words a minute').fill('400');
  await page.getByLabel('Count down 3 seconds first').uncheck();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(status(page)).toHaveText('End of script.', { timeout: 10_000 });
  // The last line ends at the bottom of the yellow band (give or take its line spacing), not rows below it.
  const gap = await page.evaluate(() => {
    const text = document.querySelector('.wa-prompter-text')!;
    const band = document.querySelector('.wa-prompter-line')!.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(text);
    return Math.abs(range.getBoundingClientRect().bottom - band.bottom);
  });
  expect(gap).toBeLessThan(30);
});

test('markdown-slides previews each slide, strips scripts and saves a deck', async ({ page }) => {
  await openPage(page, '/markdown-slides');
  const preview = page.getByRole('region', { name: 'Slide preview' });
  await expect(preview.getByRole('heading', { level: 1 })).toHaveText('Quarterly update');
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(preview.getByRole('heading', { level: 2 })).toHaveText('What we shipped');
  // Text is sized from the slide, so the whole slide fits in the preview.
  const fit = await preview.evaluate((el) => ({ box: el.clientHeight, content: el.firstElementChild!.scrollHeight, font: parseFloat(getComputedStyle(el.firstElementChild!).fontSize) }));
  expect(fit.content).toBeLessThanOrEqual(fit.box + 1);
  expect(Math.abs(fit.font - fit.box * 0.046)).toBeLessThan(1);
  await page.getByLabel('Slides in Markdown').fill('# Hello\n\n<img src="x" onerror="window.hit=1">\n\n---\n\n## Two\n\n```\n---\n```\n\n---\n\n## Three');
  // Clicked before the edit is drawn: the slide chosen is from the deck as typed, and stays chosen once it is drawn.
  await page.getByRole('button', { name: '← Previous' }).click();
  await expect(page.getByText('Slide 1 of 3')).toBeVisible();
  await expect(preview.getByRole('heading', { level: 1 })).toHaveText('Hello');
  await page.waitForTimeout(300);
  await expect(page.getByText('Slide 1 of 3')).toBeVisible();
  // Raw HTML is shown as text, never run.
  await expect(preview.locator('img')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { hit?: number }).hit)).toBeUndefined();
  const { name, bytes } = await download(page, () => page.getByRole('button', { name: 'Save as HTML' }).click());
  expect(name).toBe('slides.html');
  const html = bytes.toString();
  expect(html.match(/<section>/g)).toHaveLength(3);
  expect(html).toContain('<title>Hello</title>');
  expect(html).toContain('&lt;img src="x"');
  expect(html).not.toContain('<img');
});

// ----- device checks and calm -----

test('reaction-time-test times a press after the panel turns green', async ({ page }) => {
  await openPage(page, '/reaction-time-test');
  const pad = page.locator('.wa-react');
  await pad.click();
  await expect(pad).toHaveAttribute('data-state', 'wait');
  await pad.click();
  await expect(status(page)).toHaveText('That was before the green. This try does not count.');
  await pad.click();
  // A new wait clears the old message.
  await expect(status(page)).toHaveText('Try 1 of 5: wait for green…');
  await expect(pad).toHaveAttribute('data-state', 'go', { timeout: 6000 });
  await pad.click();
  await expect(page.getByRole('list', { name: 'Times' }).getByRole('listitem')).toHaveCount(1);
  await expect(status(page)).toHaveText(/^Try 1 of 5: \d+ ms\.$/);
  // Space works without the panel focused.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Space');
  await expect(pad).toHaveAttribute('data-state', 'wait');
  await expect(status(page)).toHaveText('Try 2 of 5: wait for green…');
});

test('dead-pixel-test fills the panel with each colour', async ({ page }) => {
  await openPage(page, '/dead-pixel-test');
  await expect(page.getByRole('img', { name: 'Black screen' })).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await page.getByRole('button', { name: 'Red' }).click();
  await expect(page.getByRole('img', { name: 'Red screen' })).toHaveCSS('background-color', 'rgb(255, 0, 0)');
  await page.getByRole('img', { name: 'Red screen' }).click();
  await expect(page.getByText('Green (4 of 9)')).toBeVisible();
});

test('refresh-rate-test measures frames a second', async ({ page }) => {
  await openPage(page, '/refresh-rate-test');
  await expect(page.getByText(/^Frames arrive every [\d.]+ ms/)).toBeVisible();
  await expect(page.locator('.wa-big')).toHaveText(/^\d+ Hz$/);
  // Only the settled reading is announced, without the changing jitter figure.
  await expect(status(page)).toHaveText(/^About \d+ frames a second(: a \d+ Hz screen)?\.$/, { timeout: 10_000 });
  await expect(page.locator('.wa-big')).not.toHaveAttribute('aria-live');
});

test('mouse-test counts buttons and flags presses that come too fast', async ({ page }) => {
  await openPage(page, '/mouse-test');
  const pad = page.getByRole('application', { name: 'Test area: click, right-click and scroll here' });
  await pad.click({ button: 'right' });
  await expect(status(page)).toHaveText('Right button works.');
  await expect(page.locator('[data-button="Right"] span')).toHaveText('1 click');
  // Two presses with no gap look like a bouncing switch.
  await pad.dblclick({ delay: 0 });
  await expect(page.locator('[data-button="Left"] span')).toHaveText('2 clicks · 1 too fast');
  await pad.hover();
  await page.mouse.wheel(0, 200);
  await expect(page.locator('.wa-mouse-list li').last()).toContainText('down 1');
});

test('mouse-test counts a button pressed while another is held', async ({ page }) => {
  await openPage(page, '/mouse-test');
  const pad = page.getByRole('application', { name: 'Test area: click, right-click and scroll here' });
  await pad.hover();
  await page.mouse.down({ button: 'left' });
  await page.mouse.down({ button: 'right' });
  await expect(page.locator('[data-button="Right"] span')).toHaveText('1 click');
  await expect(page.locator('[data-button="Right"]')).toHaveClass(/\bdown\b/);
  await page.mouse.up({ button: 'right' });
  await expect(page.locator('[data-button="Right"]')).not.toHaveClass(/\bdown\b/);
  await expect(page.locator('[data-button="Left"]')).toHaveClass(/\bdown\b/);
  await page.mouse.up({ button: 'left' });
  await expect(page.locator('[data-button="Left"] span')).toHaveText('1 click');
  await expect(page.locator('[data-button="Left"]')).not.toHaveClass(/\bdown\b/);
});

test('gamepad-tester waits for a controller', async ({ page }) => {
  await openPage(page, '/gamepad-tester');
  await expect(status(page)).toHaveText('Connect a controller and press any button on it.');
  await page.getByRole('button', { name: 'Test rumble' }).click();
  await expect(status(page)).toHaveText('No controller that can rumble was found here.');
});

test('breathing-exercise paces each step and stops', async ({ page }) => {
  await openPage(page, '/breathing-exercise');
  await page.getByLabel('Pace').selectOption('478');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.locator('.wa-phase')).toHaveText('Breathe in');
  await expect(page.locator('.wa-breath-circle')).toHaveAttribute('data-size', 'big');
  await expect(page.locator('.wa-phase')).toHaveText('Hold', { timeout: 6000 });
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(status(page)).toHaveText('Stopped.');
});

test('photo-editor says so, and does not wait for ever, when its Worker stops', async ({ page, problems }) => {
  problems.allow.push(/photo-worker|Worker|stopped on purpose/i);
  // The Worker's code arrives and fails as it starts: it will answer nothing.
  await page.route(/photo-worker-[^/]*\.js$/, (route) => route.fulfill({ contentType: 'text/javascript', body: 'throw new Error("stopped on purpose");' }));
  await openPage(page, '/photo-editor');
  await page.getByLabel('Image', { exact: true }).setInputFiles({ name: 'halves.png', mimeType: 'image/png', buffer: makePng(40, 30) });
  await expect(status(page)).toHaveText('The photo editor stopped before it finished. Reload the page to go on editing.');
});
