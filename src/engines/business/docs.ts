// Business paperwork: a letterhead PDF, a statement of account with ageing, a payment reminder
// letter and an offer letter. The letters are plain text, ready to paste into an email or onto
// letterhead; nothing reads the clock, so every date is the one you type.
import { rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { Platform } from '../../platform.ts';
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { need } from '../calc/util.ts';
import { readColor } from '../design/colorkit.ts';
import { formatMinor, minorUnits, nameSlug, parseDec, toMinor } from '../pdf/documents.ts';
import { wrapText } from '../pdf/flow.ts';
import { FONT_FAMILIES, PAPER, assertWinAnsi, embedFamily, embedImage, newPdf, pdfResult, type FontFamily } from '../pdf/util.ts';
import { cents, money, num } from '../money/fixed.ts';
import { amountText, dayNumber, fields, isoDay, lines } from './shared.ts';

const colour = (text: string, label: string) => {
  const c = readColor(text, label);
  return rgb(c.r / 255, c.g / 255, c.b / 255);
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "5 October 2026" from a day number. */
const longDate = (day: number) => { const d = isoDay(day).split('-').map(Number); return `${d[2]} ${MONTHS[d[1]! - 1]} ${d[0]}`; };

const textOf = (value: unknown) => String(value ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').trim();
/** A one-line field: line breaks become spaces, since a PDF text line cannot hold one. */
const lineOf = (value: unknown) => textOf(value).replace(/\s*\n\s*/g, ' ');

// ----- letterhead -----

export const letterhead: Engine = {
  id: 'business-letterhead',
  outputsFiles: true,
  params: {
    company: { type: 'string', required: true, description: 'Company or trading name, printed large at the top.' },
    tagline: { type: 'string', default: '', description: 'A short line under the name.' },
    address: { type: 'text', default: '', description: 'Postal address, one line per row.' },
    phone: { type: 'string', default: '', description: 'Phone number.' },
    email: { type: 'string', default: '', description: 'Email address.' },
    website: { type: 'string', default: '', description: 'Website.' },
    footer: { type: 'text', default: '', description: 'Small print at the foot of the page, such as "Registered in England and Wales no. 01234567. VAT no. GB123456789."' },
    logo: { type: 'file', accept: ['image/*'], description: 'Optional logo (PNG or JPEG), drawn up to 60 points tall.' },
    body: { type: 'text', default: '', description: 'Optional letter text to set on the letterhead; leave empty for a blank sheet to print on or use as a PDF background.' },
    layout: { type: 'enum', values: ['left', 'centred', 'right'], default: 'left', description: 'Where the name and details sit at the top.' },
    accent: { type: 'string', default: '#1e3a8a', description: 'Colour of the name and the rule under the heading.' },
    font: { type: 'enum', values: FONT_FAMILIES, default: 'helvetica', description: 'Typeface (a PDF standard font, so nothing is embedded).' },
    paper: { type: 'enum', values: ['a4', 'letter'], default: 'a4', description: 'Paper size.' },
  },
  async run(args, platform: Platform) {
    const company = lineOf(args.company);
    need(company, 'Give the company name');
    const doc = await newPdf();
    const fonts = embedFamily(doc, args.font as FontFamily);
    const contact = [lineOf(args.phone), lineOf(args.email), lineOf(args.website)].filter(Boolean).join('   ·   ');
    const address = textOf(args.address).split('\n').map((l) => l.trim()).filter(Boolean);
    const tagline = lineOf(args.tagline);
    const footer = lineOf(args.footer);
    const body = textOf(args.body);
    assertWinAnsi(fonts.regular, [company, tagline, contact, ...address, footer, body].join('\n'), 'letterhead text');
    const accent = colour(args.accent, 'accent');
    const grey = rgb(0.33, 0.33, 0.36);
    const [width, height] = PAPER[args.paper as string]!;
    const margin = 56;
    const room = width - margin * 2;
    let page: PDFPage = doc.addPage([width, height]);
    const place = (text: string, font: PDFFont, size: number, y: number, color = grey) => {
      const w = font.widthOfTextAtSize(text, size);
      const x = args.layout === 'centred' ? (width - w) / 2 : args.layout === 'right' ? width - margin - w : margin;
      page.drawText(text, { x, y, font, size, color });
    };
    let y = height - margin;
    const logo = args.logo as FileData | undefined;
    if (logo) {
      const image = await embedImage(doc, logo, platform);
      const scale = Math.min(60 / image.height, 160 / image.width);
      const w = image.width * scale;
      const h = image.height * scale;
      const x = args.layout === 'centred' ? (width - w) / 2 : args.layout === 'right' ? width - margin - w : margin;
      page.drawImage(image, { x, y: y - h, width: w, height: h });
      y -= h + 14;
    }
    let size = 22;
    while (size > 12 && fonts.bold.widthOfTextAtSize(company, size) > room) size--;
    place(company, fonts.bold, size, y - size, accent);
    y -= size + 6;
    if (tagline) { place(tagline, fonts.italic, 10, y - 10); y -= 14; }
    for (const line of [...address, ...(contact ? [contact] : [])]) {
      for (const part of wrapText(line, fonts.regular, 9, room)) { place(part, fonts.regular, 9, y - 9); y -= 12; }
    }
    y -= 6;
    page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 1.2, color: accent });
    y -= 30;
    const footerLines = footer ? wrapText(footer, fonts.regular, 7.5, room) : [];
    const bottom = margin + footerLines.length * 10 + (footerLines.length ? 12 : 0);
    const drawFooter = () => {
      footerLines.forEach((line, i) => {
        const w = fonts.regular.widthOfTextAtSize(line, 7.5);
        page.drawText(line, { x: (width - w) / 2, y: margin + (footerLines.length - 1 - i) * 10, font: fonts.regular, size: 7.5, color: grey });
      });
    };
    drawFooter();
    let pages = 1;
    if (body) {
      const wrapped = wrapText(body, fonts.regular, 11, room);
      // The sign-off ("Yours sincerely,") and the lines after it, such as the signer's name, stay on one page.
      const closing = wrapped.findLastIndex((line) => /^(yours (sincerely|faithfully|truly)|kind regards|best regards|warm regards|regards|best wishes|many thanks|with thanks|sincerely)\b/i.test(line.trim()));
      const keep = closing >= 0 && wrapped.length - closing <= 10 ? closing : -1;
      for (const [index, line] of wrapped.entries()) {
        if (y - 11 < bottom || (index === keep && y - 11 - (wrapped.length - 1 - index) * 15 < bottom)) {
          page = doc.addPage([width, height]);
          pages++;
          drawFooter();
          y = height - margin;
        }
        if (line) page.drawText(line, { x: margin, y: y - 11, font: fonts.regular, size: 11, color: rgb(0, 0, 0) });
        y -= 15;
      }
    }
    doc.setTitle(`${company} letterhead`);
    // Letters such as ø and é become plain letters, and a long name is cut at a word.
    const slug = nameSlug(company) || 'company';
    return pdfResult(doc, `${slug}-letterhead.pdf`, { company, withBody: Boolean(body) }, `Letterhead for ${company}, ${pages} page${pages === 1 ? '' : 's'}. To put it under an existing letter, use it as the background with pdf-overlay.`);
  },
};

// ----- statement of account -----

interface Entry { date: number; reference: string; kind: 'invoice' | 'payment' | 'credit'; amount: bigint; due: number }

const BUCKETS = ['current', '1-30 days', '31-60 days', '61-90 days', 'over 90 days'] as const;
const bucketOf = (daysLate: number) => (daysLate <= 0 ? 0 : daysLate <= 30 ? 1 : daysLate <= 60 ? 2 : daysLate <= 90 ? 3 : 4);

export const statementOfAccount: Engine = {
  id: 'business-statement',
  outputsFiles: true,
  params: {
    transactions: { type: 'text', required: true, description: 'One line per item, oldest first: "date, reference, invoice|payment|credit, amount[, due date]", such as "2026-09-05, INV-102, invoice, 750.50". Invoices without a due date are due after termsDays.' },
    statementDate: { type: 'string', required: true, description: 'Date of the statement, YYYY-MM-DD; invoices are aged to this date.' },
    termsDays: { type: 'number', default: 30, description: 'Days from the invoice date to its due date, when a line gives none.' },
    from: { type: 'text', default: '', description: 'Your business name and address, one line per row.' },
    to: { type: 'text', default: '', description: 'The customer\'s name and address.' },
    accountNumber: { type: 'string', default: '', description: 'The customer\'s account number.' },
    currency: { type: 'string', default: 'GBP', description: 'Currency code shown with the balance.' },
    notes: { type: 'text', default: '', description: 'Payment details or a note printed at the end.' },
    paper: { type: 'enum', values: ['a4', 'letter'], default: 'a4', description: 'Paper size.' },
  },
  async run(args) {
    const asOf = dayNumber(args.statementDate, 'statementDate');
    need(Number.isInteger(args.termsDays) && args.termsDays >= 0 && args.termsDays <= 365, '"termsDays" must be a whole number from 0 to 365');
    const entries: Entry[] = lines(args.transactions).map(({ line, at }) => {
      const parts = fields(line);
      need(parts.length === 4 || parts.length === 5, `Line ${at} ("${line.slice(0, 40)}") must be "date, reference, invoice|payment|credit, amount[, due date]"`);
      const kind = parts[2]!.toLowerCase();
      need(kind === 'invoice' || kind === 'payment' || kind === 'credit', `Line ${at}: the type must be invoice, payment or credit`);
      const date = dayNumber(parts[0], `line ${at} date`);
      const amount = cents(amountText(parts[3]!, `Line ${at} amount`), `line ${at} amount`);
      need(amount > 0n, `Line ${at}: the amount must be above 0 (payments and credits are taken off)`);
      need(kind === 'invoice' || !parts[4], `Line ${at}: only invoices have a due date`);
      const due = parts[4] ? dayNumber(parts[4], `line ${at} due date`) : date + args.termsDays;
      need(due >= date, `Line ${at}: the due date ${isoDay(due)} is before the invoice date ${isoDay(date)}`);
      return { date, reference: parts[1]!, kind: kind as Entry['kind'], amount, due };
    });
    need(entries.length > 0, 'List at least one transaction');
    need(entries.every((e) => e.date <= asOf), 'Every transaction must be dated on or before the statement date');
    // Payments and credits settle the oldest invoices first.
    const open = entries.filter((e) => e.kind === 'invoice').map((e) => ({ ...e, left: e.amount })).sort((a, b) => a.due - b.due || a.date - b.date);
    let unapplied = entries.filter((e) => e.kind !== 'invoice').reduce((sum, e) => sum + e.amount, 0n);
    for (const invoice of open) {
      const take = unapplied < invoice.left ? unapplied : invoice.left;
      invoice.left -= take;
      unapplied -= take;
    }
    const ageing = BUCKETS.map(() => 0n);
    for (const invoice of open) if (invoice.left > 0n) ageing[bucketOf(asOf - invoice.due)]! += invoice.left;
    let running = 0n;
    const rows = entries.map((e) => {
      running += e.kind === 'invoice' ? e.amount : -e.amount;
      return [isoDay(e.date), e.reference, e.kind, e.kind === 'invoice' ? money(e.amount) : '', e.kind === 'invoice' ? '' : money(e.amount), money(running)];
    });
    const balance = running;
    const currency = textOf(args.currency);
    const overdue = ageing.slice(1).reduce((sum, a) => sum + a, 0n);

    const doc = await newPdf();
    const fonts = embedFamily(doc, 'helvetica');
    assertWinAnsi(fonts.regular, [args.from, args.to, args.accountNumber, currency, args.notes, ...rows.flat()].map(textOf).join('\n'), 'statement text');
    const [width, height] = PAPER[args.paper as string]!;
    const margin = 50;
    let page = doc.addPage([width, height]);
    let y = height - margin;
    const draw = (text: string, x: number, at: number, font = fonts.regular, size = 9.5) => { if (text) page.drawText(text, { x, y: at, font, size }); };
    const right = (text: string, edge: number, at: number, font = fonts.regular, size = 9.5) => draw(text, edge - font.widthOfTextAtSize(text, size), at, font, size);
    right('STATEMENT OF ACCOUNT', width - margin, y - 18, fonts.bold, 18);
    right(`Date: ${isoDay(asOf)}`, width - margin, y - 36);
    if (textOf(args.accountNumber)) right(`Account: ${textOf(args.accountNumber)}`, width - margin, y - 49);
    let left = y - 10;
    for (const [label, block] of [['FROM', args.from], ['TO', args.to]] as const) {
      const rowsOf = textOf(block).split('\n').filter(Boolean);
      if (!rowsOf.length) continue;
      draw(label, margin, left, fonts.bold, 7.5);
      left -= 12;
      rowsOf.forEach((line, i) => { draw(line, margin, left, i ? fonts.regular : fonts.bold, 9.5); left -= 12; });
      left -= 8;
    }
    y = Math.min(left, y - 62) - 10;
    const cols: [string, number, 'l' | 'r'][] = [['Date', 70, 'l'], ['Reference', 130, 'l'], ['Type', 70, 'l'], ['Charges', 80, 'r'], ['Credits', 80, 'r'], ['Balance', width - margin * 2 - 430, 'r']];
    const rowLine = (cells: string[], font = fonts.regular) => {
      if (y < margin + 20) { page = doc.addPage([width, height]); y = height - margin; }
      let x = margin;
      cells.forEach((cell, i) => {
        const [, w, align] = cols[i]!;
        if (align === 'r') right(cell, x + w, y - 10, font); else draw(cell.slice(0, 28), x, y - 10, font);
        x += w;
      });
      y -= 15;
    };
    rowLine(cols.map((c) => c[0]), fonts.bold);
    page.drawLine({ start: { x: margin, y: y + 2 }, end: { x: width - margin, y: y + 2 }, thickness: 0.8 });
    for (const row of rows) rowLine(row);
    y -= 8;
    const room = (needed: number) => { if (y - needed < margin) { page = doc.addPage([width, height]); y = height - margin; } };
    room(110);
    // A negative balance is money the customer has paid in advance: say "credit balance", not "balance due -300".
    const inCredit = balance < 0n;
    const cur = currency ? ` (${currency})` : '';
    right(inCredit ? `Credit balance${cur}: ${money(-balance)}` : `Balance due${cur}: ${money(balance)}`, width - margin, y - 12, fonts.bold, 11);
    y -= 16;
    if (overdue > 0n) { right(`of which overdue: ${money(overdue)}`, width - margin, y - 12); y -= 14; }
    y -= 18;
    draw('AGEING (DAYS PAST DUE)', margin, y, fonts.bold, 7.5);
    y -= 14;
    const bucketWidth = (width - margin * 2) / BUCKETS.length;
    BUCKETS.forEach((label, i) => {
      right(label, margin + bucketWidth * (i + 1), y, fonts.bold, 8.5);
      right(money(ageing[i]!), margin + bucketWidth * (i + 1), y - 13, fonts.regular, 9.5);
    });
    y -= 34;
    // The open invoices, with their due dates, so the customer can see what is late.
    const openRows = open.filter((o) => o.left > 0n);
    if (openRows.length) {
      room(45);
      draw('OPEN INVOICES', margin, y, fonts.bold, 7.5);
      y -= 6;
      const openCols: [string, number, 'l' | 'r'][] = [['Reference', 160, 'l'], ['Due', 90, 'l'], ['Days overdue', 100, 'r'], ['Outstanding', width - margin * 2 - 350, 'r']];
      const openLine = (cells: string[], font = fonts.regular) => {
        room(20);
        let x = margin;
        cells.forEach((cell, i) => {
          const [, w, align] = openCols[i]!;
          if (align === 'r') right(cell, x + w, y - 10, font); else draw(cell.slice(0, 28), x, y - 10, font);
          x += w;
        });
        y -= 15;
      };
      openLine(openCols.map((c) => c[0]), fonts.bold);
      for (const o of openRows) openLine([o.reference, isoDay(o.due), String(Math.max(0, asOf - o.due)), money(o.left)]);
      y -= 12;
    }
    const notes = textOf(args.notes);
    if (notes) for (const line of wrapText(notes, fonts.regular, 9.5, width - margin * 2)) { if (y < margin) { page = doc.addPage([width, height]); y = height - margin; } draw(line, margin, y - 10); y -= 13; }
    doc.setTitle(`Statement of account ${isoDay(asOf)}`);
    const data = {
      balance: num(balance), overdue: num(overdue), ageing: Object.fromEntries(BUCKETS.map((b, i) => [b, num(ageing[i]!)])),
      unappliedCredit: num(unapplied),
      openInvoices: open.filter((o) => o.left > 0n).map((o) => ({ reference: o.reference, due: isoDay(o.due), daysOverdue: Math.max(0, asOf - o.due), outstanding: num(o.left) })),
    };
    const headline = inCredit ? `In credit ${money(-balance)}: payments and credits are more than the invoices` : `Balance due ${money(balance)}, of which ${money(overdue)} overdue`;
    return pdfResult(doc, `statement-${isoDay(asOf)}.pdf`, data, `${headline}. Ageing: ${BUCKETS.map((b, i) => `${b} ${money(ageing[i]!)}`).join(', ')}.`);
  },
};

// ----- payment reminder letter -----

export const paymentReminder: Engine = {
  id: 'business-payment-reminder',
  params: {
    stage: { type: 'enum', values: ['friendly', 'firm', 'final'], default: 'friendly', description: 'friendly: a polite nudge; firm: a second request with a date; final: the last notice before further action.' },
    yourName: { type: 'string', required: true, description: 'Your name or business name, to sign the letter.' },
    customerName: { type: 'string', required: true, description: 'Who the letter is to.' },
    invoiceNumber: { type: 'string', required: true, description: 'The unpaid invoice\'s number.' },
    amount: { type: 'number', required: true, description: 'The amount outstanding.' },
    currency: { type: 'string', default: '£', description: 'Currency symbol or code written before the amount. Amounts use the currency\'s decimals: none for JPY and KRW, 3 for BHD, KWD, OMR, JOD and TND, otherwise 2.' },
    dueDate: { type: 'string', required: true, description: 'When the invoice was due, YYYY-MM-DD.' },
    letterDate: { type: 'string', required: true, description: 'The date of this letter, YYYY-MM-DD, to count the days overdue.' },
    payBy: { type: 'string', default: '', description: 'A date to pay by, YYYY-MM-DD. Defaults to 7 days after the letter for firm and final letters.' },
    paymentDetails: { type: 'text', default: '', description: 'How to pay: bank details or a payment link.' },
    lateInterest: { type: 'number', description: 'Late payment interest and charges to add (work it out with late-fee-calculator).' },
    furtherAction: { type: 'string', default: 'pass the debt to a collection agency or start a court claim', description: 'For the final letter: what you will do if it stays unpaid.' },
  },
  run(args) {
    const due = dayNumber(args.dueDate, 'dueDate');
    const today = dayNumber(args.letterDate, 'letterDate');
    const late = today - due;
    need(late >= 0, 'letterDate must be on or after dueDate');
    // Amounts are whole minor units of the currency (yen, cents, fils), so the letter asks for the sum typed.
    const cur = textOf(args.currency);
    const places = minorUnits(cur);
    const minor = (value: unknown, name: string) => {
      need(!(Math.abs(Number(value)) >= 1e13), `"${name}" is too large; amounts up to 1e13 are supported`);
      const amount = parseDec(value, `"${name}"`, { allowNegative: true });
      need(amount.scale <= places, `"${name}" (${value}) has more decimal places than ${cur || 'the currency'} uses (${places})`);
      return toMinor(amount, places);
    };
    const owed = minor(args.amount, 'amount');
    need(owed > 0n, '"amount" must be greater than 0');
    const extra = args.lateInterest === undefined ? 0n : minor(args.lateInterest, 'lateInterest');
    need(extra >= 0n, '"lateInterest" must be 0 or greater');
    const sum = (c: bigint) => `${cur}${/^[A-Za-z]{3}$/.test(cur) ? ' ' : ''}${formatMinor(c, places)}`;
    const payByDay = textOf(args.payBy) ? dayNumber(args.payBy, 'payBy') : undefined;
    need(payByDay === undefined || payByDay >= today, 'payBy must be on or after letterDate: a letter cannot ask for payment by a date already past');
    const payBy = payByDay !== undefined ? longDate(payByDay) : args.stage === 'friendly' ? '' : longDate(today + 7);
    const name = textOf(args.customerName);
    const ref = textOf(args.invoiceNumber);
    const overdue = late === 0 ? 'due today' : `${late} day${late === 1 ? '' : 's'} overdue`;
    // On the due date itself the invoice is due today, not "was due ... and is now due today".
    const status = late === 0 ? `is due today, ${longDate(due)}` : `was due on ${longDate(due)} and is now ${overdue}`;
    const subject = { friendly: `Reminder: invoice ${ref} is ${overdue}`, firm: `Second request: invoice ${ref}, ${overdue}`, final: `Final notice: invoice ${ref}, ${overdue}` }[args.stage as string]!;
    const total = owed + extra;
    const paras: string[] = [];
    if (args.stage === 'friendly') {
      paras.push(`I hope you are well. This is a quick reminder that invoice ${ref} for ${sum(owed)} ${status}.${extra ? ` With ${sum(extra)} of late payment interest and charges, ${sum(total)} is now due${payBy ? `, by ${payBy}` : ''}.` : payBy ? ` Please pay it by ${payBy}.` : ''}`);
      paras.push('If you have already paid, thank you, and please ignore this note. If not, could you let me know when we can expect payment?');
    } else if (args.stage === 'firm') {
      paras.push(`Invoice ${ref} for ${sum(owed)} ${status}. We have not yet received payment, despite our earlier reminder.`);
      paras.push(`Please pay ${sum(total)} by ${payBy}${extra ? `, which includes ${sum(extra)} of late payment interest and charges` : ''}. If there is a problem with the invoice, please tell us now so we can sort it out.`);
    } else {
      paras.push(`Invoice ${ref} for ${sum(owed)} ${status}. We have written to you about it before and it remains unpaid.`);
      paras.push(`Unless we receive ${sum(total)}${extra ? ` (including ${sum(extra)} of late payment interest and charges)` : ''} by ${payBy}, we intend to ${textOf(args.furtherAction)} without further notice.`);
      paras.push('If you cannot pay in full, contact us before that date to agree a plan.');
    }
    if (textOf(args.paymentDetails)) paras.push(`How to pay:\n${textOf(args.paymentDetails)}`);
    const sign = args.stage === 'friendly' ? 'Many thanks,' : args.stage === 'firm' ? 'Kind regards,' : 'Yours sincerely,';
    const letter = [`Subject: ${subject}`, '', longDate(today), '', `Dear ${name},`, '', paras.join('\n\n'), '', sign, textOf(args.yourName)].join('\n');
    const note = args.stage === 'final'
      ? 'A template, not legal advice: before starting a court claim, check the steps the law where the customer is requires first. In England and Wales, a claim against an individual or sole trader first needs a Letter of Claim giving them 30 days to reply (Pre-Action Protocol for Debt Claims).'
      : undefined;
    return { text: letter, data: { subject, daysOverdue: late, amountDue: Number(formatMinor(total, places, false)), payBy: payBy || undefined, ...(note ? { note } : {}) }, ...(note ? { note } : {}) };
  },
};

// ----- offer letter -----

/** Titles skipped before the given name, with or without a dot. */
const TITLES = /^(?:mr|mrs|ms|miss|mx|dr|doctor|prof|professor)\.?$/i;

/**
 * Who the letter greets: the given name after any titles ("Dr Jane Smith" is "Jane"), or the title
 * and surname when no given name is typed ("Dr Smith" stays "Dr Smith").
 */
function greetingName(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  let at = 0;
  while (at < words.length && TITLES.test(words[at]!)) at++;
  if (at === 0) return words[0]!;
  return words.length - at >= 2 ? words[at]! : words.join(' ');
}

export const offerLetter: Engine = {
  id: 'business-offer-letter',
  params: {
    company: { type: 'string', required: true, description: 'Employer name.' },
    candidate: { type: 'string', required: true, description: 'The candidate\'s full name.' },
    jobTitle: { type: 'string', required: true, description: 'The job title.' },
    startDate: { type: 'string', required: true, description: 'First day of work, as you want it written (such as 5 January 2027).' },
    salary: { type: 'string', required: true, description: 'Pay as you want it written, such as "£42,000 a year" or "$28 an hour".' },
    letterDate: { type: 'string', required: true, description: 'Date of the letter, as you want it written.' },
    hours: { type: 'string', default: '', description: 'Working hours, such as "37.5 hours a week, Monday to Friday".' },
    location: { type: 'string', default: '', description: 'Place of work, or remote or hybrid.' },
    manager: { type: 'string', default: '', description: 'Who they report to.' },
    contractType: { type: 'string', default: 'permanent', description: 'Such as permanent, permanent part-time or a 12-month fixed term; leave empty to leave the line out.' },
    probation: { type: 'string', default: '', description: 'Probation period, such as "3 months".' },
    holiday: { type: 'string', default: '', description: 'Paid holiday, such as "25 days plus public holidays".' },
    benefits: { type: 'text', default: '', description: 'Other benefits, one per line.' },
    conditions: { type: 'text', default: '', description: 'Conditions of the offer, one per line, such as satisfactory references or right-to-work checks.' },
    respondBy: { type: 'string', default: '', description: 'Date to accept by.' },
    signer: { type: 'string', required: true, description: 'Name and job title of the person signing, such as "Priya Shah, Head of People".' },
  },
  run(args) {
    const t = (k: string) => textOf(args[k]);
    for (const k of ['company', 'candidate', 'jobTitle', 'startDate', 'salary', 'letterDate', 'signer']) need(t(k), `Give "${k}"`);
    const first = greetingName(t('candidate'));
    const terms: [string, string][] = [['Job title', t('jobTitle')], ['Contract', t('contractType')], ['Start date', t('startDate')], ['Pay', t('salary')], ['Hours', t('hours')],
      ['Place of work', t('location')], ['Reporting to', t('manager')], ['Probation', t('probation')], ['Holiday', t('holiday')]];
    const list = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => `- ${l}`);
    const parts = [
      t('letterDate'), '', `Dear ${first},`, '',
      `Offer of employment: ${t('jobTitle')}`, '',
      `We are delighted to offer you the position of ${t('jobTitle')} at ${t('company')}. The main terms are:`, '',
      ...terms.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`),
    ];
    if (list(t('benefits')).length) parts.push('', 'Benefits:', ...list(t('benefits')));
    if (list(t('conditions')).length) parts.push('', 'This offer depends on:', ...list(t('conditions')));
    parts.push('', 'Your contract of employment, with the full terms, will follow. ' + (t('respondBy') ? `Please confirm that you accept this offer by ${t('respondBy')} by signing and returning a copy of this letter.` : 'Please confirm that you accept this offer by signing and returning a copy of this letter.'),
      '', `We look forward to welcoming you to ${t('company')}.`, '', 'Yours sincerely,', '', t('signer'), t('company'), '', '', 'I accept this offer of employment.', '', 'Signed: ____________________   Date: ____________', t('candidate'));
    const text = parts.join('\n');
    if (text.length > 20000) throw new ToolError('The letter is too long; shorten the lists');
    return { text, data: { candidate: t('candidate'), jobTitle: t('jobTitle'), note: 'A template, not legal advice: check what the law where the job is requires an offer or written statement of terms to include.' } };
  },
};
