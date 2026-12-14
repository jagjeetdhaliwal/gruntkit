// Email messages: MIME (.eml, RFC 5322 / 2045-2047 / 2231) read into one simple shape that the
// Outlook .msg reader (msg.ts) produces too.
import { ToolError, type FileData } from '../../registry.ts';

export interface Attachment extends FileData {
  /** Content-ID without angle brackets, for pictures the HTML body refers to as cid:... */
  contentId?: string;
  /** True for a picture the HTML body shows; such parts are not listed as attachments. */
  inline?: boolean;
}

export interface Message {
  subject: string;
  from: string;
  to: string;
  cc: string;
  bcc: string;
  date: string;
  /** The HTML body, when the message has one. */
  html?: string;
  /** The plain-text body, when the message has one. */
  text?: string;
  /**
   * Where an Outlook message's formatted body came from: its HTML property, HTML recovered from its
   * compressed RTF body, or that RTF converted to HTML. Not set for .eml files.
   */
  htmlSource?: 'html' | 'rtf-html' | 'rtf';
  /** Set when an Outlook message's plain text came from its RTF body (\fromtext, or RTF converted) rather than its text property. */
  textFromRtf?: boolean;
  attachments: Attachment[];
  /** Remarks about what could not be read. */
  notes: string[];
}

// ---------------------------------------------------------------------------
// Bytes and text

/** Bytes as a string with one character per byte, so binary bodies pass through untouched. */
export function binaryString(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return out;
}

const toBytes = (text: string): Uint8Array => Uint8Array.from(text, (ch) => ch.charCodeAt(0) & 0xff);

/** Decode bytes in a named character set; an unknown name falls back to UTF-8. */
export function decodeCharset(bytes: Uint8Array, charset = 'utf-8'): string {
  const label = charset.trim().toLowerCase().replace(/^"|"$/g, '') || 'utf-8';
  try {
    return new TextDecoder(label === 'us-ascii' || label === 'ascii' ? 'utf-8' : label).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

/** A header value with raw 8-bit bytes: UTF-8 when it is valid UTF-8, else Windows-1252. */
function headerBytesToText(value: string): string {
  if (!/[\x80-\xff]/.test(value)) return value;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(toBytes(value));
  } catch {
    return new TextDecoder('windows-1252').decode(toBytes(value));
  }
}

export function base64Bytes(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, '');
  const usable = clean.slice(0, clean.length - (clean.length % 4 === 1 ? 1 : 0));
  const bytes = new Uint8Array(Math.floor((usable.length * 3) / 4));
  const value = (ch: string) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.indexOf(ch);
  let out = 0;
  for (let i = 0; i < usable.length; i += 4) {
    const n = (value(usable[i]!) << 18) | (value(usable[i + 1]!) << 12) | ((i + 2 < usable.length ? value(usable[i + 2]!) : 0) << 6) | (i + 3 < usable.length ? value(usable[i + 3]!) : 0);
    bytes[out++] = (n >> 16) & 0xff;
    if (i + 2 < usable.length) bytes[out++] = (n >> 8) & 0xff;
    if (i + 3 < usable.length) bytes[out++] = n & 0xff;
  }
  return bytes.subarray(0, out);
}

/** Quoted-printable (RFC 2045) to bytes; `underscores` reads "_" as a space, as in encoded words. */
export function quotedPrintableBytes(text: string, underscores = false): Uint8Array {
  const out: number[] = [];
  const source = text.replace(/[ \t]+(?=\r?\n)/g, '').replace(/=\r?\n/g, '');
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (ch === '=' && /^[0-9A-Fa-f]{2}$/.test(source.slice(i + 1, i + 3))) { out.push(Number.parseInt(source.slice(i + 1, i + 3), 16)); i += 2; }
    else if (underscores && ch === '_') out.push(0x20);
    else out.push(ch.charCodeAt(0) & 0xff);
  }
  return Uint8Array.from(out);
}

/** RFC 2047 encoded words (=?charset?B?...?= and =?charset?Q?...?=); spaces between two of them are dropped. */
export function decodeWords(value: string): string {
  const text = headerBytesToText(value);
  return text
    .replace(/(=\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)\s+(?==\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)/g, '$1')
    .replace(/=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g, (_, charset: string, kind: string, body: string) => {
      const bytes = kind.toUpperCase() === 'B' ? base64Bytes(body) : quotedPrintableBytes(body, true);
      return decodeCharset(bytes, charset.replace(/\*.*$/, ''));
    });
}

// ---------------------------------------------------------------------------
// Headers and parameters

export type Headers = [string, string][];

function splitHead(raw: string): { headers: Headers; body: string } {
  const match = /\r?\n\r?\n/.exec(raw);
  const head = match ? raw.slice(0, match.index) : raw;
  const body = match ? raw.slice(match.index + match[0].length) : '';
  const headers: Headers = [];
  for (const line of head.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && headers.length) headers[headers.length - 1]![1] += ` ${line.trim()}`;
    else {
      const colon = line.indexOf(':');
      if (colon > 0) headers.push([line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()]);
    }
  }
  return { headers, body };
}

const header = (headers: Headers, name: string): string | undefined => headers.find(([key]) => key === name)?.[1];

/** "type/sub; a=1; b="two"" with RFC 2231 continuations (name*0=, name*1*=) and charsets (name*=utf-8''...). */
export function parseParams(value: string): { value: string; params: Record<string, string> } {
  const pieces: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!;
    if (ch === '\\' && quoted) { current += value[++i] ?? ''; continue; }
    if (ch === '"') quoted = !quoted;
    if (ch === ';' && !quoted) { pieces.push(current); current = ''; }
    else current += ch;
  }
  pieces.push(current);
  const main = (pieces.shift() ?? '').trim().toLowerCase();
  const plain: Record<string, string> = {};
  const parts: Record<string, { index: number; encoded: boolean; text: string }[]> = {};
  for (const piece of pieces) {
    const eq = piece.indexOf('=');
    if (eq < 0) continue;
    const key = piece.slice(0, eq).trim().toLowerCase();
    let text = piece.slice(eq + 1).trim();
    if (text.startsWith('"') && text.endsWith('"') && text.length >= 2) text = text.slice(1, -1);
    const m = /^([^*]+)(?:\*(\d+))?(\*)?$/.exec(key);
    if (!m) continue;
    if (m[2] === undefined && !m[3]) plain[m[1]!] = text;
    else (parts[m[1]!] ??= []).push({ index: Number(m[2] ?? 0), encoded: !!m[3], text });
  }
  for (const [key, list] of Object.entries(parts)) {
    list.sort((a, b) => a.index - b.index);
    let charset = 'utf-8';
    const bytes: number[] = [];
    list.forEach((part, i) => {
      let text = part.text;
      if (part.encoded && i === 0) {
        const m = /^([^']*)'[^']*'(.*)$/.exec(text);
        if (m) { charset = m[1] || 'utf-8'; text = m[2]!; }
      }
      if (part.encoded) text.replace(/%([0-9A-Fa-f]{2})|[\s\S]/g, (whole, hex: string | undefined) => { bytes.push(hex ? Number.parseInt(hex, 16) : whole.charCodeAt(0) & 0xff); return ''; });
      else for (const byte of new TextEncoder().encode(text)) bytes.push(byte);
    });
    plain[key] = decodeCharset(Uint8Array.from(bytes), charset);
  }
  for (const key of Object.keys(plain)) plain[key] = decodeWords(plain[key]!);
  return { value: main, params: plain };
}

// ---------------------------------------------------------------------------
// The MIME tree

interface Part {
  headers: Headers;
  type: string;
  params: Record<string, string>;
  disposition: string;
  filename: string;
  /** Decoded content (after base64 or quoted-printable). */
  body: Uint8Array;
  parts: Part[];
  /** A multipart whose closing boundary never came: the message was cut off. */
  unclosed?: boolean;
}

const MAX_DEPTH = 40;

function parsePart(raw: string, depth: number, defaultType = 'text/plain'): Part {
  const { headers, body } = splitHead(raw);
  const contentType = parseParams(header(headers, 'content-type') ?? defaultType);
  const type = contentType.value.includes('/') ? contentType.value : defaultType;
  const disposition = parseParams(header(headers, 'content-disposition') ?? '');
  const filename = disposition.params.filename ?? contentType.params.name ?? '';
  const part: Part = { headers, type, params: contentType.params, disposition: disposition.value, filename, body: new Uint8Array(0), parts: [] };
  const boundary = contentType.params.boundary;
  if (type.startsWith('multipart/') && boundary && depth < MAX_DEPTH) {
    const lines = body.split(/\r?\n/);
    const chunks: string[][] = [];
    let current: string[] | undefined;
    let closed = false;
    for (const line of lines) {
      const trimmed = line.replace(/[ \t]+$/, '');
      if (trimmed === `--${boundary}--`) { if (current) chunks.push(current); current = undefined; closed = true; break; }
      if (trimmed === `--${boundary}`) { if (current) chunks.push(current); current = []; continue; }
      current?.push(line);
    }
    if (current) chunks.push(current);
    part.parts = chunks.map((chunk) => parsePart(chunk.join('\r\n'), depth + 1, type === 'multipart/digest' ? 'message/rfc822' : 'text/plain'));
    if (!closed) part.unclosed = true;
    return part;
  }
  const encoding = (header(headers, 'content-transfer-encoding') ?? '').trim().toLowerCase();
  part.body = encoding === 'base64' ? base64Bytes(body) : encoding === 'quoted-printable' ? quotedPrintableBytes(body) : toBytes(body);
  return part;
}

const MIME_EXTENSIONS: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf', 'text/plain': 'txt', 'text/html': 'html',
  'text/calendar': 'ics', 'message/rfc822': 'eml', 'application/zip': 'zip', 'text/csv': 'csv',
};

const cleanFileName = (name: string) => name.replace(/^.*[\\/]/, '').replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim();

/** Read an .eml (RFC 5322) message: headers, the best body and the attachments. */
export function parseEml(file: FileData): Message {
  const raw = binaryString(file.bytes);
  const root = parsePart(raw, 0);
  if (!root.headers.some(([key]) => ['from', 'to', 'subject', 'date', 'message-id', 'received', 'mime-version'].includes(key))) {
    throw new ToolError(`${file.name} does not look like an email message: it has no From, To, Subject or Date header`);
  }
  const get = (name: string) => decodeWords(root.headers.filter(([key]) => key === name).map(([, value]) => value).join(', '));
  const message: Message = { subject: get('subject'), from: get('from'), to: get('to'), cc: get('cc'), bcc: get('bcc'), date: get('date'), attachments: [], notes: [] };
  const htmls: string[] = [];
  const texts: string[] = [];
  let unnamed = 0;
  const attach = (part: Part, inline = false) => {
    const type = part.type === 'message/rfc822' ? 'message/rfc822' : part.type;
    let name = cleanFileName(part.filename);
    if (!name && type === 'message/rfc822') {
      const inner = splitHead(binaryString(part.body)).headers;
      name = `${cleanFileName(decodeWords(header(inner, 'subject') ?? '')).slice(0, 60) || 'message'}.eml`;
    }
    if (!name) name = `attachment-${++unnamed}.${MIME_EXTENSIONS[type] ?? 'bin'}`;
    const cid = header(part.headers, 'content-id')?.replace(/^\s*<|>\s*$/g, '');
    message.attachments.push({ name, type, bytes: part.body, ...(cid ? { contentId: cid } : {}), ...(inline ? { inline } : {}) });
  };
  const isAttachment = (part: Part) => part.disposition === 'attachment' || (!!part.filename && part.disposition !== 'inline');
  const walk = (part: Part) => {
    if (part.type === 'multipart/alternative' && part.parts.length) {
      // The parts are the same content in rising order of preference; keep the last HTML and the last text.
      const html = [...part.parts].reverse().find((p) => p.type === 'text/html' || (p.type.startsWith('multipart/') && p.parts.some((q) => q.type === 'text/html')));
      const text = [...part.parts].reverse().find((p) => p.type === 'text/plain');
      if (html) walk(html);
      if (text) walk(text);
      for (const other of part.parts) if (other !== html && other !== text && !other.type.startsWith('text/')) walk(other);
      return;
    }
    if (part.type.startsWith('multipart/')) { for (const child of part.parts) walk(child); return; }
    if (!isAttachment(part) && part.type === 'text/html') { htmls.push(decodeCharset(part.body, part.params.charset)); return; }
    if (!isAttachment(part) && part.type === 'text/plain') { texts.push(decodeCharset(part.body, part.params.charset)); return; }
    attach(part);
  };
  walk(root);
  const cut = (part: Part): boolean => part.unclosed === true || part.parts.some(cut);
  if (cut(root)) message.notes.push('This message looks cut off: it ends before its last part does, so attachments or part of the text may be missing');
  if (htmls.length) message.html = htmls.join('\n<hr>\n');
  if (texts.length) message.text = texts.join('\n\n');
  // Pictures the HTML shows by cid: are part of the body, not attachments.
  if (message.html) {
    for (const item of message.attachments) {
      if (item.contentId && message.html.includes(`cid:${item.contentId}`)) item.inline = true;
    }
  }
  return message;
}
