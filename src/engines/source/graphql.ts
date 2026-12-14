import { ToolError, type Engine } from '../../registry.ts';
import { pushAll } from '../extremes.ts';

// GraphQL: a lexer (per the October 2021 spec), a formatter for queries and
// schemas that changes only whitespace and commas (commas are insignificant
// in GraphQL), and TypeScript types from a schema (SDL).

type Kind = 'name' | 'punct' | 'string' | 'block' | 'number' | 'comment';
interface Tok { kind: Kind; text: string; line: number; blankBefore: boolean }

const NAME = /[_A-Za-z][_0-9A-Za-z]*/y;
const NUMBER = /-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?(?![_A-Za-z.])/y;

export function lexGraphql(source: string): Tok[] {
  const toks: Tok[] = [];
  let pos = 0, line = 1, newlines = 0;
  const fail = (message: string): never => { throw new ToolError(`GraphQL line ${line}: ${message}`); };
  while (pos < source.length) {
    const c = source[pos]!;
    if (c === '\n') { line++; newlines++; pos++; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === ',' || c === '﻿') { pos++; continue; }
    const push = (kind: Kind, text: string) => { toks.push({ kind, text, line, blankBefore: newlines > 1 }); newlines = 0; pos += text.length; line += (text.match(/\n/g) ?? []).length; };
    if (c === '#') { const end = source.indexOf('\n', pos); push('comment', source.slice(pos, end < 0 ? source.length : end).trimEnd()); if (end >= 0) pos = end; else pos = source.length; continue; }
    if (source.startsWith('"""', pos)) {
      let end = pos + 3;
      for (; end < source.length; end++) {
        if (source.startsWith('\\"""', end)) { end += 3; continue; }
        if (source.startsWith('"""', end)) break;
      }
      if (end >= source.length) fail('a """ block string is never closed');
      push('block', source.slice(pos, end + 3));
      continue;
    }
    if (c === '"') {
      let end = pos + 1;
      for (; end < source.length && source[end] !== '"'; end++) {
        if (source[end] === '\\') end++;
        else if (source[end] === '\n') fail('a string is never closed on its line');
      }
      if (end >= source.length) fail('a string is never closed');
      push('string', source.slice(pos, end + 1));
      continue;
    }
    if (source.startsWith('...', pos)) { push('punct', '...'); continue; }
    if ('!$&()[]{}:=@|'.includes(c)) { push('punct', c); continue; }
    // Sticky patterns match at pos without copying the rest of the source for every token.
    NAME.lastIndex = pos;
    const name = NAME.exec(source);
    if (name) { push('name', name[0]); continue; }
    NUMBER.lastIndex = pos;
    const num = NUMBER.exec(source);
    if (num) { push('number', num[0]); continue; }
    fail(`unexpected character "${c}"`);
  }
  return toks;
}

const DEFINITIONS = new Set(['query', 'mutation', 'subscription', 'fragment', 'type', 'interface', 'input', 'enum', 'union', 'scalar', 'schema', 'directive', 'extend']);
const isValueEnd = (t: Tok | undefined) => !!t && (t.kind === 'name' || t.kind === 'string' || t.kind === 'block' || t.kind === 'number' || (t.kind === 'punct' && [')', ']', '}', '!'].includes(t.text)));
const startsItem = (t: Tok) => t.kind === 'name' || t.kind === 'string' || t.kind === 'block' || t.kind === 'number' || (t.kind === 'punct' && ['$', '[', '{', '...'].includes(t.text));

/** Text without its trailing spaces. A / +$/ regex takes time quadratic in a long run of spaces (a deep indent). */
function trimSpaces(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 32) end--;
  return end === text.length ? text : text.slice(0, end);
}

export function formatGraphql(source: string, indent: string): string {
  const toks = lexGraphql(source);
  // The output is built as a list of pieces; joining once at the end keeps the work linear in the
  // size of the document (rewriting one growing string for each token made it quadratic).
  const out: string[] = [];
  const trimEnd = () => {
    while (out.length) {
      const last = out[out.length - 1]!;
      const trimmed = trimSpaces(last);
      if (trimmed === last) return;
      if (trimmed) { out[out.length - 1] = trimmed; return; }
      out.pop();
    }
  };
  const stack: string[] = [];
  let blocks = 0; // '{b' entries on the stack
  let values = 0; // '(' and '[' entries on the stack
  const line = (depth: number, blank = false) => { trimEnd(); out.push(blank ? '\n\n' : '\n', indent.repeat(depth)); };
  // Braces that hold a selection set, fields or enum values are broken over lines; those inside ( ) or [ ] are object values.
  const inValue = () => values > 0;
  const pop = () => {
    const open = stack.pop();
    if (open === '{b') blocks--;
    else if (open === '(' || open === '[') values--;
    return open;
  };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    const prev = toks[i - 1];
    const before = toks[i - 2];
    const depth = blocks;
    const top = stack.at(-1);
    if (t.kind === 'punct' && (t.text === '}' || t.text === ')' || t.text === ']')) {
      const open = pop();
      if (open === '{b') { line(depth - 1); out.push('}'); continue; }
      trimEnd();
      out.push(t.text === '}' ? ' }' : t.text);
      continue;
    }
    if (!prev) {
      // The first token needs nothing before it.
    } else if (prev.kind === 'comment') line(depth, t.blankBefore);
    else if (stack.length === 0 && (t.kind === 'comment' || (t.kind === 'name' && DEFINITIONS.has(t.text) && !(prev.kind === 'name' && prev.text === 'extend')) || (t.kind === 'punct' && t.text === '{' && prev.text === '}') || ((t.kind === 'string' || t.kind === 'block') && isValueEnd(prev)))
      && !(prev.kind === 'string' || prev.kind === 'block')) line(0, true);
    else if (stack.length === 0 && (prev.kind === 'string' || prev.kind === 'block')) line(0);
    else if (top === '{b' && (t.kind === 'comment' || (startsItem(t) && t.text !== '{' && t.text !== '[' && (prev.text === '{' || isValueEnd(prev))) && !(prev.kind === 'name' && ['on', 'implements'].includes(prev.text)) && !(prev.kind === 'punct' && [':', '=', '@', '$', '|', '&', '...'].includes(prev.text)) && !(before?.kind === 'punct' && before.text === '@' && prev.kind === 'name' && t.kind !== 'name')))
      line(depth, t.blankBefore && prev.text !== '{');
    else if (top !== '{b' && top !== undefined && startsItem(t) && isValueEnd(prev) && prev.text !== '{' && !(t.text === '{' && prev.kind === 'name')) { trimEnd(); out.push(', '); }
    else if (needsSpace(prev, t)) out.push(' ');
    if (t.kind === 'punct' && t.text === '{') {
      const objectValue = inValue();
      stack.push(objectValue ? '{' : '{b');
      if (!objectValue) blocks++;
      out.push(objectValue ? '{ ' : '{');
      continue;
    }
    if (t.kind === 'punct' && (t.text === '(' || t.text === '[')) { stack.push(t.text); values++; out.push(t.text); continue; }
    out.push(t.text);
  }
  if (stack.length) throw new ToolError(`"${stack.at(-1)!.replace('b', '')}" is never closed`);
  const result = out.join('').replace(/^\s+/, '').split('\n').map(trimSpaces).join('\n') + '\n';
  const strip = (list: Tok[]) => list.map((x) => `${x.kind}\u0000${x.text}`);
  const a = strip(toks), b = strip(lexGraphql(result));
  if (a.length !== b.length || a.some((x, k) => x !== b[k])) throw new ToolError('Formatting would change the document, so it was stopped');
  return result.replace(/\n$/, '');
}

function needsSpace(prev: Tok, t: Tok): boolean {
  if (prev.kind === 'punct' && ['(', '[', '@', '$', '{'].includes(prev.text)) return false;
  if (prev.kind === 'punct' && prev.text === '...' && t.kind === 'name' && t.text !== 'on') return false;
  if (t.kind === 'punct' && [')', ']', ':', '!'].includes(t.text)) return false;
  if (t.kind === 'punct' && t.text === '(' && prev.kind === 'name') return false;
  if (t.kind === 'punct' && t.text === '[' && prev.kind === 'punct' && ['(', '['].includes(prev.text)) return false;
  return true;
}

// ------------------------------------------------------------------ SDL to TypeScript

interface TypeRef { name: string; list?: TypeRef; nonNull: boolean }
interface Field { name: string; type: TypeRef; description?: string; args: Field[]; deprecated?: string }
interface Def { kind: string; name: string; description?: string; fields: Field[]; values: { name: string; description?: string }[]; members: string[]; interfaces: string[] }

function blockValue(raw: string): string {
  if (raw.startsWith('"""')) {
    const lines = raw.slice(3, -3).replace(/\\"""/g, '"""').split(/\r\n|\n|\r/);
    const common = Math.min(...lines.slice(1).filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)![0].length));
    const body = lines.map((l, i) => (i > 0 && Number.isFinite(common) ? l.slice(common) : l));
    while (body.length && !body[0]!.trim()) body.shift();
    while (body.length && !body.at(-1)!.trim()) body.pop();
    return body.join('\n');
  }
  return JSON.parse(raw) as string;
}

export function parseSdl(source: string): Def[] {
  const toks = lexGraphql(source).filter((t) => t.kind !== 'comment');
  let i = 0;
  const peek = () => toks[i];
  const next = () => toks[i++] ?? fail('unexpected end of the schema');
  const fail = (message: string): never => { throw new ToolError(`GraphQL line ${toks[Math.min(i, toks.length - 1)]?.line ?? 1}: ${message}`); };
  const expect = (text: string) => { const t = next(); if (t.text !== text) fail(`expected "${text}" but found "${t.text}"`); };
  const description = () => (peek() && (peek()!.kind === 'string' || peek()!.kind === 'block') ? blockValue(next().text) : undefined);
  const typeRef = (): TypeRef => {
    let ref: TypeRef;
    if (peek()?.text === '[') { next(); const inner = typeRef(); expect(']'); ref = { name: '', list: inner, nonNull: false }; }
    else { const t = next(); if (t.kind !== 'name') fail(`expected a type name, found "${t.text}"`); ref = { name: t.text, nonNull: false }; }
    if (peek()?.text === '!') { next(); ref.nonNull = true; }
    return ref;
  };
  /** Skip a value (default values, directive arguments). */
  const value = (): void => {
    const t = next();
    if (t.text === '[' || t.text === '{') {
      const close = t.text === '[' ? ']' : '}';
      while (peek() && peek()!.text !== close) { if (t.text === '{') { next(); expect(':'); } value(); }
      expect(close);
    } else if (t.text === '$') next();
  };
  const directives = (): string | undefined => {
    let deprecated: string | undefined;
    while (peek()?.text === '@') {
      next();
      const name = next().text;
      if (name === 'deprecated') deprecated = 'deprecated';
      if (peek()?.text === '(') {
        next();
        while (peek() && peek()!.text !== ')') {
          const arg = next().text;
          expect(':');
          const start = i;
          value();
          if (name === 'deprecated' && arg === 'reason' && toks[start]!.kind === 'string') deprecated = blockValue(toks[start]!.text);
        }
        expect(')');
      }
    }
    return deprecated;
  };
  const field = (): Field => {
    const desc = description();
    const name = next();
    if (name.kind !== 'name') fail(`expected a field name, found "${name.text}"`);
    const args: Field[] = [];
    if (peek()?.text === '(') {
      next();
      while (peek() && peek()!.text !== ')') args.push(inputValue());
      expect(')');
    }
    expect(':');
    const type = typeRef();
    const deprecated = directives();
    return { name: name.text, type, description: desc, args, deprecated };
  };
  const inputValue = (): Field => {
    const desc = description();
    const name = next().text;
    expect(':');
    const type = typeRef();
    if (peek()?.text === '=') { next(); value(); }
    const deprecated = directives();
    return { name, type, description: desc, args: [], deprecated };
  };
  const defs: Def[] = [];
  const extensions: Def[] = [];
  while (i < toks.length) {
    const desc = description();
    let kw = next().text;
    const extend = kw === 'extend';
    if (extend) kw = next().text;
    if (kw === 'query' || kw === 'mutation' || kw === 'subscription' || kw === 'fragment' || kw === '{') fail('this looks like an operation (query or fragment); give the schema (type definitions) instead');
    if (kw === 'schema') { directives(); expect('{'); while (peek()?.text !== '}') { next(); expect(':'); next(); } expect('}'); continue; }
    if (kw === 'directive') {
      expect('@'); next();
      if (peek()?.text === '(') { next(); while (peek()?.text !== ')') inputValue(); expect(')'); }
      if (peek()?.text === 'repeatable') next();
      expect('on');
      if (peek()?.text === '|') next();
      next();
      while (peek()?.text === '|') { next(); next(); }
      continue;
    }
    if (!['type', 'interface', 'input', 'enum', 'union', 'scalar'].includes(kw)) fail(`"${kw}" does not start a type definition`);
    const name = next().text;
    const def: Def = { kind: kw, name, description: desc, fields: [], values: [], members: [], interfaces: [] };
    if (peek()?.text === 'implements') {
      next();
      if (peek()?.text === '&') next();
      def.interfaces.push(next().text);
      while (peek()?.text === '&') { next(); def.interfaces.push(next().text); }
    }
    directives();
    if (kw === 'union' && peek()?.text === '=') {
      next();
      if (peek()?.text === '|') next();
      def.members.push(next().text);
      while (peek()?.text === '|') { next(); def.members.push(next().text); }
    } else if (peek()?.text === '{' && kw !== 'scalar' && kw !== 'union') {
      next();
      while (peek() && peek()!.text !== '}') {
        if (kw === 'enum') { const d = description(); def.values.push({ name: next().text, description: d }); directives(); }
        else def.fields.push(kw === 'input' ? inputValue() : field());
      }
      expect('}');
    }
    if (extend) { extensions.push(def); continue; }
    if (defs.some((d) => d.name === name)) fail(`the type ${name} is defined twice`);
    defs.push(def);
  }
  // Extensions are merged once every definition is read: schemas put together from several
  // files often have "extend type Query" before "type Query". One with no definition stands in for it.
  for (const ext of extensions) {
    const base = defs.find((d) => d.name === ext.name);
    if (base) { pushAll(base.fields, ext.fields); pushAll(base.values, ext.values); pushAll(base.members, ext.members); pushAll(base.interfaces, ext.interfaces); }
    else defs.push(ext);
  }
  return defs;
}

const BUILT_IN: Record<string, string> = { ID: 'string', String: 'string', Int: 'number', Float: 'number', Boolean: 'boolean' };
/** Words TypeScript does not accept as the name of an interface, type alias or enum (TS2427, TS2457, TS1003). */
const TS_RESERVED = new Set(('break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with '
  + 'implements interface let package private protected public static yield any unknown number bigint boolean string symbol object never undefined').split(' '));

export function sdlToTs(source: string, { enums, optionalNullable }: { enums: 'union' | 'enum'; optionalNullable: boolean }): string {
  const defs = parseSdl(source);
  if (!defs.length) throw new ToolError('The schema defines no types');
  const known = new Set(defs.map((d) => d.name));
  // A GraphQL name that TypeScript reserves (type delete, type string) gets a Type suffix; __typename keeps the GraphQL name.
  const tsName = new Map<string, string>();
  for (const d of defs) {
    let name = d.name;
    if (TS_RESERVED.has(name)) for (let n = 1; known.has(name) || [...tsName.values()].includes(name) || name === d.name; n++) name = `${d.name}Type${n > 1 ? n : ''}`;
    tsName.set(d.name, name);
  }
  const nameOf = (graphql: string) => tsName.get(graphql) ?? graphql;
  const ts = (ref: TypeRef): string => {
    let inner: string;
    if (ref.list) inner = `Array<${ts(ref.list)}>`;
    else {
      if (!Object.hasOwn(BUILT_IN, ref.name) && !known.has(ref.name)) throw new ToolError(`The type ${ref.name} is used but never defined`);
      inner = Object.hasOwn(BUILT_IN, ref.name) ? BUILT_IN[ref.name]! : nameOf(ref.name);
    }
    return ref.nonNull ? inner : `${inner} | null`;
  };
  const docs = (text: string | undefined, deprecated: string | undefined, pad: string) => {
    const lines = [...(text ? text.split('\n') : []), ...(deprecated ? [`@deprecated${deprecated === 'deprecated' ? '' : ` ${deprecated}`}`] : [])].map((l) => l.replace(/\*\//g, '*\\/'));
    if (!lines.length) return '';
    return lines.length === 1 ? `${pad}/** ${lines[0]} */\n` : `${pad}/**\n${lines.map((l) => `${pad} * ${l}`).join('\n')}\n${pad} */\n`;
  };
  const out: string[] = [];
  const fieldLine = (f: Field, input: boolean) => `${docs(f.description, f.deprecated, '  ')}  ${f.name}${(input || optionalNullable) && !f.type.nonNull ? '?' : ''}: ${ts(f.type)};`;
  for (const d of defs) {
    const head = docs(d.description, undefined, '');
    switch (d.kind) {
      case 'scalar': out.push(`${head}export type ${nameOf(d.name)} = unknown;`); break;
      case 'enum':
        out.push(enums === 'enum'
          ? `${head}export enum ${nameOf(d.name)} {\n${d.values.map((v) => `${docs(v.description, undefined, '  ')}  ${v.name} = '${v.name}',`).join('\n')}\n}`
          : `${head}export type ${nameOf(d.name)} = ${d.values.map((v) => `'${v.name}'`).join(' | ') || 'never'};`);
        break;
      case 'union': out.push(`${head}export type ${nameOf(d.name)} = ${d.members.map(nameOf).join(' | ') || 'never'};`); break;
      default: {
        const extendsList = d.interfaces.length ? ` extends ${d.interfaces.map(nameOf).join(', ')}` : '';
        const typename = d.kind === 'type' ? `  __typename?: '${d.name}';\n` : '';
        out.push(`${head}export interface ${nameOf(d.name)}${extendsList} {\n${typename}${d.fields.map((f) => fieldLine(f, d.kind === 'input')).join('\n')}\n}`);
        for (const f of d.fields) {
          if (!f.args.length) continue;
          out.push(`export interface ${nameOf(d.name)}${f.name[0]!.toUpperCase()}${f.name.slice(1)}Args {\n${f.args.map((a) => fieldLine(a, true)).join('\n')}\n}`);
        }
      }
    }
  }
  return out.join('\n\n');
}

export const graphqlToTs: Engine = {
  id: 'graphql-to-ts',
  params: {
    input: { type: 'text', description: 'The GraphQL schema (SDL): type, input, interface, enum, union and scalar definitions.', required: true },
    enums: { type: 'enum', values: ['union', 'enum'], default: 'union', description: 'union: string literal unions. enum: TypeScript enums.' },
    optionalNullable: { type: 'boolean', default: false, description: 'Mark nullable output fields optional (?) as well as | null.' },
  },
  run({ input, enums, optionalNullable }) {
    if (!input.trim()) throw new ToolError('"input" is empty');
    return { text: sdlToTs(input, { enums, optionalNullable }) };
  },
};

export const graphqlFormat: Engine = {
  id: 'graphql-format',
  params: {
    input: { type: 'text', description: 'A GraphQL query, mutation, fragment or schema.', required: true },
    indent: { type: 'enum', values: ['2', '4', 'tab'], default: '2', description: 'Indent with 2 or 4 spaces, or tabs.' },
  },
  run({ input, indent }) {
    if (!input.trim()) throw new ToolError('"input" is empty');
    return { text: formatGraphql(input, indent === 'tab' ? '\t' : ' '.repeat(Number(indent))) };
  },
};
