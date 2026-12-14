import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { htmlToText } from '../text/html.ts';
import { parseEml, type Message } from '../office/mime.ts';
import { flatNames } from './tar.ts';

// MBOX mailboxes, as Google Takeout, Thunderbird and Apple Mail export them: one
// file of messages, each starting with a "From " line. Messages are read with
// the same MIME reader as the .eml tools.

function splitMbox(bytes: Uint8Array): Uint8Array[] {
  const starts: number[] = [];
  // A message starts at "From " at the beginning of the file or of a line.
  for (let i = 0; i + 5 <= bytes.length; i++) {
    if ((i === 0 || bytes[i - 1] === 0x0a) && bytes[i] === 0x46 && bytes[i + 1] === 0x72 && bytes[i + 2] === 0x6f && bytes[i + 3] === 0x6d && bytes[i + 4] === 0x20) starts.push(i);
  }
  return starts.map((start, n) => {
    const end = starts[n + 1] ?? bytes.length;
    const lineEnd = bytes.indexOf(0x0a, start);
    const body = bytes.subarray(lineEnd < 0 ? end : lineEnd + 1, end);
    return unescapeFrom(body);
  });
}

/** mboxrd escapes ">From " (any number of >) at the start of a body line by adding one more ">"; drop it, on the bytes so no text decoding touches them. */
function unescapeFrom(body: Uint8Array): Uint8Array {
  const out = new Uint8Array(body.length);
  let length = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === 0x3e && (i === 0 || body[i - 1] === 0x0a)) {
      let j = i;
      while (body[j] === 0x3e) j++;
      if (body[j] === 0x46 && body[j + 1] === 0x72 && body[j + 2] === 0x6f && body[j + 3] === 0x6d && body[j + 4] === 0x20) continue;
    }
    out[length++] = body[i]!;
  }
  return length === body.length ? body : out.subarray(0, length);
}

interface Row { n: number; date: string; from: string; to: string; subject: string; attachments: number; size: number; message?: Message; raw: Uint8Array; error?: string }

const csvCell = (v: string | number) => (/[",\r\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v));
const safeName = (text: string) => text.replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || 'message';

export const mboxView: Engine = {
  id: 'mbox-view',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'An .mbox file (Google Takeout, Thunderbird, Apple Mail export).', required: true, accept: ['.mbox', '.mbx', 'application/mbox'] },
    mode: { type: 'enum', values: ['list', 'read', 'csv', 'eml', 'attachments'], description: 'list the messages; read one in full; csv: an index as a spreadsheet; eml: each message as its own .eml file; attachments: every attachment as a file.', default: 'list' },
    message: { type: 'number', description: 'For read: the message number from the list (1 is the first).', default: 1 },
    search: { type: 'string', description: 'Only messages whose From, To or Subject contain this (any case).', default: '' },
  },
  run({ input, mode, message, search }) {
    const file = input as FileData;
    if (file.bytes.length === 0) throw new ToolError(`${file.name} is empty`);
    const parts = splitMbox(file.bytes);
    if (parts.length === 0) throw new ToolError(`${file.name} is not an MBOX file: no line starts with "From "`);
    const needle = String(search).trim().toLowerCase();
    let rows: Row[] = parts.map((raw, i) => {
      try {
        const m = parseEml({ name: `message ${i + 1}`, type: 'message/rfc822', bytes: raw });
        const attachments = m.attachments.filter((a) => !a.inline).length;
        return { n: i + 1, date: m.date, from: m.from, to: m.to, subject: m.subject, attachments, size: raw.length, message: m, raw };
      } catch (error) {
        return { n: i + 1, date: '', from: '', to: '', subject: '', attachments: 0, size: raw.length, raw, error: (error as Error).message };
      }
    });
    const total = rows.length;
    if (needle) rows = rows.filter((r) => `${r.from}\n${r.to}\n${r.subject}`.toLowerCase().includes(needle));
    if (rows.length === 0) throw new ToolError(`No message matches "${search}" (of ${total})`);
    const head = `${file.name}: ${total} message${total === 1 ? '' : 's'}${needle ? `, ${rows.length} matching "${search}"` : ''}`;
    const summary = rows.map(({ message: _m, raw: _r, ...rest }) => rest);

    if (mode === 'read') {
      const row = rows.find((r) => r.n === message);
      if (!row) throw new ToolError(`There is no message ${message}${needle ? ' among those matching the search' : ''}; numbers go from 1 to ${total}`);
      if (!row.message) throw new ToolError(`Message ${message} could not be read: ${row.error}`);
      const m = row.message;
      const body = m.text ?? (m.html ? htmlToText(m.html) : '');
      const attachments = m.attachments.filter((a) => !a.inline);
      const text = [
        `Message ${row.n} of ${total}`, `From: ${m.from}`, `To: ${m.to}`, ...(m.cc ? [`Cc: ${m.cc}`] : []), `Date: ${m.date}`, `Subject: ${m.subject}`,
        ...(attachments.length ? [`Attachments: ${attachments.map((a) => `${a.name} (${a.bytes.length} bytes)`).join(', ')}`] : []),
        '', body.trim(),
      ].join('\n');
      return { text, data: { n: row.n, from: m.from, to: m.to, date: m.date, subject: m.subject, attachments: attachments.map((a) => ({ name: a.name, type: a.type, size: a.bytes.length })) }, files: attachments.map(({ name, type, bytes }) => ({ name, type, bytes })) };
    }
    if (mode === 'csv') {
      const csv = ['number,date,from,to,subject,attachments,bytes', ...rows.map((r) => [r.n, r.date, r.from, r.to, r.subject, r.attachments, r.size].map(csvCell).join(','))].join('\r\n') + '\r\n';
      const name = `${file.name.replace(/\.[^.]+$/, '')}.csv`;
      return { text: `${head}\n${name}: ${rows.length} rows`, data: { messages: summary }, files: [{ name, type: 'text/csv', bytes: new TextEncoder().encode(csv) }] };
    }
    if (mode === 'eml') {
      const names = flatNames(rows.map((r) => `${String(r.n).padStart(4, '0')} ${safeName(r.subject)}.eml`));
      return { text: `${head}\nSaved ${rows.length} message${rows.length === 1 ? '' : 's'} as .eml files`, data: { messages: summary }, files: rows.map((r, i) => ({ name: names[i]!, type: 'message/rfc822', bytes: r.raw })) };
    }
    if (mode === 'attachments') {
      const items = rows.flatMap((r) => (r.message?.attachments ?? []).filter((a) => !a.inline).map((a) => ({ n: r.n, a })));
      if (items.length === 0) throw new ToolError('None of these messages has attachments');
      const names = flatNames(items.map(({ n, a }) => `${n}/${a.name}`));
      return {
        text: [`${head}\n${items.length} attachment${items.length === 1 ? '' : 's'}:`, ...items.map(({ n, a }, i) => `message ${n}: ${names[i]} (${a.bytes.length} bytes)`)].join('\n'),
        data: { attachments: items.map(({ n, a }, i) => ({ message: n, name: names[i], type: a.type, size: a.bytes.length })) },
        files: items.map(({ a }, i) => ({ name: names[i]!, type: a.type, bytes: a.bytes })),
      };
    }
    const lines = rows.map((r) => (r.error ? `${String(r.n).padStart(4)}  (could not be read: ${r.error})` : `${String(r.n).padStart(4)}  ${r.date}  ${r.from}  ${r.subject || '(no subject)'}${r.attachments ? `  [${r.attachments} attachment${r.attachments === 1 ? '' : 's'}]` : ''}`));
    return { text: [head, ...lines].join('\n'), data: { messages: summary } };
  },
};
