// Subtitle files in JavaScript: SubRip (SRT), WebVTT, ASS/SSA, YouTube SBV, TTML
// (DFXP) and Scenarist SCC are read into one list of cues and written back out.
// A cue's text keeps line breaks and three kinds of styling, written as <i>, <b>
// and <u>, because every format here can carry them; anything else is dropped.
// SCC holds CEA-608 caption codes: pop-on, roll-up and paint-on captions are
// read, and pop-on captions are written. Only extract-subtitles, which reads
// tracks out of a video, needs FFmpeg.
import { ToolError, type Engine, type FileData, type ToolResult } from '../../registry.ts';
import { parseXml, type XmlEl } from '../office/xml.ts';
import { checkInputs, ffmpeg, input, jobName, MEDIA_PARAM, only, stem, VIDEO_ACCEPT } from './core.ts';
import { probe } from './info.ts';

export interface Cue {
  /** Milliseconds from the start. */
  start: number;
  end: number;
  /** Lines joined by \n; <i>, <b> and <u> (and their closing tags) are the only markup. */
  text: string;
}

export const SUB_FORMATS = ['srt', 'vtt', 'ass', 'ssa', 'sbv', 'ttml', 'scc'] as const;
export type SubFormat = (typeof SUB_FORMATS)[number];
export const WRITE_FORMATS = ['srt', 'vtt', 'ass', 'sbv', 'ttml', 'scc'] as const;
export type WriteFormat = (typeof WRITE_FORMATS)[number];

export const FORMAT_NAMES: Record<SubFormat, string> = {
  srt: 'SubRip (SRT)', vtt: 'WebVTT', ass: 'Advanced SubStation Alpha (ASS)', ssa: 'SubStation Alpha (SSA)', sbv: 'YouTube SBV', ttml: 'TTML (DFXP)', scc: 'Scenarist SCC',
};
const MIME: Record<WriteFormat, string> = { srt: 'application/x-subrip', vtt: 'text/vtt', ass: 'text/x-ssa', sbv: 'text/plain', ttml: 'application/ttml+xml', scc: 'text/plain' };

const clean = (source: string) => (source.charCodeAt(0) === 0xfeff ? source.slice(1) : source).replace(/\r\n?/g, '\n');

/** Text without the styling tags. */
export const plain = (text: string) => text.replace(/<\/?[ibu]>/g, '');

/** Close any styling tag left open and drop closing tags with no opening, so every format can write it. */
function balance(text: string): string {
  const open: string[] = [];
  let out = '';
  for (const part of text.split(/(<\/?[ibu]>)/)) {
    const tag = /^<(\/?)([ibu])>$/.exec(part);
    if (!tag) { out += part; continue; }
    if (!tag[1]) { open.push(tag[2]!); out += part; continue; }
    const at = open.lastIndexOf(tag[2]!);
    if (at < 0) continue;
    // Close in order, reopening anything that was opened later.
    const later = open.splice(at);
    out += later.reverse().map((t) => `</${t}>`).join('') + later.slice(0, -1).reverse().map((t) => `<${t}>`).join('');
    open.push(...later.slice(0, -1).reverse());
  }
  return out + open.reverse().map((t) => `</${t}>`).join('');
}

/** Trim each line and drop empty lines at the ends. */
const tidy = (text: string) => balance(text.split('\n').map((line) => line.replace(/[ \t]+/g, ' ').trim()).join('\n').replace(/^\n+|\n+$/g, ''));

// Times

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** "01:02:03,456" style, with the separator and hour width chosen per format. */
export function stamp(ms: number, separator = ',', hourWidth = 2): string {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3_600_000), m = Math.floor(t / 60_000) % 60, s = Math.floor(t / 1000) % 60;
  return `${pad(h, hourWidth)}:${pad(m)}:${pad(s)}${separator}${pad(t % 1000, 3)}`;
}

/** "1:02:03.45" for ASS (centiseconds). */
function assStamp(ms: number): string {
  const cs = Math.max(0, Math.round(ms / 10));
  const h = Math.floor(cs / 360_000), m = Math.floor(cs / 6000) % 60, s = Math.floor(cs / 100) % 60;
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs % 100)}`;
}

/** "[h:]mm:ss[.,]fff" (any digits for the fraction) to milliseconds. */
function readClock(text: string): number | undefined {
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d+))?$/.exec(text.trim());
  if (!match) return undefined;
  const fraction = match[4] ? Number(`0.${match[4]}`) : 0;
  return Math.round((Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + fraction) * 1000);
}

const TIMING = /^\s*((?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d+)?)\s*-->\s*((?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d+)?)/;

// HTML-like text (SRT and WebVTT)

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lrm: '\u200e', rlm: '\u200f' };
const decodeEntities = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
  if (body[0] === '#') {
    const code = body[1] === 'x' || body[1] === 'X' ? Number.parseInt(body.slice(2), 16) : Number(body.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  }
  return ENTITIES[body.toLowerCase()] ?? whole;
});

/** Keep <i>, <b> and <u>, write a WebVTT voice tag <v Name> as "Name: ", drop every other tag (font, c, ruby, timestamps), decode entities. */
function fromHtml(text: string): string {
  // Meeting captions (Teams, for one) name the speaker only in the voice tag.
  const kept = text.replace(/<v(?:\.[^\s>]*)?\s+([^>]*[^\s>])\s*>/gi, '$1: ').replace(/<\s*(\/?)\s*([a-z0-9]+)(?:[.\s][^>]*)?>/gi, (_, close: string, name: string) => {
    const tag = name.toLowerCase();
    return tag === 'i' || tag === 'b' || tag === 'u' ? `<${close}${tag}>` : '';
  }).replace(/<\d[^>]*>/g, '');
  // Entities are decoded after the tags are read, so &lt;i&gt; stays text.
  return kept.split(/(<\/?[ibu]>)/).map((part, i) => (i % 2 ? part : decodeEntities(part))).join('');
}

/** Escape what WebVTT needs escaped, keeping the styling tags. */
const toHtml = (text: string) => text.split(/(<\/?[ibu]>)/).map((part, i) => (i % 2 ? part : part.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'))).join('');

// Readers

/** SRT and WebVTT: a timing line, then text up to a blank line. Numbers, notes and style blocks are skipped. */
function readTimed(source: string, vtt: boolean): Cue[] {
  const lines = clean(source).split('\n');
  const cues: Cue[] = [];
  for (let i = 0; i < lines.length; i++) {
    const timing = TIMING.exec(lines[i]!);
    if (!timing) continue;
    const start = readClock(timing[1]!), end = readClock(timing[2]!);
    const text: string[] = [];
    let j = i + 1;
    for (; j < lines.length && lines[j]!.trim() !== ''; j++) {
      // A timing line straight after another means the previous cue had no blank line after it.
      if (TIMING.exec(lines[j]!)) break;
      text.push(lines[j]!);
    }
    // In SRT a lone number before the next timing line is that cue's index, not text.
    if (!vtt && j < lines.length && TIMING.exec(lines[j]!) && /^\d+$/.test(text.at(-1)?.trim() ?? '')) text.pop();
    i = j - 1;
    if (start === undefined || end === undefined) continue;
    // SRT made from ASS often keeps override blocks such as {\an8}; they are not text.
    cues.push({ start, end, text: tidy(fromHtml(text.join('\n').replace(/\{\\[^}]*\}/g, ''))) });
  }
  return cues;
}

/** Override blocks {\i1} become tags; drawings ({\p1} ... {\p0}) and other overrides are dropped. */
function fromAss(text: string): string {
  let drawing = false;
  let out = '';
  for (const part of text.split(/(\{[^}]*\})/)) {
    if (part.startsWith('{') && part.endsWith('}')) {
      for (const [, tag, value] of part.matchAll(/\\(i|b|u|p|r)(\d*)/g)) {
        if (tag === 'p') drawing = Number(value || 0) > 0;
        else if (tag === 'r') out += '</i></b></u>';
        else out += Number(value || 0) > 0 ? `<${tag}>` : `</${tag}>`;
      }
      continue;
    }
    // A backslash that the writer kept from reading as \N, \n or \h has a word joiner after it (see assText).
    if (!drawing) out += part.replace(/\\N/g, '\n').replace(/\\n/g, '\n').replace(/\\h/g, ' ').replace(/\\\u2060(?=[Nnh])/g, '\\');
  }
  return out;
}

function readAss(source: string): Cue[] {
  const cues: Cue[] = [];
  let section = '';
  let format: string[] = [];
  for (const line of clean(source).split('\n')) {
    const head = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (head) { section = head[1]!.toLowerCase(); continue; }
    if (section !== 'events') continue;
    const field = /^\s*([A-Za-z]+)\s*:\s?(.*)$/.exec(line);
    if (!field) continue;
    if (field[1]!.toLowerCase() === 'format') { format = field[2]!.split(',').map((name) => name.trim().toLowerCase()); continue; }
    if (field[1]!.toLowerCase() !== 'dialogue') continue;
    const names = format.length ? format : ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
    // The text is the last field and may itself contain commas.
    const values = field[2]!.split(',');
    const fixed = values.slice(0, names.length - 1);
    const text = values.slice(names.length - 1).join(',');
    const get = (name: string) => fixed[names.indexOf(name)]?.trim() ?? '';
    const start = readClock(get('start')), end = readClock(get('end'));
    if (start === undefined || end === undefined) continue;
    cues.push({ start, end, text: tidy(fromAss(text)) });
  }
  return cues;
}

function readSbv(source: string): Cue[] {
  const lines = clean(source).split('\n');
  const cues: Cue[] = [];
  const timing = /^\s*(\d+:\d{1,2}:\d{1,2}(?:\.\d+)?)\s*,\s*(\d+:\d{1,2}:\d{1,2}(?:\.\d+)?)\s*$/;
  for (let i = 0; i < lines.length; i++) {
    const match = timing.exec(lines[i]!);
    if (!match) continue;
    const text: string[] = [];
    let j = i + 1;
    for (; j < lines.length && lines[j]!.trim() !== '' && !timing.test(lines[j]!); j++) text.push(lines[j]!);
    i = j - 1;
    // SBV has no markup, but [br] is sometimes used for a line break.
    cues.push({ start: readClock(match[1]!)!, end: readClock(match[2]!)!, text: tidy(text.join('\n').replace(/\[br\]/gi, '\n')) });
  }
  return cues;
}

const local = (name: string) => name.slice(name.indexOf(':') + 1);
const attr = (el: XmlEl, name: string) => Object.entries(el.attrs).find(([key]) => local(key) === name)?.[1];

interface TtmlRates { frame: number; sub: number; tick: number }

/** A TTML time expression in milliseconds: clock time (with frames), or an offset such as 1.5s, 200ms, 12f or 30000000t. */
function ttmlTime(value: string | undefined, rates: TtmlRates): number | undefined {
  if (value === undefined) return undefined;
  const text = value.trim();
  const frames = /^(\d+):(\d{2}):(\d{2}):(\d+)(?:\.(\d+))?$/.exec(text);
  if (frames) {
    const f = Number(frames[4]) + (frames[5] ? Number(frames[5]) / rates.sub : 0);
    return Math.round((Number(frames[1]) * 3600 + Number(frames[2]) * 60 + Number(frames[3]) + f / rates.frame) * 1000);
  }
  const clock = readClock(text);
  if (clock !== undefined && text.includes(':')) return clock;
  const offset = /^(\d+(?:\.\d+)?)(h|m|s|ms|f|t)$/.exec(text);
  if (!offset) return undefined;
  const n = Number(offset[1]);
  const scale = { h: 3_600_000, m: 60_000, s: 1000, ms: 1, f: 1000 / rates.frame, t: 1000 / rates.tick }[offset[2] as 'h'];
  return Math.round(n * scale);
}

function readTtml(source: string): Cue[] {
  let root: XmlEl;
  try {
    root = parseXml(clean(source));
  } catch (error) {
    throw new ToolError(`This TTML is not well-formed XML: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (local(root.name) !== 'tt') throw new ToolError('This is XML but not TTML: the root element should be <tt>');
  const frame = Number(attr(root, 'frameRate') ?? 30) || 30;
  const [num, den] = (attr(root, 'frameRateMultiplier') ?? '1 1').split(/\s+/).map(Number);
  const rate = frame * ((num ?? 1) / (den ?? 1) || 1);
  const sub = Number(attr(root, 'subFrameRate') ?? 1) || 1;
  const tick = Number(attr(root, 'tickRate') ?? (attr(root, 'frameRate') ? rate * sub : 1)) || 1;
  const rates: TtmlRates = { frame: rate, sub, tick };
  const cues: Cue[] = [];

  const styled = (el: XmlEl, inner: string) => {
    let out = inner;
    if (attr(el, 'fontStyle') === 'italic') out = `<i>${out}</i>`;
    if (attr(el, 'fontWeight') === 'bold') out = `<b>${out}</b>`;
    if (attr(el, 'textDecoration') === 'underline') out = `<u>${out}</u>`;
    return out;
  };
  const textIn = (el: XmlEl): string => styled(el, el.children.map((node) => {
    if (typeof node === 'string') return node.replace(/\s*\n\s*/g, ' ');
    if (local(node.name) === 'br') return '\n';
    return textIn(node);
  }).join(''));
  const walk = (el: XmlEl, offset: number) => {
    const begin = ttmlTime(attr(el, 'begin'), rates);
    if (local(el.name) === 'p') {
      const start = offset + (begin ?? 0);
      const endAt = ttmlTime(attr(el, 'end'), rates);
      const dur = ttmlTime(attr(el, 'dur'), rates);
      const end = endAt !== undefined ? offset + endAt : dur !== undefined ? start + dur : undefined;
      if (end !== undefined) cues.push({ start, end, text: tidy(textIn(el)) });
      return;
    }
    for (const node of el.children) if (typeof node !== 'string') walk(node, offset + (begin ?? 0));
  };
  walk(root, 0);
  return cues;
}

// SCC: CEA-608 byte pairs at 29.97 frames a second

const FPS = 30000 / 1001;

/** Basic characters that differ from ASCII. */
const BASIC: Record<number, string> = { 0x2a: 'á', 0x5c: 'é', 0x5e: 'í', 0x5f: 'ó', 0x60: 'ú', 0x7b: 'ç', 0x7c: '÷', 0x7d: 'Ñ', 0x7e: 'ñ', 0x7f: '█' };
/** Special characters, sent as 0x11 then 0x30-0x3f. */
const SPECIAL = '®°½¿™¢£♪à\u00a0èâêîôû';
/** Extended characters, sent as 0x12 or 0x13 then 0x20-0x3f; each replaces the character before it. */
const EXTENDED_12 = 'ÁÉÓÚÜü‘¡*’—©℠•“”ÀÂÇÈÊËëÎÏïÔÙùÛ«»';
const EXTENDED_13 = 'ÃãÍÌìÒòÕõ{}\\^_|~ÄäÖöß¥¤¦ÅåØø┌┐└┘';
/** Rows 1-15 as the first byte and the base of the second byte of a preamble address code. */
const PAC_ROWS: [number, number][] = [[0x11, 0x40], [0x11, 0x60], [0x12, 0x40], [0x12, 0x60], [0x15, 0x40], [0x15, 0x60], [0x16, 0x40], [0x16, 0x60], [0x17, 0x40], [0x17, 0x60], [0x10, 0x40], [0x13, 0x40], [0x13, 0x60], [0x14, 0x40], [0x14, 0x60]];

/** Frames from an SCC time code; ";" (or ".") before the frames means drop-frame counting. */
function sccFrames(code: string): number | undefined {
  const match = /^(\d{2}):(\d{2}):(\d{2})([:;.,])(\d{2})$/.exec(code);
  if (!match) return undefined;
  const [h, m, s, f] = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[5])];
  if (match[4] === ':') return ((h * 60 + m) * 60 + s) * 30 + f;
  const minutes = h * 60 + m;
  return ((h * 3600 + m * 60 + s) * 30 + f) - 2 * (minutes - Math.floor(minutes / 10));
}

/** Drop-frame time code for a frame count. */
function sccCode(frames: number): string {
  const tenMinutes = Math.floor(frames / 17982);
  let rest = frames % 17982;
  // The first minute of each ten keeps frames 0 and 1; the others skip them.
  const extra = rest < 2 ? 0 : 2 * Math.floor((rest - 2) / 1798);
  rest = frames + 18 * tenMinutes + extra;
  const f = rest % 30, s = Math.floor(rest / 30) % 60, m = Math.floor(rest / 1800) % 60, h = Math.floor(rest / 108000);
  return `${pad(h)}:${pad(m)}:${pad(s)};${pad(f)}`;
}

function readScc(source: string): Cue[] {
  const lines = clean(source).split('\n');
  if (!/^Scenarist_SCC V1\.0/.test(lines[0]?.trim() ?? '')) throw new ToolError('This is not an SCC file: the first line should be "Scenarist_SCC V1.0"');
  const cues: Cue[] = [];
  let mode: 'pop' | 'roll' | 'paint' = 'pop';
  let hidden = '';
  let shown = '';
  let shownSince: number | undefined;
  let row = -1, hiddenRow = -1;
  let last = '';
  const ms = (frame: number) => Math.round((frame * 1000) / FPS);
  const close = (at: number) => {
    if (shownSince !== undefined && shown.trim()) cues.push({ start: ms(shownSince), end: ms(at), text: tidy(shown) });
    shown = '';
    shownSince = undefined;
  };
  const add = (text: string, at: number) => {
    if (mode === 'pop') { hidden += text; return; }
    if (shownSince === undefined) shownSince = at;
    shown += text;
  };
  const replaceLast = (text: string, at: number) => {
    if (mode === 'pop') hidden = hidden.slice(0, -1) + text;
    else { shown = shown.slice(0, -1) + text; if (shownSince === undefined) shownSince = at; }
  };
  for (const line of lines.slice(1)) {
    const match = /^(\S+)\s+(.*)$/.exec(line.trim());
    if (!match) continue;
    const startFrame = sccFrames(match[1]!);
    if (startFrame === undefined) continue;
    const words = match[2]!.trim().split(/\s+/);
    words.forEach((word, index) => {
      const at = startFrame + index;
      if (!/^[0-9a-f]{4}$/i.test(word)) return;
      const a = Number.parseInt(word.slice(0, 2), 16) & 0x7f;
      const b = Number.parseInt(word.slice(2), 16) & 0x7f;
      const isControl = a >= 0x10 && a <= 0x1f;
      // Control codes are sent twice so a damaged one can be recovered; act on the first.
      if (isControl && word.toLowerCase() === last) { last = ''; return; }
      last = isControl ? word.toLowerCase() : '';
      if (!isControl) {
        for (const byte of [a, b]) if (byte >= 0x20) add(BASIC[byte] ?? String.fromCharCode(byte), at);
        return;
      }
      const channel = a & 0x07; // channel 2 sets bit 3, which is masked off here
      if ((channel === 0x04 || channel === 0x05) && b >= 0x20 && b <= 0x2f) {
        switch (b) {
          case 0x20: mode = 'pop'; break; // resume caption loading
          case 0x25: case 0x26: case 0x27: if (mode !== 'roll') close(at); mode = 'roll'; break;
          case 0x29: mode = 'paint'; break;
          case 0x21: if (mode === 'pop') hidden = hidden.slice(0, -1); else shown = shown.slice(0, -1); break;
          case 0x2c: close(at); break; // erase displayed memory
          case 0x2d: if (mode === 'roll') close(at); break; // carriage return: a roll-up line is finished
          case 0x2e: hidden = ''; hiddenRow = -1; break; // erase non-displayed memory
          case 0x2f: close(at); shown = hidden; shownSince = at; hidden = ''; hiddenRow = -1; break; // end of caption: show what was loaded
        }
        return;
      }
      if ((channel === 0x01) && b >= 0x30 && b <= 0x3f) { add(SPECIAL[b - 0x30]!, at); return; }
      if ((channel === 0x02 || channel === 0x03) && b >= 0x20 && b <= 0x3f) { replaceLast((channel === 0x02 ? EXTENDED_12 : EXTENDED_13)[b - 0x20]!, at); return; }
      if (channel === 0x01 && b >= 0x20 && b <= 0x2f) {
        // A mid-row code shows as a space; odd codes underline, 0x2e and 0x2f are italics.
        add(b === 0x2e || b === 0x2f ? ' <i>' : ' </i>', at);
        return;
      }
      if (b >= 0x40) {
        // A preamble address code moves the cursor; a new row means a new line.
        const r = PAC_ROWS.findIndex(([first, base]) => first === (a & 0x17) && base === (b & 0x60));
        // The low bits 0x0e and 0x0f are white italics (without and with underline).
        const italic = (b & 0x1e) === 0x0e;
        if (mode === 'pop') {
          if (hidden && r !== hiddenRow) hidden += '\n';
          hiddenRow = r;
        } else {
          if (shown && r !== row) shown += '\n';
          row = r;
        }
        if (italic) add('<i>', at);
      }
    });
  }
  const lastLine = lines.slice(1).reverse().find((line) => sccFrames(line.trim().split(/\s+/)[0] ?? '') !== undefined);
  const lastFrame = lastLine ? sccFrames(lastLine.trim().split(/\s+/)[0]!)! + lastLine.trim().split(/\s+/).length - 1 : 0;
  // A caption still showing at the end of the file stays up for two more seconds.
  close(Math.round(lastFrame + 2 * FPS));
  return cues;
}

/** One character as CEA-608 bytes: one byte, or a two-byte code that takes a whole word. */
function sccChar(ch: string): { byte?: number; word?: [number, number]; base?: string } {
  const code = ch.charCodeAt(0);
  const basic = Object.entries(BASIC).find(([, value]) => value === ch);
  if (basic) return { byte: Number(basic[0]) };
  if (code >= 0x20 && code < 0x7f && !(code in BASIC)) return { byte: code };
  const special = SPECIAL.indexOf(ch);
  if (special >= 0) return { word: [0x11, 0x30 + special] };
  const e12 = EXTENDED_12.indexOf(ch), e13 = EXTENDED_13.indexOf(ch);
  // An extended character replaces the one before it, so a plain stand-in goes first for decoders without it.
  const standIn = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const base = /^[\x20-\x7e]$/.test(standIn) ? standIn : '?';
  if (e12 >= 0) return { word: [0x12, 0x20 + e12], base };
  if (e13 >= 0) return { word: [0x13, 0x20 + e13], base };
  return { byte: 0x3f };
}

const parity = (byte: number) => {
  let ones = 0;
  for (let b = byte; b; b >>= 1) ones += b & 1;
  return ones % 2 ? byte : byte | 0x80;
};
const hexWord = ([a, b]: [number, number]) => parity(a).toString(16).padStart(2, '0') + parity(b).toString(16).padStart(2, '0');

/** CEA-608 rows hold 32 characters: break longer lines at spaces. */
function wrap608(text: string): string[] {
  const out: string[] = [];
  for (const line of plain(text).split('\n')) {
    let rest = line.trim();
    while (rest.length > 32) {
      const cut = rest.lastIndexOf(' ', 32);
      const at = cut > 0 ? cut : 32;
      out.push(rest.slice(0, at));
      rest = rest.slice(at).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}

const twice = (word: [number, number]) => [hexWord(word), hexWord(word)];

/** The code words that load one pop-on caption and show it (the last word, end of caption, shows it). */
function sccWords(text: string, index: number, notes: string[], missing: Set<string>): string[] {
  let lines = wrap608(text);
  if (lines.length > 4) { notes.push(`Caption ${index + 1} has ${lines.length} rows; only the last 4 fit on screen and were kept.`); lines = lines.slice(-4); }
  if (lines.length === 0) return [];
  const words: string[] = [...twice([0x14, 0x2e]), ...twice([0x14, 0x20])];
  lines.forEach((line, i) => {
    const [first, base] = PAC_ROWS[15 - lines.length + i]!;
    words.push(...twice([first, base]));
    const bytes: number[] = [];
    const flush = () => { if (bytes.length % 2) bytes.push(0); for (let k = 0; k < bytes.length; k += 2) words.push(hexWord([bytes[k]!, bytes[k + 1]!])); bytes.length = 0; };
    for (const ch of line) {
      const c = sccChar(ch);
      if (c.byte === 0x3f && ch !== '?') missing.add(ch);
      if (c.byte !== undefined) { bytes.push(c.byte); continue; }
      if (c.base !== undefined) bytes.push(c.base.charCodeAt(0));
      flush();
      words.push(...twice(c.word!));
    }
    flush();
  });
  words.push(...twice([0x14, 0x2f]));
  return words;
}

function writeScc(cues: Cue[]): { text: string; notes: string[] } {
  const notes: string[] = [];
  const blocks: string[] = ['Scenarist_SCC V1.0', ''];
  const frame = (ms: number) => Math.round((ms * FPS) / 1000);
  const missing = new Set<string>();
  const planned = cues.map((cue, index) => ({ cue, index, words: sccWords(cue.text, index, notes, missing) })).filter((p) => p.words.length);
  // Say what was lost rather than leave the reader to find "?" when the captions play.
  if (missing.size) {
    const list = [...missing].slice(0, 20).join(' ') + (missing.size > 20 ? ' …' : '');
    notes.push(`SCC captions cannot show ${missing.size === 1 ? 'this character, so it was' : `these ${missing.size} characters, so they were`} written as "?": ${list}`);
  }
  if (cues.some((cue) => /<[ibu]>/.test(cue.text))) notes.push('Italic, bold and underlined text is written as plain text: these SCC captions do not keep styling.');
  // The caption appears on the first of its two end-of-caption words, so its codes start that many frames before the cue.
  const wantedStart = (p: (typeof planned)[number]) => frame(p.cue.start) - (p.words.length - 2);
  let free = 0; // the first frame not yet used by an earlier line of codes
  planned.forEach((p, i) => {
    const begin = Math.max(free, wantedStart(p));
    if (begin > wantedStart(p)) notes.push(`Caption ${p.index + 1} starts ${Math.round(((begin - wantedStart(p)) * 1000) / FPS)} ms late: the one before left too little time to load it.`);
    blocks.push(`${sccCode(begin)}\t${p.words.join(' ')}`, '');
    free = begin + p.words.length;
    const hide = Math.max(free, frame(p.cue.end));
    const next = planned[i + 1];
    // When the next caption must start loading before this one is cleared, it replaces this one when it is shown.
    if (!next || wantedStart(next) >= hide + 2) {
      blocks.push(`${sccCode(hide)}\t${twice([0x14, 0x2c]).join(' ')}`, '');
      free = hide + 2;
    }
  });
  return { text: `${blocks.join('\n').trimEnd()}\n`, notes };
}

// Writers

const sortCues = (cues: Cue[]) => [...cues].sort((a, b) => a.start - b.start || a.end - b.end);

// A blank line ends an SRT cue, so empty rows inside one (an ASS line with \N\N) are dropped.
function writeSrt(cues: Cue[]): string {
  return cues.map((cue, i) => `${i + 1}\n${stamp(cue.start)} --> ${stamp(cue.end)}\n${cue.text.replace(/\n(?:[ \t]*\n)+/g, '\n')}\n`).join('\n');
}

function writeVtt(cues: Cue[]): string {
  return `WEBVTT\n\n${cues.map((cue) => `${stamp(cue.start, '.')} --> ${stamp(cue.end, '.')}\n${toHtml(cue.text).replace(/\n{2,}/g, '\n')}\n`).join('\n')}`;
}

// ASS has no escape for a backslash, and reads \N, \n and \h in the text as breaks and a space; a word
// joiner (U+2060, invisible) after a backslash before N, n or h keeps it as written.
const assText = (text: string) => text.replace(/\\(?=[Nnh])/g, '\\\u2060').replace(/\{/g, '(').replace(/\}/g, ')').replace(/<(\/?)([ibu])>/g, (_, close: string, tag: string) => `{\\${tag}${close ? 0 : 1}}`).replace(/\n/g, '\\N');

export interface AssStyle { name: string; alignment: number; size: number; colour: string }

export function writeAss(cues: (Cue & { style?: string })[], styles: AssStyle[] = [{ name: 'Default', alignment: 2, size: 20, colour: '&H00FFFFFF' }]): string {
  return [
    '[Script Info]', 'ScriptType: v4.00+', 'PlayResX: 384', 'PlayResY: 288', 'WrapStyle: 0', 'ScaledBorderAndShadow: yes', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles.map((s) => `Style: ${s.name},Arial,${s.size},${s.colour},&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,1,0,${s.alignment},10,10,10,1`), '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...cues.map((cue) => `Dialogue: 0,${assStamp(cue.start)},${assStamp(cue.end)},${cue.style ?? styles[0]!.name},,0,0,0,,${assText(cue.text)}`), '',
  ].join('\n');
}

const sbvStamp = (ms: number) => stamp(ms, '.', 1);
const writeSbv = (cues: Cue[]) => cues.map((cue) => `${sbvStamp(cue.start)},${sbvStamp(cue.end)}\n${plain(cue.text).replace(/\n{2,}/g, '\n')}\n`).join('\n');

const xmlEscape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function writeTtml(cues: Cue[]): string {
  const STYLE: Record<string, string> = { i: 'tts:fontStyle="italic"', b: 'tts:fontWeight="bold"', u: 'tts:textDecoration="underline"' };
  const body = (text: string) => text.split(/(<\/?[ibu]>|\n)/).map((part) => {
    if (part === '\n') return '<br/>';
    const tag = /^<(\/?)([ibu])>$/.exec(part);
    if (tag) return tag[1] ? '</span>' : `<span ${STYLE[tag[2]!]}>`;
    return xmlEscape(part);
  }).join('');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:tts="http://www.w3.org/ns/ttml#styling" xml:lang="und">',
    '  <body>', '    <div>',
    ...cues.map((cue) => `      <p begin="${stamp(cue.start, '.')}" end="${stamp(cue.end, '.')}">${body(cue.text)}</p>`),
    '    </div>', '  </body>', '</tt>', '',
  ].join('\n');
}

// Detecting and dispatching

export function detectFormat(source: string): SubFormat | undefined {
  const text = clean(source).trimStart();
  if (/^Scenarist_SCC V1\.0/.test(text)) return 'scc';
  if (/^WEBVTT/.test(text)) return 'vtt';
  if (/^<\?xml|^<tt[\s>]/.test(text) && /<tt[\s>]/.test(text)) return 'ttml';
  if (/^\[Script Info\]/im.test(text) || /^\[Events\]/im.test(text)) return /^ScriptType:\s*v4\.00\+/im.test(text) || /^\[V4\+ Styles\]/im.test(text) ? 'ass' : 'ssa';
  if (TIMING.test(text.split('\n').find((line) => line.includes('-->')) ?? '')) return 'srt';
  if (/^\s*\d+:\d{1,2}:\d{1,2}\.\d+\s*,\s*\d+:\d{1,2}:\d{1,2}\.\d+\s*$/m.test(text)) return 'sbv';
  return undefined;
}

export interface Parsed { format: SubFormat; cues: Cue[] }

/** Read any supported subtitle text; `from` "auto" detects the format. */
export function readSubtitles(source: string, from = 'auto'): Parsed {
  if (!String(source).trim()) throw new ToolError('The subtitle text is empty');
  const format = from === 'auto' ? detectFormat(source) : (from as SubFormat);
  if (!format) throw new ToolError('Could not tell the subtitle format: expected SRT, WebVTT, ASS/SSA, SBV, TTML or SCC. Set from to say which it is');
  const cues = format === 'srt' ? readTimed(source, false) : format === 'vtt' ? readTimed(source, true) : format === 'ass' || format === 'ssa' ? readAss(source)
    : format === 'sbv' ? readSbv(source) : format === 'ttml' ? readTtml(source) : readScc(source);
  const kept = cues.filter((cue) => cue.end > cue.start || cue.text);
  if (kept.length === 0) throw new ToolError(`No subtitles were found in this ${FORMAT_NAMES[format]} text`);
  return { format, cues: sortCues(kept) };
}

export function writeSubtitles(cues: Cue[], to: WriteFormat): { text: string; notes: string[] } {
  const sorted = sortCues(cues);
  switch (to) {
    case 'srt': return { text: writeSrt(sorted), notes: [] };
    case 'vtt': return { text: writeVtt(sorted), notes: [] };
    case 'ass': return { text: writeAss(sorted), notes: [] };
    case 'sbv': return { text: writeSbv(sorted), notes: [] };
    case 'ttml': return { text: writeTtml(sorted), notes: [] };
    case 'scc': return writeScc(sorted);
  }
}

const fileFor = (name: string, to: WriteFormat, text: string): FileData => ({ name: `${name}.${to === 'ttml' ? 'ttml' : to}`, type: MIME[to], bytes: new TextEncoder().encode(text) });

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function written(cues: Cue[], to: WriteFormat, base: string, data: Record<string, unknown>): ToolResult {
  const { text, notes } = writeSubtitles(cues, to);
  return { text: notes.length ? `${text}\n${notes.map((n) => `Note: ${n}`).join('\n')}` : text, data: { to, cues: cues.length, ...data, ...(notes.length ? { notes } : {}) }, files: [fileFor(base, to, text)] };
}

// Engines

const inputParam = { type: 'text', required: true, description: 'The subtitle file\'s text: SRT, WebVTT, ASS/SSA, SBV, TTML (DFXP) or SCC.' } as const;
const fromParam = { type: 'enum', values: ['auto', ...SUB_FORMATS], default: 'auto', description: 'The input format; auto tells it from the text.' } as const;
// For agents; on the page it is filled from the file opened into the text box.
const nameParam = { type: 'string', default: '', agentOnly: true, description: 'Name for the saved file, such as the name of the file the subtitles came from (its extension is replaced). Empty uses a plain name.' } as const;

/** The saved file's name from the name param: a subtitle or text extension and any folders are dropped. */
function baseName(value: unknown, fallback: string): string {
  const text = String(value ?? '').trim().split(/[\\/]/).pop() ?? '';
  const bare = text.replace(/\.(srt|vtt|ass|ssa|sbv|ttml|dfxp|xml|scc|txt)$/i, '');
  return bare.replace(/[^\p{L}\p{N}._ -]+/gu, '_').replace(/^[.\s]+/, '').trim().slice(0, 80) || fallback;
}

export const subtitleConvert: Engine = {
  id: 'subtitle-convert',
  outputsFiles: true,
  params: {
    input: inputParam,
    from: fromParam,
    to: { type: 'enum', values: WRITE_FORMATS, required: true, description: 'The format to write: srt, vtt, ass, sbv, ttml or scc (pop-on captions, 32 characters a row, at most 4 rows).' },
    name: nameParam,
  },
  run(args) {
    const { format, cues } = readSubtitles(String(args.input), args.from);
    const to = args.to as WriteFormat;
    return written(cues, to, baseName(args.name, 'subtitles'), { from: format });
  },
};

/** Milliseconds from "1.5", "-2", "+0:01.250" or "-1:02:03.5". */
const MAX_OFFSET_MS = 100 * 3_600_000;

function offsetMs(value: unknown, what: string): number {
  const text = String(value ?? '').trim();
  if (!text) return 0;
  const sign = text.startsWith('-') ? -1 : 1;
  const body = text.replace(/^[+-]/, '');
  const ms = /^\d+(\.\d+)?$/.test(body) ? Math.round(Number(body) * 1000) : readClock(body);
  if (ms === undefined) throw new ToolError(`${what} must be seconds (such as -1.5) or a time code (such as 0:01.250), not "${text}"`);
  // A number too long to be a time (400 digits reads as Infinity) would write Infinity:NaN time codes.
  if (!(ms <= MAX_OFFSET_MS)) throw new ToolError(`${what} must be at most 100 hours (360000 seconds), not "${text.length > 40 ? `${text.slice(0, 40)}…` : text}"`);
  return sign * ms;
}

export const subtitleShift: Engine = {
  id: 'subtitle-shift',
  outputsFiles: true,
  params: {
    input: inputParam,
    shift: { type: 'string', default: '0', description: 'Move every subtitle by this much: seconds (2.5, -1.2) or a time code (-0:01.500). Positive is later.' },
    fromFps: { type: 'number', default: 0, description: 'Retime for a different frame rate: the rate the subtitles were made for (such as 25). 0 leaves the speed alone.' },
    toFps: { type: 'number', default: 0, description: 'The frame rate of the video they should fit (such as 23.976). Used with fromFps: times are multiplied by fromFps / toFps.' },
    after: { type: 'string', default: '', description: 'Only move subtitles that start at or after this time (seconds or a time code); empty moves them all.' },
    from: fromParam,
    to: { type: 'enum', values: ['same', ...WRITE_FORMATS], default: 'same', description: 'The format to write; same keeps the input\'s (SSA is written as ASS).' },
    name: nameParam,
  },
  run(args) {
    const { format, cues } = readSubtitles(String(args.input), args.from);
    const shift = offsetMs(args.shift, 'shift');
    const fromFps = Number(args.fromFps), toFps = Number(args.toFps);
    if ((fromFps > 0) !== (toFps > 0)) throw new ToolError('Give both fromFps and toFps to retime for a frame rate, or neither');
    if (fromFps < 0 || toFps < 0 || fromFps > 240 || toFps > 240) throw new ToolError('Frame rates must be between 0 and 240');
    const factor = fromFps > 0 ? fromFps / toFps : 1;
    const after = String(args.after).trim() ? offsetMs(args.after, 'after') : -Infinity;
    if (shift === 0 && factor === 1) throw new ToolError('Nothing to change: give a shift, or fromFps and toFps');
    let moved = 0, clipped = 0;
    const out = cues.flatMap((cue) => {
      if (cue.start < after) return [cue];
      moved++;
      const start = Math.round(cue.start * factor) + shift, end = Math.round(cue.end * factor) + shift;
      if (end <= 0) { clipped++; return []; }
      return [{ ...cue, start: Math.max(0, start), end }];
    });
    if (out.length === 0) throw new ToolError('Every subtitle would end before 0:00, so nothing is left');
    const to = (args.to === 'same' ? (format === 'ssa' ? 'ass' : format) : args.to) as WriteFormat;
    const result = written(out, to, `${baseName(args.name, 'subtitles')}-shifted`, { from: format, moved, removed: clipped, shiftMs: shift, factor: Math.round(factor * 1e6) / 1e6 });
    const what = [shift ? `moved ${shift > 0 ? 'later' : 'earlier'} by ${Math.abs(shift) / 1000} s` : '', factor !== 1 ? `retimed from ${fromFps} to ${toFps} fps (x${Math.round(factor * 1e6) / 1e6})` : ''].filter(Boolean).join(' and ');
    const summary = `${plural(moved, 'subtitle')} ${what}${clipped ? `; ${plural(clipped, 'subtitle')} that would end before 0:00 removed` : ''}.`;
    return { ...result, text: `${summary}\n\n${result.text}` };
  },
};

/** A speaker label at the start of a line: "Priya Nair: ", "Speaker 2: " (up to four words, the first capitalised). */
const SPEAKER = /^(\p{Lu}[\p{L}\p{N}'.-]*(?: [\p{L}\p{N}'.-]+){0,3}):\s/u;

export const subtitleToText: Engine = {
  id: 'subtitle-to-text',
  outputsFiles: true,
  params: {
    input: inputParam,
    from: fromParam,
    timestamps: { type: 'boolean', default: false, description: 'Put the start time before each paragraph (each subtitle when paragraphs is off), as [0:01:02].' },
    paragraphs: { type: 'boolean', default: true, description: 'Join the lines into running text, starting a new paragraph where there is a pause of 2 seconds or more or the speaker (a "Name:" at the start of a subtitle) changes. Off keeps one subtitle per line.' },
    keepTags: { type: 'boolean', default: false, description: 'Keep sound and speaker notes in square or round brackets, such as [Music] or (laughs). Off removes them.' },
    name: nameParam,
  },
  run(args) {
    const { format, cues } = readSubtitles(String(args.input), args.from);
    const lines: { start: number; end: number; text: string }[] = [];
    const clean = (line: string) => (args.keepTags ? line : line.replace(/\[[^\]]*\]|\([^)]*\)|♪/g, ' ')).replace(/\s+/g, ' ').trim();
    let previous = '', previousLast = '';
    for (const cue of cues) {
      const cueLines = plain(cue.text).split(/\n+/).map(clean).filter(Boolean);
      const full = cueLines.join(' ');
      if (!full) continue;
      // Two or more speakers in one subtitle ("Sam: Hi" / "Ana: Hello") stay separate lines.
      if (cueLines.filter((line) => SPEAKER.test(line)).length > 1) {
        for (const line of cueLines) {
          if (SPEAKER.test(line) || lines.length === 0) lines.push({ start: cue.start, end: cue.end, text: line });
          else lines[lines.length - 1]!.text += ` ${line}`;
        }
        previous = full;
        previousLast = cueLines[cueLines.length - 1]!;
        continue;
      }
      // Auto-generated captions repeat earlier text as they scroll; keep only what is new.
      // Either the whole previous caption starts this one (on a word boundary: "No" is not repeated in "Nobody"),
      // or, with two-line scrolling captions, this one's first line is the previous one's last line.
      const repeated = previous && full.startsWith(previous) && (full.length === previous.length || full[previous.length] === ' ');
      const text = repeated ? full.slice(previous.length).trim() : (cueLines[0] === previousLast ? cueLines.slice(1) : cueLines).join(' ');
      previous = full;
      previousLast = cueLines[cueLines.length - 1]!;
      if (text) lines.push({ start: cue.start, end: cue.end, text });
    }
    if (lines.length === 0) throw new ToolError('There is no spoken text in these subtitles');
    const clockOf = (ms: number) => { const s = Math.floor(ms / 1000); return `[${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}]`; };
    let out: string;
    if (!args.paragraphs) out = lines.map((l) => (args.timestamps ? `${clockOf(l.start)} ${l.text}` : l.text)).join('\n');
    else {
      const paras: string[] = [];
      let current = '', speaker = '';
      lines.forEach((l, i) => {
        const gap = i === 0 ? Infinity : l.start - lines[i - 1]!.end;
        const who = SPEAKER.exec(l.text)?.[1];
        if (gap >= 2000 || (who && who !== speaker)) {
          if (current) paras.push(current);
          current = args.timestamps ? `${clockOf(l.start)} ${l.text}` : l.text;
        } else current += ` ${who ? l.text.slice(who.length + 1).trim() : l.text}`; // the same speaker goes on without repeating the name
        if (who) speaker = who;
      });
      paras.push(current);
      out = paras.join('\n\n');
    }
    const words = out.replace(/\[\d+:\d\d:\d\d\]/g, '').split(/\s+/).filter(Boolean).length;
    return { text: out, data: { from: format, cues: cues.length, words }, files: [{ name: `${baseName(args.name, 'transcript')}.txt`, type: 'text/plain', bytes: new TextEncoder().encode(`${out}\n`) }] };
  },
};

/** readSubtitles for one of merge's two inputs: errors say which one, without the advice to set from (merge has none). */
function readEither(source: unknown, which: 'first' | 'second'): Parsed {
  const text = String(source ?? '');
  if (!text.trim()) throw new ToolError(`The ${which} subtitles are empty`);
  if (!detectFormat(text)) throw new ToolError(`The ${which} subtitles are not SRT, WebVTT, ASS/SSA, SBV, TTML or SCC text`);
  try { return readSubtitles(text); } catch (error) {
    if (error instanceof ToolError) throw new ToolError(`The ${which} subtitles: ${error.message}`);
    throw error;
  }
}

export const subtitleMerge: Engine = {
  id: 'subtitle-merge',
  outputsFiles: true,
  params: {
    first: { type: 'text', required: true, description: 'The main subtitles (any supported format); shown at the bottom.' },
    second: { type: 'text', required: true, description: 'The second language, or anything else to show with them (any supported format).' },
    to: { type: 'enum', values: ['ass', 'srt', 'vtt'], default: 'ass', description: 'ass keeps both tracks timed on their own, the second at the top of the picture in yellow. srt and vtt join the second text under the first in italics, matched by overlap.' },
    name: nameParam,
  },
  run(args) {
    const a = readEither(args.first, 'first'), b = readEither(args.second, 'second');
    const to = args.to as 'ass' | 'srt' | 'vtt';
    if (to === 'ass') {
      const text = writeAss([...a.cues.map((c) => ({ ...c, style: 'Bottom' })), ...b.cues.map((c) => ({ ...c, style: 'Top' }))].sort((x, y) => x.start - y.start),
        [{ name: 'Bottom', alignment: 2, size: 18, colour: '&H00FFFFFF' }, { name: 'Top', alignment: 8, size: 16, colour: '&H0000FFFF' }]);
      return { text, data: { to, first: a.cues.length, second: b.cues.length, matched: null, unmatched: 0 }, files: [fileFor(`${baseName(args.name, 'subtitles')}-dual`, 'ass', text)] };
    }
    // Each second-language cue joins the first-language cue it overlaps most.
    const joined = a.cues.map((c) => ({ ...c, extra: [] as string[] }));
    const loose: Cue[] = [];
    for (const cue of b.cues) {
      let best = -1, overlap = 0;
      joined.forEach((c, i) => {
        const o = Math.min(c.end, cue.end) - Math.max(c.start, cue.start);
        if (o > overlap) { overlap = o; best = i; }
      });
      if (best >= 0) joined[best]!.extra.push(plain(cue.text));
      else loose.push({ ...cue, text: `<i>${plain(cue.text)}</i>` });
    }
    const merged: Cue[] = [...joined.map((c) => ({ start: c.start, end: c.end, text: c.extra.length ? `${c.text}\n<i>${c.extra.join('\n')}</i>` : c.text })), ...loose];
    return written(merged, to, `${baseName(args.name, 'subtitles')}-dual`, { first: a.cues.length, second: b.cues.length, matched: b.cues.length - loose.length, unmatched: loose.length });
  },
};

// Subtitle tracks inside a video (FFmpeg)

const BITMAP = new Set(['hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle', 'xsub', 'dvb_teletext']);

export const extractSubtitles: Engine = {
  id: 'extract-subtitles',
  outputsFiles: true,
  params: {
    input: MEDIA_PARAM('A video with subtitle tracks: MKV, MP4, MOV or WebM.', VIDEO_ACCEPT),
    track: { type: 'number', default: 0, description: 'Which subtitle track, counting from 1 in the order the file lists them; 0 saves every text track.' },
    format: { type: 'enum', values: ['srt', 'vtt', 'ass'], default: 'srt', description: 'Format to save in: srt, vtt or ass (an ASS track saved as ass keeps its own styling).' },
  },
  async run(args, platform) {
    const file = args.input as FileData;
    checkInputs([file]);
    const info = await probe(platform, file);
    const tracks = info.streams.filter((s) => s.type === 'subtitle');
    if (tracks.length === 0) throw new ToolError(`${file.name} has no subtitle tracks`);
    const wanted = Math.round(Number(args.track));
    if (wanted < 0 || wanted > tracks.length) throw new ToolError(`track must be from 1 to ${tracks.length} (or 0 for all); ${file.name} has ${plural(tracks.length, 'subtitle track')}`);
    const chosen = (wanted ? [tracks[wanted - 1]!] : tracks).map((s) => ({ ...s, number: tracks.indexOf(s) + 1 }));
    const pictures = chosen.filter((s) => BITMAP.has(s.codec));
    const text = chosen.filter((s) => !BITMAP.has(s.codec));
    if (text.length === 0) throw new ToolError(`The chosen track${chosen.length === 1 ? ' is' : 's are'} made of pictures (${pictures.map((s) => s.codec).join(', ')}), not text, so they cannot be saved as ${String(args.format).toUpperCase()}; that needs text recognition`);
    const to = args.format as 'srt' | 'vtt' | 'ass';
    const name = jobName(file);
    const copyAss = (s: (typeof text)[number]) => to === 'ass' && (s.codec === 'ass' || s.codec === 'ssa');
    const outName = (s: (typeof text)[number]) => `track-${s.index}.${copyAss(s) ? 'ass' : 'srt'}`;
    // -copyts keeps the times as the file has them. Other tracks come out of FFmpeg as SubRip and are written in the chosen format here, the same whichever FFmpeg runs.
    const made = await ffmpeg(platform, [{ name, bytes: file.bytes }], text.map((s) => [
      ...input(name), '-copyts', '-map', `0:${s.index}`, '-c:s', copyAss(s) ? 'copy' : 'srt', '-fflags', '+bitexact', outName(s),
    ]));
    const base = stem(file.name);
    const files: FileData[] = [];
    const listed: { number: number; codec: string; language: string | null; title: string | null; name: string; cues: number }[] = [];
    for (const s of text) {
      const raw = new TextDecoder().decode(only(made, outName(s)));
      let out: string, cues: number;
      if (copyAss(s)) { out = raw; cues = readAss(raw).length; } else {
        const parsed = readTimed(raw, false);
        cues = parsed.length;
        out = writeSubtitles(parsed, to).text;
      }
      const label = `${base}-${s.number}${s.language ? `-${s.language.replace(/[^a-z0-9-]/gi, '')}` : ''}`;
      files.push(fileFor(label, to, out));
      listed.push({ number: s.number, codec: s.codec, language: s.language, title: s.title, name: `${label}.${to}`, cues });
    }
    return {
      text: [
        `Saved ${plural(files.length, 'subtitle track')} from ${file.name} as ${FORMAT_NAMES[to]}:`,
        ...listed.map((t) => `${t.name}: track ${t.number}${t.language ? ` (${t.language}${t.title ? `, ${t.title}` : ''})` : t.title ? ` (${t.title})` : ''}, ${t.codec}, ${plural(t.cues, 'subtitle')}`),
        ...(pictures.length ? [`Skipped ${plural(pictures.length, 'picture-based track')} (${pictures.map((s) => s.codec).join(', ')}), which cannot be turned into text here.`] : []),
      ].join('\n'),
      data: { tracks: listed, skipped: pictures.map((s) => ({ codec: s.codec, language: s.language })) },
      files,
    };
  },
};
