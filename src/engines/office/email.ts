// Email files (.eml and Outlook .msg): read one, or lay it out as a PDF with its headers, body and
// a list of attachments. Nothing in the message is fetched: remote pictures become placeholders.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { isCfb } from '../files/cfb.ts';
import { htmlToText } from '../text/html.ts';
import { htmlToPdf } from './html.ts';
import { pageParams } from './layout.ts';
import { safeHtml } from './safe-html.ts';
import { binaryString, parseEml, type Message } from './mime.ts';
import { parseMsg } from './msg.ts';

export function readMessage(file: FileData): Message {
  return isCfb(file.bytes) ? parseMsg(file) : parseEml(file);
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${+(bytes / 1024).toFixed(1)} KB`;
  return `${+(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const stemOf = (name: string) => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'message';

/** The inside of an HTML document's body, with cid: pictures swapped for data URLs. */
function bodyHtml(message: Message): string {
  let html = message.html ?? '';
  const body = /<body[^>]*>([\s\S]*?)(?:<\/body>|$)/i.exec(html);
  if (body) html = body[1]!;
  else html = html.replace(/<head[\s>][\s\S]*?<\/head>/i, '').replace(/<\/?(html|!doctype)[^>]*>/gi, '');
  for (const item of message.attachments) {
    if (!item.contentId) continue;
    const pattern = new RegExp(`cid:${item.contentId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g');
    if (pattern.test(html)) html = html.replace(pattern, `data:${item.type};base64,${btoa(binaryString(item.bytes))}`);
  }
  return html;
}

/** A plain-text body as paragraphs, keeping its line breaks. */
const textHtml = (text: string) => text.replace(/\r\n?/g, '\n').split(/\n{2,}/).map((para) => `<p>${escapeHtml(para).replace(/\n/g, '<br>')}</p>`).join('\n');

export type BodyChoice = 'auto' | 'html' | 'text';

/** Which body to show: HTML when wanted and present, else text, else the HTML converted to text. */
function chooseBody(message: Message, choice: BodyChoice): { kind: 'html' | 'text' | 'none'; html: string } {
  if (choice !== 'text' && message.html) return { kind: 'html', html: bodyHtml(message) };
  if (message.text !== undefined) return { kind: 'text', html: textHtml(message.text) };
  if (message.html) return { kind: 'text', html: textHtml(htmlToText(message.html)) };
  return { kind: 'none', html: '<p>(This message has no body.)</p>' };
}

/** Which body was used, for the summary: "HTML", "plain text", or where an Outlook message's formatted body came from. */
export function bodySource(message: Message, kind: 'html' | 'text' | 'none'): { source: string; label: string } {
  if (kind === 'none') return { source: 'none', label: 'none' };
  if (kind === 'html') {
    if (message.htmlSource === 'rtf-html') return { source: 'rtf-html', label: 'HTML, recovered from the compressed RTF body' };
    if (message.htmlSource === 'rtf') return { source: 'rtf', label: 'HTML, converted from the compressed RTF body' };
    return { source: 'html', label: 'HTML' };
  }
  if (message.text === undefined) return { source: 'html-text', label: 'plain text, from the HTML' };
  return message.textFromRtf ? { source: 'rtf-text', label: 'plain text, from the compressed RTF body' } : { source: 'text', label: 'plain text' };
}

const listed = (message: Message) => message.attachments.filter((item) => !item.inline);

function headerLines(message: Message): [string, string][] {
  return ([['From', message.from], ['To', message.to], ['Cc', message.cc], ['Bcc', message.bcc], ['Date', message.date], ['Subject', message.subject]] as [string, string][])
    .filter(([, value]) => value !== '');
}

const fileParam = { type: 'file' as const, required: true, accept: ['.eml', '.msg', 'message/rfc822', 'application/vnd.ms-outlook'], description: 'The email: an .eml file (as saved by most mail programs) or an Outlook .msg file.' };

const params = pageParams(10);

export const emailToPdf: Engine = {
  id: 'email-to-pdf',
  outputsFiles: true,
  params: {
    input: fileParam,
    body: { type: 'enum', values: ['auto', 'html', 'text'], default: 'auto', description: 'Which version of the body to lay out when the message has both: auto and html prefer the formatted (HTML) one, text the plain one.' },
    attachments: { type: 'boolean', default: false, description: 'Also return the attachments as files, next to the PDF.' },
    ...params,
    replaceUnsupported: { ...params.replaceUnsupported!, default: true, description: 'The fonts cover Latin, Greek and Cyrillic letters and common symbols, but not emoji or other scripts. On by default for email, which often holds emoji: each such character is printed as "?" and counted. Off refuses such a message instead, naming the first character.' },
  },
  async run(args, platform) {
    const file = args.input as FileData;
    const message = readMessage(file);
    const body = chooseBody(message, args.body as BodyChoice);
    const source = bodySource(message, body.kind);
    const files = listed(message);
    const rows = headerLines(message).filter(([key]) => key !== 'Subject').map(([key, value]) => `<tr><th>${key}</th><td>${escapeHtml(value)}</td></tr>`).join('');
    const list = files.length
      ? `<hr><h3>${plural(files.length, 'attachment')}</h3><ul>${files.map((item) => `<li>${escapeHtml(item.name)} (${escapeHtml(item.type)}, ${sizeLabel(item.bytes.length)})</li>`).join('')}</ul>`
      : '';
    const html = `<h2>${escapeHtml(message.subject || '(no subject)')}</h2><table>${rows}</table><hr>${body.html}${list}`;
    const result = await htmlToPdf.run({
      input: html, pageSize: args.pageSize, orientation: args.orientation, margin: args.margin, fontSize: args.fontSize, lineHeight: args.lineHeight,
      font: args.font, replaceUnsupported: args.replaceUnsupported, title: message.subject, name: stemOf(file.name),
    }, platform);
    const summary = [...headerLines(message).map(([key, value]) => `${key}: ${value}`), `Body: ${source.label}`,
      files.length ? `Attachments: ${files.map((item) => `${item.name} (${sizeLabel(item.bytes.length)})`).join(', ')}` : 'Attachments: none',
      ...message.notes.map((note) => `Note: ${note}`)];
    const data = result.data as Record<string, unknown>;
    // The email's own summary, in place of html-to-pdf's counts of headings and paragraphs.
    const count = (key: string) => Number(data[key] ?? 0);
    const remarks = [
      count('externalImages') ? `${plural(count('externalImages'), 'remote picture')} not downloaded (shown as [image: …])` : '',
      count('imagesNotShown') ? `${plural(count('imagesNotShown'), 'picture')} that could not be decoded` : '',
      count('replacedCharacters') ? `${plural(count('replacedCharacters'), 'character')} the PDF fonts cannot draw (such as emoji) printed as "?"` : '',
    ].filter(Boolean);
    const made = `${String(data.file)} (${plural(count('pages'), 'page')}, ${count('bytes')} bytes): the message${count('images') ? ` with ${plural(count('images'), 'picture')}` : ''}${files.length ? `, ${plural(files.length, 'attachment')} listed at the end` : ''}`;
    return {
      text: `${summary.join('\n')}\n${[made, ...remarks].join('\n')}`,
      data: { ...data, subject: message.subject, from: message.from, to: message.to, date: message.date, body: body.kind, bodySource: source.source, attachments: files.map((item) => ({ name: item.name, type: item.type, bytes: item.bytes.length })), notes: message.notes },
      files: [...(result.files ?? []), ...(args.attachments ? files.map(({ name, type, bytes }) => ({ name, type, bytes })) : [])],
    };
  },
};

export const emailView: Engine = {
  id: 'email-view',
  outputsFiles: true,
  params: {
    input: fileParam,
    attachments: { type: 'boolean', default: true, description: 'Return the attachments as files.' },
    inline: { type: 'boolean', default: false, description: 'Also return pictures that are shown inside the HTML body (cid: images).' },
    saveBody: { type: 'boolean', default: false, description: 'Also return the body as a file: the HTML one when there is one (body.html, with scripts, forms, event handlers and remote pictures removed), else the text (body.txt).' },
  },
  run(args) {
    const file = args.input as FileData;
    const message = readMessage(file);
    if (!message.subject && !message.from && !message.to && message.text === undefined && message.html === undefined) throw new ToolError(`${file.name} holds no message headers or body`);
    const text = message.text ?? (message.html ? htmlToText(message.html) : '');
    const source = bodySource(message, message.text !== undefined ? 'text' : message.html !== undefined ? 'html' : 'none');
    const formatted = message.html !== undefined ? bodySource(message, 'html') : undefined;
    const shown = args.inline ? message.attachments : listed(message);
    // The saved HTML is the sender's: scripts, handlers and remote pictures (trackers) are taken out before it is handed over.
    const saved = args.saveBody && message.html !== undefined ? safeHtml(bodyHtml(message), { remoteImages: false }) : undefined;
    const cleaned = saved && (saved.removed || saved.remoteImages)
      ? `body.html: ${[saved.removed && plural(saved.removed, 'unsafe part') + ' removed (scripts, forms, event handlers, unsafe links)', saved.remoteImages && plural(saved.remoteImages, 'remote picture') + ' removed, so opening it contacts no server'].filter(Boolean).join('; ')}`
      : undefined;
    const notes = [...message.notes, ...(cleaned ? [cleaned] : [])];
    const lines = [
      ...headerLines(message).map(([key, value]) => `${key}: ${value}`),
      `Attachments: ${listed(message).length ? listed(message).map((item) => `${item.name} (${item.type}, ${sizeLabel(item.bytes.length)})`).join(', ') : 'none'}`,
      `Body: ${source.source === 'html' || source.source === 'rtf-html' || source.source === 'rtf' ? `the text of the ${source.label}` : source.label}${formatted && formatted.source !== source.source ? `; formatted body: ${formatted.label}` : ''}`,
      ...notes.map((note) => `Note: ${note}`),
      '',
      text.replace(/\r\n?/g, '\n').trim(),
    ];
    const files: FileData[] = args.attachments ? shown.map(({ name, type, bytes }) => ({ name, type, bytes })) : [];
    if (args.saveBody) {
      files.push(saved
        ? { name: 'body.html', type: 'text/html', bytes: new TextEncoder().encode(`<!DOCTYPE html>\n<meta charset="utf-8">\n<title>${escapeHtml(message.subject || 'Message')}</title>\n${saved.html}\n`) }
        : { name: 'body.txt', type: 'text/plain', bytes: new TextEncoder().encode(text) });
    }
    // Two attachments may share a name; later ones get a number so no file is lost when saved.
    const seen = new Map<string, number>();
    for (const item of files) {
      const count = seen.get(item.name.toLowerCase()) ?? 0;
      seen.set(item.name.toLowerCase(), count + 1);
      if (count) item.name = item.name.replace(/(\.[^.]*)?$/, (ext) => `-${count + 1}${ext}`);
    }
    const cutOff = message.notes.find((note) => note.startsWith('This message looks cut off'));
    return {
      text: lines.join('\n'),
      ...(cutOff ? { note: `${cutOff}.` } : {}),
      data: {
        subject: message.subject, from: message.from, to: message.to, cc: message.cc, bcc: message.bcc, date: message.date,
        hasHtml: message.html !== undefined, hasText: message.text !== undefined,
        bodySource: source.source, ...(formatted ? { htmlSource: formatted.source } : {}),
        attachments: message.attachments.map((item) => ({ name: item.name, type: item.type, bytes: item.bytes.length, inline: item.inline === true })),
        notes,
      },
      files,
    };
  },
};
