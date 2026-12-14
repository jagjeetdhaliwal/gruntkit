import { ToolError, type Engine, type FileData } from '../../registry.ts';

// Text encodings: turn a file in a legacy encoding (Windows-1252, Shift JIS,
// GBK...) into UTF-8, and repair "mojibake", text that was UTF-8 but was read
// as Windows-1252 somewhere along the way (cafÃ© for café).

export const ENCODINGS = [
  'auto', 'utf-8', 'utf-16le', 'utf-16be', 'windows-1252', 'iso-8859-1', 'iso-8859-2', 'iso-8859-15', 'windows-1250', 'windows-1251', 'windows-1253',
  'windows-1254', 'windows-1255', 'windows-1256', 'koi8-r', 'macintosh', 'ibm866', 'shift_jis', 'euc-jp', 'iso-2022-jp', 'gbk', 'gb18030', 'big5', 'euc-kr',
] as const;

function validUtf8(bytes: Uint8Array): boolean {
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return true; } catch { return false; }
}

/** A best guess: byte order marks, then UTF-8 if it decodes, then UTF-16 from its zero bytes, else Windows-1252. */
export function detectEncoding(bytes: Uint8Array): { encoding: string; reason: string } {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { encoding: 'utf-8', reason: 'UTF-8 byte order mark' };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { encoding: 'utf-16le', reason: 'UTF-16 little-endian byte order mark' };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { encoding: 'utf-16be', reason: 'UTF-16 big-endian byte order mark' };
  const sample = bytes.subarray(0, 4096);
  let evenZero = 0;
  let oddZero = 0;
  for (let i = 0; i < sample.length; i++) if (sample[i] === 0) (i % 2 ? oddZero++ : evenZero++);
  if (sample.length >= 4 && oddZero > sample.length / 4 && evenZero < oddZero / 8) return { encoding: 'utf-16le', reason: 'every other byte is zero (UTF-16 little-endian)' };
  if (sample.length >= 4 && evenZero > sample.length / 4 && oddZero < evenZero / 8) return { encoding: 'utf-16be', reason: 'every other byte is zero (UTF-16 big-endian)' };
  if (validUtf8(bytes)) return { encoding: 'utf-8', reason: [...bytes].some((b) => b >= 0x80) ? 'the bytes are valid UTF-8' : 'plain ASCII, which is valid UTF-8' };
  return { encoding: 'windows-1252', reason: 'guessed: the file is not UTF-8, and Windows-1252 (Western European) is the usual Windows and Excel default. Choose another From if letters look wrong' };
}

export function decodeAs(bytes: Uint8Array, encoding: string): string {
  let decoder: TextDecoder;
  try { decoder = new TextDecoder(encoding, { fatal: false }); } catch { throw new ToolError(`This platform cannot decode ${encoding}`); }
  return decoder.decode(bytes).replace(/^﻿/, '');
}

const LINE_ENDINGS = { keep: null, lf: '\n', crlf: '\r\n' } as const;

export const encodingConvert: Engine = {
  id: 'encoding-convert',
  outputsFiles: true,
  params: {
    input: { type: 'file', description: 'A text file (CSV, TXT, SRT subtitles, code...) in any encoding.', required: true },
    from: { type: 'enum', values: ENCODINGS, description: 'The file\'s current encoding; auto detects UTF-8, UTF-16 and byte order marks, and otherwise assumes Windows-1252.', default: 'auto' },
    bom: { type: 'boolean', label: 'Add BOM (for Excel)', description: 'Add a byte order mark (BOM) at the start of the UTF-8 output. Excel needs one to open a UTF-8 CSV without garbling accents.', default: false },
    lineEndings: { type: 'enum', values: Object.keys(LINE_ENDINGS), description: 'Keep line endings, or make them all LF (Unix, macOS) or CRLF (Windows).', default: 'keep' },
  },
  run({ input, from, bom, lineEndings }) {
    const file = input as FileData;
    const detected = from === 'auto' ? detectEncoding(file.bytes) : { encoding: from as string, reason: 'chosen' };
    // Pictures, archives and programs are not text: NUL and other control bytes give them away, except in UTF-16.
    if (!/^utf-16/i.test(detected.encoding)) {
      const head = file.bytes.subarray(0, 8192);
      const control = head.filter((b) => b < 9 || (b > 13 && b < 32 && b !== 27)).length;
      if (head.includes(0) || control > head.length / 20) {
        throw new ToolError(`${file.name} does not look like a text file: it holds bytes that text never contains (a picture, an archive or a program, say). Choose a text file such as CSV, TXT or SRT.`);
      }
    }
    let text = decodeAs(file.bytes, detected.encoding);
    const replaced = (text.match(/�/g) ?? []).length;
    const ending = LINE_ENDINGS[lineEndings as keyof typeof LINE_ENDINGS];
    if (ending) text = text.replace(/\r\n|\r|\n/g, ending);
    const body = new TextEncoder().encode(text);
    const bytes = bom ? new Uint8Array([0xef, 0xbb, 0xbf, ...body]) : body;
    const nonAscii = [...new Set([...text].filter((ch) => ch.charCodeAt(0) > 127))].slice(0, 30).join('');
    // The converted copy gets its own name, so saving it beside the original does not overwrite it.
    const dot = file.name.lastIndexOf('.');
    const outName = dot > 0 ? `${file.name.slice(0, dot)}-utf8${file.name.slice(dot)}` : `${file.name}-utf8`;
    const pretty = (encoding: string) => (/^windows-/.test(encoding) ? `W${encoding.slice(1)}` : encoding === 'macintosh' ? 'Mac Roman' : encoding.toUpperCase());
    const lines = [
      `Read ${file.name} as ${pretty(detected.encoding)} (${detected.reason}).`,
      `Saved as UTF-8${bom ? ' with BOM' : ''}: ${outName}`,
      `${file.bytes.length} bytes in, ${bytes.length} bytes out, ${[...text].length} characters`,
      nonAscii ? `non-ASCII characters: ${nonAscii}` : 'the text is plain ASCII',
    ];
    if (replaced) lines.push(`${replaced} byte sequence${replaced === 1 ? ' was' : 's were'} not valid ${detected.encoding} and became U+FFFD (�); try another source encoding`);
    return {
      text: lines.join('\n'),
      data: { from: detected.encoding, reason: detected.reason, replaced, bytesIn: file.bytes.length, bytesOut: bytes.length, preview: text.slice(0, 500) },
      files: [{ name: outName, type: file.type.startsWith('text/') ? `${file.type.split(';')[0]}; charset=utf-8` : 'text/plain; charset=utf-8', bytes }],
    };
  },
};

// ------------------------------------------------------------------ mojibake

// Windows-1252 places these characters at 0x80-0x9F; the rest of 0x80-0xFF is Latin-1.
const CP1252_HIGH = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';
const TO_1252 = new Map<string, number>();
for (let b = 0x80; b < 0x100; b++) TO_1252.set(b < 0xa0 ? CP1252_HIGH[b - 0x80]! : String.fromCharCode(b), b);

/** The bytes a string would have been under Windows-1252 (or Latin-1 for 0x80-0x9F controls), or null. */
function as1252(text: string): Uint8Array | null {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const code = ch.charCodeAt(0);
    if (code < 0x80) out[i] = code;
    else if (TO_1252.has(ch)) out[i] = TO_1252.get(ch)!;
    else if (code >= 0x80 && code < 0xa0) out[i] = code;
    else return null;
  }
  return out;
}

// A run that may be UTF-8 misread as Windows-1252: a lead byte (Â-ô) followed by one or more continuation characters.
const SUSPECT = /[Â-ô][\u0080-¿ŒœŠšŸŽžƒˆ˜–—‘-„†-•…‰‹›€™]+/g;

// The sequences mojibake is usually made of: UTF-8 for Latin-1 letters, symbols, Central European,
// Greek, Cyrillic, Hebrew and Arabic (2 bytes), punctuation, Indic and CJK (3 bytes) and emoji (4 bytes),
// read as Windows-1252. Leads that real text puts before a curly quote or a dash (É, Ö, Ü...) are not here.
const CONT = String.raw`[\u0080-¿ŒœŠšŸŽžƒˆ˜–—‘-„†-•…‰‹›€™]`;
const TYPICAL = new RegExp(String.raw`[ÂÃÄÅÎÏÐÑØÙ×]${CONT}|[à-ï]${CONT}{2}|ð${CONT}{3}`, 'g');
const EAST_ASIAN = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/gu;
const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

/**
 * Re-decode a run, but only when the result is clearly more plausible: it has fewer typical mojibake
 * sequences, no new U+FFFD, and no lone new Chinese, Japanese or Korean character ("café…”" is not
 * "caf酔"; a run that decodes to two or more of them, such as 日本語, is a real repair).
 */
function fixRun(run: string): string {
  const bytes = as1252(run);
  if (!bytes) return run;
  let fixed: string;
  try { fixed = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return run; }
  if (count(fixed, TYPICAL) >= count(run, TYPICAL)) return run;
  if (count(fixed, /�/g) > count(run, /�/g)) return run;
  if (count(fixed, EAST_ASIAN) - count(run, EAST_ASIAN) === 1) return run;
  return fixed;
}

/** Undo one round of UTF-8-read-as-1252 in every place where doing so gives valid UTF-8. */
function fixOnce(text: string): string {
  // Wider runs first (a whole word of non-ASCII), then the strict pattern for runs mixed with real accents.
  return text.replace(/[\u0080-ÿŒœŠšŸŽžƒˆ˜–—‘-„†-•…‰‹›€™]{2,}/g, (run) => {
    const whole = fixRun(run);
    return whole !== run ? whole : run.replace(SUSPECT, fixRun);
  });
}

export const mojibakeFix: Engine = {
  id: 'mojibake-fix',
  params: {
    input: { type: 'text', description: 'Garbled text, such as "cafÃ©", "Ã¼ber" or "itâ€™s".', required: true },
  },
  run({ input }) {
    let text = String(input);
    let rounds = 0;
    // Text can be garbled more than once (cafÃƒÂ©); undo up to four layers.
    for (; rounds < 4; rounds++) {
      const next = fixOnce(text);
      if (next === text) break;
      text = next;
    }
    const changed = text !== input;
    return {
      text,
      data: { changed, rounds, note: changed ? `UTF-8 that had been read as Windows-1252 was decoded back${rounds > 1 ? ` (${rounds} layers)` : ''}` : 'No mojibake pattern found; the text is unchanged' },
    };
  },
};
