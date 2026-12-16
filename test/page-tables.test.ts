// The tables a page shows of a tool's answers (Engine.tables: a currency pair at common amounts, a pair of time
// zones through a day, the symbols of a group, the strings of a tuning, a cup of each ingredient, the bit rates a
// file size leaves) are held here to the tool. Each table is made as the build makes it, from the data of the
// tool's own runs, and every row is then looked for in what the tool prints for that run, which is written by
// other code than the table reads. The one table with no run behind it (the bit rates) is held to arithmetic done
// by hand and to the tool's worked example.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aliases, type Alias } from '../src/aliases.ts';
import { COMMON_AMOUNTS } from '../src/engines/money/currency.ts';
import { TABLE_DAYS } from '../src/engines/convert/timezone.ts';
import { attachedFileMb, EMAIL_LIMITS, ratesFor, TABLE_LENGTHS } from '../src/engines/media/video.ts';
import { TUNINGS } from '../src/engines/media/notes.ts';
import { examples } from '../src/examples/index.ts';
import { fixtures } from '../src/examples/fixtures.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { runTool, tableRun, type Args, type PageTable, type Tool } from '../src/registry.ts';
import { tools } from '../src/tools.ts';
import { carriedTables, tablesHtml } from '../web/src/views.ts';

const tool = (id: string): Tool => tools.find((each) => each.id === id)!;

/** A page's tables with the runs behind them: each run's arguments and the text the tool printed for it. */
async function tablesOf(of: Tool, fixed: Args, example?: Args): Promise<{ table: PageTable; runs: { args: Args; text: string }[] }[]> {
  const made = [];
  for (const plan of (await of.engine.tables?.({ ...fixed, ...of.preset }, example)) ?? []) {
    const runs = [];
    const data = [];
    for (const args of plan.runs) {
      const result = await runTool(of, tableRun(of, args));
      runs.push({ args, text: result.text });
      data.push(result.data);
    }
    made.push({ table: plan.read(data, runs.map((run) => run.text)), runs });
  }
  return made;
}

const pagesOf = (target: string): Alias[] => aliases.filter((alias) => alias.target === target && !alias.app && alias.preset);
const shownBy = (id: string): Alias[] => aliases.filter((alias) => alias.shows?.tool === id);

test('a currency pair’s table is the converter’s answer for each amount, at the dated rates of the page’s example', async () => {
  const converter = tool('currency-converter');
  const pairs = pagesOf('currency-converter');
  assert.ok(pairs.length >= 8);
  for (const alias of pairs) {
    const { from, to } = alias.preset as { from: string; to: string };
    // The example the page shows: the one for its own pair, which gives its rates as an argument.
    const example = examples['currency-converter']!.find((each) => each.args.from === from && each.args.to === to && each.args.rates);
    assert.ok(example, `/${alias.id} has an example with its own pair and a table of rates`);
    const [made] = await tablesOf(converter, alias.preset!, example.args as Args);
    assert.ok(made, `/${alias.id} has a table`);
    const day = (JSON.parse(example.args.rates as string) as { date: string }).date;
    assert.equal(made.table.title, `${from} to ${to} on ${day}`);
    assert.match(made.table.note!, new RegExp(`^1 ${from} = [\\d.,]+ ${to} on ${day}, `));
    assert.deepEqual(made.runs.map((run) => run.args.amount), COMMON_AMOUNTS);
    made.table.rows.forEach(([amount, result], row) => {
      const { args, text } = made.runs[row]!;
      assert.equal(args.rates, example.args.rates, 'the rates are the example’s, never fetched');
      assert.equal(Number(amount!.replace(/,/g, '')), args.amount);
      // The converter's first line: "250 USD = 20,817.50 INR".
      assert.ok(text.split('\n')[0]!.endsWith(` ${from} = ${result} ${to}`), `/${alias.id}: ${amount} ${from} is ${result} ${to} in the table, and the converter says "${text.split('\n')[0]}"`);
      assert.ok(text.includes(`Rates for ${day}:`));
    });
  }
  // The converter's own page fixes no pair, and a pair with no dated example has no table: no rate is fetched for one.
  assert.equal(converter.engine.tables!({}), undefined);
  assert.equal(converter.engine.tables!({ from: 'USD', to: 'INR' }), undefined);
  assert.equal(converter.engine.tables!({ from: 'USD', to: 'INR' }, { from: 'USD', to: 'EUR', rates: '{}' }), undefined);
});

test('a pair of time zones is tabulated hour by hour on two stated days, each cell the converter’s own', async () => {
  const converter = tool('timezone-converter');
  const pairs = pagesOf('timezone-converter');
  assert.ok(pairs.length >= 6);
  for (const alias of pairs) {
    const [made] = await tablesOf(converter, alias.preset!);
    assert.ok(made, `/${alias.id} has a table`);
    const { table, runs } = made;
    assert.equal(runs.length, 24 * TABLE_DAYS.length);
    // No run asks for the current time: each names its day.
    for (const run of runs) assert.match(run.args.input as string, new RegExp(`^(${TABLE_DAYS.join('|')})T\\d\\d:00$`));
    assert.equal(table.rows.length, 24);
    const perDay = table.head.length - 1;
    assert.ok(perDay === 1 || perDay === TABLE_DAYS.length);
    table.rows.forEach((cells, hour) => {
      for (let day = 0; day < TABLE_DAYS.length; day++) {
        // The converter prints a line for each zone: "America/New_York  Thu 15 Jan 2026, 3:00 am EST  2026-01-15T03:00:00-05:00".
        const [here, there] = runs[day * 24 + hour]!.text.split('\n') as [string, string];
        const cell = cells[perDay === 1 ? 1 : 1 + day]!;
        assert.ok(here.includes(`, ${cells[0]} `), `/${alias.id}: the row for ${cells[0]} is the run "${here}"`);
        assert.ok(there.includes(`, ${cell.replace(/ \((next|previous) day\)$/, '')} `), `/${alias.id}: ${cells[0]} is ${cell} in the table, and the converter says "${there}"`);
        const [from, to] = [here, there].map((line) => /(\d{4}-\d\d-\d\d)T/.exec(line)![1]!);
        assert.equal(/\((next|previous) day\)$/.exec(cell)?.[1], to! > from! ? 'next' : to! < from! ? 'previous' : undefined);
      }
    });
    // A column is headed by its date wherever the two days differ, and the note says how long it holds.
    if (perDay > 1) {
      assert.match(table.head[1]!, /, 15 Jan 2026$/);
      assert.match(table.head[2]!, /, 15 Jul 2026$/);
      assert.match(table.note!, /holds for as long as both zones keep the clocks they had on its date/);
    } else assert.match(table.note!, /the same for 15 Jan 2026 and for 15 Jul 2026/);
  }
  // India keeps one clock all year and so does UTC, which is how the converter words GMT; New York and Los Angeles change theirs on the same nights.
  const head = async (id: string) => (await tablesOf(converter, aliases.find((alias) => alias.id === id)!.preset!))[0]!.table.head;
  assert.deepEqual(await head('gmt-to-ist'), ['UTC', 'IST']);
  assert.deepEqual(await head('utc-to-est'), ['Time', 'UTC to EST, 15 Jan 2026', 'UTC to EDT, 15 Jul 2026']);
  assert.deepEqual(await head('pst-to-est'), ['Time', 'PST to EST, 15 Jan 2026', 'PDT to EDT, 15 Jul 2026']);
  assert.equal(converter.engine.tables!({ input: 'now' }), undefined);
  assert.equal(converter.engine.tables!({ from: 'UTC', to: 'Asia/Kolkata, Asia/Tokyo' }), undefined);
});

test('a page for one group of symbols lists the group as a search of it finds it', async () => {
  const search = tool('symbol-search');
  const pages = shownBy('symbol-search');
  assert.ok(pages.length >= 6);
  for (const alias of pages) {
    assert.deepEqual(alias.shows!.args, { group: (alias.preset as { group: string }).group }, `/${alias.id} shows the group its app opens on`);
    const [made] = await tablesOf(search, alias.shows!.args);
    assert.ok(made && made.table.rows.length > 5);
    // The search prints a line for each symbol: the symbol, its code point, its name.
    assert.deepEqual(made.table.rows.map(([symbol, name, code]) => `${symbol}\t${code}\t${name}`), made.runs[0]!.text.split('\n'));
    assert.equal(made.table.title, `All ${made.table.rows.length} symbols in “${alias.shows!.args.group}”`);
    // Every symbol the page's blurb offers is in its table.
    for (const symbol of alias.blurb.match(/[^\x00-\x7f‘’“”]/gu) ?? []) assert.ok(made.table.rows.some((row) => row[0] === symbol), `/${alias.id} promises ${symbol}`);
  }
  assert.equal(search.engine.tables!({}), undefined);
  assert.equal(search.engine.tables!({ group: 'all' }), undefined);
});

test('a tuner’s page lists the strings of its tuning as the note finder names them', async () => {
  const finder = tool('frequency-to-note');
  const pages = shownBy('frequency-to-note');
  assert.ok(pages.length >= 2);
  for (const alias of pages) {
    const tuning = TUNINGS.find((each) => each.id === alias.shows!.args.tuning)!;
    assert.equal(tuning.id, (alias.preset as { tuning: string }).tuning, `/${alias.id} shows the tuning its app opens on`);
    const [made] = await tablesOf(finder, alias.shows!.args);
    assert.ok(made);
    assert.deepEqual(made.table.rows.map((row) => row[1]), tuning.strings);
    // The strings are numbered from the highest, as players count them.
    assert.deepEqual(made.table.rows.map((row) => Number(row[0])), tuning.strings.map((_, index) => tuning.strings.length - index));
    made.table.rows.forEach(([number, note, hertz], row) => {
      const said = made.runs[row]!.text;
      assert.ok(said.includes(`Nearest string in ${tuning.label}: string ${number} (${note}, ${hertz}), in tune`), `/${alias.id}: string ${number} is ${note} at ${hertz} in the table, and the tool says "${said}"`);
    });
  }
  // By hand: the open strings of a bass are E1, A1, D2 and G2, and E1 is 440 × 2^(-43/12) = 41.2 Hz.
  const bass = (await tablesOf(finder, { tuning: 'bass-standard' }))[0]!.table;
  assert.deepEqual(bass.rows, [['4', 'E1', '41.2 Hz'], ['3', 'A1', '55 Hz'], ['2', 'D2', '73.42 Hz'], ['1', 'G2', '98 Hz']]);
  assert.equal(finder.engine.tables!({ tuning: 'none' }), undefined);
});

test('a kitchen page lists a cup of every ingredient, or every unit of its ingredient, as the converter gives them', async () => {
  const converter = tool('grams-to-cups');
  const [cups] = await tablesOf(converter, aliases.find((alias) => alias.id === 'cups-to-grams')!.preset!);
  assert.ok(cups && cups.table.rows.length > 10);
  cups.table.rows.forEach(([ingredient, grams], row) => {
    const { args, text } = cups.runs[row]!;
    assert.deepEqual({ amount: args.amount, from: args.from, to: args.to }, { amount: 1, from: 'cup', to: 'g' });
    assert.equal((args.ingredient as string).replace(/-/g, ' '), ingredient);
    // The converter says how many grams it counts in a cup of the ingredient, which is the row.
    assert.ok(text.includes(`Uses ${grams!.replace(' g', '')} g per level US cup of ${ingredient}`), `a cup of ${ingredient} is ${grams} in the table, and the converter says "${text}"`);
  });
  assert.deepEqual(cups.table.rows.find((row) => row[0] === 'butter'), ['butter', '227 g']);
  const [butter] = await tablesOf(converter, aliases.find((alias) => alias.id === 'butter-converter')!.preset!);
  assert.ok(butter);
  // By hand: a US stick is 4 oz, an ounce 28.349523125 g, and a cup of butter 227 g, so a tablespoon is 227 / 16.
  const row = (unit: string) => butter.table.rows.find((each) => each[0] === `1 ${unit}`)?.[1];
  assert.equal(row('stick'), '113.398 g');
  assert.equal(row('oz'), '28.35 g');
  assert.equal(row('cup'), '227 g');
  assert.equal(row('tbsp'), '14.188 g');
  butter.table.rows.forEach(([, grams], index) => assert.ok(butter.runs[index]!.text.includes(`result: ${grams!.replace(' g', '')}`), butter.runs[index]!.text));
  assert.equal(converter.engine.tables!({}), undefined);
  assert.equal(converter.engine.tables!({ from: 'g', to: 'kg' }), undefined);
});

test('the bit rates a video size leaves are the ones the tool sets before it encodes', async () => {
  // By hand: 25,000,000 bytes × 8 × 0.95 over 60 s is 3,166.67 kbit/s; less 96 for the sound, 3,070 for the picture.
  assert.deepEqual(ratesFor(25_000_000, 60, 96), { videoKbps: 3070, audioKbps: 96, capped: false, audioLowered: false });
  // Over an hour it is 52.8 kbit/s: under 64 for the picture, so the sound drops to 32 and the picture gets 20.
  assert.deepEqual(ratesFor(25_000_000, 3600, 96), { videoKbps: 20, audioKbps: 32, capped: false, audioLowered: true });
  // The tool's own worked example (8,000 bytes for 1 s: audio 32, picture 28) is run by the examples' test; it says the same.
  const worked = examples['video-compress-to-size']![0]!;
  const said = worked.expect.data as { targetBytes: number; videoKbps: number; audioKbps: number };
  assert.deepEqual([ratesFor(said.targetBytes, 1, 96).videoKbps, ratesFor(said.targetBytes, 1, 96).audioKbps], [said.videoKbps, said.audioKbps]);
  const compress = tool('video-compress-to-size');
  const pages = pagesOf('video-compress-to-size').filter((alias) => alias.preset!.targetMb !== undefined);
  assert.ok(pages.length >= 3);
  for (const alias of pages) {
    const megabytes = (alias.preset as { targetMb: number }).targetMb;
    const [made] = await tablesOf(compress, alias.preset!);
    assert.ok(made && made.runs.length === 0);
    assert.equal(made.table.title, `The bit rates ${megabytes} MB leaves`);
    assert.deepEqual(made.table.rows, TABLE_LENGTHS.map(([seconds, label]) => {
      const rates = ratesFor(megabytes * 1_000_000, seconds, 96);
      return [label, rates.videoKbps < 16 ? 'under 16 kbit/s: refused' : `${rates.videoKbps.toLocaleString('en')} kbit/s`, `${rates.audioKbps} kbit/s`];
    }));
  }
  assert.deepEqual((await tablesOf(compress, { targetMb: 25 }))[0]!.table.rows[1], ['1 minute', '3,070 kbit/s', '96 kbit/s']);
  // A page that fixes no size shows only what every page of the tool shows: the codecs it writes (codec-table.test.ts).
  assert.deepEqual((await compress.engine.tables!({}))!.map((plan) => plan.general), [true]);
});

test('the email page lists each service’s limit, the target the tool takes from it, and the bit rates each leaves', async () => {
  const compress = tool('video-compress-to-size');
  const email = aliases.find((alias) => alias.id === 'compress-video-for-email')!;
  assert.deepEqual(email.preset, { service: 'gmail' });
  const [limits, rates] = await tablesOf(compress, email.preset!);
  // By hand: (25,000,000 − 65,536) × 76/78 × 3/4 is 18,221,339 bytes; (20,000,000 − 65,536) × 76/78 × 3/4 is 14,567,493.
  assert.deepEqual(limits!.table.rows, [['Gmail', '25 MB', '18.22 MB'], ['Outlook.com', '20 MB', '14.56 MB'], ['Yahoo Mail', '25 MB', '18.22 MB']]);
  assert.deepEqual(rates!.table.head, ['Length of the video', 'Gmail and Yahoo Mail (25 MB)', 'Outlook.com (20 MB)']);
  // By hand: 14,560,000 bytes × 8 × 0.95 over 60 s is 1,844.27 kbit/s; less 96 for the sound, 1,748 for the picture.
  assert.deepEqual(rates!.table.rows[1], ['1 minute', '2,211 kbit/s', '1,748 kbit/s']);
  // Each target in the table is the one the tool takes when the service is chosen, and says so.
  for (const service of EMAIL_LIMITS) {
    const [made] = await tablesOf(compress, { service: service.id });
    assert.equal(made!.table.rows.find((row) => row[0] === service.name)![2], `${attachedFileMb(service.mb)} MB`);
  }
  // The tool's worked example with a service sets that service's limit as the target (the examples' test runs it).
  const outlook = examples['video-compress-to-size']!.find((example) => example.args.service === 'outlook')!;
  assert.equal((outlook.expect.data as { targetBytes: number }).targetBytes, Math.floor(attachedFileMb(EMAIL_LIMITS.find((each) => each.id === 'outlook')!.mb) * 1_000_000));
  // The page's intro names the same limits.
  for (const service of EMAIL_LIMITS) assert.match(email.blurb, new RegExp(`${service.mb} MB for [^.]*${service.name.replace('.', '\\.')}`));
});

test('a page for a list of passwords or codes shows the entropy the tool gives with each run, and no secret', async () => {
  const pages = [...pagesOf('password-generate'), ...pagesOf('random-string')].filter((alias) => Number((alias.preset as Args).count) > 1);
  assert.deepEqual(pages.map((alias) => alias.id).sort(), ['backup-codes', 'password-list-generator']);
  for (const page of pages) {
    const of = tool(page.target);
    const fixed = page.preset as Args;
    const [facts, byLength] = await tablesOf(of, fixed);
    assert.ok(facts && byLength, `/${page.id} has two tables`);
    // The page's own run: its count and length, and the entropy the tool prints with it.
    const cell = (label: string) => facts!.table.rows[0]![facts!.table.head.indexOf(label)]!;
    assert.equal(facts!.table.rows.length, 1);
    const result = await runTool(of, fixed);
    const made = (result.data as { passwords?: string[]; strings?: string[] });
    const list = made.passwords ?? made.strings!;
    const entropy = (result.data as { entropyBits: number }).entropyBits;
    assert.match(facts!.table.title, new RegExp(`each of the ${list.length} `));
    assert.equal(cell('Length'), `${list[0]!.length} characters`);
    assert.match(cell('Entropy'), new RegExp(`^(≈ )?${entropy} bits$`));
    assert.ok(result.note?.includes(`${entropy} bits`), `the tool's note gives ${entropy} bits`);
    // What the characters are drawn from: every character of the run is among them.
    const drawn = cell('Drawn from');
    const pool = Number(/^(\d+) characters/.exec(drawn)![1]);
    if (made.strings) {
      const alphabet = drawn.slice(drawn.indexOf(': ') + 2);
      assert.equal(alphabet.length, pool);
      assert.equal((result.data as { alphabetSize: number }).alphabetSize, pool);
      for (const each of list) for (const char of each) assert.ok(alphabet.includes(char), `${char} is in the alphabet`);
    }
    // Each row by length is the tool's entropy for a run of that length.
    for (const row of byLength!.table.rows) {
      const length = Number(/^(\d+) characters$/.exec(row[0]!)![1]);
      const cells = made.passwords ? [true, false] : [undefined];
      for (const [at, symbols] of cells.entries()) {
        const one = await runTool(of, { ...fixed, count: 1, length, ...(symbols === undefined ? {} : { symbols }) });
        assert.match(row[at + 1]!, new RegExp(`^(≈ )?${(one.data as { entropyBits: number }).entropyBits} bits$`), `${page.id}: ${row[0]}`);
      }
    }
    // No table holds a secret the run made.
    const shown = JSON.stringify([facts!.table, byLength!.table]);
    for (const each of list) assert.ok(!shown.includes(each));
  }
  // The tool's own pages, for one at a time, have none.
  assert.equal(tool('password-generate').engine.tables?.({}), undefined);
  assert.equal(tool('random-string').engine.tables?.({}), undefined);
});

test('the self-signed PDF page describes the certificate a self-signed run makes', async () => {
  const sign = tool('pdf-digital-sign');
  const page = pagesOf('pdf-digital-sign').find((alias) => (alias.preset as Args).selfSigned === true)!;
  assert.equal(page.id, 'self-sign-pdf');
  const [made] = await tablesOf(sign, page.preset as Args);
  const row = (label: string) => made!.table.rows.find((each) => each[0] === label)![1]!;
  const pdf = await fixtures.pdf!(await nodePlatform());
  for (const subFilter of sign.params.subFilter!.values!) {
    const result = await runTool(sign, { input: pdf, selfSigned: true, name: 'Ada Lovelace', subFilter });
    const data = result.data as { subFilter: string; digestAlgorithm: string; signingTime: string; certificate: { key: string; subject: string; issuer: string; notBefore: string; notAfter: string } };
    assert.ok(row('Key').startsWith(`${data.certificate.key},`));
    assert.equal(row('Signature'), `${data.digestAlgorithm} with RSA`);
    assert.equal(data.certificate.subject, 'CN=Ada Lovelace');
    assert.equal(data.certificate.issuer, data.certificate.subject);
    const days = (Date.parse(data.certificate.notAfter) - Date.parse(data.certificate.notBefore)) / 86_400_000;
    const minutes = (Date.parse(data.signingTime) - Date.parse(data.certificate.notBefore)) / 60_000;
    assert.equal(row('Valid'), `${days} days, from ${Math.round(minutes)} minutes before signing`);
    assert.ok(row('Signature format').split(' or ').includes(data.subFilter));
    assert.ok(result.text.includes(`readers will show the signer's identity as ${row('Readers show the signer as')}`.replace('readers', 'PDF readers')));
  }
  assert.equal(sign.engine.tables?.({}), undefined);
});

test('a page’s tables are drawn from what it carries, and what cannot be read is no table', () => {
  const table: PageTable = { title: 'A < B', head: ['One', 'Two'], rows: [['1', '2 & 3']], note: 'Each row is the tool’s own.' };
  const html = tablesHtml(carriedTables(JSON.stringify([table])));
  assert.equal(html, '<section class="facts"><h2>A &lt; B</h2> <div class="facts-scroll"><table class="facts-table"><thead><tr><th scope="col">One</th> <th scope="col">Two</th></tr></thead> <tbody><tr><td>1</td> <td>2 &amp; 3</td></tr></tbody></table></div> <p class="note">Each row is the tool’s own.</p></section>');
  assert.equal(tablesHtml([]), '');
  // A sentence above the table, and a page of the site the note points to, linked after it.
  const led: PageTable = { ...table, lead: 'MD5 gives 128 bits.', see: { text: 'For passwords:', path: 'argon2-hash', name: 'Argon2 & co' } };
  assert.equal(tablesHtml(carriedTables(JSON.stringify([led]))), html.replace('</h2> ', '</h2> <p>MD5 gives 128 bits.</p> ')
    .replace('<p class="note">Each row is the tool’s own.</p>', '<p class="note">Each row is the tool’s own. For passwords: <a href="/argon2-hash">Argon2 &amp; co</a>.</p>'));
  assert.equal(tablesHtml([{ ...table, note: undefined }]).includes('class="note"'), false);
  assert.deepEqual(carriedTables(undefined), []);
  assert.deepEqual(carriedTables('{'), []);
  assert.deepEqual(carriedTables('[{"title":"no rows"}]'), []);
});

test('only a page that opens an app says which tool’s answers it shows, and the tool has some for it', () => {
  for (const alias of aliases.filter((each) => each.shows)) {
    assert.ok(alias.app, `/${alias.id} opens an app`);
    const shown = tool(alias.shows!.tool);
    assert.ok(shown, `/${alias.id} shows a tool there is`);
    const fits = (examples[shown.id] ?? []).some((example) => example.expect.error === undefined && Object.entries(alias.shows!.args).every(([key, value]) => (key in example.args ? (example.args as Args)[key] : shown.params[key]?.default) === value));
    assert.ok(shown.engine.tables?.(alias.shows!.args) || fits, `${shown.id} has a table or an example for /${alias.id}`);
  }
});
