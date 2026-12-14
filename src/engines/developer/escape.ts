import { ToolError, type Engine } from '../../registry.ts';
import { fromUtf8, utf8, wellFormed } from './util.ts';

// Escape text as a string literal for a programming language, a shell or SQL, and read such literals back.

const LANGUAGES = ['javascript', 'java', 'c', 'csharp', 'python', 'go', 'shell', 'sql', 'mysql'] as const;
type Language = (typeof LANGUAGES)[number];

const SHORT: Record<string, string> = { '\\': '\\\\', '"': '\\"', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f' };
const hex = (n: number, width: number) => n.toString(16).padStart(width, '0');
const units = (ch: string) => Array.from({ length: ch.length }, (_, i) => `\\u${hex(ch.charCodeAt(i), 4)}`).join('');

function escapeChar(ch: string, language: Language, ascii: boolean): string {
  if (SHORT[ch] !== undefined) return SHORT[ch]!;
  const cp = ch.codePointAt(0)!;
  const control = cp < 0x20 || cp === 0x7f;
  if (control) {
    switch (language) {
      case 'javascript': case 'python': case 'go': return `\\x${hex(cp, 2)}`;
      case 'c': return `\\${cp.toString(8).padStart(3, '0')}`;
      default: return units(ch); // java, csharp
    }
  }
  if (cp < 0x80 || !ascii) return ch;
  switch (language) {
    case 'c': return Array.from(utf8(ch), (b) => `\\${b.toString(8).padStart(3, '0')}`).join('');
    case 'python': case 'go': return cp > 0xffff ? `\\U${hex(cp, 8)}` : `\\u${hex(cp, 4)}`;
    default: return units(ch); // javascript, java, csharp: UTF-16 units
  }
}

/** POSIX shell: a word that needs no quoting stays as it is; otherwise single quotes, with ' written as '\''. */
const shellQuote = (text: string) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`);

const MYSQL: Record<string, string> = { '\0': '\\0', "'": "\\'", '"': '\\"', '\b': '\\b', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\x1a': '\\Z', '\\': '\\\\' };

function escape(text: string, language: Language, ascii: boolean, quotes: boolean): string {
  if (language === 'shell') {
    // Arguments and variables are C strings: no quoting can carry a NUL, which would cut the word short.
    if (text.includes('\0')) throw new ToolError(`The text has a NUL character (at character ${text.indexOf('\0') + 1}), which no shell word can hold; remove it`);
    return shellQuote(text);
  }
  if (language === 'sql') { const body = text.replaceAll("'", "''"); return quotes ? `'${body}'` : body; }
  if (language === 'mysql') { const body = text.replace(/[\0'"\b\n\r\t\x1a\\]/g, (ch) => MYSQL[ch]!); return quotes ? `'${body}'` : body; }
  if (!wellFormed(text)) throw new ToolError('The text contains an unpaired UTF-16 surrogate');
  const body = Array.from(text, (ch) => escapeChar(ch, language, ascii)).join('');
  return quotes ? `"${body}"` : body;
}

// ---------------------------------------------------------------------------
// Reading literals back

/** Bytes for C and Go, whose \x and octal escapes are bytes; other languages build text. */
class Output {
  private parts: number[] = [];
  private text = '';
  private readonly bytes: boolean;
  constructor(bytes: boolean) { this.bytes = bytes; }
  char(ch: string) { if (this.bytes) this.parts.push(...utf8(ch)); else this.text += ch; }
  code(cp: number, what: string) {
    if (cp > 0x10ffff) throw new ToolError(`${what} is above U+10FFFF`);
    if (this.bytes && cp >= 0xd800 && cp <= 0xdfff) throw new ToolError(`${what} is a surrogate, which this language does not allow`);
    if (this.bytes) this.parts.push(...utf8(String.fromCodePoint(cp)));
    else this.text += cp <= 0xffff ? String.fromCharCode(cp) : String.fromCodePoint(cp);
  }
  byte(value: number, what: string) {
    if (value > 0xff) throw new ToolError(`${what} is above 255, too large for a byte`);
    if (this.bytes) this.parts.push(value); else this.code(value, what);
  }
  done(): string {
    if (this.bytes) return fromUtf8(Uint8Array.from(this.parts), 'string');
    if (!wellFormed(this.text)) throw new ToolError('The escapes leave an unpaired UTF-16 surrogate (\\ud800-\\udfff must come in pairs)');
    return this.text;
  }
}

const SIMPLE: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '\\': '\\', '"': '"', "'": "'" };

function unescapeC(text: string, language: Language): string {
  const bytes = language === 'c' || language === 'go';
  const out = new Output(bytes);
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch !== '\\') { const cp = text.codePointAt(i)!; out.char(String.fromCodePoint(cp)); if (cp > 0xffff) i++; continue; }
    const next = text[++i];
    if (next === undefined) throw new ToolError('The text ends with a lone backslash');
    const at = `\\${next}`;
    const take = (pattern: RegExp, what: string) => {
      const match = pattern.exec(text.slice(i + 1));
      if (!match) throw new ToolError(`${what} at character ${i} is incomplete`);
      i += match[0].length;
      return match;
    };
    if (next === 'v' && language === 'java') throw new ToolError(`\\v at character ${i} is not an escape in Java`);
    if (SIMPLE[next] !== undefined) { out.char(SIMPLE[next]!); continue; }
    if (next === 's' && language === 'java') { out.char(' '); continue; }
    if (next === 'a' && language !== 'javascript' && language !== 'java') { out.char('\x07'); continue; }
    if (next === '?' && language === 'c') { out.char('?'); continue; }
    if (next === '\n' && (language === 'javascript' || language === 'python')) continue; // line continuation
    if (next === 'x') {
      if (language === 'java') throw new ToolError('Java has no \\x escape; use \\uXXXX');
      const pattern = language === 'c' ? /^[0-9a-fA-F]+/ : language === 'csharp' ? /^[0-9a-fA-F]{1,4}/ : /^[0-9a-fA-F]{2}/;
      const value = parseInt(take(pattern, '\\x escape')[0], 16);
      if (language === 'csharp') out.code(value, `\\x${value.toString(16)}`); else out.byte(value, `\\x${value.toString(16)}`);
      continue;
    }
    if (next === 'u') {
      if (language === 'javascript' && text[i + 1] === '{') { const m = take(/^\{([0-9a-fA-F]{1,6})\}/, '\\u{...} escape'); out.code(parseInt(m[1]!, 16), m[0]); continue; }
      if (language === 'java') while (text[i + 1] === 'u') i++; // Java allows \uuuu0041
      const m = take(/^[0-9a-fA-F]{4}/, '\\u escape');
      out.code(parseInt(m[0], 16), `\\u${m[0]}`);
      continue;
    }
    if (next === 'U' && language !== 'javascript' && language !== 'java') { const m = take(/^[0-9a-fA-F]{8}/, '\\U escape'); out.code(parseInt(m[0], 16), `\\U${m[0]}`); continue; }
    if (/[0-7]/.test(next)) {
      if (language === 'javascript' || language === 'csharp') {
        if (next === '0' && !/[0-9]/.test(text[i + 1] ?? '')) { out.char('\0'); continue; }
        throw new ToolError(`${at} at character ${i} is not allowed in ${language === 'csharp' ? 'C#' : 'modern JavaScript'}; use \\x or \\u`);
      }
      i--;
      const pattern = language === 'go' ? /^[0-7]{3}/ : language === 'java' ? /^(?:[0-3][0-7]{0,2}|[4-7][0-7]?)/ : /^[0-7]{1,3}/;
      const m = take(pattern, 'octal escape');
      const value = parseInt(m[0], 8);
      if (language === 'python' || language === 'java') out.code(value, `\\${m[0]}`); else out.byte(value, `\\${m[0]}`);
      continue;
    }
    if (next === 'N' && language === 'python') {
      // Decoding names needs the whole Unicode name list, which is too large to ship.
      const name = /^\{([^}\n]*)\}/.exec(text.slice(i + 1));
      throw new ToolError(name
        ? `\\N{${name[1]}} at character ${i} is a Python named escape, which this tool cannot decode (it has no list of character names); write the character itself, or its code as \\u followed by four hex digits (\\u00e9 for é)`
        : `\\N at character ${i} must be followed by a character name in braces, such as \\N{BULLET}`);
    }
    if (language === 'python') { out.char('\\'); out.char(next); continue; } // Python keeps unknown escapes
    if (language === 'javascript') { out.char(next); continue; } // JavaScript drops the backslash
    throw new ToolError(`${at} at character ${i} is not an escape in ${language === 'csharp' ? 'C#' : language === 'go' ? 'Go' : language === 'c' ? 'C' : 'Java'}`);
  }
  return out.done();
}

/** Split shell words: '...', "...", $'...' and backslashes, as a POSIX shell (and bash for $'...') reads them. */
function shellWords(text: string): string[] {
  const words: string[] = [];
  let word: string | null = null;
  const add = (s: string) => { word = (word ?? '') + s; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (/\s/.test(ch)) { if (word !== null) words.push(word); word = null; continue; }
    if (ch === '\\') { if (text[i + 1] === '\n') { i++; continue; } if (i + 1 >= text.length) throw new ToolError('The text ends with a lone backslash'); add(text[++i]!); continue; }
    if (ch === "'") {
      const end = text.indexOf("'", i + 1);
      if (end < 0) throw new ToolError(`The single quote at character ${i + 1} is never closed`);
      add(text.slice(i + 1, end)); i = end; continue;
    }
    if (ch === '$' && text[i + 1] === "'") {
      let j = i + 2;
      while (j < text.length && text[j] !== "'") j += text[j] === '\\' ? 2 : 1;
      if (j >= text.length) throw new ToolError(`The $'...' quote at character ${i + 1} is never closed`);
      add(unescapeC(text.slice(i + 2, j).replace(/\\e/g, '\\x1b').replace(/\\E/g, '\\x1b'), 'c')); i = j; continue;
    }
    if (ch === '"') {
      let j = i + 1;
      let body = '';
      for (; j < text.length && text[j] !== '"'; j++) {
        if (text[j] === '\\' && /[$`"\\\n]/.test(text[j + 1] ?? '')) { if (text[j + 1] !== '\n') body += text[j + 1]; j++; continue; }
        if (text[j] === '$' || text[j] === '`') throw new ToolError(`"${text[j]}" inside double quotes at character ${j + 1} would expand to something else; only literal text can be read back`);
        body += text[j];
      }
      if (j >= text.length) throw new ToolError(`The double quote at character ${i + 1} is never closed`);
      add(body); i = j; continue;
    }
    if (/[$`|&;<>()*?[]/.test(ch) || (word === null && /[~#]/.test(ch))) throw new ToolError(`"${ch}" at character ${i + 1} has a special meaning to the shell; only quoted or plain words can be read back`);
    add(ch);
  }
  if (word !== null) words.push(word);
  return words;
}

function stripQuotes(text: string, quotes: string): string {
  const t = text.trim();
  for (const q of quotes) if (t.length >= 2 && t.startsWith(q) && t.endsWith(q)) return t.slice(1, -1);
  return text;
}

function unescapeSql(text: string, mysql: boolean): string {
  const body = stripQuotes(text, "'");
  if (!mysql) {
    if (/(^|[^'])'(?!')/.test(body.replaceAll("''", ''))) throw new ToolError("A single quote inside an SQL string must be doubled (''); this one is alone");
    return body.replaceAll("''", "'");
  }
  return body.replace(/\\(.)|''/gs, (whole, ch?: string) => {
    if (whole === "''") return "'";
    const map: Record<string, string> = { 0: '\0', b: '\b', n: '\n', r: '\r', t: '\t', Z: '\x1a' };
    return map[ch!] ?? ch!; // MySQL drops the backslash before any other character
  });
}

export const stringEscape: Engine = {
  id: 'string-escape',
  params: {
    input: { type: 'text', description: 'Text to escape, or a string literal (with or without its quotes) to read back.', required: true },
    language: { type: 'enum', values: LANGUAGES, description: 'Where the string goes: a double-quoted literal in javascript, java, c, csharp (C#), python or go; a POSIX shell word; an SQL string (quotes doubled) or a MySQL one (backslash escapes).', default: 'javascript' },
    direction: { type: 'enum', values: ['escape', 'unescape'], description: 'escape writes the text as a literal; unescape reads a literal back to text.', default: 'escape' },
    quotes: { type: 'boolean', description: 'Wrap the result in quotes. Shell words are always quoted when they need it.', default: false },
    ascii: { type: 'boolean', description: 'Escape every non-ASCII character too: \\uXXXX in JavaScript, Java and C# (UTF-16 units), \\u or \\U in Python and Go, UTF-8 bytes as octal in C.', default: false },
  },
  run({ input, language, direction, quotes, ascii }) {
    const lang = language as Language;
    if (direction === 'escape') {
      const text = escape(input, lang, ascii, quotes);
      return { text, data: { escaped: text, language } };
    }
    if (lang === 'shell') {
      const words = shellWords(input);
      if (words.length === 0) throw new ToolError('input is empty');
      return { text: words.join('\n'), data: { words } };
    }
    if (lang === 'sql' || lang === 'mysql') { const text = unescapeSql(input, lang === 'mysql'); return { text, data: { text } }; }
    const body = stripQuotes(input, lang === 'python' || lang === 'javascript' ? `"'\`` : '"');
    const text = unescapeC(body, lang);
    return { text, data: { text } };
  },
};
