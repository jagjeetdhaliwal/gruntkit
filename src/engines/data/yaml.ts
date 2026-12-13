import { ToolError, type Engine } from '../../registry.ts';
import { isObject, parseJson, setOwn } from './json-tools.ts';
import { assertJsonDepth, depthGuard } from '../json-deep.ts';

// A YAML subset, read with the YAML 1.2 core schema.
//
// Supported: block mappings and sequences, flow collections ([ ] and { },
// also across lines), plain, single-quoted and double-quoted scalars on one
// line, literal (|) and folded (>) block scalars with chomping, comments,
// one leading "---" and a closing "...".
//
// Rejected with an error rather than guessed at: anchors, aliases, tags,
// merge keys, complex keys, directives, several documents, plain or quoted
// scalars that continue on another line, explicit block indentation
// indicators, and integers with a leading zero (decimal in YAML 1.2, octal
// in YAML 1.1).
//
// With { anchors: true }, anchors (&name) on values, aliases (*name) and
// merge keys (<<: *name or <<: [*a, *b]) are read, as configuration files
// (Compose, Kubernetes, CI workflows) use them. Aliases share the anchored
// value, and a document whose aliases expand to more than MAX_EXPANDED
// values in all is refused (the "billion laughs" pattern).

class NeedMore extends Error {}

/** Most values a document may hold once its aliases are expanded. */
export const MAX_EXPANDED = 100_000;

export interface YamlOptions { anchors?: boolean }

/** How many values a parsed document holds with every alias expanded; stops counting past `limit`. */
function expandedSize(root: unknown, limit: number): number {
  const memo = new Map<object, number>();
  // Post-order with an explicit stack, so deep documents do not overflow the call stack.
  const stack: { node: object; children: unknown[]; i: number; sum: number }[] = [];
  const childrenOf = (node: object) => (Array.isArray(node) ? node : Object.values(node));
  const enter = (value: unknown): number | undefined => {
    if (value === null || typeof value !== 'object') return 1;
    const known = memo.get(value);
    if (known !== undefined) return known;
    stack.push({ node: value, children: childrenOf(value), i: 0, sum: 1 });
    return undefined;
  };
  const first = enter(root);
  if (first !== undefined) return first;
  let result = 0;
  while (stack.length) {
    const top = stack.at(-1)!;
    if (top.i === top.children.length) {
      stack.pop();
      const size = Math.min(top.sum, limit + 1);
      memo.set(top.node, size);
      if (stack.length) stack.at(-1)!.sum += size;
      else result = size;
      continue;
    }
    const size = enter(top.children[top.i++]);
    if (size !== undefined) top.sum = Math.min(top.sum + size, limit + 1);
  }
  return result;
}

const DOUBLE_ESCAPES: Record<string, string> = {
  '0': '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b', ' ': ' ',
  '"': '"', '/': '/', '\\': '\\', N: '\u0085', _: '\u00A0', L: '\u2028', P: '\u2029',
};
const HEX_ESCAPES: Record<string, number> = { x: 2, u: 4, U: 8 };

/** Index just past the closing quote of the quoted scalar starting at `start`, or -1. */
function quotedEnd(text: string, start: number): number {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i++) {
    if (quote === '"' && text[i] === '\\') i++;
    else if (text[i] === quote) {
      if (quote === "'" && text[i + 1] === "'") i++;
      else return i + 1;
    }
  }
  return -1;
}

const stripComment = (text: string) => text.replace(/(^|[ \t]+)#.*$/, '');

const isSeqLine = (content: string) => content === '-' || content.startsWith('- ') || content.startsWith('-\t');

export function parseYaml(input: string, options: YamlOptions = {}): unknown {
  const anchors = options.anchors === true;
  /** Anchored values by name; an anchor is defined once its value is complete, so it cannot contain itself. */
  const defined = new Map<string, unknown>();
  let aliasesUsed = false;
  const lines = input.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  if (lines.at(-1) === '') lines.pop();
  let pos = 0;
  /** Line index used in error messages. */
  let here = 0;
  /** Stands in for lines[pos] when the rest of a "- " line is read as a line of its own. */
  let override: { indent: number; content: string } | null = null;
  /** Nesting is limited, so a deep document is refused instead of overflowing the call stack. */
  const depth = depthGuard('The YAML');

  const fail = (message: string, at = here): never => {
    throw new ToolError(`YAML line ${at + 1}: ${message}`);
  };
  const unsupported = (what: string): never => fail(`${what} not supported by this tool; write the value out in full`);

  // Document markers.
  let started = false, content = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith('%') && !content) fail('directives (%YAML, %TAG) are not supported; remove this line', i);
    if (/^---([ \t]|$)/.test(line)) {
      if (started || content) fail('several documents in one input are not supported; convert one document at a time', i);
      if (!/^---[ \t]*(#.*)?$/.test(line)) fail('content on the "---" line is not supported; move it to the next line', i);
      started = true;
      lines[i] = '';
    } else if (/^\.\.\.([ \t]|$)/.test(line)) {
      const later = lines.findIndex((other, j) => j > i && !/^[ \t]*(#.*)?$/.test(other));
      if (later >= 0) fail('several documents in one input are not supported; convert one document at a time', later);
      lines.length = i;
    } else if (!/^[ \t]*(#.*)?$/.test(line)) content = true;
  }

  const peek = (): { indent: number; content: string } | null => {
    if (override) return override;
    while (pos < lines.length) {
      const match = /^( *)(.*)$/s.exec(lines[pos]!)!;
      const rest = match[2]!;
      if (rest.trim() === '' || rest.startsWith('#')) { pos++; continue; }
      here = pos;
      if (rest.startsWith('\t')) fail('a tab cannot be used for indentation; use spaces');
      return { indent: match[1]!.length, content: rest.trimEnd() };
    }
    return null;
  };
  const advance = () => { override = null; pos++; };

  const decodeDouble = (body: string): string => {
    let out = '';
    for (let i = 0; i < body.length; i++) {
      const ch = body[i]!;
      if (ch !== '\\') { out += ch; continue; }
      const next = body[++i] ?? '';
      const digits = HEX_ESCAPES[next];
      if (Object.hasOwn(DOUBLE_ESCAPES, next)) out += DOUBLE_ESCAPES[next];
      else if (digits !== undefined && Object.hasOwn(HEX_ESCAPES, next)) {
        const hex = body.slice(i + 1, i + 1 + digits);
        if (hex.length !== digits || !/^[0-9A-Fa-f]+$/.test(hex) || parseInt(hex, 16) > 0x10ffff) fail(`bad \\${next} escape in a double-quoted string`);
        out += String.fromCodePoint(parseInt(hex, 16));
        i += digits;
      } else fail(`unknown escape \\${next} in a double-quoted string; write a literal backslash as \\\\`);
    }
    return out;
  };
  const parseQuoted = (token: string): string =>
    token[0] === '"' ? decodeDouble(token.slice(1, -1)) : token.slice(1, -1).replaceAll("''", "'");

  /** A plain scalar's value under the YAML 1.2 core schema. */
  const resolvePlain = (text: string): unknown => {
    if (text === '' || text === '~' || /^(null|Null|NULL)$/.test(text)) return null;
    if (/^(true|True|TRUE)$/.test(text)) return true;
    if (/^(false|False|FALSE)$/.test(text)) return false;
    const safe = (n: number) => (Number.isSafeInteger(n) ? n : fail(`the integer ${text} is too large to keep exact as a JSON number; quote it to keep it as text`));
    const decimal = /^[-+]?[0-9]+$/.test(text);
    if (decimal || /^[-+]?(\.[0-9]+|[0-9]+(\.[0-9]*)?)([eE][-+]?[0-9]+)?$/.test(text)) {
      if (/^[-+]?0[0-9]/.test(text)) fail(`${text} starts with a zero, which YAML 1.1 reads as octal and YAML 1.2 as decimal; quote it for text or drop the zero for a number`);
      const n = Number(text);
      if (!Number.isFinite(n)) fail(`the number ${text} is out of range`);
      return decimal ? safe(n) : n;
    }
    if (/^0o[0-7]+$/.test(text)) return safe(parseInt(text.slice(2), 8));
    if (/^0x[0-9a-fA-F]+$/.test(text)) return safe(parseInt(text.slice(2), 16));
    if (/^[-+]?\.(inf|Inf|INF)$/.test(text) || /^\.(nan|NaN|NAN)$/.test(text)) fail(`${text} has no JSON equivalent`);
    return text;
  };

  const checkStart = (text: string): void => {
    const first = text[0]!;
    if ((first === '&' || first === '*') && anchors) unsupported('anchors and aliases on keys are');
    if (first === '&' || first === '*') unsupported('anchors and aliases (& and *) are');
    if (first === '!') unsupported('tags (!) are');
    if (',]}@`%|>'.includes(first)) fail(`a plain value cannot start with "${first}"; quote it`);
    if (text === '-' || /^[-?][ \t]/.test(text)) fail(`"${first} " cannot start a value here; put the nested block on the following lines`);
  };

  const plainKey = (raw: string): string => {
    if (raw === '') fail('a key is empty; write it as ""');
    if (raw === '<<' && !anchors) unsupported('merge keys (<<) are');
    if ('[{"\'#'.includes(raw[0]!)) fail(`a plain key cannot start with "${raw[0]}"; quote it`);
    checkStart(raw);
    const value = resolvePlain(raw);
    if (typeof value === 'string') return value;
    if (typeof value === 'number' ? String(value) === raw : raw === 'true' || raw === 'false' || raw === 'null') return raw;
    return fail(`the key ${raw} is not a string and JSON keys must be; quote it`);
  };

  /** An anchor at the start of `text` ("&name rest"), or null. */
  const anchorAt = (text: string): { name: string; rest: string } | null => {
    if (!anchors || text[0] !== '&') return null;
    const m = /^&([^\s,[\]{}]+)(?:[ \t]+(.*))?$/s.exec(text);
    if (!m) return fail(`"${text.slice(0, 40)}" is not an anchor; write &name followed by the value`);
    return { name: m[1]!, rest: (m[2] ?? '').trim() };
  };
  const lookup = (name: string): unknown => {
    if (!defined.has(name)) fail(`the alias *${name} refers to no anchor &${name} defined before it`);
    aliasesUsed = true;
    return defined.get(name);
  };
  /** The value of an alias that makes up the whole of `text` ("*name", maybe with a comment), or undefined if `text` is not one. */
  const aliasValue = (text: string): { value: unknown } | undefined => {
    if (!anchors || text[0] !== '*') return undefined;
    const m = /^\*([^\s,[\]{}]+)([ \t]+#.*|[ \t]*)$/.exec(text);
    if (!m) return fail(`"${text.slice(0, 40)}": an alias (*name) must be the whole value`);
    return { value: lookup(m[1]!) };
  };
  const define = <T>(name: string, value: T): T => { defined.set(name, value); return value; };
  /** Fold the mappings of a merge key (<<) into `out`; keys written in the mapping itself, and earlier merges, win. */
  const merge = (out: Record<string, unknown>, own: Set<string>, value: unknown) => {
    const sources = Array.isArray(value) ? value : [value];
    for (const source of sources) {
      if (!isObject(source)) fail('a merge key (<<) takes a mapping or a list of mappings, such as <<: *defaults');
      for (const [key, v] of Object.entries(source as Record<string, unknown>)) if (!own.has(key) && !Object.hasOwn(out, key)) setOwn(out, key, v);
    }
  };

  const splitKey = (text: string): { key: string; rest: string } | null => {
    const first = text[0]!;
    if (first === '"' || first === "'") {
      const end = quotedEnd(text, 0);
      const colon = end < 0 ? null : /^[ \t]*:([ \t]+|$)/.exec(text.slice(end));
      return colon ? { key: parseQuoted(text.slice(0, end)), rest: text.slice(end + colon[0].length) } : null;
    }
    if (first === '[' || first === '{') return null;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '#' && i > 0 && ' \t'.includes(text[i - 1]!)) return null;
      if (ch === ':' && (i + 1 === text.length || ' \t'.includes(text[i + 1]!))) {
        return { key: plainKey(text.slice(0, i).trimEnd()), rest: text.slice(i + 1).trimStart() };
      }
    }
    return null;
  };

  const blockScalar = (header: string, parentIndent: number): string => {
    const match = /^([|>])([+-]?)([ \t]+#.*)?[ \t]*$/.exec(header);
    if (!match) {
      if (/^[|>][+-]?[0-9]/.test(header)) unsupported('explicit indentation indicators on block scalars are');
      fail(`"${header}" is not a block scalar header; expected |, |-, |+, >, >- or >+`);
    }
    const folded = match![1] === '>', chomp = match![2];
    const body: string[] = [];
    let indent = -1, deepestBlank = 0;
    while (pos < lines.length) {
      const line = lines[pos]!;
      const lead = /^ */.exec(line)![0].length;
      if (lead === line.length) {
        if (indent < 0) deepestBlank = Math.max(deepestBlank, lead);
        body.push(indent < 0 ? '' : line.slice(indent));
      } else {
        if (indent < 0) {
          if (lead <= parentIndent) break;
          if (lead < deepestBlank) fail('a blank line before the text of a block scalar is indented deeper than the text', pos);
          indent = lead;
        } else if (lead < indent) break;
        body.push(line.slice(indent));
      }
      pos++;
    }
    let end = body.length;
    while (end > 0 && body[end - 1] === '') end--;
    const trailing = body.length - end;
    const kept = body.slice(0, end);
    if (kept.length === 0) return chomp === '+' ? '\n'.repeat(trailing) : '';
    let text = '';
    if (!folded) text = kept.join('\n');
    else {
      // Folding: a single break between two unindented lines becomes a space,
      // blank lines become line breaks, and breaks next to a more-indented line are kept.
      let previous: string | undefined, blanks = 0;
      for (const line of kept) {
        if (line === '') { blanks++; continue; }
        if (previous === undefined) text += '\n'.repeat(blanks) + line;
        else if (/^[ \t]/.test(previous) || /^[ \t]/.test(line)) text += '\n'.repeat(blanks + 1) + line;
        else text += (blanks === 0 ? ' ' : '\n'.repeat(blanks)) + line;
        previous = line;
        blanks = 0;
      }
    }
    return chomp === '-' ? text : chomp === '+' ? text + '\n'.repeat(trailing + 1) : `${text}\n`;
  };

  const flowDocument = (text: string): unknown => {
    let i = 0;
    const skip = () => {
      while (i < text.length) {
        const ch = text[i]!;
        if (ch === ' ' || ch === '\t' || ch === '\n') i++;
        else if (ch === '#' && (i === 0 || ' \t\n'.includes(text[i - 1]!))) { while (i < text.length && text[i] !== '\n') i++; }
        else break;
      }
      if (i >= text.length) throw new NeedMore();
    };
    const quoted = (): string => {
      const end = quotedEnd(text, i);
      if (end < 0 || text.slice(i, end).includes('\n')) fail('a quoted string is not closed on its own line (multi-line quoted strings are not supported)');
      const value = parseQuoted(text.slice(i, end));
      i = end;
      return value;
    };
    const plain = (): string => {
      const start = i;
      for (; i < text.length; i++) {
        const ch = text[i]!;
        if (',[]{}\n'.includes(ch)) break;
        if (ch === ':' && (i + 1 >= text.length || ' \t\n,[]{}'.includes(text[i + 1]!))) break;
        if (ch === '#' && i > start && ' \t'.includes(text[i - 1]!)) break;
      }
      const raw = text.slice(start, i).trimEnd();
      if (raw === '') fail(`expected a value but found "${text[i] ?? 'end of line'}"`);
      checkStart(raw);
      return raw;
    };
    const node = (): unknown => {
      depth.enter();
      try { return nodeAt(); } finally { depth.leave(); }
    };
    const nodeAt = (): unknown => {
      skip();
      const ch = text[i]!;
      if (anchors && (ch === '&' || ch === '*')) {
        const m = /^[&*]([^\s,[\]{}]+)/.exec(text.slice(i));
        if (!m) fail(`"${ch}" must be followed by a name`);
        i += m![0].length;
        if (ch === '*') return lookup(m![1]!);
        return define(m![1]!, node());
      }
      if (ch === '[') {
        i++;
        const out: unknown[] = [];
        for (;;) {
          skip();
          if (text[i] === ']') { i++; return out; }
          out.push(node());
          skip();
          if (text[i] === ':') fail('"key: value" pairs directly inside [ ] are not supported; wrap the pair in { }');
          if (text[i] === ',') i++;
          else if (text[i] !== ']') fail(`expected "," or "]" but found "${text[i]}" (a plain value cannot continue on another line)`);
        }
      }
      if (ch === '{') {
        i++;
        const out: Record<string, unknown> = {};
        for (;;) {
          skip();
          if (text[i] === '}') { i++; return out; }
          if (text[i] === '[' || text[i] === '{' || text[i] === '?') unsupported('collections as keys and complex keys are');
          const isQuoted = text[i] === '"' || text[i] === "'";
          const key = isQuoted ? quoted() : plainKey(plain());
          if (key === '<<' && !isQuoted) unsupported('merge keys (<<) inside { } are');
          if (Object.hasOwn(out, key)) fail(`duplicate key "${key}"`);
          skip();
          let value: unknown = null;
          if (text[i] === ':') {
            i++;
            skip();
            if (text[i] !== ',' && text[i] !== '}') value = node();
            skip();
          }
          setOwn(out, key, value);
          if (text[i] === ',') i++;
          else if (text[i] !== '}') fail(`expected "," or "}" but found "${text[i]}" (a plain value cannot continue on another line)`);
        }
      }
      if (ch === '"' || ch === "'") return quoted();
      return resolvePlain(plain());
    };
    const value = node();
    const rest = text.slice(i);
    if (!/^([ \t]+#.*|[ \t]*)$/.test(rest)) fail(`unexpected text after the closing bracket: "${rest.trim()}"`);
    return value;
  };

  const flow = (first: string): unknown => {
    let text = first;
    for (;;) {
      try {
        return flowDocument(text);
      } catch (error) {
        if (!(error instanceof NeedMore)) throw error;
        if (pos >= lines.length) fail('a flow collection ([ ] or { }) is never closed');
        here = pos;
        text += `\n${lines[pos++]!}`;
      }
    }
  };

  /** Read a value that starts on the current line; the line itself is already consumed. */
  const parseInline = (text: string, parentIndent: number): unknown => {
    const alias = aliasValue(text);
    if (alias) return alias.value;
    const anchor = anchorAt(text);
    if (anchor) {
      if (anchor.rest === '' || anchor.rest.startsWith('#')) fail(`the anchor &${anchor.name} has no value on its line`);
      return define(anchor.name, parseInline(anchor.rest, parentIndent));
    }
    const first = text[0]!;
    if (first === '|' || first === '>') return blockScalar(text, parentIndent);
    if (first === '[' || first === '{') return flow(text);
    if (first === '"' || first === "'") {
      const end = quotedEnd(text, 0);
      if (end < 0) fail('a quoted string is not closed on its own line (multi-line quoted strings are not supported)');
      const rest = text.slice(end);
      if (!/^([ \t]+#.*|[ \t]*)$/.test(rest)) fail(`unexpected text after a quoted string: "${rest.trim()}"`);
      return parseQuoted(text.slice(0, end));
    }
    checkStart(text);
    const plain = stripComment(text).trimEnd();
    if (/:([ \t]|$)/.test(plain)) fail('a "key: value" pair cannot start in the middle of this line; move it to its own line or quote the text');
    return resolvePlain(plain);
  };

  const parseNode = (parentIndent: number): unknown => {
    depth.enter();
    try { return parseNodeAt(parentIndent); } finally { depth.leave(); }
  };
  const parseNodeAt = (parentIndent: number): unknown => {
    const line = peek()!;
    if (isSeqLine(line.content)) return parseSeq(line.indent);
    if (line.content === '?' || line.content.startsWith('? ')) unsupported('complex keys (? ...) are');
    if (splitKey(line.content)) return parseMap(line.indent);
    advance();
    return parseInline(line.content, parentIndent);
  };

  const parseSeq = (indent: number): unknown[] => {
    const out: unknown[] = [];
    for (;;) {
      const line = peek();
      if (!line || line.indent < indent || (line.indent === indent && !isSeqLine(line.content))) return out;
      if (line.indent > indent) fail('unexpected indentation (a value that continues on another line is not supported unless it is a | or > block)');
      const rest = line.content.slice(1);
      const trimmed = rest.trimStart();
      const anchor = anchorAt(trimmed);
      if (anchor && (anchor.rest === '' || anchor.rest.startsWith('#'))) {
        // "- &name" with the value on the lines below.
        advance();
        const next = peek();
        out.push(define(anchor.name, next && next.indent > indent ? parseNode(indent) : null));
      } else if (anchor && splitKey(anchor.rest)) {
        unsupported('anchors on keys are');
      } else if (trimmed === '' || trimmed.startsWith('#')) {
        advance();
        const next = peek();
        out.push(next && next.indent > indent ? parseNode(indent) : null);
      } else {
        override = { indent: indent + 1 + (rest.length - trimmed.length), content: trimmed };
        out.push(parseNode(indent));
      }
    }
  };

  const parseMap = (indent: number): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    const own = new Set<string>();
    const merges: unknown[] = [];
    for (;;) {
      const line = peek();
      if (!line || line.indent < indent || (line.indent === indent && isSeqLine(line.content))) break;
      if (line.indent > indent) fail('unexpected indentation (a value that continues on another line is not supported unless it is a | or > block)');
      if (line.content === '?' || line.content.startsWith('? ')) unsupported('complex keys (? ...) are');
      const entry = splitKey(line.content);
      if (!entry) return fail('expected a "key: value" line here');
      const isMerge = anchors && entry.key === '<<' && line.content.startsWith('<<');
      if (!isMerge && own.has(entry.key)) fail(`duplicate key "${entry.key}"`);
      advance();
      let value: unknown = null;
      const anchor = anchorAt(entry.rest);
      const rest = anchor && (anchor.rest === '' || anchor.rest.startsWith('#')) ? anchor.rest : entry.rest;
      if (rest === '' || rest.startsWith('#')) {
        const next = peek();
        if (next && next.indent > indent) value = parseNode(indent);
        else if (next && next.indent === indent && isSeqLine(next.content)) value = parseSeq(indent);
        if (anchor) define(anchor.name, value);
      } else value = parseInline(entry.rest, indent);
      if (isMerge) { merges.push(value); continue; }
      own.add(entry.key);
      setOwn(out, entry.key, value);
    }
    for (const value of merges) merge(out, own, value);
    return out;
  };

  if (!peek()) return null;
  const value = parseNode(-1);
  if (peek()) fail('unexpected content after the end of the top-level value; check the indentation');
  if (aliasesUsed && expandedSize(value, MAX_EXPANDED) > MAX_EXPANDED) {
    throw new ToolError(`The YAML's aliases expand to more than ${MAX_EXPANDED.toLocaleString('en-US')} values; an alias repeats its anchor's whole value, so aliases of aliases grow exponentially`);
  }
  return value;
}

// ------------------------------------------------------------------ emit

const SAFE_PLAIN = /^[A-Za-z_][A-Za-z0-9_.\/-]*( [A-Za-z0-9_.\/-]+)*$/;
// Words some YAML version reads as a boolean or null.
const RESERVED = /^(true|false|null|yes|no|on|off|y|n)$/i;

function scalar(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'number') {
    const text = String(value);
    // YAML 1.1 parsers only see a float when it has a dot.
    return text.includes('e') && !text.includes('.') ? text.replace('e', '.0e') : text;
  }
  if (typeof value !== 'string') return String(value);
  if (SAFE_PLAIN.test(value) && !RESERVED.test(value)) return value;
  return JSON.stringify(value).replace(/[\u007f-\u009f\u2028\u2029\uFEFF\uFFFE\uFFFF]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

const isNested = (value: unknown): value is unknown[] | Record<string, unknown> =>
  Array.isArray(value) ? value.length > 0 : isObject(value) && Object.keys(value).length > 0;

const inline = (value: unknown) => (Array.isArray(value) ? '[]' : isObject(value) ? '{}' : scalar(value));

function emit(value: unknown[] | Record<string, unknown>, indent: number, lines: string[]): void {
  const pad = ' '.repeat(indent);
  if (Array.isArray(value)) {
    for (const item of value) {
      if (!isNested(item)) { lines.push(`${pad}- ${inline(item)}`); continue; }
      const start = lines.length;
      emit(item, indent + 2, lines);
      lines[start] = `${pad}- ${lines[start]!.slice(indent + 2)}`;
    }
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (isNested(child)) {
      lines.push(`${pad}${scalar(key)}:`);
      emit(child, indent + 2, lines);
    } else lines.push(`${pad}${scalar(key)}: ${inline(child)}`);
  }
}

export function toYaml(value: unknown): string {
  if (!isNested(value)) return inline(value);
  const lines: string[] = [];
  emit(value, 0, lines);
  return lines.join('\n');
}

export const yaml: Engine = {
  id: 'yaml',
  params: {
    input: { type: 'text', description: 'The YAML document (or the JSON document, for json-to-yaml).', required: true },
    mode: { type: 'enum', values: ['to-json', 'from-json', 'format'], description: 'What to do.', required: true },
  },
  run({ input, mode }) {
    if (mode === 'from-json') {
      const value = parseJson(input);
      assertJsonDepth(value);
      return { text: toYaml(value) };
    }
    const value = parseYaml(input);
    return mode === 'to-json' ? { text: JSON.stringify(value, null, 2), data: value } : { text: toYaml(value) };
  },
};
