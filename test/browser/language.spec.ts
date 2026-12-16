// Language tools and the code and data runtimes: Harper, nspell, WordNet and Bergamot on their
// tool pages, and the Python (Pyodide), SQL-on-CSV and Parquet (DuckDB) apps. Each engine is
// fetched from this site only when it is used, and nothing is asked of any other site.
import { existsSync, readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { writeParquet } from '../../src/engines/data/parquet.ts';
import { MODELS_VERSION } from '../../src/engines/language/translate-models.ts';
import { PARQUET_FILE } from '../../web/src/apps/duckdb-parquet.ts';
import { download, expect, openPage, test } from './helpers.ts';

const HAVE_MODELS = existsSync(new URL(`../../vendor-build/translate-models/${MODELS_VERSION}/vocab.esen.spm.gz`, import.meta.url));

const DUCKDB_VERSION = (JSON.parse(readFileSync(new URL('../../node_modules/@duckdb/duckdb-wasm/package.json', import.meta.url), 'utf8')) as { version: string }).version;
const HAVE_PARQUET = existsSync(new URL(`../../vendor-build/duckdb/${DUCKDB_VERSION}/${PARQUET_FILE}`, import.meta.url));
const NO_PARQUET = `vendor-build/duckdb/${DUCKDB_VERSION}/${PARQUET_FILE} is missing: run node scripts/fetch-duckdb-parquet.ts`;

/** Requests to any other site, and the paths fetched from this one. */
function watch(page: Page, baseURL: string) {
  const elsewhere: string[] = [];
  const paths: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (!url.protocol.startsWith('http')) return;
    if (url.origin !== new URL(baseURL).origin) elsewhere.push(request.url());
    else paths.push(url.pathname);
  });
  return { elsewhere, paths };
}

/** Every text the tool page's status line shows from now on. */
async function recordStatuses(page: Page) {
  await page.evaluate(() => {
    const seen: string[] = ((window as unknown as { statuses: string[] }).statuses = []);
    const status = document.querySelector('.status')!;
    new MutationObserver(() => seen.push(status.textContent ?? '')).observe(status, { childList: true, characterData: true, subtree: true });
  });
  return () => page.evaluate(() => (window as unknown as { statuses: string[] }).statuses);
}

test('grammar-checker loads Harper on first run, marks each problem and fixes it in place', async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const net = watch(page, baseURL!);
  await openPage(page, '/grammar-checker');
  expect(net.paths.filter((p) => p.endsWith('.wasm')), 'Harper is not fetched before it runs').toEqual([]);
  const statuses = await recordStatuses(page);
  const input = page.getByLabel('input (required)');
  await input.fill('This is an test. I has a apple.');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Done', { timeout: 90_000 });
  await expect(page.getByLabel('Output')).toContainText('3 problems found.\n1. Line 1, column 9, "an" (Miscellaneous): Incorrect indefinite article. Suggestion: "a".');
  await expect(page.getByLabel('Output')).toContainText('With the first suggestion for each:\nThis is a test. I have an apple.');
  expect((await statuses()).some((text) => /Downloading Harper \(once\): [\d.]+( of [\d.]+)? MB/.test(text))).toBe(true);

  const marks = page.locator('.proofread-mark');
  await expect(marks).toHaveText(['an', 'has', 'a']);
  await marks.nth(1).click();
  await page.getByRole('button', { name: 'have', exact: true }).click();
  await expect(input).toHaveValue('This is an test. I have a apple.');
  await expect(marks).toHaveText(['an', 'a'], { timeout: 30_000 });
  await page.getByRole('button', { name: 'Fix all' }).click();
  await expect(input).toHaveValue('This is a test. I have an apple.');
  await expect(page.getByLabel('Output')).toHaveText('No problems found.', { timeout: 30_000 });
  expect(net.paths.filter((p) => p.endsWith('.wasm'))).toHaveLength(1);
  expect(net.elsewhere).toEqual([]);
});

test('spell-checker checks as you type, in the chosen dictionary, with fixes in the text', async ({ page, baseURL }) => {
  const net = watch(page, baseURL!);
  await openPage(page, '/spell-checker');
  const input = page.getByLabel('input (required)');
  await input.fill('I recieve the colour.');
  await expect(page.getByLabel('Output')).toHaveText('1 misspelt word in 1 place, of 4 words checked (English (UK)):\nrecieve (line 1, column 3): receive, relieve', { timeout: 30_000 });
  await page.getByLabel('language').selectOption('en-US');
  await expect(page.getByLabel('Output')).toContainText('colour (line 1, column 15): color', { timeout: 30_000 });
  await page.locator('.proofread-mark', { hasText: 'recieve' }).click();
  await page.getByRole('button', { name: 'receive', exact: true }).click();
  await expect(input).toHaveValue('I receive the colour.');
  await expect(page.locator('.proofread-mark')).toHaveText(['colour']);
  await page.getByLabel('language').selectOption('fr');
  await input.fill('Le chat est sur la tabel.');
  await expect(page.getByLabel('Output')).toContainText('tabel (line 1, column 20): label, table', { timeout: 30_000 });
  // Three dictionaries, fetched only when chosen (the US and UK .aff files are the same file).
  expect(net.paths.filter((p) => p.endsWith('.dic'))).toHaveLength(3);
  expect(net.elsewhere).toEqual([]);
});

test('thesaurus shows meanings, synonyms and opposites from WordNet as you type', async ({ page, baseURL }) => {
  const net = watch(page, baseURL!);
  await openPage(page, '/thesaurus');
  await page.getByLabel('word (required)').fill('happy');
  await expect(page.getByLabel('Output')).toContainText('happy: 4 meanings\nSynonyms: blessed, blissful', { timeout: 30_000 });
  await expect(page.getByLabel('Output')).toContainText('Opposite: unhappy');
  expect(net.paths.filter((p) => /wordnet[^/]*\.txt$/.test(p))).toHaveLength(1);
  expect(net.elsewhere).toEqual([]);
});

test('translator-offline downloads a pair\'s model with progress and translates in the browser', async ({ page, baseURL }) => {
  test.skip(!HAVE_MODELS, `vendor-build/translate-models/${MODELS_VERSION}/ is missing: run node scripts/fetch-translation-models.ts`);
  test.setTimeout(150_000);
  const net = watch(page, baseURL!);
  await openPage(page, '/translator-offline');
  expect(net.paths.filter((p) => p.startsWith('/vendor/') || p.startsWith('/bergamot/'))).toEqual([]);
  const statuses = await recordStatuses(page);
  await page.getByLabel('input (required)').fill('Where is the train station? It is next to the old bridge.');
  await page.getByLabel('To', { exact: true }).selectOption('de');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Done', { timeout: 120_000 });
  await expect(page.getByLabel('Output')).toHaveText('Wo ist der Bahnhof? Es ist neben der alten Brücke.');
  expect((await statuses()).some((text) => /Downloading the English to German model \(once\): model [\d.]+ of [\d.]+ MB/.test(text))).toBe(true);
  expect(net.paths.filter((p) => p.startsWith('/vendor/')).sort()).toEqual([
    `/vendor/translate-models/${MODELS_VERSION}/lex.50.50.ende.s2t.bin.gz`,
    `/vendor/translate-models/${MODELS_VERSION}/model.ende.intgemm.alphas.bin.gz`,
    `/vendor/translate-models/${MODELS_VERSION}/vocab.deen.spm.gz`,
  ]);
  expect(net.elsewhere).toEqual([]);
});

test('python-playground runs Python in a worker, and Stop ends an endless loop', async ({ page, baseURL, browserName, problems }) => {
  test.setTimeout(150_000);
  // Stop ends the worker: with no shared memory there is nothing else to interrupt a Python loop with. Firefox now
  // and then reports the unwinding of a worker cut off inside Python as an uncaught exception from the Pyodide file,
  // in the console only (one stop in eight when measured). The page cannot see it, since nothing reaches an ended
  // worker's onerror, and what the page says and does after Stop is checked below.
  if (browserName === 'firefox') problems.allow.push(/^console error: \[JavaScript Error: "uncaught exception: undefined" \{file: "[^"]*\/pyodide\/[^"/]+\/pyodide\.asm\.mjs" line: \d+\}\]$/);
  const net = watch(page, baseURL!);
  await openPage(page, '/python-playground');
  const status = page.locator('.app .wa-status');
  const output = page.getByRole('log', { name: 'Output' });
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(status).toHaveText(/^Finished in \d+ ms\.$/, { timeout: 120_000 });
  await expect(output.locator('li')).toHaveText(["[('the', 3), ('quick', 1), ('brown', 1)]", 'mean length: 3.727272727272727', '→ [0, 1, 1, 2, 3, 5, 8, 13, 21, 34]']);

  await page.getByLabel('Python code').fill('import time\nprint("start")\nwhile True:\n    time.sleep(0)');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeEnabled();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(status).toHaveText('Stopped. The next run starts a fresh Python.');

  await page.getByLabel('Python code').fill('import sys\nprint(sum(range(10)))\nprint("oops", file=sys.stderr)\n1 / 0');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(status).toHaveText('Stopped with an error.', { timeout: 60_000 });
  await expect(output.locator('li').first()).toHaveText('45');
  await expect(output).toContainText('ZeroDivisionError: division by zero');
  // The traceback starts at the person's own code, not Pyodide's frames.
  await expect(output).toContainText('Line 4 of your code');
  await expect(output).not.toContainText('_pyodide');

  // A package that cannot be installed here says so, without Pyodide's micropip hint.
  await page.getByLabel('Python code').fill('import numpy');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(status).toHaveText('Stopped with an error.', { timeout: 60_000 });
  await expect(output).toContainText('Only the Python standard library is available here');
  await expect(output).not.toContainText('micropip');

  // Long output keeps the last 2000 lines and says how many went before.
  await page.getByLabel('Python code').fill('for i in range(3000):\n    print(i)');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(status).toHaveText(/^Finished in \d+ ms\.$/, { timeout: 60_000 });
  await expect(output.locator('li').first()).toHaveText('… 1,000 earlier lines not shown');
  await expect(output.locator('li').nth(1)).toHaveText('1000');
  expect(net.paths.filter((p) => p.endsWith('pyodide.asm.wasm')).length).toBeGreaterThanOrEqual(1);
  expect(net.elsewhere).toEqual([]);
});

test('csv-sql-query runs SQL over CSV files with DuckDB, joins two, downloads the result and reaches no other site', async ({ page, baseURL }) => {
  test.skip(!HAVE_PARQUET, NO_PARQUET);
  test.setTimeout(150_000);
  const net = watch(page, baseURL!);
  await openPage(page, '/csv-sql-query');
  expect(net.paths.filter((p) => p.includes('duckdb'))).toEqual([]);
  const status = page.locator('.app .wa-status');
  await page.getByRole('button', { name: 'Run query' }).click();
  await expect(status).toHaveText(/^5 rows in \d+ ms\.$/, { timeout: 120_000 });
  await expect(page.locator('.app .wa-table tbody tr').first()).toHaveText('1GBLondon8866180');

  await page.getByLabel(/Add CSV or TSV files/).setInputFiles([
    { name: 'orders.csv', mimeType: 'text/csv', buffer: Buffer.from('id,city,amount\n1,London,20.5\n2,Paris,10\n3,London,4.5\n') },
  ]);
  await expect(status).toHaveText('Loaded orders.csv as table orders: 3 rows.');
  await expect(page.locator('.app .wa-sql-tables li')).toHaveText(['cities (cities.csv): city VARCHAR, country VARCHAR, population BIGINT, area_km2 BIGINT', 'orders (orders.csv): id BIGINT, city VARCHAR, amount DOUBLE']);
  await page.getByLabel('SQL (DuckDB dialect)').fill('SELECT c.country, sum(o.amount) AS total FROM orders o JOIN cities c USING (city) GROUP BY ALL ORDER BY total DESC');
  await page.getByRole('button', { name: 'Run query' }).click();
  await expect(status).toHaveText(/^2 rows in \d+ ms\.$/);
  const file = await download(page, () => page.getByRole('button', { name: 'Download result as CSV' }).click());
  expect(file.name).toBe('query-result.csv');
  expect(file.bytes.toString()).toBe('country,total\nGB,25.0\nFR,10.0\n');

  // A query cannot fetch anything from the network or read other files.
  await page.getByLabel('SQL (DuckDB dialect)').fill("SELECT * FROM read_csv('https://example.com/data.csv')");
  await page.getByRole('button', { name: 'Run query' }).click();
  await expect(status).toHaveAttribute('data-state', 'error');
  expect([...new Set(net.paths.filter((p) => p.includes('duckdb-eh.wasm')))]).toEqual([expect.stringMatching(/^\/vendor\/duckdb\/[\d.]+\/duckdb-eh\.wasm\.gz$/)]);
  // The Parquet reader is the site's own copy (fetched for progress, then loaded from the cache).
  expect([...new Set(net.paths.filter((p) => p.includes('duckdb_extension')))]).toEqual([expect.stringMatching(/^\/vendor\/duckdb\/[\d.]+\/parquet\.duckdb_extension\.wasm$/)]);
  expect(net.elsewhere).toEqual([]);
});

test('parquet-viewer shows a Parquet file\'s columns and rows a page at a time and saves it as CSV', async ({ page, baseURL }) => {
  test.skip(!HAVE_PARQUET, NO_PARQUET);
  test.setTimeout(150_000);
  const net = watch(page, baseURL!);
  const rows = Array.from({ length: 120 }, (_, i) => [String(i + 1), `item ${i + 1}`, (i * 1.5).toFixed(1), i % 2 ? 'true' : 'false']);
  const { bytes } = writeParquet(['id', 'name', 'price', 'in_stock'], rows, { emptyAsNull: true, types: 'auto' });
  // The files the page hands DuckDB's worker, and the ones it lets go.
  await page.addInitScript(() => {
    const files = { registered: [] as string[], dropped: [] as string[] };
    (window as typeof window & { __duckFiles?: typeof files }).__duckFiles = files;
    const post = Worker.prototype.postMessage as (this: Worker, ...args: unknown[]) => void;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      const message = args[0] as { type?: string; data?: unknown } | undefined;
      if (message?.type === 'REGISTER_FILE_BUFFER') files.registered.push((message.data as [string])[0]);
      if (message?.type === 'DROP_FILE') files.dropped.push(message.data as string);
      post.apply(this, args);
    } as typeof Worker.prototype.postMessage;
  });
  await openPage(page, '/parquet-viewer');
  await page.getByLabel('Open a Parquet file').setInputFiles({ name: 'stock.parquet', mimeType: 'application/vnd.apache.parquet', buffer: Buffer.from(bytes) });
  const status = page.locator('.app .wa-status');
  await expect(status).toHaveText('Rows 1 to 100 of 120.', { timeout: 120_000 });
  await expect(page.locator('.app p', { hasText: 'stock.parquet' })).toContainText('120 rows · 4 columns');
  await expect(page.locator('.app .wa-table thead th')).toHaveText(['#', 'id', 'name', 'price', 'in_stock']);
  await expect(page.locator('.app .wa-table tbody tr').first()).toHaveText('11item 10false');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(status).toHaveText('Rows 101 to 120 of 120.');
  // The # column counts on from the page, matching the status line.
  await expect(page.locator('.app .wa-table tbody tr').first()).toHaveText('101101item 101150false');
  await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
  const file = await download(page, () => page.getByRole('button', { name: 'Download as CSV' }).click());
  expect(file.name).toBe('stock.csv');
  const lines = file.bytes.toString().trim().split('\n');
  expect(lines).toHaveLength(121);
  expect(lines.slice(0, 3)).toEqual(['id,name,price,in_stock', '1,item 1,0.0,false', '2,item 2,1.5,true']);

  await page.getByLabel('Open a Parquet file').setInputFiles({ name: 'not.parquet', mimeType: 'application/octet-stream', buffer: Buffer.from('hello') });
  await expect(status).toHaveText('not.parquet is not a Parquet file (it has no Parquet footer). If it is a CSV, open it in Query CSV with SQL.');
  // Each file given to DuckDB is let go again: the one replaced by the next, and the one that would not open.
  const files = await page.evaluate(() => (window as typeof window & { __duckFiles?: { registered: string[]; dropped: string[] } }).__duckFiles!);
  expect(files.registered).toHaveLength(2);
  await expect.poll(() => page.evaluate(() => (window as typeof window & { __duckFiles?: { dropped: string[] } }).__duckFiles!.dropped.filter((name) => name.endsWith('.parquet')))).toEqual(files.registered);
  expect(net.elsewhere).toEqual([]);
});
