import { rgb } from 'pdf-lib';
import type { PDFFont, PDFPage } from 'pdf-lib';
import { ToolError, type Engine } from '../../registry.ts';
import { wrapText } from './flow.ts';
import { PAPER, embedFamily, fontText, newPdf, pdfResult } from './util.ts';

// Business documents: one engine, one preset per kind. All money is integer cents (BigInt), so totals are exact.

/** A decimal number held exactly: value = units / 10^scale. */
export interface Dec { units: bigint; scale: number }

export function parseDec(value: unknown, label: string, options: { maxScale?: number; allowNegative?: boolean } = {}): Dec {
  const { maxScale = 6, allowNegative = false } = options;
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  const match = /^(-)?(\d{1,13})(?:\.(\d+))?$/.exec(text);
  if (!match) throw new ToolError(`${label} must be a plain decimal number such as 12 or 12.50 (got ${JSON.stringify(value)}); for exact values write it as a JSON string`);
  const fraction = (match[3] ?? '').replace(/0+$/, '');
  if (fraction.length > maxScale) throw new ToolError(`${label} has more than ${maxScale} decimal places (${text})`);
  const units = BigInt(match[2]! + fraction) * (match[1] ? -1n : 1n);
  if (units < 0n && !allowNegative) throw new ToolError(`${label} must not be negative (${text})`);
  return { units, scale: fraction.length };
}

/** Divide, rounding half away from zero. */
function roundDiv(numerator: bigint, denominator: bigint): bigint {
  const negative = numerator < 0n;
  const n = negative ? -numerator : numerator;
  const q = (2n * n + denominator) / (2n * denominator);
  return negative ? -q : q;
}

const pow10 = (n: number): bigint => 10n ** BigInt(n);
/** quantity x unit price in cents. */
export const lineCents = (quantity: Dec, price: Dec): bigint => roundDiv(quantity.units * price.units * 100n, pow10(quantity.scale + price.scale));
export const toCents = (amount: Dec): bigint => roundDiv(amount.units * 100n, pow10(amount.scale));
const percentOf = (cents: bigint, percent: Dec): bigint => roundDiv(cents * percent.units, 100n * pow10(percent.scale));

export function formatCents(cents: bigint): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${whole}.${(abs % 100n).toString().padStart(2, '0')}`;
}

const plainCents = (cents: bigint): string => formatCents(cents).replace(/,/g, '');

export function formatDec(value: Dec, minScale = 0): string {
  const negative = value.units < 0n;
  const digits = (negative ? -value.units : value.units).toString().padStart(value.scale + 1, '0');
  const whole = digits.slice(0, digits.length - value.scale);
  const fraction = digits.slice(digits.length - value.scale).padEnd(minScale, '0');
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

type TableKind = 'priced' | 'hours' | 'packing' | 'expense';

interface Kind { title: string; from: string; to: string; number: string; due: string; total: string; table: TableKind }

const KINDS: Record<string, Kind> = {
  invoice: { title: 'INVOICE', from: 'From', to: 'Bill to', number: 'Invoice no.', due: 'Due date', total: 'Total due', table: 'priced' },
  hours: { title: 'INVOICE', from: 'From', to: 'Bill to', number: 'Invoice no.', due: 'Due date', total: 'Total due', table: 'hours' },
  bill: { title: 'BILL', from: 'From', to: 'Bill to', number: 'Bill no.', due: 'Due date', total: 'Total', table: 'priced' },
  credit: { title: 'CREDIT NOTE', from: 'From', to: 'Credit to', number: 'Credit note no.', due: 'Valid until', total: 'Total credit', table: 'priced' },
  proforma: { title: 'PRO FORMA INVOICE', from: 'From', to: 'Bill to', number: 'Pro forma no.', due: 'Valid until', total: 'Total', table: 'priced' },
  purchase: { title: 'PURCHASE ORDER', from: 'Buyer', to: 'Supplier', number: 'PO no.', due: 'Deliver by', total: 'Total', table: 'priced' },
  quote: { title: 'QUOTE', from: 'From', to: 'Quote for', number: 'Quote no.', due: 'Valid until', total: 'Total', table: 'priced' },
  work: { title: 'WORK ORDER', from: 'From', to: 'Customer', number: 'Work order no.', due: 'Complete by', total: 'Total', table: 'priced' },
  receipt: { title: 'RECEIPT', from: 'From', to: 'Received from', number: 'Receipt no.', due: 'Paid on', total: 'Total paid', table: 'priced' },
  packing: { title: 'PACKING SLIP', from: 'From', to: 'Ship to', number: 'Order no.', due: 'Ship date', total: 'Total quantity', table: 'packing' },
  expense: { title: 'EXPENSE REPORT', from: 'Employee', to: 'Submitted to', number: 'Report no.', due: 'Period', total: 'Total', table: 'expense' },
};

export const DOCUMENT_KINDS = Object.keys(KINDS);

const ITEM_FIELDS: Record<TableKind, { required: string[]; optional: string[] }> = {
  priced: { required: ['description', 'unitPrice'], optional: ['quantity'] },
  hours: { required: ['description', 'hours', 'rate'], optional: [] },
  packing: { required: ['description', 'quantity'], optional: ['sku'] },
  expense: { required: ['description', 'amount'], optional: ['date', 'category'] },
};

export const ITEM_SHAPES: Record<TableKind, string> = {
  priced: '[{"description": "Widget", "quantity": 2, "unitPrice": "19.99"}] (quantity defaults to 1)',
  hours: '[{"description": "Design work", "hours": 1.5, "rate": "80.00"}]',
  packing: '[{"description": "Widget", "quantity": 2, "sku": "W-1"}] (sku is optional)',
  expense: '[{"description": "Train ticket", "amount": "42.50", "date": "2026-03-09", "category": "Travel"}] (date and category are optional)',
};

interface Column { title: string; width: number; align: 'left' | 'right' }

function readItems(input: string, table: TableKind): Record<string, unknown>[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch (error) {
    throw new ToolError(`"input" is not valid JSON (${(error as Error).message}); expected ${ITEM_SHAPES[table]}`);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) throw new ToolError(`"input" must be a non-empty JSON array of line items: ${ITEM_SHAPES[table]}`);
  if (parsed.length > 2000) throw new ToolError('"input" has more than 2,000 line items');
  const { required, optional } = ITEM_FIELDS[table];
  return parsed.map((item, index) => {
    const where = `Item ${index + 1}`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new ToolError(`${where} must be an object: ${ITEM_SHAPES[table]}`);
    for (const name of required) if (!(name in item)) throw new ToolError(`${where} is missing "${name}"; expected ${ITEM_SHAPES[table]}`);
    for (const name of Object.keys(item)) {
      if (!required.includes(name) && !optional.includes(name)) throw new ToolError(`${where} has an unknown field "${name}"; allowed fields are ${[...required, ...optional].join(', ')}`);
    }
    for (const name of ['description', 'sku', 'date', 'category']) {
      const value = (item as Record<string, unknown>)[name];
      if (value !== undefined && typeof value !== 'string') throw new ToolError(`${where}: "${name}" must be a string`);
    }
    return item as Record<string, unknown>;
  });
}

export const documentGenerator: Engine = {
  id: 'document-generator',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'Line items as a JSON array of objects. Numbers may be JSON numbers or decimal strings; strings are read exactly.', required: true },
    kind: { type: 'enum', values: DOCUMENT_KINDS, description: 'Document kind.', required: true },
    from: { type: 'text', description: 'Issuer name and address, one line per row; the first line is printed bold.', default: '' },
    to: { type: 'text', description: 'Recipient name and address, one line per row.', default: '' },
    number: { type: 'string', description: 'Document number, printed as given.', default: '' },
    date: { type: 'string', description: 'Issue date, printed as given (the tool never reads the clock).', default: '' },
    dueDate: { type: 'string', description: 'Second date (due date, valid until, deliver by, ship date or period, depending on the document), printed as given.', default: '' },
    reference: { type: 'string', description: 'A reference such as a purchase order or the original invoice number.', default: '' },
    currency: { type: 'string', description: 'Currency code or symbol shown beside the totals, such as USD or EUR. Amounts are always worked and printed in hundredths (2 decimals), so for a currency with no minor unit (JPY) give whole amounts, and one with 3 decimals (BHD, KWD) is rounded to 2.', default: 'USD' },
    discountPercent: { type: 'number', description: 'Discount as a percentage of the subtotal.', default: 0 },
    taxPercent: { type: 'number', description: 'Tax as a percentage of the subtotal after discount.', default: 0 },
    taxLabel: { type: 'string', description: 'Name of the tax, such as VAT or GST.', default: 'Tax' },
    shipping: { type: 'number', description: 'Shipping charge added after tax, untaxed.', default: 0 },
    notes: { type: 'text', description: 'Notes or payment terms printed at the end.', default: '' },
    pageSize: { type: 'enum', values: ['a4', 'letter'], description: 'Paper size.', default: 'a4' },
    title: { type: 'string', description: 'Heading printed at the top, such as TAX INVOICE or DELIVERY NOTE (up to 40 characters); empty uses the usual heading for the document kind.', default: '' },
  },
  async run(args) {
    const kind = KINDS[args.kind as string]!;
    const title = String(args.title ?? '').replace(/\s+/g, ' ').trim() || kind.title;
    if (title.length > 40) throw new ToolError('"title" must be 40 characters or fewer');
    const items = readItems(args.input, kind.table);
    const discountRate = parseDec(args.discountPercent, '"discountPercent"');
    const taxRate = parseDec(args.taxPercent, '"taxPercent"');
    if (discountRate.units > 100n * pow10(discountRate.scale)) throw new ToolError('"discountPercent" must be between 0 and 100');
    if (taxRate.units > 1000n * pow10(taxRate.scale)) throw new ToolError('"taxPercent" must be between 0 and 1000');
    const shipping = toCents(parseDec(args.shipping, '"shipping"', { maxScale: 2 }));

    // Every piece of text is checked against the font, field by field, before anything is drawn.
    const doc = await newPdf();
    const fonts = embedFamily(doc, 'helvetica');
    const field = (name: string, multiLine = false) => fontText(fonts.regular, args[name], `"${name}" field`, multiLine);
    const from = field('from', true);
    const to = field('to', true);
    const number = field('number');
    const date = field('date');
    const dueDate = field('dueDate');
    const reference = field('reference');
    const currency = field('currency');
    const taxLabel = field('taxLabel');
    const notesText = field('notes', true);
    fontText(fonts.bold, title, '"title" field');
    const cell = (item: Record<string, unknown>, index: number, name: string) =>
      fontText(fonts.regular, item[name] ?? '', `"${name}" of item ${index + 1}`, true);

    // Work out every figure before drawing anything.
    let columns: Column[];
    const rows: string[][] = [];
    const dataItems: Record<string, unknown>[] = [];
    let subtotal = 0n;
    let quantityTotal: Dec = { units: 0n, scale: 0 };
    const categories = new Map<string, bigint>();
    const width = PAPER[args.pageSize as string]![0] - 100;

    items.forEach((item, index) => {
      const where = `Item ${index + 1}`;
      const description = cell(item, index, 'description');
      if (kind.table === 'priced' || kind.table === 'hours') {
        const [quantityKey, priceKey] = kind.table === 'hours' ? ['hours', 'rate'] : ['quantity', 'unitPrice'];
        const quantity = parseDec(item[quantityKey!] ?? 1, `${where}: "${quantityKey}"`);
        const price = parseDec(item[priceKey!], `${where}: "${priceKey}"`, { allowNegative: true });
        const amount = lineCents(quantity, price);
        subtotal += amount;
        rows.push([description, formatDec(quantity), formatDec(price, 2), formatCents(amount)]);
        dataItems.push({ description, [quantityKey!]: formatDec(quantity), [priceKey!]: formatDec(price, 2), amount: plainCents(amount) });
      } else if (kind.table === 'packing') {
        const quantity = parseDec(item.quantity, `${where}: "quantity"`);
        const scale = Math.max(quantity.scale, quantityTotal.scale);
        quantityTotal = { units: quantityTotal.units * pow10(scale - quantityTotal.scale) + quantity.units * pow10(scale - quantity.scale), scale };
        rows.push([cell(item, index, 'sku'), description, formatDec(quantity)]);
        dataItems.push({ sku: item.sku ?? '', description, quantity: formatDec(quantity) });
      } else {
        const amount = toCents(parseDec(item.amount, `${where}: "amount"`, { maxScale: 2, allowNegative: true }));
        const category = cell(item, index, 'category').trim();
        subtotal += amount;
        categories.set(category, (categories.get(category) ?? 0n) + amount);
        rows.push([cell(item, index, 'date'), category, description, formatCents(amount)]);
        dataItems.push({ date: item.date ?? '', category, description, amount: plainCents(amount) });
      }
    });

    if (kind.table === 'priced') columns = [{ title: 'Description', width: width - 230, align: 'left' }, { title: 'Qty', width: 60, align: 'right' }, { title: 'Unit price', width: 85, align: 'right' }, { title: 'Amount', width: 85, align: 'right' }];
    else if (kind.table === 'hours') columns = [{ title: 'Description', width: width - 230, align: 'left' }, { title: 'Hours', width: 60, align: 'right' }, { title: 'Rate', width: 85, align: 'right' }, { title: 'Amount', width: 85, align: 'right' }];
    else if (kind.table === 'packing') columns = [{ title: 'SKU', width: 110, align: 'left' }, { title: 'Description', width: width - 190, align: 'left' }, { title: 'Quantity', width: 80, align: 'right' }];
    else columns = [{ title: 'Date', width: 75, align: 'left' }, { title: 'Category', width: 100, align: 'left' }, { title: 'Description', width: width - 265, align: 'left' }, { title: 'Amount', width: 90, align: 'right' }];

    const money = kind.table !== 'packing';
    const discount = money ? percentOf(subtotal, discountRate) : 0n;
    const tax = money ? percentOf(subtotal - discount, taxRate) : 0n;
    const total = subtotal - discount + tax + shipping;
    const totals: [string, string, boolean][] = [];
    if (kind.table === 'packing') {
      totals.push([kind.total, formatDec(quantityTotal), true]);
    } else {
      if (kind.table === 'expense' && (categories.size > 1 || !categories.has(''))) {
        for (const [category, amount] of categories) totals.push([category || 'Uncategorised', formatCents(amount), false]);
      }
      const extras = discount !== 0n || tax !== 0n || shipping !== 0n || discountRate.units !== 0n || taxRate.units !== 0n;
      if (extras) totals.push(['Subtotal', formatCents(subtotal), false]);
      if (discountRate.units !== 0n) totals.push([`Discount (${formatDec(discountRate)}%)`, formatCents(-discount), false]);
      if (taxRate.units !== 0n) totals.push([`${taxLabel} (${formatDec(taxRate)}%)`, formatCents(tax), false]);
      if (shipping !== 0n) totals.push(['Shipping', formatCents(shipping), false]);
      totals.push([currency ? `${kind.total} (${currency})` : kind.total, formatCents(total), true]);
    }

    // Draw.
    doc.setTitle(`${title.charAt(0)}${title.slice(1).toLowerCase()}${number ? ` ${number}` : ''}`);

    const [pageWidth, pageHeight] = PAPER[args.pageSize as string]!;
    const margin = 50;
    const right = pageWidth - margin;
    const grey = rgb(0.4, 0.4, 0.4);
    let page: PDFPage = doc.addPage([pageWidth, pageHeight]);
    let y = pageHeight - margin;
    const draw = (text: string, x: number, baseline: number, font: PDFFont, size: number, color = rgb(0, 0, 0)) => {
      if (text !== '') page.drawText(text, { x, y: baseline, font, size, color });
    };
    const drawRight = (text: string, edge: number, baseline: number, font: PDFFont, size: number, color = rgb(0, 0, 0)) =>
      draw(text, edge - font.widthOfTextAtSize(text, size), baseline, font, size, color);

    // Heading: issuer on the left, title and document details on the right.
    drawRight(title, right, y - 20, fonts.bold, 20);
    let rightY = y - 44;
    const details: [string, string][] = [[kind.number, number], ['Date', date], [kind.due, dueDate], ['Reference', reference]];
    for (const [label, value] of details) {
      if (!value) continue;
      drawRight(`${label}: ${value}`, right, rightY, fonts.regular, 10);
      rightY -= 14;
    }
    const nextPage = () => {
      page = doc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    };
    let leftY = y - 12;
    const halfWidth = width / 2 - 10;
    // An address block taller than the page carries on at the top of the next one.
    let addressPages = 0;
    const address = (label: string, text: string, boldFirst: boolean) => {
      const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
      if (lines.length === 0) return;
      if (leftY - 27 < margin) { nextPage(); leftY = y - 12; addressPages++; }
      draw(label.toUpperCase(), margin, leftY, fonts.bold, 8, grey);
      leftY -= 14;
      lines.forEach((line, index) => {
        const font = boldFirst && index === 0 ? fonts.bold : fonts.regular;
        for (const part of wrapText(line, font, 10, halfWidth)) {
          if (leftY - 3 < margin) { nextPage(); leftY = y - 12; addressPages++; }
          draw(part, margin, leftY, font, 10);
          leftY -= 13;
        }
      });
      leftY -= 10;
    };
    address(kind.from, from, true);
    address(kind.to, to, true);
    y = (addressPages ? leftY : Math.min(leftY, rightY)) - 14;

    // Table.
    const fontSize = 10;
    const lineHeight = 13;
    const padding = 5;
    const header = () => {
      let x = margin;
      for (const column of columns) {
        if (column.align === 'right') drawRight(column.title, x + column.width, y - 10, fonts.bold, 9);
        else draw(column.title, x, y - 10, fonts.bold, 9);
        x += column.width;
      }
      y -= 16;
      page.drawLine({ start: { x: margin, y }, end: { x: right, y }, thickness: 1, color: rgb(0, 0, 0) });
      y -= padding;
    };
    if (y - 16 - padding - lineHeight - padding < margin) nextPage();
    header();
    // Lines of a row that fit on a page that starts with the table header.
    const linesPerPage = Math.floor((pageHeight - 2 * margin - 16 - 2 * padding) / lineHeight);
    for (const row of rows) {
      const cells = row.map((cell, index) => wrapText(cell, fonts.regular, fontSize, columns[index]!.width - (columns[index]!.align === 'left' ? 8 : 0)));
      const count = Math.max(...cells.map((lines) => lines.length));
      // A row that fits on a page is kept together; a taller one is split across pages.
      const room = () => Math.floor((y - margin - padding) / lineHeight);
      if (room() < Math.min(count, linesPerPage)) { nextPage(); header(); }
      for (let start = 0; start < count;) {
        if (start > 0) { nextPage(); header(); }
        const end = Math.min(count, start + Math.max(1, room()));
        let x = margin;
        cells.forEach((lines, index) => {
          const column = columns[index]!;
          lines.slice(start, end).forEach((line, n) => {
            const baseline = y - 10 - n * lineHeight;
            if (column.align === 'right') drawRight(line, x + column.width, baseline, fonts.regular, fontSize);
            else draw(line, x, baseline, fonts.regular, fontSize);
          });
          x += column.width;
        });
        y -= (end - start) * lineHeight + padding;
        start = end;
      }
      page.drawLine({ start: { x: margin, y }, end: { x: right, y }, thickness: 0.5, color: rgb(0.8, 0.8, 0.8) });
      y -= padding;
    }

    // Totals, kept together on one page.
    if (y - (totals.length * 16 + 10) < margin) nextPage();
    y -= 6;
    for (const [label, value, strong] of totals) {
      const font = strong ? fonts.bold : fonts.regular;
      const size = strong ? 11 : 10;
      drawRight(label, right - 100, y - 11, font, size);
      drawRight(value, right, y - 11, font, size);
      y -= 16;
    }

    const notes = notesText.trim();
    if (notes) {
      const lines = wrapText(notes, fonts.regular, 10, width);
      y -= 14;
      if (y - 14 - Math.min(lines.length, 3) * lineHeight < margin) nextPage();
      draw('NOTES', margin, y - 8, fonts.bold, 8, grey);
      y -= 14;
      for (const line of lines) {
        if (y - lineHeight < margin) nextPage();
        draw(line, margin, y - 10, fonts.regular, 10);
        y -= lineHeight;
      }
    }

    const slug = number.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
    const fileKind = args.kind === 'hours' ? 'invoice' : args.kind === 'credit' ? 'credit-note' : args.kind === 'packing' ? 'packing-slip' : args.kind === 'purchase' ? 'purchase-order' : args.kind === 'expense' ? 'expense-report' : args.kind === 'work' ? 'work-order' : args.kind;
    const data = kind.table === 'packing'
      ? { kind: args.kind, number, items: dataItems, totalQuantity: formatDec(quantityTotal) }
      : {
        kind: args.kind, number, currency, items: dataItems,
        subtotal: plainCents(subtotal), discount: plainCents(discount), tax: plainCents(tax), shipping: plainCents(shipping), total: plainCents(total),
        ...(kind.table === 'expense' ? { byCategory: Object.fromEntries([...categories].map(([name, amount]) => [name || 'Uncategorised', plainCents(amount)])) } : {}),
      };
    const summary = kind.table === 'packing'
      ? `${title}: ${rows.length} lines, total quantity ${formatDec(quantityTotal)}`
      : `${title}: ${rows.length} lines, ${totals.map(([label, value]) => `${label} ${value}`).join(', ')}`;
    return pdfResult(doc, `${fileKind}${slug ? `-${slug}` : ''}.pdf`, data, summary);
  },
};
