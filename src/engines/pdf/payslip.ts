import { rgb } from 'pdf-lib';
import type { PDFFont, PDFPage } from 'pdf-lib';
import { ToolError, type Engine } from '../../registry.ts';
import { lineCents, parseDec, toCents, type Dec, formatDec } from './documents.ts';
import { wrapText } from './flow.ts';
import { PAPER, assertWinAnsi, embedFamily, fontText, newPdf, pdfResult } from './util.ts';

// A payslip for your own staff. It knows no tax rules: every earning and deduction is typed
// in, and the tool only adds them up, exactly, in whole cents.

export const NUMBER_FORMATS = ['1,234.56', '1.234,56', '1 234,56', '1,23,456.78', '1234.56'] as const;
type NumberFormat = (typeof NUMBER_FORMATS)[number];

/** A plain decimal such as -1234567.5 written in one of the usual national styles. */
export function styleDecimal(text: string, style: NumberFormat): string {
  const negative = text.startsWith('-');
  const [whole = '', fraction] = (negative ? text.slice(1) : text).split('.');
  let grouped: string;
  if (style === '1,23,456.78') grouped = whole.length <= 3 ? whole : `${whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${whole.slice(-3)}`;
  else if (style === '1234.56') grouped = whole;
  else grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, style === '1.234,56' ? '.' : style === '1 234,56' ? ' ' : ',');
  const point = style === '1.234,56' || style === '1 234,56' ? ',' : '.';
  return `${negative ? '-' : ''}${grouped}${fraction === undefined ? '' : `${point}${fraction}`}`;
}

/** Cents as text in one of the usual national styles. */
export function formatMoney(cents: bigint, style: NumberFormat): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  return styleDecimal(`${negative ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`, style);
}

const plain = (cents: bigint) => formatMoney(cents, '1234.56');

const LINE_SHAPE = '[{"description": "Basic salary", "amount": "3000.00"}, {"description": "Overtime", "hours": 5, "rate": "22.50"}] (each line has an amount, or hours and a rate; "ytd" for a year-to-date figure is optional)';

interface Line { description: string; hours?: Dec; rate?: Dec; amount: bigint; ytd?: bigint }

function readLines(text: string, label: string, allowEmpty: boolean): Line[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new ToolError(`"${label}" is not valid JSON (${(error as Error).message}); expected ${LINE_SHAPE}`);
  }
  if (!Array.isArray(parsed) || (!allowEmpty && parsed.length === 0)) throw new ToolError(`"${label}" must be a ${allowEmpty ? '' : 'non-empty '}JSON array: ${LINE_SHAPE}`);
  if (parsed.length > 200) throw new ToolError(`"${label}" has more than 200 lines`);
  return parsed.map((item, index) => {
    const where = `${label} line ${index + 1}`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new ToolError(`${where} must be an object: ${LINE_SHAPE}`);
    const record = item as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!['description', 'amount', 'hours', 'rate', 'ytd'].includes(key)) throw new ToolError(`${where} has an unknown field "${key}"; allowed fields are description, amount, hours, rate, ytd`);
    }
    if (typeof record.description !== 'string' || record.description.trim() === '') throw new ToolError(`${where} needs a "description"`);
    const line: Line = { description: record.description.replace(/\s+/g, ' ').trim(), amount: 0n };
    if (record.hours !== undefined || record.rate !== undefined) {
      if (record.hours === undefined || record.rate === undefined) throw new ToolError(`${where} needs both "hours" and "rate"`);
      line.hours = parseDec(record.hours, `${where}: "hours"`);
      line.rate = parseDec(record.rate, `${where}: "rate"`);
      line.amount = lineCents(line.hours, line.rate);
      if (record.amount !== undefined) {
        const given = toCents(parseDec(record.amount, `${where}: "amount"`, { maxScale: 2, allowNegative: true }));
        if (given !== line.amount) throw new ToolError(`${where}: "amount" ${plain(given)} does not equal hours x rate (${plain(line.amount)}); give one or the other`);
      }
    } else {
      if (record.amount === undefined) throw new ToolError(`${where} needs an "amount", or "hours" and "rate"`);
      line.amount = toCents(parseDec(record.amount, `${where}: "amount"`, { maxScale: 2, allowNegative: true }));
    }
    if (record.ytd !== undefined) line.ytd = toCents(parseDec(record.ytd, `${where}: "ytd"`, { maxScale: 2, allowNegative: true }));
    return line;
  });
}

export const payslip: Engine = {
  id: 'payslip',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: `Earnings as a JSON array, such as ${LINE_SHAPE}. Amounts may be JSON numbers or decimal strings; strings are read exactly.`, required: true },
    deductions: { type: 'text', description: 'Deductions (tax, pension, insurance, advances...) as a JSON array of the same shape, with the amounts you have worked out.', default: '[]' },
    employer: { type: 'text', description: 'Employer name and address, one line per row; the first line is printed bold.', default: '' },
    employee: { type: 'text', description: 'Employee name and address, one line per row; the first line is printed bold.', default: '' },
    details: { type: 'text', description: 'Other details, one "Label: value" per line, such as "Employee no.: 42", "Tax code: 1257L" or "PAN: ABCDE1234F".', default: '' },
    payPeriod: { type: 'string', description: 'Pay period, printed as given, such as "March 2026".', default: '' },
    payDate: { type: 'string', description: 'Pay date, printed as given (the tool never reads the clock).', default: '' },
    currency: { type: 'string', description: 'Currency code or symbol shown beside the totals, such as GBP, EUR, INR or $.', default: 'USD' },
    numberFormat: { type: 'enum', values: NUMBER_FORMATS, description: 'How amounts are written: thousands separator and decimal mark (1,23,456.78 groups the Indian way).', default: '1,234.56' },
    notes: { type: 'text', description: 'Notes printed at the end, such as the bank account the pay went to.', default: '' },
    pageSize: { type: 'enum', values: ['a4', 'letter'], description: 'Paper size.', default: 'a4' },
    title: { type: 'string', description: 'Heading printed at the top (up to 40 characters), such as SALARY SLIP or PAY STATEMENT.', default: 'PAYSLIP' },
  },
  async run(args) {
    const style = args.numberFormat as NumberFormat;
    const money = (cents: bigint) => formatMoney(cents, style);
    const title = String(args.title).replace(/\s+/g, ' ').trim() || 'PAYSLIP';
    if (title.length > 40) throw new ToolError('"title" must be 40 characters or fewer');
    const earnings = readLines(args.input, 'earnings', false);
    const deductions = readLines(args.deductions, 'deductions', true);
    const gross = earnings.reduce((sum, line) => sum + line.amount, 0n);
    const deducted = deductions.reduce((sum, line) => sum + line.amount, 0n);
    const net = gross - deducted;

    // Every piece of text is checked against the font, field by field, before anything is drawn.
    const doc = await newPdf();
    const fonts = embedFamily(doc, 'helvetica');
    const field = (name: string, multiLine = false) => fontText(fonts.regular, args[name], `"${name}" field`, multiLine);
    const employer = field('employer', true);
    const employee = field('employee', true);
    const detailsText = field('details', true);
    const payPeriod = field('payPeriod');
    const payDate = field('payDate');
    const currency = field('currency');
    const notesText = field('notes', true);
    fontText(fonts.bold, title, '"title" field');
    for (const [label, lines] of [['earnings', earnings], ['deductions', deductions]] as const) {
      lines.forEach((line, index) => { line.description = fontText(fonts.regular, line.description, `"description" of ${label} line ${index + 1}`); });
    }
    assertWinAnsi(fonts.regular, money(-123456789n), 'number format');
    const details = detailsText.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
      const at = line.indexOf(':');
      return at < 0 ? ['', line] as const : [line.slice(0, at).trim(), line.slice(at + 1).trim()] as const;
    });

    doc.setTitle(`${title.charAt(0)}${title.slice(1).toLowerCase()}${payPeriod ? ` ${payPeriod}` : ''}`);

    const [pageWidth, pageHeight] = PAPER[args.pageSize as string]!;
    const margin = 50;
    const right = pageWidth - margin;
    const width = right - margin;
    const grey = rgb(0.4, 0.4, 0.4);
    const black = rgb(0, 0, 0);
    let page: PDFPage = doc.addPage([pageWidth, pageHeight]);
    let y = pageHeight - margin;
    const draw = (text: string, x: number, baseline: number, font: PDFFont, size: number, color = black) => {
      if (text !== '') page.drawText(text, { x, y: baseline, font, size, color });
    };
    const drawRight = (text: string, edge: number, baseline: number, font: PDFFont, size: number, color = black) =>
      draw(text, edge - font.widthOfTextAtSize(text, size), baseline, font, size, color);
    const nextPage = () => {
      page = doc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    };

    // Heading: employer on the left; title, period and date on the right.
    drawRight(title, right, y - 20, fonts.bold, 20);
    let rightY = y - 44;
    for (const [label, value] of [['Pay period', payPeriod], ['Pay date', payDate]] as const) {
      if (!value) continue;
      drawRight(`${label}: ${value}`, right, rightY, fonts.regular, 10);
      rightY -= 14;
    }
    const half = width / 2 - 10;
    const block = (x: number, startY: number, label: string, text: string): number => {
      const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
      if (lines.length === 0) return startY;
      let at = startY;
      draw(label.toUpperCase(), x, at, fonts.bold, 8, grey);
      at -= 14;
      lines.forEach((line, index) => {
        const font = index === 0 ? fonts.bold : fonts.regular;
        for (const part of wrapText(line, font, 10, half)) {
          draw(part, x, at, font, 10);
          at -= 13;
        }
      });
      return at - 10;
    };
    const leftY = block(margin, y - 12, 'Employer', employer);
    y = Math.min(leftY, rightY) - 6;
    const employeeY = block(margin, y, 'Employee', employee);
    let detailY = y;
    if (details.length) {
      const x = margin + width / 2 + 10;
      draw('DETAILS', x, detailY, fonts.bold, 8, grey);
      detailY -= 14;
      for (const [label, value] of details) {
        for (const part of wrapText(label ? `${label}: ${value}` : value, fonts.regular, 10, half)) {
          draw(part, x, detailY, fonts.regular, 10);
          detailY -= 13;
        }
      }
      detailY -= 10;
    }
    y = Math.min(employeeY, detailY) - 8;

    // The two tables.
    const table = (heading: string, lines: Line[], totalLabel: string, total: bigint) => {
      const timed = lines.some((line) => line.hours);
      const ytd = lines.some((line) => line.ytd !== undefined);
      const columns: { title: string; width: number; align: 'left' | 'right'; cell: (line: Line) => string }[] = [];
      const fixed = (timed ? 140 : 0) + (ytd ? 90 : 0) + 90;
      columns.push({ title: heading, width: width - fixed, align: 'left', cell: (line) => line.description });
      if (timed) {
        columns.push({ title: 'Hours', width: 60, align: 'right', cell: (line) => (line.hours ? styleDecimal(formatDec(line.hours), style) : '') });
        columns.push({ title: 'Rate', width: 80, align: 'right', cell: (line) => (line.rate ? styleDecimal(formatDec(line.rate, 2), style) : '') });
      }
      if (ytd) columns.push({ title: 'Year to date', width: 90, align: 'right', cell: (line) => (line.ytd === undefined ? '' : money(line.ytd)) });
      columns.push({ title: 'Amount', width: 90, align: 'right', cell: (line) => money(line.amount) });
      const header = () => {
        let x = margin;
        for (const column of columns) {
          if (column.align === 'right') drawRight(column.title, x + column.width, y - 10, fonts.bold, 9);
          else draw(column.title, x, y - 10, fonts.bold, 9);
          x += column.width;
        }
        y -= 16;
        page.drawLine({ start: { x: margin, y }, end: { x: right, y }, thickness: 1, color: black });
        y -= 5;
      };
      if (y - 60 < margin) nextPage();
      header();
      for (const line of lines) {
        const cells = columns.map((column) => wrapText(column.cell(line), fonts.regular, 10, column.width - (column.align === 'left' ? 8 : 0)));
        const height = Math.max(...cells.map((wrapped) => wrapped.length)) * 13 + 5;
        if (y - height < margin) { nextPage(); header(); }
        let x = margin;
        cells.forEach((wrapped, index) => {
          const column = columns[index]!;
          wrapped.forEach((text, n) => {
            if (column.align === 'right') drawRight(text, x + column.width, y - 10 - n * 13, fonts.regular, 10);
            else draw(text, x, y - 10 - n * 13, fonts.regular, 10);
          });
          x += column.width;
        });
        y -= height;
        page.drawLine({ start: { x: margin, y }, end: { x: right, y }, thickness: 0.5, color: rgb(0.8, 0.8, 0.8) });
        y -= 5;
      }
      if (y - 20 < margin) nextPage();
      drawRight(totalLabel, right - 100, y - 11, fonts.bold, 10);
      drawRight(money(total), right, y - 11, fonts.bold, 10);
      y -= 34;
    };
    table('Earnings', earnings, 'Gross pay', gross);
    if (deductions.length) table('Deductions', deductions, 'Total deductions', deducted);

    // Net pay, in a band of its own.
    if (y - 30 < margin) nextPage();
    page.drawRectangle({ x: margin, y: y - 26, width, height: 26, color: rgb(0.93, 0.93, 0.93) });
    draw('NET PAY', margin + 10, y - 17, fonts.bold, 11);
    drawRight(`${money(net)}${currency ? ` ${currency}` : ''}`, right - 10, y - 17, fonts.bold, 12);
    y -= 40;

    const notes = notesText.trim();
    if (notes) {
      const lines = wrapText(notes, fonts.regular, 10, width);
      if (y - 14 - Math.min(lines.length, 3) * 13 < margin) nextPage();
      draw('NOTES', margin, y - 8, fonts.bold, 8, grey);
      y -= 14;
      for (const line of lines) {
        if (y - 13 < margin) nextPage();
        draw(line, margin, y - 10, fonts.regular, 10);
        y -= 13;
      }
    }

    const slug = payPeriod.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
    const asData = (line: Line) => ({
      description: line.description,
      ...(line.hours ? { hours: formatDec(line.hours), rate: formatDec(line.rate!, 2) } : {}),
      amount: plain(line.amount),
      ...(line.ytd === undefined ? {} : { ytd: plain(line.ytd) }),
    });
    const data = { currency, earnings: earnings.map(asData), deductions: deductions.map(asData), gross: plain(gross), totalDeductions: plain(deducted), net: plain(net) };
    const summary = `${title}: gross pay ${money(gross)}, deductions ${money(deducted)}, net pay ${money(net)}${currency ? ` ${currency}` : ''}`;
    return pdfResult(doc, `payslip${slug ? `-${slug}` : ''}.pdf`, data, summary);
  },
};
