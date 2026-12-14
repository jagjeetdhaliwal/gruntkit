import { ToolError } from '../../registry.ts';
import { badXmlChar, isQName, readXml, type Element, type Raw } from '../data/xml.ts';
import { isObject, setOwn } from '../data/json-tools.ts';
import { assertJsonDepth, depthGuard, MAX_JSON_DEPTH, tooDeepError } from '../json-deep.ts';

// Readers and writers for small config and data formats: INI, Java .properties,
// XML property lists, JSON5, .env and XML as JSON. Each reader keeps values
// exactly as written (strings stay strings) unless the format itself has types.

const lines = (input: string) => input.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);

// ------------------------------------------------------------------ INI

export interface IniOptions { types: boolean }

/** An inline comment needs whitespace before it, so "a;b" and "#fff" stay values. */
const stripIniComment = (text: string) => text.replace(/\s+[;#].*$/, '');

function iniScalar(raw: string, types: boolean): unknown {
  let value = raw.trim();
  // A quoted value, maybe followed by a comment (date.timezone = "Europe/Berlin" ; php.ini style).
  const quoted = /^"([^"]*)"\s*(?:[;#].*)?$|^'([^']*)'\s*(?:[;#].*)?$/.exec(value) ?? /^"(.*)"$|^'(.*)'$/.exec(value);
  if (quoted) return quoted[1] ?? quoted[2];
  value = stripIniComment(value);
  if (!types) return value;
  if (/^(true|yes|on)$/i.test(value)) return true;
  if (/^(false|no|off)$/i.test(value)) return false;
  if (/^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(value)) return Number(value);
  return value;
}

export function parseIni(input: string, { types }: IniOptions): { value: Record<string, unknown>; warnings: string[] } {
  const root: Record<string, unknown> = {};
  const warnings: string[] = [];
  let section = root;
  let sectionName = '';
  // The key a line indented deeper than it continues (setup.cfg, tox.ini), as Python's configparser reads it.
  let last: { key: string; indent: number; blanks: number } | undefined;
  lines(input).forEach((line, i) => {
    const text = line.trim();
    if (!text) { if (last) last.blanks++; return; }
    if (text.startsWith(';') || text.startsWith('#')) return;
    // A section or key name may be quoted ("a]b", 'k=v'); quotes hold the text as written, with no escapes.
    const quotedHeader = /^\[\s*(?:"([^"]*)"|'([^']*)')\s*\]\s*([;#].*)?$/.exec(text);
    const header = quotedHeader ?? /^\[([^\]]*)\]\s*([;#].*)?$/.exec(text);
    const indent = line.search(/\S/);
    if (last && !header && indent > last.indent) {
      // Joined with line breaks; blank lines between continuation lines are kept, as configparser keeps them.
      setOwn(section, last.key, `${String(section[last.key] ?? '')}${'\n'.repeat(last.blanks + 1)}${stripIniComment(text)}`);
      last.blanks = 0;
      return;
    }
    last = undefined;
    if (header) {
      sectionName = quotedHeader ? (quotedHeader[1] ?? quotedHeader[2]!) : header[1]!.trim();
      if (!sectionName) throw new ToolError(`INI line ${i + 1}: a section name cannot be empty`);
      // Own keys only: `[__proto__]` or `[constructor]` must not find what every object inherits.
      const existing = Object.hasOwn(root, sectionName) ? root[sectionName] : undefined;
      if (existing !== undefined && !isObject(existing)) throw new ToolError(`INI line ${i + 1}: [${sectionName}] clashes with a key of the same name above the first section`);
      if (existing !== undefined) warnings.push(`line ${i + 1}: section [${sectionName}] appears again; its keys are merged`);
      section = (existing as Record<string, unknown>) ?? {};
      if (existing === undefined) setOwn(root, sectionName, section);
      return;
    }
    const quotedKey = /^(?:"([^"]*)"|'([^']*)')\s*(?=[=:])/.exec(text);
    const eq = quotedKey ? quotedKey[0].length : text.search(/[=:]/);
    if (eq <= 0) throw new ToolError(`INI line ${i + 1}: expected key = value or [section], found "${text.slice(0, 40)}"`);
    const key = quotedKey ? (quotedKey[1] ?? quotedKey[2]!) : text.slice(0, eq).trim();
    if (Object.hasOwn(section, key)) warnings.push(`line ${i + 1}: "${sectionName ? `${sectionName}.` : ''}${key}" is set again; the later value is kept`);
    setOwn(section, key, iniScalar(text.slice(eq + 1), types));
    last = { key, indent, blanks: 0 };
  });
  return { value: root, warnings };
}

/** Quote text for INI in whichever quote it does not hold; INI has no escapes, so text with both cannot be written. */
function iniQuote(text: string, path: string): string {
  if (/[\r\n]/.test(text)) throw new ToolError(`"${path}" holds a line break, which an INI line cannot`);
  if (!text.includes('"')) return `"${text}"`;
  if (!text.includes("'")) return `'${text}'`;
  throw new ToolError(`"${path}" holds both ' and ", and INI has no way to escape a quote`);
}

/** A key or section name, quoted when it would otherwise read back as something else. */
function iniName(name: string, path: string, section: boolean): string {
  const plain = name !== '' && !/^\s|\s$|^["'\[;#]|[\r\n]/.test(name) && !(section ? /\]/ : /[=:]/).test(name);
  return plain ? name : iniQuote(name, path);
}

function iniValue(value: unknown, path: string): string {
  if (value === null) return '';
  if (typeof value === 'string') return /^\s|\s$|^$|[;#"'\r\n]/.test(value) && value !== '' ? iniQuote(value, path) : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  throw new ToolError(`"${path}" is ${Array.isArray(value) ? 'an array' : 'nested too deeply'}; INI holds only key = value pairs inside sections`);
}

export function toIni(value: unknown): string {
  if (!isObject(value)) throw new ToolError('INI needs a JSON object at the top level');
  const out: string[] = [];
  const sections = Object.entries(value).filter(([, v]) => isObject(v)) as [string, Record<string, unknown>][];
  for (const [k, v] of Object.entries(value)) if (!isObject(v)) out.push(`${iniName(k, k, false)} = ${iniValue(v, k)}`);
  for (const [name, body] of sections) {
    if (out.length) out.push('');
    out.push(`[${iniName(name, name, true)}]`);
    for (const [k, v] of Object.entries(body)) out.push(`${iniName(k, `${name}.${k}`, false)} = ${iniValue(v, `${name}.${k}`)}`);
  }
  return out.join('\n');
}

// ------------------------------------------------------------------ .properties

/** Read a Java .properties file into ordered key/value pairs, following java.util.Properties.load. */
export function parseProperties(input: string): [string, string][] {
  const all = lines(input);
  const pairs: [string, string][] = [];
  for (let i = 0; i < all.length; i++) {
    let logical = all[i]!.replace(/^[ \t\f]+/, '');
    if (!logical || logical.startsWith('#') || logical.startsWith('!')) continue;
    // A line ending in an odd number of backslashes continues on the next one.
    while (/(^|[^\\])(\\\\)*\\$/.test(logical) && i + 1 < all.length) {
      logical = logical.slice(0, -1) + all[++i]!.replace(/^[ \t\f]+/, '');
    }
    if (/(^|[^\\])(\\\\)*\\$/.test(logical)) logical = logical.slice(0, -1);
    let k = 0;
    while (k < logical.length && !/[=: \t\f]/.test(logical[k]!)) k += logical[k] === '\\' ? 2 : 1;
    const rawKey = logical.slice(0, k);
    let v = k;
    while (/[ \t\f]/.test(logical[v] ?? '')) v++;
    if (logical[v] === '=' || logical[v] === ':') v++;
    while (/[ \t\f]/.test(logical[v] ?? '')) v++;
    pairs.push([unescapeProperty(rawKey, i + 1), unescapeProperty(logical.slice(v), i + 1)]);
  }
  return pairs;
}

function unescapeProperty(text: string, line: number): string {
  return text.replace(/\\(u([0-9A-Fa-f]{0,4})|[\s\S])/g, (match, body: string, hex?: string) => {
    if (body[0] === 'u') {
      if (hex === undefined || hex.length !== 4) throw new ToolError(`.properties line ${line}: \\u needs four hex digits`);
      return String.fromCharCode(parseInt(hex, 16));
    }
    return ({ t: '\t', n: '\n', r: '\r', f: '\f' } as Record<string, string>)[body] ?? body;
  });
}

export function escapeProperty(text: string, isKey: boolean): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    const code = text.charCodeAt(i);
    const named: Record<string, string> = { '\\': '\\\\', '\t': '\\t', '\n': '\\n', '\r': '\\r', '\f': '\\f' };
    if (c in named) out += named[c];
    else if ((isKey && /[=: ]/.test(c)) || ((i === 0 || isKey) && /[#!]/.test(c)) || (i === 0 && c === ' ')) out += `\\${c}`;
    // Escaped as \uXXXX per UTF-16 unit, so the file reads the same in ISO-8859-1 and UTF-8.
    else if (code < 0x20 || code > 0x7e) out += `\\u${code.toString(16).padStart(4, '0').toUpperCase()}`;
    else out += c;
  }
  return out;
}

/** Nest dotted keys: a.b=1 becomes {a: {b: "1"}}; a[0]=x becomes an array (Spring style). */
export function nestPairs(pairs: [string, string][]): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const [key, value] of pairs) {
    const parts: (string | number)[] = [];
    for (const piece of key.split('.')) {
      const m = /^([^[\]]*)((?:\[\d+\])*)$/.exec(piece);
      if (!m || (m[1] === '' && !m[2])) throw new ToolError(`The key "${key}" cannot be nested; it has an empty part`);
      if (m[1]) parts.push(m[1]);
      for (const index of m[2]!.matchAll(/\[(\d+)\]/g)) parts.push(Number(index[1]));
    }
    if (parts.length > MAX_JSON_DEPTH) throw tooDeepError(`The key "${key.slice(0, 40)}..."`, parts.length);
    let node: Record<string, unknown> | unknown[] = root;
    parts.forEach((part, i) => {
      const last = i === parts.length - 1;
      const here = Object.hasOwn(node, part) ? (node as Record<string, unknown>)[part as string] : undefined;
      if (last) {
        if (here !== undefined) {
          throw new ToolError(typeof here === 'object' ? `"${key}" has a value and also keys below it; a nested file cannot hold both` : `"${key}" is set twice`);
        }
        if (Array.isArray(node)) node[part as number] = value; else setOwn(node, part, value);
        return;
      }
      if (here === undefined) {
        const child: Record<string, unknown> | unknown[] = typeof parts[i + 1] === 'number' ? [] : {};
        if (Array.isArray(node)) node[part as number] = child; else setOwn(node, part, child);
        node = child;
      } else if (typeof here === 'object' && here !== null) node = here as Record<string, unknown>;
      else throw new ToolError(`"${key}" needs "${parts.slice(0, i + 1).join('.')}" to be a group, but it already has the value "${here}"`);
    });
  }
  const check = (value: unknown, path: string) => {
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        if (!(i in value)) throw new ToolError(`${path}[${i}] is missing; list indexes must run 0, 1, 2 ... without gaps`);
        check(value[i], `${path}[${i}]`);
      }
    } else if (isObject(value)) for (const [k, v] of Object.entries(value)) check(v, path ? `${path}.${k}` : k);
  };
  check(root, '');
  return root;
}

/** The reverse of nestPairs: every leaf as a dotted key, list items as key[0]. */
export function flattenToPairs(value: unknown, prefix = '', out: [string, string][] = []): [string, string][] {
  if (Array.isArray(value)) {
    if (value.length === 0) out.push([prefix, '']);
    value.forEach((item, i) => flattenToPairs(item, `${prefix}[${i}]`, out));
  } else if (isObject(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0 && prefix) out.push([prefix, '']);
    for (const [k, v] of entries) flattenToPairs(v, prefix ? `${prefix}.${k}` : k, out);
  } else {
    if (!prefix) throw new ToolError('A .properties file needs keys; the input is a single value');
    out.push([prefix, value === null ? '' : String(value)]);
  }
  return out;
}

// ------------------------------------------------------------------ plist

const PLIST_HEADER = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">';

export function decodeXmlText(raw: string): string {
  return raw.replace(/&(#x[0-9A-Fa-f]+|#[0-9]+|lt|gt|amp|apos|quot);/g, (_, ref: string) => {
    if (ref[0] === '#') return String.fromCodePoint(ref[1] === 'x' ? parseInt(ref.slice(2), 16) : Number(ref.slice(1)));
    return ({ lt: '<', gt: '>', amp: '&', apos: "'", quot: '"' } as Record<string, string>)[ref]!;
  });
}

/** The text content of an element: text and CDATA, with references resolved, at any depth. */
export function elementText(el: Element): string {
  const out: string[] = [];
  const stack: (Element['children'][number])[] = [...el.children].reverse();
  while (stack.length) {
    const node = stack.pop()!;
    if (node.type === 'text') out.push(decodeXmlText(node.raw));
    else if (node.type === 'cdata') out.push(node.raw.slice(9, -3));
    else if (node.type === 'element') for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
  }
  return out.join('');
}

const childElements = (el: Element) => el.children.filter((node): node is Element => node.type === 'element');

export function parsePlist(input: string): unknown {
  if (input.startsWith('bplist')) throw new ToolError('This is a binary plist; convert it to XML first (plutil -convert xml1 file.plist)');
  const { root } = readXml(input);
  if (root.name !== 'plist') throw new ToolError(`The root element is <${root.name}>, not <plist>`);
  const kids = childElements(root);
  if (kids.length !== 1) throw new ToolError('<plist> must hold exactly one value');
  const depth = depthGuard('The property list');
  const read = (el: Element): unknown => {
    depth.enter();
    try { return readAt(el); } finally { depth.leave(); }
  };
  const readAt = (el: Element): unknown => {
    switch (el.name) {
      case 'dict': {
        const out: Record<string, unknown> = {};
        const items = childElements(el);
        for (let i = 0; i < items.length; i += 2) {
          const key = items[i]!;
          const value = items[i + 1];
          if (key.name !== 'key') throw new ToolError(`<dict> expected <key> but found <${key.name}>`);
          if (!value) throw new ToolError(`the key "${elementText(key)}" has no value`);
          setOwn(out, elementText(key), read(value));
        }
        return out;
      }
      case 'array': return childElements(el).map(read);
      case 'string': return elementText(el);
      case 'integer': {
        const text = elementText(el).trim();
        const n = Number(text);
        if (!/^[+-]?\d+$/.test(text)) throw new ToolError(`<integer>${text}</integer> is not an integer`);
        if (!Number.isSafeInteger(n)) throw new ToolError(`<integer>${text}</integer> is too large to convert exactly`);
        return n;
      }
      case 'real': {
        const n = Number(elementText(el).trim());
        if (!Number.isFinite(n)) throw new ToolError(`<real>${elementText(el)}</real> is not a finite number`);
        return n;
      }
      case 'true': return true;
      case 'false': return false;
      case 'date': return elementText(el).trim();
      case 'data': return elementText(el).replace(/\s+/g, '');
      default: throw new ToolError(`<${el.name}> is not a property-list element`);
    }
  };
  return read(kids[0]!);
}

const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Text for an XML 1.0 document: some control characters cannot appear in one, not even escaped. */
function xmlText(text: string, path: string): string {
  const bad = badXmlChar(text);
  if (bad) throw new ToolError(`${path || 'The value'} contains the character ${bad}, which an XML property list cannot hold (XML 1.0 has no way to write it); remove it`);
  return text;
}

/** An XML property list, indented two spaces a level (plutil and plistlib read any indentation). */
export function toPlist(value: unknown): string {
  assertJsonDepth(value);
  const out: string[] = [PLIST_HEADER, '<plist version="1.0">'];
  const write = (v: unknown, depth: number, path: string) => {
    const pad = '  '.repeat(depth);
    if (v === null) throw new ToolError(`${path || 'the value'} is null, which a property list cannot hold`);
    if (typeof v === 'string') out.push(`${pad}<string>${xmlEscape(xmlText(v, path))}</string>`);
    else if (typeof v === 'boolean') out.push(`${pad}<${v}/>`);
    // <integer> is 64-bit and plain digits: a whole number beyond that range is written as a <real>.
    else if (typeof v === 'number') out.push(Number.isInteger(v) && Math.abs(v) < 2 ** 63 ? `${pad}<integer>${BigInt(v)}</integer>` : `${pad}<real>${v}</real>`);
    else if (Array.isArray(v)) {
      if (v.length === 0) { out.push(`${pad}<array/>`); return; }
      out.push(`${pad}<array>`);
      v.forEach((item, i) => write(item, depth + 1, `${path}[${i}]`));
      out.push(`${pad}</array>`);
    } else if (isObject(v)) {
      const entries = Object.entries(v);
      if (entries.length === 0) { out.push(`${pad}<dict/>`); return; }
      out.push(`${pad}<dict>`);
      for (const [k, item] of entries) {
        out.push(`${pad}  <key>${xmlEscape(xmlText(k, path ? `${path}.${k}` : k))}</key>`);
        write(item, depth + 1, path ? `${path}.${k}` : k);
      }
      out.push(`${pad}</dict>`);
    }
  };
  write(value, 0, '');
  out.push('</plist>');
  return out.join('\n');
}

// ------------------------------------------------------------------ JSON5 / JSONC

/**
 * Read JSON5 (which includes JSONC: comments and trailing commas) and write it
 * back as strict JSON text. Numbers are copied digit for digit; hexadecimal
 * becomes decimal exactly. Infinity and NaN have no JSON form and are errors.
 */
export function json5ToJson(input: string, indent: number): string {
  const text = input.replace(/^\uFEFF/, '');
  let pos = 0;
  const where = () => {
    const before = text.slice(0, pos);
    return `line ${before.split('\n').length}, column ${pos - before.lastIndexOf('\n')}`;
  };
  const fail = (message: string): never => { throw new ToolError(`JSON5 ${where()}: ${message}`); };
  const skip = () => {
    for (;;) {
      const c = text[pos];
      if (c !== undefined && /[\s\u00a0\ufeff\u2028\u2029]/.test(c)) pos++;
      else if (text.startsWith('//', pos)) { while (pos < text.length && !/[\n\r\u2028\u2029]/.test(text[pos]!)) pos++; }
      else if (text.startsWith('/*', pos)) {
        const end = text.indexOf('*/', pos + 2);
        if (end < 0) fail('a /* comment is never closed');
        pos = end + 2;
      } else return;
    }
  };
  const string = (): string => {
    const q = text[pos++];
    let out = '';
    for (;;) {
      const c = text[pos++];
      if (c === undefined) fail('a string is never closed');
      if (c === q) return out;
      if (c === '\n' || c === '\r') fail('a line break inside a string must be escaped');
      if (c !== '\\') { out += c; continue; }
      const e = text[pos++]!;
      const simple: Record<string, string> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '0': '\0', "'": "'", '"': '"', '\\': '\\', '/': '/' };
      if (e === '0' && /[0-9]/.test(text[pos] ?? '')) fail('octal escapes are not allowed');
      if (e in simple) out += simple[e];
      else if (e === 'x' || e === 'u') {
        const len = e === 'x' ? 2 : 4;
        const hex = text.slice(pos, pos + len);
        if (!new RegExp(`^[0-9A-Fa-f]{${len}}$`).test(hex)) fail(`\\${e} needs ${len} hex digits`);
        out += String.fromCharCode(parseInt(hex, 16));
        pos += len;
      } else if (e === '\r') { if (text[pos] === '\n') pos++; }
      else if (e === '\n' || e === '\u2028' || e === '\u2029') { /* line continuation */ }
      else if (/[1-9]/.test(e)) fail(`"\\${e}" is not a valid escape`);
      else out += e;
    }
  };
  const ID_START = /[$_\p{ID_Start}]/u;
  const ID_PART = /[$_\u200c\u200d\p{ID_Continue}]/u;
  /** An ECMAScript IdentifierName, where \uXXXX or \u{X} escapes may stand for its characters. */
  const identifier = (): string | undefined => {
    let name = '';
    for (;;) {
      let ch: string;
      let width: number;
      if (text[pos] === '\\') {
        const m = /\\u(?:([0-9A-Fa-f]{4})|\{([0-9A-Fa-f]{1,6})\})/y;
        m.lastIndex = pos;
        const found = m.exec(text);
        if (!found) return name ? fail('a \\ in a key must start a \\uXXXX escape') : undefined;
        const code = parseInt(found[1] ?? found[2]!, 16);
        if (code > 0x10ffff) fail('a \\u{...} escape is beyond U+10FFFF');
        ch = String.fromCodePoint(code);
        width = found[0].length;
      } else {
        const code = text.codePointAt(pos);
        if (code === undefined) break;
        ch = String.fromCodePoint(code);
        width = ch.length;
      }
      if (!(name ? ID_PART : ID_START).test(ch)) {
        if (text[pos] === '\\') fail(`the escape ${text.slice(pos, pos + width)} stands for a character a key cannot hold`);
        break;
      }
      name += ch;
      pos += width;
    }
    return name || undefined;
  };
  const value = (depth: number): string => {
    if (depth >= MAX_JSON_DEPTH) throw tooDeepError('The JSON5');
    skip();
    const c = text[pos];
    const pad = indent > 0 ? `\n${' '.repeat(indent * (depth + 1))}` : '';
    const close = indent > 0 ? `\n${' '.repeat(indent * depth)}` : '';
    if (c === '{' || c === '[') {
      const isObj = c === '{';
      pos++;
      const items: string[] = [];
      for (;;) {
        skip();
        if (text[pos] === (isObj ? '}' : ']')) { pos++; break; }
        if (isObj) {
          let key: string;
          if (text[pos] === '"' || text[pos] === "'") key = string();
          else {
            const name = identifier();
            if (name === undefined) fail(`expected a key, found "${text[pos] ?? 'the end'}"`);
            key = name!;
          }
          skip();
          if (text[pos] !== ':') fail(`expected : after the key "${key}"`);
          pos++;
          items.push(`${JSON.stringify(key)}:${indent > 0 ? ' ' : ''}${value(depth + 1)}`);
        } else items.push(value(depth + 1));
        skip();
        if (text[pos] === ',') { pos++; continue; }
        if (text[pos] === (isObj ? '}' : ']')) { pos++; break; }
        fail(`expected , or ${isObj ? '}' : ']'}`);
      }
      if (items.length === 0) return isObj ? '{}' : '[]';
      return `${c}${pad}${items.join(`,${pad}`)}${close}${isObj ? '}' : ']'}`;
    }
    if (c === '"' || c === "'") return JSON.stringify(string());
    for (const word of ['true', 'false', 'null']) {
      if (text.startsWith(word, pos) && !/[\w$]/.test(text[pos + word.length] ?? '')) { pos += word.length; return word; }
    }
    const m = /^([+-]?)(0[xX][0-9A-Fa-f]+|Infinity|NaN|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(text.slice(pos));
    if (!m) return fail(c === undefined ? 'unexpected end of input' : `unexpected "${c}"`);
    pos += m[0].length;
    const [, sign, body] = m;
    if (body === 'Infinity' || body === 'NaN') fail(`${sign}${body} has no JSON equivalent`);
    const negative = sign === '-';
    if (/^0[xX]/.test(body!)) return `${negative ? '-' : ''}${BigInt(body!)}`;
    if (/^0\d/.test(body!)) fail('numbers cannot have a leading zero');
    let digits = body!;
    if (digits.startsWith('.')) digits = `0${digits}`;
    digits = digits.replace(/\.(?=[eE]|$)/, '');
    return `${negative ? '-' : ''}${digits}`;
  };
  const out = value(0);
  skip();
  if (pos < text.length) fail(`unexpected "${text[pos]}" after the value`);
  return out;
}

// ------------------------------------------------------------------ .env

/**
 * Read a .env file as dotenv does: export prefixes, comments, quotes, and multi-line double-quoted values.
 * `literal`, when given, records for each name whether its last value was in single quotes or backticks,
 * which mean the text as written ($ included).
 */
export function parseEnv(input: string, literal?: Map<string, boolean>): [string, string][] {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const pairs: [string, string][] = [];
  let pos = 0;
  let line = 1;
  while (pos < text.length) {
    const end = text.indexOf('\n', pos) < 0 ? text.length : text.indexOf('\n', pos);
    const raw = text.slice(pos, end);
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) { pos = end + 1; line++; continue; }
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*/.exec(raw);
    if (!m) throw new ToolError(`.env line ${line}: expected NAME=value, found "${trimmed.slice(0, 40)}"`);
    let at = pos + m[0].length;
    const q = text[at];
    let value: string;
    if (q === '"' || q === "'" || q === '`') {
      let close = at + 1;
      while (close < text.length && text[close] !== q) close += q === '"' && text[close] === '\\' ? 2 : 1;
      if (close >= text.length) throw new ToolError(`.env line ${line}: the quoted value of ${m[1]} is never closed`);
      value = text.slice(at + 1, close);
      if (q === '"') value = value.replace(/\\([nrt"\\])/g, (_, e: string) => ({ n: '\n', r: '\r', t: '\t' } as Record<string, string>)[e] ?? e);
      const rest = text.slice(close + 1, text.indexOf('\n', close) < 0 ? text.length : text.indexOf('\n', close));
      if (rest.trim() && !rest.trim().startsWith('#')) throw new ToolError(`.env line ${line}: unexpected text after the closing quote of ${m[1]}`);
      line += text.slice(pos, close).split('\n').length - 1;
      at = close + 1 + rest.length;
    } else {
      value = text.slice(at, end).replace(/\s+#.*$/, '').trim();
      at = end;
    }
    pairs.push([m[1]!, value]);
    literal?.set(m[1]!, q === "'" || q === '`');
    pos = at + 1;
    line++;
  }
  return pairs;
}

const ENV_SAFE = /^[A-Za-z0-9_./:@+,%=-]*$/;

/**
 * A .env line that the dotenv package reads back unchanged. dotenv takes single quotes and backticks
 * literally, and in double quotes turns only \n and \r into line breaks (a \" or \\ keeps its backslash).
 * `exact` is false when no dotenv form holds the value: it has a backtick, " or \, and ' or a line break.
 */
export function envForm(key: string, value: string): { line: string; exact: boolean } {
  if (ENV_SAFE.test(value)) return { line: `${key}=${value}`, exact: true };
  if (!/['\n\r]/.test(value)) return { line: `${key}='${value}'`, exact: true };
  const escaped = value.replace(/\n/g, '\\n').replace(/\r/g, '\\r');
  if (!/["\\]/.test(value)) return { line: `${key}="${escaped}"`, exact: true };
  if (!value.includes('`')) return { line: `${key}=\`${value}\``, exact: true };
  // No dotenv form holds this; escaped double quotes at least read back here and in Docker Compose.
  return { line: `${key}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"`, exact: false };
}

export const shellQuote = (s: string) => (/^[A-Za-z0-9_./:@+,%=-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`);

// ------------------------------------------------------------------ XML as JSON

export interface XmlJsonOptions { attributePrefix: string; textKey: string }

/** Element to JSON: attributes as prefixed keys, repeated children as arrays, text-only elements as strings. */
/** `mixed`, when given, collects the names of elements holding both text and child elements, whose text pieces are joined. */
export function xmlToJson(input: string, { attributePrefix, textKey, mixed }: XmlJsonOptions & { mixed?: string[] }): Record<string, unknown> {
  const { root } = readXml(input);
  const depth = depthGuard('The XML');
  const convert = (el: Element): unknown => {
    depth.enter();
    try { return convertAt(el); } finally { depth.leave(); }
  };
  const convertAt = (el: Element): unknown => {
    const out: Record<string, unknown> = {};
    for (const a of el.attributes) setOwn(out, `${attributePrefix}${a.name}`, decodeXmlText(a.value).replace(/[\t\n]/g, ' '));
    const kids = childElements(el);
    for (const kid of kids) {
      const value = convert(kid);
      if (Object.hasOwn(out, kid.name)) {
        const before = out[kid.name];
        if (Array.isArray(before) && (before as unknown[] & { repeated?: true }).repeated) before.push(value);
        else {
          const list = Object.assign([before, value], { repeated: true as const });
          setOwn(out, kid.name, list);
        }
      } else setOwn(out, kid.name, value);
    }
    const text = el.children.filter((n): n is Raw => n.type === 'text' || n.type === 'cdata')
      .map((n) => (n.type === 'cdata' ? n.raw.slice(9, -3) : decodeXmlText(n.raw)));
    const joined = kids.length ? text.map((t) => t.trim()).filter(Boolean).join(' ') : text.join('');
    if (Object.keys(out).length === 0) return kids.length || joined ? joined : '';
    if (joined.trim()) setOwn(out, textKey, joined);
    if (kids.length && joined.trim()) mixed?.push(el.name);
    return out;
  };
  const result: Record<string, unknown> = {};
  setOwn(result, root.name, convert(root));
  // Strip the marker used to tell repeated elements from a JSON array.
  return JSON.parse(JSON.stringify(result)) as Record<string, unknown>;
}

const attrEscape = (s: string) => xmlEscape(s).replace(/"/g, '&quot;').replace(/\n/g, '&#10;').replace(/\t/g, '&#9;');

export function jsonToXml(value: unknown, { attributePrefix, textKey, rootName, indent }: XmlJsonOptions & { rootName: string; indent: number }): string {
  assertJsonDepth(value);
  const unit = ' '.repeat(indent);
  const nl = indent > 0 ? '\n' : '';
  // Any XML name (Unicode letters, one namespace prefix). Names starting "xml" are reserved, except the
  // attributes XML itself defines: xml:lang, xml:space and namespace declarations (xmlns, xmlns:dc).
  const checkName = (name: string, attribute = false) => {
    const reserved = /^xml/i.test(name) && !(attribute && /^(xml:[^:]+|xmlns(:[^:]+)?)$/.test(name));
    if (!isQName(name) || reserved) throw new ToolError(`"${name}" cannot be an XML element or attribute name; rename the key`);
    return name;
  };
  const scalarText = (v: unknown) => {
    const text = v === null ? '' : String(v);
    const bad = badXmlChar(text);
    if (bad) throw new ToolError(`A value contains the character ${bad}, which XML 1.0 cannot hold (not even escaped); remove it`);
    return text;
  };
  // `flat`: no indenting, for elements inside one that also holds text, where added whitespace would become part of the text.
  const element = (name: string, v: unknown, depth: number, flat = false): string => {
    checkName(name);
    const pad = flat ? '' : unit.repeat(depth);
    const br = flat ? '' : nl;
    if (Array.isArray(v)) {
      // An empty array is an empty element, so the key is not lost; an array inside an array keeps its
      // grouping as an element of its own holding <item> elements.
      if (v.length === 0) return `${pad}<${name}/>`;
      return v.map((item) => element(name, Array.isArray(item) ? (item.length ? { item } : null) : item, depth, flat)).join(br);
    }
    if (!isObject(v)) {
      const text = scalarText(v);
      return text === '' ? `${pad}<${name}/>` : `${pad}<${name}>${xmlEscape(text)}</${name}>`;
    }
    let attrs = '';
    let text = '';
    const entries: [string, unknown][] = [];
    for (const [k, item] of Object.entries(v)) {
      if (attributePrefix && k.startsWith(attributePrefix)) {
        if (typeof item === 'object' && item !== null) throw new ToolError(`the attribute "${k}" must be a plain value, not an object or array`);
        attrs += ` ${checkName(k.slice(attributePrefix.length), true)}="${attrEscape(scalarText(item))}"`;
      } else if (k === textKey) text += xmlEscape(scalarText(item));
      else entries.push([k, item]);
    }
    // Text and child elements together (mixed content) are written on one line, so the text reads back unchanged.
    const inline = flat || text !== '';
    const kids = entries.map(([k, item]) => element(k, item, depth + 1, inline));
    if (!kids.length) return text ? `${pad}<${name}${attrs}>${text}</${name}>` : `${pad}<${name}${attrs}/>`;
    if (inline) return `${pad}<${name}${attrs}>${text}${kids.join('')}</${name}>`;
    return `${pad}<${name}${attrs}>${nl}${kids.join(nl)}${nl}${pad}</${name}>`;
  };
  let root = rootName;
  let body = value;
  if (!root) {
    const keys = isObject(value) ? Object.keys(value) : [];
    if (keys.length !== 1 || Array.isArray((value as Record<string, unknown>)[keys[0]!])) {
      throw new ToolError('The JSON must be an object with one key (the root element), or give a root name to wrap it in');
    }
    root = keys[0]!;
    body = (value as Record<string, unknown>)[root];
  } else if (Array.isArray(value)) body = { item: value };
  return `<?xml version="1.0" encoding="UTF-8"?>\n${element(root, body, 0)}`;
}
