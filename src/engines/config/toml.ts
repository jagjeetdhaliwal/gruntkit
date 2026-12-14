import { ToolError } from '../../registry.ts';
import { impossibleDate } from '../iso-date.ts';
import { isObject, setOwn } from '../data/json-tools.ts';
import { pushAll } from '../extremes.ts';
import { depthGuard } from '../json-deep.ts';
import { ExactNumber } from '../json-number.ts';

// TOML 1.0, read and written.
//
// Reading: every value type, including multi-line strings, inline tables,
// arrays of tables and dotted keys, with the spec's rules on redefinition.
// Dates and times have no JSON equivalent, so they become strings exactly as
// written. Integers cover TOML's whole 64-bit range: those beyond
// Number.MAX_SAFE_INTEGER are read as BigInt so no digit is lost. A float with
// no fraction (3.0) is read as an ExactNumber holding "3.0", so the writers keep it
// a float rather than turn it into the integer 3.
//
// Writing: an object becomes key/value pairs, then [tables], then
// [[arrays of tables]]. null has no TOML form and is an error.

const fail = (line: number, message: string): never => {
  throw new ToolError(`TOML line ${line}: ${message}`);
};

const BARE = /^[A-Za-z0-9_-]+$/;
const DATE_TIME = /^(\d{4}-\d{2}-\d{2})(?:[Tt ](\d{2}:\d{2}:\d{2}(?:\.\d+)?)([Zz]|[+-]\d{2}:\d{2})?)?$/;
const TIME = /^\d{2}:\d{2}:\d{2}(?:\.\d+)?$/;

/** Tables made with [header] or implicitly, and whether each may still be extended. */
interface Meta { explicit: boolean; inline: boolean; dotted: boolean; arrayOfTables: boolean }

// Sticky patterns match at a position without copying the rest of the document for every key.
const BARE_KEY = /[A-Za-z0-9_-]+/y;
const VALUE_TEXT = /[^\s,\]}#]+(?: [0-9][^\s,\]}#]*)?/y;

export function parseToml(input: string): Record<string, unknown> {
  const text = input.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  let pos = 0;
  const lineAt = () => text.slice(0, pos).split('\n').length;
  const err = (message: string): never => fail(lineAt(), message);
  const meta = new WeakMap<object, Meta>();
  const root: Record<string, unknown> = {};
  meta.set(root, { explicit: true, inline: false, dotted: false, arrayOfTables: false });

  const skipWs = () => { while (text[pos] === ' ' || text[pos] === '\t') pos++; };
  const skipComment = () => {
    if (text[pos] === '#') {
      while (pos < text.length && text[pos] !== '\n') {
        const code = text.charCodeAt(pos);
        if ((code < 0x20 && code !== 9) || code === 0x7f) err('control characters are not allowed in comments');
        pos++;
      }
    }
  };
  const endOfLine = () => {
    skipWs();
    skipComment();
    if (pos < text.length && text[pos] !== '\n') err(`unexpected "${text[pos]}" after a value; put each key on its own line`);
    pos++;
  };
  /** Whitespace, newlines and comments, as allowed inside arrays. */
  const skipAll = () => {
    for (;;) {
      skipWs();
      skipComment();
      if (text[pos] === '\n') pos++;
      else return;
    }
  };

  const escape = (): string => {
    const c = text[pos++];
    const simple: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' };
    if (c !== undefined && c in simple) return simple[c]!;
    if (c === 'u' || c === 'U') {
      const len = c === 'u' ? 4 : 8;
      const hex = text.slice(pos, pos + len);
      if (!/^[0-9A-Fa-f]+$/.test(hex) || hex.length !== len) err(`\\${c} needs ${len} hex digits`);
      const code = parseInt(hex, 16);
      if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) err(`\\${c}${hex} is not a Unicode scalar value`);
      pos += len;
      return String.fromCodePoint(code);
    }
    return err(`"\\${c ?? ''}" is not a valid escape`);
  };
  const checkChar = (c: string, multi: boolean) => {
    const code = c.charCodeAt(0);
    if ((code < 0x20 && code !== 9 && !(multi && code === 10)) || code === 0x7f) err('control characters must be escaped in strings');
  };

  const basicString = (): string => {
    if (text.startsWith('"""', pos)) {
      pos += 3;
      if (text[pos] === '\n') pos++;
      let out = '';
      for (;;) {
        if (pos >= text.length) err('a """ string is never closed');
        if (text.startsWith('"""', pos)) {
          let quotes = 3;
          while (text[pos + quotes] === '"' && quotes < 5) quotes++;
          out += '"'.repeat(quotes - 3);
          pos += quotes;
          return out;
        }
        const c = text[pos]!;
        if (c === '\\') {
          pos++;
          // A backslash at the end of a line trims the line break and following whitespace.
          const rest = /^[ \t]*\n/.exec(text.slice(pos));
          if (rest) {
            pos += rest[0].length;
            while (/[ \t\n]/.test(text[pos] ?? '')) pos++;
          } else out += escape();
          continue;
        }
        checkChar(c, true);
        out += c;
        pos++;
      }
    }
    pos++;
    let out = '';
    for (;;) {
      const c = text[pos];
      if (c === undefined || c === '\n') err('a string is never closed on its line');
      pos++;
      if (c === '"') return out;
      if (c === '\\') out += escape();
      else { checkChar(c!, false); out += c; }
    }
  };
  const literalString = (): string => {
    if (text.startsWith("'''", pos)) {
      pos += 3;
      if (text[pos] === '\n') pos++;
      const end = text.indexOf("'''", pos);
      if (end < 0) err("a ''' string is never closed");
      let close = end;
      while (text[close + 3] === "'" && close - end < 2) close++;
      const out = text.slice(pos, close);
      for (const c of out) checkChar(c, true);
      pos = close + 3;
      return out;
    }
    pos++;
    const end = text.indexOf("'", pos);
    const nl = text.indexOf('\n', pos);
    if (end < 0 || (nl >= 0 && nl < end)) err('a literal string is never closed on its line');
    const out = text.slice(pos, end);
    for (const c of out) checkChar(c, false);
    pos = end + 1;
    return out;
  };

  const key = (): string[] => {
    const parts: string[] = [];
    for (;;) {
      skipWs();
      const c = text[pos];
      if (c === '"') {
        if (text.startsWith('"""', pos)) err('a key cannot be a multi-line string');
        parts.push(basicString());
      } else if (c === "'") {
        if (text.startsWith("'''", pos)) err('a key cannot be a multi-line string');
        parts.push(literalString());
      } else {
        BARE_KEY.lastIndex = pos;
        const match = BARE_KEY.exec(text);
        if (!match) err(c === undefined || c === '\n' ? 'expected a key' : `"${c}" cannot start a key; quote keys with other characters`);
        parts.push(match![0]);
        pos += match![0].length;
      }
      skipWs();
      if (text[pos] !== '.') return parts;
      pos++;
    }
  };

  const number = (raw: string): number | bigint | ExactNumber => {
    const clean = (digits: string, allowed: RegExp) => {
      if (!allowed.test(digits) || /__|^_|_$/.test(digits)) err(`"${raw}" is not a valid number`);
      return digits.replaceAll('_', '');
    };
    let value = 0;
    let integer = true;
    let exact: bigint | undefined;
    if (/^0x/.test(raw)) exact = BigInt(`0x${clean(raw.slice(2), /^[0-9A-Fa-f_]+$/)}`);
    else if (/^0o/.test(raw)) exact = BigInt(`0o${clean(raw.slice(2), /^[0-7_]+$/)}`);
    else if (/^0b/.test(raw)) exact = BigInt(`0b${clean(raw.slice(2), /^[01_]+$/)}`);
    else if (/^[+-]?(inf|nan)$/.test(raw)) {
      err(`${raw} has no JSON equivalent`);
      value = 0;
    } else {
      if (!/^[+-]?(0|[1-9](_?[0-9])*)(\.[0-9](_?[0-9])*)?([eE][+-]?[0-9](_?[0-9])*)?$/.test(raw)) err(`"${raw}" is not a valid value`);
      integer = !/[.eE]/.test(raw);
      if (integer) exact = BigInt(raw.replaceAll('_', ''));
      value = Number(raw.replaceAll('_', ''));
    }
    if (exact !== undefined) {
      // TOML 1.0: integers are 64-bit signed; outside that range is an error.
      if (exact > 9223372036854775807n || exact < -9223372036854775808n) err(`the integer ${raw} is outside the 64-bit range TOML allows`);
      return Number.isSafeInteger(Number(exact)) ? Number(exact) : exact;
    }
    if (integer && !Number.isSafeInteger(value)) err(`the integer ${raw} is too large to convert exactly`);
    if (!integer && Number.isInteger(value) && Math.abs(value) < 1e21) return new ExactNumber(Object.is(value, -0) ? '-0.0' : `${value}.0`);
    return value;
  };

  // Arrays and inline tables nest; a limit keeps a deep document from overflowing the call stack.
  const depth = depthGuard('The TOML');
  const value = (): unknown => {
    depth.enter();
    try { return valueAt(); } finally { depth.leave(); }
  };
  const valueAt = (): unknown => {
    const c = text[pos];
    if (c === '"') return basicString();
    if (c === "'") return literalString();
    if (c === '[') {
      pos++;
      const list: unknown[] = [];
      for (;;) {
        skipAll();
        if (text[pos] === ']') { pos++; return list; }
        list.push(value());
        skipAll();
        if (text[pos] === ',') { pos++; continue; }
        if (text[pos] === ']') { pos++; return list; }
        err('expected , or ] in an array');
      }
    }
    if (c === '{') {
      pos++;
      const table: Record<string, unknown> = {};
      meta.set(table, { explicit: true, inline: true, dotted: false, arrayOfTables: false });
      skipWs();
      if (text[pos] === '}') { pos++; return table; }
      for (;;) {
        keyValue(table, true);
        skipWs();
        if (text[pos] === ',') { pos++; skipWs(); if (text[pos] === '}') err('a trailing comma is not allowed in an inline table'); continue; }
        if (text[pos] === '}') { pos++; return table; }
        err('expected , or } in an inline table (inline tables stay on one line)');
      }
    }
    VALUE_TEXT.lastIndex = pos;
    const match = VALUE_TEXT.exec(text);
    if (!match) return err('expected a value');
    let raw = match[0];
    // "1979-05-27 07:32:00" is one date-time; anything else stops at the space.
    if (raw.includes(' ') && !DATE_TIME.test(raw)) raw = raw.slice(0, raw.indexOf(' '));
    pos += raw.length;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    const date = DATE_TIME.exec(raw);
    if (date) {
      // Date.parse rolls 2024-02-30 over to 1 March, so the day is checked against its month.
      if (Number.isNaN(Date.parse(date[1]!)) || impossibleDate(raw)) err(`"${raw}" is not a real date`);
      return raw;
    }
    if (TIME.test(raw)) return raw;
    return number(raw);
  };

  const descend = (table: Record<string, unknown>, part: string, dotted: boolean, inlineTop: boolean): Record<string, unknown> => {
    if (!Object.hasOwn(table, part)) {
      const child: Record<string, unknown> = {};
      meta.set(child, { explicit: false, inline: false, dotted, arrayOfTables: false });
      setOwn(table, part, child);
      return child;
    }
    let next = table[part];
    if (Array.isArray(next) && !dotted && meta.get(next)?.arrayOfTables) next = next.at(-1);
    if (!isObject(next) || !meta.has(next)) return err(`"${part}" is already a value, not a table`);
    const info = meta.get(next)!;
    if (info.inline && !inlineTop) err(`"${part}" is an inline table and cannot be extended`);
    if (dotted && info.explicit && !info.dotted) err(`"${part}" was defined as a [table] and cannot be extended with dotted keys here`);
    return next;
  };

  function keyValue(table: Record<string, unknown>, inline: boolean): void {
    const parts = key();
    if (text[pos] !== '=') err(`expected = after the key "${parts.join('.')}"`);
    pos++;
    skipWs();
    let target = table;
    for (const part of parts.slice(0, -1)) target = descend(target, part, true, false);
    const last = parts.at(-1)!;
    if (Object.hasOwn(target, last)) err(`the key "${parts.join('.')}" is defined twice`);
    const v = value();
    setOwn(target, last, v);
    void inline;
  }

  let current = root;
  while (pos < text.length) {
    skipWs();
    const c = text[pos];
    if (c === '\n') { pos++; continue; }
    if (c === '#') { skipComment(); continue; }
    if (c === '[') {
      const isArray = text[pos + 1] === '[';
      pos += isArray ? 2 : 1;
      const parts = key();
      if (text[pos] !== ']' || (isArray && text[pos + 1] !== ']')) err(isArray ? 'expected ]] to close the array-of-tables header' : 'expected ] to close the table header');
      pos += isArray ? 2 : 1;
      endOfLine();
      let table = root;
      for (const part of parts.slice(0, -1)) table = descend(table, part, false, false);
      const last = parts.at(-1)!;
      const name = parts.join('.');
      if (isArray) {
        let list = table[last];
        if (list === undefined) {
          list = [];
          meta.set(list as object, { explicit: true, inline: false, dotted: false, arrayOfTables: true });
          setOwn(table, last, list);
        } else if (!Array.isArray(list) || !meta.get(list)?.arrayOfTables) err(`[[${name}]] clashes with an earlier "${name}" that is not an array of tables`);
        const entry: Record<string, unknown> = {};
        meta.set(entry, { explicit: true, inline: false, dotted: false, arrayOfTables: false });
        (list as unknown[]).push(entry);
        current = entry;
      } else {
        if (Object.hasOwn(table, last)) {
          const existing = table[last];
          const info = isObject(existing) ? meta.get(existing) : undefined;
          if (!info || info.explicit || info.inline || info.dotted) err(`the table [${name}] is defined twice`);
          info!.explicit = true;
          current = existing as Record<string, unknown>;
        } else {
          const child: Record<string, unknown> = {};
          meta.set(child, { explicit: true, inline: false, dotted: false, arrayOfTables: false });
          setOwn(table, last, child);
          current = child;
        }
      }
      continue;
    }
    keyValue(current, false);
    endOfLine();
  }
  return root;
}

// ------------------------------------------------------------------ writing

const quote = (s: string) => `"${s.replace(/[\\"\u0000-\u001f\u007f]/g, (c) => {
  const named: Record<string, string> = { '\\': '\\\\', '"': '\\"', '\b': '\\b', '\t': '\\t', '\n': '\\n', '\f': '\\f', '\r': '\\r' };
  return named[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()}`;
})}"`;
const tomlKey = (k: string) => (BARE.test(k) ? k : quote(k));

const isTableArray = (v: unknown): v is Record<string, unknown>[] => Array.isArray(v) && v.length > 0 && v.every(isObject);

function inlineValue(v: unknown, path: string): string {
  if (v === null || v === undefined) throw new ToolError(`${path || 'the value'} is null, which TOML cannot hold; remove it or use a string`);
  if (typeof v === 'string') return quote(v);
  if (typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new ToolError(`${path} is not a finite number`);
    return Number.isInteger(v) && !Object.is(v, -0) && Math.abs(v) >= 1e21 ? v.toExponential() : String(v).replace(/^(-?\d+)e/, '$1.0e');
  }
  if (Array.isArray(v)) return `[${v.map((item, i) => inlineValue(item, `${path}[${i}]`)).join(', ')}]`;
  if (isObject(v)) return `{ ${Object.entries(v).map(([k, item]) => `${tomlKey(k)} = ${inlineValue(item, `${path}.${k}`)}`).join(', ')} }`.replace('{  }', '{}');
  throw new ToolError(`${path} cannot be written as TOML`);
}

function writeTable(table: Record<string, unknown>, path: string[], out: string[]): void {
  const plain: string[] = [];
  const nested: [string, Record<string, unknown>][] = [];
  const arrays: [string, Record<string, unknown>[]][] = [];
  for (const [k, v] of Object.entries(table)) {
    if (isObject(v)) nested.push([k, v]);
    else if (isTableArray(v)) arrays.push([k, v]);
    else plain.push(`${tomlKey(k)} = ${inlineValue(v, [...path, k].join('.'))}`);
  }
  if (plain.length) {
    if (out.length) out.push('');
    if (path.length) out.push(`[${path.map(tomlKey).join('.')}]`);
    pushAll(out, plain);
  }
  for (const [k, v] of nested) {
    const next = [...path, k];
    // A table holding only sub-tables needs no header of its own, unless it is empty.
    if (Object.keys(v).length === 0) {
      if (out.length) out.push('');
      out.push(`[${next.map(tomlKey).join('.')}]`);
    } else writeTable(v, next, out);
  }
  for (const [k, list] of arrays) {
    const next = [...path, k];
    for (const item of list) {
      if (out.length) out.push('');
      out.push(`[[${next.map(tomlKey).join('.')}]]`);
      const inner: string[] = [];
      writeTable(item, next, inner);
      // writeTable adds a [header] for the item's own pairs; drop it, the [[ ]] line is the header.
      const header = `[${next.map(tomlKey).join('.')}]`;
      if (inner[0] === header) inner.shift();
      pushAll(out, inner);
    }
  }
}

export function toToml(value: unknown): string {
  if (!isObject(value)) throw new ToolError('TOML needs an object at the top level, not an array or a single value');
  const out: string[] = [];
  writeTable(value, [], out);
  return out.join('\n');
}
