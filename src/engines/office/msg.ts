// Outlook .msg messages (MS-OXMSG): a compound file whose streams hold MAPI properties. Read into
// the same Message shape as an .eml (see mime.ts).
import { ToolError, type FileData } from '../../registry.ts';
import { readCfb, type CfbEntry } from '../files/cfb.ts';
import { decodeCharset, decodeWords, type Attachment, type Message } from './mime.ts';
import { readRtf } from './rtf.ts';
import { decompressRtf } from './rtf-compressed.ts';

// MAPI property ids used here.
const P = {
  subject: 0x0037, clientSubmitTime: 0x0039, sentRepresentingName: 0x0042, transportHeaders: 0x007d,
  senderName: 0x0c1a, senderEmail: 0x0c1f, recipientType: 0x0c15, displayCc: 0x0e03, displayTo: 0x0e04, deliveryTime: 0x0e06,
  body: 0x1000, rtfCompressed: 0x1009, html: 0x1013, displayName: 0x3001, emailAddress: 0x3003, smtpAddress: 0x39fe,
  attachData: 0x3701, attachFilename: 0x3704, attachMethod: 0x3705, attachLongFilename: 0x3707, attachMime: 0x370e, attachContentId: 0x3712,
  codepage: 0x3ffd, internetCodepage: 0x3fde, senderSmtp: 0x5d01, sentRepresentingSmtp: 0x5d02,
} as const;

const CODEPAGES: Record<number, string> = { 65001: 'utf-8', 20127: 'us-ascii', 28591: 'iso-8859-1', 28592: 'iso-8859-2', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 50220: 'iso-2022-jp', 51932: 'euc-jp', 20866: 'koi8-r' };
const charsetOf = (codepage: number | undefined) => (codepage === undefined ? 'windows-1252' : CODEPAGES[codepage] ?? (codepage >= 874 && codepage <= 1258 ? `windows-${codepage}` : 'utf-8'));

/** Properties of one storage: string and binary ones from __substg1.0_ streams, fixed-size ones from __properties_version1.0. */
class Props {
  private readonly streams = new Map<string, CfbEntry>();
  private readonly fixed = new Map<number, { type: number; value: DataView }>();

  private readonly codepage: () => number | undefined;

  constructor(storage: CfbEntry, headerSize: number, codepage: () => number | undefined) {
    this.codepage = codepage;
    for (const child of storage.children) {
      const m = /^__substg1\.0_([0-9A-Fa-f]{4})([0-9A-Fa-f]{4})$/.exec(child.name);
      if (m && child.kind === 'stream') this.streams.set(`${m[1]!.toUpperCase()}${m[2]!.toUpperCase()}`, child);
    }
    const table = storage.children.find((child) => child.name === '__properties_version1.0' && child.kind === 'stream')?.read();
    if (table) {
      const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
      for (let at = headerSize; at + 16 <= table.length; at += 16) {
        const type = view.getUint16(at, true);
        const id = view.getUint16(at + 2, true);
        this.fixed.set(id, { type, value: new DataView(table.buffer, table.byteOffset + at + 8, 8) });
      }
    }
  }

  private stream(id: number, type: number): Uint8Array | undefined {
    return this.streams.get(`${id.toString(16).toUpperCase().padStart(4, '0')}${type.toString(16).toUpperCase().padStart(4, '0')}`)?.read();
  }

  text(id: number): string {
    const wide = this.stream(id, 0x001f);
    if (wide) return new TextDecoder('utf-16le').decode(wide).replace(/\0+$/, '');
    const narrow = this.stream(id, 0x001e);
    return narrow ? decodeCharset(narrow, charsetOf(this.codepage())).replace(/\0+$/, '') : '';
  }

  binary(id: number): Uint8Array | undefined { return this.stream(id, 0x0102); }

  int(id: number): number | undefined {
    const entry = this.fixed.get(id);
    return entry && (entry.type === 0x0003 || entry.type === 0x000b || entry.type === 0x0002) ? entry.value.getInt32(0, true) : undefined;
  }

  /** A PT_SYSTIME property as ISO 8601 (UTC). */
  time(id: number): string | undefined {
    const entry = this.fixed.get(id);
    if (!entry || entry.type !== 0x0040) return undefined;
    const ticks = entry.value.getUint32(0, true) + entry.value.getUint32(4, true) * 2 ** 32;
    if (ticks === 0) return undefined;
    const ms = ticks / 10_000 - 11_644_473_600_000;
    const date = new Date(Math.round(ms));
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString().replace('.000Z', 'Z');
  }
}

const address = (name: string, mail: string) => (mail && mail.includes('@') ? (name && name !== mail ? `${name} <${mail}>` : mail) : name);

/** Read an Outlook .msg file. */
export function parseMsg(file: FileData): Message {
  try {
    return readMsg(file);
  } catch (error) {
    // The compound-file reader's words (sectors, chains) mean nothing to someone opening an email.
    const why = error instanceof ToolError ? /is not a compound file that can be read: (.*)$/.exec(error.message)?.[1] : undefined;
    if (!why) throw error;
    const short = /beyond the end|shorter than/.test(why);
    throw new ToolError(`${file.name} is ${short ? 'incomplete: it ends too early' : 'damaged'}, so the message cannot be read. Save it from Outlook again (detail: ${why})`);
  }
}

function readMsg(file: FileData): Message {
  const root = readCfb(file.bytes, file.name);
  const has = (storage: CfbEntry, prefix: string) => storage.children.filter((child) => child.kind === 'storage' && child.name.startsWith(prefix));
  if (!root.children.some((child) => child.name.startsWith('__substg1.0_'))) throw new ToolError(`${file.name} is a compound file but not an Outlook message: it has no message properties`);
  let codepage: number | undefined;
  const props = new Props(root, 32, () => codepage);
  codepage = props.int(P.internetCodepage) ?? props.int(P.codepage);
  const notes: string[] = [];

  const recipients: Record<number, string[]> = { 1: [], 2: [], 3: [] };
  for (const storage of has(root, '__recip_version1.0_')) {
    const r = new Props(storage, 8, () => codepage);
    const name = r.text(P.displayName);
    const mail = r.text(P.smtpAddress) || r.text(P.emailAddress);
    (recipients[r.int(P.recipientType) ?? 1] ?? recipients[1]!).push(address(name, mail));
  }
  const headers = props.text(P.transportHeaders);
  const fromHeader = /^From:[ \t]*(.*(?:\r?\n[ \t].*)*)/im.exec(headers)?.[1]?.replace(/\r?\n[ \t]+/g, ' ');
  const dateHeader = /^Date:[ \t]*(.*)/im.exec(headers)?.[1]?.trim();
  const senderName = props.text(P.sentRepresentingName) || props.text(P.senderName);
  const senderMail = props.text(P.sentRepresentingSmtp) || props.text(P.senderSmtp) || props.text(P.senderEmail);
  const message: Message = {
    subject: props.text(P.subject),
    from: fromHeader ? decodeWords(fromHeader) : address(senderName, senderMail),
    to: recipients[1]!.join(', ') || props.text(P.displayTo),
    cc: recipients[2]!.join(', ') || props.text(P.displayCc),
    bcc: recipients[3]!.join(', '),
    date: dateHeader ?? props.time(P.clientSubmitTime) ?? props.time(P.deliveryTime) ?? '',
    attachments: [],
    notes,
  };
  // The body: the HTML property first, else the compressed RTF body (the HTML encapsulated in it, or
  // the RTF converted), else the plain text.
  const text = props.text(P.body);
  if (text) message.text = text;
  const htmlBytes = props.binary(P.html);
  const htmlText = htmlBytes ? decodeCharset(htmlBytes, charsetOf(codepage)) : props.text(P.html);
  if (htmlText) { message.html = htmlText.replace(/\0+$/, ''); message.htmlSource = 'html'; }
  const rtfCompressed = props.binary(P.rtfCompressed);
  if (!message.html && rtfCompressed) {
    try {
      const rtf = readRtf(decompressRtf(rtfCompressed).rtf);
      for (const note of rtf.notes) notes.push(`RTF body: ${note}`);
      if (rtf.kind === 'text') {
        if (message.text === undefined && rtf.text) { message.text = rtf.text; message.textFromRtf = true; }
      } else if (rtf.html) {
        message.html = rtf.html;
        message.htmlSource = rtf.kind === 'html' ? 'rtf-html' : 'rtf';
        if (rtf.kind === 'rtf' && message.text === undefined && rtf.text) { message.text = rtf.text; message.textFromRtf = true; }
      }
    } catch (error) {
      if (!(error instanceof ToolError)) throw error;
      notes.push(`the formatted (RTF) body could not be read (${error.message.replace(/^./, (c) => c.toLowerCase())})${message.text === undefined ? '' : '; the plain-text body is shown'}`);
    }
  }

  let unnamed = 0;
  for (const storage of has(root, '__attach_version1.0_')) {
    const a = new Props(storage, 8, () => codepage);
    const method = a.int(P.attachMethod);
    const name = (a.text(P.attachLongFilename) || a.text(P.attachFilename) || a.text(P.displayName)).replace(/^.*[\\/]/, '').replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim();
    const bytes = a.binary(P.attachData);
    if (!bytes) {
      notes.push(method === 5 ? `the attached message "${name || 'untitled'}" is an embedded Outlook item and is not extracted` : `the attachment "${name || 'untitled'}" holds no file data (a link or an OLE object)`);
      continue;
    }
    const cid = a.text(P.attachContentId);
    const item: Attachment = { name: name || `attachment-${++unnamed}.bin`, type: a.text(P.attachMime) || 'application/octet-stream', bytes, ...(cid ? { contentId: cid } : {}) };
    if (cid && message.html?.includes(`cid:${cid}`)) item.inline = true;
    message.attachments.push(item);
  }
  return message;
}
