import { ToolError, type Engine } from '../../registry.ts';
import { isObject, parseJson } from './json-tools.ts';
import { pushAll } from '../extremes.ts';

// JSONPath as defined by RFC 9535, without filter selectors (`?...`) and
// function extensions, which are rejected rather than approximated.

type Selector =
  | { kind: 'name'; name: string }
  | { kind: 'wildcard' }
  | { kind: 'index'; index: number }
  | { kind: 'slice'; start?: number; end?: number; step: number };

interface Segment { descendant: boolean; selectors: Selector[] }

const NAME = /[A-Za-z_\u0080-\uD7FF\uE000-\u{10FFFF}][A-Za-z0-9_\u0080-\uD7FF\uE000-\u{10FFFF}]*/uy;
const INT = /-?(0|[1-9][0-9]*)/y;
const ESCAPES: Record<string, string> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', '/': '/', '\\': '\\' };

function parseQuery(query: string): Segment[] {
  let pos = 0;
  const fail = (why: string): never => {
    throw new ToolError(`Bad JSONPath at position ${pos}: ${why}`);
  };
  const skipBlank = () => { while (pos < query.length && ' \t\n\r'.includes(query[pos]!)) pos++; };
  const match = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = pos;
    const found = pattern.exec(query);
    if (!found) return undefined;
    pos += found[0].length;
    return found[0];
  };
  const int = (): number | undefined => {
    const text = match(INT);
    if (text === undefined) return undefined;
    if (text === '-0') fail('-0 is not a valid index');
    const n = Number(text);
    if (!Number.isSafeInteger(n)) fail('index is out of range');
    return n;
  };
  const string = (): string => {
    const quote = query[pos++]!;
    let out = '';
    for (;;) {
      if (pos >= query.length) fail('a quoted name is never closed');
      const ch = query[pos++]!;
      if (ch === quote) return out;
      if (ch < ' ') fail('control characters in a quoted name must be escaped');
      if (ch !== '\\') { out += ch; continue; }
      const next = query[pos++] ?? '';
      if (next === quote) out += quote;
      else if (next in ESCAPES) out += ESCAPES[next];
      else if (next === 'u' && /^[0-9A-Fa-f]{4}$/.test(query.slice(pos, pos + 4))) {
        out += String.fromCharCode(parseInt(query.slice(pos, pos + 4), 16));
        pos += 4;
      } else fail(`unknown escape \\${next}`);
    }
  };
  const selector = (): Selector => {
    const ch = query[pos];
    if (ch === "'" || ch === '"') return { kind: 'name', name: string() };
    if (ch === '*') { pos++; return { kind: 'wildcard' }; }
    if (ch === '?') fail('filter selectors (?...) are not supported here. The jq Filter for JSON tool (jq-filter) filters, for example .store.book[] | select(.price < 10)');
    const start = int();
    skipBlank();
    if (query[pos] !== ':') return start === undefined ? fail('expected a quoted name, an index, a slice or *') : { kind: 'index', index: start };
    pos++;
    skipBlank();
    const end = int();
    skipBlank();
    let step: number | undefined;
    if (query[pos] === ':') {
      pos++;
      skipBlank();
      step = int();
    }
    return { kind: 'slice', start, end, step: step ?? 1 };
  };
  const bracketed = (): Selector[] => {
    pos++;
    const selectors: Selector[] = [];
    for (;;) {
      skipBlank();
      selectors.push(selector());
      skipBlank();
      if (query[pos] === ']') { pos++; return selectors; }
      if (query[pos] !== ',') fail('expected "," or "]"');
      pos++;
    }
  };
  const shorthand = (): Selector[] => {
    if (query[pos] === '*') { pos++; return [{ kind: 'wildcard' }]; }
    const name = match(NAME);
    return name === undefined ? fail('expected a member name, * or [ after the dot') : [{ kind: 'name', name }];
  };

  if (query[pos] !== '$') fail('a JSONPath query starts with $');
  pos++;
  const segments: Segment[] = [];
  for (;;) {
    const mark = pos;
    skipBlank();
    if (pos >= query.length) {
      if (pos !== mark) fail('trailing whitespace is not allowed');
      return segments;
    }
    if (query.startsWith('..', pos)) {
      pos += 2;
      segments.push({ descendant: true, selectors: query[pos] === '[' ? bracketed() : shorthand() });
    } else if (query[pos] === '.') {
      pos++;
      segments.push({ descendant: false, selectors: shorthand() });
    } else if (query[pos] === '[') segments.push({ descendant: false, selectors: bracketed() });
    else fail(`unexpected "${query[pos]}"; a segment starts with . or [`);
  }
}

interface Node { value: unknown; path: string }

/** A member name in RFC 9535 normalized-path form. */
function normalName(name: string): string {
  const escaped = name.replace(/[\u0000-\u001f'\\]/g, (ch) => {
    const short = ({ '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t', "'": "\\'", '\\': '\\\\' } as Record<string, string>)[ch];
    return short ?? `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`;
  });
  return `['${escaped}']`;
}

function children(node: Node): Node[] {
  if (Array.isArray(node.value)) return node.value.map((value, i) => ({ value, path: `${node.path}[${i}]` }));
  if (isObject(node.value)) return Object.entries(node.value).map(([key, value]) => ({ value, path: node.path + normalName(key) }));
  return [];
}

function select(node: Node, selector: Selector, out: Node[]): void {
  const { value } = node;
  switch (selector.kind) {
    case 'name':
      if (isObject(value) && Object.hasOwn(value, selector.name)) out.push({ value: value[selector.name], path: node.path + normalName(selector.name) });
      return;
    case 'wildcard':
      pushAll(out, children(node));
      return;
    case 'index': {
      if (!Array.isArray(value)) return;
      const i = selector.index < 0 ? value.length + selector.index : selector.index;
      if (i >= 0 && i < value.length) out.push({ value: value[i], path: `${node.path}[${i}]` });
      return;
    }
    case 'slice': {
      if (!Array.isArray(value) || selector.step === 0) return;
      const len = value.length;
      const { step } = selector;
      const normal = (i: number) => (i >= 0 ? i : len + i);
      const start = normal(selector.start ?? (step > 0 ? 0 : len - 1));
      const end = selector.end === undefined ? (step > 0 ? len : -1) : normal(selector.end);
      if (step > 0) {
        const lower = Math.min(Math.max(start, 0), len), upper = Math.min(Math.max(end, 0), len);
        for (let i = lower; i < upper; i += step) out.push({ value: value[i], path: `${node.path}[${i}]` });
      } else {
        const upper = Math.min(Math.max(start, -1), len - 1), lower = Math.min(Math.max(end, -1), len - 1);
        for (let i = upper; i > lower; i += step) out.push({ value: value[i], path: `${node.path}[${i}]` });
      }
    }
  }
}

function descendants(node: Node, out: Node[]): void {
  out.push(node);
  for (const child of children(node)) descendants(child, out);
}

export const jsonPath: Engine = {
  id: 'json-path',
  params: {
    input: { type: 'text', description: 'The JSON document to query.', required: true },
    path: { type: 'string', description: 'The JSONPath query, for example $.items[*].name or $..id or $.list[-1] or $.list[0:10:2].', required: true },
    withPaths: { type: 'boolean', label: 'Show paths', description: 'Return a JSON object from each match\'s normalized path ($[\'items\'][0][\'id\']) to its value, instead of an array of the values.', default: false },
  },
  run({ input, path, withPaths }) {
    const root = parseJson(input);
    const segments = parseQuery(path);
    let nodes: Node[] = [{ value: root, path: '$' }];
    for (const segment of segments) {
      const next: Node[] = [];
      for (const node of nodes) {
        const targets: Node[] = [];
        if (segment.descendant) descendants(node, targets);
        else targets.push(node);
        for (const target of targets) for (const selector of segment.selectors) select(target, selector, next);
      }
      nodes = next;
    }
    // Normalized paths are unique, so they can key an object without losing a match.
    const byPath: Record<string, unknown> = {};
    if (withPaths) for (const node of nodes) Object.defineProperty(byPath, node.path, { value: node.value, enumerable: true });
    return {
      text: JSON.stringify(withPaths ? byPath : nodes.map((node) => node.value), null, 2),
      data: { count: nodes.length, paths: nodes.map((node) => node.path) },
    };
  },
};
