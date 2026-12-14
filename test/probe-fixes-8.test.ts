// Regression tests for fix batch 8 of the probe findings (test/probe/cases).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTool, runTool } from '../src/index.ts';
import { nodePlatform } from '../src/node/platform.ts';
import { encodePng } from '../src/engines/images/animation.ts';
import { decodeExactPng } from '../src/engines/images/exact-png.ts';
import { PDFDocument } from 'pdf-lib';
import { matches } from '../src/selftest.ts';

const call = async (id: string, args: Record<string, unknown> = {}) => {
  const tool = getTool(id);
  assert.ok(tool, `tool ${id} is registered`);
  return runTool(tool, args, await nodePlatform());
};
const text = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).text;
const data = async (id: string, args: Record<string, unknown> = {}) => (await call(id, args)).data as Record<string, any>;

// ------------------------------------------------------------ payment payloads

test('payment codes refuse line breaks that would shift their fields', async () => {
  const iban = 'DE89370400440532013000';
  for (const brk of ['\n', '\r', '\u0085', ' ', ' ']) {
    await assert.rejects(call('sepa-qr', { name: `Evil${brk}Corp`, iban, amount: 10 }), /one line/);
    await assert.rejects(call('sepa-qr', { name: 'Shop', iban, text: `a${brk}b` }), /"text" must be on one line/);
    await assert.rejects(call('swiss-qr-bill', { iban: 'CH9300762011623852957', creditorName: `A${brk}B`, creditorPostcode: '8000', creditorTown: 'Z' }), /one line/);
  }
  await assert.rejects(call('swiss-qr-bill', { iban: 'CH9300762011623852957', creditorName: 'Café 😀', creditorPostcode: '8000', creditorTown: 'Z' }), /does not permit/);
  const ok = await data('swiss-qr-bill', { iban: 'CH9300762011623852957', creditorName: 'Ștefan Café €', creditorPostcode: '8000', creditorTown: 'Zürich' });
  assert.match(ok.payload, /\nȘtefan Café €\n/);
});

test('vCard and iCalendar escape every kind of line break, and refuse one in a link', async () => {
  assert.equal(await text('vcard-qr', { input: 'Ada Lovelace', note: 'a\rb c' }), await text('vcard-qr', { input: 'Ada Lovelace', note: 'a\nb\nc' }));
  const ics = await text('ics-event-generator', { title: 'A B\rC', start: '2025-06-01 10:00', stamp: '2025-01-01T00:00:00Z' });
  assert.match(ics, /SUMMARY:A\\nB\\nC\r\n/);
  await assert.rejects(call('ics-event-generator', { title: 'A', start: '2025-06-01 10:00', url: 'https://a.example\nATTENDEE:x' }), /line break/);
});

// ------------------------------------------------------------ exact money

test('pricing calculators keep every cent, and commission plus remainder is the sale', async () => {
  assert.equal((await data('revenue-calculator', { unitsSold: 1000003, pricePerUnit: 19999.99 })).revenue, 20000049999.97);
  assert.deepEqual(await data('commission-calculator', { sales: 10.05, ratePercent: 10 }), { commission: 1.01, salesAfterCommission: 9.04 });
  assert.match(await text('break-even-calculator', { fixedCosts: 100, pricePerUnit: 3, variableCostPerUnit: 0 }), /breakEvenRevenue: 100\n/);
  assert.equal((await data('vat-calculator', { amount: 9999999999.99, ratePercent: 20 })).gross, 11999999999.99);
  assert.match(await text('late-fee-calculator', { amount: 9999999999999.99, dueDate: '2016-01-01', paidDate: '2025-12-29', annualRatePercent: 100 }), /totalClaim: 109999999999999\.89\n/);
  assert.equal((await data('late-fee-calculator', { amount: 10000, dueDate: '2026-01-01', paidDate: '2026-01-01', rule: 'eu-directive', referenceRatePercent: 2.15 })).totalClaim, 10000);
  // Since the by-hand review (2026-12-14) a 3-decimal value is counted in thousandths, not refused; finer ones still are.
  assert.equal((await data('cash-counter', { counts: '0.005 x 100' })).total, 0.5);
  await assert.rejects(call('cash-counter', { counts: '0.0005 x 100' }), /smallest denomination counted is 0\.001/);
});

// ------------------------------------------------------------ payroll and stock

test('payroll columns follow the deduction lines, and labels must differ', async () => {
  const run = await call('gross-to-net-pay', { deductions: 'Income tax, 20%\nPension, 5%, pre-tax', employees: 'Ann, 1000' });
  assert.match(run.text, /employee +gross +Income tax +Pension +net\nAnn +1,000\.00 +190\.00 +50\.00/);
  assert.deepEqual((run.data as any).totals.deductions, { 'Income tax': 190, Pension: 50 });
  await assert.rejects(call('gross-to-net-pay', { deductions: 'Tax, 10%\nTax, 5%', employees: 'Ann, 1000' }), /listed twice/);
  assert.equal((await data('burn-runway', { cash: 0, monthlyExpenses: 5000, monthlyRevenue: 5000 })).runwayMonths, null);
  await assert.rejects(call('sku-generator', { base: 'X', options: 'A: One=A, Two=AB\nB: Three=BC, Four=C', separator: '' }), /same SKU XABC/);
  await assert.rejects(call('sku-generator', { base: 'MUG', options: 'Colour: Red\nColour: Blue' }), /listed twice/);
});

// ------------------------------------------------------------ images

const png = (pixels: number[][], width: number) => {
  const data = new Uint8ClampedArray(pixels.flat());
  return { name: 'semi.png', type: 'image/png', bytes: encodePng({ data, width, height: pixels.length / width }) };
};
const pixels = (bytes: Uint8Array) => Array.from(decodeExactPng(bytes)!.data);

test('semi-transparent colours survive effects exactly, and opacity changes alpha only', async () => {
  const input = png([[200, 100, 50, 200], [240, 15, 180, 128], [10, 20, 30, 255], [1, 2, 3, 1]], 2);
  const same = await call('brightness-contrast', { input, brightness: 0, contrast: 0 });
  assert.deepEqual(pixels(same.files![0]!.bytes), [200, 100, 50, 200, 240, 15, 180, 128, 10, 20, 30, 255, 1, 2, 3, 1]);
  const faded = await call('image-opacity', { input, opacity: 10 });
  assert.deepEqual(pixels(faded.files![0]!.bytes), [200, 100, 50, 20, 240, 15, 180, 13, 10, 20, 30, 26, 0, 0, 0, 0]);
});

test('image fixes: OS/2 BMP DPI, duplicate names, flat hashes, cut DQT, long delays, tiny pictures', async () => {
  // OS/2 1.x BMP, 4 x 2 pixels of (10, 20, 30): rewritten with a Windows header, pixels copied.
  const os2 = Uint8Array.from(Buffer.from('Qk0yAAAAAAAAABoAAAAMAAAABAACAAEAGAAeFAoeFAoeFAoeFAoeFAoeFAoeFAoeFAo=', 'base64'));
  const dpi = await call('change-image-dpi', { input: { name: 'os2.bmp', type: 'image/bmp', bytes: os2 }, dpi: 300 });
  assert.equal((dpi.data as any).width, 4);
  const out = dpi.files![0]!.bytes;
  assert.equal(new DataView(out.buffer, out.byteOffset).getUint32(14, true), 40);
  assert.deepEqual(Array.from(out.subarray(54, 57)), [30, 20, 10]);
  await assert.rejects(call('jpeg-quality-estimator', { input: { name: 'cut.jpg', type: 'image/jpeg', bytes: Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8=', 'base64')) } }), /cut short|damaged/);
  const flat = png(Array.from({ length: 64 }, () => [90, 90, 90, 255]), 8);
  const hashes = await data('perceptual-image-hash', { inputs: [flat, { ...flat }] });
  assert.equal(hashes.images[0].dhash, '0000000000000000');
  assert.deepEqual(hashes.groups, [['semi.png', 'semi.png']]);
  assert.match(await text('image-dimensions', { input: png(Array.from({ length: 1200 }, () => [0, 0, 0, 255]), 40) }), /0\.0012 megapixels/);
});

// ------------------------------------------------------------ code tools

test('xpath-tester follows XPath 1.0 namespace rules', async () => {
  const xml = '<a xmlns="urn:x" xmlns:p="urn:p"><b/><p:c/><d xmlns=""/></a>';
  assert.equal((await data('xpath-tester', { input: xml, xpath: 'count(//b)' })).value, 0);
  assert.equal((await data('xpath-tester', { input: xml, xpath: 'count(//d)' })).value, 1);
  assert.equal((await data('xpath-tester', { input: xml, xpath: 'count(//p:c)' })).value, 1);
  assert.equal((await data('xpath-tester', { input: xml, xpath: 'count(//x:b)', namespaces: 'x=urn:x' })).value, 1);
  await assert.rejects(call('xpath-tester', { input: xml, xpath: '//q:b' }), /prefix "q"/);
});

test('xslt-transformer stops endless recursion with a clear message', async () => {
  const xsl = '<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/"><xsl:call-template name="r"/></xsl:template><xsl:template name="r"><x><xsl:call-template name="r"/></x></xsl:template></xsl:stylesheet>';
  await assert.rejects(call('xslt-transformer', { input: '<a/>', stylesheet: xsl }), /recursion/);
});

test('code tools: Markdown link text, textarea text, shell NUL, YouTube limits', async () => {
  const md = (await data('mailto-generator', { to: 'a@example.com', text: '<img src=x> a]b' })).markdown as string;
  assert.ok(md.startsWith('[&lt;img src=x&gt; a\\]b]('), md);
  assert.equal((await data('html-accessibility-check', { input: '<label>Note <textarea><img src=z></textarea></label>' })).errors, 0);
  await assert.rejects(call('string-escape', { input: 'a\u0000b', language: 'shell' }), /NUL/);
  const yt = await data('youtube-embed-generator', { input: 'dQw4w9WgXcQ', end: '99999999999999999999999' });
  assert.equal(yt.end, null);
  assert.doesNotMatch(yt.src, /end=/);
  await assert.rejects(call('youtube-embed-generator', { input: 'dQw4w9WgXcQ', width: -1, responsive: false }), /whole number of pixels/);
});

// ------------------------------------------------------------ business documents and the rest

test('a line item or address taller than a page carries on over the next pages', async () => {
  const long = Array.from({ length: 150 }, (_, i) => `Step ${i + 1}`).join('\n');
  const address = ['Big Co', ...Array.from({ length: 120 }, (_, i) => `Floor ${i + 1}`)].join('\n');
  const made = await call('invoice-generator', { input: JSON.stringify([{ description: long, quantity: 1, unitPrice: 5 }]), from: address, to: 'Customer' });
  const pdf = made.files![0]!;
  const read = await text('pdf-to-text', { input: { name: 'i.pdf', type: 'application/pdf', bytes: pdf.bytes } });
  for (const want of ['Floor 120', 'Customer', 'Step 1', 'Step 75', 'Step 150', '5.00']) assert.ok(read.includes(want), `${want} is printed`);
  // 121 address lines take three pages and 150 description lines three more; nothing is drawn below the margin.
  assert.ok((await PDFDocument.load(pdf.bytes)).getPageCount() >= 5);
});

test('business checks: thesaurus irregular forms, reminders, metrics', async () => {
  assert.match(await text('thesaurus', { word: 'mice' }), /^mice \(mouse\)/);
  assert.match(await text('thesaurus', { word: 'went' }), /^went \(go\)/);
  const reminder = await call('payment-reminder', { yourName: 'A', customerName: 'B', invoiceNumber: '1', amount: 100, lateInterest: 5, dueDate: '2026-03-01', letterDate: '2026-03-10' });
  assert.match(reminder.text, /105\.00 is now due/);
  await assert.rejects(call('payment-reminder', { stage: 'firm', yourName: 'A', customerName: 'B', invoiceNumber: '1', amount: 10, dueDate: '2026-03-01', letterDate: '2026-03-10', payBy: '2026-03-05' }), /payBy/);
  const trips = await call('mileage-log', { trips: '2026-04-14, Visit Leeds, Bradford, 86\n12.3456' });
  assert.match(trips.text, /total distance: 98.346\n[\s\S]*Visit Leeds, Bradford/);
  await assert.rejects(call('churn-rate', { customersAtStart: 100, customersLost: 5, customersAtEnd: 90 }), /disagrees/);
  await assert.rejects(call('mrr-arr', { subscriptions: 'Pro, 1, annual, 9007199254740993' }), /counted exactly/);
  await assert.rejects(call('cpa-calculator', { cost: 1000, conversions: 3, clicks: -5 }), /clicks/);
  await assert.rejects(call('employer-cost', { salary: 30000, charges: 'Tax, 10%, above 40000, up to 20000' }), /up to/);
  await assert.rejects(call('pro-rata-salary', { fullTimeSalary: 30000, hoursPerWeek: 100 }), /at most twice/);
  await assert.rejects(call('equity-split', { factors: 'A, 0\nB, 0', scores: 'X: 1, 2\nY: 2, 1' }), /weight/);
  await assert.rejects(call('reorder-point', { dailyDemand: 10, leadTimeDays: 5, demandStdDev: -3 }), /demandStdDev/);
});

// ------------------------------------------------------------ harness

test('expect.exact compares numbers in data with no tolerance', async () => {
  assert.equal(matches({ total: 0.1 + 0.2 }, { total: 0.3 }), true);
  assert.equal(matches({ total: 0.1 + 0.2 }, { total: 0.3 }, true), false);
  assert.equal(matches({ items: [{ amount: 1e-10 }] }, { items: [{ amount: 0 }] }, true), false);
  assert.equal(matches({ items: [{ amount: 5 }] }, { items: [{ amount: 5 }] }, true), true);
});
