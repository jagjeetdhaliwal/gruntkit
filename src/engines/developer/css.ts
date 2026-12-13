import { ToolError, type Engine } from '../../registry.ts';
import { wholeNumber } from './util.ts';
import { depthGuard } from '../json-deep.ts';

// A token-preserving CSS formatter and minifier. It follows CSS Syntax Level 3 closely enough to know
// where whitespace and comments are insignificant, and changes nothing else: no token is rewritten,
// reordered or dropped, apart from the last ";" in a block and comments.

type Kind = 'ws' | 'comment' | 'str' | 'url' | 'esc' | 'punct' | 'text';
interface Tok { t: Kind; s: string }

const WS = ' \t\n\r\f';
const PUNCT = '{}()[];:,';

/** Value of an escape token such as "\75 " or "\(". */
const unescape = (token: string) => (/^\\[0-9a-fA-F]/.test(token) ? String.fromCodePoint(Math.min(parseInt(token.slice(1).trim(), 16), 0x10ffff) || 0xfffd) : token.slice(1));

function tokenize(css: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const push = (t: Kind, s: string) => {
    const last = out[out.length - 1];
    if (t === 'text' && last?.t === 'text') last.s += s;
    else out.push({ t, s });
  };
  /** True when the identifier that ends just before position i is exactly "url". */
  const afterUrl = () => {
    let name = '';
    for (let k = out.length - 1; k >= 0 && name.length < 4; k--) {
      const tok = out[k]!;
      if (tok.t === 'esc') name = unescape(tok.s) + name;
      else if (tok.t === 'text') {
        const tail = /[-\w\u0080-￿]*$/.exec(tok.s)![0];
        name = tail + name;
        if (tail.length < tok.s.length) break;
      } else break;
    }
    return name.toLowerCase() === 'url';
  };
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end < 0) throw new ToolError('The CSS has an unterminated /* comment');
      out.push({ t: 'comment', s: css.slice(i, end + 2) });
      i = end + 2;
    } else if (WS.includes(ch)) {
      let j = i + 1;
      while (j < css.length && WS.includes(css[j]!)) j++;
      out.push({ t: 'ws', s: css.slice(i, j) });
      i = j;
    } else if (ch === '"' || ch === "'") {
      let j = i + 1;
      for (;;) {
        const c = css[j];
        if (c === undefined || c === '\n' || c === '\r' || c === '\f') throw new ToolError(`The CSS has an unterminated string starting at: ${css.slice(i, i + 30)}`);
        if (c === ch) break;
        j += c === '\\' ? (css[j + 1] === '\r' && css[j + 2] === '\n' ? 3 : 2) : 1;
      }
      out.push({ t: 'str', s: css.slice(i, j + 1) });
      i = j + 1;
    } else if (ch === '\\') {
      const hex = /^\\[0-9a-fA-F]{1,6}(?:\r\n|[ \t\n\r\f])?/.exec(css.slice(i, i + 9));
      const next = css[i + 1];
      if (hex) {
        out.push({ t: 'esc', s: hex[0] });
        i += hex[0].length;
      } else if (next === undefined || '\n\r\f'.includes(next)) {
        push('text', ch);
        i++;
      } else {
        const char = String.fromCodePoint(css.codePointAt(i + 1)!);
        out.push({ t: 'esc', s: ch + char });
        i += 1 + char.length;
      }
    } else if (ch === '(' && afterUrl()) {
      let j = i + 1;
      while (j < css.length && WS.includes(css[j]!)) j++;
      if (css[j] === '"' || css[j] === "'") {
        out.push({ t: 'punct', s: ch });
        i++;
        continue;
      }
      // An unquoted url() is a single token: comment markers and spaces inside it are literal.
      while (css[j] !== ')') {
        if (j >= css.length) throw new ToolError('The CSS has an unterminated url(');
        j += css[j] === '\\' ? 2 : 1;
      }
      out.push({ t: 'url', s: css.slice(i, j + 1) });
      i = j + 1;
    } else if (PUNCT.includes(ch)) {
      out.push({ t: 'punct', s: ch });
      i++;
    } else {
      push('text', ch);
      i++;
    }
  }
  return out;
}

type Node =
  | { kind: 'comment'; text: string }
  | { kind: 'rule'; prelude: Tok[]; children: Node[] }
  | { kind: 'decl'; name: Tok[]; value: Tok[]; custom: boolean }
  | { kind: 'stmt'; prelude: Tok[] };

const CLOSER: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
const isSpace = (tok: Tok | undefined) => tok === undefined || tok.t === 'ws' || tok.t === 'comment';
const isPunct = (tok: Tok | undefined, s: string) => tok?.t === 'punct' && tok.s === s;

function parse(tokens: Tok[]): Node[] {
  let i = 0;
  // Nested rules recurse here and when the tree is written out; deep nesting is refused instead.
  const nesting = depthGuard('The CSS');

  function block(top: boolean): Node[] {
    const nodes: Node[] = [];
    for (;;) {
      while (tokens[i]?.t === 'ws') i++;
      const tok = tokens[i];
      if (tok === undefined) {
        if (!top) throw new ToolError('The CSS ends inside a block: a "}" is missing');
        return nodes;
      }
      if (tok.t === 'comment') {
        nodes.push({ kind: 'comment', text: tok.s });
        i++;
        continue;
      }
      if (isPunct(tok, '}')) {
        if (top) throw new ToolError('The CSS has a "}" with no matching "{"');
        i++;
        return nodes;
      }
      nodes.push(statement(top));
    }
  }

  function statement(top: boolean): Node {
    const start = i;
    const atRule = tokens[i]!.t === 'text' && tokens[i]!.s.startsWith('@');
    // Custom properties take any tokens, including {} blocks, so they are kept exactly as written.
    let custom = false;
    if (!top && tokens[i]!.t === 'text' && tokens[i]!.s.startsWith('--')) {
      let k = i + 1;
      while (tokens[k]?.t === 'text' || tokens[k]?.t === 'esc') k++;
      while (isSpace(tokens[k]) && tokens[k] !== undefined) k++;
      custom = isPunct(tokens[k], ':');
    }
    const stack: string[] = [];
    for (;; i++) {
      const tok = tokens[i];
      if (tok === undefined) break;
      if (tok.t !== 'punct') continue;
      if (stack.length > 0) {
        if (tok.s in CLOSER) stack.push(CLOSER[tok.s]!);
        else if (tok.s === stack[stack.length - 1]) stack.pop();
        else if (')]}'.includes(tok.s)) throw new ToolError(`The CSS has mismatched brackets: found "${tok.s}" where "${stack[stack.length - 1]}" was expected`);
        continue;
      }
      if (tok.s === '(' || tok.s === '[' || (tok.s === '{' && custom)) stack.push(CLOSER[tok.s]!);
      else if (tok.s === '{') {
        const prelude = tokens.slice(start, i);
        i++;
        nesting.enter();
        const children = block(false);
        nesting.leave();
        return { kind: 'rule', prelude, children };
      } else if (tok.s === '}') {
        if (top) throw new ToolError('The CSS has a "}" with no matching "{"');
        break;
      } else if (tok.s === ';' && (!top || atRule)) break;
      else if (tok.s === ')' || tok.s === ']') throw new ToolError(`The CSS has a "${tok.s}" with no matching opening bracket`);
    }
    if (stack.length > 0) throw new ToolError(`The CSS ends with an unclosed bracket: "${stack[stack.length - 1]}" is missing`);
    const body = tokens.slice(start, i);
    if (tokens[i] === undefined && top && !atRule) throw new ToolError(`The CSS ends with a rule that has no { } block: ${body.map((tok) => tok.s).join('').trim().slice(0, 40)}`);
    if (isPunct(tokens[i], ';')) i++;
    if (atRule) return { kind: 'stmt', prelude: body };
    let depth = 0;
    const colon = body.findIndex((tok) => {
      if (tok.t === 'punct' && '([{'.includes(tok.s)) depth++;
      else if (tok.t === 'punct' && ')]}'.includes(tok.s)) depth--;
      return depth === 0 && isPunct(tok, ':');
    });
    if (colon < 0) return { kind: 'stmt', prelude: body };
    return { kind: 'decl', name: body.slice(0, colon), value: body.slice(colon + 1), custom };
  }

  return block(true);
}

/**
 * Collapse runs of whitespace and comments. A run that held whitespace becomes one space. A run of only
 * comments disappears, unless removing it would join two tokens into one ("a" + "(" would become a
 * function); then an empty comment stays. With keepComments, comments are left where they are.
 */
function normalize(tokens: Tok[], keepComments: boolean): Tok[] {
  const out: Tok[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (tok.t !== 'ws' && (tok.t !== 'comment' || keepComments)) {
      out.push(tok);
      continue;
    }
    let j = i;
    let space = false;
    for (; j < tokens.length && (tokens[j]!.t === 'ws' || (tokens[j]!.t === 'comment' && !keepComments)); j++) {
      if (tokens[j]!.t === 'ws') space = true;
    }
    const prev = out[out.length - 1];
    const next = tokens[j];
    if (space) {
      if (prev !== undefined && next !== undefined) out.push({ t: 'ws', s: ' ' });
    } else if ((prev?.t === 'text' || prev?.t === 'esc') && (next?.t === 'text' || next?.t === 'esc' || next?.t === 'url' || isPunct(next, '('))) {
      out.push({ t: 'comment', s: '/**/' });
    }
    i = j - 1;
  }
  while (out[0]?.t === 'ws') out.shift();
  while (out[out.length - 1]?.t === 'ws') out.pop();
  return out;
}

type Context = 'selector' | 'prelude' | 'value' | 'name';

/** Drop the spaces that never matter in the given context. */
function tighten(tokens: Tok[], context: Context): Tok[] {
  let depth = 0;
  const depths = tokens.map((tok) => {
    if (tok.t === 'punct' && '([{'.includes(tok.s)) return depth++;
    if (tok.t === 'punct' && ')]}'.includes(tok.s)) return --depth;
    return depth;
  });
  return tokens.filter((tok, i) => {
    if (tok.t !== 'ws') return true;
    const [prev, next] = [tokens[i - 1], tokens[i + 1]];
    // Inside a property name nothing is removed: "back ground" must not become "background".
    if (context === 'name') return true;
    if (isPunct(prev, ',') || isPunct(next, ',') || isPunct(prev, '(') || isPunct(prev, '[') || isPunct(next, ')') || isPunct(next, ']')) return false;
    if (context === 'value' && next?.t === 'text' && next.s.startsWith('!')) return false;
    if (context === 'selector' && depths[i] === 0) {
      const combinator = (t: Tok | undefined) => t?.t === 'text' && (t.s === '>' || t.s === '+' || t.s === '~');
      if (combinator(prev) || combinator(next)) return false;
    }
    return true;
  });
}

const join = (tokens: Tok[]) => tokens.map((tok) => tok.s).join('');
const raw = join;
const contextOf = (prelude: Tok[]): Context => (prelude.find((tok) => !isSpace(tok))?.s.startsWith('@') ? 'prelude' : 'selector');

function minify(nodes: Node[], top: boolean): string {
  let out = '';
  nodes.forEach((node, index) => {
    const last = index === nodes.length - 1;
    const end = last && !top ? '' : ';';
    switch (node.kind) {
      case 'comment':
        if (node.text.startsWith('/*!')) out += node.text;
        break;
      case 'rule':
        out += `${join(tighten(normalize(node.prelude, false), contextOf(node.prelude)))}{${minify(node.children, false)}}`;
        break;
      case 'stmt':
        out += join(tighten(normalize(node.prelude, false), 'prelude')) + end;
        break;
      case 'decl':
        out += `${join(tighten(normalize(node.name, false), 'name'))}:${node.custom ? raw(node.value) : join(tighten(normalize(node.value, false), 'value'))}${end}`;
        break;
    }
  });
  return out;
}

/** One space after every comma, none before. */
function spaced(tokens: Tok[], context: Context, pad: string): string {
  const tight = tighten(normalize(tokens, true), context === 'selector' ? 'prelude' : context);
  let depth = 0;
  return tight.map((tok) => {
    if (tok.t === 'punct' && '([{'.includes(tok.s)) depth++;
    else if (tok.t === 'punct' && ')]}'.includes(tok.s)) depth--;
    if (!isPunct(tok, ',')) return tok.s;
    return context === 'selector' && depth === 0 ? `,\n${pad}` : ', ';
  }).join('');
}

function format(nodes: Node[], level: number, unit: string): string[] {
  const pad = unit.repeat(level);
  const out: string[] = [];
  nodes.forEach((node, index) => {
    if (level === 0 && index > 0 && (node.kind === 'rule' || nodes[index - 1]!.kind === 'rule')) out.push('');
    switch (node.kind) {
      case 'comment':
        out.push(pad + node.text);
        break;
      case 'rule': {
        const head = `${pad}${spaced(node.prelude, contextOf(node.prelude), pad)}`;
        if (node.children.length === 0) out.push(`${head} {}`.replace(/^(\s*) \{\}$/, '$1{}'));
        else out.push(`${head} {`.replace(/^(\s*) \{$/, '$1{'), ...format(node.children, level + 1, unit), `${pad}}`);
        break;
      }
      case 'stmt':
        out.push(`${pad}${spaced(node.prelude, 'prelude', pad)};`);
        break;
      case 'decl':
        out.push(`${pad}${join(tighten(normalize(node.name, true), 'name'))}:${node.custom ? raw(node.value) : ` ${spaced(node.value, 'value', pad)}`};`);
        break;
    }
  });
  return out;
}

export const cssFormat: Engine = {
  id: 'css-format',
  params: {
    input: { type: 'text', description: 'CSS source.', required: true },
    mode: { type: 'enum', values: ['format', 'minify'], description: 'Pretty-print or minify.', required: true },
    indent: { type: 'number', description: 'Spaces per nesting level (0-8).', default: 2 },
  },
  run({ input, mode, indent }) {
    wholeNumber(indent, 'indent', 0, 8);
    const nodes = parse(tokenize(input));
    const text = mode === 'minify' ? minify(nodes, true) : format(nodes, 0, ' '.repeat(indent)).join('\n') + (nodes.length > 0 ? '\n' : '');
    const [before, after] = [new TextEncoder().encode(input).length, new TextEncoder().encode(text).length];
    return { text, data: { bytesBefore: before, bytesAfter: after } };
  },
};
