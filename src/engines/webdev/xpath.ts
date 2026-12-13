import { ToolError } from '../../registry.ts';
import { locate, parseXml, XmlError, type XmlNode } from '../data/xml.ts';
import { pushAll } from '../extremes.ts';

// An XPath 1.0 engine over a small read-only tree built from the XML parser
// in data/xml.ts. Names are matched by namespace, as XPath 1.0 section 2.3 says:
// a name test without a prefix matches only elements in no namespace (so "item"
// does not match <item> under a default xmlns), and "p:item" matches item in
// whatever namespace the context binds p to. The namespace axis is not supported.

export type Kind = 'root' | 'element' | 'attribute' | 'text' | 'comment' | 'pi';

export interface XNode {
  kind: Kind;
  /** QName as written for elements and attributes; the target for PIs. */
  name: string;
  /** Text, attribute value, comment body or PI data. */
  value: string;
  parent: XNode | null;
  children: XNode[];
  attributes: XNode[];
  /** xmlns and xmlns:p declarations written on this element. */
  namespaces: [prefix: string, uri: string][];
  /** Document order. */
  order: number;
}

export const XSLT_NS = 'http://www.w3.org/1999/XSL/Transform';

export function makeNode(kind: Kind, name = '', value = ''): XNode {
  return { kind, name, value, parent: null, children: [], attributes: [], namespaces: [], order: 0 };
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', apos: "'", quot: '"' };
const decode = (raw: string) => raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z][\w.-]*);/g, (whole, body: string) =>
  body[0] === '#' ? String.fromCodePoint(body[1] === 'x' ? parseInt(body.slice(2), 16) : Number(body.slice(1))) : ENTITIES[body] ?? whole);
/** Attribute values are normalised: tabs and newlines become spaces (XML 1.0 section 3.3.3). */
const decodeAttribute = (raw: string) => decode(raw.replace(/[\t\n\r]/g, ' '));

/** Parse XML text into an XPath tree. `what` names the document in error messages. */
export function parseDocument(text: string, what = 'XML'): XNode {
  const source = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  let nodes: XmlNode[];
  try {
    nodes = parseXml(source);
  } catch (error) {
    if (!(error instanceof XmlError)) throw error;
    const where = locate(source, error.position);
    throw new ToolError(`The ${what} is not well-formed at line ${where.line}, column ${where.column}: ${error.message}`);
  }
  const root = makeNode('root');
  const convert = (node: XmlNode, parent: XNode) => {
    if (node.type === 'element') {
      const el = makeNode('element', node.name);
      el.parent = parent;
      for (const attr of node.attributes) {
        if (attr.name === 'xmlns' || attr.name.startsWith('xmlns:')) { el.namespaces.push([attr.name === 'xmlns' ? '' : attr.name.slice(6), decodeAttribute(attr.value)]); continue; }
        const a = makeNode('attribute', attr.name, decodeAttribute(attr.value));
        a.parent = el;
        el.attributes.push(a);
      }
      for (const child of node.children) convert(child, el);
      parent.children.push(el);
      return;
    }
    let made: XNode | null = null;
    if (node.type === 'text' || node.type === 'cdata') {
      const value = node.type === 'text' ? decode(node.raw) : node.raw.slice(9, -3);
      const last = parent.children[parent.children.length - 1];
      if (last?.kind === 'text') { last.value += value; return; }
      made = makeNode('text', '', value);
    } else if (node.type === 'comment') made = makeNode('comment', '', node.raw.slice(4, -3));
    else if (node.type === 'pi') {
      const body = node.raw.slice(2, -2);
      const at = body.search(/\s/);
      made = makeNode('pi', at < 0 ? body : body.slice(0, at), at < 0 ? '' : body.slice(at).trimStart());
    }
    if (made) { made.parent = parent; parent.children.push(made); }
  };
  for (const node of nodes) convert(node, root);
  number(root);
  return root;
}

/** Give every node of a tree its document order. */
export function number(root: XNode): void {
  let order = 0;
  const walk = (node: XNode) => {
    node.order = order++;
    for (const attr of node.attributes) attr.order = order++;
    for (const child of node.children) walk(child);
  };
  walk(root);
}

export function stringValue(node: XNode): string {
  if (node.kind === 'root' || node.kind === 'element') {
    let out = '';
    const walk = (n: XNode) => { for (const c of n.children) { if (c.kind === 'text') out += c.value; else if (c.kind === 'element') walk(c); } };
    walk(node);
    return out;
  }
  return node.value;
}

export const localName = (name: string) => name.slice(name.indexOf(':') + 1);

/** The in-scope namespace bindings of an element, nearest declaration first wins. */
export function inScope(node: XNode | null): Map<string, string> {
  const chain: XNode[] = [];
  for (let n = node; n; n = n.parent) chain.unshift(n);
  const map = new Map<string, string>([['xml', 'http://www.w3.org/XML/1998/namespace']]);
  for (const n of chain) for (const [prefix, uri] of n.namespaces) { if (uri === '' && prefix === '') map.delete(''); else map.set(prefix, uri); }
  return map;
}

export function namespaceUri(node: XNode): string {
  if (node.kind !== 'element' && node.kind !== 'attribute') return '';
  const at = node.name.indexOf(':');
  if (at < 0) return node.kind === 'element' ? inScope(node).get('') ?? '' : '';
  return inScope(node.kind === 'attribute' ? node.parent : node).get(node.name.slice(0, at)) ?? '';
}

// ------------------------------------------------------------------ tokens

type Token = { type: 'num'; value: number } | { type: 'str'; value: string } | { type: 'name'; value: string } | { type: 'op'; value: string } | { type: 'var'; value: string };

const NAME = /[A-Za-z_À-￿][\w.\-·À-￿]*/y;

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (/\s/.test(ch)) { i++; continue; }
    const two = text.slice(i, i + 2);
    if (['//', '..', '::', '!=', '<=', '>='].includes(two)) { tokens.push({ type: 'op', value: two }); i += 2; continue; }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1] ?? ''))) {
      const m = /\d*\.?\d*/y;
      m.lastIndex = i;
      const value = m.exec(text)![0];
      tokens.push({ type: 'num', value: Number(value) });
      i += value.length;
      continue;
    }
    if ('/()[]@,|.+-=<>*'.includes(ch)) { tokens.push({ type: 'op', value: ch }); i++; continue; }
    if (ch === '"' || ch === "'") {
      const end = text.indexOf(ch, i + 1);
      if (end < 0) throw new ToolError(`XPath: a string starting at character ${i + 1} is never closed`);
      tokens.push({ type: 'str', value: text.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    if (ch === '$') {
      NAME.lastIndex = i + 1;
      const m = NAME.exec(text);
      if (!m) throw new ToolError(`XPath: "$" at character ${i + 1} must be followed by a variable name`);
      let value = m[0];
      let end = NAME.lastIndex;
      if (text[end] === ':' && text[end + 1] !== ':') { NAME.lastIndex = end + 1; const more = NAME.exec(text); if (more) { value += `:${more[0]}`; end = NAME.lastIndex; } }
      tokens.push({ type: 'var', value });
      i = end;
      continue;
    }
    NAME.lastIndex = i;
    const m = NAME.exec(text);
    if (m) {
      let value = m[0];
      let end = NAME.lastIndex;
      // A QName (p:name) or a prefixed wildcard (p:*), but not an axis (child::).
      if (text[end] === ':' && text[end + 1] !== ':') {
        if (text[end + 1] === '*') { value += ':*'; end += 2; } else {
          NAME.lastIndex = end + 1;
          const more = NAME.exec(text);
          if (more) { value += `:${more[0]}`; end = NAME.lastIndex; }
        }
      }
      tokens.push({ type: 'name', value });
      i = end;
      continue;
    }
    throw new ToolError(`XPath: unexpected "${ch}" at character ${i + 1}`);
  }
  return tokens;
}

// ------------------------------------------------------------------ parser

export type Expr =
  | { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'var'; name: string }
  | { t: 'fn'; name: string; args: Expr[] } | { t: 'bin'; op: string; l: Expr; r: Expr } | { t: 'neg'; e: Expr }
  | { t: 'path'; absolute: boolean; start?: Expr; steps: Step[] } | { t: 'filter'; e: Expr; preds: Expr[] };

type Test = { type: 'name'; name: string } | { type: 'node' | 'text' | 'comment' } | { type: 'pi'; target?: string };
export interface Step { axis: string; test: Test; preds: Expr[] }

const AXES = new Set(['ancestor', 'ancestor-or-self', 'attribute', 'child', 'descendant', 'descendant-or-self', 'following', 'following-sibling', 'namespace', 'parent', 'preceding', 'preceding-sibling', 'self']);
const NODE_TYPES = new Set(['node', 'text', 'comment', 'processing-instruction']);
const OPERATOR_NAMES = new Set(['and', 'or', 'mod', 'div']);
const AFTER_OPERAND_NOT = new Set(['@', '::', '(', '[', ',', '/', '//', '|', '+', '-', '=', '!=', '<', '<=', '>', '>=', 'mul', 'and', 'or', 'mod', 'div']);

export function parseXPath(source: string): Expr {
  const raw = tokenize(source);
  // Disambiguate * and operator names (XPath 1.0 section 3.7): after anything but @ :: ( [ , or an
  // operator, * multiplies and and/or/mod/div are operators.
  const tokens: Token[] = [];
  for (const tok of raw) {
    const prev = tokens[tokens.length - 1];
    const operatorContext = !!prev && !(prev.type === 'op' && AFTER_OPERAND_NOT.has(prev.value));
    if (tok.type === 'op' && tok.value === '*' && operatorContext) tokens.push({ type: 'op', value: 'mul' });
    else if (tok.type === 'name' && OPERATOR_NAMES.has(tok.value) && operatorContext) tokens.push({ type: 'op', value: tok.value });
    else tokens.push(tok);
  }
  let pos = 0;
  const peek = (offset = 0) => tokens[pos + offset];
  const isOp = (value: string, offset = 0) => { const tok = peek(offset); return tok?.type === 'op' && tok.value === value; };
  const expect = (value: string) => {
    if (!isOp(value)) throw new ToolError(`XPath: expected "${value}"${peek() ? ` but found "${describe(peek()!)}"` : ' at the end'} in ${source}`);
    pos++;
  };

  const binary = (next: () => Expr, ops: string[]) => (): Expr => {
    let left = next();
    while (peek()?.type === 'op' && ops.includes(peek()!.value as string)) {
      const op = (tokens[pos++] as { value: string }).value;
      left = { t: 'bin', op, l: left, r: next() };
    }
    return left;
  };

  const unary = (): Expr => {
    if (isOp('-')) { pos++; return { t: 'neg', e: unary() }; }
    return union();
  };
  const multiplicative = binary(unary, ['mul', 'div', 'mod']);
  const additive = binary(multiplicative, ['+', '-']);
  const relational = binary(additive, ['<', '<=', '>', '>=']);
  const equality = binary(relational, ['=', '!=']);
  const and = binary(equality, ['and']);
  const or = binary(and, ['or']);

  function union(): Expr {
    let left = pathExpr();
    while (isOp('|')) { pos++; left = { t: 'bin', op: '|', l: left, r: pathExpr() }; }
    return left;
  }

  function predicates(): Expr[] {
    const preds: Expr[] = [];
    while (isOp('[')) { pos++; preds.push(or()); expect(']'); }
    return preds;
  }

  function startsPrimary(): boolean {
    const tok = peek();
    if (!tok) return false;
    if (tok.type === 'num' || tok.type === 'str' || tok.type === 'var') return true;
    if (tok.type === 'op' && tok.value === '(') return true;
    return tok.type === 'name' && isOp('(', 1) && !NODE_TYPES.has(tok.value);
  }

  function primary(): Expr {
    const tok = tokens[pos++]!;
    if (tok.type === 'num') return { t: 'num', v: tok.value };
    if (tok.type === 'str') return { t: 'str', v: tok.value };
    if (tok.type === 'var') return { t: 'var', name: tok.value };
    if (tok.type === 'op' && tok.value === '(') { const e = or(); expect(')'); return e; }
    const name = (tok as { value: string }).value;
    expect('(');
    const args: Expr[] = [];
    if (!isOp(')')) { args.push(or()); while (isOp(',')) { pos++; args.push(or()); } }
    expect(')');
    return { t: 'fn', name, args };
  }

  function step(): Step {
    if (isOp('.')) { pos++; return { axis: 'self', test: { type: 'node' }, preds: [] }; }
    if (isOp('..')) { pos++; return { axis: 'parent', test: { type: 'node' }, preds: [] }; }
    let axis = 'child';
    if (isOp('@')) { pos++; axis = 'attribute'; } else if (peek()?.type === 'name' && isOp('::', 1)) {
      axis = (tokens[pos] as { value: string }).value;
      if (!AXES.has(axis)) throw new ToolError(`XPath: "${axis}" is not an axis`);
      if (axis === 'namespace') throw new ToolError('XPath: the namespace axis is not supported');
      pos += 2;
    }
    const tok = tokens[pos++];
    let test: Test;
    if (tok?.type === 'op' && (tok.value === '*' || tok.value === 'mul')) test = { type: 'name', name: '*' };
    else if (tok?.type === 'name' && NODE_TYPES.has(tok.value) && isOp('(')) {
      pos++;
      if (tok.value === 'processing-instruction' && peek()?.type === 'str') { test = { type: 'pi', target: (tokens[pos++] as { value: string }).value }; }
      else test = tok.value === 'processing-instruction' ? { type: 'pi' } : { type: tok.value as 'node' | 'text' | 'comment' };
      expect(')');
    } else if (tok?.type === 'name') test = { type: 'name', name: tok.value };
    else throw new ToolError(`XPath: expected a step${tok ? ` but found "${describe(tok)}"` : ' at the end'} in ${source}`);
    return { axis, test, preds: predicates() };
  }

  function relativeSteps(steps: Step[]): void {
    steps.push(step());
    for (;;) {
      if (isOp('/')) { pos++; steps.push(step()); } else if (isOp('//')) { pos++; steps.push({ axis: 'descendant-or-self', test: { type: 'node' }, preds: [] }, step()); } else break;
    }
  }

  const startsStep = () => {
    const tok = peek();
    return !!tok && (tok.type === 'name' || (tok.type === 'op' && ['.', '..', '@', '*', 'mul'].includes(tok.value)));
  };

  function pathExpr(): Expr {
    if (isOp('/')) {
      pos++;
      const steps: Step[] = [];
      if (startsStep()) relativeSteps(steps);
      return { t: 'path', absolute: true, steps };
    }
    if (isOp('//')) {
      pos++;
      const steps: Step[] = [{ axis: 'descendant-or-self', test: { type: 'node' }, preds: [] }];
      relativeSteps(steps);
      return { t: 'path', absolute: true, steps };
    }
    if (startsPrimary()) {
      let e = primary();
      const preds = predicates();
      if (preds.length) e = { t: 'filter', e, preds };
      if (isOp('/') || isOp('//')) {
        const steps: Step[] = [];
        if (isOp('//')) steps.push({ axis: 'descendant-or-self', test: { type: 'node' }, preds: [] });
        pos++;
        relativeSteps(steps);
        return { t: 'path', absolute: false, start: e, steps };
      }
      return e;
    }
    const steps: Step[] = [];
    relativeSteps(steps);
    return { t: 'path', absolute: false, steps };
  }

  if (tokens.length === 0) throw new ToolError('XPath: the expression is empty');
  const result = or();
  if (pos < tokens.length) throw new ToolError(`XPath: unexpected "${describe(tokens[pos]!)}" in ${source}`);
  return result;
}

function describe(tok: Token): string {
  return tok.type === 'str' ? `'${tok.value}'` : tok.type === 'var' ? `$${tok.value}` : tok.value === 'mul' ? '*' : String(tok.value);
}

// ------------------------------------------------------------------ evaluation

export type Value = number | string | boolean | XNode[];

export interface Context {
  node: XNode;
  position: number;
  size: number;
  variables: Map<string, Value>;
  /** Extra functions (XSLT adds current(), key(), generate-id() ...). */
  functions?: Record<string, (ctx: Context, args: Value[]) => Value>;
  /** Prefix bindings for name tests such as p:item; without them only unprefixed names can be tested. */
  namespaces?: Map<string, string>;
}

export const isNodeSet = (v: Value): v is XNode[] => Array.isArray(v);

export function toStringValue(v: Value): string {
  if (isNodeSet(v)) return v.length ? stringValue(v[0]!) : '';
  if (typeof v === 'number') return numberToString(v);
  return String(v);
}

export function numberToString(n: number): string {
  if (Number.isNaN(n)) return 'NaN';
  if (!Number.isFinite(n)) return n > 0 ? 'Infinity' : '-Infinity';
  if (n === 0) return '0';
  const text = String(n);
  if (!text.includes('e')) return text;
  // XPath never uses exponent notation.
  const [mantissa, exp] = text.split('e') as [string, string];
  const negative = mantissa.startsWith('-');
  const digits = mantissa.replace(/[-.]/g, '');
  const point = (mantissa.replace('-', '').indexOf('.') < 0 ? mantissa.replace('-', '').length : mantissa.replace('-', '').indexOf('.')) + Number(exp);
  const body = point <= 0 ? `0.${'0'.repeat(-point)}${digits}` : point >= digits.length ? digits + '0'.repeat(point - digits.length) : `${digits.slice(0, point)}.${digits.slice(point)}`;
  return (negative ? '-' : '') + body;
}

export function toNumber(v: Value): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const text = (isNodeSet(v) ? toStringValue(v) : v).trim();
  return /^-?(\d+(\.\d*)?|\.\d+)$/.test(text) ? Number(text) : NaN;
}

export function toBoolean(v: Value): boolean {
  if (isNodeSet(v)) return v.length > 0;
  if (typeof v === 'number') return v !== 0 && !Number.isNaN(v);
  if (typeof v === 'string') return v.length > 0;
  return v;
}

export const sortNodes = (nodes: XNode[]): XNode[] => {
  const seen = new Set<XNode>();
  return nodes.filter((n) => (seen.has(n) ? false : (seen.add(n), true))).sort((a, b) => a.order - b.order);
};

function descendants(node: XNode, out: XNode[]): void {
  for (const child of node.children) { out.push(child); descendants(child, out); }
}

/** Nodes along an axis, in axis order (reverse axes nearest first). */
function axisNodes(node: XNode, axis: string): XNode[] {
  const out: XNode[] = [];
  switch (axis) {
    case 'child': return node.children;
    case 'attribute': return node.attributes;
    case 'self': return [node];
    case 'parent': return node.parent ? [node.parent] : [];
    case 'descendant': descendants(node, out); return out;
    case 'descendant-or-self': out.push(node); descendants(node, out); return out;
    case 'ancestor': for (let n = node.parent; n; n = n.parent) out.push(n); return out;
    case 'ancestor-or-self': for (let n: XNode | null = node; n; n = n.parent) out.push(n); return out;
    case 'following-sibling': case 'preceding-sibling': {
      if (!node.parent || node.kind === 'attribute') return [];
      const siblings = node.parent.children;
      const at = siblings.indexOf(node);
      return axis === 'following-sibling' ? siblings.slice(at + 1) : siblings.slice(0, at).reverse();
    }
    case 'following': {
      for (let n: XNode | null = node.kind === 'attribute' ? node.parent : node; n && n.parent; n = n.parent) {
        const siblings = n.parent.children;
        if (node.kind === 'attribute' && n === node.parent) { descendants(n, out); }
        for (const s of siblings.slice(siblings.indexOf(n) + 1)) { out.push(s); descendants(s, out); }
      }
      return sortNodes(out);
    }
    case 'preceding': {
      const ancestors = new Set<XNode>();
      for (let n = node.parent; n; n = n.parent) ancestors.add(n);
      const all: XNode[] = [];
      let root = node;
      while (root.parent) root = root.parent;
      descendants(root, all);
      const limit = node.kind === 'attribute' ? node.parent!.order : node.order;
      return all.filter((n) => n.order < limit && !ancestors.has(n)).reverse();
    }
  }
  return out;
}

const uriCache = new WeakMap<XNode, string>();
/** The namespace URI of an element or attribute, remembered per node. */
function uriOf(node: XNode): string {
  let uri = uriCache.get(node);
  if (uri === undefined) { uri = namespaceUri(node); uriCache.set(node, uri); }
  return uri;
}

function matchesTest(node: XNode, test: Test, axis: string, namespaces: Map<string, string> | undefined): boolean {
  switch (test.type) {
    case 'node': return true;
    case 'text': return node.kind === 'text';
    case 'comment': return node.kind === 'comment';
    case 'pi': return node.kind === 'pi' && (test.target === undefined || node.name === test.target);
    case 'name': {
      const principal = axis === 'attribute' ? 'attribute' : 'element';
      if (node.kind !== principal) return false;
      if (test.name === '*') return true;
      // Compare expanded names: the namespace URI the test's prefix is bound to (none without a prefix) and the local name.
      const colon = test.name.indexOf(':');
      const prefix = colon < 0 ? '' : test.name.slice(0, colon);
      const local = colon < 0 ? test.name : test.name.slice(colon + 1);
      const uri = prefix ? namespaces?.get(prefix) : '';
      if (uri === undefined) throw new ToolError(`XPath: the prefix "${prefix}" in "${test.name}" is not declared${namespaces?.size ? '' : '; declare it on the document element'}`);
      if (uriOf(node) !== uri) return false;
      return local === '*' || localName(node.name) === local;
    }
  }
}

function applyPredicates(nodes: XNode[], preds: Expr[], ctx: Context): XNode[] {
  let current = nodes;
  for (const pred of preds) {
    const size = current.length;
    current = current.filter((node, i) => {
      const value = evaluate(pred, { ...ctx, node, position: i + 1, size });
      return typeof value === 'number' ? value === i + 1 : toBoolean(value);
    });
  }
  return current;
}

function compare(op: string, a: Value, b: Value): boolean {
  if (isNodeSet(a) || isNodeSet(b)) {
    if (isNodeSet(a) && isNodeSet(b)) {
      const right = b.map(stringValue);
      return a.some((x) => { const sx = stringValue(x); return right.some((sy) => compareAtoms(op, sx, sy)); });
    }
    const [set, other, flipped] = (isNodeSet(a) ? [a, b, false] : [b as XNode[], a, true]) as [XNode[], string | number | boolean, boolean];
    if (typeof other === 'boolean') return compareAtoms(op, flipped ? other : toBoolean(set), flipped ? toBoolean(set) : other);
    return set.some((n) => {
      const sv = typeof other === 'number' ? toNumber(stringValue(n)) : stringValue(n);
      return flipped ? compareAtoms(op, other, sv) : compareAtoms(op, sv, other);
    });
  }
  return compareAtoms(op, a, b);
}

function compareAtoms(op: string, a: string | number | boolean, b: string | number | boolean): boolean {
  if (op === '=' || op === '!=') {
    let equal: boolean;
    if (typeof a === 'boolean' || typeof b === 'boolean') equal = toBoolean(a) === toBoolean(b);
    else if (typeof a === 'number' || typeof b === 'number') equal = toNumber(a) === toNumber(b);
    else equal = a === b;
    return op === '=' ? equal : !equal;
  }
  const [x, y] = [toNumber(a), toNumber(b)];
  return op === '<' ? x < y : op === '<=' ? x <= y : op === '>' ? x > y : x >= y;
}

const argCount = (name: string, args: unknown[], min: number, max = min) => {
  if (args.length < min || args.length > max) throw new ToolError(`XPath: ${name}() takes ${min === max ? min : `${min} to ${max}`} argument${max === 1 ? '' : 's'}, not ${args.length}`);
};

const rootOf = (node: XNode) => { let n = node; while (n.parent) n = n.parent; return n; };

function callFunction(name: string, argExprs: Expr[], ctx: Context): Value {
  const args = () => argExprs.map((e) => evaluate(e, ctx));
  const extra = ctx.functions?.[name];
  if (extra) return extra(ctx, args());
  const str = (i: number) => toStringValue(evaluate(argExprs[i]!, ctx));
  const nodeArg = (): XNode | undefined => {
    if (argExprs.length === 0) return ctx.node;
    const v = evaluate(argExprs[0]!, ctx);
    if (!isNodeSet(v)) throw new ToolError(`XPath: ${name}() needs a node-set`);
    return v[0];
  };
  switch (name) {
    case 'last': argCount(name, argExprs, 0); return ctx.size;
    case 'position': argCount(name, argExprs, 0); return ctx.position;
    case 'count': {
      argCount(name, argExprs, 1);
      const v = evaluate(argExprs[0]!, ctx);
      if (!isNodeSet(v)) throw new ToolError('XPath: count() needs a node-set');
      return v.length;
    }
    case 'local-name': case 'name': case 'namespace-uri': {
      argCount(name, argExprs, 0, 1);
      const node = nodeArg();
      if (!node) return '';
      if (name === 'namespace-uri') return namespaceUri(node);
      if (node.kind === 'element' || node.kind === 'attribute') return name === 'name' ? node.name : localName(node.name);
      return node.kind === 'pi' ? node.name : '';
    }
    case 'id': {
      argCount(name, argExprs, 1);
      const v = evaluate(argExprs[0]!, ctx);
      const wanted = new Set((isNodeSet(v) ? v.map(stringValue).join(' ') : toStringValue(v)).split(/\s+/).filter(Boolean));
      const all: XNode[] = [];
      descendants(rootOf(ctx.node), all);
      return all.filter((n) => n.kind === 'element' && n.attributes.some((a) => (a.name === 'id' || a.name === 'xml:id') && wanted.has(a.value)));
    }
    case 'string': argCount(name, argExprs, 0, 1); return argExprs.length ? str(0) : stringValue(ctx.node);
    case 'concat': if (argExprs.length < 2) throw new ToolError('XPath: concat() takes at least 2 arguments'); return argExprs.map((_, i) => str(i)).join('');
    case 'starts-with': argCount(name, argExprs, 2); return str(0).startsWith(str(1));
    case 'contains': argCount(name, argExprs, 2); return str(0).includes(str(1));
    case 'substring-before': { argCount(name, argExprs, 2); const [s, t] = [str(0), str(1)]; const at = s.indexOf(t); return at < 0 ? '' : s.slice(0, at); }
    case 'substring-after': { argCount(name, argExprs, 2); const [s, t] = [str(0), str(1)]; const at = s.indexOf(t); return at < 0 ? '' : s.slice(at + t.length); }
    case 'substring': {
      argCount(name, argExprs, 2, 3);
      const chars = Array.from(str(0));
      const start = xRound(toNumber(evaluate(argExprs[1]!, ctx)));
      const end = argExprs.length === 3 ? start + xRound(toNumber(evaluate(argExprs[2]!, ctx))) : Infinity;
      return chars.filter((_, i) => i + 1 >= start && i + 1 < end).join('');
    }
    case 'string-length': argCount(name, argExprs, 0, 1); return Array.from(argExprs.length ? str(0) : stringValue(ctx.node)).length;
    case 'normalize-space': argCount(name, argExprs, 0, 1); return (argExprs.length ? str(0) : stringValue(ctx.node)).replace(/[ \t\n\r]+/g, ' ').trim();
    case 'translate': {
      argCount(name, argExprs, 3);
      const [from, to] = [Array.from(str(1)), Array.from(str(2))];
      return Array.from(str(0)).map((ch) => { const at = from.indexOf(ch); return at < 0 ? ch : to[at] ?? ''; }).join('');
    }
    case 'boolean': argCount(name, argExprs, 1); return toBoolean(args()[0]!);
    case 'not': argCount(name, argExprs, 1); return !toBoolean(args()[0]!);
    case 'true': argCount(name, argExprs, 0); return true;
    case 'false': argCount(name, argExprs, 0); return false;
    case 'lang': {
      argCount(name, argExprs, 1);
      const wanted = str(0).toLowerCase();
      for (let n: XNode | null = ctx.node; n; n = n.parent) {
        const attr = n.attributes.find((a) => a.name === 'xml:lang');
        if (attr) { const lang = attr.value.toLowerCase(); return lang === wanted || lang.startsWith(`${wanted}-`); }
      }
      return false;
    }
    case 'number': argCount(name, argExprs, 0, 1); return toNumber(argExprs.length ? args()[0]! : stringValue(ctx.node));
    case 'sum': {
      argCount(name, argExprs, 1);
      const v = evaluate(argExprs[0]!, ctx);
      if (!isNodeSet(v)) throw new ToolError('XPath: sum() needs a node-set');
      return v.reduce((total, n) => total + toNumber(stringValue(n)), 0);
    }
    case 'floor': argCount(name, argExprs, 1); return Math.floor(toNumber(args()[0]!));
    case 'ceiling': argCount(name, argExprs, 1); return Math.ceil(toNumber(args()[0]!));
    case 'round': argCount(name, argExprs, 1); return xRound(toNumber(args()[0]!));
  }
  throw new ToolError(`XPath: unknown function ${name}()`);
}

/** XPath round(): halves go up, towards positive infinity. */
function xRound(n: number): number {
  if (!Number.isFinite(n)) return n;
  const r = Math.floor(n + 0.5);
  return r === 0 && n < 0 ? -0 : r;
}

export function evaluate(expr: Expr, ctx: Context): Value {
  switch (expr.t) {
    case 'num': return expr.v;
    case 'str': return expr.v;
    case 'var': {
      if (!ctx.variables.has(expr.name)) throw new ToolError(`XPath: the variable $${expr.name} is not defined`);
      return ctx.variables.get(expr.name)!;
    }
    case 'fn': return callFunction(expr.name, expr.args, ctx);
    case 'neg': return -toNumber(evaluate(expr.e, ctx));
    case 'bin': {
      if (expr.op === 'or') return toBoolean(evaluate(expr.l, ctx)) || toBoolean(evaluate(expr.r, ctx));
      if (expr.op === 'and') return toBoolean(evaluate(expr.l, ctx)) && toBoolean(evaluate(expr.r, ctx));
      const [l, r] = [evaluate(expr.l, ctx), evaluate(expr.r, ctx)];
      if (expr.op === '|') {
        if (!isNodeSet(l) || !isNodeSet(r)) throw new ToolError('XPath: "|" joins node-sets only');
        return sortNodes([...l, ...r]);
      }
      if (['=', '!=', '<', '<=', '>', '>='].includes(expr.op)) return compare(expr.op, l, r);
      const [x, y] = [toNumber(l), toNumber(r)];
      switch (expr.op) {
        case '+': return x + y;
        case '-': return x - y;
        case 'mul': return x * y;
        case 'div': return x / y;
        case 'mod': return x % y;
      }
      throw new ToolError(`XPath: unknown operator ${expr.op}`);
    }
    case 'filter': {
      const v = evaluate(expr.e, ctx);
      if (!isNodeSet(v)) throw new ToolError('XPath: a predicate can only filter a node-set');
      return applyPredicates(v, expr.preds, ctx);
    }
    case 'path': {
      let nodes: XNode[];
      if (expr.start) {
        const v = evaluate(expr.start, ctx);
        if (!isNodeSet(v)) throw new ToolError('XPath: "/" can only follow a node-set');
        nodes = v;
      } else nodes = [expr.absolute ? rootOf(ctx.node) : ctx.node];
      for (const st of expr.steps) {
        const next: XNode[] = [];
        for (const node of nodes) {
          let list = axisNodes(node, st.axis).filter((n) => matchesTest(n, st.test, st.axis, ctx.namespaces));
          if (st.preds.length) list = applyPredicates(list, st.preds, ctx);
          pushAll(next, list);
        }
        nodes = sortNodes(next);
      }
      return nodes;
    }
  }
}

// ------------------------------------------------------------------ output

const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const escapeAttribute = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/\t/g, '&#9;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;');

/** XML text for a node, as written in the source (namespace declarations kept where they were). */
export function serialize(node: XNode): string {
  switch (node.kind) {
    case 'root': return node.children.map(serialize).join('');
    case 'text': return escapeText(node.value);
    case 'comment': return `<!--${node.value}-->`;
    case 'pi': return `<?${node.name}${node.value ? ` ${node.value}` : ''}?>`;
    case 'attribute': return `${node.name}="${escapeAttribute(node.value)}"`;
    case 'element': {
      const attrs = [...node.namespaces.map(([p, uri]) => ` ${p ? `xmlns:${p}` : 'xmlns'}="${escapeAttribute(uri)}"`), ...node.attributes.map((a) => ` ${serialize(a)}`)].join('');
      return node.children.length ? `<${node.name}${attrs}>${node.children.map(serialize).join('')}</${node.name}>` : `<${node.name}${attrs}/>`;
    }
  }
}

/** A path that leads to the node, with positions: /catalog/book[2]/@id. */
export function pathOf(node: XNode): string {
  if (node.kind === 'root') return '/';
  const parts: string[] = [];
  for (let n: XNode | null = node; n && n.kind !== 'root'; n = n.parent) {
    if (n.kind === 'attribute') { parts.unshift(`@${n.name}`); continue; }
    const test = n.kind === 'element' ? n.name : n.kind === 'text' ? 'text()' : n.kind === 'comment' ? 'comment()' : 'processing-instruction()';
    const same = n.parent!.children.filter((s) => s.kind === n!.kind && (n!.kind !== 'element' || s.name === n!.name));
    parts.unshift(same.length > 1 ? `${test}[${same.indexOf(n) + 1}]` : test);
  }
  return `/${parts.join('/')}`;
}

export function valueKind(v: Value): string {
  return isNodeSet(v) ? 'node-set' : typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : 'string';
}
