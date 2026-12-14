// Reading RTF: the original HTML or plain text that Outlook encapsulated in it ([MS-OXRTFEX]
// section 2.2.3), or, for ordinary RTF, HTML and text with its paragraphs, lists, tables, fonts,
// colours, headers, footers, footnotes, links and PNG/JPEG pictures (rtf-doc.ts writes them out).
// Text is decoded in the code page of the current font, or the document's \ansicpg.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { htmlToText } from '../text/html.ts';
import { decompressRtf, isCompressedRtf, type CompressedRtfInfo } from './rtf-compressed.ts';
import {
  RtfDocument, borderStyle, escapeHtml, isHeaderFooter, listKind, newCellDef,
  type Border, type CharFormat, type ListDef, type ListLevel, type ParaFormat, type PnDef, type RowDef, type Story,
} from './rtf-doc.ts';
import { charCodes } from '../extremes.ts';
import { safeHtml } from './safe-html.ts';

export type RtfKind = 'html' | 'text' | 'rtf';

export interface RtfResult {
  /** html: HTML encapsulated with \fromhtml1; text: plain text encapsulated with \fromtext; rtf: ordinary RTF, converted. */
  kind: RtfKind;
  /**
   * The recovered HTML (kind html) or the converted HTML (kind rtf). Converted HTML holds only p, h1-h6, br, hr, b, i, u, s, sup, sub,
   * span, ul, ol, li, table, colgroup, col, tr, td, a (http, https, mailto) and img (data: PNG or JPEG), with style attributes built
   * from a fixed list of properties.
   */
  html?: string;
  /** The text: recovered (kind text) or converted (kind rtf). Not set for kind html. */
  text?: string;
  /** The document's default code page (\ansicpg, or the one \ansi, \mac, \pc or \pca implies). */
  codepage: number;
  /** Pictures kept as data: URLs (kind rtf). */
  images: number;
  /** Tables written (kind rtf), nested ones included. */
  tables: number;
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
      const name = charCodes(bytes.subarray(start, at));
      let param: number | undefined;
      const paramStart = at;
      if (at < n && (bytes[at] === 0x2d || isDigit(bytes[at]!))) {
        let p = at + (bytes[at] === 0x2d ? 1 : 0);
        const digits = p;
        while (p < n && p - digits < 10 && isDigit(bytes[p]!)) p++;
        if (p > digits) {
          param = Number(charCodes(bytes.subarray(paramStart, p)));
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
/** Read in ordinary RTF rather than skipped. */
const NATIVE_READ = new Set(['colortbl', 'stylesheet', 'listtable', 'listoverridetable', 'footnote', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf']);
/** Skipped in ordinary RTF: list markers repeated for old readers, and the plain-text stand-in for nested tables. */
const NATIVE_SKIP = new Set(['pntext', 'listtext', 'nonesttables']);

/** Control words that stand for a character. */
const CHARS: Record<string, string> = {
  lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•', endash: '–', emdash: '—',
  enspace: ' ', emspace: ' ', qmspace: ' ', zwj: '‍', zwnj: '‌', ltrmark: '‎', rtlmark: '‏',
};

interface Field { inst: string; url?: string }
interface Pict { type: string; hex: string; binary?: Uint8Array; width?: number; height?: number }
interface StyleDef { name: string; outline: number }

interface State extends CharFormat {
  /** Inside a destination whose content is dropped. */
  skip: boolean;
  /** Inside \*\htmltag (de-encapsulation). */
  htmltag: boolean;
  /** \htmlrtf on: text and control words are not copied (de-encapsulation). */
  htmlrtf: boolean;
  fonttbl: boolean;
  uc: number;
  hidden: boolean;
  field?: Field;
  inst: boolean;
  result: boolean;
  pict?: Pict;
  // Paragraph formatting (ordinary RTF).
  align: ParaFormat['align'];
  li: number; ri: number; fi: number; sb: number; sa: number; sl: number; slmult: boolean;
  intbl: boolean;
  itap: number;
  ls: number;
  ilvl: number;
  style: number;
  outline: number;
  pn?: PnDef;
  rule: boolean;
  // Tables of the header, read rather than shown.
  colortbl: boolean;
  stylesheet: boolean;
  styleDef?: StyleDef;
  listTable: boolean;
  listDef?: ListDef;
  levelDef?: ListLevel;
  override?: { listId: number; ls: number };
  pnDef?: PnDef;
  nestProps: boolean;
  /** Inside \*\defchp: the document's default character formatting. */
  defchp: boolean;
  /** Set on the group that began a header, footer or footnote: the story to go back to. */
  storyOuter?: Story;
}

const CHAR_RESET = { bold: false, italic: false, underline: false, strike: false, hidden: false, script: undefined, fs: 24, cf: 0, bg: 0, smallCaps: false, caps: false } as const;
const PARA_RESET = { align: 'left', li: 0, ri: 0, fi: 0, sb: 0, sa: 0, sl: 0, slmult: false, intbl: false, itap: 0, ls: 0, ilvl: 0, style: 0, outline: -1, pn: undefined, rule: false } as const;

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

const FAMILY: Record<string, string> = { froman: 'serif', fswiss: 'sans-serif', fmodern: 'monospace', fscript: 'cursive', fdecor: 'fantasy' };
const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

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
  const native = kind === 'rtf';
  const notes = new Set<string>();
  const doc = new RtfDocument();
  const fonts = doc.fonts;

  let codepage = 1252;
  let tableFont: number | undefined;
  const namedFonts = new Set<number>();
  let color: { r: number; g: number; b: number; set: boolean } = { r: 0, g: 0, b: 0, set: false };
  const styles = new Map<number, StyleDef>();
  const listDefs: ListDef[] = [];
  const overrides: { listId: number; ls: number }[] = [];
  const rowDefs: RowDef[] = [];
  let rowDef: RowDef | undefined;
  let cellDef = newCellDef();
  /** Where border words go: a side of the cell being defined, the paragraph, or nowhere (row borders). */
  let borderTarget: Border | 'para' | undefined;

  // Encapsulated output: text bytes wait in `pending` until something else is written, then are decoded
  // together (so a double-byte character written as two \'hh escapes stays whole).
  let out = '';
  let pending: number[] = [];
  let pendingPage = 0;
  let pendingState: State | undefined;

  const decode = (list: number[], page: number): string => {
    const decoder = decoderFor(page);
    if (!decoder) notes.add(`code page ${page} is not supported here; its text was read as Windows-1252`);
    return (decoder ?? decoderFor(1252)!).decode(Uint8Array.from(list));
  };

  /** Write decoded characters. */
  const write = (chars: string, state: State) => {
    if (chars === '') return;
    if (!native) { out += chars; return; }
    if (state.inst && state.field) { state.field.inst += chars; return; }
    doc.write(chars, state);
  };
  const flush = () => {
    if (pending.length && pendingState) write(decode(pending, pendingPage), pendingState);
    pending = [];
    pendingState = undefined;
  };
  const writeByte = (byte: number, state: State) => {
    const page = state.htmltag ? codepage : fonts.get(state.font ?? doc.deff ?? -1)?.codepage ?? codepage;
    if (pending.length && page !== pendingPage) flush();
    pending.push(byte);
    pendingPage = page;
    pendingState = state;
  };

  const depthOf = (state: State) => (state.itap > 0 ? state.itap : state.intbl ? 1 : 0);
  const paraFormat = (state: State): ParaFormat => {
    const def = styles.get(state.style);
    const named = def && /^heading\s*([1-6])$/i.exec(def.name.trim());
    let heading = named ? Number(named[1]) : def && def.outline >= 0 && def.outline <= 5 ? def.outline + 1 : undefined;
    if (state.outline >= 0 && state.outline <= 5) heading = state.outline + 1;
    let list: ParaFormat['list'];
    if (state.ls > 0) {
      const override = overrides.find((item) => item.ls === state.ls);
      const level = listDefs.find((item) => override && item.id === override.listId)?.levels[state.ilvl];
      list = { key: `ls${state.ls}`, level: Math.min(Math.max(state.ilvl, 0), 8), kind: level ? listKind(level.nfc) : 'bullet', start: level?.start ?? 1 };
    } else if (state.pn) {
      list = { key: `pn:${state.pn.kind}`, level: Math.min(Math.max(state.pn.level - 1, 0), 8), kind: state.pn.kind, start: state.pn.start };
    }
    return { align: state.align, li: state.li, ri: state.ri, fi: state.fi, sb: state.sb, sa: state.sa, sl: state.sl, slmult: state.slmult, heading: list ? undefined : heading, list, rule: state.rule };
  };

  let state: State = {
    skip: false, htmltag: false, htmlrtf: false, fonttbl: false, uc: 1, font: undefined, inst: false, result: false,
    ...CHAR_RESET, ...PARA_RESET, colortbl: false, stylesheet: false, listTable: false, nestProps: false, defchp: false,
  };
  const stack: State[] = [];
  /** Characters still to skip after a \uN (its ANSI stand-in). */
  let skipChars = 0;
  /** The previous token opened a group, so a control word now names the group's destination. */
  let groupStart = false;
  /** The previous token was \* : the destination may be ignored. */
  let starred = false;
  let depth = 0;
  let rootClosed = false;

  /** Not copied to the output (still read for state). */
  const hidden = () => state.skip || state.fonttbl || state.pict !== undefined
    || (kind === 'html' && state.htmlrtf && !state.htmltag)
    || (native && (state.hidden || state.colortbl || state.stylesheet || state.listTable || state.pnDef !== undefined || state.defchp));

  for (const token of tokens(bytes.subarray(start))) {
    if (token.t === 'byte') {
      if (skipChars > 0) { skipChars--; continue; }
      if (rootClosed && !token.escaped && (token.byte === 0x20 || token.byte === 0x09)) continue;
      if (state.pict) { if (!token.escaped) state.pict.hex += String.fromCharCode(token.byte); continue; }
      if (state.skip) continue;
      if (native && state.colortbl) {
        if (token.byte === 0x3b && !token.escaped) {
          doc.colors.push(color.set ? `#${hex2(color.r)}${hex2(color.g)}${hex2(color.b)}` : undefined);
          color = { r: 0, g: 0, b: 0, set: false };
        }
        continue;
      }
      if (state.fonttbl) {
        if (native && tableFont !== undefined && !namedFonts.has(tableFont)) {
          const font = fonts.get(tableFont);
          if (font && token.byte === 0x3b) namedFonts.add(tableFont);
          else if (font && token.byte >= 0x20) font.name += String.fromCharCode(token.byte);
        }
        continue;
      }
      if (native && state.styleDef && !state.skip) {
        if (token.byte !== 0x3b) state.styleDef.name += String.fromCharCode(token.byte);
        continue;
      }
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
      // Each group in the style sheet defines one style.
      if (native && state.stylesheet && !state.styleDef) state.styleDef = { name: '', outline: -1 };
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
      if (closing.pict && closing.pict !== parent.pict && !parent.skip && native) emitPicture(closing.pict, parent);
      if (closing.result && !parent.result && closing.field && native) doc.linkEnd();
      if (closing.inst && !parent.inst && closing.field) {
        closing.field.url = hyperlink(closing.field.inst);
        const linked = /INCLUDEPICTURE\s+(?:\\d\s+)?"([^"]*)"/i.exec(closing.field.inst);
        if (linked) notes.add(`a linked picture (${linked[1]!.slice(0, 120)}) is not fetched; only a copy stored in the document is shown`);
      }
      if (closing.storyOuter && closing.storyOuter !== parent.storyOuter) doc.end(closing.storyOuter);
      state = parent;
      groupStart = false;
      starred = false;
      // The outermost group closed. Anything after it that is not blank means a stray "}" closed it early
      // and the rest is read too, so no text is lost; a further unmatched "}" ends the reading.
      if (depth === 0) rootClosed = true;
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
      if (hidden() || (state.inst && !native)) continue;
      const ch = token.ch;
      if (ch === '\\' || ch === '{' || ch === '}') { writeByte(ch.charCodeAt(0), state); continue; }
      if (ch === '~') write(' ', state);
      else if (ch === '_') write(native ? '-' : '­', state);
      else if (ch === '-') write(native ? '' : '­', state);
      continue;
    }

    // A control word.
    const { name, param } = token;
    const destination = groupStart;
    groupStart = false;
    const star = starred;
    starred = false;
    const on = param !== 0;

    if (destination) {
      if (name === 'htmltag' && star && kind === 'html') { state.htmltag = true; continue; }
      if (name === 'fonttbl') { state.fonttbl = true; continue; }
      if (name === 'shppict' && star) continue;
      if (native) {
        if (name === 'colortbl') { state.colortbl = true; color = { r: 0, g: 0, b: 0, set: false }; continue; }
        if (name === 'stylesheet') { state.stylesheet = true; continue; }
        if (name === 'listtable' || name === 'listoverridetable') { state.listTable = true; continue; }
        if (state.listTable && name === 'list') { state.listDef = { id: 0, levels: [] }; listDefs.push(state.listDef); continue; }
        if (state.listTable && name === 'listlevel' && state.listDef) { state.levelDef = { nfc: 0, start: 1 }; state.listDef.levels.push(state.levelDef); continue; }
        if (state.listTable && name === 'listoverride') { state.override = { listId: 0, ls: 0 }; overrides.push(state.override); continue; }
        if (name === 'pn' && !state.skip) {
          state.pnDef = { kind: 'decimal', level: 1, start: 1 };
          stack[stack.length - 1]!.pn = state.pnDef;
          continue;
        }
        if (name === 'nesttableprops' && star) { state.nestProps = true; continue; }
        if (name === 'defchp' && star) { state.defchp = true; continue; }
        if ((name === 'footnote' || isHeaderFooter(name)) && !state.skip && !hidden()) { state.storyOuter = doc.begin(name); continue; }
        if (name === 'fldinst' && state.field) { state.inst = true; state.field.inst = ''; continue; }
        if (name === 'fldrslt' && state.field) {
          state.result = true;
          if (state.field.url && !hidden()) doc.linkStart(state.field.url);
          continue;
        }
        if (name === 'field') { state.field = { inst: '' }; continue; }
        if (name === 'pict') { state.pict = { type: '', hex: '' }; continue; }
        if (star || (SKIP.has(name) && !NATIVE_READ.has(name)) || NATIVE_SKIP.has(name) || name === 'fldinst') { state.skip = true; continue; }
      } else {
        if (name === 'field') { state.field = { inst: '' }; continue; }
        if (name === 'pict') { state.pict = { type: '', hex: '' }; continue; }
        if (star || SKIP.has(name) || name === 'fldinst' || name === 'mhtmltag') { state.skip = true; continue; }
      }
    }

    if (state.fonttbl) {
      if (name === 'f' && param !== undefined) {
        tableFont = param;
        if (!fonts.has(param)) fonts.set(param, { name: '' });
      } else if (tableFont !== undefined && fonts.has(tableFont)) {
        const font = fonts.get(tableFont)!;
        if (name === 'fcharset' && param !== undefined) {
          const page = CHARSET_CODEPAGE[param];
          if (page !== undefined && font.codepage === undefined) font.codepage = page;
        } else if (name === 'cpg' && param !== undefined) font.codepage = param;
        else if (Object.hasOwn(FAMILY, name)) font.family = FAMILY[name];
      }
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
    if (native) {
      if (state.defchp) {
        if (name === 'f' && param !== undefined) doc.baseFont = param;
        else if (name === 'fs' && param !== undefined && param > 0) doc.baseFs = param;
        continue;
      }
      if (state.colortbl) {
        if ((name === 'red' || name === 'green' || name === 'blue') && param !== undefined) { color[name === 'red' ? 'r' : name === 'green' ? 'g' : 'b'] = param; color.set = true; }
        continue;
      }
      if (state.stylesheet) {
        if (state.styleDef && !state.skip) {
          if (name === 's' && param !== undefined) styles.set(param, state.styleDef);
          else if (name === 'outlinelevel' && param !== undefined) state.styleDef.outline = param;
        }
        continue;
      }
      if (state.listTable) {
        if (name === 'listid' && param !== undefined) { if (state.override) state.override.listId = param; else if (state.listDef && !state.levelDef) state.listDef.id = param; }
        else if (name === 'ls' && param !== undefined && state.override) state.override.ls = param;
        else if ((name === 'levelnfc' || name === 'levelnfcn') && param !== undefined && state.levelDef) state.levelDef.nfc = param;
        else if (name === 'levelstartat' && param !== undefined && state.levelDef) state.levelDef.start = param;
        continue;
      }
      if (state.pnDef) {
        const pn = state.pnDef;
        const kinds: Record<string, PnDef['kind']> = { pndec: 'decimal', pnucltr: 'upperLetter', pnlcltr: 'lowerLetter', pnucrm: 'upperRoman', pnlcrm: 'lowerRoman', pnlvlblt: 'bullet' };
        if (Object.hasOwn(kinds, name)) pn.kind = kinds[name]!;
        else if (name === 'pnlvl' && param !== undefined) pn.level = Math.min(Math.max(param, 1), 9);
        else if (name === 'pnstart' && param !== undefined) pn.start = param;
        continue;
      }
    }

    switch (name) {
      // Header and state words: tracked whatever \htmlrtf says.
      case 'ansicpg': if (param !== undefined && param > 0) codepage = param; continue;
      case 'ansi': continue;
      case 'mac': codepage = 10000; continue;
      case 'pc': codepage = 437; continue;
      case 'pca': codepage = 850; continue;
      case 'deff': doc.deff = param; if (state.font === undefined) state.font = param; continue;
      case 'f': state.font = param; continue;
      case 'uc': if (param !== undefined && param >= 0) state.uc = param; continue;
      case 'htmlrtf': state.htmlrtf = on; continue;
      case 'plain': Object.assign(state, CHAR_RESET); state.font = doc.deff; continue;
      case 'b': state.bold = on; continue;
      case 'i': state.italic = on; continue;
      case 'ul': case 'uld': case 'uldb': case 'uldash': case 'ulw': case 'ulwave': case 'ulth': state.underline = on; continue;
      case 'ulnone': state.underline = false; continue;
      case 'strike': case 'striked': state.strike = on; continue;
      case 'v': state.hidden = on; continue;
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
    if (native) {
      switch (name) {
        // Characters.
        case 'fs': if (param !== undefined && param > 0) state.fs = Math.min(param, 3276); continue;
        case 'cf': state.cf = param ?? 0; continue;
        case 'cb': case 'highlight': case 'chcbpat': state.bg = param ?? 0; continue;
        case 'super': state.script = on ? 'super' : undefined; continue;
        case 'sub': state.script = on ? 'sub' : undefined; continue;
        case 'nosupersub': state.script = undefined; continue;
        case 'scaps': state.smallCaps = on; continue;
        case 'caps': state.caps = on; continue;
        // Paragraphs.
        case 'pard': Object.assign(state, PARA_RESET); continue;
        case 'ql': state.align = 'left'; continue;
        case 'qc': state.align = 'center'; continue;
        case 'qr': state.align = 'right'; continue;
        case 'qj': case 'qd': state.align = 'justify'; continue;
        case 'li': case 'lin': state.li = param ?? 0; continue;
        case 'ri': case 'rin': state.ri = param ?? 0; continue;
        case 'fi': state.fi = param ?? 0; continue;
        case 'sb': state.sb = param ?? 0; continue;
        case 'sa': state.sa = param ?? 0; continue;
        case 'sl': state.sl = param ?? 0; continue;
        case 'slmult': state.slmult = param === 1; continue;
        case 'intbl': state.intbl = true; continue;
        case 'itap': state.itap = Math.min(Math.max(param ?? 0, 0), 32); continue;
        case 'ls': state.ls = param ?? 0; continue;
        case 'ilvl': state.ilvl = param ?? 0; continue;
        case 's': state.style = param ?? 0; continue;
        case 'outlinelevel': state.outline = param ?? -1; continue;
        // Borders: of the cell being defined, or of the paragraph (an empty paragraph with one is a rule).
        case 'brdrt': case 'brdrb': case 'box': borderTarget = 'para'; continue;
        case 'brdrl': case 'brdrr': case 'trbrdrt': case 'trbrdrb': case 'trbrdrl': case 'trbrdrr': case 'trbrdrh': case 'trbrdrv': borderTarget = undefined; continue;
        case 'clbrdrt': borderTarget = cellDef.borders.top = {}; continue;
        case 'clbrdrl': borderTarget = cellDef.borders.left = {}; continue;
        case 'clbrdrb': borderTarget = cellDef.borders.bottom = {}; continue;
        case 'clbrdrr': borderTarget = cellDef.borders.right = {}; continue;
        case 'brdrw': if (borderTarget && borderTarget !== 'para' && param !== undefined) borderTarget.width = param; continue;
        case 'brdrcf': if (borderTarget && borderTarget !== 'para' && param !== undefined) borderTarget.color = param; continue;
        // Table rows: \trowd starts a row definition, \cellx ends each cell's.
        case 'trowd': {
          const level = state.nestProps ? Math.max(2, depthOf(state)) : 1;
          rowDef = rowDefs[level] = { left: 0, align: 'left', cells: [] };
          cellDef = newCellDef();
          borderTarget = undefined;
          continue;
        }
        case 'trleft': if (rowDef) rowDef.left = param ?? 0; continue;
        case 'trql': if (rowDef) rowDef.align = 'left'; continue;
        case 'trqc': if (rowDef) rowDef.align = 'center'; continue;
        case 'trqr': if (rowDef) rowDef.align = 'right'; continue;
        case 'clmgf': cellDef.hmerge = 1; continue;
        case 'clmrg': cellDef.hmerge = 2; continue;
        case 'clvmgf': cellDef.vmerge = 1; continue;
        case 'clvmrg': cellDef.vmerge = 2; continue;
        case 'clcbpat': cellDef.shade = param ?? 0; continue;
        case 'cellx': {
          if (rowDef) rowDef.cells.push({ ...cellDef, right: param ?? 0 });
          cellDef = newCellDef();
          borderTarget = undefined;
          continue;
        }
      }
      const style = borderStyle(name);
      if (style && borderTarget) {
        if (borderTarget === 'para') state.rule = style !== 'none';
        else borderTarget.style = style;
        continue;
      }
    }
    if (hidden()) continue;
    if (state.inst && !native) continue;
    if (!native) {
      switch (name) {
        case 'par': case 'line': out += '\r\n'; continue;
        case 'tab': case 'cell': case 'nestcell': write('\t', state); continue;
      }
      if (Object.hasOwn(CHARS, name)) write(CHARS[name]!, state);
      continue;
    }
    switch (name) {
      case 'par': doc.paragraph(paraFormat(state), depthOf(state)); continue;
      case 'line': doc.lineBreak(state); continue;
      case 'sect': if (doc.hasText) doc.paragraph(paraFormat(state), depthOf(state)); continue;
      case 'page': if (doc.hasText) doc.paragraph(paraFormat(state), depthOf(state)); doc.pageBreak(); continue;
      case 'tab': write('\t', state); continue;
      case 'cell': doc.cell(1, paraFormat(state)); continue;
      case 'nestcell': doc.cell(Math.max(2, depthOf(state)), paraFormat(state)); continue;
      case 'row': doc.row(1, rowDefs[1] ?? { left: 0, align: 'left', cells: [] }, paraFormat(state)); continue;
      case 'nestrow': { const level = Math.max(2, depthOf(state)); doc.row(level, rowDefs[level] ?? { left: 0, align: 'left', cells: [] }, paraFormat(state)); continue; }
      case 'chftn': if (!doc.inFootnote) write(String(doc.footnoteCount + 1), state); continue;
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
    const size = (pict.width ? ` width="${pict.width}"` : '') + (pict.height ? ` height="${pict.height}"` : '');
    doc.image(`<img src="data:image/${pict.type};base64,${base64(data)}" alt="picture ${doc.images + 1}"${size}>`, parent);
  }

  if (kind === 'html') return { kind, html: out, codepage, images: 0, tables: 0, notes: [...notes] };
  if (kind === 'text') return { kind, text: out, codepage, images: 0, tables: 0, notes: [...notes] };
  const result = doc.finish();
  return { kind, html: result.html, text: result.text, codepage, images: doc.images, tables: doc.tableCount, notes: [...notes] };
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
    input: { type: 'file', required: true, accept: ['.rtf', 'application/rtf', 'text/rtf', '.bin'], description: 'An .rtf file (from Word, WordPad or an Outlook email). A compressed RTF body taken out of an Outlook message (PR_RTF_COMPRESSED, "LZFu" or "MELA" header) also works.' },
    to: { type: 'enum', values: ['html', 'text'], default: 'html', description: 'What to produce: HTML or plain text.' },
    encapsulated: { type: 'boolean', default: true, description: 'Use the original email HTML or text when Outlook kept it inside the RTF (\\fromhtml1 or \\fromtext). Off converts the RTF itself.' },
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
    // Encapsulated HTML is whatever the sender wrote, scripts included: only safe formatting is kept.
    if (to === 'html' && result.kind === 'html' && result.html !== undefined) {
      const safe = safeHtml(result.html);
      result.html = safe.html;
      if (safe.removed) result.notes.push(`${safe.removed} unsafe or unsupported part${safe.removed === 1 ? ' was' : 's were'} removed from the encapsulated HTML (scripts, styles, frames, forms, event handlers, unsafe links)`);
    }
    const output = to === 'html' ? result.html ?? textAsHtml(result.text ?? '') : result.text ?? htmlToText(result.html ?? '');
    const stem = file.name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'document';
    const files: FileData[] = !args.save ? [] : to === 'html'
      ? [{ name: `${stem}.html`, type: 'text/html', bytes: new TextEncoder().encode(`<!DOCTYPE html>\n<meta charset="utf-8">\n${output}\n`) }]
      : [{ name: `${stem}.txt`, type: 'text/plain', bytes: new TextEncoder().encode(output) }];
    const summary = `${compressed ? `Compressed RTF (${compressed.type}, ${compressed.compSize + 4} bytes to ${compressed.rawSize}); ` : ''}${KIND_LABEL[result.kind]}`;
    return {
      text: output,
      data: {
        source: result.kind, summary, codepage: result.codepage, images: result.images, tables: result.tables, characters: output.length, notes: result.notes,
        ...(compressed ? { compressed: { type: compressed.type, compressedBytes: compressed.compSize + 4, rawBytes: compressed.rawSize, crc: `0x${compressed.crc.toString(16).padStart(8, '0')}` } } : {}),
      },
      files,
    };
  },
};
