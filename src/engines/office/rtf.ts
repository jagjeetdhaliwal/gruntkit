// Reading RTF: the original HTML or plain text that Outlook encapsulated in it ([MS-OXRTFEX]
// section 2.2.3), or, for ordinary RTF, simple HTML and text (paragraphs, line breaks, bold,
// italic, underline, strikethrough, links and PNG/JPEG pictures). Text is decoded in the code page
// of the current font, or the document's \ansicpg.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { htmlToText } from '../text/html.ts';
import { decompressRtf, isCompressedRtf, type CompressedRtfInfo } from './rtf-compressed.ts';

export type RtfKind = 'html' | 'text' | 'rtf';

export interface RtfResult {
  /** html: HTML encapsulated with \fromhtml1; text: plain text encapsulated with \fromtext; rtf: ordinary RTF, converted. */
  kind: RtfKind;
  /** The recovered HTML (kind html) or the converted HTML (kind rtf). Converted HTML holds only p, br, b, i, u, s, a (http, https, mailto) and img (data: PNG or JPEG). */
  html?: string;
  /** The text: recovered (kind text) or converted (kind rtf). Not set for kind html. */
  text?: string;
  /** The document's default code page (\ansicpg, or the one \ansi, \mac, \pc or \pca implies). */
  codepage: number;
  /** Pictures kept as data: URLs (kind rtf). */
  images: number;
  /** Remarks about what was left out. */
  notes: string[];
}

// ---------------------------------------------------------------------------
// Code pages

/** \fcharset values to Windows code pages (RTF 1.9.1, the font table). */
const CHARSET_CODEPAGE: Record<number, number> = {
  0: 1252, 77: 10000, 128: 932, 129: 949, 130: 1361, 134: 936, 136: 950, 161: 1253, 162: 1254, 163: 1258,
  177: 1255, 178: 1256, 186: 1257, 204: 1251, 222: 874, 238: 1250, 254: 437, 255: 850,
};

/** Windows code page to an Encoding Standard label. */
function encodingLabel(codepage: number): string | undefined {
  if (codepage >= 1250 && codepage <= 1258) return `windows-${codepage}`;
  const known: Record<number, string> = {
    874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 866: 'ibm866', 10000: 'macintosh', 10007: 'x-mac-cyrillic',
    20866: 'koi8-r', 21866: 'koi8-u', 28591: 'windows-1252', 28592: 'iso-8859-2', 28595: 'iso-8859-5', 28597: 'iso-8859-7', 28605: 'iso-8859-15',
    54936: 'gb18030', 65001: 'utf-8', 20127: 'windows-1252', 1200: 'utf-16le', 51932: 'euc-jp', 50220: 'iso-2022-jp',
  };
  return known[codepage];
}

const decoders = new Map<number, TextDecoder | null>();
function decoderFor(codepage: number): TextDecoder | null {
  if (!decoders.has(codepage)) {
    const label = encodingLabel(codepage);
    let decoder: TextDecoder | null = null;
    try { if (label) decoder = new TextDecoder(label); } catch { decoder = null; }
    decoders.set(codepage, decoder);
  }
  return decoders.get(codepage)!;
}

// ---------------------------------------------------------------------------
// Tokens

type Token =
  | { t: 'open' }
  | { t: 'close' }
  | { t: 'word'; name: string; param: number | undefined }
  | { t: 'symbol'; ch: string }
  | { t: 'byte'; byte: number; escaped: boolean }
  | { t: 'bin'; bytes: Uint8Array };

const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
const isDigit = (c: number) => c >= 0x30 && c <= 0x39;
const hexValue = (c: number) => (isDigit(c) ? c - 0x30 : c >= 0x61 && c <= 0x66 ? c - 87 : c >= 0x41 && c <= 0x46 ? c - 55 : -1);

/** Split RTF into tokens (RTF 1.9.1, "Conventions of an RTF reader"). Line breaks in the file are not text. */
function* tokens(bytes: Uint8Array): Generator<Token> {
  let at = 0;
  const n = bytes.length;
  while (at < n) {
    const c = bytes[at]!;
    if (c === 0x7b) { at++; yield { t: 'open' }; continue; }
    if (c === 0x7d) { at++; yield { t: 'close' }; continue; }
    if (c === 0x0d || c === 0x0a || c === 0) { at++; continue; }
    if (c !== 0x5c) { at++; yield { t: 'byte', byte: c, escaped: false }; continue; }
    at++;
    if (at >= n) break;
    const d = bytes[at]!;
    if (isLetter(d)) {
      const start = at;
      while (at < n && at - start < 32 && isLetter(bytes[at]!)) at++;
      const name = String.fromCharCode(...bytes.subarray(start, at));
      let param: number | undefined;
      const paramStart = at;
      if (at < n && (bytes[at] === 0x2d || isDigit(bytes[at]!))) {
        let p = at + (bytes[at] === 0x2d ? 1 : 0);
        const digits = p;
        while (p < n && p - digits < 10 && isDigit(bytes[p]!)) p++;
        if (p > digits) {
          param = Number(String.fromCharCode(...bytes.subarray(paramStart, p)));
          at = p;
        }
      }
      if (at < n && bytes[at] === 0x20) at++;
      if (name === 'bin' && param !== undefined && param > 0) {
        const length = Math.min(param, n - at);
        yield { t: 'bin', bytes: bytes.subarray(at, at + length) };
        at += length;
        continue;
      }
      yield { t: 'word', name, param };
      continue;
    }
    if (d === 0x27) {
      const hi = at + 1 < n ? hexValue(bytes[at + 1]!) : -1;
      const lo = at + 2 < n ? hexValue(bytes[at + 2]!) : -1;
      if (hi >= 0 && lo >= 0) { at += 3; yield { t: 'byte', byte: hi * 16 + lo, escaped: true }; continue; }
      at++;
      continue;
    }
    at++;
    if (d === 0x0d || d === 0x0a) { yield { t: 'word', name: 'par', param: undefined }; continue; }
    yield { t: 'symbol', ch: String.fromCharCode(d) };
  }
}

// ---------------------------------------------------------------------------
// Recognising encapsulation ([MS-OXRTFEX] 2.2.3.1)

/** Look at no more than the first 10 tokens (group starts and control words) for \fromhtml1 or \fromtext. */
export function encapsulation(bytes: Uint8Array): RtfKind {
  let count = 0;
  for (const token of tokens(bytes)) {
    if (token.t === 'open' || token.t === 'word') {
      if (token.t === 'word' && token.name === 'fromhtml' && token.param === 1) return 'html';
      if (token.t === 'word' && token.name === 'fromtext') return 'text';
      if (++count >= 10) return 'rtf';
      continue;
    }
    // A space after the header words is allowed before the font table; any other token ends the look.
    if (token.t === 'byte' && !token.escaped && token.byte === 0x20) continue;
    return 'rtf';
  }
  return 'rtf';
}

// ---------------------------------------------------------------------------
// The reader

/** Destinations whose text is never shown. */
const SKIP = new Set([
  'colortbl', 'stylesheet', 'info', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf', 'footnote', 'annotation',
  'xe', 'tc', 'txe', 'rxe', 'pn', 'listtable', 'listoverridetable', 'revtbl', 'rsidtbl', 'generator', 'themedata', 'colorschememapping', 'latentstyles',
  'datastore', 'xmlnstbl', 'filetbl', 'objdata', 'objclass', 'objname', 'nonshppict', 'template', 'private', 'userprops', 'docvar', 'mmathPr',
  'pgdsctbl', 'author', 'operator', 'title', 'subject', 'keywords', 'comment', 'doccomm', 'company', 'category', 'manager',
  'bkmkstart', 'bkmkend', 'atnid', 'atnauthor', 'atndate', 'atnref', 'atrfstart', 'atrfend', 'pnseclvl', 'fldtype', 'blipuid', 'wgrffmtfilter',
  'defchp', 'defpap', 'pgptbl', 'protusertbl', 'ftnsep', 'ftnsepc', 'ftncn', 'aftnsep', 'aftnsepc', 'aftncn', 'shpinst', 'sp', 'sn', 'sv', 'picprop',
]);

/** Control words that stand for a character. */
const CHARS: Record<string, string> = {
  lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•', endash: '–', emdash: '—',
  enspace: ' ', emspace: ' ', qmspace: ' ', zwj: '‍', zwnj: '‌', ltrmark: '‎', rtlmark: '‏',
};

interface Field { inst: string; url?: string }
interface Pict { type: string; hex: string; binary?: Uint8Array; width?: number; height?: number }

interface State {
  /** Inside a destination whose content is dropped. */
  skip: boolean;
  /** Inside \*\htmltag (de-encapsulation). */
  htmltag: boolean;
  /** \htmlrtf on: text and control words are not copied (de-encapsulation). */
  htmlrtf: boolean;
  fonttbl: boolean;
  uc: number;
  font: number | undefined;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  hidden: boolean;
  field?: Field;
  inst: boolean;
  result: boolean;
  pict?: Pict;
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A HYPERLINK field instruction's address, when it is http, https or mailto. */
function hyperlink(inst: string): string | undefined {
  const m = /HYPERLINK\s+(?:\\l\s+)?"([^"]*)"|HYPERLINK\s+(\S+)/i.exec(inst);
  const url = (m?.[1] ?? m?.[2] ?? '').trim();
  return /^(https?:|mailto:)/i.test(url) ? url : undefined;
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/**
 * Read RTF bytes. `mode` forces a reading: 'auto' de-encapsulates when the header says so
 * ([MS-OXRTFEX] 2.2.3.1), 'rtf' always converts.
 */
export function readRtf(bytes: Uint8Array, mode: 'auto' | 'rtf' = 'auto'): RtfResult {
  let start = 0;
  while (start < bytes.length && (bytes[start] === 0x20 || bytes[start] === 0x0d || bytes[start] === 0x0a || bytes[start] === 0x09)) start++;
  if (!(bytes[start] === 0x7b && String.fromCharCode(...bytes.subarray(start + 1, start + 5)) === '\\rtf')) {
    throw new ToolError('This is not RTF: it does not start with "{\\rtf"');
  }
  const kind: RtfKind = mode === 'rtf' ? 'rtf' : encapsulation(bytes.subarray(start));
  const notes = new Set<string>();

  let codepage = 1252;
  let deff: number | undefined;
  const fonts = new Map<number, number>();
  let tableFont: number | undefined;

  // Output: text bytes wait in `pending` until something else is written, then are decoded together
  // (so a double-byte character written as two \'hh escapes stays whole).
  let out = '';
  let text = '';
  let paragraph = '';
  const paragraphs: string[] = [];
  let open = { bold: false, italic: false, underline: false, strike: false };
  let pending: number[] = [];
  let pendingPage = 0;
  let pendingState: State | undefined;
  let images = 0;
  let link: string | undefined;

  const decode = (list: number[], page: number): string => {
    const decoder = decoderFor(page);
    if (!decoder) notes.add(`code page ${page} is not supported here; its text was read as Windows-1252`);
    return (decoder ?? decoderFor(1252)!).decode(Uint8Array.from(list));
  };

  // Ordinary RTF: inline formatting as nested b, i, u, s, reopened when it changes.
  const closeInline = () => {
    if (open.strike) paragraph += '</s>';
    if (open.underline) paragraph += '</u>';
    if (open.italic) paragraph += '</i>';
    if (open.bold) paragraph += '</b>';
    open = { bold: false, italic: false, underline: false, strike: false };
  };
  const syncInline = (state: State) => {
    if (open.bold === state.bold && open.italic === state.italic && open.underline === state.underline && open.strike === state.strike) return;
    closeInline();
    if (state.bold) paragraph += '<b>';
    if (state.italic) paragraph += '<i>';
    if (state.underline) paragraph += '<u>';
    if (state.strike) paragraph += '<s>';
    open = { bold: state.bold, italic: state.italic, underline: state.underline, strike: state.strike };
  };
  const endParagraph = () => {
    if (link !== undefined) { closeInline(); paragraph += '</a>'; }
    closeInline();
    paragraphs.push(paragraph === '' ? '<p><br></p>' : `<p>${paragraph}</p>`);
    paragraph = '';
    if (link !== undefined) paragraph += `<a href="${escapeHtml(link)}">`;
  };

  /** Write decoded characters. */
  const write = (chars: string, state: State) => {
    if (chars === '') return;
    if (kind === 'rtf') {
      if (state.inst && state.field) { state.field.inst += chars; return; }
      syncInline(state);
      paragraph += escapeHtml(chars).replace(/\t/g, '&nbsp;&nbsp;&nbsp;&nbsp;');
      text += chars;
    } else {
      out += chars;
    }
  };
  const flush = () => {
    if (pending.length && pendingState) write(decode(pending, pendingPage), pendingState);
    pending = [];
    pendingState = undefined;
  };
  const writeByte = (byte: number, state: State) => {
    const page = state.htmltag ? codepage : fonts.get(state.font ?? deff ?? -1) ?? codepage;
    if (pending.length && page !== pendingPage) flush();
    pending.push(byte);
    pendingPage = page;
    pendingState = state;
  };
  const lineBreak = (state: State, paragraphEnd: boolean) => {
    if (kind === 'rtf') {
      if (paragraphEnd) endParagraph();
      else { syncInline(state); paragraph += '<br>'; }
      text += '\n';
    } else {
      out += '\r\n';
    }
  };

  let state: State = { skip: false, htmltag: false, htmlrtf: false, fonttbl: false, uc: 1, font: undefined, bold: false, italic: false, underline: false, strike: false, hidden: false, inst: false, result: false };
  const stack: State[] = [];
  /** Characters still to skip after a \uN (its ANSI stand-in). */
  let skipChars = 0;
  /** The previous token opened a group, so a control word now names the group's destination. */
  let groupStart = false;
  /** The previous token was \* : the destination may be ignored. */
  let starred = false;
  let depth = 0;

  /** Not copied to the output (still read for state). */
  const hidden = () => state.skip || state.fonttbl || (kind === 'html' && state.htmlrtf && !state.htmltag) || (kind === 'rtf' && state.hidden) || state.pict !== undefined;

  for (const token of tokens(bytes.subarray(start))) {
    if (token.t === 'byte') {
      if (skipChars > 0) { skipChars--; continue; }
      if (state.pict) { if (!token.escaped) state.pict.hex += String.fromCharCode(token.byte); continue; }
      if (state.fonttbl && !state.skip) continue;
      if (hidden()) continue;
      if (!token.escaped && token.byte === 0x09) { flush(); write('\t', state); continue; }
      writeByte(token.byte, state);
      continue;
    }
    if (token.t === 'bin') {
      if (skipChars > 0) { skipChars--; continue; }
      if (state.pict) state.pict.binary = token.bytes;
      continue;
    }
    flush();

    if (token.t === 'open') {
      skipChars = 0;
      stack.push(state);
      state = { ...state };
      depth++;
      groupStart = true;
      starred = false;
      continue;
    }
    if (token.t === 'close') {
      skipChars = 0;
      const closing = state;
      const parent = stack.pop();
      depth--;
      if (!parent) break;
      if (closing.pict && closing.pict !== parent.pict && !parent.skip && kind === 'rtf') emitPicture(closing.pict, parent);
      if (closing.result && !parent.result && closing.field && link !== undefined) { closeInline(); paragraph += '</a>'; link = undefined; }
      if (closing.inst && !parent.inst && closing.field) closing.field.url = hyperlink(closing.field.inst);
      state = parent;
      groupStart = false;
      starred = false;
      if (depth === 0) break;
      continue;
    }
    if (skipChars > 0) {
      skipChars--;
      groupStart = false;
      continue;
    }

    if (token.t === 'symbol') {
      if (token.ch === '*') { starred = groupStart; continue; }
      groupStart = false;
      if (hidden() || (state.inst && kind !== 'rtf')) continue;
      const ch = token.ch;
      if (ch === '\\' || ch === '{' || ch === '}') { writeByte(ch.charCodeAt(0), state); continue; }
      if (ch === '~') write(' ', state);
      else if (ch === '_') write(kind === 'rtf' ? '-' : '­', state);
      else if (ch === '-') write(kind === 'rtf' ? '' : '­', state);
      continue;
    }

    // A control word.
    const { name, param } = token;
    const destination = groupStart;
    groupStart = false;
    const star = starred;
    starred = false;

    if (destination) {
      if (name === 'htmltag' && star && kind === 'html') { state.htmltag = true; continue; }
      if (name === 'fonttbl') { state.fonttbl = true; continue; }
      if (name === 'shppict' && star) continue;
      if (name === 'fldinst' && kind === 'rtf' && state.field) { state.inst = true; state.field.inst = ''; continue; }
      if (name === 'fldrslt' && kind === 'rtf' && state.field) {
        state.result = true;
        if (state.field.url && link === undefined && !hidden()) { syncInline(state); closeInline(); link = state.field.url; paragraph += `<a href="${escapeHtml(link)}">`; }
        continue;
      }
      if (name === 'field') { state.field = { inst: '' }; continue; }
      if (name === 'pict') { state.pict = { type: '', hex: '' }; continue; }
      if (star || SKIP.has(name) || name === 'fldinst' || name === 'mhtmltag') { state.skip = true; continue; }
    }

    if (state.fonttbl) {
      if (name === 'f' && param !== undefined) tableFont = param;
      else if (name === 'fcharset' && param !== undefined && tableFont !== undefined) {
        const page = CHARSET_CODEPAGE[param];
        if (page !== undefined && !fonts.has(tableFont)) fonts.set(tableFont, page);
      } else if (name === 'cpg' && param !== undefined && tableFont !== undefined) fonts.set(tableFont, param);
      continue;
    }
    if (state.pict) {
      if (name === 'pngblip') state.pict.type = 'png';
      else if (name === 'jpegblip') state.pict.type = 'jpeg';
      else if (/^(emf|wmetafile|macpict|pmmetafile|dibitmap|wbitmap)/.test(name)) state.pict.type = name;
      else if (name === 'picwgoal' && param) state.pict.width = Math.round(param / 15);
      else if (name === 'pichgoal' && param) state.pict.height = Math.round(param / 15);
      continue;
    }

    switch (name) {
      // Header and state words: tracked whatever \htmlrtf says.
      case 'ansicpg': if (param !== undefined && param > 0) codepage = param; continue;
      case 'ansi': continue;
      case 'mac': codepage = 10000; continue;
      case 'pc': codepage = 437; continue;
      case 'pca': codepage = 850; continue;
      case 'deff': deff = param; continue;
      case 'f': state.font = param; continue;
      case 'uc': if (param !== undefined && param >= 0) state.uc = param; continue;
      case 'htmlrtf': state.htmlrtf = param !== 0; continue;
      case 'plain': state.bold = state.italic = state.underline = state.strike = state.hidden = false; continue;
      case 'b': state.bold = param !== 0; continue;
      case 'i': state.italic = param !== 0; continue;
      case 'ul': case 'uld': case 'uldb': case 'uldash': case 'ulw': case 'ulwave': case 'ulth': state.underline = param !== 0; continue;
      case 'ulnone': state.underline = false; continue;
      case 'strike': case 'striked': state.strike = param !== 0; continue;
      case 'v': state.hidden = param !== 0; continue;
      case 'u': {
        if (param === undefined) continue;
        skipChars = state.uc;
        if (hidden()) continue;
        // A signed 16-bit value; surrogate pairs arrive as two \u words. Larger values are taken as code points.
        const unit = param < 0 ? param + 65536 : param;
        if (unit >= 0 && unit <= 0x10ffff) write(String.fromCodePoint(unit), state);
        continue;
      }
    }
    if (hidden()) continue;
    if (state.inst && kind !== 'rtf') continue;
    switch (name) {
      case 'par': case 'line': lineBreak(state, name === 'par'); continue;
      case 'sect': case 'page': case 'row': if (kind === 'rtf') lineBreak(state, true); continue;
      case 'tab': case 'cell': case 'nestcell': write('\t', state); continue;
    }
    if (Object.hasOwn(CHARS, name)) write(CHARS[name]!, state);
  }
  flush();

  function emitPicture(pict: Pict, parent: State) {
    if (pict.type !== 'png' && pict.type !== 'jpeg') {
      if (pict.type) notes.add('pictures other than PNG and JPEG (such as WMF and EMF) are left out');
      return;
    }
    let data = pict.binary;
    if (!data) {
      const hex = pict.hex.replace(/[^0-9a-fA-F]/g, '');
      data = new Uint8Array(hex.length >> 1);
      for (let i = 0; i < data.length; i++) data[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    if (data.length === 0) return;
    images++;
    syncInline(parent);
    const size = (pict.width ? ` width="${pict.width}"` : '') + (pict.height ? ` height="${pict.height}"` : '');
    paragraph += `<img src="data:image/${pict.type};base64,${base64(data)}" alt="picture ${images}"${size}>`;
  }

  if (kind === 'html') return { kind, html: out, codepage, images: 0, notes: [...notes] };
  if (kind === 'text') return { kind, text: out, codepage, images: 0, notes: [...notes] };
  if (link !== undefined) { closeInline(); paragraph += '</a>'; }
  closeInline();
  if (paragraph !== '') paragraphs.push(`<p>${paragraph}</p>`);
  while (paragraphs.length && paragraphs[paragraphs.length - 1] === '<p><br></p>') paragraphs.pop();
  return { kind, html: paragraphs.join('\n'), text: text.replace(/[ \t]+$/gm, '').replace(/\n+$/, ''), codepage, images, notes: [...notes] };
}

// ---------------------------------------------------------------------------
// The rtf-to-html and rtf-to-text tools

const textAsHtml = (value: string) => value.replace(/\r\n?/g, '\n').split(/\n{2,}/).map((para) => `<p>${escapeHtml(para).replace(/\n/g, '<br>')}</p>`).join('\n');

const KIND_LABEL: Record<RtfKind, string> = {
  html: 'HTML that Outlook encapsulated (\\fromhtml1), recovered',
  text: 'plain text that Outlook encapsulated (\\fromtext), recovered',
  rtf: 'ordinary RTF, converted',
};

export const rtfConvert: Engine = {
  id: 'rtf-convert',
  outputsFiles: true,
  params: {
    input: { type: 'file', required: true, accept: ['.rtf', 'application/rtf', 'text/rtf', '.bin'], description: 'An RTF file, or a compressed RTF body ("LZFu" or "MELA" header, as stored in an Outlook message\'s PR_RTF_COMPRESSED property).' },
    to: { type: 'enum', values: ['html', 'text'], default: 'html', description: 'What to produce: HTML or plain text.' },
    encapsulated: { type: 'boolean', default: true, description: 'When Outlook stored the original HTML or text inside the RTF (\\fromhtml1 or \\fromtext), return that original. Off converts the RTF itself.' },
    save: { type: 'boolean', default: false, description: 'Also return the result as a file (.html or .txt).' },
  },
  run(args) {
    const file = args.input as FileData;
    let bytes = file.bytes;
    let compressed: CompressedRtfInfo | undefined;
    if (isCompressedRtf(bytes)) {
      const unpacked = decompressRtf(bytes);
      bytes = unpacked.rtf;
      compressed = unpacked.info;
    }
    const result = readRtf(bytes, args.encapsulated === false ? 'rtf' : 'auto');
    const to = args.to as 'html' | 'text';
    const output = to === 'html' ? result.html ?? textAsHtml(result.text ?? '') : result.text ?? htmlToText(result.html ?? '');
    const stem = file.name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'document';
    const files: FileData[] = !args.save ? [] : to === 'html'
      ? [{ name: `${stem}.html`, type: 'text/html', bytes: new TextEncoder().encode(result.kind === 'html' ? output : `<!DOCTYPE html>\n<meta charset="utf-8">\n${output}\n`) }]
      : [{ name: `${stem}.txt`, type: 'text/plain', bytes: new TextEncoder().encode(output) }];
    const summary = `${compressed ? `Compressed RTF (${compressed.type}, ${compressed.compSize + 4} bytes to ${compressed.rawSize}); ` : ''}${KIND_LABEL[result.kind]}`;
    return {
      text: output,
      data: {
        source: result.kind, summary, codepage: result.codepage, images: result.images, characters: output.length, notes: result.notes,
        ...(compressed ? { compressed: { type: compressed.type, compressedBytes: compressed.compSize + 4, rawBytes: compressed.rawSize, crc: `0x${compressed.crc.toString(16).padStart(8, '0')}` } } : {}),
      },
      files,
    };
  },
};
