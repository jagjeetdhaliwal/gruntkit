import { ToolError, type Engine } from '../../registry.ts';
import { setOwn } from '../data/json-tools.ts';

// HCL (HashiCorp Configuration Language, as in Terraform .tf and .tfvars
// files) to JSON, following Terraform's JSON syntax: blocks nest by type and
// labels, literals become JSON values, and any other expression (references,
// function calls, operators, for expressions) becomes a "${...}" string, which
// Terraform reads back as the same expression.

/**
 * Meta-arguments Terraform's JSON syntax reads as bare references ("aws.west", ["aws_s3_bucket.b"]),
 * not as "${...}" templates, by the block they appear in.
 */
const REFERENCES: Record<string, string[]> = {
  resource: ['provider', 'depends_on'],
  data: ['provider', 'depends_on'],
  module: ['providers', 'depends_on'],
  output: ['depends_on'],
  lifecycle: ['ignore_changes', 'replace_triggered_by'],
};

/** Drop the ${ } around references, in a list or an object of them too. */
const bareReferences = (value: unknown): unknown => {
  if (typeof value === 'string') return value.startsWith('${') && value.endsWith('}') ? value.slice(2, -1) : value;
  if (Array.isArray(value)) return value.map(bareReferences);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, bareReferences(v)]));
  return value;
};

interface Tok { type: 'ident' | 'number' | 'string' | 'heredoc' | 'punct' | 'newline'; text: string; start: number; end: number; value?: string }

function lexHcl(src: string): Tok[] {
  const toks: Tok[] = [];
  let pos = 0;
  const line = () => src.slice(0, pos).split('\n').length;
  const fail = (m: string): never => { throw new ToolError(`HCL line ${line()}: ${m}`); };
  /** Skip a ${ } or %{ } template part, which may hold strings of its own. */
  const templatePart = () => {
    pos += 2;
    let depth = 1;
    while (pos < src.length && depth) {
      const c = src[pos]!;
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '"') { quoted(); continue; }
      pos++;
    }
    if (depth) fail('a ${ in a string is never closed');
  };
  const quoted = (): string => {
    const start = pos++;
    let value = '';
    while (pos < src.length && src[pos] !== '"') {
      const c = src[pos]!;
      if (c === '\n') fail('a string is never closed on its line');
      if (c === '\\') {
        const e = src[pos + 1]!;
        const simple: Record<string, string> = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\' };
        if (e in simple) { value += simple[e]; pos += 2; continue; }
        const hex = e === 'u' ? /^[0-9a-fA-F]{4}/.exec(src.slice(pos + 2)) : e === 'U' ? /^[0-9a-fA-F]{8}/.exec(src.slice(pos + 2)) : null;
        if (!hex) fail(`"\\${e}" is not a valid escape`);
        value += String.fromCodePoint(parseInt(hex![0], 16));
        pos += 2 + hex![0].length;
        continue;
      }
      if ((c === '$' || c === '%') && src[pos + 1] === '{') {
        const from = pos;
        templatePart();
        value += src.slice(from, pos);
        continue;
      }
      value += c;
      pos++;
    }
    if (pos >= src.length) fail('a string is never closed');
    pos++;
    void start;
    return value;
  };
  while (pos < src.length) {
    const c = src[pos]!;
    const start = pos;
    if (c === '\n') { toks.push({ type: 'newline', text: '\n', start, end: ++pos }); continue; }
    if (c === ' ' || c === '\t' || c === '\r') { pos++; continue; }
    if (c === '#' || src.startsWith('//', pos)) { while (pos < src.length && src[pos] !== '\n') pos++; continue; }
    if (src.startsWith('/*', pos)) {
      const end = src.indexOf('*/', pos + 2);
      if (end < 0) fail('a /* comment is never closed');
      // A multi-line comment still ends the line it is on.
      if (src.slice(pos, end).includes('\n')) toks.push({ type: 'newline', text: '\n', start, end: end + 2 });
      pos = end + 2;
      continue;
    }
    if (c === '"') { const value = quoted(); toks.push({ type: 'string', text: src.slice(start, pos), start, end: pos, value }); continue; }
    const heredoc = /^<<(-?)([A-Za-z_][\w-]*)\r?\n/.exec(src.slice(pos));
    if (heredoc) {
      const body = pos + heredoc[0].length;
      const close = new RegExp(`^[ \\t]*${heredoc[2]}[ \\t]*$`, 'm');
      const m = close.exec(src.slice(body));
      if (!m) fail(`the heredoc <<${heredoc[2]} is never closed`);
      let lines = src.slice(body, body + m!.index).replace(/\n$/, '').split('\n');
      if (heredoc[1]) {
        const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)![0].length));
        lines = lines.map((l) => l.slice(Number.isFinite(indent) ? indent : 0));
      }
      pos = body + m!.index + m![0].length;
      toks.push({ type: 'heredoc', text: src.slice(start, pos), start, end: pos, value: `${lines.join('\n')}\n` });
      continue;
    }
    const num = /^\d+(\.\d+)?([eE][+-]?\d+)?/.exec(src.slice(pos));
    if (num) { pos += num[0].length; toks.push({ type: 'number', text: num[0], start, end: pos }); continue; }
    const id = /^[A-Za-z_][\w-]*/.exec(src.slice(pos));
    if (id) { pos += id[0].length; toks.push({ type: 'ident', text: id[0], start, end: pos }); continue; }
    const p = ['==', '!=', '<=', '>=', '&&', '||', '=>', '...', '::'].find((x) => src.startsWith(x, pos)) ?? c;
    if (!'{}[]()=:,.?!<>+-*/%&|'.includes(p[0]!)) fail(`unexpected character "${c}"`);
    pos += p.length;
    toks.push({ type: 'punct', text: p, start, end: pos });
  }
  return toks;
}

export function hclToJson(src: string): Record<string, unknown> {
  const toks = lexHcl(src.replace(/^﻿/, ''));
  let i = 0;
  const lineOf = (t: Tok | undefined) => (t ? src.slice(0, t.start).split('\n').length : src.split('\n').length);
  const fail = (m: string, t = toks[i]): never => { throw new ToolError(`HCL line ${lineOf(t)}: ${m}`); };
  const skipNewlines = () => { while (toks[i]?.type === 'newline') i++; };
  const OPEN: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

  /** The token span of one expression: up to a newline, comma or closing bracket at depth 0. */
  const exprEnd = (from: number): number => {
    let depth = 0;
    let j = from;
    for (; j < toks.length; j++) {
      const t = toks[j]!;
      if (t.type === 'punct' && t.text in OPEN) depth++;
      else if (t.type === 'punct' && [')', ']', '}'].includes(t.text)) { if (depth === 0) break; depth--; }
      else if (depth === 0 && (t.type === 'newline' || (t.type === 'punct' && t.text === ','))) break;
    }
    if (depth) fail('a bracket is never closed', toks[from]);
    return j;
  };
  const raw = (from: number, to: number) => `\${${src.slice(toks[from]!.start, toks[to - 1]!.end).replace(/\s*\n\s*/g, ' ')}}`;
  const matching = (from: number): number => {
    let depth = 0;
    for (let j = from; j < toks.length; j++) {
      const t = toks[j]!;
      if (t.type !== 'punct') continue;
      if (t.text in OPEN) depth++;
      else if ([')', ']', '}'].includes(t.text) && --depth === 0) return j;
    }
    return fail('a bracket is never closed', toks[from]);
  };
  const expression = (from: number, to: number): unknown => {
    if (to <= from) fail('expected a value', toks[from]);
    const first = toks[from]!;
    if (to - from === 1) {
      if (first.type === 'number') { const n = Number(first.text); if (!Number.isSafeInteger(n) && !first.text.includes('.') && !/e/i.test(first.text)) fail(`${first.text} is too large to convert exactly`, first); return n; }
      if (first.type === 'string' || first.type === 'heredoc') return first.value;
      if (first.type === 'ident' && ['true', 'false'].includes(first.text)) return first.text === 'true';
      if (first.type === 'ident' && first.text === 'null') return null;
    }
    if (to - from === 2 && first.text === '-' && toks[from + 1]!.type === 'number') return -Number(toks[from + 1]!.text);
    const isFor = toks[from + 1]?.type === 'ident' && toks[from + 1]!.text === 'for';
    if (first.type === 'punct' && first.text === '[' && matching(from) === to - 1 && !isFor) {
      const items: unknown[] = [];
      let j = from + 1;
      for (;;) {
        while (toks[j]?.type === 'newline') j++;
        if (j >= to - 1) break;
        const end = exprEnd(j);
        items.push(expression(j, end));
        j = end;
        while (toks[j]?.type === 'newline') j++;
        if (toks[j]?.text === ',') j++;
      }
      return items;
    }
    if (first.type === 'punct' && first.text === '{' && matching(from) === to - 1 && !isFor) {
      const obj: Record<string, unknown> = {};
      let j = from + 1;
      for (;;) {
        while (toks[j]?.type === 'newline' || toks[j]?.text === ',') j++;
        if (j >= to - 1) break;
        const k = toks[j]!;
        let key: string;
        if (k.type === 'ident' || k.type === 'number') { key = k.text; j++; }
        else if (k.type === 'string') { key = k.value!; j++; }
        else if (k.text === '(') { const close = matching(j); key = raw(j + 1, close); j = close + 1; }
        else return fail(`expected a key in the object, found "${k.text}"`, k);
        if (toks[j]?.text !== '=' && toks[j]?.text !== ':') fail(`expected = or : after the key "${key}"`, toks[j]);
        j++;
        const end = exprEnd(j);
        if (Object.hasOwn(obj, key)) fail(`the key "${key}" appears twice in an object`, k);
        setOwn(obj, key, expression(j, end));
        j = end;
      }
      return obj;
    }
    // A plain template string such as "web-${var.env}" stays a string, which Terraform reads as the same template.
    return raw(from, to);
  };

  const body = (close: boolean, blockType = ''): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    /** Bodies of label-less blocks that repeat, such as ingress { } twice. */
    const repeated = new Set<string>();
    for (;;) {
      skipNewlines();
      const t = toks[i];
      if (!t) { if (close) fail('a block is never closed with }'); return out; }
      if (t.type === 'punct' && t.text === '}') { if (!close) fail('unexpected }'); i++; return out; }
      if (t.type !== 'ident') fail(`expected an attribute or block name, found "${t.text}"`);
      i++;
      if (toks[i]?.text === '=') {
        i++;
        const end = exprEnd(i);
        if (end === i) fail(`"${t.text}" has no value`);
        if (Object.hasOwn(out, t.text)) fail(`the attribute "${t.text}" is set twice`, t);
        // Terraform's JSON syntax writes a variable's type constraint as bare text, such as "list(string)".
        const typeConstraint = blockType === 'variable' && t.text === 'type';
        const value = typeConstraint ? src.slice(toks[i]!.start, toks[end - 1]!.end).replace(/\s+/g, ' ') : expression(i, end);
        setOwn(out, t.text, REFERENCES[blockType]?.includes(t.text) ? bareReferences(value) : value);
        i = end;
        if (toks[i] && toks[i]!.type !== 'newline' && !(toks[i]!.text === '}' && close)) fail(`unexpected "${toks[i]!.text}" after the value of ${t.text}`);
        continue;
      }
      const labels: string[] = [];
      while (toks[i] && (toks[i]!.type === 'string' || toks[i]!.type === 'ident')) { labels.push(toks[i]!.type === 'string' ? toks[i]!.value! : toks[i]!.text); i++; }
      if (toks[i]?.text !== '{') fail(`expected = or { after "${t.text}"`);
      i++;
      const inner = body(true, t.text);
      // Nest by type, then by each label.
      let target = out;
      const path = [t.text, ...labels];
      for (let k = 0; k < path.length - 1; k++) {
        const key = path[k]!;
        if (!Object.hasOwn(target, key)) setOwn(target, key, {});
        const next = target[key];
        if (typeof next !== 'object' || next === null || Array.isArray(next)) fail(`"${path.slice(0, k + 1).join(' ')}" is used both as a block and as a value`, t);
        target = next as Record<string, unknown>;
      }
      const last = path.at(-1)!;
      if (!Object.hasOwn(target, last)) setOwn(target, last, inner);
      else if (labels.length) fail(`the block ${t.text} ${labels.map((l) => `"${l}"`).join(' ')} is defined twice`, t);
      else {
        const key = `${t.text}`;
        const before = target[last];
        if (repeated.has(key)) (before as unknown[]).push(inner);
        else { setOwn(target, last, [before, inner]); repeated.add(key); }
      }
    }
  };
  return body(false);
}

export const hclConvert: Engine = {
  id: 'hcl-convert',
  params: {
    input: { type: 'text', description: 'HCL, such as a Terraform .tf or .tfvars file.', required: true },
    indent: { type: 'number', description: 'Spaces per indent level (0 for one line).', default: 2 },
  },
  run({ input, indent }) {
    if (!input.trim()) throw new ToolError('"input" is empty');
    const value = hclToJson(input);
    return { text: JSON.stringify(value, null, Math.min(10, Math.max(0, Math.trunc(indent)))), data: value };
  },
};
