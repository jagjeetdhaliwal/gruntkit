import { rgb } from 'pdf-lib';
import type { PDFFont, PDFPage } from 'pdf-lib';
import { ToolError, type Engine } from '../../registry.ts';
import {
  formatDec, formatMinor, lineMinor, minorUnits, nameSlug, numberCell, parseDec, parseHours, splitCells, toMinor, type Dec,
} from './documents.ts';
import { wrapText } from './flow.ts';
import { describeJsonError } from '../data/json-tools.ts';
import { PAPER, assertWinAnsi, embedFamily, fontText, newPdf, pdfResult } from './util.ts';

// A payslip for your own staff. It knows no tax rules: every earning and deduction is typed
// in, and the tool only adds them up, exactly, in whole minor units of the currency.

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

/** An amount in minor units (cents, or yen with `places` 0) as text in one of the usual national styles. */
export function formatMoney(minor: bigint, style: NumberFormat, places = 2): string {
  return styleDecimal(formatMinor(minor, places, false), style);
}

const LINE_FORM = 'one line per item: "description, amount" such as "Basic salary, 3000", or "description, hours @ rate" such as "Overtime, 5.5 h @ 22.125" or "Overtime, 7:30 @ 22.125"; add ", ytd 9000" at the end for a year-to-date figure';
const LINE_SHAPE = '[{"description": "Basic salary", "amount": "3000.00"}, {"description": "Overtime", "hours": 5, "rate": "22.50"}] (each line has an amount, or hours and a rate; "ytd" for a year-to-date figure is optional)';

interface Line { description: string; hours?: string; rate?: Dec; amount: bigint; ytd?: bigint }

/** "5.5 h @ 22.125", "7:30 @ 22.125" or "5.5 hours @ 22.125": hours and rate. */
const HOURS_AT = /^(\d[\d.:]*)\s*(?:h|hrs?|hours?)?\s*@\s*(\S+)$/i;

/** Earnings or deductions, one per line or as a JSON array, with amounts in minor units with `places` decimals. */
function readLines(text: string, label: string, allowEmpty: boolean, places: number): Line[] {
  const Label = `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
  const trimmed = text.trim();
  let records: Record<string, unknown>[];
  if (trimmed === '' || /^[[{]/.test(trimmed)) {
    let parsed: unknown = [];
    if (trimmed !== '') {
      try {
        parsed = JSON.parse(trimmed);
      } catch (error) {
        throw new ToolError(`"${label}" is not valid JSON (${describeJsonError(trimmed) ?? (error as Error).message}); write ${LINE_FORM}, or give a JSON array such as ${LINE_SHAPE}`);
      }
    }
    if (!Array.isArray(parsed) || (!allowEmpty && parsed.length === 0)) throw new ToolError(`"${label}" must not be empty: write ${LINE_FORM}, or give a non-empty JSON array such as ${LINE_SHAPE}`);
    records = parsed.map((item, index) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new ToolError(`${Label} line ${index + 1} must be an object: ${LINE_SHAPE}`);
      return item as Record<string, unknown>;
    });
  } else {
    records = trimmed.split(/\r\n?|\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#')).map((line, index) => {
      const fail = () => new ToolError(`${Label} line ${index + 1} ("${line.length > 50 ? `${line.slice(0, 50)}...` : line}") is not an item; write ${LINE_FORM}`);
      const { cells } = splitCells(line);
      const record: Record<string, unknown> = {};
      const ytd = /^(?:ytd|year to date)\s*:?\s*(.+)$/i.exec(cells.at(-1)!);
      if (ytd && cells.length > 2) {
        record.ytd = numberCell(ytd[1]!);
        if (record.ytd === undefined) throw fail();
        cells.pop();
      }
      if (cells.length < 2) throw fail();
      const last = cells.pop()!;
      const timed = HOURS_AT.exec(last);
      if (timed) {
        record.hours = timed[1];
        record.rate = numberCell(timed[2]!);
        if (record.rate === undefined) throw fail();
      } else {
        record.amount = numberCell(last);
        if (record.amount === undefined || CLOCK.test(String(record.amount))) throw fail();
      }
      record.description = cells.join(', ');
      return record;
    });
  }
  if (records.length > 200) throw new ToolError(`"${label}" has more than 200 lines`);
  const amountOf = (value: unknown, where: string) => toMinor(parseDec(value, where, { maxScale: places, allowNegative: true }), places);
  return records.map((record, index) => {
    const where = `${Label} line ${index + 1}`;
    for (const key of Object.keys(record)) {
      if (!['description', 'amount', 'hours', 'rate', 'ytd'].includes(key)) throw new ToolError(`${where} has an unknown field "${key}"; allowed fields are description, amount, hours, rate, ytd`);
    }
    if (typeof record.description !== 'string' || record.description.trim() === '') throw new ToolError(`${where} needs a "description"`);
    const line: Line = { description: record.description.replace(/\s+/g, ' ').trim(), amount: 0n };
    if (record.hours !== undefined || record.rate !== undefined) {
      if (record.hours === undefined || record.rate === undefined) throw new ToolError(`${where} needs both "hours" and "rate"`);
      // Hours as 7.5 or 7:30; minutes that are not an exact decimal of an hour stay sixtieths.
      const { hours, per, shown } = parseHours(record.hours, `${where}: "hours"`);
      line.hours = shown;
      line.rate = parseDec(record.rate, `${where}: "rate"`);
      line.amount = lineMinor(hours, line.rate, places, per);
      if (record.amount !== undefined) {
        const given = amountOf(record.amount, `${where}: "amount"`);
        if (given !== line.amount) throw new ToolError(`${where}: "amount" ${formatMinor(given, places, false)} does not equal hours x rate (${formatMinor(line.amount, places, false)}); give one or the other`);
      }
    } else {
      if (record.amount === undefined) throw new ToolError(`${where} needs an "amount", or "hours" and "rate"`);
      line.amount = amountOf(record.amount, `${where}: "amount"`);
    }
    if (record.ytd !== undefined) line.ytd = amountOf(record.ytd, `${where}: "ytd"`);
    return line;
  });
}

const CLOCK = /^\d+:\d\d$/;

/** The sum of the year-to-date figures, when every line has one. */
const ytdTotal = (lines: Line[]): bigint | undefined =>
  lines.every((line) => line.ytd !== undefined) ? lines.reduce((sum, line) => sum + line.ytd!, 0n) : undefined;

export const payslip: Engine = {
  id: 'payslip',
  outputsFiles: true,
  params: {
    input: { type: 'text', label: 'Earnings', description: `Earnings, ${LINE_FORM}. A JSON array such as ${LINE_SHAPE} is also accepted.`, required: true },
    deductions: { type: 'text', label: 'Deductions', description: 'Deductions (tax, pension, insurance, advances...) with the amounts you have worked out, one per line in the same form, such as "Income tax, 412.40, ytd 1237.20".', default: '' },
    employer: { type: 'text', description: 'Employer name and address, one line per row; the first line is printed bold.', default: '' },
    employee: { type: 'text', description: 'Employee name and address, one line per row; the first line is printed bold and used in the file name.', default: '' },
    details: { type: 'text', description: 'Other details, one "Label: value" per line, such as "Employee no.: 42", "Tax code: 1257L" or "PAN: ABCDE1234F".', default: '' },
    payPeriod: { type: 'string', description: 'Pay period, printed as given, such as "March 2026".', default: '' },
    payDate: { type: 'string', description: 'Pay date, printed as given (the tool never reads the clock).', default: '' },
    currency: { type: 'string', description: 'Currency code or symbol shown beside the totals, such as GBP, EUR, INR or $. Amounts use the currency\'s decimals: none for JPY and KRW, 3 for BHD, KWD, OMR, JOD and TND, otherwise 2.', default: 'USD' },
    numberFormat: { type: 'enum', values: NUMBER_FORMATS, description: 'How amounts are written: thousands separator and decimal mark (1,23,456.78 groups the Indian way).', default: '1,234.56' },
    notes: { type: 'text', description: 'Notes printed at the end, such as the bank account the pay went to.', default: '' },
    pageSize: { type: 'enum', values: ['a4', 'letter'], description: 'Paper size.', default: 'a4' },
    title: { type: 'string', description: 'Heading printed at the top (up to 40 characters), such as SALARY SLIP or PAY STATEMENT.', default: 'PAYSLIP' },
  },
  async run(args) {
    const style = args.numberFormat as NumberFormat;
    const places = minorUnits(String(args.currency ?? ''));
    const money = (minor: bigint) => formatMoney(minor, style, places);
    const plain = (minor: bigint) => formatMinor(minor, places, false);
    const title = String(args.title).replace(/\s+/g, ' ').trim() || 'PAYSLIP';
    if (title.length > 40) throw new ToolError('"title" must be 40 characters or fewer');
    const earnings = readLines(String(args.input ?? ''), 'earnings', false, places);
    const deductions = readLines(String(args.deductions ?? ''), 'deductions', true, places);
    const gross = earnings.reduce((sum, line) => sum + line.amount, 0n);
    const deducted = deductions.reduce((sum, line) => sum + line.amount, 0n);
    const net = gross - deducted;
    // Negative pay is almost always a typing error (a minus sign, or a deduction typed too large).
    if (gross < 0n) throw new ToolError(`The earnings add up to ${plain(gross)}: gross pay cannot be negative; check the amounts`);
    if (net < 0n) throw new ToolError(`The deductions (${plain(deducted)}) are more than the gross pay (${plain(gross)}), so net pay would be negative; check the amounts`);
    const grossYtd = ytdTotal(earnings);
    const deductedYtd = deductions.length ? ytdTotal(deductions) : 0n;
    const netYtd = grossYtd !== undefined && deductedYtd !== undefined && earnings.concat(deductions).some((line) => line.ytd !== undefined) ? grossYtd - deductedYtd : undefined;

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
    const table = (heading: string, lines: Line[], totalLabel: string, total: bigint, totalYtd: bigint | undefined) => {
      const timed = lines.some((line) => line.hours);
      const ytd = lines.some((line) => line.ytd !== undefined);
      const columns: { title: string; width: number; align: 'left' | 'right'; cell: (line: Line) => string }[] = [];
      const fixed = (timed ? 140 : 0) + (ytd ? 90 : 0) + 90;
      columns.push({ title: heading, width: width - fixed, align: 'left', cell: (line) => line.description });
      if (timed) {
        columns.push({ title: 'Hours', width: 60, align: 'right', cell: (line) => (line.hours ? styleDecimal(line.hours, style) : '') });
        columns.push({ title: 'Rate', width: 80, align: 'right', cell: (line) => (line.rate ? styleDecimal(formatDec(line.rate, places), style) : '') });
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
      // With a year-to-date column, its total sits under it and the label moves left of it.
      const showYtd = ytd && totalYtd !== undefined;
      drawRight(totalLabel, right - (showYtd ? 190 : 100), y - 11, fonts.bold, 10);
      if (showYtd) drawRight(money(totalYtd), right - 90, y - 11, fonts.bold, 10);
      drawRight(money(total), right, y - 11, fonts.bold, 10);
      y -= 34;
    };
    table('Earnings', earnings, 'Gross pay', gross, grossYtd);
    if (deductions.length) table('Deductions', deductions, 'Total deductions', deducted, deductedYtd);

    // Net pay, in a band of its own.
    if (y - 30 < margin) nextPage();
    page.drawRectangle({ x: margin, y: y - 26, width, height: 26, color: rgb(0.93, 0.93, 0.93) });
    draw('NET PAY', margin + 10, y - 17, fonts.bold, 11);
    drawRight(`${money(net)}${currency ? ` ${currency}` : ''}`, right - 10, y - 17, fonts.bold, 12);
    if (netYtd !== undefined) drawRight(`Year to date: ${money(netYtd)}`, right - 150, y - 17, fonts.regular, 9);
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

    // The file is named after the employee and the period, so two payslips in a month do not collide.
    const period = payPeriod.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
    const person = nameSlug(employee.split('\n').map((line) => line.trim()).find(Boolean) ?? '');
    const slug = [person, period].filter(Boolean).join('-');
    const asData = (line: Line) => ({
      description: line.description,
      ...(line.hours ? { hours: line.hours, rate: formatDec(line.rate!, places) } : {}),
      amount: plain(line.amount),
      ...(line.ytd === undefined ? {} : { ytd: plain(line.ytd) }),
    });
    const ytdData = {
      ...(grossYtd === undefined || !earnings.some((line) => line.ytd !== undefined) ? {} : { grossYtd: plain(grossYtd) }),
      ...(deductedYtd === undefined || !deductions.some((line) => line.ytd !== undefined) ? {} : { totalDeductionsYtd: plain(deductedYtd) }),
      ...(netYtd === undefined ? {} : { netYtd: plain(netYtd) }),
    };
    const data = { currency, earnings: earnings.map(asData), deductions: deductions.map(asData), gross: plain(gross), totalDeductions: plain(deducted), net: plain(net), ...ytdData };
    const summary = `${title}: gross pay ${money(gross)}, deductions ${money(deducted)}, net pay ${money(net)}${currency ? ` ${currency}` : ''}`;
    // A heading of one's own (PAY STUB, SALARY SLIP) names the file.
    const fileKind = title.toUpperCase() !== 'PAYSLIP' && nameSlug(title) ? nameSlug(title) : 'payslip';
    return pdfResult(doc, `${fileKind}${slug ? `-${slug}` : ''}.pdf`, data, summary);
  },
};
